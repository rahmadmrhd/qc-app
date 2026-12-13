import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { jsonOf, restClient } from '@server-test/rest-client';
import { seedGuideImage, seedSticker, seedStickerType } from '@server-test/sticker-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type {
  ItemDto,
  ItemPageDto,
  StickerTypeAffectedDto,
  StickerTypeDto,
} from '@shared/contract';
import type { ItemFilter } from '@shared/item-match';
import { ensureSystemStickerTypes } from './system-types';

// Aturan stiker per tipe (keputusan pemilik 2026-12-13): `sticker_types.item_filter` membatasi jenis `bu`/`none` ke tipe
// tertentu. Tes ini menjaga KESEPAKATAN tiga jalur: JS (`items.get` memakai `stickersForType`), cermin SQL (filter
// `stickerId` pada daftar item), dan pratinjau `stickerTypes.affectedItems`.

setDefaultTimeout(90_000);

let env: TestEnv;
let rest: ReturnType<typeof restClient>;
const ids: Record<string, string> = {};
const idOf = (model: string): string => ids[model] ?? '';

async function createItem(brand: string, model: string, aliases: string[] = []): Promise<void> {
  const response = await rest.post('/items', {
    body: {
      brandId: brandIdOf(brand),
      businessUnitIds: ['bu-a'],
      model,
      isCountryLock: false,
      aliases,
      stickerPhotos: [
        {
          guideId: 'g1',
          caption: '',
          buId: null,
          marks: [
            { x: 10, y: 10, target: { kind: 'type', typeId: 't-f' }, note: '' },
            { x: 20, y: 20, target: { kind: 'type', typeId: 't-all' }, note: '' },
          ],
        },
      ],
      accessories: [],
      attachments: [],
      detail: '',
    },
  });
  expect([model, response.status]).toEqual([model, 201]);
  ids[model] = ((await response.json()) as ItemDto).id;
}

async function setFilter(typeId: string, filter: ItemFilter | null): Promise<void> {
  await env.DB.prepare('UPDATE sticker_types SET item_filter = ? WHERE id = ?')
    .bind(filter === null ? '' : JSON.stringify(filter), typeId)
    .run();
}

const resolvedOf = async (model: string): Promise<string[]> => {
  const item = (await (await rest.get(`/items/${idOf(model)}`)).json()) as ItemDto;
  return item.stickerPhotos.flatMap((photo) =>
    photo.marks.flatMap((mark) => mark.resolved.map((sticker) => sticker.id)),
  );
};

const listed = async (query: string): Promise<string[]> => {
  const page = (await (await rest.get(`/items?${query}&limit=50`)).json()) as ItemPageDto;
  return page.items.map((item) => item.id);
};

const MODELS = ['U-POE', 'U-POE+', 'AF-5XHD', 'Z-1'];

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-13T00:00:00.000Z'));
  rest = restClient(env);
  for (const key of Object.keys(ids)) delete ids[key];
  await seedBusinessUnit(env, { id: 'bu-a', code: 'A' });
  await seedBrand(env, 'Ubiquiti');
  await seedBrand(env, 'Sony');
  await seedGuideImage(env, { id: 'g1' });
  await seedStickerType(env, { id: 't-f', name: 'Berbatas', rule: 'bu' });
  await seedStickerType(env, { id: 't-all', name: 'Bebas', rule: 'none' });
  await seedSticker(env, { id: 's-f', typeId: 't-f', buIds: ['bu-a'] });
  await seedSticker(env, { id: 's-all', typeId: 't-all' });
  await createItem('Ubiquiti', 'U-POE');
  await createItem('Ubiquiti', 'U-POE+');
  await createItem('Ubiquiti', 'AF-5XHD', ['UBNT Dish']);
  await createItem('Sony', 'Z-1');
});

