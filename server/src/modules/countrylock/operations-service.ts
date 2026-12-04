import { writeAudit } from '@server/core/audit';
import { isRetryableWriteError } from '@server/core/cas';
import type { ActorRef } from '@server/core/context';
import { DbError, type DbTx } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { readObject } from '@server/core/validate';
import { mapDuplicateError } from '@server/modules/access/repo';
import {
  CL_FILES_MAX,
  CL_PATH_MAX,
  type ClArea,
  parentFolders,
  pathKey,
} from '@shared/countrylock-bundle';
import type {
  ApplyClOperationInput,
  ApplyClOperationResult,
  ClFileClashChoice,
  ClOperation,
  ClOperationPreviewDto,
  ClOperationTarget,
} from '@shared/countrylock-operations';
import { clFileSnapshot } from './audit';
import { sha256Hex } from './hash';
import { type ClPlan, type ClPlanState, planClOperation, planToken } from './operation-plan';
import {
  advanceHeadStmt,
  CL_CONFLICTS,
  type ClFileHeadWithText,
  type ClFileRecord,
  type ClFirmwareRecord,
  type ClRevisionRecord,
  ensureFolderStmts,
  firmwareRows,
  folderCasingGuardStmts,
  folderFileGuardStmts,
  insertRevisionStmt,
  listFolders,
  listLiveFilesWithText,
  liveBrandNames,
  pathLockStmt,
  removeFileStmt,
} from './repo';

/**
 * Pratinjau dan penerapan operasi pindah, ganti nama, dan hapus (spek `2026-12-04-country-lock-profil-folder-design.md`
 * §7.2). Rencananya disusun `operation-plan.ts` dari keadaan yang dibaca di sini; pratinjau dari klien tak pernah
 * dipercaya, penerapan menyusun ulang rencana dari keadaan yang baris-barisnya terkunci.
 */

const STALE_MESSAGE = 'Data berubah sejak pratinjau. Periksa pratinjau yang baru.';
const UNRESOLVED_MESSAGE = 'Masih ada nama bentrok yang belum dipilih';
const MAX_ID_LENGTH = 100;
const CREATE_FOLDERS_MAX = 50;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const AREAS = ['computer', 'router'] as const;

// --- Validasi ----------------------------------------------------------------------------------------------------

type Reader = ReturnType<typeof readObject>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Jalur apa adanya (tanpa dipangkas): sah atau tidaknya nama dinilai rencana operasi sebagai penghalang. */
function isPathText(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.length <= CL_PATH_MAX;
}

function isArea(value: unknown): value is ClArea {
  return AREAS.includes(value as ClArea);
}

function readTarget(reader: Reader, raw: unknown): ClOperationTarget {
  if (isRecord(raw)) {
    const { kind, id, area, path } = raw;
    if (kind === 'file' && typeof id === 'string' && id !== '' && id.length <= MAX_ID_LENGTH) {
      return { kind, id };
    }
    if (kind === 'folder' && isArea(area) && isPathText(path)) return { kind, area, path };
  }
  reader.fail('target', 'Sasaran operasi tidak valid');
  return { kind: 'file', id: '' };
}

function readFileClash(reader: Reader, raw: unknown): Record<string, ClFileClashChoice> {
  const entries = isRecord(raw) ? Object.entries(raw) : null;
  if (
    entries === null ||
    entries.length > CL_FILES_MAX ||
    !entries.every(
      ([id, choice]) =>
        id.length <= MAX_ID_LENGTH && (choice === 'overwrite' || choice === 'rename'),
    )
  ) {
    reader.fail('onFileClash', 'Pilihan bentrok berkas tidak valid');
    return {};
  }
  return Object.fromEntries(entries) as Record<string, ClFileClashChoice>;
}

function readCreateFolders(reader: Reader, raw: unknown): { area: ClArea; path: string }[] {
  if (
    !Array.isArray(raw) ||
    raw.length > CREATE_FOLDERS_MAX ||
    !raw.every((item) => isRecord(item) && isArea(item.area) && isPathText(item.path))
  ) {
    reader.fail('createFolders', 'Daftar folder baru tidak valid');
    return [];
  }
  return (raw as { area: ClArea; path: string }[]).map(({ area, path }) => ({ area, path }));
}

