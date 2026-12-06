import { afterEach, describe, expect, test } from 'vitest';
import { parseLengthPx, readHeadroomBandTop } from './headroom-band';

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.style.removeProperty('--headroom-offset');
  document.documentElement.style.fontSize = '';
});

describe('parseLengthPx', () => {
  test('px, rem, dan calc penjumlahan seperti yang ditulis headroomOffset', () => {
    expect(parseLengthPx('56px', 16)).toBe(56);
    expect(parseLengthPx('3.5rem', 16)).toBe(56);
    expect(parseLengthPx('calc(3.5rem + 0px)', 16)).toBe(56);
    expect(parseLengthPx('calc(3.5rem + 80px)', 16)).toBe(136);
    expect(parseLengthPx('calc(3.5rem + 12.5px)', 20)).toBe(82.5);
  });

  test('tak terbaca: null', () => {
    expect(parseLengthPx('', 16)).toBeNull();
    expect(parseLengthPx('auto', 16)).toBeNull();
    expect(parseLengthPx('calc(var(--x) + 1vh)', 16)).toBeNull();
  });
});

describe('readHeadroomBandTop', () => {
  test('dibaca dari kerangka induk (gaya inline) dan memakai ukuran huruf akar', () => {
    document.documentElement.style.fontSize = '20px';
    const frame = document.createElement('div');
    frame.style.setProperty('--headroom-offset', 'calc(3.5rem + 40px)');
    const inner = document.createElement('div');
    frame.appendChild(inner);
    document.body.appendChild(frame);
    expect(readHeadroomBandTop(inner)).toBe(3.5 * 20 + 40);
  });

  test('ditulis di elemen akar: tetap terbaca; tak ada: 0', () => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    expect(readHeadroomBandTop(element)).toBe(0);
    document.documentElement.style.setProperty('--headroom-offset', '90px');
    expect(readHeadroomBandTop(element)).toBe(90);
  });

  test('nilai terdekat menang', () => {
    const outer = document.createElement('div');
    outer.style.setProperty('--headroom-offset', '10px');
    const inner = document.createElement('div');
    inner.style.setProperty('--headroom-offset', '70px');
    outer.appendChild(inner);
    document.body.appendChild(outer);
    expect(readHeadroomBandTop(inner)).toBe(70);
  });
});
