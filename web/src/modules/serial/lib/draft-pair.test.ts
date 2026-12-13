import { expect, test } from 'vitest';
import {
  addSerialsPair,
  applyLookup,
  type Defaults,
  fromQcsnRows,
  incompleteCount,
  type StagingRow,
  toRowInput,
} from './draft';
import { parseDraftRows } from './draft-store';
import { exportQcsn, importQcsn } from './qcsn';

const defaults: Defaults = {
  itemId: 'i1',
  itemLabel: 'Pair Bridge',
  buId: 'b1',
  buLabel: 'BU1',
  testDate: '2026-11-12',
  locationId: 'l1',
  locationLabel: 'Jakarta',
  sample: false,
  note: '',
  stickers: [],
  serialCount: 2,
};

function counter() {
  let n = 0;
  return () => `id-${String(++n).padStart(8, '0')}`;
}
const now = () => '2026-11-12T10:00:00.000Z';

function add(rows: StagingRow[], text: string, mode: 'pairwise' | 'columns', phase: 1 | 2 = 1) {
  return addSerialsPair(rows, text, defaults, 2, mode, phase, counter(), now);
}

test('tempelan Excel dua baris menjadi dua baris draf lengkap', () => {
  const { rows, report } = add([], 'A1\tB1\nA2\tB2', 'pairwise');
  expect(rows.map((row) => [row.serial, row.serial2])).toEqual([
    ['A1', 'B1'],
    ['A2', 'B2'],
  ]);
  expect(report.added).toBe(2);
  expect(incompleteCount(rows, 2)).toBe(0);
});

test('mode berpasangan: scan tunggal berurutan mengisi (r1,s1)(r1,s2)(r2,s1)', () => {
  let rows: StagingRow[] = [];
  for (const serial of ['A1', 'B1', 'A2']) rows = add(rows, serial, 'pairwise').rows;
  expect(rows.map((row) => [row.serial, row.serial2 ?? ''])).toEqual([
    ['A1', 'B1'],
    ['A2', ''],
  ]);
  expect(incompleteCount(rows, 2)).toBe(1);
});

test('mode per kolom: fase 1 mengisi slot 1 saja, fase 2 mengisi slot 2 dari baris pertama', () => {
  let rows: StagingRow[] = [];
  for (const serial of ['A1', 'A2', 'A3']) rows = add(rows, serial, 'columns', 1).rows;
  expect(rows.map((row) => [row.serial, row.serial2 ?? ''])).toEqual([
    ['A1', ''],
    ['A2', ''],
    ['A3', ''],
  ]);
  for (const serial of ['B1', 'B2']) rows = add(rows, serial, 'columns', 2).rows;
  expect(rows.map((row) => row.serial2 ?? '')).toEqual(['B1', 'B2', '']);
  expect(incompleteCount(rows, 2)).toBe(1);
});

test('duplikat terhadap semua nomor draf (juga slot 2) ditolak; baris pair dengan satu duplikat ditolak utuh', () => {
  const first = add([], 'A1\tB1', 'pairwise').rows;
  const second = add(first, 'B1', 'pairwise');
  expect(second.report.duplicates).toBe(1);
  expect(second.rows).toHaveLength(1);
  const third = add(first, 'C1\tB1', 'pairwise');
  expect(third.report.duplicates).toBe(1);
  expect(third.rows).toHaveLength(1);
});

test('item bukan pair: baris dua sel menjadi dua baris dengan peringatan', () => {
  const single = addSerialsPair(
    [],
    'A1\tB1',
    { ...defaults, serialCount: 1 },
    1,
    'pairwise',
    1,
    counter(),
    now,
  );
  expect(single.rows).toHaveLength(2);
  expect(single.report.warnings).toHaveLength(1);
});

test('toRowInput membawa serial2; draf lama tanpa serial2 tetap terbaca', () => {
  const { rows } = add([], 'A1\tB1', 'pairwise');
  const first = rows[0] as StagingRow;
  expect(toRowInput(first).serial2).toBe('B1');
  const saved = JSON.parse(JSON.stringify(rows));
  expect(parseDraftRows(saved)[0]?.serial2).toBe('B1');
  expect(parseDraftRows(saved)[0]?.serialCount).toBe(2);
  const legacy = JSON.parse(JSON.stringify(rows));
  delete legacy[0].serial2;
  delete legacy[0].serialCount;
  const parsed = parseDraftRows(legacy)[0] as StagingRow;
  expect(parsed.serial2).toBeUndefined();
  expect(toRowInput(parsed).serial2).toBeUndefined();
});

test('ekspor lalu impor .qcsn mempertahankan serial2', async () => {
  const { rows } = add([], 'A1\tB1', 'pairwise');
  const text = await exportQcsn(
    rows.map((row) => ({ ...row, buId: 'b1' })),
    { name: 't', version: '1' },
    new Date('2026-11-12T00:00:00Z'),
  );
  const imported = await importQcsn(text);
  expect(imported.rows[0]?.serial2).toBe('B1');
  const back = fromQcsnRows([], imported.rows);
  expect(back.rows[0]?.serial2).toBe('B1');
});

test('lookup lewat nomor ke-2 menandai baris sebagai Cek ulang unit itu', () => {
  const rows = add([], 'XR2', 'pairwise').rows;
  const out = applyLookup(rows, new Set(['XR2']), [
    {
      serial: 'PR1',
      serials: ['PR1', 'XR2'],
      id: 'u1',
      itemId: 'i1',
      itemLabel: 'Pair Bridge',
      buId: 'b1',
      buCode: 'B1',
      status: 'good',
      hasOpenCase: false,
      proofRequired: false,
      proofMin: 0,
      recheckBuIds: ['b1'],
    },
  ]);
  expect(out[0]?.existing?.id).toBe('u1');
  expect(incompleteCount(out, 2)).toBe(0);
});

test('scan tunggal hanya mengisi slot baris dengan item yang sama', () => {
  const other = addSerialsPair(
    [],
    'X1',
    { ...defaults, itemId: 'i-lain', itemLabel: 'Pair Lain' },
    2,
    'pairwise',
    1,
    counter(),
    now,
  ).rows;
  const out = addSerialsPair(other, 'Y1', defaults, 2, 'pairwise', 1, counter(), now);
  expect(out.rows).toHaveLength(2);
  expect(out.rows[0]?.serial2).toBeUndefined();
  expect(out.rows[1]?.itemId).toBe('i1');
});
