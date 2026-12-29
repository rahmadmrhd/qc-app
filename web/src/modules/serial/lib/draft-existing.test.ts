import type { SerialExistingDto } from '@shared/contract';
import { expect, test } from 'vitest';
import {
  addSerials,
  applyBulk,
  applyLookup,
  applyLookupCounted,
  completesPair,
  type Defaults,
  existingBuProblem,
  existingProblem,
  isExistingBlocked,
  isIncomplete,
  lookupKeyOf,
  rowsToLookup,
  type StagingRow,
  storedDifferences,
  toRowInput,
} from './draft';

// Cek ulang: serial yang sudah tercatat (keunikan se-sistem).

const defaults: Defaults = {
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  buId: 'b1',
  buLabel: 'BU1',
  testDate: '2026-11-12',
  locationId: 'l1',
  locationLabel: 'Jakarta',
  sample: false,
  note: '',
  mode: 'recheck',
};

function seed(texts: string[]): StagingRow[] {
  let n = 0;
  return addSerials(
    [],
    texts.join('\n'),
    defaults,
    () => `id-${String(++n).padStart(8, '0')}`,
    () => '2026-11-12T10:00:00.000Z',
  ).rows;
}

function dto(over: Partial<SerialExistingDto> = {}): SerialExistingDto {
  return {
    serial: 'AAA111',
    id: 'sn1',
    itemId: 'i9',
    itemLabel: 'Tipe Catatan',
    buId: 'b2',
    buCode: 'BU2',
    status: 'good',
    hasOpenCase: false,
    proofRequired: false,
    proofMin: 0,
    recheckBuIds: ['b2', 'b3'],
    ...over,
  };
}

test('applyLookup: serial yang sudah ada ditempeli data tersimpan; isian baris tidak diubah', () => {
  const rows = seed(['AAA111', 'BBB222']).map((row) => ({ ...row, sample: true, note: 'catatan' }));
  const next = applyLookup(rows, new Set(['AAA111', 'BBB222']), [dto()]);
  expect(next[0]).toEqual({ ...rows[0], existing: expect.objectContaining({ id: 'sn1' }) });
  expect(storedDifferences(next[0] as StagingRow)).toEqual(['Tipe', 'Business Unit']);
  // Baris yang serialnya belum ada tidak berubah.
  expect(next[1]).toBe(rows[1]);
});

test('applyLookup: minimum foto item catatan hanya dipakai bila Item baris sama', () => {
  const [row] = seed(['AAA111']);
  const stored = dto({ proofRequired: true, proofMin: 2 });
  const [other] = applyLookup([row as StagingRow], new Set(['AAA111']), [stored]);
  expect(other?.proofMin).toBeUndefined();
  const [same] = applyLookup([row as StagingRow], new Set(['AAA111']), [
    { ...stored, itemId: 'i1' },
  ]);
  expect(same?.proofMin).toBe(2);
});

test('applyLookup: penyegaran mempertahankan BU dan stiker pilihan; larik sama bila tak berubah', () => {
  const [row] = seed(['AAA111']);
  const picked = applyLookup([row as StagingRow], new Set(['AAA111']), [dto()]).map((entry) => ({
    ...entry,
    buId: 'b3',
    buLabel: 'BU3',
    stickers: [{ stickerId: 's1', name: 'A', qty: 1 }],
  }));
  expect(applyLookup(picked, new Set(['AAA111']), [dto()])).toBe(picked);
  const [refreshed] = applyLookup(picked, new Set(['AAA111']), [dto({ hasOpenCase: true })]);
  expect(refreshed).toMatchObject({
    buId: 'b3',
    stickers: [{ stickerId: 's1', name: 'A', qty: 1 }],
    existing: { hasOpenCase: true },
  });
});

test('applyLookup: serial yang tak ada lagi membuang penanda Cek ulang; serial tak ditanyakan diabaikan', () => {
  const [row] = seed(['AAA111']);
  const [marked] = applyLookup([row as StagingRow], new Set(['AAA111']), [dto()]);
  const [cleared] = applyLookup([marked as StagingRow], new Set(['AAA111']), []);
  expect(cleared?.existing).toBeUndefined();
  expect(cleared?.stickers).toBeNull();
  const rows = [marked as StagingRow];
  expect(applyLookup(rows, new Set(['LAIN']), [])).toBe(rows);
});

