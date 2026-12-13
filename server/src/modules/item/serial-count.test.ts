import { beforeEach, describe, expect, test } from 'bun:test';
import { seedBusinessUnit } from '@server-test/access-fixtures';
import { brandIdOf, DEFAULT_TEST_BU_ID, seedBrand } from '@server-test/item-fixtures';
import { jsonOf, restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

// Serial per unit (serial pair): `serialCount` 1 atau 2; tidak dikirim = tak diubah; turun 2 -> 1 ditolak selama masih
// ada unit hidup bernomor dua.

let env: TestEnv;
let rest: ReturnType<typeof restClient>;

const base = {
  brandId: brandIdOf('Ubiquiti'),
  businessUnitIds: [DEFAULT_TEST_BU_ID],
  model: 'U-POE',
  isCountryLock: false,
  aliases: [] as string[],
  stickerPhotos: [],
  accessories: [],
  attachments: [],
  detail: '',
};

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-14T00:00:00.000Z'));
  rest = restClient(env);
  await seedBusinessUnit(env, { id: DEFAULT_TEST_BU_ID, code: 'DEF', name: 'BU Bawaan Tes' });
  await seedBrand(env, 'Ubiquiti');
});

async function create(body: Record<string, unknown>) {
  const response = await rest.post('/items', { body });
  return { response, json: await jsonOf(response) };
}

async function update(created: Record<string, unknown>, body: Record<string, unknown>) {
  env.clock.advance(1000);
  const response = await rest.put(`/items/${created.id as string}`, {
    headers: { 'if-match': `"${created.updatedAt as string}"` },
    body,
  });
  return { response, json: await jsonOf(response) };
}

describe('item serial per unit', () => {
  test('item baru tanpa field = 1; serialCount 2 tersimpan dan terbaca di items.get', async () => {
    const plain = await create(base);
    expect(plain.json.serialCount).toBe(1);
    const pair = await create({ ...base, model: 'U-POE+', serialCount: 2 });
    expect(pair.response.status).toBe(201);
    expect(pair.json.serialCount).toBe(2);
    const got = await jsonOf(await rest.get(`/items/${pair.json.id as string}`));
    expect(got.serialCount).toBe(2);
  });

  test.each([0, 3, 1.5, '2'])('serialCount %p ditolak VALIDATION', async (serialCount) => {
    const created = await create({ ...base, serialCount });
    expect(created.response.status).toBe(422);
    expect(created.json.code).toBe('VALIDATION');
  });

  test('simpan ulang tanpa serialCount tidak mengubah nilainya', async () => {
    const created = await create({ ...base, serialCount: 2 });
    const next = await update(created.json, { ...base, detail: 'ubah' });
    expect(next.response.status).toBe(200);
    expect(next.json.serialCount).toBe(2);
  });

  test('turun 2 -> 1 boleh bila tak ada unit bernomor dua', async () => {
    const created = await create({ ...base, serialCount: 2 });
    const next = await update(created.json, { ...base, serialCount: 1 });
    expect(next.response.status).toBe(200);
    expect(next.json.serialCount).toBe(1);
  });

  test('turun 2 -> 1 ditolak CONFLICT selama ada unit hidup bernomor dua; setelah unit dihapus boleh', async () => {
    const created = await create({ ...base, serialCount: 2 });
    const itemId = created.json.id as string;
    await env.DB.prepare(
      "INSERT INTO serials (id, client_id, bu_id, serial, item_id, created_at) VALUES ('u1', 'c-u1', ?, 'AAA', ?, '2026-12-14T00:00:00.000Z')",
    )
      .bind(DEFAULT_TEST_BU_ID, itemId)
      .run();
    await env.DB.prepare(
      "INSERT INTO serial_numbers (serial_id, slot, serial) VALUES ('u1', 1, 'AAA'), ('u1', 2, 'BBB')",
    ).run();
    const refused = await update(created.json, { ...base, serialCount: 1 });
    expect(refused.response.status).toBe(409);
    expect(refused.json.code).toBe('CONFLICT');
    const still = await jsonOf(await rest.get(`/items/${itemId}`));
    expect(still.serialCount).toBe(2);
    await env.DB.prepare(
      "UPDATE serials SET deleted_at = '2026-12-14T00:00:01.000Z' WHERE id = 'u1'",
    ).run();
    const ok = await update(still, { ...base, serialCount: 1 });
    expect(ok.response.status).toBe(200);
    expect(ok.json.serialCount).toBe(1);
  });
});
