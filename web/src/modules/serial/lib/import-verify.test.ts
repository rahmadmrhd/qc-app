import { expect, test } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { addSerials, type StagingRow } from './draft';
import {
  ITEM_IDS_PER_REQUEST,
  type ItemLookup,
  isQueryableItemId,
  mapLimit,
  VERIFY_CONCURRENCY,
  verifyImported,
} from './import-verify';

function rowsFor(items: { id: string; label?: string }[]): StagingRow[] {
  let n = 0;
  return items.flatMap(
    (item, index) =>
      addSerials(
        [],
        `S${index}`,
        {
          itemId: item.id,
          itemLabel: item.label ?? '',
          buId: 'b1',
          buLabel: 'BU1',
          testDate: '2026-11-12',
          locationId: 'l1',
          locationLabel: 'Jakarta',
          sample: false,
          note: '',
        },
        () => `row-${String(++n).padStart(8, '0')}`,
        () => '2026-11-12T10:00:00.000Z',
      ).rows,
  );
}

const lookup = (id: string, label = `Item ${id}`): ItemLookup => ({
  id,
  label,
  buOptions: [{ id: 'b1', code: 'BU1' }],
});

const locations = [{ id: 'l1', label: 'Jakarta (JKT)' }];
const bus = [
  { id: 'b1', code: 'BU1' },
  { id: 'b2', code: 'BU2' },
];

test('mapLimit: tidak melebihi batas serentak dan mempertahankan urutan hasil', async () => {
  let inFlight = 0;
  let peak = 0;
  const out = await mapLimit([1, 2, 3, 4, 5, 6, 7, 8, 9], 3, async (value) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 2));
    inFlight--;
    return value * 2;
  });
  expect(out).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18]);
  expect(peak).toBeLessThanOrEqual(3);
});

test('item dicocokkan menurut id (label berkas tidak dipakai), dipotong 50 id per permintaan, label disegarkan', async () => {
  const ids = Array.from({ length: 120 }, (_, index) => `i${index}`);
  const requests: string[][] = [];
  const report = await verifyImported(
    rowsFor(ids.map((id) => ({ id, label: 'label lama dari berkas' }))),
    {
      findItems: async (chunk) => {
        requests.push([...chunk]);
        return chunk.map((id) => lookup(id));
      },
      stickersOf: async () => [],
      locations,
      buOptions: bus,
    },
  );
  expect(requests.map((chunk) => chunk.length)).toEqual([50, 50, 20]);
  expect(Math.max(...requests.map((chunk) => chunk.length))).toBeLessThanOrEqual(
    ITEM_IDS_PER_REQUEST,
  );
  expect(report.unresolved).toBe(0);
  expect(report.unverified).toBe(0);
  expect(report.rows[0]?.itemLabel).toBe('Item i0');
});

test('berkas tanpa itemLabel tidak bermasalah; id yang tak kembali ditandai tidak ditemukan', async () => {
  const report = await verifyImported(rowsFor([{ id: 'i1' }, { id: 'iGone' }]), {
    findItems: async (chunk) => chunk.filter((id) => id !== 'iGone').map((id) => lookup(id)),
    stickersOf: async () => [],
    locations,
    buOptions: bus,
  });
  expect(report.rows[0]?.unresolved).toBeUndefined();
  expect(report.rows[0]?.itemLabel).toBe('Item i1');
  expect(report.rows[1]?.unresolved).toEqual(['item']);
  expect(report.unresolved).toBe(1);
});

test('galat jaringan pada satu potongan: hanya baris potongan itu belum terverifikasi', async () => {
  const ids = Array.from({ length: 60 }, (_, index) => `i${index}`);
  const report = await verifyImported(rowsFor(ids.map((id) => ({ id }))), {
    findItems: async (chunk) => {
      if (chunk.includes('i0')) throw new Error('putus');
      return chunk.map((id) => lookup(id));
    },
    stickersOf: async () => [],
    locations,
    buOptions: bus,
  });
  expect(report.unverified).toBe(50);
  expect(report.unresolved).toBe(0);
  expect(report.rows[0]?.result).toBe('error');
  expect(report.rows[59]?.result).toBeUndefined();
});

