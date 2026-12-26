import { getBridge, viaBridge } from '@server/core/bridge-client';
import { isGuardFailure } from '@server/core/cas';
import type { DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError, isAppError } from '@server/core/errors';
import { dropCachedFile } from '@server/core/file-cache';
import { defaultStorage, type FileStorage, storeFor } from '@server/core/file-store';
import { newId } from '@server/core/id';
import { folderIdOf, SETTING_DRIVE_FOLDER_ID } from '@server/core/settings';
import { discardUnattachedPlaced } from '@server/modules/files/placement';
import { insertFileStmt } from '@server/modules/files/repo';
import { ensureDriveFolder } from '@server/modules/files/service';
import { findActiveJob, insertJobStmt } from '@server/modules/jobs/repo';
import { JOB_SYSTEM_ACTOR } from '@server/modules/jobs/service';
import { proofFailedNotificationStmt } from '@server/modules/notification/serial-proof';
import { wakeNotifications } from '@server/modules/notification/wake';
import type { JobHandler, StepContext } from '../../jobs/consumer';
import { requeueQcPdfStmts } from '../qc-pdf/job';
import { findPublicTokenForStamp, findQcResultIdByEvent } from '../qc-pdf/repo';
import { readProofFileBytes } from '../qc-pdf/store';
import { loadSerialRowAny } from '../repo';
import {
  findProof,
  type ProofRow,
  previousChangedRowGuard,
  setProofState,
  swapProofFileStmt,
} from './repo';
import {
  legacyFooterHeight,
  type ProofSnapshot,
  proofSizeError,
  stampLines,
  stampPhoto,
} from './stamp';
import { newStagedName, type ProofStore } from './store';

/**
 * Pernyataan `INSERT` job `serial_proof` (satu per foto; `input` = `{ photoId }`; dibuat sistem). `restamp` = perbarui
 * cap foto yang sudah `done` menurut data Serial Number saat job berjalan.
 */
export function serialProofJobStmt(env: Env, photoId: string, restamp = false): DbStatement {
  const now = nowIso(env);
  return insertJobStmt(env.DB, {
    id: newId(),
    kind: 'serial_proof',
    status: 'queued',
    progress: 0,
    result: '',
    error: '',
    createdBy: JOB_SYSTEM_ACTOR,
    createdAt: now,
    updatedAt: now,
    input: JSON.stringify(restamp ? { photoId, restamp: true } : { photoId }),
    state: '',
    step: 0,
    leaseUntil: 0,
  });
}

/**
 * Job `serial_proof` (satu per foto bukti QC; rancangan 2026-11-16 §6.3), tiga langkah yang masing-masing idempoten:
 * 0 = gambar cap dari berkas sementara (snapshot DIBEKUKAN di baris foto saat Simpan) ke berkas sementara hasil;
 * 1 = unggah hasil ke folder gambar Drive (`proof-<id>.webp`, tanpa berkas ganda bila langkah diulang);
 * 2 = SATU `batch()`: sisipkan baris `files` (pemilik `serialproof`), tandai foto `done`; lalu buang berkas sementara.
 * Galat sementara (Drive) diulang oleh runner; galat permanen (gambar rusak, berkas hilang) membuat foto `failed`
 * dengan alasan ringkas, berkas asli dipertahankan agar `serialProofs.retry` dapat memprosesnya ulang.
 *
 * Mode `restamp` (keputusan pemilik 2026-12-26) memakai langkah yang sama untuk foto `done`: sumbernya berkas bercap yang
 * dipotong footernya (berkas asli tak disimpan lagi). Foto TETAP `done` dan berkas lamanya terpasang sampai pengganti
 * siap, lalu tersimpan sebagai riwayat (`snapshot.previous`); gagal = foto lama utuh dan alasannya di `last_error`.
 */

const DRIVE_MIME = 'image/webp';
const GENERIC_ERROR = 'Foto gagal diproses. Coba lagi nanti.';
const MAX_ERROR_LENGTH = 300;
/**
 * Batas percobaan MEMUAT gambar untuk cap, dihitung permanen di `serial_proof_photos.attempts` (naik saat langkah 0
 * mulai memuat gambar). Hitungan di memori runner hilang bila proses mati (mis. OOM), sehingga tanpa ini foto yang
 * membunuh proses akan diulang tanpa batas; di sini percobaan ke-4 langsung `failed` tanpa memuat gambar.
 */
export const PROOF_MAX_STAMP_ATTEMPTS = 3;

