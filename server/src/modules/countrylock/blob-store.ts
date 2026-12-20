import { createHash } from 'node:crypto';
import type { DriveRange } from '@server/core/bridge-client';
import { getBridge, viaBridge } from '@server/core/bridge-client';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { defaultStorage, type FileStorage, storeFor } from '@server/core/file-store';
import { ensureNamedFolder } from '@server/modules/files/service';

/**
 * Penyimpanan biner bundel Country Lock (disk lokal bila `FILES_STORAGE_DEFAULT=local`, selain itu Google Drive), dinamai menurut sha256 isinya (satu salinan untuk semua berkas
 * dan bundel yang memakainya). Katalognya tabel `cl_blobs`. Folder = subfolder di bawah folder induk Google (otomatis
 * diizinkan penjaga folder klien Google) dan idnya dicatat di tabel `settings`: tanpa variabel `.env` baru.
 */

export const BLOB_FOLDER_SETTING = 'COUNTRYLOCK_FOLDER_ID';
export const BLOB_FOLDER_NAME = 'QC App Country Lock';
export const BLOB_MIME = 'application/octet-stream';
const LIST_PAGE_SIZE = 50;
/**
 * Berkas Drive sehat hanya dipakai ulang bila `createdTime`-nya lebih muda dari ini. HARUS di bawah masa tenggang
 * penyapu (`BLOB_ORPHAN_GRACE_MS` = 7 hari, `sweep.ts`): penyapu hanya menghapus berkas lebih tua dari itu, jadi berkas
 * yang kita pakai ulang tak pernah sedang dihapus penyapu (review perbaikan m1). Berkas lebih tua atau tanpa
 * `createdTime` dianggap tak ada: berkas baru diunggah dan yang lama dibiarkan untuk penyapu.
 */
export const BLOB_REUSE_MAX_AGE_MS = 6 * 24 * 60 * 60 * 1000;

const blobLocks = new Map<string, Promise<unknown>>();

/**
 * Mutex dalam-proses per sha256, dipakai BERSAMA `storeBlob` dan penyapu (`sweep.ts`): blob beralamat isi, jadi unggah ulang
 * isi yang sama dan penyapu bisa menyentuh berkas yang sama. Dengan kunci ini "periksa baris, lalu hapus berkas" milik
 * penyapu tak dapat menyelip di antara "tulis berkas, lalu sisip baris" milik `storeBlob`. Satu proses server saja (tidak
 * lintas proses; deploy memakai satu kontainer `qc-app`).
 */
export async function withBlobLock<T>(sha256: string, fn: () => Promise<T>): Promise<T> {
  const previous = blobLocks.get(sha256) ?? Promise.resolve();
  const run = previous.then(fn, fn);
  const tail = run.catch(() => undefined);
  blobLocks.set(sha256, tail);
  try {
    return await run;
  } finally {
    if (blobLocks.get(sha256) === tail) blobLocks.delete(sha256);
  }
}

export function ensureBlobFolder(env: Env): Promise<string> {
  return ensureNamedFolder(env, BLOB_FOLDER_SETTING, BLOB_FOLDER_NAME);
}

export interface BlobRef {
  sha256: string;
  size: number;
  /** Hanya blob Drive; blob lokal kosong (lokasi diturunkan dari sha256). */
  driveFileId: string;
  md5: string;
  storage: FileStorage;
}

export async function getBlob(env: Env, sha256: string): Promise<BlobRef | null> {
  const row = await env.DB.prepare(
    'SELECT sha256, size, drive_file_id, md5, storage FROM cl_blobs WHERE sha256 = ?',
  )
    .bind(sha256)
    .first<{
      sha256: string;
      size: number | string;
      drive_file_id: string;
      md5: string;
      storage: string;
    }>();
  return row === null
    ? null
    : {
        sha256: row.sha256,
        size: Number(row.size),
        driveFileId: row.drive_file_id,
        md5: row.md5,
        storage: row.storage === 'local' ? 'local' : 'drive',
      };
}

/**
 * Menyimpan biner ke Drive bila belum ada (idempoten): blob yang sudah tercatat tidak diunggah ulang; berkas Drive
 * bernama sama yang MD5 dan ukurannya cocok (sisa percobaan yang gagal setelah unggah) dipakai ulang; yang tak cocok
 * (cacat) dibuang; setelah unggah, MD5 dan ukuran dari Drive HARUS sama dengan hitungan lokal, kalau tidak berkas Drive
 * dibuang dan galat dilempar (pemanggil tidak menulis baris apa pun yang merujuk blob ini).
 *
 * Berkas kembar yang SEHAT (MD5 cocok) TIDAK pernah dibuang di sini: bisa jadi salah satunya sudah dirujuk `cl_blobs`
 * oleh unggahan serentak yang baru menyisip barisnya (balapan tiga arah, review akhir M4). Kembaran itu hanya
 * membuang ruang dan disapu `sweepOrphanBlobs` setelah masa tenggang.
 */
export function storeBlob(env: Env, blob: { sha256: string; bytes: Uint8Array }): Promise<void> {
  return withBlobLock(blob.sha256, () => storeBlobLocked(env, blob));
}