test('existingProblem/existingBuProblem/isExistingBlocked: laporan aktif, Rusak, dan BU yang tak sah', () => {
  const [base] = seed(['AAA111']);
  const mk = (over: Partial<SerialExistingDto>): StagingRow => ({
    ...(applyLookup([base as StagingRow], new Set(['AAA111']), [dto(over)])[0] as StagingRow),
    buId: 'b2',
  });
  expect(existingProblem(mk({ hasOpenCase: true }))).toBe(
    'Serial ini sedang ada laporan aktif; selesaikan lewat halaman laporannya.',
  );
  expect(existingProblem(mk({ status: 'broken' }))).toBe('Unit ini sudah dinyatakan rusak.');
  expect(existingProblem(mk({}))).toBeNull();
  expect(isExistingBlocked(mk({}))).toBe(false);
  expect(isExistingBlocked(mk({ hasOpenCase: true }))).toBe(true);
  expect(existingBuProblem(mk({ recheckBuIds: [] }))).toMatch(/belum punya akses/);
  expect(isExistingBlocked(mk({ recheckBuIds: [] }))).toBe(true);
  const odd = { ...mk({}), buId: 'b9', buLabel: 'BU9' };
  expect(existingBuProblem(odd)).toMatch(/tidak bisa dipakai/);
  expect(existingProblem(base as StagingRow)).toBeNull();
  expect(isExistingBlocked(base as StagingRow)).toBe(false);
});

test('applyBulk: baris Cek ulang mengikuti ubah massal seperti baris lain', () => {
  const rows = applyLookup(seed(['AAA111']), new Set(['AAA111']), [dto()]);
  const next = applyBulk(rows, new Set(rows.map((row) => row.clientId)), {
    itemId: 'i2',
    itemLabel: 'Tipe Bulk',
    sample: true,
    buId: 'b3',
    buLabel: 'BU3',
  });
  expect(next[0]).toMatchObject({ itemId: 'i2', sample: true, buId: 'b3', stickers: null });
});

test('toRowInput: baris Cek ulang mengirim isian baris, bukan data tersimpan', () => {
  const [row] = applyLookup(seed(['AAA111']), new Set(['AAA111']), [dto()]);
  expect(toRowInput({ ...(row as StagingRow), stickers: [] })).toMatchObject({
    serial: 'AAA111',
    itemId: 'i1',
    buId: 'b1',
  });
});

test('rowsToLookup: baris baru atau serial yang diganti ditanyakan; pasangan yang sudah ditanyakan tidak', () => {
  const rows = seed(['AAA111', 'BBB222']);
  const done = new Set([lookupKeyOf(rows[0] as StagingRow)]);
  expect(rowsToLookup(rows, done).map((row) => row.serial)).toEqual(['BBB222']);
  const edited = [{ ...(rows[0] as StagingRow), serial: 'CCC333' }, rows[1] as StagingRow];
  expect(rowsToLookup(edited, done).map((row) => row.serial)).toEqual(['CCC333', 'BBB222']);
});

test('applyLookupCounted: hanya metadata peringatan berubah = disegarkan tanpa dihitung berubah', () => {
  const [row] = seed(['AAA111']);
  const meta = {
    unitLocationId: 'l1',
    lastEventAt: '2026-11-25T03:00:00.000Z',
    lastActorName: 'Budi',
  };
  const first = applyLookupCounted([row as StagingRow], new Set(['AAA111']), [dto(meta)]);
  expect(first.changed).toBe(1);
  const fresh = {
    unitLocationId: 'l2',
    lastEventAt: '2026-11-26T03:00:00.000Z',
    lastActorName: 'Sari',
  };
  const second = applyLookupCounted(first.rows, new Set(['AAA111']), [dto(fresh)]);
  expect(second.changed).toBe(0);
  expect(second.rows).not.toBe(first.rows);
  expect(second.rows[0]?.existing).toMatchObject(fresh);
  expect(second.rows[0]).toMatchObject({ itemId: 'i1', buId: 'b1', stickers: null });
  // Metadata sama persis = larik yang sama.
  expect(applyLookupCounted(second.rows, new Set(['AAA111']), [dto(fresh)]).rows).toBe(second.rows);
  // Perubahan struktural tetap dihitung.
  const third = applyLookupCounted(second.rows, new Set(['AAA111']), [
    dto({ ...fresh, status: 'broken' }),
  ]);
  expect(third.changed).toBe(1);
});

test('cek ulang unit satu nomor ke Item pair: SN 2 wajib, dan SN 2 baru bukan pertentangan', () => {
  const [base] = seed(['AAA111']);
  const row = {
    ...(base as StagingRow),
    mode: 'recheck' as const,
    itemId: 'item-pair',
    serialCount: 2 as const,
  };
  const [held] = applyLookup([row], new Set(['AAA111']), [dto()]);
  expect(completesPair(held as StagingRow)).toBe(true);
  expect(isIncomplete(held as StagingRow)).toBe(true);
  const [filled] = applyLookup(
    [{ ...(held as StagingRow), serial2: 'CD34' }],
    new Set(['AAA111', 'CD34']),
    [dto()],
  );
  expect(filled?.result).toBeUndefined();
  expect(filled?.existing).toBeDefined();
  expect(isIncomplete(filled as StagingRow)).toBe(false);
});
