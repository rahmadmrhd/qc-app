import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CatalogItemDto,
  DESKTOP_CATALOG_VERSION,
  type DesktopCatalogDto,
} from '@shared/desktop-catalog';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import { createCatalogStore } from './catalog-store';
import { isParallelTipe } from './parallel-tipe';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-parallel-tipe-'));
});
afterEach(() => {
  removeTempDirSync(dir);
});

const item = (id: string, patch: Partial<CatalogItemDto> = {}): CatalogItemDto => ({
  id,
  brand: 'Ubiquiti',
  model: id,
  aliases: [],
  businessUnits: [],
  stickerIds: [],
  stickerPhotos: [],
  ...patch,
});

function catalogOf(items: CatalogItemDto[]): DesktopCatalogDto {
  return { version: DESKTOP_CATALOG_VERSION, items, stickerTypes: [], stickers: [], files: [] };
}

const BATCH = {
  brandId: 'brand-ubnt',
  firmwareCode: 'XW',
  firmwares: [
    { brandId: 'brand-ubnt', code: 'XW' },
    { brandId: 'brand-ubnt', code: 'XM' },
    { brandId: 'brand-mk', code: 'AC' },
  ],
};

function storeWith(items: CatalogItemDto[]) {
  const store = createCatalogStore(dir);
  store.write({
    catalog: catalogOf(items),
    etag: 'e',
    syncedAt: '2026-12-03T00:00:00.000Z',
  });
  return store;
}

describe('isParallelTipe', () => {
  test('hanya parallelInject true di katalog tersimpan yang boleh paralel', () => {
    const empty = createCatalogStore(dir);
    expect(isParallelTipe(empty, 'ya', BATCH)).toBe(false);
    const store = storeWith([
      item('ya', { parallelInject: true, brandId: 'brand-ubnt' }),
      item('tidak', { parallelInject: false, brandId: 'brand-ubnt' }),
      item('tanpa', { brandId: 'brand-ubnt' }),
    ]);
    expect(isParallelTipe(store, 'ya', BATCH)).toBe(true);
    expect(isParallelTipe(store, 'tidak', BATCH)).toBe(false);
    expect(isParallelTipe(store, 'tanpa', BATCH)).toBe(false);
    expect(isParallelTipe(store, 'tak-dikenal', BATCH)).toBe(false);
  });

  test('Tipe yang disebut harus cocok dengan Merk batch (renderer tak dapat meminjam centang Tipe lain)', () => {
    const store = storeWith([
      item('lain-merk', { parallelInject: true, brandId: 'brand-mk' }),
      item('tanpa-merk', { parallelInject: true }),
    ]);
    expect(isParallelTipe(store, 'lain-merk', BATCH)).toBe(false);
    expect(isParallelTipe(store, 'tanpa-merk', BATCH)).toBe(false);
  });

  test('Tipe berfirmware yang ada di bundel harus sama dengan firmware batch', () => {
    const store = storeWith([
      item('xw', { parallelInject: true, brandId: 'brand-ubnt', firmware: 'XW' }),
      item('xm', { parallelInject: true, brandId: 'brand-ubnt', firmware: 'XM' }),
    ]);
    expect(isParallelTipe(store, 'xw', BATCH)).toBe(true);
    expect(isParallelTipe(store, 'xm', BATCH)).toBe(false);
    expect(isParallelTipe(store, 'xm', { ...BATCH, firmwareCode: 'XM' })).toBe(true);
  });

  test('Tipe tanpa firmware, atau berfirmware yang tak ada di bundel, tetap paralel (firmware dipilih manual)', () => {
    const store = storeWith([
      item('kosong', { parallelInject: true, brandId: 'brand-ubnt' }),
      item('kosong2', { parallelInject: true, brandId: 'brand-ubnt', firmware: '' }),
      item('hilang', { parallelInject: true, brandId: 'brand-ubnt', firmware: 'HILANG' }),
      // Kode yang sama milik Merk lain di bundel tidak dihitung sebagai firmware Tipe ini.
      item('merk-lain', { parallelInject: true, brandId: 'brand-ubnt', firmware: 'AC' }),
    ]);
    expect(isParallelTipe(store, 'kosong', BATCH)).toBe(true);
    expect(isParallelTipe(store, 'kosong2', BATCH)).toBe(true);
    expect(isParallelTipe(store, 'hilang', BATCH)).toBe(true);
    expect(isParallelTipe(store, 'merk-lain', BATCH)).toBe(true);
  });
});
