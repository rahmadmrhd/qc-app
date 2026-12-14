import { describe, expect, test } from 'bun:test';
import { parseDesktopCatalog } from './desktop-catalog';

const item = {
  id: 'i1',
  brand: 'Ubiquiti',
  model: 'AF-5XHD',
  aliases: [],
  businessUnits: [],
  stickerIds: [],
  stickerPhotos: [],
};

const catalogOf = (entry: Record<string, unknown>) => ({
  version: 1,
  items: [entry],
  stickerTypes: [],
  stickers: [],
  files: [],
});

describe('parseDesktopCatalog: firmware item', () => {
  test('server lama (tanpa field firmware) tetap sah', () => {
    expect(parseDesktopCatalog(catalogOf(item))).not.toBeNull();
  });
  test('firmware berupa teks pendek sah', () => {
    const parsed = parseDesktopCatalog(catalogOf({ ...item, firmware: 'af5xhd' }));
    expect(parsed?.items[0]?.firmware).toBe('af5xhd');
    expect(parseDesktopCatalog(catalogOf({ ...item, firmware: '' }))).not.toBeNull();
  });
  test('firmware bukan teks atau terlalu panjang = katalog ditolak', () => {
    expect(parseDesktopCatalog(catalogOf({ ...item, firmware: 5 }))).toBeNull();
    expect(parseDesktopCatalog(catalogOf({ ...item, firmware: null }))).toBeNull();
    expect(parseDesktopCatalog(catalogOf({ ...item, firmware: 'x'.repeat(41) }))).toBeNull();
  });
});

describe('parseDesktopCatalog: serialCount item', () => {
  test('server lama (tanpa serialCount) tetap sah; 1 dan 2 sah', () => {
    expect(parseDesktopCatalog(catalogOf(item))?.items[0]?.serialCount).toBeUndefined();
    expect(parseDesktopCatalog(catalogOf({ ...item, serialCount: 1 }))).not.toBeNull();
    const pair = parseDesktopCatalog(catalogOf({ ...item, serialCount: 2 }));
    expect(pair?.items[0]?.serialCount).toBe(2);
  });
  test('serialCount selain 1 atau 2 = katalog ditolak', () => {
    expect(parseDesktopCatalog(catalogOf({ ...item, serialCount: 3 }))).toBeNull();
    expect(parseDesktopCatalog(catalogOf({ ...item, serialCount: '2' }))).toBeNull();
    expect(parseDesktopCatalog(catalogOf({ ...item, serialCount: null }))).toBeNull();
  });
});

describe('parseDesktopCatalog: brandId item', () => {
  test('desktop atau server lama (tanpa brandId) tetap sah; brandId teks tak kosong sah', () => {
    expect(parseDesktopCatalog(catalogOf(item))).not.toBeNull();
    const parsed = parseDesktopCatalog(
      catalogOf({ ...item, brandId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }),
    );
    expect(parsed?.items[0]?.brandId).toBe('01ARZ3NDEKTSV4RRFFQ69G5FAV');
  });
  test('brandId bukan teks, kosong, atau lebih dari 100 karakter = katalog ditolak', () => {
    expect(parseDesktopCatalog(catalogOf({ ...item, brandId: 5 }))).toBeNull();
    expect(parseDesktopCatalog(catalogOf({ ...item, brandId: null }))).toBeNull();
    expect(parseDesktopCatalog(catalogOf({ ...item, brandId: '' }))).toBeNull();
    expect(parseDesktopCatalog(catalogOf({ ...item, brandId: 'x'.repeat(101) }))).toBeNull();
  });
});

describe('parseDesktopCatalog: parallelInject item', () => {
  test('desktop atau server lama (tanpa field) tetap sah; boolean sah', () => {
    expect(parseDesktopCatalog(catalogOf(item))).not.toBeNull();
    expect(
      parseDesktopCatalog(catalogOf({ ...item, parallelInject: true }))?.items[0]?.parallelInject,
    ).toBe(true);
    expect(parseDesktopCatalog(catalogOf({ ...item, parallelInject: false }))).not.toBeNull();
  });
  test('bukan boolean = katalog ditolak', () => {
    for (const parallelInject of ['true', 1, null]) {
      expect(parseDesktopCatalog(catalogOf({ ...item, parallelInject }))).toBeNull();
    }
  });
});

describe('parseDesktopCatalog: businessUnits pada item', () => {
  test('isi yang salah (null, id kosong, field bukan teks, bukan larik) = katalog ditolak; yang benar sah', () => {
    const ref = { id: 'b1', code: 'DEF', name: 'BU Bawaan' };
    expect(parseDesktopCatalog(catalogOf({ ...item, businessUnits: [ref] }))).not.toBeNull();
    for (const businessUnits of [
      [null],
      [{ ...ref, id: '' }],
      [{ ...ref, name: 5 }],
      ['b1'],
      'x',
    ]) {
      expect(
        parseDesktopCatalog(catalogOf({ ...item, businessUnits })),
        JSON.stringify(businessUnits),
      ).toBeNull();
    }
  });
});

describe('parseDesktopCatalog: BU dan lokasi (pilihan form inject)', () => {
  const withTargets = (extra: Record<string, unknown>) => ({ ...catalogOf(item), ...extra });
  const ref = { id: 'b1', code: 'DEF', name: 'BU Bawaan' };

  test('server atau cache lama (tanpa businessUnits/locations) tetap sah', () => {
    expect(parseDesktopCatalog(catalogOf(item))).not.toBeNull();
  });
  test('daftar BU dan lokasi yang benar diteruskan apa adanya', () => {
    const parsed = parseDesktopCatalog(withTargets({ businessUnits: [ref], locations: [ref] }));
    expect(parsed?.businessUnits).toEqual([ref]);
    expect(parsed?.locations).toEqual([ref]);
  });
  test('bentuk salah (bukan larik, id kosong, field bukan teks) = katalog ditolak', () => {
    expect(parseDesktopCatalog(withTargets({ locations: 'x' }))).toBeNull();
    expect(parseDesktopCatalog(withTargets({ locations: [{ ...ref, id: '' }] }))).toBeNull();
    expect(parseDesktopCatalog(withTargets({ businessUnits: [{ ...ref, name: 5 }] }))).toBeNull();
    expect(parseDesktopCatalog(withTargets({ businessUnits: [null] }))).toBeNull();
  });
});
