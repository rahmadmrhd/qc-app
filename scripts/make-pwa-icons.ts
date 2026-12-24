/**
 * Pembangkit ikon web/PWA dan favicon dari logo QC App (keputusan pemilik 2026-12-24): huruf Q berbentuk kaca pembesar
 * dan huruf C yang saling mengait seperti rantai, palet "Grafit + biru". Tanpa dependensi (rasterisasi supersampling
 * atas bentuk geometris + enkoder PNG `node:zlib`). Ikon desktop (`make-desktop-icon.ts`) memakai logo yang sama.
 *
 * Nama berkas dan ukuran harus tetap sama (dijaga `scripts/verify-dist.ts`); bila gambarnya berganti, naikkan
 * `ICON_VERSION` di `web/src/app/pwa/pwa-config.ts` agar PWA yang sudah terpasang ikut memperbarui ikonnya.
 *
 * Jalankan: `bun run scripts/make-pwa-icons.ts` (menulis ke `web/public/`).
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { ROOT_DIR } from './paths';

export type IconKind = 'any' | 'maskable' | 'apple';

/** Nama berkas (relatif ke `web/public/icons/`) -> ukuran dan jenis. */
export const PWA_ICON_SPECS: Record<string, { size: number; kind: IconKind }> = {
  'icon-192.png': { size: 192, kind: 'any' },
  'icon-512.png': { size: 512, kind: 'any' },
  'icon-maskable-512.png': { size: 512, kind: 'maskable' },
  'apple-touch-icon-180.png': { size: 180, kind: 'apple' },
};

export type Color = readonly [number, number, number];

export const LOGO_COLORS = {
  bg: [0x16, 0x18, 0x1d],
  q: [0xf5, 0xf6, 0xf8],
  c: [0x4c, 0x8d, 0xff],
} as const satisfies Record<string, Color>;

// Geometri logo dalam satuan logo: titik (0, 0) di tengah kedua cincin, sumbu v ke bawah.
/** Jarak pusat tiap cincin dari titik tengah. */
const RING_X = 12.5;
const RING_R = 21.5;
const STROKE = 10;
/** Lebar celah pada setiap persilangan. */
const GAP = 2.8;
const polar = (cx: number, radius: number, degrees: number) => ({
  x: cx + radius * Math.cos((degrees * Math.PI) / 180),
  y: radius * Math.sin((degrees * Math.PI) / 180),
});
/** Huruf C terbuka di kanan: +-40 derajat. Gagang Q miring 50 derajat. */
const OPENING = 40;
const C_END = polar(RING_X, RING_R, OPENING);
const HANDLE_FROM = polar(-RING_X, RING_R + 3, 50);
const HANDLE_TO = polar(-RING_X, RING_R + 18, 50);
/** Titik tengah kotak batas logo, supaya logo tepat di tengah kanvas. */
export const LOGO_CENTER = {
  x: (C_END.x + STROKE / 2 - (RING_X + RING_R + STROKE / 2)) / 2,
  y: (HANDLE_TO.y - RING_R) / 2,
};
/** Skala logo (satuan logo -> persen kanvas). Maskable lebih kecil: semua goresan di dalam zona aman radius 40%. */
const LOGO_SCALE: Record<IconKind, number> = { any: 1.06, apple: 1.06, maskable: 0.95 };
/** Radius sudut membulat ikon `any`. */
const CORNER = 0.22;

/** Huruf pada satu titik (satuan logo); `null` = latar. C di atas pada silang atas, Q di atas pada silang bawah. */
export function logoAt(u: number, v: number): 'q' | 'c' | null {
  const dx = HANDLE_TO.x - HANDLE_FROM.x;
  const dy = HANDLE_TO.y - HANDLE_FROM.y;
  const along = ((u - HANDLE_FROM.x) * dx + (v - HANDLE_FROM.y) * dy) / (dx * dx + dy * dy);
  const t = Math.max(0, Math.min(1, along));
  const handle = Math.hypot(u - HANDLE_FROM.x - t * dx, v - HANDLE_FROM.y - t * dy);
  const ring = Math.abs(Math.hypot(u + RING_X, v) - RING_R);
  const q = Math.min(ring, handle) - STROKE / 2;
  const open = Math.abs(Math.atan2(v, u - RING_X)) < (OPENING * Math.PI) / 180;
  const arc = open
    ? Math.hypot(u - C_END.x, Math.abs(v) - C_END.y)
    : Math.abs(Math.hypot(u - RING_X, v) - RING_R);
  const c = arc - STROKE / 2;
  if (q <= 0 && !(v < 0 && c < GAP)) return 'q';
  if (c <= 0 && !(v >= 0 && q < GAP)) return 'c';
  return null;
}

/** True bila titik di dalam persegi bersudut membulat satu satuan. */
export function inRoundedSquare(x: number, y: number): boolean {
  const dx = Math.max(CORNER - x, 0, x - (1 - CORNER));
  const dy = Math.max(CORNER - y, 0, y - (1 - CORNER));
  return dx * dx + dy * dy <= CORNER * CORNER;
}

