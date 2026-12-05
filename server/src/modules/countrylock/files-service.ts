import { writeAudit } from '@server/core/audit';
import { batchGuarded, isGuardFailure, isRetryableWriteError } from '@server/core/cas';
import type { ActorRef } from '@server/core/context';
import { DbError } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { mapDuplicateError } from '@server/modules/access/repo';
import type {
  ClFileDetailDto,
  ClFileDto,
  ClRevisionDetailDto,
  ClRevisionDto,
  GetClFileInput,
  GetClRevisionInput,
  RevertClFileInput,
  SaveClFileInput,
} from '@shared/contract';
import {
  areaOfRole,
  CL_FILES_MAX,
  hiddenCharLine,
  hiddenCharMessage,
  parentFolders,
  parseSettingsFile,
  pathKey,
  stripBom,
} from '@shared/countrylock-bundle';
import { clFileSnapshot } from './audit';
import { clearFirmwareScripts } from './firmware-service';
import {
  assertNoFolderAt,
  casedPath,
  PATH_CLASH_MESSAGE,
  requireFolderStmts,
  withFolderRoom,
} from './folders-service';
import { sha256Hex } from './hash';
import {
  advanceHeadStmt,
  brandLiveGuardStmts,
  CL_CONFLICTS,
  type ClFileHead,
  type ClRevisionRecord,
  countLiveFiles,
  folderFileGuardStmts,
  getFileById,
  getFileByPath,
  getFileHead,
  getRevision,
  insertFileStmt,
  insertRevisionStmt,
  listFileHeads,
  listFiles,
  listRevisions,
  liveBrandNames,
  pathClashGuardStmts,
  removeFileStmt,
} from './repo';
import { assertAcceptedContent, assertNewFileName } from './text-content';
import { loadRouterUsage } from './usage';
import { settingsRoleProblem } from './validate';

const STALE_MESSAGE = 'Berkas sudah diubah orang lain. Muat ulang lalu coba lagi.';
const NOT_FOUND_MESSAGE = 'Berkas tidak ditemukan';
const HISTORY_LIMIT = 200;
const PROFILE_BRAND_MESSAGE = 'Merk pada profil tidak ditemukan';

export function toFileDto(head: ClFileHead, usedBy?: Map<string, string[]>): ClFileDto {
  const { file, revision } = head;
  const used = file.role === 'router' && file.removedAt === '' ? usedBy?.get(file.path) : undefined;
  return {
    id: file.id,
    path: file.path,
    role: file.role,
    kind: file.kind,
    headRev: file.headRev,
    size: revision.size,
    sha256: revision.sha256,
    updatedAt: file.updatedAt,
    updatedBy: revision.author,
    removed: file.removedAt !== '',
    ...(used === undefined ? {} : { usedBy: used }),
  };
}

function toRevisionDto(revision: ClRevisionRecord): ClRevisionDto {
  return {
    seq: revision.seq,
    sha256: revision.sha256,
    size: revision.size,
    message: revision.message,
    author: revision.author,
    createdAt: revision.createdAt,
  };
}

/** Ringkasan berkas (tanpa isi teks) menurut id, juga yang terhapus; tak ada = `NOT_FOUND`. */
export async function loadClFileDto(env: Env, id: string): Promise<ClFileDto> {
  const head = await getFileHead(env.DB, id);
  if (head === null) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  return toFileDto(head);
}

/** Isi teks sebuah revisi terbaru berkas dibaca ulang dari basis data agar DTO selalu sama dengan yang tersimpan. */
async function loadDetail(env: Env, id: string): Promise<ClFileDetailDto> {
  const head = await getFileHead(env.DB, id);
  if (head === null) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  const revision = await getRevision(env.DB, id, head.file.headRev);
  const usage = head.file.role === 'router' ? await loadRouterUsage(env.DB) : undefined;
  return { ...toFileDto(head, usage), text: revision?.textBody ?? null };
}

/** Berkas hidup menurut id, atau `NOT_FOUND` (terhapus atau tak ada). */
async function requireLive(env: Env, id: string): Promise<ClFileHead> {
  const head = await getFileHead(env.DB, id);
  if (head === null || head.file.removedAt !== '') throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  return head;
}

/** Memeriksa aturan teks; mengembalikan id Merk yang disebut profil (kosong untuk berkas selain settings.json). */
/** Isi yang disimpan: skrip area Komputer tanpa BOM awal, berkas lain apa adanya. */
const storedText = (role: string, text: string): string =>
  role === 'script' ? stripBom(text) : text;