describe('aturan stiker per tipe: items.get dan filter daftar sepakat', () => {
  test('tanpa filter: semua tipe mendapat stiker jenis itu (perilaku lama tak berubah)', async () => {
    for (const model of MODELS) expect(await resolvedOf(model)).toEqual(['s-f', 's-all']);
    expect((await listed('stickerId=s-f')).length).toBe(4);
  });

  test('include model berpola: hanya tipe yang cocok; exclude menang; jenis lain tak terpengaruh', async () => {
    await setFilter('t-f', {
      include: [{ field: 'model', pattern: 'U-POE*' }],
      exclude: [{ field: 'model', pattern: 'U-POE+' }],
    });
    expect(await resolvedOf('U-POE')).toEqual(['s-f', 's-all']);
    expect(await resolvedOf('U-POE+')).toEqual(['s-all']);
    expect(await resolvedOf('AF-5XHD')).toEqual(['s-all']);
    expect(await resolvedOf('Z-1')).toEqual(['s-all']);
    expect(await listed('stickerId=s-f')).toEqual([idOf('U-POE')]);
    expect((await listed('stickerId=s-all')).length).toBe(4);
  });

  test('medan merk, merk+tipe, dan nama lain; jenis aturan none juga dibatasi', async () => {
    await setFilter('t-f', { include: [{ field: 'brand', pattern: 'ubiquiti' }], exclude: [] });
    await setFilter('t-all', { include: [{ field: 'alias', pattern: 'UBNT*' }], exclude: [] });
    expect((await listed('stickerId=s-f')).sort()).toEqual(
      [idOf('U-POE'), idOf('U-POE+'), idOf('AF-5XHD')].sort(),
    );
    expect(await listed('stickerId=s-all')).toEqual([idOf('AF-5XHD')]);
    await setFilter('t-f', {
      include: [{ field: 'brandModel', pattern: 'Sony Z-1' }],
      exclude: [],
    });
    expect(await listed('stickerId=s-f')).toEqual([idOf('Z-1')]);
    for (const model of MODELS) {
      const has = (await resolvedOf(model)).includes('s-f');
      expect([model, (await listed('stickerId=s-f')).includes(idOf(model))]).toEqual([model, has]);
    }
  });

  test('medan firmware (kolom rapat) dan mode missing', async () => {
    await env.DB.prepare(
      "UPDATE items SET firmware = 'v1.2', firmware_compact = 'v1.2' WHERE id = ?",
    )
      .bind(idOf('Z-1'))
      .run();
    await setFilter('t-f', { include: [{ field: 'firmware', pattern: 'V1.2' }], exclude: [] });
    expect(await listed('stickerId=s-f')).toEqual([idOf('Z-1')]);
    expect((await listed('stickerId=s-f&stickerMode=missing')).length).toBe(3);
  });
});