export function validateClOperation(raw: unknown): ClOperation {
  const reader = readObject(raw);
  const type = reader.oneOf('type', ['move', 'delete'] as const);
  const target = readTarget(reader, reader.raw('target'));
  if (type === 'delete') {
    reader.done();
    return { type, target };
  }
  const toArea = reader.oneOf('toArea', AREAS);
  const toPath = reader.raw('toPath');
  if (!isPathText(toPath)) reader.fail('toPath', 'Jalur tujuan tidak valid');
  const rawFolderClash = reader.raw('onFolderClash');
  const onFolderClash =
    rawFolderClash === undefined
      ? undefined
      : reader.oneOf('onFolderClash', ['merge', 'rename'] as const);
  const rawFileClash = reader.raw('onFileClash');
  const onFileClash = rawFileClash === undefined ? undefined : readFileClash(reader, rawFileClash);
  const rawFolders = reader.raw('createFolders');
  const createFolders =
    rawFolders === undefined ? undefined : readCreateFolders(reader, rawFolders);
  reader.done();
  return {
    type,
    target,
    toArea,
    toPath: toPath as string,
    ...(onFolderClash === undefined ? {} : { onFolderClash }),
    ...(onFileClash === undefined ? {} : { onFileClash }),
    ...(createFolders === undefined ? {} : { createFolders }),
  };
}

export function validateApplyClOperation(raw: unknown): ApplyClOperationInput {
  const reader = readObject(raw);
  const token = reader.raw('token');
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    reader.fail('token', 'Penanda pratinjau tidak valid');
  }
  const operation = reader.raw('operation');
  if (!isRecord(operation)) reader.fail('operation', 'Operasi tidak valid');
  reader.done();
  return { operation: validateClOperation(operation), token: token as string };
}

// --- Keadaan -----------------------------------------------------------------------------------------------------

interface Draft {
  state: ClPlanState;
  heads: Map<string, ClFileHeadWithText>;
  firmwares: Map<string, ClFirmwareRecord>;
}

async function loadDraft(tx: DbTx): Promise<Draft> {
  const heads = await listLiveFilesWithText(tx);
  const folders = await listFolders(tx);
  const firmwares = await firmwareRows(tx);
  return {
    state: {
      files: heads.map(({ file, revision, text }) => ({
        sha256: revision.sha256,
        id: file.id,
        path: file.path,
        role: file.role,
        kind: file.kind,
        headRev: file.headRev,
        text,
      })),
      folders: folders.map(({ id, area, path }) => ({ id, area, path })),
      firmwares: firmwares.map(({ id, label, scriptPath, updatedAt }) => ({
        id,
        label,
        scriptPath,
        updatedAt,
      })),
    },
    heads: new Map(heads.map((head) => [head.file.id, head])),
    firmwares: new Map(firmwares.map((firmware) => [firmware.id, firmware])),
  };
}

/**
 * Mengunci semua berkas, folder, dan firmware hidup sampai transaksi selesai. Harus berjalan SEBELUM pembacaan biasa apa
 * pun di transaksi itu: penyimpanan isi berkas tidak memakai kunci jalur, jadi snapshot pembacaan baru boleh terbentuk
 * sesudah baris-barisnya terkunci.
 */
async function lockDraft(tx: DbTx): Promise<void> {
  await tx
    .prepare("SELECT id, path, head_rev FROM cl_files WHERE removed_at = '' FOR UPDATE")
    .all();
  await tx.prepare('SELECT id, path FROM cl_folders FOR UPDATE').all();
  await tx
    .prepare("SELECT id, script_path FROM cl_firmwares WHERE removed_at = '' FOR UPDATE")
    .all();
}

export async function previewClOperation(
  env: Env,
  operation: ClOperation,
): Promise<ClOperationPreviewDto> {
  // Satu transaksi: ketiga pembacaan berasal dari snapshot yang sama.
  const { state } = await env.DB.transaction(loadDraft);
  const plan = planClOperation(state, operation);
  return { token: await planToken(state, operation), ...plan.preview };
}

// --- Penerapan ---------------------------------------------------------------------------------------------------

function assertApplicable(plan: ClPlan): void {
  const { blockers, unresolved } = plan.preview;
  const message = blockers[0] ?? (unresolved > 0 ? UNRESOLVED_MESSAGE : undefined);
  if (message !== undefined) {
    throw appError('VALIDATION', message, { operation: blockers.join('; ') || message });
  }
}

/** Catatan audit satu revisi baru buatan operasi. */
function fileSaveAudit(
  tx: DbTx,
  draft: Draft,
  fileId: string,
  at: Pick<ClFileRecord, 'path' | 'role'>,
  revision: ClRevisionRecord,
  actor: ActorRef,
  now: string,
) {
  const { revision: head } = draft.heads.get(fileId) as ClFileHeadWithText;
  return writeAudit(tx, {
    ts: now,
    actor: actor.email,
    action: 'countrylock.file_save',
    target: at.path,
    targetId: fileId,
    before: clFileSnapshot(at, head),
    after: clFileSnapshot(at, revision),
  });
}

