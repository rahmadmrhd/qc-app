import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { jsonOf, restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { formatEtag } from '@shared/api';
import { QC_FORM_LIMITS, type QcFormField } from '@shared/qc-form';

// Kabel REST rute Form QC. Pengguna: admin (super), editor@ (qcform edit; item edit hanya pada BU `bu-a`),
// viewer@ (qcform view), manager@ (qcform manage + item edit pada `bu-a`), nopermit@ (tanpa izin qcform).
// Tipe: i1 dan i2 di `bu-a`, i3 di `bu-b`, i4 di `bu-a` dan `bu-b`.

let env: TestEnv;
let rest: ReturnType<typeof restClient>;
const realError = console.error;

const ADMIN = 'admin@gmail.com';
const EDITOR = 'editor@gmail.com';
const VIEWER = 'viewer@gmail.com';
const MANAGER = 'manager@gmail.com';
const NOPERMIT = 'nopermit@gmail.com';

// biome-ignore lint/suspicious/noExplicitAny: hasil JSON tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-18T03:00:00.000Z'));
  rest = restClient(env);
  await seedBusinessUnit(env, { id: 'bu-a', code: 'A' });
  await seedBusinessUnit(env, { id: 'bu-b', code: 'B' });
  await seedRole(env, {
    id: 'r-edit',
    name: 'Editor',
    permissions: { qcform: 'edit', item: 'edit' },
  });
  await seedRole(env, { id: 'r-view', name: 'Viewer', permissions: { qcform: 'view' } });
  await seedRole(env, {
    id: 'r-manage',
    name: 'Manager',
    permissions: { qcform: 'manage', item: 'edit' },
  });
  await seedRole(env, { id: 'r-none', name: 'Item saja', permissions: { item: 'view' } });
  await seedUser(env, {
    id: 'u-edit',
    email: EDITOR,
    assignments: [{ locationId: null, roleIds: ['r-edit'] }],
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-edit'] }],
  });
  await seedUser(env, { id: 'u-view', email: VIEWER, roleIds: ['r-view'] });
  await seedUser(env, {
    id: 'u-manage',
    email: MANAGER,
    assignments: [{ locationId: null, roleIds: ['r-manage'] }],
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-manage'] }],
  });
  await seedUser(env, { id: 'u-none', email: NOPERMIT, roleIds: ['r-none'] });
  await seedBrand(env, 'PBE');
  await seedItem(env, { id: 'i1', brand: 'PBE', model: 'M5-400', businessUnitIds: ['bu-a'] });
  await seedItem(env, { id: 'i2', brand: 'PBE', model: 'M5-200', businessUnitIds: ['bu-a'] });
  await seedItem(env, { id: 'i3', brand: 'PBE', model: 'M2-300', businessUnitIds: ['bu-b'] });
  await seedItem(env, {
    id: 'i4',
    brand: 'PBE',
    model: 'M9-900',
    businessUnitIds: ['bu-a', 'bu-b'],
  });
  console.error = () => undefined;
});

afterEach(() => {
  console.error = realError;
});

async function call(email: string, id: string, input: unknown): Promise<CallOut> {
  return (await restCall(env, email, id, input)) as CallOut;
}

function field(key: string, extra: Partial<QcFormField> = {}): QcFormField {
  return {
    key,
    type: 'text',
    label: `Isian ${key}`,
    help: '',
    required: false,
    unit: '',
    options: [],
    ...extra,
  };
}

function body(extra: Record<string, unknown> = {}) {
  return {
    name: 'Form uji unit',
    description: 'Deskripsi',
    fields: [field('k1'), field('k2', { type: 'number', unit: 'V' })],
    itemIds: ['i1'],
    ...extra,
  };
}

async function create(extra: Record<string, unknown> = {}, email = ADMIN): Promise<Json> {
  const result = await call(email, 'qcForms.save', body(extra));
  expect(result.error).toBeUndefined();
  expect(result.ok).toBe(true);
  // Waktu maju agar `updatedAt` penyimpanan berikutnya selalu berbeda.
  env.clock.advance(1000);
  return result.data as Json;
}

