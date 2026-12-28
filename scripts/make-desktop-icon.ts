/**
 * Pembangkit ikon aplikasi desktop (`desktop/assets/icon.ico`): logo yang sama dengan ikon web/PWA di dalam "jendela
 * aplikasi" (bilah judul biru dengan tiga titik) agar keduanya tidak tertukar di taskbar, Start, dan desktop (keputusan
 * pemilik 2026-12-24).
 *
 * Jalankan: `bun run scripts/make-desktop-icon.ts`.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  type Color,
  encodePng,
  inRoundedSquare,
  LOGO_CENTER,
  LOGO_COLORS,
  logoAt,
  rasterize,
} from './make-pwa-icons';
import { DESKTOP_ICON } from './paths';

/** Ukuran yang dipakai Windows (skala 100-200%) di judul jendela, tray, taskbar, dan Explorer. */
export const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256] as const;

/** Bilah judul jendela (satuan kanvas 0..1). */
const BAR_HEIGHT = 0.25;
const DOTS = { xs: [0.2, 0.34, 0.48], y: 0.135, radius: 0.045 };
/** Logo di bawah bilah, sedikit lebih kecil daripada di ikon web. */
const LOGO = { x: 0.5, y: 0.625, scale: 0.0088 };

/** Warna satu titik (satuan kanvas 0..1); `null` = transparan. */
function colorAt(x: number, y: number, bar: Color): Color | null {
  if (!inRoundedSquare(x, y)) return null;
  if (y < BAR_HEIGHT) {
    const dot = DOTS.xs.some((dx) => Math.hypot(x - dx, y - DOTS.y) <= DOTS.radius);
    return dot ? LOGO_COLORS.bg : bar;
  }
  const u = (x - LOGO.x) / LOGO.scale + LOGO_CENTER.x;
  const v = (y - LOGO.y) / LOGO.scale + LOGO_CENTER.y;
  return LOGO_COLORS[logoAt(u, v) ?? 'bg'];
}

/** Bilah jingga = beta. */
const BETA_BAR: Color = [234, 88, 12, 255];

export function renderDesktopIconRgba(size: number, bar: Color = LOGO_COLORS.c): Uint8Array {
  return rasterize(size, (x, y) => colorAt(x, y, bar));
}

/** Berkas ICO berisi satu PNG per ukuran (didukung Windows Vista ke atas). */
export function desktopIconIco(beta = false): Uint8Array {
  const images = ICO_SIZES.map((size) =>
    encodePng(renderDesktopIconRgba(size, beta ? BETA_BAR : LOGO_COLORS.c), size, size),
  );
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
  const betaIcon = DESKTOP_ICON.replace(/icon\.ico$/, 'icon-beta.ico');
  await Bun.write(betaIcon, desktopIconIco(true));
  console.log(`Ikon desktop ditulis ke ${DESKTOP_ICON} dan ${betaIcon}`);
}