/** Skrip dan teks router tak boleh memuat karakter tersembunyi; `settings.json` belum dicakup (spek §7.10). */
function assertNoHiddenChars(text: string): void {
  const line = hiddenCharLine(text);
  if (line === null) return;
  const message = hiddenCharMessage(line);
  throw appError('VALIDATION', message, { text: message });
}

async function checkTextRules(
  env: Env,
  path: string,
  role: string,
  text: string,
): Promise<string[]> {
  const roleProblem = settingsRoleProblem(path, role);
  if (roleProblem !== null) throw appError('VALIDATION', roleProblem, { role: roleProblem });
  if (role === 'settings') {
    const parsed = parseSettingsFile(text);
    if (!parsed.ok) throw appError('VALIDATION', parsed.error, { text: parsed.error });
    // Tiap profil harus menunjuk Merk hidup (pesan generik: tak membocorkan Merk mana yang tak ada).
    const brandIds = parsed.settings.profiles.map((profile) => profile.brandId);
    const live = await liveBrandNames(env.DB, brandIds);
    if (brandIds.some((brandId) => !live.has(brandId))) {
      throw appError('VALIDATION', PROFILE_BRAND_MESSAGE, { text: PROFILE_BRAND_MESSAGE });
    }
    return brandIds;
  }
  return [];
}

export async function listClFiles(env: Env): Promise<ClFileDto[]> {
  const [heads, usage] = await Promise.all([listFileHeads(env.DB), loadRouterUsage(env.DB)]);
  return heads.map((head) => toFileDto(head, usage));
}

/** Berkas (juga yang sudah dihapus: hanya dapat dibaca) beserta isi teks terbarunya. */
export async function getClFile(env: Env, input: GetClFileInput): Promise<ClFileDetailDto> {
  return loadDetail(env, input.id);
}

export async function clFileHistory(env: Env, input: GetClFileInput): Promise<ClRevisionDto[]> {
  const file = await getFileById(env.DB, input.id);
  if (file === null) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  return (await listRevisions(env.DB, file.id, HISTORY_LIMIT)).map(toRevisionDto);
}

export async function getClRevision(
  env: Env,
  input: GetClRevisionInput,
): Promise<ClRevisionDetailDto> {
  const file = await getFileById(env.DB, input.id);
  if (file === null) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  const revision = await getRevision(env.DB, file.id, Number(input.seq));
  if (revision === null) throw appError('NOT_FOUND', 'Revisi tidak ditemukan');
  return { ...toRevisionDto(revision), text: revision.textBody };
}

/**
 * Menyimpan teks berkas sebagai revisi baru. Berkas baru (tanpa berkas hidup bernama sama) = revisi 1; berkas yang ada
 * wajib membawa `baseSeq` (revisi yang dilihat editor) dan `expectedUpdatedAt` bila ada harus sama: selain itu `staleError`.
 * Teks yang sama dengan revisi terbaru = no-op. Nomor revisi = `head_rev + 1`, dijaga CAS `head_rev` yang digabung ke
 * pernyataan UPDATE PERTAMA di `batch()` (menguncinya) sehingga penulis serentak dari dasar yang sama gagal, bukan menimpa.
 */
/**
 * Batas `CL_FILES_MAX` berkas hidup per draf, ditegakkan di setiap jalur yang MEMBUAT berkas baru (simpan teks, unggah
 * biner, impor). Pemeriksaan ini tidak atomik terhadap pembuatan serentak (selisih paling banyak beberapa berkas): batas
 * ini pelindung ukuran draf, bukan batas keamanan.
 */
export async function assertRoomForNewFile(env: Env, field: string): Promise<void> {
  if ((await countLiveFiles(env.DB)) >= CL_FILES_MAX) {
    throw appError('VALIDATION', `Draf maksimal ${CL_FILES_MAX} berkas`, {
      [field]: `Draf maksimal ${CL_FILES_MAX} berkas`,
    });
  }
}

/**
 * Menolak jalur berkas BARU yang bentrok berkas-lawan-folder dengan berkas hidup lain (`os` saat `os/boot.cfg` ada, atau
 * `os/boot.cfg/x`) atau sejalur dengan folder tersimpan, tak peka huruf besar/kecil: draf seperti itu tak dapat menjadi
 * folder di komputer atau router. Berkas yang jalurnya sama persis (selain huruf besar/kecil) bukan bentrok di sini:
 * pemanggil menanganinya sebagai berkas yang ada.
 */
export async function assertNoPathClash(env: Env, path: string, field: string): Promise<void> {
  const key = pathKey(path);
  for (const file of await listFiles(env.DB)) {
    const other = pathKey(file.path);
    if (other === key) continue;
    if (other.startsWith(`${key}/`) || key.startsWith(`${other}/`)) {
      throw appError('VALIDATION', PATH_CLASH_MESSAGE, { [field]: PATH_CLASH_MESSAGE });
    }
  }
  await assertNoFolderAt(env, path, field);
}

