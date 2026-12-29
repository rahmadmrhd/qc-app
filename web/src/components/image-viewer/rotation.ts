import type { PhotoRotation } from '@shared/contract';
import type { CSSProperties } from 'react';

/** Dimensi tampilan setelah rotasi 90/270 menukar lebar dan tinggi. */
export function rotatedDimensions(
  width: number,
  height: number,
  rotation: PhotoRotation,
): { width: number; height: number } {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

/**
 * Gaya CSS `<img>` di dalam bingkai ber-`aspect-ratio` sesuai `rotatedDimensions(width, height, rotation)`.
 * Memakai persentase eksak terhadap dimensi bingkai tanpa `container-type: size` (yang mengganggu `aspect-ratio`
 * dan flex di peramban).
 */
export function rotatedImageStyle(
  rotation: PhotoRotation,
  width?: number,
  height?: number,
): CSSProperties | undefined {
  if (rotation === 0) return undefined;
  if (rotation === 180) return { transform: 'rotate(180deg)' };
  const hasDimensions = Boolean(width && width > 0 && height && height > 0);
  const w = hasDimensions ? (width as number) : 4;
  const h = hasDimensions ? (height as number) : 3;
  return {
    top: '50%',
    left: '50%',
    right: 'auto',
    bottom: 'auto',
    width: `${(w / h) * 100}%`,
    height: `${(h / w) * 100}%`,
    maxWidth: 'none',
    maxHeight: 'none',
    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
  };
}

/** Selisih sudut (derajat) dalam rentang (-180, 180], agar lewat batas ±180° tidak melompat. */
export function angleDelta(from: number, to: number): number {
  const delta = (((to - from) % 360) + 360) % 360;
  return delta > 180 ? delta - 360 : delta;
}

/** Putaran dua jari dibulatkan ke kelipatan 90°; di bawah 40° dianggap cubit biasa (0). */
export function snapRotation(delta: number): number {
  const steps = Math.floor((Math.abs(delta) + 50) / 90);
  return steps === 0 ? 0 : Math.sign(delta) * steps * 90;
}

export function turn(rotation: PhotoRotation, delta: number): PhotoRotation {
  return ((((rotation + delta) % 360) + 360) % 360) as PhotoRotation;
}

/** Geser mendatar yang jelas: 1 = gambar berikutnya, -1 = sebelumnya, 0 = bukan geser. */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}
