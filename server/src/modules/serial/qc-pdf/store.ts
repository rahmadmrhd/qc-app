import type { Env } from '@server/core/env';
import { folderIdOf, SETTING_DRIVE_FOLDER_ID } from '@server/core/settings';
import { liveWhere } from '@server/core/soft-delete';
import { readPlaced } from '@server/modules/files/placement';
import { type FileRecord, findActiveFile } from '@server/modules/files/repo';
import { ensureNamedFolder } from '@server/modules/files/service';
import { isImageMime } from '@shared/files';

/**
 * Penyimpanan PDF hasil Form QC (Drive, atau disk lokal bila `FILES_STORAGE_DEFAULT=local`); folder Drive: subfolder `qc-forms` di bawah `GOOGLE_ROOT_FOLDER_ID` (subfolder langsung dari
 * folder induk otomatis diizinkan penjaga klien Google; idnya dicatat di tabel `settings`, tanpa variabel `.env` baru).
 */
export const QC_FORMS_FOLDER_SETTING = 'QC_FORMS_FOLDER_ID';
export const QC_FORMS_FOLDER_NAME = 'qc-forms';
export const QC_PDF_MIME = 'application/pdf';
/** Sisi terpanjang foto di PDF (piksel): cukup tajam untuk A4 dua kolom dan menjaga berkas kecil. */
const PDF_PHOTO_MAX_SIDE = 1400;
const PDF_PHOTO_QUALITY = 82;

export function ensureQcFormsFolder(env: Env): Promise<string> {
  return ensureNamedFolder(env, QC_FORMS_FOLDER_SETTING, QC_FORMS_FOLDER_NAME);
}

/** Nama unduhan `qc-<SN>.pdf`: hanya huruf, angka, titik, garis bawah, dan strip; selain itu menjadi `_`. */
export function qcPdfFilename(serial: string): string {
  const clean = serial
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._]+|_+$/g, '')
    .slice(0, 80);
  return `qc-${clean === '' ? 'hasil' : clean}.pdf`;
}

/** Isi PDF menurut penyimpanannya; `null` bila folder Drive belum dibuat atau berkasnya tak ada. Hak diperiksa pemanggil. */
export async function readQcPdfBytes(env: Env, file: FileRecord): Promise<Uint8Array | null> {
  const folderId = file.storage === 'local' ? '' : await folderIdOf(env, QC_FORMS_FOLDER_SETTING);
  return readPlaced(env, file, folderId);
}

/**
 * Memuat isi PDF milik satu hasil Form QC dari Drive: memeriksa baris `files` aktif milik `serialqc/<resultId>` lalu
 * membaca byte-nya lewat cache/Drive. Satu jalur bersama untuk rute berizin `serialQcResults.pdf` dan rute publik.
 */
export async function loadQcResultPdfFile(
  env: Env,
  record: { id: string; pdfFileId: string },
  serialNumber: string,
): Promise<{ bytes: Uint8Array; mime: typeof QC_PDF_MIME; filename: string } | null> {
  if (record.pdfFileId === '') return null;
  const file = await findActiveFile(env, record.pdfFileId);
  if (file?.ownerType !== 'serialqc' || file.ownerId !== record.id) return null;
  const bytes = await readQcPdfBytes(env, file);
  if (!bytes) return null;
  return { bytes, mime: QC_PDF_MIME, filename: qcPdfFilename(serialNumber.trim()) };
}

/** Foto bukti (berkas `serialproof` milik serial ini) dari Drive; `null` bila tak tercatat atau isinya tak ada. */
export async function readProofFileBytes(
  env: Env,
  fileId: string,
  serialId: string,
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const record = await findActiveFile(env, fileId);
  if (record?.ownerType !== 'serialproof' || record.ownerId !== serialId) return null;
  const folderId = record.storage === 'local' ? '' : await folderIdOf(env, SETTING_DRIVE_FOLDER_ID);
  const bytes = await readPlaced(env, record, folderId);
  return bytes ? { mime: record.mime, bytes } : null;
}

/** Sisi terpanjang logo BU di kop PDF (piksel). */
const PDF_LOGO_MAX_SIDE = 800;
/** Luas logo yang boleh di-decode (sekitar 64 MB RGBA); lebih besar = PDF tanpa logo, bukan proses yang kehabisan memori. */
const PDF_LOGO_MAX_PIXELS = 16_000_000;

