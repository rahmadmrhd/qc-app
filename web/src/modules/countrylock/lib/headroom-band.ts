// Batas atas area terlihat untuk penampil: header aplikasi + bar headroom yang menempel, ditulis `HeadroomFrame` sebagai
// `--headroom-offset` (lihat `hooks/use-headroom.ts`: `calc(3.5rem + <tinggi bar>px)`). Nilainya diurai di sini, bukan
// diukur lewat elemen `position: fixed`: container query (`@container/ws`) menjadi containing block bagi turunan fixed,
// sehingga elemen semacam itu tidak berpatokan ke viewport.

const TERM = /(\d*\.?\d+)(px|rem)/g;

/**
 * Menjumlahkan suku `px` dan `rem` pada nilai seperti `calc(3.5rem + 80px)` atau `56px`; `null` bila tak ada satu pun.
 * Hanya penjumlahan (satu-satunya bentuk yang dibuat `headroomOffset`).
 */
export function parseLengthPx(value: string, rootFontPx: number): number | null {
  let total = 0;
  let found = false;
  for (const match of value.matchAll(TERM)) {
    const amount = Number(match[1]);
    if (!Number.isFinite(amount)) continue;
    total += match[2] === 'rem' ? amount * rootFontPx : amount;
    found = true;
  }
  return found ? total : null;
}

function rootFontPx(): number {
  const size = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : 16;
}

/**
 * `--headroom-offset` yang berlaku bagi `from`, dalam piksel: dicari ke atas pohon (ditulis inline pada kerangka halaman),
 * lalu lewat gaya terhitung. 0 bila tak ditemukan atau tak terbaca.
 */
export function readHeadroomBandTop(from: HTMLElement): number {
  const px = rootFontPx();
  for (let node: HTMLElement | null = from; node !== null; node = node.parentElement) {
    const inline = node.style.getPropertyValue('--headroom-offset');
    const value =
      inline !== '' ? inline : window.getComputedStyle(node).getPropertyValue('--headroom-offset');
    const parsed = parseLengthPx(value, px);
    if (parsed !== null) return parsed;
  }
  return 0;
}
