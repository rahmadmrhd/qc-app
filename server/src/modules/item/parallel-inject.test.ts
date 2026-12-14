import { beforeEach, describe, expect, test } from 'bun:test';
import { seedBusinessUnit } from '@server-test/access-fixtures';
import { brandIdOf, DEFAULT_TEST_BU_ID, seedBrand } from '@server-test/item-fixtures';
import { jsonOf, restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { itemContentEquals } from './service';

// Boleh inject paralel (Country Lock Fase 1b): melekat pada Tipe, hanya bermakna untuk item Country lock;
// tidak dikirim = tak diubah; selalu mati bila bukan item Country lock.

let env: TestEnv;
let rest: ReturnType<typeof restClient>;

const base = {
  brandId: brandIdOf('Ubiquiti'),
  businessUnitIds: [DEFAULT_TEST_BU_ID],
  model: 'AF-5XHD',
  isCountryLock: true,
  aliases: [] as string[],
  stickerPhotos: [],
  accessories: [],
  attachments: [],
  detail: '',
};

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-28T00:00:00.000Z'));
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

describe('item boleh inject paralel', () => {
  test('item Country lock: disimpan true lalu terbaca lewat items.get; item baru tanpa field = false', async () => {
    const created = await create({ ...base, parallelInject: true });
    expect(created.response.status).toBe(201);
    expect(created.json.parallelInject).toBe(true);
    const got = await jsonOf(await rest.get(`/items/${created.json.id as string}`));
    expect(got.parallelInject).toBe(true);

    const without = await create({ ...base, model: 'Lain' });
    expect(without.response.status).toBe(201);
    expect(without.json.parallelInject).toBe(false);
  });

  test('item non-Country lock: selalu false walau dikirim true', async () => {
    const created = await create({ ...base, isCountryLock: false, parallelInject: true });
    expect(created.response.status).toBe(201);
    expect(created.json.parallelInject).toBe(false);
  });

  test('simpan ulang tanpa field mempertahankan nilai; dikirim eksplisit mengubahnya', async () => {
    const created = (await create({ ...base, parallelInject: true })).json;
    const kept = await update(created, { ...base, detail: 'ubah detail' });
    expect(kept.response.status).toBe(200);
    expect(kept.json.parallelInject).toBe(true);
    const off = await update(kept.json, { ...base, parallelInject: false });
    expect(off.json.parallelInject).toBe(false);
    const on = await update(off.json, { ...base, parallelInject: true });
    expect(on.json.parallelInject).toBe(true);
  });

  test('Country lock dilepas mengosongkan nilai (bukan galat), juga tanpa field', async () => {
    const created = (await create({ ...base, parallelInject: true })).json;
    const off = await update(created, { ...base, isCountryLock: false });
    expect(off.response.status).toBe(200);
    expect(off.json.parallelInject).toBe(false);
    // Dinyalakan lagi: tak otomatis kembali.
    const again = await update(off.json, { ...base, isCountryLock: true });
    expect(again.json.parallelInject).toBe(false);
  });

  test('bentuk salah (bukan boolean) = 422 pada field parallelInject', async () => {
    for (const parallelInject of ['true', 1, null]) {
      const result = await create({ ...base, parallelInject });
      expect(result.response.status).toBe(422);
      expect(result.json).toMatchObject({ fields: { parallelInject: expect.any(String) } });
    }
  });

  test('mengubah hanya parallelInject dihitung perubahan isi dan masuk audit item.update', async () => {
    const created = (await create({ ...base, parallelInject: false })).json;
    const changed = await update(created, { ...base, parallelInject: true });
    expect(changed.response.status).toBe(200);
    expect(changed.json.updatedAt).not.toBe(created.updatedAt);
    const audit = await env.DB.prepare(
      "SELECT `before`, `after` FROM audit_log WHERE action = 'item.update'",
    ).first<{ before: string; after: string }>();
    expect(JSON.parse(audit?.before ?? '{}')).toMatchObject({ parallelInject: false });
    expect(JSON.parse(audit?.after ?? '{}')).toMatchObject({ parallelInject: true });
  });

  test('itemContentEquals membedakan parallelInject', () => {
    const item = {
      brandId: 'b1',
      model: 'M',
      isCountryLock: true,
      firmware: '',
      parallelInject: false,
      proofRequired: false,
      proofMin: 1,
      boxSize: 0,
      serialCount: 1 as const,
      attachments: [] as string[],
      detail: '',
      accessories: [],
      status: 'active' as const,
    };
    expect(itemContentEquals(item, { ...item })).toBe(true);
    expect(itemContentEquals(item, { ...item, parallelInject: true })).toBe(false);
  });
});