/** Menulis perubahan berkas dan folder; mengembalikan revisi baru per id berkas. */
async function writeFiles(
  tx: DbTx,
  draft: Draft,
  plan: ClPlan,
  actor: ActorRef,
  now: string,
): Promise<Map<string, ClRevisionRecord>> {
  // Tandai terhapus lebih dulu (termasuk yang ditimpa), agar jalurnya bebas.
  for (const id of plan.fileRemovals) await removeFileStmt(tx, id, now).run();
  for (const id of plan.folderRemovals) {
    await tx.prepare('DELETE FROM cl_folders WHERE id = ?').bind(id).run();
  }
  // Folder yang dipindah mempertahankan barisnya; kuncinya disisihkan dulu seperti kunci jalur berkas di bawah.
  for (const { id } of plan.folderMoves) {
    await tx
      .prepare("UPDATE cl_folders SET path_key = CONCAT(':', id) WHERE id = ?")
      .bind(id)
      .run();
  }
  const creates = [...plan.folderCreates].sort(
    (a, b) => parentFolders(a.path).length - parentFolders(b.path).length,
  );
  for (const { area, path } of creates) {
    for (const statement of [
      ...ensureFolderStmts(tx, area, [path], now),
      ...folderCasingGuardStmts(tx, area, [path]),
    ]) {
      await statement.run();
    }
  }
  for (const { id, area, path } of plan.folderMoves) {
    await tx
      .prepare(
        'UPDATE cl_folders SET area = ?, path = ?, path_key = ?, updated_at = ? WHERE id = ?',
      )
      .bind(area, path, pathKey(path), now, id)
      .run();
  }
  // Dua tahap: jalur dalam satu operasi dapat berantai (`a/b/x` -> `a/x` selagi `a/x` pindah), jadi semua kunci jalur
  // disisihkan dulu ke nilai yang tak mungkin dipakai nama berkas (`:`), baru diisi.
  for (const { id } of plan.fileUpdates) {
    await tx.prepare("UPDATE cl_files SET path_key = CONCAT(':', id) WHERE id = ?").bind(id).run();
  }
  for (const { id, path, role } of plan.fileUpdates) {
    await tx
      .prepare('UPDATE cl_files SET path = ?, path_key = ?, role = ?, updated_at = ? WHERE id = ?')
      .bind(path, pathKey(path), role, now, id)
      .run();
  }
  const updates = new Map(plan.fileUpdates.map((update) => [update.id, update]));
  const revisions = new Map<string, ClRevisionRecord>();
  for (const rewrite of plan.rewrites) {
    const { file } = draft.heads.get(rewrite.fileId) as ClFileHeadWithText;
    const moved = updates.get(file.id);
    const revision: ClRevisionRecord = {
      id: newId(),
      fileId: file.id,
      seq: file.headRev + 1,
      sha256: await sha256Hex(rewrite.text),
      size: new TextEncoder().encode(rewrite.text).length,
      textBody: rewrite.text,
      message: rewrite.message,
      author: actor.email,
      createdAt: now,
    };
    // Teks Router jump yang kehilangan BOM-nya juga dipindah, dan jalurnya sudah diperbarui di atas.
    await advanceHeadStmt(tx, file.id, file.headRev, revision.seq, now, (moved ?? file).path).run();
    await insertRevisionStmt(tx, revision).run();
    revisions.set(file.id, revision);
    // Revisi berkas yang dipindah dicatat sesudah catatan pindahnya (`writeOperationAudit`).
    if (moved === undefined) {
      await fileSaveAudit(tx, draft, file.id, file, revision, actor, now).run();
    }
  }
  const written = [
    ...plan.folderCreates.map((folder) => folder.path),
    ...plan.folderMoves.map((folder) => folder.path),
    ...plan.fileUpdates.map((file) => file.path),
  ];
  for (const statement of folderFileGuardStmts(tx, written)) await statement.run();
  return revisions;
}

async function writeFirmwares(
  tx: DbTx,
  draft: Draft,
  plan: ClPlan,
  actor: ActorRef,
  now: string,
): Promise<void> {
  const changed = plan.firmwareUpdates.map((update) => ({
    ...update,
    record: draft.firmwares.get(update.id) as ClFirmwareRecord,
  }));
  const brands = await liveBrandNames(
    tx,
    changed.map(({ record }) => record.brandId),
  );
  for (const { id, scriptPath, record } of changed) {
    await tx
      .prepare('UPDATE cl_firmwares SET script_path = ?, updated_at = ? WHERE id = ?')
      .bind(scriptPath, now, id)
      .run();
    const { brandId, code, label } = record;
    await writeAudit(tx, {
      ts: now,
      actor: actor.email,
      action: 'countrylock.firmware_save',
      target: `${brands.get(brandId) ?? brandId}/${code}`,
      targetId: id,
      before: { brandId, code, label, scriptPath: record.scriptPath },
      after: { brandId, code, label, scriptPath },
    }).run();
  }
}

