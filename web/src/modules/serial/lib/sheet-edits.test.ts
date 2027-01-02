import { expect, test } from 'vitest';
import type { ParsedSheet } from '@/modules/arrival/lib/read-sheet';
import { applyEdits, editKeyOf, rowKeyOf } from './sheet-edits';

test('edit kena sel menurut tab, baris Excel, dan kolom asli; meta angka sel itu dibuang', () => {
  const one: ParsedSheet = {
    sheetName: '1',
    header: ['SN', 'SN'],
    rows: [['a', 'b']],
    numericMeta: [
      [
        { v: 1, w: '1' },
        { v: 2, w: '2' },
      ],
    ],
  };
  // Tab kedua: kolom mulai dari B, baris Excel tidak berurutan.
  const two: ParsedSheet = {
    sheetName: '2',
    header: ['Tipe', 'SN'],
    rows: [['t', 'x']],
    colStart: 1,
    rowExcelNumbers: [7],
  };
  const edits = {
    [editKeyOf(rowKeyOf('1', 2), 1)]: 'B2',
    [editKeyOf(rowKeyOf('2', 7), 2)]: 'X2',
  };
  expect(applyEdits(one, edits).rows).toEqual([['a', 'B2']]);
  expect(applyEdits(one, edits).numericMeta?.[0]).toEqual([{ v: 1, w: '1' }, undefined]);
  expect(applyEdits(two, edits).rows).toEqual([['t', 'X2']]);
  expect(one.rows).toEqual([['a', 'b']]);
  expect(applyEdits(one, {})).toBe(one);
});
