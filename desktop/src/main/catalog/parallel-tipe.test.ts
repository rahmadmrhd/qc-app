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

describe('isParallelTipe', () => {
  test('hanya parallelInject true di katalog tersimpan yang boleh paralel', () => {
    const store = createCatalogStore(dir);
    expect(isParallelTipe(store, 'ya')).toBe(false);
    store.write({
      catalog: catalogOf([
        item('ya', { parallelInject: true }),
        item('tidak', { parallelInject: false }),
        item('tanpa'),
      ]),
      etag: 'e',
      syncedAt: '2026-12-03T00:00:00.000Z',
    });
    expect(store.read()).not.toBeNull();
    expect(isParallelTipe(store, 'ya')).toBe(true);
    expect(isParallelTipe(store, 'tidak')).toBe(false);
    expect(isParallelTipe(store, 'tanpa')).toBe(false);
    expect(isParallelTipe(store, 'tak-dikenal')).toBe(false);
  });
});
