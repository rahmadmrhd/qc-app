import { base64ToBytes } from '../../../core/bytes';
import atlas from './font-atlas.json';
import { decodePngRgba } from './png';

/**
 * Font cap foto bukti QC: Poppins Medium (lisensi OFL; keputusan pemilik 2026-12-26, menggantikan font bitmap 5 x 9). Glyph
 * dirender sekali oleh `scripts/make-stamp-font.ts` menjadi satu gambar abu-abu, jadi server tidak bergantung pada font
 * sistem. Cakupan: ASCII cetak 32-126 ditambah titik tengah (U+00B7) dan elipsis (U+2026); karakter lain digambar `?`.
 */

/** Titik tengah dan elipsis yang dipakai cap di luar ASCII. */
export const MIDDLE_DOT = '·';
export const ELLIPSIS = '…';

/** Skala cap yang ukurannya sama dengan gambar glyph; skala lebih kecil diperkecil dari sini. */
export const ATLAS_SCALE = 8;
/** Ruang kosong di kiri tiap sel (piksel atlas), agar bagian huruf yang menjorok tidak terpotong. */
export const CELL_MARGIN = atlas.margin;

const INDEX = new Map([...atlas.chars].map((char, i) => [char, i]));
const indexOf = (char: string) => INDEX.get(char) ?? (INDEX.get('?') as number);

/** Karakter yang punya glyph (dipakai tes). */
export function glyphChars(): string[] {
  return [...INDEX.keys()];
}

/** Lebar teks dalam piksel atlas. */
export function textUnits(text: string): number {
  let total = 0;
  for (const char of text) total += atlas.advances[indexOf(char)] as number;
  return total;
}

export interface Glyph {
  width: number;
  height: number;
  /** Kecerahan 0-255 per piksel (0 = latar). */
  pixels: Uint8Array;
}

let decoded: ReturnType<typeof decodePngRgba> | null = null;

/** Penggambar glyph pada `scale` (1 sampai `ATLAS_SCALE`), diperkecil dengan merata-ratakan piksel. */
export async function loadGlyphs(scale: number): Promise<(char: string) => Glyph> {
  decoded ??= decodePngRgba(
    base64ToBytes(atlas.png),
    atlas.cellWidth * atlas.cellHeight * INDEX.size,
  );
  const image = await decoded;
  const ratio = ATLAS_SCALE / scale;
  const width = Math.floor(atlas.cellWidth / ratio);
  const height = Math.floor(atlas.cellHeight / ratio);
  const cache = new Map<number, Glyph>();
  return (char) => {
    const index = indexOf(char);
    const known = cache.get(index);
    if (known) return known;
    const pixels = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sum = 0;
        let count = 0;
        for (let sy = Math.floor(y * ratio); sy < (y + 1) * ratio; sy++) {
          for (let sx = Math.floor(x * ratio); sx < (x + 1) * ratio; sx++, count++) {
            sum += image.rgba[(sy * image.width + index * atlas.cellWidth + sx) * 4] as number;
          }
        }
        pixels[y * width + x] = Math.round(sum / count);
      }
    }
    const glyph = { width, height, pixels };
    cache.set(index, glyph);
    return glyph;
  };
}
