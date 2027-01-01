import type { SerialRowInput } from '@shared/contract';
import { describe, expect, test } from 'vitest';
import {
  chosenOutcome,
  importChunks,
  importRejection,
  newestFirst,
  nextWave,
  planImport,
  rejectionOf,
  stickerPicks,
  summarizeImport,
  typedSeconds,
} from './import-save';

const plain = {};

describe('importRejection', () => {
  test('tanpa Item ditolak; Item wajib foto atau berform QC boleh diimpor', () => {
    expect(importRejection({}, undefined)).toContain('Tipe belum');
    const strict = { proofRequired: true, qcForm: {} };
    expect(importRejection({}, strict as never)).toBeNull();
    expect(importRejection({}, plain)).toBeNull();
  });

  test('galat SN 2 ketikan menjadi alasannya', () => {
    const pair = { serialCount: 2 as const };
    expect(importRejection({ serial2Error: 'salah' }, pair)).toBe('salah');
  });

  test('jumlah nomor harus cocok dengan Item', () => {
    const pair = { serialCount: 2 as const };
    expect(importRejection({}, pair)).toContain('SN 2');
    expect(importRejection({ serial2: 'B' }, pair)).toBeNull();
    expect(importRejection({ serial2: 'B' }, plain)).toContain('satu nomor');
  });
});

describe('typedSeconds', () => {
  const rows = [
    { clientId: 'a', serial: 'S1' },
    { clientId: 'b', serial: 'S1' },
    { clientId: 'c', serial: 'S2' },
    { clientId: 'd', serial: 'S3', serial2: 'T3' },
  ];

  test('dinormalisasi seperti dari berkas; serial sama boleh memakai SN 2 sama; kosong diabaikan', () => {
    const out = typedSeconds(rows, {
      a: ' aa:bb:cc:dd:ee:ff ',
      b: 'AABBCCDDEEFF',
      c: '  ',
      d: 'x',
    });
    expect(typedSeconds(rows, { a: '-', c: ' n/a ' }).size).toBe(0);
    expect([...out]).toEqual([
      ['a', { serial2: 'AABBCCDDEEFF' }],
      ['b', { serial2: 'AABBCCDDEEFF' }],
    ]);
  });

  test.each([
    ['s1', 'sama dengan SN 1'],
    ['S2', 'baris lain'],
    ['T3', 'baris lain'],
    ['x\u0007', 'karakter kontrol'],
  ])('%j ditolak', (value, reason) => {
    expect(typedSeconds(rows, { a: value }).get('a')?.serial2Error).toContain(reason);
  });

  test('SN 2 ketikan yang sama pada dua serial berbeda ditolak keduanya', () => {
    const out = typedSeconds(rows, { a: 'Z9', c: 'z9' });
    expect(out.get('a')?.serial2Error).toContain('baris lain');
    expect(out.get('c')?.serial2Error).toContain('baris lain');
  });
});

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

test('rejectionOf: gerbang Barang Masuk hanya untuk hasil yang menulis catatan; aturan Item selalu', () => {
  for (const outcome of ['create', 'revive', 'recheck', 'move'] as const)
    expect(rejectionOf({}, plain, 'salah tipe', outcome)).toBe('salah tipe');
  for (const outcome of ['history', 'skip', 'choose', 'refuse-case', undefined] as const)
    expect(rejectionOf({}, plain, 'salah tipe', outcome)).toBeNull();
  expect(rejectionOf({}, { serialCount: 2 }, null, 'history')).toMatch(/isi SN 2/);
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

test('rejectionOf: baris yang sudah tercatat tidak diminta SN 2', () => {
  const pair = { serialCount: 2 as const };
  expect(rejectionOf({}, pair, null, 'skip')).toBeNull();
  expect(rejectionOf({}, pair, null, 'recheck')).toMatch(/isi SN 2/);
  expect(rejectionOf({}, pair, null, undefined)).toMatch(/isi SN 2/);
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