describe('stickerTypes.save dan affectedItems', () => {
  test('menyimpan filter: DTO memuat filter dan jumlah tipe terdampak; mencabut dengan filter kosong', async () => {
    const created = await rest.post('/sticker-types', {
      body: {
        name: 'Segel UBNT',
        rule: 'bu',
        itemFilter: { include: [{ field: 'brand', pattern: 'Ubiquiti' }], exclude: [] },
      },
    });
    expect(created.status).toBe(201);
    const dto = (await created.json()) as StickerTypeDto;
    expect(dto.itemFilter).toEqual({
      include: [{ field: 'brand', pattern: 'Ubiquiti' }],
      exclude: [],
    });
    expect(dto.restrictedItemCount).toBe(3);

    const cleared = await rest.put(`/sticker-types/${dto.id}`, {
      headers: { 'if-match': `"${dto.updatedAt}"` },
      body: { name: 'Segel UBNT', rule: 'bu', itemFilter: { include: [], exclude: [] } },
    });
    expect(cleared.status).toBe(200);
    const after = (await cleared.json()) as StickerTypeDto;
    expect(after.itemFilter).toBeUndefined();
    expect(after.restrictedItemCount).toBeUndefined();
  });

  test('menolak pola tanpa huruf/angka dan daftar terlalu panjang', async () => {
    const bad = await rest.post('/sticker-types', {
      body: {
        name: 'X',
        rule: 'bu',
        itemFilter: { include: [{ field: 'model', pattern: '***' }], exclude: [] },
      },
    });
    expect(bad.status).toBe(422);
    expect(await jsonOf(bad)).toMatchObject({ code: 'VALIDATION' });
    const tooMany = await rest.post('/sticker-types', {
      body: {
        name: 'Y',
        rule: 'bu',
        itemFilter: {
          include: Array.from({ length: 21 }, (_, n) => ({ field: 'model', pattern: `A${n}` })),
          exclude: [],
        },
      },
    });
    expect(tooMany.status).toBe(422);
  });

  test('pratinjau: jumlah memenuhi, dikecualikan, dan total; hanya item yang terbaca pemanggil', async () => {
    const response = await rest.post('/sticker-types/affected-items', {
      body: {
        filter: {
          include: [{ field: 'model', pattern: 'U-POE*' }],
          exclude: [{ field: 'model', pattern: 'U-POE+' }],
        },
      },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as StickerTypeAffectedDto;
    expect(body).toMatchObject({ total: 4, matched: 1, excluded: 1, truncated: false });
    expect(body.items.map((item) => item.model)).toEqual(['U-POE', 'U-POE+']);
    expect(body.items[1]?.excludedBy).toContain('U-POE+');

    await seedRole(env, { id: 'r-sticker', name: 'Stiker', permissions: { sticker: 'edit' } });
    await seedUser(env, {
      id: 'u-nobu',
      email: 'nobu@gmail.com',
      assignments: [{ locationId: null, roleIds: ['r-sticker'] }],
      buAssignments: [],
    });
    const hidden = await rest.post('/sticker-types/affected-items', {
      email: 'nobu@gmail.com',
      body: { filter: { include: [{ field: 'model', pattern: 'a*' }], exclude: [] } },
    });
    expect(hidden.status).toBe(200);
    expect(await hidden.json()).toMatchObject({ total: 0, matched: 0, excluded: 0, items: [] });
  });
});

describe('medan Merk + Tipe untuk merk berplus atau berdesimal (JS dan SQL sepakat)', () => {
  test('pola Merk + Tipe cocok untuk merk Net+ dan merk berangka berdesimal', async () => {
    await seedBrand(env, 'Net+');
    await seedBrand(env, 'Wi 2.4 Pro');
    await createItem('Net+', 'X1');
    await createItem('Wi 2.4 Pro', 'Z9');
    const check = async (pattern: string, expected: string[]) => {
      await setFilter('t-f', { include: [{ field: 'brandModel', pattern }], exclude: [] });
      expect([pattern, (await listed('stickerId=s-f')).sort()]).toEqual([
        pattern,
        expected.map(idOf).sort(),
      ]);
      for (const model of ['X1', 'Z9', 'Z-1']) {
        const has = (await resolvedOf(model)).includes('s-f');
        expect([pattern, model, has]).toEqual([pattern, model, expected.includes(model)]);
      }
    };
    await check('Net+ X1', ['X1']);
    await check('Net+ *', ['X1']);
    await check('Net X1', []);
    await check('Wi 2.4 Pro Z9', ['Z9']);
    await check('Wi 24 Pro Z9', []);
    await check('Sony Z-1', ['Z-1']);
  });
});

/** Menyisipkan `count` item merk Bulk bertipe `<awalan><n>` sekaligus (satu pernyataan, bukan per item). */
async function seedBulkItems(prefix: string, count: number, offset: number): Promise<void> {
  const brandId = brandIdOf('Bulk');
  await env.DB.prepare(
    `INSERT INTO items (id, brand_id, model, \`key\`, is_country_lock, aliases, alias_keys, stickers, accessories, attachments, detail_md, status, created_at, updated_at, updated_by, model_compact)
     SELECT CONCAT('bulk-', ?, seq), ?, CONCAT(?, seq), CONCAT('bulk ', LOWER(?), seq), 'false', '[]', '', '[]', '[]', '[]', '', 'active', 't', 't', 's', CONCAT(LOWER(?), seq)
     FROM seq_${offset + 1}_to_${offset + count}`,
  )
    .bind(prefix, brandId, prefix, prefix, prefix)
    .run();
  await env.DB.prepare(
    "INSERT INTO item_business_units (item_id, bu_id) SELECT id, 'bu-a' FROM items WHERE id LIKE CONCAT('bulk-', ?, '%')",
  )
    .bind(prefix)
    .run();
}

describe('pratinjau menyisihkan kuota untuk baris dikecualikan', () => {
  test('110 lolos dan 30 dikecualikan: daftar 80 lolos + 20 dikecualikan, jumlah tetap utuh', async () => {
    await seedBrand(env, 'Bulk');
    await seedBulkItems('M', 110, 0);
    await seedBulkItems('X', 30, 0);
    const response = await rest.post('/sticker-types/affected-items', {
      body: {
        filter: {
          include: [{ field: 'brand', pattern: 'Bulk' }],
          exclude: [{ field: 'model', pattern: 'X*' }],
        },
      },
    });
    const body = (await response.json()) as StickerTypeAffectedDto;
    expect(body).toMatchObject({ matched: 110, excluded: 30, truncated: true });
    expect(body.items).toHaveLength(100);
    expect(body.items.filter((item) => item.excludedBy !== undefined)).toHaveLength(20);
  });

  test('yang lolos sedikit: ruang sisa dipakai baris dikecualikan, tanpa terpotong', async () => {
    await seedBrand(env, 'Bulk');
    await seedBulkItems('X', 30, 0);
    const response = await rest.post('/sticker-types/affected-items', {
      body: {
        filter: {
          include: [{ field: 'model', pattern: 'X*' }],
          exclude: [{ field: 'model', pattern: 'X1*' }],
        },
      },
    });
    const body = (await response.json()) as StickerTypeAffectedDto;
    expect(body).toMatchObject({ matched: 19, excluded: 11, truncated: false });
    expect(body.items).toHaveLength(30);
  });
});

describe('jenis sistem tidak membawa batasan tipe', () => {
  test('jenis buatan pengguna yang diadopsi menjadi jenis sistem membuang item_filter; DTO tak mengirimnya', async () => {
    await seedStickerType(env, { id: 't-pl', name: 'Postel', rule: 'bu' });
    await setFilter('t-pl', { include: [{ field: 'brand', pattern: 'Ubiquiti' }], exclude: [] });
    await ensureSystemStickerTypes(env);
    const row = await env.DB.prepare(
      'SELECT item_filter, system_kind, rule FROM sticker_types WHERE id = ?',
    )
      .bind('t-pl')
      .first<{ item_filter: string; system_kind: string; rule: string }>();
    expect(row).toEqual({ item_filter: '', system_kind: 'postel', rule: 'group' });
  });

  test('sisa item_filter pada jenis sistem tak dikirim DTO dan tak dihitung', async () => {
    await ensureSystemStickerTypes(env);
    await env.DB.prepare(
      "UPDATE sticker_types SET item_filter = ? WHERE system_kind = 'manual_book'",
    )
      .bind(JSON.stringify({ include: [{ field: 'brand', pattern: 'Ubiquiti' }], exclude: [] }))
      .run();
    const types = (await (await rest.get('/sticker-types')).json()) as StickerTypeDto[];
    const system = types.find((type) => type.systemKind === 'manual_book');
    expect(system).toBeDefined();
    expect(system?.itemFilter).toBeUndefined();
    expect(system?.restrictedItemCount).toBeUndefined();
  });
});
