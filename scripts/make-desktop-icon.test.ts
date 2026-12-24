import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { desktopIconIco, ICO_SIZES, renderDesktopIconRgba } from './make-desktop-icon';
import { LOGO_COLORS, renderIconRgba } from './make-pwa-icons';
import { DESKTOP_ICON } from './paths';
import { readPngSize } from './png';

test('ICO memuat semua ukuran Windows sebagai PNG yang benar, termasuk 256', () => {
  const ico = desktopIconIco();
  const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
  expect([view.getUint16(0, true), view.getUint16(2, true), view.getUint16(4, true)]).toEqual([
    0,
    1,
    ICO_SIZES.length,
  ]);
  expect(ICO_SIZES).toContain(16);
  expect(ICO_SIZES).toContain(256);
  ICO_SIZES.forEach((size, index) => {
    const entry = 6 + index * 16;
    expect(ico[entry]).toBe(size === 256 ? 0 : size);
    const length = view.getUint32(entry + 8, true);
    const offset = view.getUint32(entry + 12, true);
    expect(readPngSize(ico.subarray(offset, offset + length))).toEqual({
      width: size,
      height: size,
    });
  });
});

test('bilah jendela biru terlihat di semua ukuran dan membedakannya dari ikon web', () => {
  const near = (rgba: Uint8Array, size: number, color: readonly number[]) => {
    // Kanan atas: di dalam bilah, di luar tiga titik jendela.
    const offset = (Math.floor(size * 0.12) * size + Math.floor(size * 0.7)) * 4;
    return color.every((value, c) => Math.abs((rgba[offset + c] ?? 0) - value) < 12);
  };
  for (const size of ICO_SIZES) {
    expect(near(renderDesktopIconRgba(size), size, LOGO_COLORS.c)).toBe(true);
    expect(near(renderIconRgba(size, 'any'), size, LOGO_COLORS.bg)).toBe(true);
  }
});

test('desktop/assets/icon.ico sama dengan keluaran pembangkit', () => {
  expect(readFileSync(DESKTOP_ICON).equals(Buffer.from(desktopIconIco()))).toBe(true);
});
