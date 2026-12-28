import type { SerialRowInput } from '@shared/contract';
import { describe, expect, test } from 'vitest';
import { existingByNumber, importChunks, importRejection, stickerPicks } from './import-save';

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

test('existingByNumber berkunci semua nomor unit', () => {
  const map = existingByNumber([{ serial: 'A', serials: ['A', 'B'] } as never]);
  expect([...map.keys()]).toEqual(['A', 'B']);
});