/** Raster RGBA (tidak premultiplied) ukuran `size` x `size`; `colorAt` memakai satuan kanvas 0..1, `null` = transparan. */
export function rasterize(
  size: number,
  colorAt: (x: number, y: number) => Color | null,
): Uint8Array {
  // Ikon kecil butuh tepi lebih halus; di ukuran besar 4x4 sudah cukup dan jauh lebih cepat.
  const grid = size < 128 ? 8 : 4;
  const out = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0];
      let covered = 0;
      for (let sy = 0; sy < grid; sy++) {
        for (let sx = 0; sx < grid; sx++) {
          const x = (px + (sx + 0.5) / grid) / size;
          const y = (py + (sy + 0.5) / grid) / size;
          const color = colorAt(x, y);
          if (!color) continue;
          covered++;
          for (let c = 0; c < 3; c++) sum[c] = (sum[c] as number) + (color[c] as number);
        }
      }
      if (covered === 0) continue; // transparan penuh
      const offset = (py * size + px) * 4;
      for (let c = 0; c < 3; c++) out[offset + c] = Math.round((sum[c] as number) / covered);
      out[offset + 3] = Math.round((covered / grid ** 2) * 255);
    }
  }
  return out;
}

export function renderIconRgba(size: number, kind: IconKind): Uint8Array {
  const scale = LOGO_SCALE[kind] / 100;
  return rasterize(size, (x, y) => {
    if (kind === 'any' && !inRoundedSquare(x, y)) return null;
    const u = (x - 0.5) / scale + LOGO_CENTER.x;
    const v = (y - 0.5) / scale + LOGO_CENTER.y;
    return LOGO_COLORS[logoAt(u, v) ?? 'bg'];
  });
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.byteLength);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.byteLength, crc32(out.subarray(4, 8 + data.byteLength)));
  return out;
}

/** Enkoder PNG RGBA 8-bit (filter 0 per baris). */
export function encodePng(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // kedalaman bit
  header[9] = 6; // RGBA
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

export function renderIconPng(size: number, kind: IconKind): Uint8Array {
  return encodePng(renderIconRgba(size, kind), size, size);
}

/** Favicon SVG dengan logo yang sama (tanpa `<text>` agar tidak bergantung font); celah dibuat dengan mask. */
export function faviconSvg(): string {
  const n = (value: number) => Number(value.toFixed(2)).toString();
  const hex = (color: Color) => `#${color.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  const scale = LOGO_SCALE.any;
  const cut = n(STROKE + 2 * GAP);
  const box = 'x="-60" y="-60" width="120" height="120"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <title>QC App</title>
  <defs>
    <g id="q" fill="none" stroke-linecap="round">
      <circle cx="${n(-RING_X)}" cy="0" r="${n(RING_R)}"/>
      <path d="M${n(HANDLE_FROM.x)} ${n(HANDLE_FROM.y)}L${n(HANDLE_TO.x)} ${n(HANDLE_TO.y)}"/>
    </g>
    <path id="c" fill="none" stroke-linecap="round" d="M${n(C_END.x)} ${n(-C_END.y)}A${n(RING_R)} ${n(RING_R)} 0 1 0 ${n(C_END.x)} ${n(C_END.y)}"/>
    <mask id="mq" maskUnits="userSpaceOnUse" ${box}>
      <rect ${box} fill="#fff"/>
      <use href="#c" stroke="#000" stroke-width="${cut}"/>
      <rect x="-60" y="0" width="120" height="60" fill="#fff"/>
    </mask>
    <mask id="mc" maskUnits="userSpaceOnUse" ${box}>
      <rect ${box} fill="#fff"/>
      <use href="#q" stroke="#000" stroke-width="${cut}"/>
      <rect x="-60" y="-60" width="120" height="60" fill="#fff"/>
    </mask>
  </defs>
  <rect width="100" height="100" rx="${n(CORNER * 100)}" fill="${hex(LOGO_COLORS.bg)}"/>
  <g transform="translate(${n(50 - LOGO_CENTER.x * scale)} ${n(50 - LOGO_CENTER.y * scale)}) scale(${n(scale)})" stroke-width="${n(STROKE)}">
    <g mask="url(#mq)"><use href="#q" stroke="${hex(LOGO_COLORS.q)}"/></g>
    <g mask="url(#mc)"><use href="#c" stroke="${hex(LOGO_COLORS.c)}"/></g>
  </g>
</svg>
`;
}

if (import.meta.main) {
  const publicDir = path.join(ROOT_DIR, 'web', 'public');
  const iconsDir = path.join(publicDir, 'icons');
  mkdirSync(iconsDir, { recursive: true });
  for (const [name, { size, kind }] of Object.entries(PWA_ICON_SPECS)) {
    await Bun.write(path.join(iconsDir, name), renderIconPng(size, kind));
  }
  await Bun.write(path.join(publicDir, 'favicon.svg'), faviconSvg());
  console.log(`Ikon PWA ditulis ke ${publicDir}`);
}