export async function saveClFile(
  env: Env,
  input: SaveClFileInput,
  actor: ActorRef,
): Promise<ClFileDetailDto> {
  const profileBrands = await checkTextRules(env, input.path, input.role, input.text);
  // Hanya penyimpanan isi baru: "Kembalikan revisi" tidak memeriksa (spek 2026-12-04 §7.8 dan §7.10).
  if (input.role !== 'settings') assertNoHiddenChars(input.text);
  const text = storedText(input.role, input.text);
  const sha256 = await sha256Hex(text);
  const bytes = new TextEncoder().encode(text);
  const size = bytes.length;
  const message = input.message ?? '';
  const existing = await getFileByPath(env.DB, input.path);

  if (existing === null) {
    if (input.baseSeq !== undefined)
      throw staleError('Berkas sudah dihapus. Muat ulang daftar berkas.');
    assertNewFileName(input.path, 'path');
    assertAcceptedContent(bytes, 'path');
    await assertRoomForNewFile(env, 'path');
    const area = areaOfRole(input.role);
    const path = await casedPath(env, area, input.path);
    await assertNoPathClash(env, path, 'path');
    const folders = parentFolders(path);
    const now = nowIso(env);
    const id = newId();
    const revision: ClRevisionRecord = {
      id: newId(),
      fileId: id,
      seq: 1,
      sha256,
      size,
      textBody: text,
      message,
      author: actor.email,
      createdAt: now,
    };
    const file = {
      id,
      path,
      role: input.role,
      kind: 'text' as const,
      headRev: 1,
      removedAt: '',
      createdAt: now,
      updatedAt: now,
    };
    await withFolderRoom(env, area, folders, 'path', () =>
      batchGuarded(
        env.DB,
        [
          ...brandLiveGuardStmts(env.DB, profileBrands),
          ...pathClashGuardStmts(env.DB, [path]),
          ...requireFolderStmts(env.DB, area, folders, now),
          insertFileStmt(env.DB, file),
          insertRevisionStmt(env.DB, revision),
          ...folderFileGuardStmts(env.DB, [...folders, path]),
          writeAudit(env.DB, {
            ts: now,
            actor: actor.email,
            action: 'countrylock.file_save',
            target: path,
            targetId: id,
            before: null,
            after: clFileSnapshot(file, revision),
          }),
        ],
        CL_CONFLICTS,
        STALE_MESSAGE,
      ),
    );
    return loadDetail(env, id);
  }

  if (existing.path !== input.path || input.baseSeq === undefined) {
    // Nama sudah dipakai berkas hidup (beda huruf besar/kecil atau penyimpanan "baru" atas berkas yang ada).
    throw appError('CONFLICT', 'Nama berkas sudah dipakai', { path: 'Nama berkas sudah dipakai' });
  }
  if (existing.kind !== 'text') {
    throw appError('VALIDATION', 'Berkas biner tidak dapat disunting sebagai teks', {
      path: 'Berkas biner tidak dapat disunting sebagai teks',
    });
  }
  if (existing.role !== input.role) {
    throw appError('VALIDATION', 'Peran berkas tidak dapat diubah', {
      role: 'Peran berkas tidak dapat diubah',
    });
  }
  if (
    input.baseSeq !== existing.headRev ||
    (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== existing.updatedAt)
  ) {
    throw staleError(STALE_MESSAGE);
  }
  const head = await getRevision(env.DB, existing.id, existing.headRev);
  if (head === null) throw staleError(STALE_MESSAGE);
  if (head.sha256 === sha256) return loadDetail(env, existing.id);
  assertAcceptedContent(bytes, 'path');

  const now = nowIso(env);
  const revision: ClRevisionRecord = {
    id: newId(),
    fileId: existing.id,
    seq: existing.headRev + 1,
    sha256,
    size,
    textBody: text,
    message,
    author: actor.email,
    createdAt: now,
  };
  await batchGuarded(
    env.DB,
    [
      ...brandLiveGuardStmts(env.DB, profileBrands),
      advanceHeadStmt(env.DB, existing.id, existing.headRev, revision.seq, now, existing.path),
      insertRevisionStmt(env.DB, revision),
      writeAudit(env.DB, {
        ts: now,
        actor: actor.email,
        action: 'countrylock.file_save',
        target: existing.path,
        targetId: existing.id,
        before: clFileSnapshot(existing, head),
        after: clFileSnapshot(existing, revision),
      }),
    ],
    CL_CONFLICTS,
    STALE_MESSAGE,
  );
  return loadDetail(env, existing.id);
}

