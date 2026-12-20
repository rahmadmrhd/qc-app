import { appError } from '@server/core/errors';
import { createLimiter } from '@server/modules/dashboard/limiter';
import type { FileSize } from '@shared/files';
import sharp from 'sharp';

/** Batas piksel masukan (anti bom dekompresi; keputusan spek penyimpanan berkas lokal §3.4). */
export const RESIZE_PIXEL_LIMIT = 50_000_000;
/** Resize bersamaan paling banyak ini di seluruh proses; sisanya antre (sharp memakai CPU dan memori besar). */
export const RESIZE_CONCURRENCY = 2;

const limiter = createLimiter(RESIZE_CONCURRENCY);

/**
 * Mengecilkan gambar ke lebar/tinggi maks. `width` (rasio terjaga, tanpa perbesaran, orientasi EXIF dihormati)
 * dan mengeluarkan WebP. Galat sharp dibungkus pesan generik agar jalur dan versi pustaka tak bocor.
 */
export function resizeImage(
  bytes: Uint8Array,
  width: FileSize,
): Promise<{ bytes: Uint8Array; mime: 'image/webp' }> {
  return limiter.run(async () => {
    try {
      const out = await sharp(bytes, { limitInputPixels: RESIZE_PIXEL_LIMIT })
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
