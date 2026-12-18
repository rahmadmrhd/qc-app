import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { isAppError } from '@server/core/errors';
import { loadUserContext } from '@server/modules/access/context';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { mapSku, unmapSku } from './map';
import { resolveSkus } from './resolve';

setDefaultTimeout(60_000);

let env: TestEnv;
let ubntBrandId: string;
let mtBrandId: string;

beforeEach(async () => {
  env = await createTestEnv();
  await seedBusinessUnit(env, { id: 'bu-unf', code: 'UNF', name: 'UniFi' });
  await seedBusinessUnit(env, { id: 'bu-b', code: 'B', name: 'BU B' });
  ubntBrandId = await seedBrand(env, 'Ubiquiti');
  mtBrandId = await seedBrand(env, 'MikroTik');

  await seedItem(env, {
    id: 'i-poe',
    brand: 'Ubiquiti',
    model: 'U-PoE',
    businessUnitIds: ['bu-unf'],
  });
  await seedItem(env, {
    id: 'i-del',
    brand: 'Ubiquiti',
    model: 'OLD-1',
    businessUnitIds: ['bu-unf'],
  });
  await env.DB.prepare(
    "UPDATE items SET deleted_at = '2026-01-10T00:00:00.000Z', deleted_by = 'admin@gmail.com' WHERE id = 'i-del'",
  ).run();
  await seedItem(env, {
    id: 'i-mt',
    brand: 'MikroTik',
    model: 'RB750',
    businessUnitIds: ['bu-unf'],
  });
  await seedItem(env, {
    id: 'i-bu-b',
    brand: 'Ubiquiti',
    model: 'U7-B',
    businessUnitIds: ['bu-b'],
  });

  await seedRole(env, { id: 'r-edit', name: 'Arrival edit', permissions: { arrival: 'edit' } });
  await seedRole(env, { id: 'r-view', name: 'Arrival view', permissions: { arrival: 'view' } });
  await seedUser(env, {
    id: 'u-edit',
    email: 'edit@gmail.com',
    buAssignments: [{ buId: 'bu-unf', roleIds: ['r-edit'] }],
  });
  await seedUser(env, {
    id: 'u-view',
    email: 'view@gmail.com',
    buAssignments: [{ buId: 'bu-unf', roleIds: ['r-view'] }],
  });
});

async function expectErrorCode(promise: Promise<unknown>, code: string | readonly string[]) {
  try {
    await promise;
    throw new Error(`Diharapkan gagal (${String(code)}), tetapi berhasil`);
  } catch (error) {
    expect(isAppError(error)).toBe(true);
    if (isAppError(error)) {
      const allowed = Array.isArray(code) ? code : [code];
      expect(allowed).toContain(error.code);
    }
  }
}

describe('mapSku & unmapSku', () => {
  test('mapSku menyimpan pemetaan per Brand, upsert menimpa, dan unmapSku dua kali idempoten', async () => {
    const user = await loadUserContext(env, 'edit@gmail.com');
    if (!user) throw new Error('user tidak ada');

    const mapped = await mapSku(env, user, {
      brandId: ubntBrandId,
      sku: 'U-PoE+-EU',
      itemId: 'i-poe',
    });
    expect(mapped).toEqual({
      sku: 'U-PoE+',
      key: 'u poe+',
      status: 'mapped',
      itemId: 'i-poe',
      itemName: 'U-PoE',
      suggestions: [],
    });

    await unmapSku(env, user, { brandId: ubntBrandId, sku: 'U-PoE+-US' });
    await unmapSku(env, user, { brandId: ubntBrandId, sku: 'U-PoE+' });

    const after = await resolveSkus(env, {
      brandId: ubntBrandId,
      buId: 'bu-unf',
      skus: ['U-PoE+'],
    });
    expect(after[0]?.status).toBe('missing');
  });

  test('mapSku ke Item brand lain atau Item terhapus -> VALIDATION', async () => {
    const user = await loadUserContext(env, 'edit@gmail.com');
    if (!user) throw new Error('user tidak ada');

    await expectErrorCode(
      mapSku(env, user, { brandId: ubntBrandId, sku: 'X-1', itemId: 'i-mt' }),
      'VALIDATION',
    );
    await expectErrorCode(
      mapSku(env, user, { brandId: ubntBrandId, sku: 'X-2', itemId: 'i-del' }),
      'VALIDATION',
    );
    expect(mtBrandId).toBeTruthy();
  });

  test('pengguna tanpa arrival: edit pada BU Item ditolak FORBIDDEN/NOT_FOUND', async () => {
    const viewer = await loadUserContext(env, 'view@gmail.com');
    const editorUnf = await loadUserContext(env, 'edit@gmail.com');
    if (!viewer || !editorUnf) throw new Error('user tidak ada');

    await expectErrorCode(
      mapSku(env, viewer, { brandId: ubntBrandId, sku: 'U-PoE+', itemId: 'i-poe' }),
      ['FORBIDDEN', 'NOT_FOUND'],
    );
    await expectErrorCode(
      mapSku(env, editorUnf, { brandId: ubntBrandId, sku: 'U-PoE+', itemId: 'i-bu-b' }),
      ['FORBIDDEN', 'NOT_FOUND'],
    );
    await expectErrorCode(unmapSku(env, viewer, { brandId: ubntBrandId, sku: 'U-PoE+' }), [
      'FORBIDDEN',
      'NOT_FOUND',
    ]);
  });
});
