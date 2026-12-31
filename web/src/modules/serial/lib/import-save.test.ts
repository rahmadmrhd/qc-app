import type { SerialRowInput } from '@shared/contract';
import { describe, expect, test } from 'vitest';
import {
  chosenOutcome,
  importChunks,
  importRejection,
  newestFirst,
  planImport,
  stickerPicks,
  summarizeImport,
} from './import-save';

const plain = { proofRequired: false };

describe('importRejection', () => {
  test('wajib foto, berform QC, dan tanpa Item ditolak', () => {
    expect(importRejection({}, undefined)).toContain('Tipe belum');
    expect(importRejection({}, { proofRequired: true })).toContain('foto');
    expect(importRejection({}, { ...plain, qcForm: {} as never })).toContain('Form QC');
    expect(importRejection({}, plain)).toBeNull();
  });

  test('jumlah nomor harus cocok dengan Item', () => {
    const pair = { ...plain, serialCount: 2 as const };
    expect(importRejection({}, pair)).toContain('SN 2');
    expect(importRejection({ serial2: 'B' }, pair)).toBeNull();
    expect(importRejection({ serial2: 'B' }, plain)).toContain('satu nomor');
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