/**
 * Menandai berkas dihapus (revisinya tetap); path-nya dapat dipakai berkas baru. Skrip firmware yang menunjuk skrip itu
 * dikosongkan dalam transaksi yang sama (spek 2026-12-04 §7.5). Urutan kunci: baris berkas, lalu firmware (searah dengan
 * penyimpanan firmware dan penerapan operasi), sehingga penautan serentak menunggu dan melihat skripnya sudah tak ada.
 */
export async function removeClFile(
  env: Env,
  input: GetClFileInput,
  actor: ActorRef,
): Promise<null> {
  await requireLive(env, input.id);
  const now = nowIso(env);
  try {
    await env.DB.transaction(async (tx) => {
      // Kepala dibaca SESUDAH barisnya terkunci (pembacaan biasa pertama transaksi ini): berkas bisa disimpan atau
      // diganti nama sesudah pembacaan awal, dan audit harus memuat yang benar-benar dihapus.
      await tx.prepare('SELECT id FROM cl_files WHERE id = ? FOR UPDATE').bind(input.id).first();
      // Baris berkas tak pernah dibuang, jadi kepalanya pasti ada; yang sudah terhapus ditolak penjaga di bawah.
      const { file, revision } = (await getFileHead(tx, input.id)) as ClFileHead;
      await removeFileStmt(tx, file.id, now).run();
      if (file.role === 'script') await clearFirmwareScripts(tx, file.path, actor, now);
      await writeAudit(tx, {
        ts: now,
        actor: actor.email,
        action: 'countrylock.file_remove',
        target: file.path,
        targetId: file.id,
        before: clFileSnapshot(file, revision),
        after: null,
      }).run();
    });
  } catch (error) {
    if (isGuardFailure(error)) throw staleError('Berkas sudah dihapus');
    // Deadlock yang lolos dari ulang sekali: ada penulis lain.
    if (isRetryableWriteError(error)) throw staleError(STALE_MESSAGE);
    if (error instanceof DbError) throw mapDuplicateError(error, CL_CONFLICTS);
    throw error;
  }
  return null;
}

/** Pengembalian: isi revisi `seq` ditulis sebagai revisi BARU (riwayat tidak ditulis ulang); sama dengan terbaru = no-op. */
export async function revertClFile(
  env: Env,
  input: RevertClFileInput,
  actor: ActorRef,
): Promise<ClFileDetailDto> {
  const current = await requireLive(env, input.id);
  const { file } = current;
  // Kunci versi sungguhan (seperti simpan): revisi terbaru dan `updatedAt` yang dilihat pemanggil harus masih berlaku.
  if (
    input.baseSeq !== file.headRev ||
    (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== file.updatedAt)
  ) {
    throw staleError(STALE_MESSAGE);
  }
  if (file.kind !== 'text') {
    throw appError('VALIDATION', 'Berkas biner tidak dapat dikembalikan dari revisi teks');
  }
  const source = await getRevision(env.DB, file.id, input.seq);
  if (source === null) throw appError('NOT_FOUND', 'Revisi tidak ditemukan');
  if (source.textBody === null) {
    throw appError('VALIDATION', 'Revisi ini tidak memuat isi teks');
  }
  const revertBrands = await checkTextRules(env, file.path, file.role, source.textBody);
  // Revisi lama ber-BOM tidak mengembalikan BOM-nya.
  const body = storedText(file.role, source.textBody);
  const sha256 = body === source.textBody ? source.sha256 : await sha256Hex(body);
  if (sha256 === current.revision.sha256) return loadDetail(env, file.id);

  const now = nowIso(env);
  const revision: ClRevisionRecord = {
    id: newId(),
    fileId: file.id,
    seq: file.headRev + 1,
    sha256,
    size: new TextEncoder().encode(body).length,
    textBody: body,
    message: input.message ?? `Kembalikan ke revisi ${input.seq}`,
    author: actor.email,
    createdAt: now,
  };
  await batchGuarded(
    env.DB,
    [
      ...brandLiveGuardStmts(env.DB, revertBrands),
      advanceHeadStmt(env.DB, file.id, file.headRev, revision.seq, now, file.path),
      insertRevisionStmt(env.DB, revision),
      writeAudit(env.DB, {
        ts: now,
        actor: actor.email,
        action: 'countrylock.file_revert',
        target: file.path,
        targetId: file.id,
        before: clFileSnapshot(file, current.revision),
        after: { ...clFileSnapshot(file, revision), revertedTo: input.seq },
      }),
    ],
    CL_CONFLICTS,
    STALE_MESSAGE,
  );
  return loadDetail(env, file.id);
}
