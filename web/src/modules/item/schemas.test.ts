import type { ItemDto } from '@shared/contract';
import { expect, test } from 'vitest';
import { itemFormSchema, parseAliasLines, toItemFormDefaults, toSaveItemInput } from './schemas';

const valid = {
  brandId: 'b1',
  businessUnitIds: ['bu-a'],
  model: 'ES 24 250W',
  isCountryLock: false,
  firmware: '',
  parallelInject: false,
  proofRequired: false,
  proofMin: 1,
  serialCount: 1 as const,
  boxSize: 0,
  aliasesText: '',
  stickerPhotos: [],
  stickerNeeds: [],
  accessories: [],
  attachments: [],
  detail: '',
};

const messages = (override: Record<string, unknown>) => {
  const result = itemFormSchema.safeParse({ ...valid, ...override });
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

test('parseAliasLines: satu per baris, dirapikan, kosong dan kembar (ternormalisasi) dibuang', () => {
  expect(parseAliasLines(' ES24 \n\n  es24 \nAirFiber\nair-fiber')).toEqual([
    'ES24',
    'AirFiber',
    'air-fiber',
  ]);
  expect(parseAliasLines('')).toEqual([]);
});

test('input sah lolos', () => {
  expect(messages({})).toEqual([]);
});

test('merk dan BU wajib; tipe wajib dan dibatasi', () => {
  expect(messages({ brandId: '', businessUnitIds: [], model: '' })).toEqual([
    'Pilih merk',
    'Pilih minimal satu BU',
    'Wajib diisi',
  ]);
  expect(messages({ model: 'x'.repeat(101) })).toEqual(['Maksimal 100 karakter']);
});

test('nama lain: panjang, harus memuat huruf/angka, maksimal 10', () => {
  expect(messages({ aliasesText: 'x'.repeat(101) })).toEqual([
    'Maksimal 100 karakter per nama lain',
  ]);
  expect(messages({ aliasesText: '--' })).toEqual(['Nama lain harus memuat huruf atau angka']);
  const eleven = Array.from({ length: 11 }, (_, i) => `alias ${i}`).join('\n');
  expect(messages({ aliasesText: eleven })).toEqual(['Maksimal 10 nama lain']);
});

const mark = (patch: Record<string, unknown> = {}) => ({
  x: 100,
  y: 200,
  target: { kind: 'sticker', stickerId: 's1' },
  note: '',
  ...patch,
});
const photo = (patch: Record<string, unknown> = {}) => ({
  guideId: 'g1',
  caption: '',
  buId: null,
  marks: [mark()],
  ...patch,
});

test('instruksi stiker: foto dan penanda sah lolos; daftar kosong lolos', () => {
  expect(messages({ stickerPhotos: [] })).toEqual([]);
  expect(
    messages({
      stickerPhotos: [
        photo({ buId: 'bu-a', caption: 'Bagian belakang' }),
        photo({
          guideId: 'g2',
          marks: [mark({ target: { kind: 'type', typeId: 't1' }, note: 'Pojok kiri' })],
        }),
      ],
    }),
  ).toEqual([]);
});

test('instruksi stiker: maksimal 10 foto dan 30 penanda per foto', () => {
  const eleven = Array.from({ length: 11 }, (_, i) => photo({ guideId: `g${i}` }));
  expect(messages({ stickerPhotos: eleven })).toEqual(['Maksimal 10 foto instruksi']);
  const marks = Array.from({ length: 31 }, () => mark());
  expect(messages({ stickerPhotos: [photo({ marks })] })).toEqual(['Foto 1: maksimal 30 penanda']);
});

test('instruksi stiker: foto kembar dalam satu item ditolak', () => {
  expect(
    messages({ stickerPhotos: [photo(), photo({ guideId: 'g2' }), photo({ guideId: 'g1' })] }),
  ).toEqual(['Foto 3: gambar sudah dipakai di foto lain']);
});

test('instruksi stiker: gambar wajib dipilih', () => {
  expect(messages({ stickerPhotos: [photo({ guideId: '' })] })).toEqual(['Foto 1: pilih gambar']);
});

test('instruksi stiker: batas catatan foto 200 dan catatan penanda 120 karakter', () => {
  expect(messages({ stickerPhotos: [photo({ caption: 'x'.repeat(200) })] })).toEqual([]);
  expect(messages({ stickerPhotos: [photo({ caption: 'x'.repeat(201) })] })).toEqual([
    'Foto 1: catatan maksimal 200 karakter',
  ]);
  expect(
    messages({ stickerPhotos: [photo({ marks: [mark({ note: 'x'.repeat(120) })] })] }),
  ).toEqual([]);
  expect(
    messages({ stickerPhotos: [photo({ marks: [mark({ note: 'x'.repeat(121) })] })] }),
  ).toEqual(['Foto 1, penanda 1: catatan maksimal 120 karakter']);
});

test('instruksi stiker: sasaran penanda wajib terisi (stiker atau jenis)', () => {
  expect(
    messages({
      stickerPhotos: [
        photo({ marks: [mark(), mark({ target: { kind: 'sticker', stickerId: '' } })] }),
      ],
    }),
  ).toEqual(['Foto 1, penanda 2: pilih stiker atau jenis']);
  expect(
    messages({
      stickerPhotos: [photo({ marks: [mark({ target: { kind: 'type', typeId: '' } })] })],
    }),
  ).toEqual(['Foto 1, penanda 1: pilih stiker atau jenis']);
});

test('instruksi stiker: koordinat harus bilangan bulat 0-1000', () => {
  for (const patch of [{ x: -1 }, { x: 1001 }, { y: 0.5 }]) {
    expect(messages({ stickerPhotos: [photo({ marks: [mark(patch)] })] })).toEqual([
      'Foto 1, penanda 1: posisi harus bilangan bulat 0–1000',
    ]);
  }
  expect(messages({ stickerPhotos: [photo({ marks: [mark({ x: 0, y: 1000 })] })] })).toEqual([]);
});

test('instruksi stiker: label BU foto boleh memakai BU di luar BU item', () => {
  expect(messages({ stickerPhotos: [photo({ buId: 'bu-a' })] })).toEqual([]);
  expect(messages({ stickerPhotos: [photo({ buId: 'bu-x', buIds: ['bu-x', 'bu-a'] })] })).toEqual(
    [],
  );
});

test('kelengkapan: nama wajib, jumlah bilangan bulat 1–999', () => {
  expect(messages({ accessories: [{ name: '', qty: 1 }] })).toEqual([
    'Kelengkapan 1: nama wajib diisi',
  ]);
  for (const qty of [0, -1, 1000, 1.5]) {
    expect(messages({ accessories: [{ name: 'Kabel', qty }] })).toEqual([
      'Kelengkapan 1: jumlah harus bilangan bulat 1–999',
    ]);
  }
});

test('lampiran maksimal 10 dan detail maksimal 20000 karakter', () => {
  const eleven = Array.from({ length: 11 }, (_, i) => `f${i}`);
  expect(messages({ attachments: eleven })).toEqual(['Maksimal 10 gambar']);
  expect(messages({ detail: 'x'.repeat(20_001) })).toEqual(['Maksimal 20000 karakter']);
});

test('toSaveItemInput merapikan teks dan mengubah nama lain menjadi daftar; id hanya bila ada', () => {
  const input = toSaveItemInput(
    {
      ...valid,
      brandId: 'b1',
      businessUnitIds: ['bu-a'],
      model: ' ES 24 ',
      aliasesText: ' ES24 \n AirFiber ',
      stickerPhotos: [
        photo({
          caption: ' Bagian belakang ',
          buId: 'bu-a',
          marks: [
            mark({ note: ' Pojok ' }),
            mark({ x: 5, y: 6, target: { kind: 'type', typeId: 't9' } }),
          ],
        }),
      ],
      accessories: [{ name: ' Kabel ', qty: 2 }],
      attachments: ['a'],
      detail: 'isi',
    } as never,
    'i1',
  );
  expect(input).toEqual({
    id: 'i1',
    brandId: 'b1',
    businessUnitIds: ['bu-a'],
    model: 'ES 24',
    isCountryLock: false,
    firmware: '',
    parallelInject: false,
    proofRequired: false,
    proofMin: 1,
    serialCount: 1,
    boxSize: 0,
    aliases: ['ES24', 'AirFiber'],
    stickerPhotos: [
      {
        guideId: 'g1',
        caption: 'Bagian belakang',
        buId: 'bu-a',
        buIds: ['bu-a'],
        rotation: 0,
        marks: [
          { x: 100, y: 200, target: { kind: 'sticker', stickerId: 's1' }, note: 'Pojok' },
          { x: 5, y: 6, target: { kind: 'type', typeId: 't9' }, note: '' },
        ],
      },
    ],
    stickerNeeds: [],
    accessories: [{ name: 'Kabel', qty: 2 }],
    attachments: ['a'],
    detail: 'isi',
  });
  expect('id' in toSaveItemInput(valid)).toBe(false);
});

const baseItem = {
  id: 'i1',
  brandId: 'b1',
  brand: 'Ubiquiti',
  model: 'ES 24',
  isCountryLock: true,
  firmware: '',
  parallelInject: false,
  proofRequired: false,
  proofMin: 1,
  boxSize: 0,
  status: 'active',
  aliases: ['ES24', 'AirFiber'],
  imageCount: 1,
  hasInstructions: true,
  hasManualBook: false,
  hasPostel: false,
  manualBook: null,
  postel: null,
  businessUnits: [
    { id: 'bu-a', code: 'RTL', name: 'Retail' },
    { id: 'bu-b', code: 'WHL', name: 'Wholesale' },
  ],
  updatedAt: '',
  stickerPhotos: [
    {
      guideId: 'g1',
      guideName: 'Belakang',
      width: 800,
      height: 600,
      caption: 'Bagian belakang',
      buId: 'bu-a',
      rotation: 0,
      marks: [
        {
          x: 100,
          y: 200,
          target: { kind: 'sticker', stickerId: 's1' },
          note: 'Pojok',
          targetName: 'Stiker Postel',
          resolved: [],
          unresolved: false,
        },
      ],
    },
  ],
  accessories: [{ name: 'Kabel', qty: 1 }],
  attachments: ['a'],
  detail: '# isi',
  createdAt: '',
  updatedBy: '',
} satisfies ItemDto;

test('toItemFormDefaults: kosong tanpa item; dari item menggabungkan nama lain per baris', () => {
  expect(toItemFormDefaults()).toEqual({
    brandId: '',
    businessUnitIds: [],
    model: '',
    isCountryLock: false,
    firmware: '',
    qcFormId: '',
    parallelInject: false,
    proofRequired: false,
    proofMin: 1,
    boxSize: 0,
    serialCount: 1,
    aliasesText: '',
    stickerPhotos: [],
    stickerNeeds: [],
    accessories: [],
    attachments: [],
    detail: '',
  });
  expect(toItemFormDefaults(baseItem)).toMatchObject({
    brandId: 'b1',
    isCountryLock: true,
    firmware: '',
    parallelInject: false,
    aliasesText: 'ES24\nAirFiber',
    stickerPhotos: [
      {
        guideId: 'g1',
        caption: 'Bagian belakang',
        buId: 'bu-a',
        buIds: ['bu-a'],
        rotation: 0,
        marks: [{ x: 100, y: 200, target: { kind: 'sticker', stickerId: 's1' }, note: 'Pojok' }],
      },
    ],
    attachments: ['a'],
    detail: '# isi',
  });
});

test('toItemFormDefaults: hanya field form (tanpa nama gambar, dimensi, atau hasil penerjemahan)', () => {
  const photoDefaults = toItemFormDefaults(baseItem).stickerPhotos[0];
  expect(Object.keys(photoDefaults ?? {}).sort()).toEqual([
    'buId',
    'buIds',
    'caption',
    'guideId',
    'marks',
    'rotation',
  ]);
  expect(Object.keys(photoDefaults?.marks[0] ?? {}).sort()).toEqual(['note', 'target', 'x', 'y']);
});

test('toItemFormDefaults: salinan dalam, mengubah form tidak mengubah item', () => {
  const defaults = toItemFormDefaults(baseItem);
  const formMark = defaults.stickerPhotos[0]?.marks[0];
  const sourceMark = baseItem.stickerPhotos[0]?.marks[0];
  expect(formMark?.target).not.toBe(sourceMark?.target);
  if (formMark) formMark.x = 999;
  expect(sourceMark?.x).toBe(100);
});

test('tipe hanya tanda baca ditolak skema form', () => {
  const result = itemFormSchema.safeParse({
    ...toItemFormDefaults(),
    brandId: 'b1',
    businessUnitIds: ['bu-a'],
    model: '--',
  });
  expect(result.success).toBe(false);
});

test('toSaveItemInput menyertakan expectedUpdatedAt hanya untuk ubah', () => {
  const parsed = itemFormSchema.parse({
    brandId: 'b1',
    businessUnitIds: ['bu-a'],
    model: 'ES',
    isCountryLock: false,
    firmware: '',
    qcFormId: '',
    parallelInject: false,
    proofRequired: false,
    proofMin: 1,
    boxSize: 0,
    serialCount: 1,
    aliasesText: '',
    stickerPhotos: [],
    stickerNeeds: [],
    accessories: [],
    attachments: [],
    detail: '',
  });
  expect(toSaveItemInput(parsed, 'i1', '2026-10-15T00:00:00.000Z')).toMatchObject({
    id: 'i1',
    expectedUpdatedAt: '2026-10-15T00:00:00.000Z',
  });
  expect('expectedUpdatedAt' in toSaveItemInput(parsed)).toBe(false);
});

test('toItemFormDefaults memuat id merk dan id BU item', () => {
  const defaults = toItemFormDefaults({ ...baseItem, isCountryLock: false, stickerPhotos: [] });
  expect(defaults.brandId).toBe('b1');
  expect(defaults.businessUnitIds).toEqual(['bu-a', 'bu-b']);
});

test('wajib foto: toSaveItemInput mengirim proofMin 1 bila tidak wajib, dan nilai form bila wajib', () => {
  const off = itemFormSchema.parse({ ...valid, proofRequired: false, proofMin: 4 });
  expect(toSaveItemInput(off)).toMatchObject({ proofRequired: false, proofMin: 1 });
  const on = itemFormSchema.parse({ ...valid, proofRequired: true, proofMin: 4 });
  expect(toSaveItemInput(on)).toMatchObject({ proofRequired: true, proofMin: 4 });
});

test('wajib foto: proofMin di luar 1-5, pecahan, atau NaN ditolak hanya bila wajib', () => {
  for (const proofMin of [0, 6, 2.5, Number.NaN]) {
    expect(messages({ proofRequired: true, proofMin })).toContain('Minimum foto harus 1–5');
    expect(
      messages({ proofRequired: false, proofMin: Number.isNaN(proofMin) ? 1 : proofMin }),
    ).toEqual([]);
  }
  expect(messages({ proofRequired: true, proofMin: 5 })).toEqual([]);
});

test('toItemFormDefaults mengisi wajib foto dari ItemDto', () => {
  const defaults = toItemFormDefaults({ ...baseItem, proofRequired: true, proofMin: 3 });
  expect(defaults).toMatchObject({ proofRequired: true, proofMin: 3 });
});

test('pcs per kardus: 0 sampai 1000 bilangan bulat, dikirim apa adanya', () => {
  expect(messages({ boxSize: 12 })).toEqual([]);
  expect(toSaveItemInput(itemFormSchema.parse({ ...valid, boxSize: 12 }))).toMatchObject({
    boxSize: 12,
  });
  for (const boxSize of [-1, 1001, 1.5, Number.NaN]) {
    expect(messages({ boxSize }).length).toBeGreaterThan(0);
  }
  expect(toItemFormDefaults({ ...baseItem, boxSize: 24 })).toMatchObject({ boxSize: 24 });
});

test('serial per unit: 1 atau 2, dikirim apa adanya; default dari ItemDto (tak ada = 1)', () => {
  expect(messages({ serialCount: 2 })).toEqual([]);
  expect(toSaveItemInput(itemFormSchema.parse({ ...valid, serialCount: 2 }))).toMatchObject({
    serialCount: 2,
  });
  expect(messages({ serialCount: 3 }).length).toBeGreaterThan(0);
  expect(toItemFormDefaults({ ...baseItem, serialCount: 2 })).toMatchObject({ serialCount: 2 });
  expect(toItemFormDefaults(baseItem)).toMatchObject({ serialCount: 1 });
});

test('boleh inject paralel: dikirim hanya untuk item Country lock; default dari ItemDto', () => {
  const on = itemFormSchema.parse({ ...valid, isCountryLock: true, parallelInject: true });
  expect(toSaveItemInput(on)).toMatchObject({ isCountryLock: true, parallelInject: true });
  // Country lock dilepas: nilai terkirim mati walau form masih memegang true.
  const off = itemFormSchema.parse({ ...valid, isCountryLock: false, parallelInject: true });
  expect(toSaveItemInput(off)).toMatchObject({ isCountryLock: false, parallelInject: false });
  expect(toItemFormDefaults()).toMatchObject({ parallelInject: false });
  expect(toItemFormDefaults({ ...baseItem, parallelInject: true })).toMatchObject({
    parallelInject: true,
  });
  expect(messages({ parallelInject: 'ya' }).length).toBeGreaterThan(0);
});

test('Form QC: qcFormId hanya dikirim bila user boleh mengaturnya; kosong dikirim sebagai null (dilepas)', () => {
  const linked = itemFormSchema.parse({ ...valid, qcFormId: 'qf1' });
  expect(toSaveItemInput(linked, 'i1', undefined, { qcForm: true })).toMatchObject({
    qcFormId: 'qf1',
  });
  expect(toSaveItemInput(linked, 'i1', undefined, { qcForm: true })).toMatchObject({ id: 'i1' });
  // Tanpa izin: tidak dikirim sama sekali (tautan yang ada tak terlepas).
  expect('qcFormId' in toSaveItemInput(linked)).toBe(false);
  expect('qcFormId' in toSaveItemInput(linked, 'i1', undefined, { qcForm: false })).toBe(false);
  const empty = itemFormSchema.parse({ ...valid, qcFormId: '' });
  expect(toSaveItemInput(empty, 'i1', undefined, { qcForm: true }).qcFormId).toBeNull();
  expect(toItemFormDefaults()).toMatchObject({ qcFormId: '' });
  expect(toItemFormDefaults({ ...baseItem, qcFormId: 'qf1', qcFormName: 'F' })).toMatchObject({
    qcFormId: 'qf1',
  });
});

test('stiker tanpa foto: sasaran wajib dan tak boleh ganda; ikut defaults dan kiriman', () => {
  const need = { target: { kind: 'type' as const, typeId: 't1' }, note: ' bawah ' };
  expect(messages({ stickerNeeds: [need] })).toEqual([]);
  expect(messages({ stickerNeeds: [need, need] })).toEqual([
    'Stiker tanpa foto 2: sasaran sudah ada di daftar',
  ]);
  expect(
    messages({ stickerNeeds: [{ target: { kind: 'sticker', stickerId: '' }, note: '' }] }),
  ).toEqual(['Stiker tanpa foto 1: pilih stiker atau jenis']);
  const sent = toSaveItemInput(itemFormSchema.parse({ ...valid, stickerNeeds: [need] }));
  expect(sent.stickerNeeds).toEqual([{ ...need, note: 'bawah' }]);
});
