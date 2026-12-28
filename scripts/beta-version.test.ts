import { describe, expect, test } from 'bun:test';
import { betaVersion } from './beta-version';
import { bumpFromFragments } from './release-prepare';

const run = (number: number, createdAt: string) => ({ number, createdAt });
// 29 Des 2026 WIB mulai pukul 17:00 UTC tanggal 28.
const runs = [
  run(1, '2026-12-28T16:59:00Z'),
  run(2, '2026-12-28T17:00:00Z'),
  run(3, '2026-12-29T02:00:00Z'),
];
const version = (fragments: string[], n: number) =>
  betaVersion({ current: '1.0.0', fragments, runs, run: n });

describe('versi beta desktop', () => {
  test('feat = minor, selain itu patch', () => {
    expect(bumpFromFragments(['fix(a): x\nfeat(desktop): y'])).toBe('minor');
    expect(bumpFromFragments(['feat: y'])).toBe('minor');
    expect(bumpFromFragments(['fix(a): bukan feat: di tengah', 'chore: z'])).toBe('patch');
    expect(bumpFromFragments([])).toBe('patch');
  });

  test('akhiran = tanggal WIB dan build ke berapa hari itu', () => {
    expect(version(['feat: y'], 3)).toBe('1.1.0-261229-02');
    expect(version(['fix: y'], 2)).toBe('1.0.1-261229-01');
    expect(version(['fix: y'], 1)).toBe('1.0.1-261228-01');
  });

  test('menolak run yang tak ada di daftar dan build ke-100', () => {
    expect(() => version([], 9)).toThrow();
    const many = Array.from({ length: 100 }, (_, i) => run(i + 1, '2026-12-29T02:00:00Z'));
    expect(() => betaVersion({ current: '1.0.0', fragments: [], runs: many, run: 100 })).toThrow();
  });
});