async function update(form: Json, extra: Record<string, unknown>, email = ADMIN): Promise<Json> {
  const result = await call(email, 'qcForms.save', {
    id: form.id,
    expectedUpdatedAt: form.updatedAt,
    name: form.name,
    description: form.description,
    fields: form.fields,
    itemIds: form.items.map((item: Json) => item.id),
    ...extra,
  });
  expect(result.error).toBeUndefined();
  expect(result.ok).toBe(true);
  env.clock.advance(1000);
  return result.data as Json;
}

async function rows(sql: string, ...binds: unknown[]): Promise<Json[]> {
  return (
    await env.DB.prepare(sql)
      .bind(...binds)
      .all<Json>()
  ).results;
}

describe('qcForms.save: versi', () => {
  test('buat form = versi 1 dengan Tipe tertaut', async () => {
    const form = await create();
    expect(form.version).toBe(1);
    expect(form.status).toBe('active');
    expect(form.items).toEqual([{ id: 'i1', label: 'PBE M5-400' }]);
    expect(form.fields).toHaveLength(2);
    const versions = await rows('SELECT version FROM qc_form_versions WHERE form_id = ?', form.id);
    expect(versions).toHaveLength(1);
    const item = await rows('SELECT qc_form_id FROM items WHERE id = ?', 'i1');
    expect(item[0].qc_form_id).toBe(form.id);
  });

  test('ubah isian = versi 2 dan versi 1 tetap utuh; ubah nama saja tetap versi 2', async () => {
    const v1 = await create();
    const v2 = await update(v1, { fields: [field('k1'), field('k3')] });
    expect(v2.version).toBe(2);
    expect(v2.versionId).not.toBe(v1.versionId);
    const old = await rows('SELECT fields_json FROM qc_form_versions WHERE id = ?', v1.versionId);
    expect(JSON.parse(old[0].fields_json).map((f: Json) => f.key)).toEqual(['k1', 'k2']);
    const renamed = await update(v2, { name: 'Nama baru' });
    expect(renamed.version).toBe(2);
    expect(renamed.versionId).toBe(v2.versionId);
    const versions = await rows('SELECT version FROM qc_form_versions WHERE form_id = ?', v1.id);
    expect(versions).toHaveLength(2);
  });

  test('menyimpan isian yang sama persis tidak membuat versi baru', async () => {
    const v1 = await create();
    const again = await update(v1, {});
    expect(again.version).toBe(1);
    expect(again.versionId).toBe(v1.versionId);
  });

  test('form baru tanpa Tipe boleh; status awal nonaktif dihormati', async () => {
    const form = await create({ itemIds: [], status: 'inactive' });
    expect(form.items).toEqual([]);
    expect(form.status).toBe('inactive');
  });
});

