import type { SerialRowInput } from '@shared/contract';
import { expect, test } from 'vitest';
import {
  chosenOutcome,
  holdOf,
  importChunks,
  newestFirst,
  nextWave,
  planImport,
  stickerPicks,
  summarizeImport,
} from './import-save';

test('importChunks membagi berurutan', () => {
  const rows = [1, 2, 3].map((n) => ({ clientId: String(n) }) as SerialRowInput);
  expect(importChunks(rows, 2).map((c) => c.map((r) => r.clientId))).toEqual([['1', '2'], ['3']]);
});

test('stickerPicks menolak lebih dari 20, bukan memotong', () => {
  const choice = (n: number) => new Map(Array.from({ length: n }, (_, i) => [`s${i}`, 1]));
  expect(stickerPicks(choice(20))).toHaveLength(20);
  expect(stickerPicks(choice(21))).toBeNull();
});

test('newestFirst mengurutkan dari tanggal terbaru tanpa mengacak yang setanggal', () => {
  const rows = [
    { testDate: '2027-01-01', n: 1 },
    { testDate: '2027-03-01', n: 2 },
    { testDate: '2027-01-01', n: 3 },
  ];
  expect(newestFirst(rows).map((row) => row.n)).toEqual([2, 1, 3]);
});

test('planImport: serial yang muncul lagi (juga di kiriman lain) tinggal riwayat atau dilewati', () => {
  const row = (clientId: string, serial: string, testDate: string) => ({
    clientId,
    serial,
    testDate,
  });
  const plan = planImport(
    [row('a', 'S1', '2027-03-01'), row('b', 's1', '2027-03-01'), row('c', 'S1', '2027-01-01')],
    [{ outcome: 'create' }, { outcome: 'create' }, { outcome: 'create' }],
  );
  expect([...plan.values()].map((entry) => entry.outcome)).toEqual(['create', 'skip', 'history']);
});

test('planImport: baris terbaru yang tidak menulis tidak mengubah jawaban server', () => {
  const plan = planImport(
    [
      { clientId: 'a', serial: 'S1', testDate: '2027-03-01' },
      { clientId: 'b', serial: 'S1', testDate: '2027-01-01' },
    ],
    [{ outcome: 'skip' }, { outcome: 'history' }],
  );
  expect(plan.get('b')?.outcome).toBe('history');
});

test('pilihan tanggal sama dan ringkasan', () => {
  expect(chosenOutcome('choose', '')).toBe('choose');
  expect(chosenOutcome('choose', 'keep')).toBe('history');
  expect(chosenOutcome('choose', 'move')).toBe('move');
  expect(chosenOutcome('skip', 'move')).toBe('skip');
  expect(
    summarizeImport([
      'create',
      'revive',
      'move',
      'recheck',
      'history',
      'skip',
      'refuse-case',
      'choose',
    ]),
  ).toEqual({ created: 2, moved: 1, updated: 1, history: 1, skipped: 2, unchosen: 1 });
});

const dated = (clientId: string, serial: string, testDate: string, serial2?: string) => ({
  clientId,
  serial,
  testDate,
  ...(serial2 ? { serial2 } : {}),
});

test('planImport: "skip" dari server tetap "skip" walau baris lebih baru menulis', () => {
  const plan = planImport(
    [dated('a', 'S1', '2027-03-01'), dated('b', 'S1', '2027-01-01')],
    [{ outcome: 'create' }, { outcome: 'skip' }],
  );
  expect(plan.get('b')?.outcome).toBe('skip');
});

test('planImport: baris terbaru yang ditolak tidak dihitung menulis', () => {
  const plan = planImport(
    [dated('a', 'S1', '2027-03-01'), dated('b', 'S1', '2027-01-01')],
    [{ outcome: 'create' }, { outcome: 'create' }],
    (row) => row.clientId === 'a',
  );
  expect(plan.get('b')?.outcome).toBe('create');
});

test('nextWave: baris lama serial yang sama menunggu yang terbaru berhasil pasti', () => {
  const rows = [
    dated('a', 'S1', '2027-03-01', 'T1'),
    dated('b', 'T1', '2027-02-01'),
    dated('c', 'S2', '2027-02-01'),
    dated('d', 's1', '2027-01-01'),
  ];
  const ids = (final: string[], tried: string[] = []) =>
    nextWave(rows, (id) => final.includes(id), new Set(tried)).map((row) => row.clientId);
  expect(ids([])).toEqual(['a', 'c']);
  expect(ids([], ['a', 'c'])).toEqual([]);
  expect(ids(['a', 'c'])).toEqual(['b', 'd']);
});

test('planImport: baris terbaru yang dilewati tidak menutupi baris berikutnya yang menulis', () => {
  const plan = planImport(
    [
      dated('a', 'S1', '2027-03-01'),
      dated('b', 'S1', '2027-02-01'),
      dated('c', 'S1', '2027-01-01'),
    ],
    [{ outcome: 'skip' }, { outcome: 'recheck' }, { outcome: 'recheck' }],
  );
  expect([...plan.values()].map((entry) => entry.outcome)).toEqual(['skip', 'recheck', 'history']);
});

test('holdOf: urutan alasan baris ditahan', () => {
  const ok = { unit: null, duplicate: false, recorded2: false, gateReason: null } as const;
  const of = (patch: Partial<Parameters<typeof holdOf>[0]>) =>
    holdOf({ ...ok, outcome: 'create', ...patch });
  expect(of({})).toBeNull();
  expect(of({ unit: 'no_item', outcome: 'skip' })).toBe('no_item');
  expect(of({ duplicate: true, unit: 'missing2', outcome: 'skip' })).toBe('duplicate');
  // Yang sudah tercatat tidak dikirim, jadi tidak ada yang perlu diputuskan.
  expect(of({ unit: 'missing2', outcome: 'skip' })).toBeNull();
  expect(of({ unit: 'swap', recorded2: true })).toBe('swap');
  expect(of({ recorded2: true })).toBe('recorded2');
  for (const outcome of ['refuse-case', 'refuse-broken', 'refuse-recorded'] as const) {
    expect(of({ outcome })).toBe('refused');
  }
  // Gerbang Barang Masuk hanya untuk hasil yang menulis catatan.
  expect(of({ gateReason: 'salah tipe', outcome: 'move' })).toBe('refused');
  expect(of({ gateReason: 'salah tipe', outcome: 'history' })).toBeNull();
  expect(of({ outcome: 'choose' })).toBe('choose');
  // Pratinjau belum datang: hanya alasan dari berkas.
  expect(of({ outcome: undefined, unit: 'same' })).toBe('same');
  expect(of({ outcome: undefined, gateReason: 'salah tipe' })).toBeNull();
});
