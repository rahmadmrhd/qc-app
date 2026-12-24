import { appError } from '@server/core/errors';
import { createLimiter } from '@server/modules/dashboard/limiter';
import type { FileSize } from '@shared/files';
import sharp from 'sharp';

/** Batas piksel masukan (anti bom dekompresi; keputusan spek penyimpanan berkas lokal §3.4). */
export const RESIZE_PIXEL_LIMIT = 50_000_000;
/** Resize bersamaan paling banyak ini di seluruh proses; sisanya antre (sharp memakai CPU dan memori besar). */
export const RESIZE_CONCURRENCY = 2;

const limiter = createLimiter(RESIZE_CONCURRENCY);

/** Antrean resize maksimum yang boleh menunggu slot; selebihnya ditolak cepat (cegah antrean dan memori tak terbatas). */
export const RESIZE_MAX_WAITING = 32;

/**
 * Mengecilkan gambar ke lebar/tinggi maks. `width` (rasio terjaga, tanpa perbesaran, orientasi EXIF dihormati)
 * dan mengeluarkan WebP. Galat sharp dibungkus pesan generik agar jalur dan versi pustaka tak bocor.
 */
export function resizeImage(
  bytes: Uint8Array,
  width: FileSize,
): Promise<{ bytes: Uint8Array; mime: 'image/webp' }> {
  return resizeWith(async () => bytes, width);
}

/**
 * Seperti `resizeImage`, tetapi berkas asli dibaca (`readOriginal`) DI DALAM slot semafor: byte gambar besar dari
 * Drive/disk tidak menumpuk di memori selagi menunggu giliran. Antrean dibatasi `RESIZE_MAX_WAITING`; lebih dari itu
 * = `UNAVAILABLE` (klien mencoba lagi). `readOriginal` mengembalikan `null` bila isinya tak ada.
 */
export function resizeWith(
  readOriginal: () => Promise<Uint8Array | null>,
  width: FileSize,
): Promise<{ bytes: Uint8Array; mime: 'image/webp' }> {
  if (limiter.waiting >= RESIZE_MAX_WAITING) {
    return Promise.reject(appError('UNAVAILABLE', 'Server sibuk, coba lagi'));
  }
  return limiter.run(async () => {
    const original = await readOriginal();
    if (original === null) throw appError('NOT_FOUND', 'Isi berkas tidak ditemukan');
    try {
      const out = await sharp(original, { limitInputPixels: RESIZE_PIXEL_LIMIT })
        .rotate()
        .resize(width, width, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
      return { bytes: new Uint8Array(out), mime: 'image/webp' as const };
    } catch {
      throw appError('VALIDATION', 'Gambar tidak dapat diproses');
    }
  });
}
