// Konversi dan penjepitan kotak penampil (piksel CSS ke DIP, jepit ke area konten). Murni.
import type { Rect } from './types';

/** Ukuran minimum penampil; di bawah ini penampil disembunyikan. */
export const VIEWER_MIN = { width: 320, height: 200 } as const;

/** Mengalikan kotak dengan faktor zoom jendela lalu membulatkan ke bilangan bulat. */
export function toDip(rect: Rect, zoomFactor: number): Rect {
  return {
    x: Math.round(rect.x * zoomFactor),
    y: Math.round(rect.y * zoomFactor),
    width: Math.round(rect.width * zoomFactor),
    height: Math.round(rect.height * zoomFactor),
  };
}

/** Menjepit kotak ke dalam area konten. `null` bila lebar atau tinggi hasilnya kurang dari 1. */
export function clampRect(rect: Rect, content: { width: number; height: number }): Rect | null {
  const x0 = Math.max(0, Math.min(rect.x, content.width));
  const y0 = Math.max(0, Math.min(rect.y, content.height));
  const x1 = Math.max(0, Math.min(rect.x + rect.width, content.width));
  const y1 = Math.max(0, Math.min(rect.y + rect.height, content.height));
  const width = x1 - x0;
  const height = y1 - y0;
  if (width < 1 || height < 1) return null;
  return { x: x0, y: y0, width, height };
}

/** Kotak cukup besar untuk ditampilkan (minimum `VIEWER_MIN`). */
export function isUsableRect(rect: Rect): boolean {
  return rect.width >= VIEWER_MIN.width && rect.height >= VIEWER_MIN.height;
}