describe('qcForms.save: penautan Tipe', () => {
  test('Tipe milik form lain dipindahkan; form lama kehilangan Tipe itu', async () => {
    const first = await create({ name: 'Form A', itemIds: ['i1', 'i2'] });
    const second = await create({ name: 'Form B', itemIds: ['i2'] });
    expect(second.items.map((i: Json) => i.id)).toEqual(['i2']);
    const reread = (await call(ADMIN, 'qcForms.get', { id: first.id })).data as Json;
    expect(reread.items.map((i: Json) => i.id)).toEqual(['i1']);
    const owner = await rows('SELECT qc_form_id FROM items WHERE id = ?', 'i2');
    expect(owner[0].qc_form_id).toBe(second.id);
  });

  test('Tipe yang dilepas dari daftar di-NULL-kan', async () => {
    const form = await create({ itemIds: ['i1', 'i2'] });
    const next = await update(form, { itemIds: ['i2'] });
    expect(next.items.map((i: Json) => i.id)).toEqual(['i2']);
    const released = await rows('SELECT qc_form_id FROM items WHERE id = ?', 'i1');
    expect(released[0].qc_form_id).toBeNull();
  });

  test('Tipe di luar BU penulis = NOT_FOUND generik; tidak ada yang tertaut', async () => {
    const denied = await call(EDITOR, 'qcForms.save', body({ itemIds: ['i1', 'i3'] }));
    expect(denied.ok).toBe(false);
    expect(denied.error.code).toBe('NOT_FOUND');
    const unknown = await call(EDITOR, 'qcForms.save', body({ itemIds: ['tidak-ada'] }));
    expect(unknown.error.code).toBe('NOT_FOUND');
    expect(unknown.error.message).toBe(denied.error.message);
    const linked = await rows('SELECT id FROM items WHERE qc_form_id IS NOT NULL');
    expect(linked).toHaveLength(0);
  });

  test('Tipe multi-BU butuh level edit pada SEMUA BU-nya', async () => {
    const denied = await call(EDITOR, 'qcForms.save', body({ itemIds: ['i4'] }));
    expect(denied.error.code).toBe('NOT_FOUND');
    const ok = await call(ADMIN, 'qcForms.save', body({ itemIds: ['i4'] }));
    expect(ok.ok).toBe(true);
  });

  test('Tipe milik form ini yang di luar hak penulis tetap terpasang saat ia menyimpan', async () => {
    const form = await create({ itemIds: ['i1', 'i4'] });
    // Editor hanya melihat/mengubah i1; i4 (multi-BU) tidak terlihat penuh tetapi tetap terpasang.
    const loaded = (await call(EDITOR, 'qcForms.get', { id: form.id })).data as Json;
    const saved = await update(loaded, { itemIds: ['i1'], name: 'Diganti editor' }, EDITOR);
    expect(saved.name).toBe('Diganti editor');
    const i4 = await rows('SELECT qc_form_id FROM items WHERE id = ?', 'i4');
    expect(i4[0].qc_form_id).toBe(form.id);
  });
});

