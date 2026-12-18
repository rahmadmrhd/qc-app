import type { DesktopCatalogDto } from '@shared/desktop-catalog';
import { describe, expect, test } from 'vitest';
import {
  catalogBuOptions,
  catalogItemOptions,
  catalogItemsById,
  catalogLocationOptions,
  catalogQcFormOf,
  catalogStickerOptions,
  offlineSerialQueryResult,
} from './catalog-options';

const FORM_A = {
  id: 'form-a',
  name: 'Form Router',
  versionId: 'ver-a2',
  version: 2,
  fields: [
    {
      key: 'k1',
      type: 'text' as const,
      label: 'Cek port',
      help: '',
      required: true,
      unit: '',
      options: [],
    },
  ],
};

const CATALOG: DesktopCatalogDto = {
  version: 1,
  items: [
    {
      id: 'i-form',
      brand: 'Ubiquiti',
      model: 'AF-5XHD',
      aliases: ['AirFiber'],
      serialCount: 2,
      qcFormId: 'form-a',
      businessUnits: [{ id: 'b1', code: 'DEF', name: 'BU Bawaan' }],
      stickerIds: ['s1'],
      stickerPhotos: [],
    },
    {
      id: 'i-plain',
      brand: 'Mikrotik',
      model: 'RB-750',
      aliases: [],
      businessUnits: [{ id: 'b1', code: 'DEF', name: 'BU Bawaan' }],
      stickerIds: [],
      stickerPhotos: [],
    },
  ],
  businessUnits: [
    { id: 'b1', code: 'DEF', name: 'BU Bawaan' },
    { id: 'b2', code: 'BBB', name: 'BU B' },
  ],
  locations: [{ id: 'l1', code: 'QC-A', name: 'QC A' }],
  qcForms: [FORM_A],
  stickerTypes: [{ id: 't1', name: 'Warranty', rule: 'bu', systemKind: '' }],
  stickers: [
    {
      id: 's1',
      typeId: 't1',
      name: 'Garansi DEF',
      alias: 'W-DEF',
      fileId: null,
      status: 'active',
    },
  ],
  files: [],
};

describe('catalog-options (adaptor katalog offline -> opsi RecordPage)', () => {
  test('catalogItemOptions mengisi qcForm dari catalog.qcForms menurut item.qcFormId', () => {
    const page = catalogItemOptions(CATALOG);
    expect(page.nextCursor).toBeNull();
    expect(page.items).toEqual([
      {
        id: 'i-form',
        label: 'Ubiquiti AF-5XHD',
        buIds: ['b1'],
        buOptions: [{ id: 'b1', code: 'DEF', name: 'BU Bawaan' }],
        proofRequired: false,
        proofMin: 1,
        serialCount: 2,
        qcForm: {
          formId: 'form-a',
          name: 'Form Router',
          versionId: 'ver-a2',
          version: 2,
          fields: FORM_A.fields,
        },
      },
      {
        id: 'i-plain',
        label: 'Mikrotik RB-750',
        buIds: ['b1'],
        buOptions: [{ id: 'b1', code: 'DEF', name: 'BU Bawaan' }],
        proofRequired: false,
        proofMin: 1,
      },
    ]);
  });

  test('pencarian menyaring menurut merk, model, dan alias', () => {
    expect(catalogItemOptions(CATALOG, 'airfiber').items.map((x) => x.id)).toEqual(['i-form']);
    expect(catalogItemOptions(CATALOG, 'rb750').items.map((x) => x.id)).toEqual(['i-plain']);
    expect(catalogItemOptions(CATALOG, 'tidak-ada').items).toEqual([]);
  });

  test('catalogItemsById dan catalogQcFormOf mengembalikan definisi form bila cocok', () => {
    expect(catalogItemsById(CATALOG, ['i-form']).items[0]?.qcForm?.versionId).toBe('ver-a2');
    expect(catalogQcFormOf(CATALOG, 'form-a')?.formId).toBe('form-a');
    expect(catalogQcFormOf(CATALOG, 'tak-ada')).toBeUndefined();
    expect(catalogQcFormOf(CATALOG, undefined)).toBeUndefined();
  });

  test('catalogBuOptions, catalogLocationOptions, dan catalogStickerOptions memetakan data katalog', () => {
    expect(catalogBuOptions(CATALOG)?.businessUnits).toHaveLength(2);
    expect(catalogLocationOptions(CATALOG)?.locations).toEqual([
      { id: 'l1', code: 'QC-A', name: 'QC A' },
    ]);
    expect(catalogStickerOptions(CATALOG, 'i-form')).toEqual({
      stickers: [
        { id: 's1', name: 'Garansi DEF', alias: 'W-DEF', typeName: 'Warranty', defaultQty: 1 },
      ],
    });
    expect(catalogStickerOptions(CATALOG, 'i-plain')).toEqual({ stickers: [] });
  });

  test('offlineSerialQueryResult hanya menangani query opsi serial dan mengabaikan lookupMany', () => {
    expect(offlineSerialQueryResult(CATALOG, ['serial', 'itemOptions', ''])).toBeDefined();
    expect(offlineSerialQueryResult(CATALOG, ['serial', 'itemsById', ['i-form']])).toBeDefined();
    expect(offlineSerialQueryResult(CATALOG, ['serial', 'buOptions'])).toBeDefined();
    expect(offlineSerialQueryResult(CATALOG, ['serial', 'locationOptions'])).toBeDefined();
    expect(
      offlineSerialQueryResult(CATALOG, ['serial', 'stickerOptions', 'i-form', 'b1', '']),
    ).toBeDefined();
    expect(offlineSerialQueryResult(CATALOG, ['serial', 'lookupMany', ['SN1']])).toBeUndefined();
    expect(offlineSerialQueryResult(CATALOG, ['other', 'x'])).toBeUndefined();
  });

  test('K4: catalogItemOptions dan catalogItemsById meneruskan proofRequired dan proofMin dari katalog (fallback false/1 untuk katalog lama)', () => {
    const [firstItem, secondItem] = CATALOG.items;
    if (!firstItem || !secondItem) throw new Error('item contoh hilang');
    const withProof: DesktopCatalogDto = {
      ...CATALOG,
      items: [
        {
          ...firstItem,
          proofRequired: true,
          proofMin: 3,
        },
        secondItem,
      ],
    };
    const page = catalogItemOptions(withProof);
    expect(page.items[0]).toMatchObject({ id: 'i-form', proofRequired: true, proofMin: 3 });
    expect(page.items[1]).toMatchObject({ id: 'i-plain', proofRequired: false, proofMin: 1 });
    expect(catalogItemsById(withProof, ['i-form']).items[0]).toMatchObject({
      proofRequired: true,
      proofMin: 3,
    });
  });
});
