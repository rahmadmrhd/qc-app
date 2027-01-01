import { describe, expect, test } from 'bun:test';
import { ALTERNATIVES_MAX, buildAlternatives, isSimilarChar, sameUpToSimilar } from './similar';

describe('sameUpToSimilar', () => {
  test('membedakan upper dan mixed', () => {
    expect(sameUpToSimilar('aIb', 'alb', 'mixed')).toBe(true);
    expect(sameUpToSimilar('aIb', 'alb', 'upper')).toBe(false);
  });

  test('kelompok upper: 0O, 1I, 8B, 5S, 2Z', () => {
    expect(sameUpToSimilar('01852', 'OIBSZ', 'upper')).toBe(true);
    expect(sameUpToSimilar('01852', 'OIBSA', 'upper')).toBe(false);
    expect(sameUpToSimilar('01', '012', 'upper')).toBe(false);
  });

  test('kelompok mixed: 0oO, 1Il, 8B, 5Ss, 2Zz, 9g', () => {
    expect(sameUpToSimilar('018529', 'olBSzg', 'mixed')).toBe(true);
    expect(sameUpToSimilar('9', 'g', 'mixed')).toBe(true);
    expect(sameUpToSimilar('9', 'g', 'upper')).toBe(false);
  });
});

describe('isSimilarChar', () => {
  test('menandai karakter rawan sesuai charset', () => {
    for (const c of ['0', 'O', '1', 'I', '8', 'B', '5', 'S', '2', 'Z']) {
      expect(isSimilarChar(c, 'upper')).toBe(true);
      expect(isSimilarChar(c, 'mixed')).toBe(true);
    }
    for (const c of ['o', 'l', 's', 'z', '9', 'g']) {
      expect(isSimilarChar(c, 'upper')).toBe(false);
      expect(isSimilarChar(c, 'mixed')).toBe(true);
    }
    expect(isSimilarChar('A', 'upper')).toBe(false);
    expect(isSimilarChar('X', 'mixed')).toBe(false);
  });
});

describe('buildAlternatives', () => {
  test('urutan kelompok lalu posisi kiri ke kanan, maks 3', () => {
    expect(ALTERNATIVES_MAX).toBe(3);
    expect(buildAlternatives('A0B1', 'upper', [], new Set())).toEqual(['AOB1', 'A0BI', 'A081']);
  });

  test('seen yang mirip didahulukan sesuai urutan masukan', () => {
    expect(buildAlternatives('A0B1', 'upper', ['A081', 'ZZZZ'], new Set())).toEqual([
      'A081',
      'AOB1',
      'A0BI',
    ]);
  });

  test('melewati rejected dan password sendiri dan duplikat', () => {
    expect(buildAlternatives('A0B1', 'upper', [], new Set(['AOB1']))).toEqual(['A0BI', 'A081']);
    expect(buildAlternatives('A0B1', 'upper', ['A0B1', 'AOB1', 'AOB1'], new Set())).toEqual([
      'AOB1',
      'A0BI',
      'A081',
    ]);
  });

  test('tanpa huruf mirip mengembalikan array kosong', () => {
    expect(buildAlternatives('XYW', 'upper', [], new Set())).toEqual([]);
  });

  test('mendukung kelompok mixed', () => {
    expect(buildAlternatives('9l', 'mixed', [], new Set())).toEqual(['91', '9I', 'gl']);
  });
});
