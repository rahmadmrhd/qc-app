import type { Env } from '@server/core/env';
import { folderIdOf, SETTING_DRIVE_FOLDER_ID } from '@server/core/settings';
import { readPlaced } from '@server/modules/files/placement';
import { type FileRecord, findActiveFile } from '@server/modules/files/repo';
import { ensureNamedFolder } from '@server/modules/files/service';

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