/**
 * Catatan audit pemindahan dan penghapusan: satu per berkas dan satu per baris folder (termasuk subfolder dan folder yang
 * dibuat otomatis), tiap catatan memakai id barisnya sendiri. Folder yang hanya tersirat di jalur berkas (tanpa baris)
 * tidak punya id, jadi tidak dicatat tersendiri.
 */
async function writeOperationAudit(
  tx: DbTx,
  draft: Draft,
  plan: ClPlan,
  revisions: ReadonlyMap<string, ClRevisionRecord>,
  actor: ActorRef,
  now: string,
): Promise<void> {
  const base = { ts: now, actor: actor.email };
  const headOf = (id: string): ClFileHeadWithText => draft.heads.get(id) as ClFileHeadWithText;
  for (const id of plan.fileRemovals) {
    const { file, revision } = headOf(id);
    await writeAudit(tx, {
      ...base,
      action: 'countrylock.file_remove',
      target: file.path,
      targetId: id,
      before: clFileSnapshot(file, revision),
      after: null,
    }).run();
  }
  for (const update of plan.fileUpdates) {
    // Pindahnya sendiri tak mengubah isi; revisi baru (BOM dibuang) dicatat tersendiri di jalur barunya.
    const { file, revision } = headOf(update.id);
    await writeAudit(tx, {
      ...base,
      action: 'countrylock.file_move',
      target: update.path,
      targetId: update.id,
      before: clFileSnapshot(file, revision),
      after: clFileSnapshot(update, revision),
    }).run();
    const next = revisions.get(update.id);
    if (next !== undefined) {
      await fileSaveAudit(tx, draft, update.id, update, next, actor, now).run();
    }
  }
  const folderOf = (id: string) => {
    const { area, path } = draft.state.folders.find((folder) => folder.id === id) as {
      area: ClArea;
      path: string;
    };
    return { area, path };
  };
  for (const id of plan.folderRemovals) {
    const before = folderOf(id);
    await writeAudit(tx, {
      ...base,
      action: 'countrylock.folder_remove',
      target: before.path,
      targetId: id,
      before,
      after: null,
    }).run();
  }
  for (const { id, area, path } of plan.folderMoves) {
    await writeAudit(tx, {
      ...base,
      action: 'countrylock.folder_move',
      target: path,
      targetId: id,
      before: folderOf(id),
      after: { area, path },
    }).run();
  }
  if (plan.folderCreates.length === 0) return;
  const stored = await listFolders(tx);
  for (const { area, path } of plan.folderCreates) {
    const folder = stored.find(
      (item) => item.area === area && pathKey(item.path) === pathKey(path),
    );
    if (folder === undefined) continue;
    await writeAudit(tx, {
      ...base,
      action: 'countrylock.folder_create',
      target: folder.path,
      targetId: folder.id,
      before: null,
      after: { area: folder.area, path: folder.path },
    }).run();
  }
}

/**
 * Menerapkan operasi secara atomik. Satu transaksi: kunci jalur (semua pembuat berkas dan folder antre di sana), kunci
 * baris berkas, folder, dan firmware, lalu keadaan dibaca ulang. Penanda berbeda dari pratinjau = galat basi; penghalang
 * atau bentrok belum dipilih = `VALIDATION`. Gagal di mana pun = tidak ada yang berubah.
 */
export async function applyClOperation(
  env: Env,
  input: ApplyClOperationInput,
  actor: ActorRef,
): Promise<ApplyClOperationResult> {
  try {
    return await env.DB.transaction(async (tx) => {
      await pathLockStmt(tx).run();
      await lockDraft(tx);
      const draft = await loadDraft(tx);
      if ((await planToken(draft.state, input.operation)) !== input.token) {
        throw staleError(STALE_MESSAGE);
      }
      const plan = planClOperation(draft.state, input.operation);
      assertApplicable(plan);
      const now = nowIso(env);
      const revisions = await writeFiles(tx, draft, plan, actor, now);
      await writeFirmwares(tx, draft, plan, actor, now);
      await writeOperationAudit(tx, draft, plan, revisions, actor, now);
      return {
        moved: plan.fileUpdates.length,
        removed: plan.fileRemovals.length,
        rewritten: plan.rewrites.length,
      };
    });
  } catch (error) {
    // Penjaga CAS atau deadlock yang lolos dari ulang sekali: ada penulis lain, pratinjau harus dihitung ulang.
    if (isRetryableWriteError(error)) throw staleError(STALE_MESSAGE);
    if (error instanceof DbError) throw mapDuplicateError(error, CL_CONFLICTS);
    throw error;
  }
}
