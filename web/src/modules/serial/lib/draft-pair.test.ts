import type { SerialExistingDto } from '@shared/contract';
import { expect, test } from 'vitest';
import {
  addSerialsPair,
  allNumbers,
  applyBulk,
  applyLookup,
  applyLookupCounted,
  type Defaults,
  fromQcsnRows,
  incompleteCount,
  losesSerial2,
  PAIR_MISMATCH_MESSAGE,
  removeRows,
  SAME_UNIT_MESSAGE,
  SPLIT_UNITS_MESSAGE,
  type StagingRow,
  serial2HolderCount,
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

// Unit lama yang sudah tercatat (A1/B1): nomor pasangan yang dipindai belakangan tidak boleh membuat baris Cek ulang kedua.
function unitDto(over: Partial<SerialExistingDto> = {}): SerialExistingDto {
  return {
    serial: 'A1',
    serials: ['A1', 'B1'],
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
    ...over,
  };
}

test('berpasangan: lookup selesai di antara dua scan, nomor pasangan terhitung duplikat', () => {
  const first = add([], 'A1', 'pairwise').rows;
  const looked = applyLookup(first, new Set(['A1']), [unitDto()]);
  expect(looked[0]?.existing?.id).toBe('u1');
  expect(allNumbers(looked).has('B1')).toBe(true);
  const second = add(looked, 'B1', 'pairwise');
  expect(second.report.duplicates).toBe(1);
  expect(second.report.added).toBe(0);
  expect(second.rows).toHaveLength(1);
});

test('per kolom: lookup selesai di antara dua scan, nomor pasangan terhitung duplikat', () => {
  const first = add([], 'A1', 'columns', 1).rows;
  const looked = applyLookup(first, new Set(['A1']), [unitDto()]);
  const second = add(looked, 'B1', 'columns', 1);
  expect(second.report.duplicates).toBe(1);
  expect(second.rows).toHaveLength(1);
  const phase2 = add(looked, 'B1', 'columns', 2);
  expect(phase2.report.duplicates).toBe(1);
  expect(phase2.rows).toHaveLength(1);
});

test('dua baris untuk satu unit (lookup datang sesudah kedua scan): baris kedua ditandai duplikat, tanda dicabut saat saudaranya dibuang', () => {
  const ids = counter();
  let rows = addSerialsPair([], 'A1', defaults, 2, 'columns', 1, ids, now).rows;
  rows = addSerialsPair(rows, 'B1', defaults, 2, 'columns', 1, ids, now).rows;
  expect(rows).toHaveLength(2);
  const out = applyLookupCounted(rows, new Set(['A1', 'B1']), [unitDto()]);
  expect(out.rows[0]?.result).toBeUndefined();
  expect(out.rows[1]).toMatchObject({ result: 'duplicate', message: SAME_UNIT_MESSAGE });
  const withoutFirst = removeRows(out.rows, new Set([out.rows[0]?.clientId ?? '']));
  expect(withoutFirst).toHaveLength(1);
  expect(withoutFirst[0]?.result).toBeUndefined();
  expect(withoutFirst[0]?.message).toBeUndefined();
});

test('pasangan lintas unit: SN 1 milik unit A dan SN 2 milik unit B = baris gagal, bukan Cek ulang', () => {
  const rows = add([], 'A1	C1', 'pairwise').rows;
  const out = applyLookupCounted(rows, new Set(['A1', 'C1']), [
    unitDto({ serials: ['A1', 'A2'] }),
    unitDto({ id: 'u2', serial: 'C1', serials: ['C1', 'C2'] }),
  ]);
  expect(out.rows[0]).toMatchObject({ result: 'error', message: SPLIT_UNITS_MESSAGE });
  expect(out.rows[0]?.existing).toBeUndefined();
});

test('SN 1 baru dan SN 2 milik unit lain = ditandai sudah dipakai, bukan Cek ulang', () => {
  const rows = add([], 'NEW1	B1', 'pairwise').rows;
  const out = applyLookupCounted(rows, new Set(['NEW1', 'B1']), [unitDto()]);
  expect(out.rows[0]).toMatchObject({ result: 'duplicate' });
  expect(out.rows[0]?.message).toContain('B1');
  expect(out.rows[0]?.existing).toBeUndefined();
});

test('nomor di potongan lain belum ditanyakan: pertentangan tidak dinilai (server tetap menilai)', () => {
  const rows = add([], 'NEW1	B1', 'pairwise').rows;
  const out = applyLookupCounted(rows, new Set(['B1']), [unitDto()]);
  expect(out.rows[0]?.result).toBeUndefined();
});

test('SN 1 milik unit tetapi SN 2 ketikan bukan miliknya = baris gagal, lalu pulih saat SN 2 dibuang', () => {
  const rows = add([], 'A1	Z9', 'pairwise').rows;
  const out = applyLookupCounted(rows, new Set(['A1', 'Z9']), [unitDto()]);
  expect(out.rows[0]).toMatchObject({ result: 'error', message: PAIR_MISMATCH_MESSAGE });
  expect(out.rows[0]?.existing).toBeUndefined();
  // SN 2 yang benar milik unit: tetap Cek ulang tanpa tanda.
  const okRows = add([], 'A1	B1', 'pairwise').rows;
  const ok = applyLookupCounted(okRows, new Set(['A1', 'B1']), [unitDto()]);
  expect(ok.rows[0]?.existing?.id).toBe('u1');
  expect(ok.rows[0]?.result).toBeUndefined();
});

test('ubah massal ke item bernomor satu mengosongkan SN 2 (dihitung dulu); ke item pair mempertahankannya', () => {
  const rows = add([], 'A1\tB1', 'pairwise').rows.map((row) => ({ ...row, selected: true }));
  const ids = new Set(rows.map((row) => row.clientId));
  const single = { itemId: 'i2', itemLabel: 'Switch', serialCount: 1 as const };
  expect(serial2HolderCount(rows, ids)).toBe(1);
  expect(losesSerial2(single)).toBe(true);
  expect(losesSerial2({ note: 'x' })).toBe(false);
  expect(losesSerial2({ ...single, serialCount: 2 })).toBe(false);
  const cleared = applyBulk(rows, ids, single);
  expect(cleared[0]?.serial2).toBeUndefined();
  expect(cleared[0]?.itemId).toBe('i2');
  const kept = applyBulk(rows, ids, { ...single, serialCount: 2 });
  expect(kept[0]?.serial2).toBe('B1');
});
