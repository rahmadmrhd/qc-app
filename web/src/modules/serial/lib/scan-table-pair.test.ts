import { expect, test } from 'vitest';
import {
  addScannedPair,
  editPairRow,
  pairActiveSlot,
  pairNextHint,
  pairRowProblems,
  pairRowsToText,
  type ScanRow,
} from './scan-table';

let counter = 0;
const newId = () => `p${++counter}`;
const never = () => false;
const pairRow = (text: string, text2 = '', id = newId()): ScanRow => ({ id, text, text2 });

test('berpasangan: scan berurutan mengisi SN 1 lalu SN 2 baris yang sama, lalu baris baru', () => {
  let rows: readonly ScanRow[] = [];
  for (const code of ['AAA1', 'AAA2', 'BBB1']) {
    rows = addScannedPair(rows, code, never, newId, 'pairwise', 1).rows;
  }
  expect(rows.map((r) => [r.text, r.text2])).toEqual([
    ['AAA1', 'AAA2'],
    ['BBB1', ''],
  ]);
  expect(pairNextHint(rows, 'pairwise', 1)).toBe('Berikutnya: baris 2, SN 2');
});

test('per kolom: fase 1 selalu baris baru; fase 2 mengisi SN 2 dari baris pertama, lalu menolak', () => {
  let rows: readonly ScanRow[] = [];
  for (const code of ['A1', 'B1'])
    rows = addScannedPair(rows, code, never, newId, 'columns', 1).rows;
  expect(rows.map((r) => [r.text, r.text2])).toEqual([
    ['A1', ''],
    ['B1', ''],
  ]);
  rows = addScannedPair(rows, 'A2', never, newId, 'columns', 2).rows;
  rows = addScannedPair(rows, 'B2', never, newId, 'columns', 2).rows;
  expect(rows.map((r) => [r.text, r.text2])).toEqual([
    ['A1', 'A2'],
    ['B1', 'B2'],
  ]);
  const extra = addScannedPair(rows, 'C2', never, newId, 'columns', 2);
  expect(extra.rows).toBe(rows);
  expect(extra.feedback).toBe('rejected');
  expect(extra.reason).toBe('no-slot');
  expect(pairNextHint(rows, 'columns', 2)).toBe('Semua SN 2 sudah terisi');
  expect(pairActiveSlot(rows, 'columns', 2)).toBeNull();
});

test('baris dua sel (tab) menjadi satu unit lengkap', () => {
  const result = addScannedPair([], 'X1\tX2', never, newId, 'pairwise', 1);
  expect(result.rows.map((r) => [r.text, r.text2])).toEqual([['X1', 'X2']]);
  expect(result.feedback).toBe('added');
});

test('nomor yang sudah ada di tabel (slot mana pun) atau di draft menjadi duplikat', () => {
  const rows = [pairRow('AAA1', 'AAA2')];
  expect(addScannedPair(rows, 'AAA2', never, newId, 'pairwise', 1).feedback).toBe('duplicate');
  expect(addScannedPair(rows, 'ZZZ', (s) => s === 'ZZZ', newId, 'pairwise', 1).feedback).toBe(
    'duplicate',
  );
  expect(addScannedPair(rows, 'Q1\tAAA1', never, newId, 'pairwise', 1).feedback).toBe('duplicate');
});

test('kapasitas dihitung per unit: slot 2 baris yang ada tidak memakai kapasitas', () => {
  const rows = [pairRow('A1')];
  const fill = addScannedPair(rows, 'A2', never, newId, 'pairwise', 1, { capacity: 1 });
  expect(fill.rows[0]).toMatchObject({ text: 'A1', text2: 'A2' });
  const full = addScannedPair(fill.rows, 'B1', never, newId, 'pairwise', 1, { capacity: 1 });
  expect(full.feedback).toBe('rejected');
  expect(full.reason).toBe('limit');
});

test('masalah baris: belum lengkap, sama, ganda, dan sudah ada di draft', () => {
  const rows = [
    pairRow('A1', 'A2'),
    pairRow('B1', ''),
    pairRow('C1', 'C1'),
    pairRow('A2', 'D2'),
    pairRow('E1', 'E2'),
  ];
  const problems = pairRowProblems(rows, (s) => s === 'E2');
  expect(problems.map((p) => p?.kind ?? null)).toEqual([
    null,
    'incomplete',
    'duplicate',
    'duplicate',
    'known',
  ]);
  expect(problems[1]?.message).toBe('Pasangan belum lengkap.');
  expect(problems[2]?.message).toBe('Kedua serial dalam satu unit tidak boleh sama.');
});

test('editPairRow dan pairRowsToText: satu unit per baris dipisah tab', () => {
  const rows = [pairRow('A1', 'A2', 'r1'), pairRow('B1', '', 'r2')];
  const edited = editPairRow(rows, 'r2', { serial: 'B1', serial2: 'B2' });
  expect(pairRowsToText(edited)).toBe('A1\tA2\nB1\tB2');
});
