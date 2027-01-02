import { expect, test } from 'vitest';
import type { ParsedSheet } from '@/modules/arrival/lib/read-sheet';
import { gridOf, reassignRole } from './sheet-book';

const grid = (sheet: ParsedSheet, roles: Parameters<typeof gridOf>[1] = {}) =>
  gridOf(sheet, roles, new Map(), new Set()).rows.map((row) => Object.values(row.cells));

test('sel tanggal tampil sebagai YYYY-MM-DD dari angka mentahnya, bukan format tampilan', () => {
  const sheet: ParsedSheet = {
    sheetName: '1',
    header: ['Tanggal'],
    rows: [['1/5/26']],
    numericMeta: [[{ v: 46_027, w: '1/5/26', z: 'm/d/yy' }]],
  };
  expect(grid(sheet, { Tanggal: 'date' })).toEqual([['2026-01-05']]);
});

test('baris baru di sel serial tampil sebagai " / " agar tetap terlihat saat disunting', () => {
  const sheet: ParsedSheet = { sheetName: '1', header: ['Serial Number'], rows: [['A\r\nB']] };
  expect(grid(sheet, { 'Serial Number': 'serial' })).toEqual([['A / B']]);
});

test('peran unik hanya dilepas dari judul yang setab dengan kolom terpilih', () => {
  const tabs = [
    ['Kode', 'Tipe'],
    ['Nomor', 'Tipe'],
  ];
  expect(reassignRole(tabs, { Kode: 'serial' }, 'Nomor', 'serial')).toEqual({
    Kode: 'serial',
    Nomor: 'serial',
  });
  expect(reassignRole(tabs, { Kode: 'serial' }, 'Tipe', 'serial')).toEqual({
    Kode: 'ignore',
    Tipe: 'serial',
  });
});
