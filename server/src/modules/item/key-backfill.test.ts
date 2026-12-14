import { beforeEach, describe, expect, test } from 'bun:test';
import { brandIdOf, seedBrand, seedItem } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { backfillItemKeys } from './key-backfill';

let env: TestEnv;

async function keysOf(id: string) {
  const row = await env.DB.prepare('SELECT `key`, alias_keys, updated_at FROM items WHERE id = ?')
    .bind(id)
    .first<{ key: string; alias_keys: string; updated_at: string }>();
  const aliasRows = await env.DB.prepare(
    'SELECT `key` FROM item_alias_keys WHERE item_id = ? ORDER BY `key`',
  )
    .bind(id)
    .all<{ key: string }>();
  return { ...row, aliasTable: aliasRows.results.map((r) => r.key) };
}

beforeEach(async () => {
  env = await createTestEnv();
  await seedBrand(env, 'Ubiquiti');
});

describe('backfillItemKeys', () => {
  test('menghitung ulang kunci lama (tanpa plus) dan nama lain, idempoten, tanpa menaikkan updated_at', async () => {
    await seedItem(env, {
      id: 'i-plus',
      brand: 'Ubiquiti',
      model: 'U-POE+',
      aliases: ['U6+', 'Flex 2.5G'],
      key: 'ubiquiti u poe',
    });
    // Kondisi sebelum aturan baru: kunci nama lain dihitung dengan aturan lama.
    await env.DB.prepare(
      "UPDATE items SET alias_keys = '|u6|flex 2 5g|' WHERE id = 'i-plus'",
    ).run();
    await env.DB.prepare('DELETE FROM item_alias_keys WHERE item_id = ?').bind('i-plus').run();
    await env.DB.prepare('INSERT INTO item_alias_keys (`key`, item_id) VALUES (?, ?), (?, ?)')
      .bind('u6', 'i-plus', 'flex 2 5g', 'i-plus')
      .run();
    const before = await keysOf('i-plus');

    const first = await backfillItemKeys(env);
    expect(first).toEqual({ updated: 1, skipped: 0 });
    const after = await keysOf('i-plus');
    expect(after.key).toBe('ubiquiti u poe+');
    expect(after.alias_keys).toBe('|u6+|flex 2.5g|');
    expect(after.aliasTable).toEqual(['flex 2.5g', 'u6+']);
    expect(after.updated_at).toBe(before.updated_at);

    expect(await backfillItemKeys(env)).toEqual({ updated: 0, skipped: 0 });
  });

  test('item yang kuncinya sudah benar tidak ditulis; item terhapus ikut dihitung ulang tanpa menyentuh item_alias_keys', async () => {
    await seedItem(env, { id: 'i-ok', brand: 'Ubiquiti', model: 'U7-Pro' });
    await seedItem(env, {
      id: 'i-del',
      brand: 'Ubiquiti',
      model: 'U-POE++',
      aliases: ['Inj+'],
      status: 'inactive',
      key: 'ubiquiti u poe',
    });
    await env.DB.prepare(
      "UPDATE items SET deleted_at = '2026-12-01T00:00:00.000Z', alias_keys = '|inj|' WHERE id = 'i-del'",
    ).run();
    await env.DB.prepare('DELETE FROM item_alias_keys WHERE item_id = ?').bind('i-del').run();

    expect(await backfillItemKeys(env)).toEqual({ updated: 1, skipped: 0 });
    const del = await keysOf('i-del');
    expect(del.key).toBe('ubiquiti u poe++');
    expect(del.alias_keys).toBe('|inj+|');
    expect(del.aliasTable).toEqual([]);
    expect((await keysOf('i-ok')).key).toBe('ubiquiti u7 pro');
  });

  test('mengisi kolom rapat pencocok aturan stiker (model dan firmware) yang masih kosong, lalu idempoten', async () => {
    await seedItem(env, { id: 'c', brand: 'Ubiquiti', model: 'AF-5XHD' });
    await env.DB.prepare(
      "UPDATE items SET model_compact = '', firmware = 'V1.2', firmware_compact = '' WHERE id = 'c'",
    ).run();
    expect(await backfillItemKeys(env)).toEqual({ updated: 1, skipped: 0 });
    const row = await env.DB.prepare(
      'SELECT model_compact, firmware_compact FROM items WHERE id = ?',
    )
      .bind('c')
      .first<{ model_compact: string; firmware_compact: string }>();
    expect(row).toEqual({ model_compact: 'af5xhd', firmware_compact: 'v1.2' });
    expect(await backfillItemKeys(env)).toEqual({ updated: 0, skipped: 0 });
  });

  test('bentrokan tak terduga melewati item itu, sisanya tetap diproses', async () => {
    await seedItem(env, { id: 'a', brand: 'Ubiquiti', model: 'U6+', key: 'ubiquiti u6' });
    // Pemegang kunci tujuan item "a" yang tak semestinya ada (data rusak): memicu duplikat pada UPDATE.
    await env.DB.prepare(
      "INSERT INTO items (id, brand_id, model, `key`, is_country_lock, aliases, alias_keys, stickers, accessories, attachments, detail_md, status, created_at, updated_at, updated_by, model_compact) VALUES ('blok', ?, 'U6+', 'ubiquiti u6+', 'false', '[]', '', '[]', '[]', '[]', '', 'active', 't', 't', 's', 'u6+')",
    )
      .bind(brandIdOf('Ubiquiti'))
      .run();
    await seedItem(env, { id: 'b', brand: 'Ubiquiti', model: 'U7+', key: 'ubiquiti u7' });
    const result = await backfillItemKeys(env);
    expect(result).toEqual({ updated: 1, skipped: 1 });
    expect((await keysOf('a')).key).toBe('ubiquiti u6');
    expect((await keysOf('b')).key).toBe('ubiquiti u7+');
  });

  test('penjaga key gagal (item berubah saat dihitung): seluruh batch batal, item dilewati, item_alias_keys tak ditulis', async () => {
    await seedItem(env, {
      id: 'i-race',
      brand: 'Ubiquiti',
      model: 'U6+',
      aliases: ['Flex 2.5G'],
      key: 'ubiquiti u6',
    });
    await env.DB.prepare('DELETE FROM item_alias_keys WHERE item_id = ?').bind('i-race').run();
    await env.DB.prepare('INSERT INTO item_alias_keys (`key`, item_id) VALUES (?, ?)')
      .bind('alias-lama', 'i-race')
      .run();
    // Penulis lain mengubah kunci item SETELAH backfill membacanya dan SEBELUM batch-nya berjalan.
    const racing = {
      ...env,
      DB: new Proxy(env.DB, {
        get(target, prop) {
          if (prop === 'batch') {
            return async (stmts: Parameters<typeof target.batch>[0]) => {
              await target
                .prepare('UPDATE items SET `key` = ? WHERE id = ?')
                .bind('ubiquiti diubah orang lain', 'i-race')
                .run();
              return target.batch(stmts);
            };
          }
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }),
    } as unknown as typeof env;
    expect(await backfillItemKeys(racing)).toEqual({ updated: 0, skipped: 1 });
    const after = await keysOf('i-race');
    expect(after.key).toBe('ubiquiti diubah orang lain');
    expect(after.aliasTable).toEqual(['alias-lama']);
  });

  test('pengisi merk gagal: dicatat, backfill item tetap berjalan', async () => {
    await seedItem(env, {
      id: 'i-lanjut',
      brand: 'Ubiquiti',
      model: 'U-POE+',
      key: 'ubiquiti u poe',
    });
    const failing = {
      ...env,
      DB: new Proxy(env.DB, {
        get(target, prop) {
          if (prop === 'prepare') {
            return (sql: string) => {
              if (sql.startsWith('SELECT id, name, model_compact FROM brands')) {
                throw new Error('merk gagal dibaca');
              }
              return target.prepare(sql);
            };
          }
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }),
    } as unknown as typeof env;
    expect(await backfillItemKeys(failing)).toEqual({ updated: 1, skipped: 0 });
    expect((await keysOf('i-lanjut')).key).toBe('ubiquiti u poe+');
  });

  test('mengisi brands.model_compact (merk berplus mempertahankan plus) dan idempoten', async () => {
    await seedBrand(env, 'Net+');
    await env.DB.prepare("UPDATE brands SET model_compact = ''").run();
    await backfillItemKeys(env);
    const rows = await env.DB.prepare('SELECT name, model_compact FROM brands ORDER BY name').all<{
      name: string;
      model_compact: string;
    }>();
    expect(rows.results.map((row) => [row.name, row.model_compact])).toEqual([
      ['Net+', 'net+'],
      ['Ubiquiti', 'ubiquiti'],
    ]);
  });
});
