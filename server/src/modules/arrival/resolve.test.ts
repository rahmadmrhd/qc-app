import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { loadUserContext } from '@server/modules/access/context';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { mapSku } from './map';
import { resolveSkus } from './resolve';

setDefaultTimeout(60_000);

let env: TestEnv;
let ubntBrandId: string;
let otherBrandId: string;

beforeEach(async () => {
  env = await createTestEnv();
  await seedBusinessUnit(env, { id: 'bu-unf', code: 'UNF', name: 'UniFi' });
  await seedBusinessUnit(env, { id: 'bu-other', code: 'OTH', name: 'Lain' });
  ubntBrandId = await seedBrand(env, 'Ubiquiti');
  otherBrandId = await seedBrand(env, 'MikroTik');

  await seedItem(env, {
    id: 'i-usw',
    brand: 'Ubiquiti',
    model: 'USW PRO MAX 16',
    businessUnitIds: ['bu-unf'],
  });
  await seedItem(env, {
    id: 'i-lbe',
    brand: 'Ubiquiti',
    model: 'LBE-5AC-Gen2',
    aliases: ['LiteBeam 5AC Gen2'],
    businessUnitIds: ['bu-unf'],
  });
  await seedItem(env, {
    id: 'i-poe',
    brand: 'Ubiquiti',
    model: 'U-PoE',
    businessUnitIds: ['bu-unf'],
  });
  await seedItem(env, {
    id: 'i-inactive',
    brand: 'Ubiquiti',
    model: 'NS-5ACL',
    status: 'inactive',
    businessUnitIds: ['bu-unf'],
  });
  await seedItem(env, {
    id: 'i-old',
    brand: 'Ubiquiti',
    model: 'OLD-1',
    businessUnitIds: ['bu-unf'],
  });
  await env.DB.prepare(
    "UPDATE items SET deleted_at = '2026-01-10T00:00:00.000Z', deleted_by = 'admin@gmail.com' WHERE id = 'i-old'",
  ).run();

  await seedItem(env, {
    id: 'i-other-brand',
    brand: 'MikroTik',
    model: 'RB750Gr3',
    businessUnitIds: ['bu-unf'],
  });
  await seedItem(env, {
    id: 'i-other-bu',
    brand: 'Ubiquiti',
    model: 'U7-Pro',
    businessUnitIds: ['bu-other'],
  });

  await seedRole(env, { id: 'r-arr-edit', name: 'Arrival edit', permissions: { arrival: 'edit' } });
  await seedUser(env, {
    id: 'u-edit',
    email: 'impor@gmail.com',
    buAssignments: [{ buId: 'bu-unf', roleIds: ['r-arr-edit'] }],
  });
});

describe('resolveSkus', () => {
  test('cocok persis setelah buang kode negara -> match', async () => {
    const res = await resolveSkus(env, {
      brandId: ubntBrandId,
      buId: 'bu-unf',
      skus: ['LBE-5AC-Gen2-EU'],
    });
    expect(res).toEqual([
      {
        sku: 'LBE-5AC-Gen2',
        key: 'lbe 5ac gen2',
        status: 'match',
        itemId: 'i-lbe',
        itemName: 'LBE-5AC-Gen2',
        suggestions: [],
      },
    ]);
  });

  test('cocok kunci tetapi beda penulisan -> warn', async () => {
    const res = await resolveSkus(env, {
      brandId: ubntBrandId,
      buId: 'bu-unf',
      skus: ['USW-Pro-Max-16-EU'],
    });
    expect(res).toEqual([
      {
        sku: 'USW-Pro-Max-16',
        key: 'usw pro max 16',
        status: 'warn',
        itemId: 'i-usw',
        itemName: 'USW PRO MAX 16',
        suggestions: [],
      },
    ]);
  });

  test('cocok lewat alias -> match tanpa peringatan', async () => {
    const res = await resolveSkus(env, {
      brandId: ubntBrandId,
      buId: 'bu-unf',
      skus: ['LiteBeam-5AC-Gen2-US'],
    });
    expect(res[0]).toMatchObject({
      sku: 'LiteBeam-5AC-Gen2',
      status: 'match',
      itemId: 'i-lbe',
      itemName: 'LBE-5AC-Gen2',
      suggestions: [],
    });
  });

  test('item nonaktif tetap dicocokkan; item terhapus dan milik Brand/BU lain tidak', async () => {
    const res = await resolveSkus(env, {
      brandId: ubntBrandId,
      buId: 'bu-unf',
      skus: ['NS-5ACL-EU', 'OLD-1', 'RB750Gr3', 'U7-Pro'],
    });
    expect(res.map((r) => [r.sku, r.status, r.itemId])).toEqual([
      ['NS-5ACL', 'match', 'i-inactive'],
      ['OLD-1', 'missing', null],
      ['RB750Gr3', 'missing', null],
      ['U7-Pro', 'missing', null],
    ]);
    expect(otherBrandId).toBeTruthy();
  });

  test('tipe mirip (+ dibedakan) -> missing dengan saran memuat tipe dekat; setelah mapSku -> mapped', async () => {
    const before = await resolveSkus(env, {
      brandId: ubntBrandId,
      buId: 'bu-unf',
      skus: ['U-PoE+-EU'],
    });
    expect(before[0]?.status).toBe('missing');
    expect(before[0]?.sku).toBe('U-PoE+');
    expect(before[0]?.suggestions.map((s) => s.name)).toContain('U-PoE');

    const user = await loadUserContext(env, 'impor@gmail.com');
    if (!user) throw new Error('user tidak ada');
    await mapSku(env, user, { brandId: ubntBrandId, sku: 'U-PoE+', itemId: 'i-poe' });

    const after = await resolveSkus(env, {
      brandId: ubntBrandId,
      buId: 'bu-unf',
      skus: ['U-PoE+-EU'],
    });
    expect(after).toEqual([
      {
        sku: 'U-PoE+',
        key: 'u poe+',
        status: 'mapped',
        itemId: 'i-poe',
        itemName: 'U-PoE',
        suggestions: [],
      },
    ]);
  });

  test('SKU duplikat setelah dibersihkan digabung dan urutan kemunculan pertama dijaga', async () => {
    const res = await resolveSkus(env, {
      brandId: ubntBrandId,
      buId: 'bu-unf',
      skus: ['U-PoE-EU', 'LBE-5AC-Gen2(US)', 'u-poe US', 'LBE-5AC-Gen2 EU'],
    });
    expect(res.map((r) => [r.sku, r.key, r.status])).toEqual([
      ['U-PoE', 'u poe', 'match'],
      ['LBE-5AC-Gen2', 'lbe 5ac gen2', 'match'],
    ]);
  });
});
