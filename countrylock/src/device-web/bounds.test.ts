import { describe, expect, test } from 'bun:test';
import { clampRect, isUsableRect, toDip, VIEWER_MIN } from './bounds';

describe('toDip', () => {
  test('zoom 1 tidak mengubah kotak', () => {
    expect(toDip({ x: 10, y: 20, width: 300, height: 200 }, 1)).toEqual({
      x: 10,
      y: 20,
      width: 300,
      height: 200,
    });
  });

  test('zoom 1,2 dan pangkat negatif/positif dibulatkan', () => {
    const rect = { x: 100, y: 50, width: 640, height: 480 };
    expect(toDip(rect, 1.2)).toEqual({ x: 120, y: 60, width: 768, height: 576 });
    const down = toDip(rect, 1.2 ** -3);
    expect(down).toEqual({
      x: Math.round(100 * 1.2 ** -3),
      y: Math.round(50 * 1.2 ** -3),
      width: Math.round(640 * 1.2 ** -3),
      height: Math.round(480 * 1.2 ** -3),
    });
    const up = toDip(rect, 1.2 ** 3);
    expect(up).toEqual({
      x: Math.round(100 * 1.728),
      y: Math.round(50 * 1.728),
      width: Math.round(640 * 1.728),
      height: Math.round(480 * 1.728),
    });
  });
});

describe('clampRect', () => {
  test('kotak yang melewati konten dijepit ke dalamnya', () => {
    expect(
      clampRect({ x: 500, y: 100, width: 400, height: 300 }, { width: 800, height: 600 }),
    ).toEqual({
      x: 500,
      y: 100,
      width: 300,
      height: 300,
    });
  });

  test('x atau y negatif dijepit ke nol', () => {
    expect(
      clampRect({ x: -20, y: -10, width: 100, height: 100 }, { width: 800, height: 600 }),
    ).toEqual({
      x: 0,
      y: 0,
      width: 80,
      height: 90,
    });
  });

  test('lebar atau tinggi nol setelah dijepit = null', () => {
    expect(
      clampRect({ x: 900, y: 0, width: 100, height: 100 }, { width: 800, height: 600 }),
    ).toBeNull();
    expect(
      clampRect({ x: 0, y: 0, width: 0, height: 100 }, { width: 800, height: 600 }),
    ).toBeNull();
    expect(
      clampRect({ x: 0, y: 700, width: 100, height: 100 }, { width: 800, height: 600 }),
    ).toBeNull();
  });
});

describe('isUsableRect', () => {
  test('batas tepat minimum diterima, di bawahnya ditolak', () => {
    expect(VIEWER_MIN).toEqual({ width: 320, height: 200 });
    expect(isUsableRect({ x: 0, y: 0, width: 320, height: 200 })).toBe(true);
    expect(isUsableRect({ x: 0, y: 0, width: 319, height: 200 })).toBe(false);
    expect(isUsableRect({ x: 0, y: 0, width: 320, height: 199 })).toBe(false);
  });
});