/** Baris berkas logo BU (BU hidup, berkas gambar aktif); `null` bila BU tanpa logo. */
export async function findBuLogo(env: Env, buId: string): Promise<FileRecord | null> {
  const row = await env.DB.prepare(
    `SELECT logo_file_id FROM business_units WHERE id = ? AND ${liveWhere()}`,
  )
    .bind(buId)
    .first<{ logo_file_id: string }>();
  const fileId = row?.logo_file_id.trim() ?? '';
  if (fileId === '') return null;
  const record = await findActiveFile(env, fileId);
  return record && isImageMime(record.mime) ? record : null;
}

/**
 * Hasil olah logo menurut id berkas (isi berkas tak berubah; ganti logo = id baru), agar rute publik tak membaca dan
 * meng-encode ulang tiap permintaan. Janji disimpan supaya permintaan serentak berbagi satu olahan; gagal tak disimpan.
 */
const LOGO_CACHE_MAX = 16;
const logoCache = new Map<string, Promise<Uint8Array | null>>();

/**
 * Logo BU untuk kop PDF, selalu PNG (transparansi utuh). `null` bila BU tanpa logo, berkasnya hilang, atau tak terbaca:
 * PDF tetap jadi tanpa logo. Gangguan penyimpanan dilempar supaya langkah job diulang.
 */
export async function loadBuLogoForPdf(
  env: Env,
  buId: string,
): Promise<{ bytes: Uint8Array; mime: 'image/png' } | null> {
  const record = await findBuLogo(env, buId);
  if (!record) return null;
  let cached = logoCache.get(record.id);
  if (!cached) {
    cached = renderBuLogo(env, record);
    const oldest = logoCache.size >= LOGO_CACHE_MAX ? logoCache.keys().next().value : undefined;
    if (oldest !== undefined) logoCache.delete(oldest);
    logoCache.set(record.id, cached);
    const forget = () => logoCache.delete(record.id);
    cached.then((value) => value ?? forget(), forget);
  }
  const bytes = await cached;
  return bytes ? { bytes, mime: 'image/png' } : null;
}

async function renderBuLogo(env: Env, record: FileRecord): Promise<Uint8Array | null> {
  const folderId = record.storage === 'local' ? '' : await folderIdOf(env, SETTING_DRIVE_FOLDER_ID);
  const bytes = await readPlaced(env, record, folderId);
  if (!bytes) return null;
  try {
    const meta = await new Bun.Image(bytes).metadata();
    if (meta.width * meta.height > PDF_LOGO_MAX_PIXELS) return null;
    const scale = Math.min(1, PDF_LOGO_MAX_SIDE / Math.max(meta.width, meta.height));
    const image = new Bun.Image(bytes).resize(
      Math.max(1, Math.round(meta.width * scale)),
      Math.max(1, Math.round(meta.height * scale)),
    );
    return await image.png().bytes();
  } catch {
    return null;
  }
}

/**
 * Foto untuk PDF: renderer hanya memahami JPEG/PNG, sedangkan foto bukti tersimpan WebP. WebP diubah ke JPEG (dikecilkan
 * bila terlalu besar); gagal mengubah = berkas asli diteruskan (renderer menandainya \"tidak dapat dibaca\", PDF tetap jadi).
 */
export async function photoForPdf(
  bytes: Uint8Array,
  mime: string,
): Promise<{ bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' | 'image/webp' }> {
  if (mime === 'image/jpeg' || mime === 'image/png') return { bytes, mime };
  try {
    const image = new Bun.Image(bytes);
    const meta = await image.metadata();
    const longest = Math.max(meta.width, meta.height);
    const scale = longest > PDF_PHOTO_MAX_SIDE ? PDF_PHOTO_MAX_SIDE / longest : 1;
    const source =
      scale < 1
        ? new Bun.Image(bytes).resize(
            Math.max(1, Math.round(meta.width * scale)),
            Math.max(1, Math.round(meta.height * scale)),
          )
        : new Bun.Image(bytes);
    return { bytes: await source.jpeg({ quality: PDF_PHOTO_QUALITY }).bytes(), mime: 'image/jpeg' };
  } catch {
    return { bytes, mime: 'image/webp' };
  }
}
