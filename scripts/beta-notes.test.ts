import { describe, expect, test } from 'bun:test';
import { betaNotes } from './beta-notes';

const log = (...records: [string, string][]) =>
  records.map(([s, b]) => `${s}\x1f${b}\x1e`).join('\n');

describe('catatan rilis beta', () => {
  test('judul PR dari merge commit dan squash; commit lain dilewati', () => {
    expect(
      betaNotes(
        log(
          ['Merge pull request #2 from a/b', 'feat: dua\n\nrincian'],
          ['fix: satu (#1)', ''],
          ['Merge branch main into dev', ''],
        ),
      ),
    ).toBe('- feat: dua (#2)\n- fix: satu (#1)');
  });

  test('judul dibersihkan dan dipotong', () => {
    expect(betaNotes(log([`a\u202e\u001b${'b'.repeat(300)} (#3)`, '']))).toBe(
      `- a${'b'.repeat(199)}`,
    );
  });

  test('kosong dan lebih dari 70 PR', () => {
    expect(betaNotes('')).toContain('Tidak ada PR baru');
    const many = Array.from({ length: 72 }, (_, i): [string, string] => [`x (#${i})`, '']);
    expect(betaNotes(log(...many))).toContain('dan 2 PR lainnya');
  });
});