describe('qcForms.save: izin dan validasi', () => {
  test('qcform: view saja ditolak menyimpan (FORBIDDEN)', async () => {
    const result = await call(VIEWER, 'qcForms.save', body());
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('FORBIDDEN');
  });

  test('tanpa izin qcform sama sekali ditolak membaca', async () => {
    const result = await call(NOPERMIT, 'qcForms.list', null);
    expect(result.error.code).toBe('FORBIDDEN');
  });

  test('nama ganda di antara form hidup = CONFLICT generik pada field name', async () => {
    await create();
    const dup = await call(ADMIN, 'qcForms.save', body({ itemIds: [] }));
    expect(dup.ok).toBe(false);
    expect(dup.error.code).toBe('CONFLICT');
    expect(dup.error.fields).toEqual({ name: 'Nama form sudah dipakai' });
  });

  test('61 isian = VALIDATION; key ganda = VALIDATION; opsi kosong = VALIDATION', async () => {
    const many = Array.from({ length: QC_FORM_LIMITS.fieldsMax + 1 }, (_, i) => field(`k${i}`));
    const tooMany = await call(ADMIN, 'qcForms.save', body({ fields: many }));
    expect(tooMany.error.code).toBe('VALIDATION');
    expect(tooMany.error.fields.fields).toContain('Maksimal');
    const dupKey = await call(ADMIN, 'qcForms.save', body({ fields: [field('a'), field('a')] }));
    expect(dupKey.error.code).toBe('VALIDATION');
    const noOptions = await call(
      ADMIN,
      'qcForms.save',
      body({ fields: [field('a', { type: 'select' })] }),
    );
    expect(noOptions.error.code).toBe('VALIDATION');
  });

  test('mengubah tanpa expectedUpdatedAt = VALIDATION', async () => {
    const form = await create();
    const result = await call(ADMIN, 'qcForms.save', { ...body(), id: form.id });
    expect(result.error.code).toBe('VALIDATION');
    expect(result.error.fields.expectedUpdatedAt).toBeDefined();
  });

  test('If-Match usang di kabel = 412', async () => {
    const form = await create();
    await update(form, { name: 'Perubahan pertama' });
    const response = await rest.put(`/qc-forms/${form.id}`, {
      body: { ...body(), id: form.id, name: 'Perubahan kedua' },
      headers: { 'if-match': formatEtag(form.updatedAt) },
    });
    expect(response.status).toBe(412);
    expect(((await jsonOf(response)) as Json).code).toBe('CONFLICT');
  });

  test('dua simpan serentak dengan versi sama: satu menang, satu basi', async () => {
    const form = await create();
    const input = (name: string) => ({
      ...body(),
      id: form.id,
      expectedUpdatedAt: form.updatedAt,
      name,
    });
    const [a, b] = await Promise.all([
      call(ADMIN, 'qcForms.save', input('Serentak A')),
      call(ADMIN, 'qcForms.save', input('Serentak B')),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const loser = a.ok ? b : a;
    expect(loser.error.code).toBe('CONFLICT');
  });
});

describe('qcForms.list dan qcForms.get', () => {
  test('ringkasan memuat versi, jumlah isian (tanpa judul seksi), Tipe, dan hasil', async () => {
    const form = await create({
      fields: [field('s', { type: 'section' }), field('a'), field('b')],
      itemIds: ['i1', 'i2'],
    });
    const list = (await call(VIEWER, 'qcForms.list', null)).data as Json;
    expect(list.items).toEqual([
      {
        id: form.id,
        name: 'Form uji unit',
        status: 'active',
        version: 1,
        fieldCount: 2,
        itemCount: 2,
        resultCount: 0,
        updatedAt: form.updatedAt,
      },
    ]);
    expect(list.nextCursor).toBeNull();
  });

  test('resultCount menghitung hasil hidup saja', async () => {
    const form = await create();
    for (const [id, deleted] of [
      ['r1', ''],
      ['r2', '2026-12-18T00:00:00.000Z'],
    ] as const) {
      await env.DB.prepare(
        "INSERT INTO serial_qc_results (id, serial_id, form_id, version_id, answers_json, verdict, public_token, deleted_at) VALUES (?, 's', ?, ?, '{}', 'pass', ?, ?)",
      )
        .bind(id, form.id, form.versionId, `tok-${id}`.padEnd(22, 'x'), deleted)
        .run();
    }
    const list = (await call(ADMIN, 'qcForms.list', null)).data as Json;
    expect(list.items[0].resultCount).toBe(1);
    const get = (await call(ADMIN, 'qcForms.get', { id: form.id })).data as Json;
    expect(get.resultCount).toBe(1);
  });

  test('pencarian nama, status, dan halaman berkursor', async () => {
    await create({ name: 'Alpha', itemIds: [] });
    await create({ name: 'Beta', itemIds: [], status: 'inactive' });
    await create({ name: 'Gamma', itemIds: [] });
    const search = (await call(ADMIN, 'qcForms.list', { query: 'amm' })).data as Json;
    expect(search.items.map((i: Json) => i.name)).toEqual(['Gamma']);
    const inactive = (await call(ADMIN, 'qcForms.list', { status: 'inactive' })).data as Json;
    expect(inactive.items.map((i: Json) => i.name)).toEqual(['Beta']);
    const first = (await call(ADMIN, 'qcForms.list', { limit: 2 })).data as Json;
    expect(first.items.map((i: Json) => i.name)).toEqual(['Alpha', 'Beta']);
    expect(first.nextCursor).not.toBeNull();
    const second = (await call(ADMIN, 'qcForms.list', { limit: 2, cursor: first.nextCursor }))
      .data as Json;
    expect(second.items.map((i: Json) => i.name)).toEqual(['Gamma']);
    expect(second.nextCursor).toBeNull();
  });

  test('Tipe di luar BU pembaca tidak disebut di DTO, hanya terhitung di itemCount', async () => {
    const form = await create({ itemIds: ['i1', 'i2'] });
    await env.DB.prepare('UPDATE items SET qc_form_id = ? WHERE id = ?').bind(form.id, 'i3').run();
    const asEditor = (await call(EDITOR, 'qcForms.get', { id: form.id })).data as Json;
    expect(asEditor.items.map((i: Json) => i.id).sort()).toEqual(['i1', 'i2']);
    const summary = (await call(EDITOR, 'qcForms.list', null)).data as Json;
    expect(summary.items[0].itemCount).toBe(3);
  });

  test('id tak dikenal = NOT_FOUND', async () => {
    const result = await call(ADMIN, 'qcForms.get', { id: 'tidak-ada' });
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('qcForms.setStatus, remove, restore', () => {
  test('hapus form aktif = CONFLICT; nonaktifkan lalu hapus melepas Tipe', async () => {
    const form = await create({ itemIds: ['i1', 'i2'] });
    const blocked = await call(MANAGER, 'qcForms.remove', { id: form.id });
    expect(blocked.error.code).toBe('CONFLICT');
    expect(blocked.error.message).toBe('Nonaktifkan form dulu sebelum dihapus');
    const off = await call(EDITOR, 'qcForms.setStatus', { id: form.id, status: 'inactive' });
    expect(off.ok).toBe(true);
    expect(off.data.status).toBe('inactive');
    env.clock.advance(1000);
    const removed = await call(MANAGER, 'qcForms.remove', { id: form.id });
    expect(removed.data).toEqual({ id: form.id });
    const linked = await rows('SELECT id FROM items WHERE qc_form_id IS NOT NULL');
    expect(linked).toHaveLength(0);
    const listed = (await call(ADMIN, 'qcForms.list', null)).data as Json;
    expect(listed.items).toEqual([]);
  });

  test('editor tanpa manage tidak boleh menghapus atau memulihkan', async () => {
    const form = await create();
    expect((await call(EDITOR, 'qcForms.remove', { id: form.id })).error.code).toBe('FORBIDDEN');
    expect((await call(EDITOR, 'qcForms.restore', { id: form.id })).error.code).toBe('FORBIDDEN');
  });

  test('form terhapus: hanya manage yang melihat; hasil tetap utuh dan terbaca', async () => {
    const form = await create({ itemIds: [] });
    await env.DB.prepare(
      "INSERT INTO serial_qc_results (id, serial_id, form_id, version_id, answers_json, verdict, public_token) VALUES ('r1', 's', ?, ?, '{}', 'pass', 'tokenxxxxxxxxxxxxxxxxx')",
    )
      .bind(form.id, form.versionId)
      .run();
    await call(ADMIN, 'qcForms.setStatus', { id: form.id, status: 'inactive' });
    env.clock.advance(1000);
    await call(ADMIN, 'qcForms.remove', { id: form.id });
    expect((await call(EDITOR, 'qcForms.get', { id: form.id })).error.code).toBe('NOT_FOUND');
    expect((await call(EDITOR, 'qcForms.list', { status: 'deleted' })).error.code).toBe(
      'FORBIDDEN',
    );
    const deleted = (await call(MANAGER, 'qcForms.list', { status: 'deleted' })).data as Json;
    expect(deleted.items).toHaveLength(1);
    expect(deleted.items[0].deleted.deletedBy).toBe(ADMIN);
    expect(deleted.items[0].resultCount).toBe(1);
    const results = await rows(
      'SELECT id, deleted_at FROM serial_qc_results WHERE form_id = ?',
      form.id,
    );
    expect(results).toEqual([{ id: 'r1', deleted_at: '' }]);
    const saveDeleted = await call(ADMIN, 'qcForms.save', {
      ...body(),
      id: form.id,
      expectedUpdatedAt: form.updatedAt,
    });
    expect(saveDeleted.error.code).toBe('NOT_FOUND');
  });

  test('pulihkan kembali Nonaktif; nama dipakai form hidup = CONFLICT', async () => {
    const form = await create({ itemIds: [] });
    await call(ADMIN, 'qcForms.setStatus', { id: form.id, status: 'inactive' });
    env.clock.advance(1000);
    await call(ADMIN, 'qcForms.remove', { id: form.id });
    env.clock.advance(1000);
    await create({ itemIds: [] });
    const conflict = await call(MANAGER, 'qcForms.restore', { id: form.id });
    expect(conflict.error.code).toBe('CONFLICT');
    // Ganti nama form hidup lalu pulihkan.
    const live = (await call(ADMIN, 'qcForms.list', null)).data as Json;
    const liveForm = (await call(ADMIN, 'qcForms.get', { id: live.items[0].id })).data as Json;
    await update(liveForm, { name: 'Nama lain' });
    const restored = await call(MANAGER, 'qcForms.restore', { id: form.id });
    expect(restored.ok).toBe(true);
    expect(restored.data.status).toBe('inactive');
    expect(restored.data.deleted).toBeUndefined();
  });

  test('hapus dan pulihkan idempoten', async () => {
    const form = await create({ itemIds: [] });
    await call(ADMIN, 'qcForms.setStatus', { id: form.id, status: 'inactive' });
    env.clock.advance(1000);
    const first = await call(MANAGER, 'qcForms.remove', { id: form.id });
    env.clock.advance(1000);
    const second = await call(MANAGER, 'qcForms.remove', { id: form.id });
    expect(first.data).toEqual({ id: form.id });
    expect(second.data).toEqual({ id: form.id });
    const deletedAt = await rows('SELECT deleted_at FROM qc_forms WHERE id = ?', form.id);
    const audit = await rows("SELECT id FROM audit_log WHERE action = 'qcform.delete'");
    expect(deletedAt[0].deleted_at).not.toBe('');
    expect(audit).toHaveLength(1);
    const restoreOk = await call(MANAGER, 'qcForms.restore', { id: form.id });
    env.clock.advance(1000);
    const restoreAgain = await call(MANAGER, 'qcForms.restore', { id: form.id });
    expect(restoreOk.ok).toBe(true);
    expect(restoreAgain.ok).toBe(true);
    expect(restoreAgain.data.updatedAt).toBe(restoreOk.data.updatedAt);
  });

  test('setStatus ke status yang sama tidak menulis audit', async () => {
    const form = await create({ itemIds: [] });
    const same = await call(ADMIN, 'qcForms.setStatus', { id: form.id, status: 'active' });
    expect(same.ok).toBe(true);
    const audit = await rows("SELECT id FROM audit_log WHERE action LIKE 'qcform.%activate'");
    expect(audit).toHaveLength(0);
  });
});

describe('qcForms.itemOptions', () => {
  test('hanya Tipe yang terlihat dan dapat diubah penulis; membawa form pemilik sekarang', async () => {
    const form = await create({ name: 'Pemilik', itemIds: ['i2'] });
    const options = (await call(EDITOR, 'qcForms.itemOptions', {})).data as Json;
    expect(options.items.map((i: Json) => i.id).sort()).toEqual(['i1', 'i2']);
    const i2 = options.items.find((i: Json) => i.id === 'i2');
    expect(i2).toEqual({
      id: 'i2',
      label: 'PBE M5-200',
      qcFormId: form.id,
      qcFormName: 'Pemilik',
    });
    const i1 = options.items.find((i: Json) => i.id === 'i1');
    expect(i1.qcFormId).toBe('');
    const admin = (await call(ADMIN, 'qcForms.itemOptions', {})).data as Json;
    expect(admin.items).toHaveLength(4);
  });

  test('pencarian, ids, dan halaman', async () => {
    const search = (await call(ADMIN, 'qcForms.itemOptions', { query: 'M5' })).data as Json;
    expect(search.items.map((i: Json) => i.id).sort()).toEqual(['i1', 'i2']);
    const byIds = (await call(ADMIN, 'qcForms.itemOptions', { ids: ['i3', 'i4'] })).data as Json;
    expect(byIds.items.map((i: Json) => i.id).sort()).toEqual(['i3', 'i4']);
    const page = (await call(ADMIN, 'qcForms.itemOptions', { limit: 2 })).data as Json;
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();
  });

  test('izin edit wajib', async () => {
    expect((await call(VIEWER, 'qcForms.itemOptions', {})).error.code).toBe('FORBIDDEN');
  });
});

describe('audit', () => {
  test('buat dan ubah menulis qcform.create dan qcform.update dengan targetId', async () => {
    const form = await create();
    await update(form, { name: 'Diganti' });
    const entries = await rows(
      "SELECT action, target, target_id FROM audit_log WHERE action LIKE 'qcform.%' ORDER BY id",
    );
    expect(entries.map((e: Json) => e.action)).toEqual(['qcform.create', 'qcform.update']);
    expect(entries[0].target_id).toBe(form.id);
    expect(entries[1].target).toBe('Diganti');
  });
});