test('stikerOptions dibatasi serentak dan NOT_FOUND pasangan menandai item', async () => {
  let inFlight = 0;
  let peak = 0;
  const ids = Array.from({ length: 12 }, (_, index) => `i${index}`);
  const report = await verifyImported(rowsFor(ids.map((id) => ({ id }))), {
    findItems: async (chunk) => chunk.map((id) => lookup(id)),
    stickersOf: async (itemId) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight--;
      if (itemId === 'i3') throw new ApiError('NOT_FOUND', 'tidak ada', '-');
      return [];
    },
    locations,
    buOptions: bus,
  });
  expect(peak).toBeLessThanOrEqual(VERIFY_CONCURRENCY);
  expect(report.rows[3]?.unresolved).toEqual(['item']);
  expect(report.unresolved).toBe(1);
});

test('id item beracun disaring sebelum dipotong: tidak menjatuhkan id sah dalam potongan yang sama', async () => {
  const poison = [`x${String.fromCharCode(44)}`, String.fromCharCode(44), 'a'.repeat(101), '   '];
  const ids = [...Array.from({ length: 10 }, (_, index) => `i${index}`), ...poison];
  const requested: string[][] = [];
  const report = await verifyImported(rowsFor(ids.map((id) => ({ id }))), {
    findItems: async (chunk) => {
      requested.push([...chunk]);
      return chunk.map((id) => lookup(id));
    },
    stickersOf: async () => [],
    locations,
    buOptions: bus,
  });
  expect(requested).toHaveLength(1);
  expect(requested[0]).toEqual(Array.from({ length: 10 }, (_, index) => `i${index}`));
  expect(report.unverified).toBe(0);
  expect(report.unresolved).toBe(poison.length);
  expect(report.rows.slice(0, 10).every((row) => row.unresolved === undefined)).toBe(true);
  for (const row of report.rows.slice(10)) expect(row.unresolved).toEqual(['item']);
});

test('isQueryableItemId: kosong, koma, dan lebih dari 100 unit UTF-16 ditolak', () => {
  expect(isQueryableItemId('abc-123')).toBe(true);
  expect(isQueryableItemId('a'.repeat(100))).toBe(true);
  expect(isQueryableItemId('a'.repeat(101))).toBe(false);
  expect(isQueryableItemId('')).toBe(false);
  expect(isQueryableItemId('  ')).toBe(false);
  expect(isQueryableItemId('a,b')).toBe(false);
});

test('proofMin item dibawa ke baris impor; item yang tak wajib foto lagi membersihkan nilai lama', async () => {
  const rows = rowsFor([{ id: 'i1' }, { id: 'i2' }]).map((row) =>
    row.itemId === 'i2' ? { ...row, proofMin: 3 } : row,
  );
  const report = await verifyImported(rows, {
    findItems: async (chunk) =>
      chunk.map((id) => ({ ...lookup(id), proofMin: id === 'i1' ? 2 : 0 })),
    stickersOf: async () => [],
    locations,
    buOptions: bus,
  });
  expect(report.rows[0]?.proofMin).toBe(2);
  expect(report.rows[1]).not.toHaveProperty('proofMin');
});

function rowWithBu(buId: string): StagingRow[] {
  return rowsFor([{ id: 'i1' }]).map((row) => ({ ...row, buId, buLabel: 'dari berkas' }));
}

const deps = (buOptions: typeof bus | null) => ({
  findItems: async (chunk: readonly string[]) => chunk.map((id) => lookup(id)),
  stickersOf: async () => [],
  locations,
  buOptions,
});

test('BU baris di luar BU item tetapi ada di daftar BU tulis: tidak lagi "pilih ulang"; label BU dari server', async () => {
  const report = await verifyImported(rowWithBu('b2'), deps(bus));
  expect(report.unresolved).toBe(0);
  expect(report.rows[0]).toMatchObject({ buId: 'b2', buLabel: 'BU2' });
  expect(report.rows[0]?.unresolved).toBeUndefined();
});

test('BU baris yang tidak ada di daftar BU tulis ditandai pilih ulang item', async () => {
  const report = await verifyImported(rowWithBu('b9'), deps(bus));
  expect(report.unresolved).toBe(1);
  expect(report.rows[0]?.unresolved).toEqual(['item']);
});

test('BU kosong: terisi dari item hanya bila item punya tepat satu BU tulis', async () => {
  const one = await verifyImported(rowWithBu(''), deps(bus));
  expect(one.rows[0]).toMatchObject({ buId: 'b1', buLabel: 'BU1' });
  // BU item bukan BU tulis pengguna: tidak dapat ditentukan.
  const none = await verifyImported(rowWithBu(''), deps([{ id: 'b2', code: 'BU2' }]));
  expect(none.rows[0]?.unresolved).toEqual(['item']);
});

