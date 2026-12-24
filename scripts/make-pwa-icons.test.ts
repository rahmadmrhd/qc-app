import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import {
  faviconSvg,
  LOGO_COLORS,
  logoAt,
  PWA_ICON_SPECS,
  renderIconPng,
  renderIconRgba,
} from './make-pwa-icons';
import { ROOT_DIR } from './paths';
import { readPngSize } from './png';

const BG = [0x16, 0x18, 0x1d];
const Q = [0xf5, 0xf6, 0xf8];
const C = [0x4c, 0x8d, 0xff];

/** Bagian kanvas yang (hampir) berwarna `color`. */
function share(rgba: Uint8Array, color: number[]): number {
  let count = 0;
  for (let i = 0; i < rgba.byteLength; i += 4) {
    if (color.every((value, c) => Math.abs((rgba[i + c] ?? 0) - value) < 12)) count++;
  }
  return count / (rgba.byteLength / 4);
}

test('warna logo = palet Grafit + biru', () => {
  expect(LOGO_COLORS).toEqual({
    bg: [0x16, 0x18, 0x1d],
    q: [0xf5, 0xf6, 0xf8],
    c: [0x4c, 0x8d, 0xff],
  });
});

test('Q dan C saling mengait: C di atas pada silang atas, Q di atas pada silang bawah, dengan celah', () => {
  // Pusat kedua cincin di u = -12.5 dan 12.5, jari-jari 21.5: silangnya di u = 0, v = -17.5 dan 17.5.
  expect(logoAt(0, -17.5)).toBe('c');
  expect(logoAt(0, 17.5)).toBe('q');
  expect(logoAt(-34, 0)).toBe('q');
  expect(logoAt(-9, 0)).toBe('c');
  expect(logoAt(34, 0)).toBeNull(); // mulut huruf C
  expect(logoAt(12.89, 30.26)).toBe('q'); // ujung gagang
  // Celah: menyusuri cincin Q melewati silang atas, sebelum bertemu C selalu ada latar.
  const alongQ = Array.from({ length: 400 }, (_, i) => {
    const angle = -Math.PI / 2 + (i / 400) * (Math.PI / 2);
    return logoAt(-12.5 + 21.5 * Math.cos(angle), 21.5 * Math.sin(angle));
  }).filter((part, i, all) => part !== all[i - 1]);
  expect(alongQ).toEqual(['q', null, 'c', null, 'q']);
});

function pixel(rgba: Uint8Array, size: number, x: number, y: number): number[] {
  const offset = (y * size + x) * 4;
  return [
    rgba[offset] ?? -1,
    rgba[offset + 1] ?? -1,
    rgba[offset + 2] ?? -1,
    rgba[offset + 3] ?? -1,
  ];
}

/** Dekoder PNG minimal (hanya filter 0, yang ditulis enkoder kita) untuk uji putar-balik. */
function decodePng(bytes: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const size = readPngSize(bytes);
  if (!size) throw new Error('bukan PNG');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idat: Uint8Array[] = [];
  let at = 8;
  while (at < bytes.byteLength) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === 'IDAT') idat.push(bytes.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = size.width * 4 + 1;
  const rgba = new Uint8Array(size.width * size.height * 4);
  for (let y = 0; y < size.height; y++) {
    expect(raw[y * stride]).toBe(0);
    rgba.set(raw.subarray(y * stride + 1, (y + 1) * stride), y * size.width * 4);
  }
  return { ...size, rgba };
}

test('readPngSize membaca ukuran keluaran renderIconPng dan menolak byte acak', () => {
  expect(readPngSize(renderIconPng(192, 'any'))).toEqual({ width: 192, height: 192 });
  expect(readPngSize(Uint8Array.from({ length: 64 }, (_, i) => (i * 37) % 251))).toBeNull();
  expect(readPngSize(new Uint8Array(3))).toBeNull();
});

test('enkoder PNG: dekode ulang menghasilkan raster yang sama', () => {
  const rgba = renderIconRgba(64, 'any');
  const decoded = decodePng(renderIconPng(64, 'any'));
  expect(decoded.width).toBe(64);
  expect(Buffer.from(decoded.rgba).equals(Buffer.from(rgba))).toBe(true);
});

test('maskable: latar penuh dan semua piksel di luar lingkaran 0.4 berwarna latar yang sama', () => {
  const size = 192;
  const rgba = renderIconRgba(size, 'maskable');
  expect(pixel(rgba, size, 0, 0)).toEqual([...BG, 255]);
  let glyphPixels = 0;
  let wrong = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const outside = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) >= 0.4 * size;
      const p = pixel(rgba, size, x, y);
      const background = BG.every((value, c) => p[c] === value);
      if (p[3] !== 255 || (outside && !background)) wrong++;
      if (!background) glyphPixels++;
    }
  }
  expect(wrong).toBe(0);
  expect(glyphPixels).toBeGreaterThan(size * size * 0.1); // huruf benar-benar tergambar
});

test('any: sudut transparan, dan Q serta C tergambar dengan warnanya masing-masing', () => {
  const size = 192;
  const rgba = renderIconRgba(size, 'any');
  expect(pixel(rgba, size, 0, 0)[3]).toBe(0);
  expect(pixel(rgba, size, size - 1, size - 1)[3]).toBe(0);
  expect(pixel(rgba, size, size / 2, size / 2)[3]).toBe(255);
  // Pojok kanvas yang opak (di dalam sudut membulat) berwarna latar.
  expect(pixel(rgba, size, 24, 24).slice(0, 3)).toEqual(BG);
  expect(share(rgba, Q)).toBeGreaterThan(0.1);
  expect(share(rgba, C)).toBeGreaterThan(0.06);
});

test('logo berada tepat di tengah kanvas', () => {
  const size = 200;
  const rgba = renderIconRgba(size, 'apple');
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if ((pixel(rgba, size, x, y)[2] ?? 0) > 150) {
        xs.push(x);
        ys.push(y);
      }
    }
  }
  const middle = (values: number[]) => (Math.min(...values) + Math.max(...values) + 1) / 2;
  expect(Math.abs(middle(xs) - size / 2)).toBeLessThanOrEqual(1);
  expect(Math.abs(middle(ys) - size / 2)).toBeLessThanOrEqual(1);
});

test('apple: 180x180 tanpa piksel transparan', () => {
  const size = 180;
  const rgba = renderIconRgba(size, 'apple');
  expect(readPngSize(renderIconPng(size, 'apple'))).toEqual({ width: 180, height: 180 });
  for (let i = 3; i < rgba.byteLength; i += 4) expect(rgba[i]).toBe(255);
  expect(pixel(rgba, size, 0, 0)).toEqual([...BG, 255]);
});

test('berkas ikon di web/public/icons ada dan berukuran sesuai PWA_ICON_SPECS', () => {
  for (const [name, { size }] of Object.entries(PWA_ICON_SPECS)) {
    const file = path.join(ROOT_DIR, 'web', 'public', 'icons', name);
    expect(existsSync(file)).toBe(true);
    expect(readPngSize(new Uint8Array(readFileSync(file)))).toEqual({ width: size, height: size });
  }
});

test('favicon.svg ada, tanpa <text>, dan sama dengan keluaran pembangkit', () => {
  const svg = readFileSync(path.join(ROOT_DIR, 'web', 'public', 'favicon.svg'), 'utf8');
  expect(svg).toBe(faviconSvg());
  expect(svg).not.toContain('<text');
  expect(svg).toContain('<svg');
});