interface ProofJobState extends Record<string, unknown> {
  /** Nama berkas sementara hasil bercap (belum di Drive). */
  stamped?: string;
  width?: number;
  height?: number;
  size?: number;
  /** Tinggi footer hasil; dicatat di snapshot foto. */
  footer?: number;
  /** Tujuan QR hasil; dicatat di snapshot foto. */
  qrUrl?: string | null;
  /** Mode `restamp`: berkas yang dicap ulang dan data cap barunya. */
  fromFileId?: string;
  snapshotJson?: string;
  /** Ditulis SEBELUM mengunggah: bila ada saat langkah unggah dimulai, langkah ini pengulangan (cek Drive dulu). */
  uploading?: boolean;
  driveId?: string;
  /** Penyimpanan lokal: id baris `files` yang dialokasikan saat unggah (kunci berkas di disk) dan penanda isinya sudah tertulis. */
  fileId?: string;
  placed?: boolean;
  /** Alasan ringkas galat terakhir (dibaca `onFail`). */
  lastError?: string;
}

function stateOf(ctx: StepContext): ProofJobState {
  return ctx.state as ProofJobState;
}

function photoIdOf(ctx: StepContext): string {
  try {
    const input: unknown = JSON.parse(ctx.job.input);
    const id = (input as { photoId?: unknown } | null)?.photoId;
    if (typeof id === 'string' && id !== '') return id;
  } catch {
    // jatuh ke galat di bawah
  }
  throw appError('INTERNAL', 'Masukan job foto bukti tidak valid');
}

function isRestamp(ctx: StepContext): boolean {
  try {
    return (JSON.parse(ctx.job.input) as { restamp?: unknown } | null)?.restamp === true;
  } catch {
    return false;
  }
}

function storeOf(env: Env): ProofStore {
  if (!env.PROOF_STORE) {
    throw appError('UNAVAILABLE', 'Penyimpanan sementara foto bukti belum dikonfigurasi');
  }
  return env.PROOF_STORE;
}

function parseSnapshot(text: string): ProofSnapshot {
  try {
    const value = JSON.parse(text) as Partial<ProofSnapshot> | null;
    if (
      value &&
      typeof value.serial === 'string' &&
      typeof value.actorName === 'string' &&
      typeof value.savedAt === 'string'
    ) {
      return value as ProofSnapshot;
    }
  } catch {
    // jatuh ke galat di bawah
  }
  throw appError('INTERNAL', 'Data cap foto tidak valid');
}

/** Foto masih milik job ini (`queued`/`processing`)? Selain itu job tak perlu mengerjakan apa pun. */
function inFlight(proof: ProofRow | null): proof is ProofRow {
  return proof !== null && (proof.state === 'queued' || proof.state === 'processing');
}

/** Foto yang masih harus dikerjakan job ini: `done` berberkas untuk `restamp`, selain itu `inFlight`. */
function workable(ctx: StepContext, proof: ProofRow | null): proof is ProofRow {
  return isRestamp(ctx) ? proof?.state === 'done' && proof.fileId !== '' : inFlight(proof);
}

/** Alamat halaman publik hasil Form QC untuk QR pada cap; `null` bila serial tak punya hasil dengan tautan aktif. */
async function publicUrlOf(env: Env, proof: ProofRow): Promise<string | null> {
  const origin = (env.APP_ORIGIN ?? '').replace(/\/+$/, '');
  if (origin === '') return null;
  const token = await findPublicTokenForStamp(env.DB, proof.serialId, proof.eventId);
  return token === null ? null : `${origin}/hasil-qc/${token}`;
}

/**
 * Bahan cap ulang. Nomor, merk, tipe, BU, dan lokasi menurut Serial Number SAAT INI; hanya waktu Simpan yang tetap
 * (keputusan pemilik 2026-12-26). Sumbernya selalu versi PERTAMA foto, jadi mutu tidak turun berulang. `null` bila
 * serialnya terhapus atau cap terpasang sudah sama.
 */
