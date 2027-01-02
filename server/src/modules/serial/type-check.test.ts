// Pemeriksaan tipe untuk Impor Serial Number (spek 2027-01-01 §5).
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;

let env: TestEnv;
const call = async (types: string[], email: string = SERIAL_USERS.writer): Promise<Json> =>
  restCall(env, email, 'serials.typeCheck', { types });
const check = async (text: string): Promise<Json> => {
  const out = await call([text]);
  expect(out.error).toBeUndefined();
  return out.data.types[0];
};

beforeEach(async () => {
  env = await createTestEnv();
  await seedSerialWorld(env);
  await seedItem(env, {
    id: 'i-lite',
    brand: 'Merk',
    model: 'AC Lite',
    aliases: ['UAP-LITE'],
    businessUnitIds: ['bu-a'],
  });
});

describe('serials.typeCheck', () => {
  test('cocok, beda penulisan, lewat "Merk Tipe" atau nama lain, dan belum ada', async () => {
    const out = await call(['AC Lite', 'ac  lite', 'Merk AC Lite', 'uap-lite', 'AC Lit', '']);
    expect(out.data.types.map((t: Json) => [t.text, t.status])).toEqual([
      ['AC Lite', 'match'],
      ['ac  lite', 'warn'],
      ['Merk AC Lite', 'match'],
      ['uap-lite', 'match'],
      ['AC Lit', 'missing'],
      ['', 'missing'],
    ]);
    expect(out.data.types[0].items).toEqual([
      {
        itemId: 'i-lite',
        label: 'Merk AC Lite',
        model: 'AC Lite',
        serialCount: 1,
        canRename: false,
      },
    ]);
    expect(out.data.types[4].items.map((i: Json) => i.itemId)).toEqual(['i-lite']);
    expect(out.data.types[5].items).toEqual([]);
  });

  test('dua merk bertipe sama = multi', async () => {
    await seedBrand(env, 'Lain');
    await seedItem(env, { id: 'i-2', brand: 'Lain', model: 'AC Lite', businessUnitIds: ['bu-a'] });
    const row = await check('AC Lite');
    expect(row.status).toBe('multi');
    expect(row.items.map((i: Json) => i.itemId).sort()).toEqual(['i-2', 'i-lite']);
  });

  test('Item BU lain atau nonaktif tidak muncul, juga sebagai saran', async () => {
    expect(await check('Gamma')).toMatchObject({ status: 'missing', items: [] });
    // Delta nonaktif; "Beta" yang mirip boleh disarankan.
    expect((await check('Delta')).items.map((i: Json) => i.itemId)).not.toContain('i-off');
  });

  test('canRename hanya bila item: edit pada semua BU Item', async () => {
    const email = 'ubah-item@gmail.com';
    await seedRole(env, {
      id: 'r-item',
      name: 'Serial dan item',
      permissions: { serial: 'edit', item: 'edit' },
    });
    await seedUser(env, {
      id: 'u-item',
      email,
      buAssignments: [{ buId: 'bu-a', roleIds: ['r-item'] }],
    });
    const out = await call(['AC Lite', 'Beta'], email);
    // "Beta" (i-a2) juga milik BU B yang di luar hak pengguna.
    expect(out.data.types.map((t: Json) => t.items[0].canRename)).toEqual([true, false]);
  });

  test('tanpa serial: edit ditolak; lebih dari 200 teks ditolak', async () => {
    expect((await call(['x'], SERIAL_USERS.viewer)).error.code).toBe('FORBIDDEN');
    expect((await call(Array.from({ length: 201 }, () => 'x'))).error.code).toBe('VALIDATION');
  });
});