async function storeBlobLocked(
  env: Env,
  blob: { sha256: string; bytes: Uint8Array },
): Promise<void> {
  const known = await getBlob(env, blob.sha256);
  if (known !== null) {
    // Baris sudah ada: "sentuh" `created_at` agar penyapu (hanya menghapus baris tua) tak mengambilnya sebelum pemanggil
    // sempat merujuknya, dan pulihkan berkas lokal yang hilang (baris ada, berkas tidak).
    await env.DB.prepare('UPDATE cl_blobs SET created_at = ? WHERE sha256 = ?')
      .bind(nowIso(env), blob.sha256)
      .run();
    if (known.storage === 'local' && !(await storeFor(env, 'local').exists(blob.sha256))) {
      await storeFor(env, 'local').put(blob.sha256, blob.bytes, { size: blob.bytes.length });
    }
    return;
  }
  const md5 = createHash('md5').update(blob.bytes).digest('hex');
  const size = blob.bytes.length;
  if (defaultStorage(env) === 'local') {
    // Selalu ditulis ulang (atomik, sha256 diverifikasi store): berkas lama tanpa baris yang dipakai ulang mendapat waktu
    // ubah baru, jadi penyapu yatim (> 7 hari) tak dapat menghapusnya di antara tulis ini dan sisip baris di bawah.
    await storeFor(env, 'local').put(blob.sha256, blob.bytes, { size });
    await env.DB.prepare(
      "INSERT INTO cl_blobs (sha256, size, drive_file_id, md5, created_at, storage) VALUES (?, ?, '', ?, ?, 'local') ON DUPLICATE KEY UPDATE sha256 = sha256",
    )
      .bind(blob.sha256, size, md5, nowIso(env))
      .run();
    return;
  }
  const folderId = await ensureBlobFolder(env);
  const bridge = getBridge(env);

  const existing = [];
  let pageToken: string | undefined;
  do {
    const page = await viaBridge(() =>
      bridge.listFolder(folderId, {
        name: blob.sha256,
        pageSize: LIST_PAGE_SIZE,
        ...(pageToken === undefined ? {} : { pageToken }),
      }),
    );
    existing.push(...page.files.filter((entry) => entry.name === blob.sha256));
    pageToken = page.nextPageToken;
  } while (pageToken !== undefined);

  const healthy = (entry: { md5Checksum?: string; size: number }) =>
    entry.md5Checksum === md5 && entry.size === size;
  // Hanya berkas CACAT (MD5/ukuran tak cocok) yang dibuang; barisnya tak mungkin ada karena baris hanya ditulis setelah
  // verifikasi MD5, jadi menghapusnya tak dapat memutus rujukan yang sah.
  for (const entry of existing) {
    if (!healthy(entry)) await viaBridge(() => bridge.deleteFile(entry.id));
  }
  // Unggahan serentak mungkin sudah mencatat blob ini selagi kita membaca isi folder: pakai catatan itu.
  if ((await getBlob(env, blob.sha256)) !== null) return;
  const now = nowOf(env);
  const reusable = existing.find(
    (entry) =>
      healthy(entry) &&
      entry.createdTime !== undefined &&
      now - Date.parse(entry.createdTime) < BLOB_REUSE_MAX_AGE_MS,
  );
  let driveFileId = reusable?.id;
  if (driveFileId === undefined) {
    const result = await viaBridge(() =>
      bridge.uploadFile(folderId, blob.sha256, BLOB_MIME, blob.bytes, {
        appProperties: { sha256: blob.sha256, app: 'qc' },
      }),
    );
    if (result.md5Checksum !== md5 || result.size !== size) {
      try {
        await viaBridge(() => bridge.deleteFile(result.id));
      } catch (error) {
        console.error(
          `countrylock: berkas Drive cacat ${result.id} belum dapat dibuang: ${String(error)}`,
        );
      }
      throw appError('INTERNAL', 'Checksum biner di Drive tidak sama dengan berkas yang diunggah');
    }
    driveFileId = result.id;
  }
  await env.DB.prepare(
    "INSERT INTO cl_blobs (sha256, size, drive_file_id, md5, created_at, storage) VALUES (?, ?, ?, ?, ?, 'drive') ON DUPLICATE KEY UPDATE sha256 = sha256",
  )
    .bind(blob.sha256, size, driveFileId, md5, nowIso(env))
    .run();
}

export interface OpenedBlob {
  stream: ReadableStream<Uint8Array>;
  /** Ukuran SELURUH biner. */
  size: number;
  /** Rentang yang dialirkan (akhir dijepit ke ukuran) bila diminta. */
  range?: DriveRange;
}

/** Mengalirkan biner (seluruhnya atau satu rentang byte inklusif) dari penyimpanannya (lokal atau Drive); tak tercatat/tak ada = `NOT_FOUND`. */
export async function openBlob(env: Env, sha256: string, range?: DriveRange): Promise<OpenedBlob> {
  const blob = await getBlob(env, sha256);
  if (blob === null) throw appError('NOT_FOUND', 'Biner tidak ditemukan');
  if (
    range !== undefined &&
    (!Number.isSafeInteger(range.start) ||
      !Number.isSafeInteger(range.end) ||
      range.start < 0 ||
      range.end < range.start ||
      range.start >= blob.size)
  ) {
    throw appError('VALIDATION', 'Rentang byte tidak valid');
  }
  if (blob.storage === 'local') {
    const read = await storeFor(env, 'local').get(sha256, range);
    if (read === null) throw appError('NOT_FOUND', 'Biner tidak ditemukan');
    return {
      stream: read.body,
      size: blob.size,
      ...(read.range === undefined ? {} : { range: read.range }),
    };
  }
  const folderId = await ensureBlobFolder(env);
  const bridge = getBridge(env);
  const download = await viaBridge(() => bridge.downloadFile(blob.driveFileId, folderId, range));
  if (download === null) throw appError('NOT_FOUND', 'Biner tidak ditemukan');
  return {
    stream: download.body,
    size: blob.size,
    ...(download.range === undefined ? {} : { range: download.range }),
  };
}