test('daftar BU tulis gagal dimuat (null): BU item dipakai sebagai batas sementara', async () => {
  const ok = await verifyImported(rowWithBu('b1'), deps(null));
  expect(ok.unresolved).toBe(0);
  const outside = await verifyImported(rowWithBu('b2'), deps(null));
  expect(outside.rows[0]?.unresolved).toEqual(['item']);
});

test('item tidak dikenal tetap ditandai pilih ulang walau BU ada di daftar BU tulis', async () => {
  const report = await verifyImported(rowWithBu('b1'), {
    ...deps(bus),
    findItems: async () => [],
  });
  expect(report.rows[0]?.unresolved).toEqual(['item']);
});

const FORM_V2 = {
  formId: 'f1',
  name: 'QC Router',
  versionId: 'v2',
  version: 2,
  fields: [
    {
      key: 'a',
      type: 'text' as const,
      label: 'Fisik',
      help: '',
      required: true,
      unit: '',
      options: [],
    },
    {
      key: 'n',
      type: 'number' as const,
      label: 'Tegangan',
      help: '',
      required: false,
      unit: 'V',
      options: [],
    },
  ],
};

test('verifikasi impor qcForm: versi sama masuk apa adanya; versi beda membawa jawaban cocok dan menandai needsFormRefill', async () => {
  const baseRows = rowsFor([{ id: 'i1' }, { id: 'i1' }]).map(
    (r, i): StagingRow => ({
      ...r,
      qcForm:
        i === 0
          ? {
              formId: 'f1',
              versionId: 'v2',
              version: 2,
              formName: '',
              answers: { a: 'bagus', n: '12' } as Record<string, string>,
              verdict: 'pass',
              failNote: '',
            }
          : {
              formId: 'f1',
              versionId: 'v1',
              version: 1,
              formName: '',
              answers: { a: 'bagus', n: 'bukan-angka', hapus: 'x' } as Record<string, string>,
              verdict: 'pass',
              failNote: '',
            },
    }),
  );
  const report = await verifyImported(baseRows, {
    ...deps(bus),
    findItems: async () => [{ ...lookup('i1'), qcForm: FORM_V2 }],
  });
  expect(report.formRefill).toBe(1);
  expect(report.formMissing).toBe(0);
  // Baris 0: versi sama -> masuk apa adanya, tanpa needsFormRefill.
  expect(report.rows[0]?.needsFormRefill).toBeUndefined();
  expect(report.rows[0]?.qcForm).toMatchObject({
    formId: 'f1',
    versionId: 'v2',
    formName: 'QC Router',
    answers: { a: 'bagus', n: '12' },
  });
  // Baris 1: versi berbeda -> jawaban cocok terbawa, tak cocok dibuang, needsFormRefill = true.
  expect(report.rows[1]?.needsFormRefill).toBe(true);
  expect(report.rows[1]?.qcForm?.answers).toEqual({ a: 'bagus' });
});

test('verifikasi impor qcForm: form dilepas dari Tipe membuang jawaban lama dan menandai needsFormRefill; berkas lama tanpa qcForm pada Tipe berform menandai qcFormRequired', async () => {
  const detached = rowsFor([{ id: 'i1' }]).map((r) => ({
    ...r,
    qcForm: {
      formId: 'f1',
      versionId: 'v1',
      version: 1,
      formName: '',
      answers: { a: 'x' },
      verdict: 'pass' as const,
      failNote: '',
    },
  }));
  const r1 = await verifyImported(detached, {
    ...deps(bus),
    findItems: async () => [lookup('i1')],
  });
  expect(r1.formRefill).toBe(1);
  expect(r1.rows[0]?.qcForm).toBeUndefined();
  expect(r1.rows[0]?.needsFormRefill).toBe(true);

  const missing = rowsFor([{ id: 'i2' }]);
  const r2 = await verifyImported(missing, {
    ...deps(bus),
    findItems: async () => [{ ...lookup('i2'), qcForm: FORM_V2 }],
  });
  expect(r2.formMissing).toBe(1);
  expect(r2.rows[0]?.qcForm).toBeUndefined();
  expect(r2.rows[0]?.qcFormRequired).toBe(true);
});
