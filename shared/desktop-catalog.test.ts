import { describe, expect, test } from 'bun:test';
import { CATALOG_LIMITS, parseDesktopCatalog } from './desktop-catalog';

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

describe('parseDesktopCatalog: qcForms dan qcFormId item', () => {
  const field = {
    key: 'f1',
    type: 'text' as const,
    label: 'Catatan visual',
    help: '',
    required: true,
    unit: '',
    options: [] as string[],
  };
  const qcForm = {
    id: 'form-1',
    name: 'Form Router',
    versionId: 'ver-1',
    version: 1,
    fields: [field],
  };

  test('katalog lama tanpa qcForms dan qcFormId tetap sah', () => {
    const parsed = parseDesktopCatalog(catalogOf(item));
    expect(parsed).not.toBeNull();
    expect(parsed?.qcForms).toBeUndefined();
    expect(parsed?.items[0]?.qcFormId).toBeUndefined();
  });

  test('katalog dengan qcForms sah dan item.qcFormId yang cocok diterima', () => {
    const parsed = parseDesktopCatalog({
      ...catalogOf({ ...item, qcFormId: 'form-1' }),
      qcForms: [qcForm],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.qcForms).toEqual([qcForm]);
    expect(parsed?.items[0]?.qcFormId).toBe('form-1');
  });

  test('item.qcFormId yang merujuk form tak ada di qcForms (atau tanpa qcForms) ditolak', () => {
    expect(parseDesktopCatalog(catalogOf({ ...item, qcFormId: 'form-1' }))).toBeNull();
    expect(
      parseDesktopCatalog({
        ...catalogOf({ ...item, qcFormId: 'form-hilang' }),
        qcForms: [qcForm],
      }),
    ).toBeNull();
  });

  test('item.qcFormId bukan teks, kosong, atau terlalu panjang = ditolak', () => {
    for (const qcFormId of [123, null, '', 'x'.repeat(101)]) {
      expect(
        parseDesktopCatalog({
          ...catalogOf({ ...item, qcFormId }),
          qcForms: [qcForm],
        }),
      ).toBeNull();
    }
  });

  test('qcForms melebihi CATALOG_LIMITS.qcForms (5000) atau id form ganda ditolak', () => {
    expect(CATALOG_LIMITS.qcForms).toBe(5000);
    const exact = Array.from({ length: CATALOG_LIMITS.qcForms }, (_, i) => ({
      ...qcForm,
      id: `form-${i}`,
      versionId: `ver-${i}`,
    }));
    expect(parseDesktopCatalog({ ...catalogOf(item), qcForms: exact })).not.toBeNull();
    const tooMany = [...exact, { ...qcForm, id: 'form-extra', versionId: 'ver-extra' }];
    expect(parseDesktopCatalog({ ...catalogOf(item), qcForms: tooMany })).toBeNull();
    expect(
      parseDesktopCatalog({
        ...catalogOf(item),
        qcForms: [qcForm, { ...qcForm, versionId: 'ver-2' }],
      }),
    ).toBeNull();
  });

  test('proofRequired dan proofMin (1..5) pada item divalidasi dengan benar', () => {
    expect(parseDesktopCatalog(catalogOf(item))).not.toBeNull();
    const ok = parseDesktopCatalog(catalogOf({ ...item, proofRequired: true, proofMin: 3 }));
    expect(ok?.items[0]?.proofRequired).toBe(true);
    expect(ok?.items[0]?.proofMin).toBe(3);
    expect(
      parseDesktopCatalog(catalogOf({ ...item, proofRequired: false, proofMin: 1 })),
    ).not.toBeNull();
    expect(
      parseDesktopCatalog(catalogOf({ ...item, proofRequired: true, proofMin: 5 })),
    ).not.toBeNull();
    for (const bad of [
      { proofRequired: 'true' },
      { proofRequired: 1 },
      { proofRequired: null },
      { proofMin: 0 },
      { proofMin: 6 },
      { proofMin: 1.5 },
      { proofMin: '2' },
      { proofMin: null },
    ]) {
      expect(parseDesktopCatalog(catalogOf({ ...item, ...bad })), JSON.stringify(bad)).toBeNull();
    }
  });

  test('form dengan bentuk atau isian melanggar validateQcFields ditolak', () => {
    const badForms: unknown[] = [
      null,
      { ...qcForm, id: '' },
      { ...qcForm, name: '   ' },
      { ...qcForm, name: 'x'.repeat(201) },
      { ...qcForm, versionId: '' },
      { ...qcForm, version: 0 },
      { ...qcForm, version: 1.5 },
      { ...qcForm, fields: 'bukan-larik' },
      { ...qcForm, fields: [null] },
      { ...qcForm, fields: [{ ...field, type: 'unknown' }] },
      // Melanggar validateQcFields: section tidak boleh required
      { ...qcForm, fields: [{ ...field, type: 'section', required: true }] },
      // Melanggar validateQcFields: key ganda
      { ...qcForm, fields: [field, { ...field }] },
      // Melanggar validateQcFields: select tanpa pilihan
      { ...qcForm, fields: [{ ...field, type: 'select', options: [] }] },
    ];
    for (const bad of badForms) {
      expect(
        parseDesktopCatalog({ ...catalogOf(item), qcForms: [bad] }),
        JSON.stringify(bad),
      ).toBeNull();
    }
  });
});
