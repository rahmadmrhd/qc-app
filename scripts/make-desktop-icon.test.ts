import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { BADGE_COLOR, desktopIconIco, ICO_SIZES, renderDesktopIconRgba } from './make-desktop-icon';
import { renderIconRgba } from './make-pwa-icons';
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

test('lencana komputer terlihat di semua ukuran dan membedakannya dari ikon web', () => {
  for (const size of ICO_SIZES) {
    const rgba = renderDesktopIconRgba(size);
    let badge = 0;
    for (let i = 0; i < rgba.byteLength; i += 4) {
      const near = BADGE_COLOR.every((value, c) => Math.abs((rgba[i + c] ?? 0) - value) < 40);
      if (near && (rgba[i + 3] ?? 0) > 200) badge++;
    }
    expect(badge / (size * size)).toBeGreaterThan(0.08);
    expect(Buffer.from(rgba).equals(Buffer.from(renderIconRgba(size, 'any')))).toBe(false);
  }
});

test('desktop/assets/icon.ico sama dengan keluaran pembangkit', () => {
  expect(readFileSync(DESKTOP_ICON).equals(Buffer.from(desktopIconIco()))).toBe(true);
});
