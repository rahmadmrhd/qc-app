import { beforeEach, describe, expect, test } from 'bun:test';
import { seedBusinessUnit } from '@server-test/access-fixtures';
import { brandIdOf, DEFAULT_TEST_BU_ID, seedBrand } from '@server-test/item-fixtures';
import { jsonOf, restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

// Penautan Form QC dari sisi Tipe (`items.qc_form_id`): id harus form hidup dan aktif; tidak dikirim = tak diubah;
// null/'' = dilepas; form yang kemudian terhapus tetap tampil namanya + `qcFormDeleted`.

let env: TestEnv;
let rest: ReturnType<typeof restClient>;

const base = {
  brandId: brandIdOf('Ubiquiti'),
  businessUnitIds: [DEFAULT_TEST_BU_ID],
  model: 'AF-5XHD',
  isCountryLock: false,
  aliases: [] as string[],
  stickerPhotos: [],
  accessories: [],
  attachments: [],
  detail: '',
};

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-18T00:00:00.000Z'));
  rest = restClient(env);
  await seedBusinessUnit(env, { id: DEFAULT_TEST_BU_ID, code: 'DEF', name: 'BU Bawaan Tes' });
  await seedBrand(env, 'Ubiquiti');
});

async function seedForm(
  id: string,
  name: string,
  extra: { status?: 'active' | 'inactive'; deletedAt?: string } = {},
): Promise<void> {
  await env.DB.prepare('INSERT INTO qc_forms (id, name, status, deleted_at) VALUES (?, ?, ?, ?)')
    .bind(id, name, extra.status ?? 'active', extra.deletedAt ?? '')
    .run();
}

async function create(body: Record<string, unknown>) {
  const response = await rest.post('/items', { body: { ...base, ...body } });
  return { response, json: await jsonOf(response) };
}

async function update(created: Record<string, unknown>, body: Record<string, unknown>) {
  env.clock.advance(1000);
  const response = await rest.put(`/items/${created.id as string}`, {
    headers: { 'if-match': `"${created.updatedAt as string}"` },
    body: { ...base, ...body },
  });
  return { response, json: await jsonOf(response) };
}

async function get(id: string) {
  return await jsonOf(await rest.get(`/items/${id}`));
}

describe('Form QC pada Tipe', () => {
  test('qcFormId valid tersimpan dan items.get mengembalikan id + nama; tanpa form = tanpa bidang', async () => {
    await seedForm('f1', 'Form Router');
    const made = await create({ qcFormId: 'f1' });
    expect(made.response.status).toBe(201);
    expect(made.json).toMatchObject({ qcFormId: 'f1', qcFormName: 'Form Router' });
    expect(made.json.qcFormDeleted).toBeUndefined();
    const got = await get(made.json.id as string);
    expect(got).toMatchObject({ qcFormId: 'f1', qcFormName: 'Form Router' });

    const plain = await create({ model: 'Lain' });
    expect(plain.response.status).toBe(201);
    expect(plain.json.qcFormId).toBeUndefined();
    expect(plain.json.qcFormName).toBeUndefined();
  });

  test('form terhapus, nonaktif, atau tak dikenal ditolak 422 pada field qcFormId', async () => {
    await seedForm('fd', 'Terhapus', { deletedAt: '2026-12-17T00:00:00.000Z' });
    await seedForm('fi', 'Nonaktif', { status: 'inactive' });
    for (const id of ['fd', 'fi', 'tidak-ada']) {
      const result = await create({ qcFormId: id });
      expect(result.response.status).toBe(422);
      expect(result.json).toMatchObject({
        code: 'VALIDATION',
        fields: { qcFormId: 'Form QC tidak ditemukan' },
      });
    }
  });

  test('tidak dikirim = tak diubah; null melepas; string kosong melepas', async () => {
    await seedForm('f1', 'Form Router');
    const made = await create({ qcFormId: 'f1' });
    const kept = await update(made.json, { detail: 'ubah' });
    expect(kept.response.status).toBe(200);
    expect(kept.json).toMatchObject({ qcFormId: 'f1', qcFormName: 'Form Router' });

    const released = await update(kept.json, { qcFormId: null });
    expect(released.response.status).toBe(200);
    expect(released.json.qcFormId).toBeUndefined();
    expect((await get(made.json.id as string)).qcFormId).toBeUndefined();

    const relinked = await update(released.json, { qcFormId: 'f1' });
    expect(relinked.json.qcFormId).toBe('f1');
    const cleared = await update(relinked.json, { qcFormId: '' });
    expect(cleared.json.qcFormId).toBeUndefined();
  });

  test('form kemudian dihapus: item lama tetap menampilkan nama + qcFormDeleted dan masih dapat disimpan', async () => {
    await seedForm('f1', 'Form Router');
    const made = await create({ qcFormId: 'f1' });
    await env.DB.prepare("UPDATE qc_forms SET deleted_at = '2026-12-18T00:00:00.000Z' WHERE id = ?")
      .bind('f1')
      .run();
    const got = await get(made.json.id as string);
    expect(got).toMatchObject({ qcFormId: 'f1', qcFormName: 'Form Router', qcFormDeleted: true });

    // Id yang sama dengan yang tersimpan diterima (simpan biasa tidak terblokir); mengganti ke form mati ditolak.
    const saved = await update(got, { qcFormId: 'f1', detail: 'tetap bisa' });
    expect(saved.response.status).toBe(200);
    expect(saved.json).toMatchObject({ qcFormId: 'f1', qcFormDeleted: true });
  });

  test('qcFormId masuk changedFields audit saat diganti', async () => {
    await seedForm('f1', 'Form Router');
    const made = await create({});
    await update(made.json, { qcFormId: 'f1' });
    const row = await env.DB.prepare(
      "SELECT `before` AS before_json, `after` AS after_json FROM audit_log WHERE target_id = ? AND action = 'item.update'",
    )
      .bind(made.json.id as string)
      .first<{ before_json: string; after_json: string }>();
    expect(row).not.toBeNull();
    expect(JSON.parse(row?.before_json ?? '{}').qcFormId).toBe('');
    expect(JSON.parse(row?.after_json ?? '{}').qcFormId).toBe('f1');
  });

  test('bentuk salah (bukan teks) = 422', async () => {
    const result = await create({ qcFormId: 5 });
    expect(result.response.status).toBe(422);
    expect(result.json).toMatchObject({ fields: { qcFormId: expect.any(String) } });
  });
});
