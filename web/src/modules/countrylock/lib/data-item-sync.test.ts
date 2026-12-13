import type { CatalogStatus } from '@countrylock/bridge-contract';
import { describe, expect, test } from 'vitest';
import { describeDataItemSync, formatSyncedAt } from './data-item-sync';

const OK: CatalogStatus = {
  state: 'ok',
  itemCount: 4,
  syncedAt: '2026-11-18T10:00:00.000Z',
  error: null,
};

describe('formatSyncedAt', () => {
  test('waktu sah diformat; kosong atau tak terbaca = null', () => {
    expect(formatSyncedAt('2026-11-18T10:00:00.000Z')).toEqual(expect.stringContaining('2026'));
    expect(formatSyncedAt(null)).toBeNull();
    expect(formatSyncedAt('')).toBeNull();
    expect(formatSyncedAt('bukan tanggal')).toBeNull();
  });
});

describe('describeDataItemSync', () => {
  test('ok dengan waktu sinkron: teks "Sinkron terakhir: ..." dan hint memuat jumlah Tipe', () => {
    const d = describeDataItemSync(OK);
    expect(d.text).toContain('Sinkron terakhir:');
    expect(d.hint).toContain('4 Tipe');
    expect(d.warn).toBe(false);
  });

  test('belum pernah sinkron: teks "Belum pernah sinkron"', () => {
    const d = describeDataItemSync({
      state: 'error',
      itemCount: 0,
      syncedAt: null,
      error: 'UNAVAILABLE',
    });
    expect(d.text).toBe('Belum pernah sinkron');
  });

  test('syncing: teks "Menyinkronkan..." tanpa warn', () => {
    const d = describeDataItemSync({ ...OK, state: 'syncing' });
    expect(d.text).toBe('Menyinkronkan...');
    expect(d.warn).toBe(false);
  });

  test('error UNAVAILABLE: warn true, hint sesuai', () => {
    const d = describeDataItemSync({ ...OK, state: 'error', error: 'UNAVAILABLE' });
    expect(d.warn).toBe(true);
    expect(d.hint).toContain('Tidak dapat terhubung ke server');
  });

  test('error REJECTED: hint sesuai', () => {
    const d = describeDataItemSync({ ...OK, state: 'error', error: 'REJECTED' });
    expect(d.warn).toBe(true);
    expect(d.hint).toContain('Server menolak sinkron');
  });
});
