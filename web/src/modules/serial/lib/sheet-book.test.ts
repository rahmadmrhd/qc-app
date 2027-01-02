import { expect, test } from 'vitest';
import type { ParsedSheet } from '@/modules/arrival/lib/read-sheet';
import { gridOf, reassignRole, serialTextsOf } from './sheet-book';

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

test('sel berformat tanggal tampil ISO walau kolomnya belum berperan tanggal', () => {
  const sheet: ParsedSheet = {
    sheetName: '1',
    header: ['Lain'],
    rows: [['1/5/26']],
    numericMeta: [[{ v: 46_027, w: '1/5/26', z: 'm/d/yy' }]],
  };
  expect(grid(sheet, { Lain: 'ignore' })).toEqual([['2026-01-05']]);
  // Catatan menyimpan teks aslinya, jadi tabel menampilkan yang sama.
  expect(grid(sheet, { Lain: 'note' })).toEqual([['1/5/26']]);
});

test('baris baru di kolom selain serial tampil sebagai spasi', () => {
  const sheet: ParsedSheet = { sheetName: '1', header: ['Catatan'], rows: [['satu\ndua']] };
  expect(grid(sheet, { Catatan: 'note' })).toEqual([['satu dua']]);
});

test('teks serial per baris mengikuti kolom yang berperan serial', () => {
  const sheet: ParsedSheet = { sheetName: '1', header: ['SN', 'Kode'], rows: [['A', 'K']] };
  const of = (roles: Parameters<typeof gridOf>[1]) => [...serialTextsOf([sheet], roles).values()];
  expect(of({ SN: 'serial', Kode: 'ignore' })).not.toEqual(of({ SN: 'ignore', Kode: 'serial' }));
  expect(of({ SN: 'serial', Kode: 'ignore' })).toEqual(of({ SN: 'serial', Kode: 'note' }));
  const main = (roles: Parameters<typeof gridOf>[1]) => [
    ...serialTextsOf([sheet], roles, true).values(),
  ];
  expect(main({ SN: 'serial', Kode: 'ignore' })).toEqual(main({ SN: 'serial', Kode: 'serial2' }));
  expect(main({ SN: 'serial', Kode: 'ignore' })).not.toEqual(
    main({ SN: 'ignore', Kode: 'serial' }),
  );
});
