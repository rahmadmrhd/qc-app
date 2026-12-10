// Tes penanda qc-state (murni).
import { describe, expect, test } from 'bun:test';
import { markerState, parseMarker } from './marker';
import type { RouterMarker } from './types';

const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const valid: RouterMarker = {
  v: 1,
  bundle: 3,
  routerHash: HASH,
  mode: 'single',
  at: '2026-12-06T10:00:00.000Z',
};
const text = (overrides: Record<string, unknown>): string =>
  JSON.stringify({ ...valid, ...overrides });

describe('parseMarker', () => {
  test('menerima objek yang sah', () => {
    expect(parseMarker(JSON.stringify(valid))).toEqual(valid);
  });

  test('mengabaikan bidang ekstra', () => {
    expect(parseMarker(text({ extra: 'x' }))).toEqual(valid);
  });

  test('menolak JSON rusak', () => {
    expect(parseMarker('{rusak')).toBeNull();
  });

  test('menolak v selain 1', () => {
    expect(parseMarker(text({ v: 2 }))).toBeNull();
  });

  test('menolak routerHash huruf besar atau panjang salah', () => {
    expect(parseMarker(text({ routerHash: 'A'.repeat(64) }))).toBeNull();
    expect(parseMarker(text({ routerHash: 'a'.repeat(63) }))).toBeNull();
  });

  test('menolak bundle pecahan atau negatif', () => {
    expect(parseMarker(text({ bundle: 1.5 }))).toBeNull();
    expect(parseMarker(text({ bundle: -1 }))).toBeNull();
  });

  test('menolak mode lebih dari 32 karakter', () => {
    expect(parseMarker(text({ mode: 'x'.repeat(33) }))).toBeNull();
    expect(parseMarker(text({ mode: 'x'.repeat(32) }))).not.toBeNull();
  });

  test('menolak at yang bukan ISO', () => {
    expect(parseMarker(text({ at: 'kemarin' }))).toBeNull();
  });
});

describe('markerState', () => {
  test('tanpa objek qc-state = none', () => {
    expect(markerState({ readable: true, source: null }, HASH)).toBe('none');
  });

  test('daftar skrip tak terbaca = unreadable', () => {
    expect(markerState({ readable: false, source: null }, HASH)).toBe('unreadable');
  });

  test('source rusak = unreadable', () => {
    expect(markerState({ readable: true, source: '{rusak' }, HASH)).toBe('unreadable');
  });

  test('source yang berisi kata unreadable tetap diperlakukan sebagai teks rusak', () => {
    expect(markerState({ readable: true, source: 'unreadable' }, HASH)).toBe('unreadable');
  });

  test('hash beda = out-of-sync', () => {
    expect(markerState({ readable: true, source: text({}) }, OTHER)).toBe('out-of-sync');
  });

  test('hash sama = in-sync', () => {
    expect(markerState({ readable: true, source: text({}) }, HASH)).toBe('in-sync');
  });
});