async function restampSource(
  env: Env,
  proof: ProofRow,
  url: string | null,
): Promise<{ bytes: Uint8Array; cropFooter: number; snapshot: ProofSnapshot } | null> {
  const serial = await loadSerialRowAny(env.DB, proof.serialId);
  if (serial?.deleted_at !== '') return null;
  const old = parseSnapshot(proof.snapshotJson);
  const snapshot: ProofSnapshot = {
    ...old,
    serial: [serial.serial, serial.serial2].filter((value) => value !== '').join(' / '),
    brand: serial.brand_name ?? '',
    model: (serial.model ?? '').trim(),
    buCode: serial.bu_code,
    locationName: serial.location_name ?? '',
  };
  if (
    old.footer !== undefined &&
    old.qrUrl === url &&
    stampLines(old).join('\n') === stampLines(snapshot).join('\n')
  ) {
    return null;
  }
  // `at` diperbarui saat berkasnya benar-benar digantikan (`finishStep`).
  const latest = {
    fileId: proof.fileId,
    at: nowIso(env),
    footer: old.footer ?? legacyFooterHeight(proof.width, old),
  };
  const previous = [...(old.previous ?? []), latest];
  // Berkas versi pertama hilang (mis. dihapus manual di Drive): versi terbaru masih dapat dipakai.
  for (const version of [previous[0] ?? latest, latest]) {
    const file = await readProofFileBytes(env, version.fileId, proof.serialId);
    if (file) {
      return {
        bytes: file.bytes,
        cropFooter: version.footer,
        snapshot: { ...snapshot, previous },
      };
    }
  }
  throw appError('VALIDATION', 'Berkas foto sudah tidak ada');
}

/** Mencatat alasan ringkas untuk `onFail` lalu melempar ulang galatnya (galat bukan AppError dijadikan pesan umum). */
function remember(ctx: StepContext, error: unknown): never {
  stateOf(ctx).lastError = (isAppError(error) ? error.message : GENERIC_ERROR).slice(
    0,
    MAX_ERROR_LENGTH,
  );
  throw error;
}

async function stampStep(ctx: StepContext): Promise<{ progress: number }> {
  const { env } = ctx;
  const state = stateOf(ctx);
  const restamp = isRestamp(ctx);
  const proof = await findProof(env.DB, photoIdOf(ctx));
  if (!workable(ctx, proof)) return { progress: 99 };
  const store = storeOf(env);
  if (state.stamped && (await store.read(state.stamped))) return { progress: 33 };
  if (!restamp) {
    await env.DB.batch([
      setProofState(env.DB, proof.id, {
        state: 'processing',
        expectState: 'queued',
        now: nowIso(env),
      }),
    ]);
    // Ukuran tercatat dari header saat unggah: foto di atas batas (mis. diunggah sebelum batas diturunkan) gagal di sini,
    // sebelum berkas dibaca dan tanpa menghabiskan percobaan.
    const sizeError = proofSizeError(proof.width, proof.height);
    if (sizeError !== null) throw appError('VALIDATION', sizeError);
  }
  // Hitung percobaan SEBELUM memuat apa pun (permanen di basis data: bertahan walau proses mati di tengah cap).
  await env.DB.prepare('UPDATE serial_proof_photos SET attempts = attempts + 1 WHERE id = ?')
    .bind(proof.id)
    .run();
  const attempted = await findProof(env.DB, proof.id);
  if ((attempted?.attempts ?? 0) > PROOF_MAX_STAMP_ATTEMPTS) {
    throw appError(
      'VALIDATION',
      restamp
        ? 'Cap foto berulang kali gagal diperbarui. Coba lagi nanti.'
        : 'Foto berulang kali gagal diproses. Coba lagi nanti, atau buang lalu unggah ulang.',
    );
  }
  const url = await publicUrlOf(env, proof);
  let source: { bytes: Uint8Array; cropFooter?: number; snapshot: ProofSnapshot };
  if (restamp) {
    const current = await restampSource(env, proof, url);
    if (!current) return { progress: 99 };
    source = current;
  } else {
    const original = proof.stagedName === '' ? null : await store.read(proof.stagedName);
    if (!original) throw appError('VALIDATION', 'Berkas sementara foto sudah tidak ada');
    source = { bytes: original, snapshot: parseSnapshot(proof.snapshotJson) };
  }
  let result: Awaited<ReturnType<typeof stampPhoto>>;
  try {
    result = await stampPhoto({ ...source, url });
  } catch (error) {
    // Galat selain AppError (mis. zlib) berarti isi gambar tak dapat diproses: permanen, bukan gangguan sementara.
    if (isAppError(error)) throw error;
    throw appError('VALIDATION', 'Berkas bukan gambar yang dapat diproses');
  }
  const stampedName = newStagedName();
  await store.write(stampedName, result.bytes);
  state.stamped = stampedName;
  state.width = result.width;
  state.height = result.height;
  state.size = result.bytes.length;
  state.footer = result.footer;
  state.qrUrl = url;
  if (restamp) {
    state.fromFileId = proof.fileId;
    state.snapshotJson = JSON.stringify({ ...source.snapshot, footer: result.footer, qrUrl: url });
  }
  return { progress: 33 };
}

