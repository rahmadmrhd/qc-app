// Pembersihan teks bebas dari karakter kontrol. Murni, tanpa impor, dipakai bersama oleh Postel dan notifikasi.

/** Pengatur arah teks Unicode (bidi) sebagai rentang kode, awal dan akhir termasuk. */
export const BIDI_RANGES: readonly (readonly [number, number])[] = [
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
];

function isBidi(code: number): boolean {
  return BIDI_RANGES.some(([from, to]) => code >= from && code <= to);
}

/** Karakter kontrol (C0, DEL, C1 NEL), pemisah baris/paragraf Unicode, dan pengatur arah teks (bidi). */
function isControlOrBidi(code: number): boolean {
  return (
    code <= 0x1f ||
    code === 0x7f ||
    (code >= 0x80 && code <= 0x9f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    isBidi(code)
  );
}

/**
 * Apakah `text` memuat pengatur arah teks Unicode (U+061C, U+200E/F, U+202A-202E, U+2066-2069). Berbeda dari
 * `hasControlChars`, baris baru dan karakter kontrol lain TIDAK dihitung, dan huruf Arab/Ibrani biasa lolos; dipakai
 * untuk teks multibaris (mis. pesan kejadian serial) yang boleh memuat baris baru.
 */
export function hasBidiControls(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (isBidi(text.charCodeAt(i))) return true;
  return false;
}

/** Apakah `text` memuat karakter kontrol, pemisah baris, atau pengatur arah teks. */
export function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (isControlOrBidi(text.charCodeAt(i))) return true;
  return false;
}

/** `text` dengan tiap karakter kontrol/pemisah baris/bidi diganti spasi, spasi beruntun dipadatkan, lalu dipangkas. */
export function stripControlChars(text: string): string {
  let result = '';
  for (let i = 0; i < text.length; i++) {
    result += isControlOrBidi(text.charCodeAt(i)) ? ' ' : text.charAt(i);
  }
  return result.replace(/ {2,}/g, ' ').trim();
}
