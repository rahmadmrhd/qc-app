import type { SerialRowInput } from '@shared/contract';
import { describe, expect, test } from 'vitest';
import { existingByNumber, importChunks, importRejection, stickerPicks } from './import-save';

const plain = { proofRequired: false };

describe('importRejection', () => {
  test('wajib foto, berform QC, dan tanpa Item ditolak pada kedua mode', () => {
    for (const mode of ['new', 'recheck'] as const) {
      expect(importRejection({}, undefined, mode)).toContain('Item belum');
      expect(importRejection({}, { proofRequired: true }, mode)).toContain('foto');
      expect(importRejection({}, { ...plain, qcForm: {} as never }, mode)).toContain('Form QC');
      expect(importRejection({}, plain, mode)).toBeNull();
    }
  });

  test('jumlah nomor hanya diperiksa pada Catat Baru', () => {
    const pair = { ...plain, serialCount: 2 as const };
    expect(importRejection({}, pair, 'new')).toContain('SN 2');
    expect(importRejection({}, pair, 'recheck')).toBeNull();
    expect(importRejection({ serial2: 'B' }, pair, 'new')).toBeNull();
    expect(importRejection({ serial2: 'B' }, plain, 'new')).toContain('satu nomor');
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

test('existingByNumber berkunci semua nomor unit', () => {
  const map = existingByNumber([{ serial: 'A', serials: ['A', 'B'] } as never]);
  expect([...map.keys()]).toEqual(['A', 'B']);
});

test('Cek Ulang: unit satu nomor ke Item pair wajib SN 2', () => {
  const pair = { ...plain, serialCount: 2 as const };
  const single = { itemId: 'lama' };
  expect(importRejection({}, pair, 'recheck', single, 'pair')).toContain('isi SN 2');
  expect(importRejection({ serial2: 'B' }, pair, 'recheck', single, 'pair')).toBeNull();
  expect(importRejection({}, pair, 'recheck', { itemId: 'pair' }, 'pair')).toBeNull();
  const both = { itemId: 'lama', serials: ['A', 'B'] };
  expect(importRejection({}, pair, 'recheck', both, 'pair')).toBeNull();
});
