import { beforeEach, describe, expect, test } from 'bun:test';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { ListClBrandOptionsOutput } from '@shared/contract';

let env: TestEnv;

const call = async (email: string, input: unknown) =>
  (await restCall(env, email, 'clBrands.options', input)) as {
    ok: boolean;
    data?: ListClBrandOptionsOutput;
    error?: { code: string };
  };

beforeEach(async () => {
  env = await createTestEnv();
  await seedRole(env, { id: 'r-v', name: 'CL view', permissions: { countrylock: 'view' } });
  await seedRole(env, { id: 'r-e', name: 'CL edit', permissions: { countrylock: 'edit' } });
  await seedUser(env, { id: 'u-v', email: 'cl-view@gmail.com', roleIds: ['r-v'] });
  await seedUser(env, { id: 'u-e', email: 'cl-edit@gmail.com', roleIds: ['r-e'] });
  await seedBrand(env, 'Mikrotik');
  await seedBrand(env, 'Ubiquiti', { status: 'inactive' });
  await seedBrand(env, 'Cambium');
  await seedBrand(env, 'Terhapus');
  await env.DB.prepare("UPDATE brands SET deleted_at = '2026-11-28T00:00:00.000Z' WHERE id = ?")
    .bind(brandIdOf('Terhapus'))
    .run();
});

describe('clBrands.options', () => {
  test('butuh countrylock: edit', async () => {
    expect((await call('cl-view@gmail.com', {})).error?.code).toBe('FORBIDDEN');
    expect((await call('cl-edit@gmail.com', {})).ok).toBe(true);
  });

  test('hanya Merk hidup, urut nama, dengan status', async () => {
    const result = await call('cl-edit@gmail.com', {});
    expect(result.data).toEqual({
      items: [
        { id: brandIdOf('Cambium'), name: 'Cambium', status: 'active' },
        { id: brandIdOf('Mikrotik'), name: 'Mikrotik', status: 'active' },
        { id: brandIdOf('Ubiquiti'), name: 'Ubiquiti', status: 'inactive' },
      ],
      next: null,
    });
  });

  test('pencarian tak peka huruf besar/kecil', async () => {
    const result = await call('cl-edit@gmail.com', { query: 'MIKRO' });
    expect(result.data?.items.map((item) => item.name)).toEqual(['Mikrotik']);
    expect((await call('cl-edit@gmail.com', { query: 'zzz' })).data?.items).toEqual([]);
  });

  test('ids meresolusi nama nilai terpilih (Merk terhapus tak muncul)', async () => {
    const result = await call('cl-edit@gmail.com', {
      ids: [brandIdOf('Ubiquiti'), brandIdOf('Terhapus'), 'tidak-ada'],
    });
    expect(result.data?.items.map((item) => item.id)).toEqual([brandIdOf('Ubiquiti')]);
    expect(result.data?.next).toBeNull();
  });

  test('paginasi berkursor', async () => {
    const first = await call('cl-edit@gmail.com', { limit: 2 });
    expect(first.data?.items.map((item) => item.name)).toEqual(['Cambium', 'Mikrotik']);
    expect(first.data?.next).not.toBeNull();
    const second = await call('cl-edit@gmail.com', {
      limit: 2,
      cursor: first.data?.next ?? '',
    });
    expect(second.data?.items.map((item) => item.name)).toEqual(['Ubiquiti']);
    expect(second.data?.next).toBeNull();
  });

  test('masukan tak sah ditolak', async () => {
    for (const bad of [{ limit: 0 }, { limit: 101 }, { ids: [] }, { query: 'x'.repeat(101) }]) {
      expect((await call('cl-edit@gmail.com', bad)).error?.code, JSON.stringify(bad)).toBe(
        'VALIDATION',
      );
    }
  });
});