async function uploadStep(ctx: StepContext): Promise<{ progress: number }> {
  const { env } = ctx;
  const state = stateOf(ctx);
  const proof = await findProof(env.DB, photoIdOf(ctx));
  if (!workable(ctx, proof) || (isRestamp(ctx) && !state.stamped)) return { progress: 99 };
  if (state.driveId || state.placed) return { progress: 66 };
  const store = storeOf(env);
  const bytes = state.stamped ? await store.read(state.stamped) : null;
  if (!bytes) throw appError('INTERNAL', 'Hasil cap foto hilang');
  if (defaultStorage(env) === 'local') {
    // Kunci lokal = id baris `files` (dialokasikan sekali); `put` atomik, jadi pengulangan cukup memeriksa `exists`.
    const fileId = state.fileId ?? newId();
    state.fileId = fileId;
    await ctx.save(); // id tercatat sebelum menulis: crash di antara keduanya tak meninggalkan berkas tanpa rujukan
    const local = storeFor(env, 'local');
    if (!(await local.exists(fileId))) await local.put(fileId, bytes, { size: bytes.length });
    state.placed = true;
    await ctx.save();
    return { progress: 66 };
  }
  const folderId =
    (await folderIdOf(env, SETTING_DRIVE_FOLDER_ID)) || (await ensureDriveFolder(env));
  // Cap ulang memakai nama per job: pencarian pengulangan di bawah tak boleh menemukan berkas lama foto yang sama.
  const name = `proof-${proof.id}${isRestamp(ctx) ? `-${ctx.job.id}` : ''}.webp`;
  const bridge = getBridge(env);
  if (state.uploading) {
    // Pengulangan sesudah unggah yang mungkin sudah sampai ke Drive: pakai berkas bernama sama, jangan ganda.
    const page = await viaBridge(() => bridge.listFolder(folderId, { name, pageSize: 10 }));
    const existing = page.files.find((entry) => entry.name === name);
    if (existing) {
      state.driveId = existing.id;
      await ctx.save();
      return { progress: 66 };
    }
  } else {
    state.uploading = true;
    await ctx.save();
  }
  const uploaded = await viaBridge(() => bridge.uploadFile(folderId, name, DRIVE_MIME, bytes));
  state.driveId = uploaded.id;
  await ctx.save();
  return { progress: 66 };
}

async function finishStep(
  ctx: StepContext,
): Promise<{ progress: number; done: { result: string } }> {
  const { env } = ctx;
  const state = stateOf(ctx);
  const proof = await findProof(env.DB, photoIdOf(ctx));
  // Proses mati sesudah penukaran tercatat: job diulang, padahal cap baru (id lokal yang sama) sudah terpasang.
  const swappedBefore = isRestamp(ctx) && state.placed === true && proof?.fileId === state.fileId;
  if (!workable(ctx, proof) || swappedBefore || (isRestamp(ctx) && !state.fromFileId)) {
    await dropLeftovers(env, state);
    return { progress: 100, done: { result: 'dilewati' } };
  }
  if (!(state.driveId || state.placed) || !state.size || !state.width || !state.height) {
    throw appError('INTERNAL', 'Hasil unggah foto tidak lengkap');
  }
  const now = nowIso(env);
  const storage: FileStorage = state.placed ? 'local' : 'drive';
  const fileId = state.placed ? (state.fileId as string) : newId();
  const insertFile = insertFileStmt(env.DB, {
    id: fileId,
    driveId: state.driveId ?? '',
    storage,
    mime: DRIVE_MIME,
    size: state.size,
    width: state.width,
    height: state.height,
    ownerType: 'serialproof',
    ownerId: proof.serialId,
    createdAt: now,
    createdBy: proof.createdBy,
    status: 'active',
  });
  if (state.fromFileId && state.snapshotJson) {
    const snapshot = parseSnapshot(state.snapshotJson);
    const replaced = snapshot.previous?.at(-1);
    if (replaced) replaced.at = now;
    const swapped = await swapStampedFile(env, proof, insertFile, {
      fromFileId: state.fromFileId,
      fileId,
      snapshotJson: JSON.stringify(snapshot),
      width: state.width,
      height: state.height,
      size: state.size,
      now,
    });
    await dropLeftovers(env, state);
    return { progress: 100, done: { result: swapped ? fileId : 'dilewati' } };
  }
  await env.DB.batch([
    insertFile,
    setProofState(env.DB, proof.id, {
      state: 'done',
      fileId,
      mime: DRIVE_MIME,
      width: state.width,
      height: state.height,
      size: state.size,
      // Tanpa `footer` = dicap image sebelum 2026-12-26 yang jobnya diselesaikan di sini: tinggi lama tetap berlaku.
      ...(state.footer === undefined
        ? {}
        : {
            snapshotJson: JSON.stringify({
              ...parseSnapshot(proof.snapshotJson),
              footer: state.footer,
              qrUrl: state.qrUrl ?? null,
            }),
          }),
      lastError: '',
      now,
    }),
  ]);
  // Sesudah komit: berkas sementara tak lagi dibutuhkan (gagal membuang = yatim di disk, tak mengganggu hasil).
  const store = storeOf(env);
  for (const name of [state.stamped, proof.stagedName]) {
    if (name) await store.remove(name).catch(() => undefined);
  }
  if (state.driveId) await dropCachedFile(env, state.driveId);
  return { progress: 100, done: { result: fileId } };
}

