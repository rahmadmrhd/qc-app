import { beforeEach, describe, expect, test } from 'bun:test';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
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

  test('izin qcform: edit wajib saat memasang, mengganti, atau melepas qcFormId; nilai tetap tidak butuh qcform: edit', async () => {
    await seedForm('f1', 'Form Satu');
    await seedForm('f2', 'Form Dua');
    await seedRole(env, {
      id: 'r-item-only',
      name: 'Item edit saja',
      permissions: { item: 'edit', qcform: 'view' },
    });
    await seedRole(env, {
      id: 'r-both',
      name: 'Item + Form edit',
      permissions: { item: 'edit', qcform: 'edit' },
    });
    await seedUser(env, {
      id: 'u-item-only',
      email: 'itemonly@gmail.com',
      assignments: [{ locationId: null, roleIds: ['r-item-only'] }],
      buAssignments: [{ buId: DEFAULT_TEST_BU_ID, roleIds: ['r-item-only'] }],
    });
    await seedUser(env, {
      id: 'u-both',
      email: 'itemform@gmail.com',
      assignments: [{ locationId: null, roleIds: ['r-both'] }],
      buAssignments: [{ buId: DEFAULT_TEST_BU_ID, roleIds: ['r-both'] }],
    });

    const postAs = async (email: string, body: Record<string, unknown>) => {
      const response = await rest.post('/items', { email, body: { ...base, ...body } });
      return { response, json: await jsonOf(response) };
    };
    const putAs = async (
      email: string,
      created: Record<string, unknown>,
      body: Record<string, unknown>,
    ) => {
      env.clock.advance(1000);
      const response = await rest.put(`/items/${created.id as string}`, {
        email,
        headers: { 'if-match': `"${created.updatedAt as string}"` },
        body: { ...base, ...body },
      });
      return { response, json: await jsonOf(response) };
    };

    // Tanpa qcform: edit: buat item tanpa qcFormId boleh, tetapi memasang qcFormId ditolak FORBIDDEN.
    const deniedCreate = await postAs('itemonly@gmail.com', { model: 'Deny-1', qcFormId: 'f1' });
    expect(deniedCreate.response.status).toBe(403);
    expect(deniedCreate.json).toMatchObject({ code: 'FORBIDDEN' });

    const plainCreated = await postAs('itemonly@gmail.com', { model: 'Plain-1', qcFormId: '' });
    expect(plainCreated.response.status).toBe(201);

    // Pemegang item: edit + qcform: edit dapat memasang form.
    const linked = await putAs('itemform@gmail.com', plainCreated.json, {
      model: 'Plain-1',
      qcFormId: 'f1',
    });
    expect(linked.response.status).toBe(200);
    expect(linked.json.qcFormId).toBe('f1');

    // Tanpa qcform: edit: menyimpan tanpa mengubah qcFormId (tak dikirim atau sama) TETAP diterima.
    const keepOmitted = await putAs('itemonly@gmail.com', linked.json, {
      model: 'Plain-1',
      detail: 'ubah detail',
    });
    expect(keepOmitted.response.status).toBe(200);
    expect(keepOmitted.json.qcFormId).toBe('f1');

    const keepSame = await putAs('itemonly@gmail.com', keepOmitted.json, {
      model: 'Plain-1',
      qcFormId: 'f1',
      detail: 'ubah lagi',
    });
    expect(keepSame.response.status).toBe(200);
    expect(keepSame.json.qcFormId).toBe('f1');

    // Tanpa qcform: edit: mengganti ke form lain atau melepas tautan ditolak FORBIDDEN.
    const deniedSwap = await putAs('itemonly@gmail.com', keepSame.json, {
      model: 'Plain-1',
      qcFormId: 'f2',
    });
    expect(deniedSwap.response.status).toBe(403);
    expect(deniedSwap.json).toMatchObject({ code: 'FORBIDDEN' });

    const deniedRelease = await putAs('itemonly@gmail.com', keepSame.json, {
      model: 'Plain-1',
      qcFormId: null,
    });
    expect(deniedRelease.response.status).toBe(403);
    expect(deniedRelease.json).toMatchObject({ code: 'FORBIDDEN' });

    // Pemegang qcform: edit boleh mengganti dan melepas.
    const swapped = await putAs('itemform@gmail.com', keepSame.json, {
      model: 'Plain-1',
      qcFormId: 'f2',
    });
    expect(swapped.response.status).toBe(200);
    expect(swapped.json.qcFormId).toBe('f2');

    const released = await putAs('itemform@gmail.com', swapped.json, {
      model: 'Plain-1',
      qcFormId: null,
    });
    expect(released.response.status).toBe(200);
    expect(released.json.qcFormId).toBeUndefined();
  });

  test('S6: items.save yang memasang/mengganti/melepas qcFormId memajukan updated_at form lama & baru sehingga qcForms.save usang ditolak 412', async () => {
    const field = {
      key: 'cek',
      type: 'text',
      label: 'Cek',
      help: '',
      required: false,
      unit: '',
      options: [],
    };
    const makeForm = async (name: string) => {
      const res = await rest.post('/qc-forms', {
        body: { name, description: '', fields: [field], itemIds: [] },
      });
      expect(res.status).toBe(201);
      return await jsonOf(res);
    };
    const formA = await makeForm('Form CAS A');
    const formB = await makeForm('Form CAS B');

    // 1. Pasang lewat buat item baru (walau pada milidetik yang sama): updated_at Form A naik -> simpan Form A pakai updatedAt lama => 412.
    const item1 = await create({ model: 'CAS-1', qcFormId: formA.id });
    expect(item1.response.status).toBe(201);
    const staleA = await rest.put(`/qc-forms/${formA.id as string}`, {
      headers: { 'if-match': `"${formA.updatedAt as string}"` },
      body: { name: 'Form CAS A', description: 'basi', fields: [field], itemIds: [] },
    });
    expect(staleA.status).toBe(412);
    expect((await jsonOf(staleA)).code).toBe('CONFLICT');

    // Muat ulang Form A: item1 ikut tertaut dan updatedAt sudah maju.
    const freshA1 = await jsonOf(await rest.get(`/qc-forms/${formA.id as string}`));
    expect((freshA1.updatedAt as string) > (formA.updatedAt as string)).toBe(true);
    expect((freshA1.items as { id: string }[]).map((x) => x.id)).toEqual([item1.json.id as string]);

    // 2. Ganti dari Form A ke Form B lewat items.save -> kedua form (lama A dan baru B) maju updated_at-nya.
    const swapped = await update(item1.json, { model: 'CAS-1', qcFormId: formB.id });
    expect(swapped.response.status).toBe(200);
    const staleA2 = await rest.put(`/qc-forms/${formA.id as string}`, {
      headers: { 'if-match': `"${freshA1.updatedAt as string}"` },
      body: { name: 'Form CAS A', description: 'basi 2', fields: [field], itemIds: [] },
    });
    expect(staleA2.status).toBe(412);
    const staleB1 = await rest.put(`/qc-forms/${formB.id as string}`, {
      headers: { 'if-match': `"${formB.updatedAt as string}"` },
      body: { name: 'Form CAS B', description: 'basi B', fields: [field], itemIds: [] },
    });
    expect(staleB1.status).toBe(412);

    // 3. Simpan tanpa mengubah qcFormId: updated_at Form B TIDAK berubah.
    const freshB1 = await jsonOf(await rest.get(`/qc-forms/${formB.id as string}`));
    const unchanged = await update(swapped.json, {
      model: 'CAS-1',
      qcFormId: formB.id,
      detail: 'hanya ubah detail',
    });
    expect(unchanged.response.status).toBe(200);
    const freshB2 = await jsonOf(await rest.get(`/qc-forms/${formB.id as string}`));
    expect(freshB2.updatedAt).toBe(freshB1.updatedAt);

    // 4. Lepas Form B -> updated_at Form B maju sehingga simpan Form B pakai freshB2.updatedAt => 412.
    const released = await update(unchanged.json, { model: 'CAS-1', qcFormId: null });
    expect(released.response.status).toBe(200);
    const staleB2 = await rest.put(`/qc-forms/${formB.id as string}`, {
      headers: { 'if-match': `"${freshB2.updatedAt as string}"` },
      body: { name: 'Form CAS B', description: 'basi lepas', fields: [field], itemIds: [] },
    });
    expect(staleB2.status).toBe(412);
  });
});
