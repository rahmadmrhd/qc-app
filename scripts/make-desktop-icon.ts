/**
 * Pembangkit ikon aplikasi desktop (`desktop/assets/icon.ico`): monogram "QC" yang sama dengan ikon web/PWA, ditambah
 * lencana biru bergambar komputer agar keduanya tidak tertukar di taskbar, Start, dan desktop (keputusan pemilik
 * 2026-12-24).
 *
 * Jalankan: `bun run scripts/make-desktop-icon.ts`.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { encodePng, inGlyph, inRoundedSquare } from './make-pwa-icons';
import { DESKTOP_ICON } from './paths';

type Color = readonly [number, number, number];

const BG: Color = [0x0a, 0x0a, 0x0a];
const FG: Color = [0xfa, 0xfa, 0xfa];
export const BADGE_COLOR: Color = [0x25, 0x63, 0xeb];

/** Ukuran yang dipakai Windows (skala 100-200%) di judul jendela, tray, taskbar, dan Explorer. */
export const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256] as const;

const SUPERSAMPLE = 8;
/** Monogram dinaikkan agar tidak tertutup lencana. */
const GLYPH_SHIFT = 0.24;

function inBox(x: number, y: number, left: number, top: number, right: number, bottom: number) {
  return x >= left && x <= right && y >= top && y <= bottom;
}

/** Warna satu titik (satuan kanvas 0..1); `null` = transparan. */
function colorAt(x: number, y: number, small: boolean): Color | null {
  // Ukuran kecil: lencana diperbesar (menutup sedikit monogram) supaya gambar komputer tetap terbaca.
  const radius = small ? 0.33 : 0.27;
  const center = 1 - radius;
  const distance = Math.hypot(x - center, y - center);
  if (distance <= radius) {
    // Komputer: layar berbingkai, leher, dan kaki; koordinat relatif terhadap jari-jari lencana.
    const u = (x - center) / radius;
    const v = (y - center) / radius;
    const screen = inBox(u, v, -0.62, -0.52, 0.62, 0.28);
    const hollow = inBox(u, v, -0.44, -0.34, 0.44, 0.1);
    const stand = inBox(u, v, -0.13, 0.28, 0.13, 0.46) || inBox(u, v, -0.36, 0.42, 0.36, 0.58);
    return (screen && !hollow) || stand ? FG : BADGE_COLOR;
  }
  if (!inRoundedSquare(x, y)) return null;
  if (distance <= radius + 0.035) return BG;
  return inGlyph(x, y + GLYPH_SHIFT) ? FG : BG;
}

/** Raster RGBA (tidak premultiplied) ukuran `size` x `size`. */
export function renderDesktopIconRgba(size: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0];
      let covered = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const x = (px + (sx + 0.5) / SUPERSAMPLE) / size;
          const y = (py + (sy + 0.5) / SUPERSAMPLE) / size;
          const color = colorAt(x, y, size <= 32);
          if (!color) continue;
          covered++;
          for (let c = 0; c < 3; c++) sum[c] = (sum[c] as number) + (color[c] as number);
        }
      }
      if (covered === 0) continue;
      const offset = (py * size + px) * 4;
      for (let c = 0; c < 3; c++) out[offset + c] = Math.round((sum[c] as number) / covered);
      out[offset + 3] = Math.round((covered / SUPERSAMPLE ** 2) * 255);
    }
  }
  return out;
}

/** Berkas ICO berisi satu PNG per ukuran (didukung Windows Vista ke atas). */
export function desktopIconIco(): Uint8Array {
  const images = ICO_SIZES.map((size) => encodePng(renderDesktopIconRgba(size), size, size));
  const headerSize = 6 + images.length * 16;
  const out = new Uint8Array(headerSize + images.reduce((sum, png) => sum + png.byteLength, 0));
  const view = new DataView(out.buffer);
  view.setUint16(2, 1, true); // jenis: ikon
  view.setUint16(4, images.length, true);
  let at = headerSize;
  images.forEach((png, index) => {
    const entry = 6 + index * 16;
    const size = ICO_SIZES[index] as number;
    out[entry] = size % 256; // 256 ditulis 0
    out[entry + 1] = size % 256;
    view.setUint16(entry + 4, 1, true);
    view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, png.byteLength, true);
    view.setUint32(entry + 12, at, true);
    out.set(png, at);
    at += png.byteLength;
  });
  return out;
}

if (import.meta.main) {
  mkdirSync(path.dirname(DESKTOP_ICON), { recursive: true });
  await Bun.write(DESKTOP_ICON, desktopIconIco());
  console.log(`Ikon desktop ditulis ke ${DESKTOP_ICON}`);
}