/** Hasil cap ulang yang tak jadi dipakai: berkas sementara dan unggahan yang belum terpasang dibuang. */
async function dropLeftovers(env: Env, state: ProofJobState): Promise<void> {
  await discardUnattachedPlaced(env, state);
  if (state.stamped && env.PROOF_STORE) {
    await env.PROOF_STORE.remove(state.stamped).catch(() => undefined);
  }
}

/**
 * SATU `batch()` cap ulang: sisipkan berkas baru, tukar penunjuk foto (CAS atas berkas yang dicap; berkas lama tetap
 * disimpan sebagai riwayat), dan bangun ulang PDF hasil QC kejadian itu. `false` bila foto keburu berubah (tak ada yang ditulis).
 */
async function swapStampedFile(
  env: Env,
  proof: ProofRow,
  insertFile: DbStatement,
  args: Parameters<typeof swapProofFileStmt>[2],
): Promise<boolean> {
  const resultId = await findQcResultIdByEvent(env.DB, proof.serialId, proof.eventId);
  // Beberapa foto dicap ulang berurutan: job PDF yang belum mulai menggambar akan memuat semuanya, jangan ditumpuk.
  const waiting =
    resultId === null
      ? null
      : await findActiveJob(env, 'serial_qc_pdf', { path: '$.resultId', value: resultId });
  try {
    await env.DB.batch([
      insertFile,
      swapProofFileStmt(env.DB, proof.id, args),
      previousChangedRowGuard(env.DB),
      ...(resultId === null || waiting?.step === 0 ? [] : requeueQcPdfStmts(env, resultId)),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) return false;
    throw error;
  }
  return true;
}

export const serialProofHandler: JobHandler = {
  async run(ctx) {
    try {
      switch (ctx.job.step) {
        case 0:
          return await stampStep(ctx);
        case 1:
          return await uploadStep(ctx);
        default:
          return await finishStep(ctx);
      }
    } catch (error) {
      return remember(ctx, error);
    }
  },
  async onFail(ctx) {
    const { env } = ctx;
    const state = stateOf(ctx);
    const message = state.lastError ?? GENERIC_ERROR;
    const proofId = (() => {
      try {
        return photoIdOf(ctx);
      } catch {
        return null;
      }
    })();
    // Berkas yang sudah terunggah tapi tak jadi dipakai dibuang agar percobaan ulang tak menggandakannya.
    // Hanya bila belum terpasang di baris `files` aktif (job yang sudah komit lalu gagal tak boleh membuang berkas pakai).
    await dropLeftovers(env, state);
    if (proofId === null) return;
    const now = nowIso(env);
    if (isRestamp(ctx)) {
      // Foto lama tetap terpasang; hanya alasannya yang dicatat.
      await setProofState(env.DB, proofId, {
        state: 'done',
        expectState: 'done',
        lastError: message,
        now,
      }).run();
      return;
    }
    // Berkas asli (`staged_name`) dipertahankan untuk `serialProofs.retry`. Notifikasi "foto bermasalah" untuk pelaku
    // dipasang di batch yang sama dan hanya bila baris foto benar-benar berpindah ke `failed` (tanpa ganda bila diulang).
    await env.DB.batch([
      setProofState(env.DB, proofId, {
        state: 'failed',
        expectState: 'processing',
        lastError: message,
        now,
      }),
      setProofState(env.DB, proofId, {
        state: 'failed',
        expectState: 'queued',
        lastError: message,
        now,
      }),
      proofFailedNotificationStmt(env.DB, proofId, now),
    ]);
    wakeNotifications();
  },
};
