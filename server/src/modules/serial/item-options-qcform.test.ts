// `serials.itemOptions` membawa definisi Form QC (versi TERBARU) hanya untuk item yang tertaut ke form hidup dan aktif.
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { loadUserContext } from '@server/modules/access/context';
import { saveQcForm, setQcFormStatus } from '@server/modules/qcform/service';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;

let env: TestEnv;
const W = SERIAL_USERS.writer;

function field(key: string, extra: Partial<QcFormField> = {}): QcFormField {
  return {
    key,
    type: 'text',
    label: key,
    help: '',
    required: false,
    unit: '',
    options: [],
    ...extra,
  };
}

async function admin() {
  const user = await loadUserContext(env, 'admin@gmail.com');
  if (!user) throw new Error('admin tidak termuat');
  return user;
}

async function options(itemIds: string[]): Promise<Json[]> {
  const out = (await restCall(env, W, 'serials.itemOptions', { itemIds })) as {
    ok: boolean;
    data?: { items: Json[] };
  };
  expect(out.ok).toBe(true);
  return out.data?.items ?? [];
}

const byId = (items: Json[], id: string): Json => items.find((item) => item.id === id);

async function updatedAtOf(formId: string): Promise<string> {
  const row = await env.DB.prepare('SELECT updated_at FROM qc_forms WHERE id = ?')
    .bind(formId)
    .first<{ updated_at: string }>();
  return row?.updated_at ?? '';
}

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-14T03:00:00.000Z'));
  await seedSerialWorld(env);
});

describe('serials.itemOptions: definisi Form QC', () => {
  test('item tanpa form tidak membawa qcForm', async () => {
    const items = await options(['i-a1', 'i-a2']);
    expect(byId(items, 'i-a1')).toBeDefined();
    expect(byId(items, 'i-a1').qcForm).toBeUndefined();
    expect(byId(items, 'i-a2').qcForm).toBeUndefined();
  });

  test('item berform membawa form, versi, dan isian', async () => {
    const saved = await saveQcForm(
      env,
      {
        name: 'Form A',
        description: '',
        fields: [
          field('a', { required: true, label: 'Catatan visual' }),
          field('s', { type: 'select', options: ['x', 'y'], label: 'Pilihan' }),
        ],
        itemIds: ['i-a1'],
      },
      await admin(),
    );
    const items = await options(['i-a1', 'i-a2']);
    expect(byId(items, 'i-a1').qcForm).toEqual({
      formId: saved.id,
      name: 'Form A',
      versionId: saved.versionId,
      version: 1,
      fields: [
        field('a', { required: true, label: 'Catatan visual' }),
        field('s', { type: 'select', options: ['x', 'y'], label: 'Pilihan' }),
      ],
    });
    expect(byId(items, 'i-a2').qcForm).toBeUndefined();
  });

  test('memakai versi TERBARU setelah form diubah', async () => {
    const user = await admin();
    const v1 = await saveQcForm(
      env,
      { name: 'Form A', description: '', fields: [field('a')], itemIds: ['i-a1'] },
      user,
    );
    const v2 = await saveQcForm(
      env,
      {
        id: v1.id,
        expectedUpdatedAt: await updatedAtOf(v1.id),
        name: 'Form A',
        description: '',
        fields: [field('a'), field('b', { required: true })],
        itemIds: ['i-a1'],
      },
      user,
    );
    expect(v2.version).toBe(2);
    const form = byId(await options(['i-a1']), 'i-a1').qcForm;
    expect(form.versionId).toBe(v2.versionId);
    expect(form.version).toBe(2);
    expect(form.fields.map((f: QcFormField) => f.key)).toEqual(['a', 'b']);
  });

  test('form nonaktif tidak dibawa', async () => {
    const user = await admin();
    const saved = await saveQcForm(
      env,
      { name: 'Form A', description: '', fields: [field('a')], itemIds: ['i-a1'] },
      user,
    );
    await setQcFormStatus(env, { id: saved.id, status: 'inactive' }, user);
    expect(byId(await options(['i-a1']), 'i-a1').qcForm).toBeUndefined();
  });

  test('form terhapus (soft delete) tidak dibawa walau tautan item tersisa', async () => {
    const saved = await saveQcForm(
      env,
      { name: 'Form A', description: '', fields: [field('a')], itemIds: ['i-a1'] },
      await admin(),
    );
    await env.DB.prepare(
      "UPDATE qc_forms SET deleted_at = '2026-11-14T03:00:00.000Z', deleted_by = 'admin@gmail.com' WHERE id = ?",
    )
      .bind(saved.id)
      .run();
    expect(byId(await options(['i-a1']), 'i-a1').qcForm).toBeUndefined();
  });

  test('pencarian biasa (tanpa itemIds) juga membawa qcForm', async () => {
    const saved = await saveQcForm(
      env,
      { name: 'Form A', description: '', fields: [field('a')], itemIds: ['i-a1'] },
      await admin(),
    );
    const out = (await restCall(env, W, 'serials.itemOptions', {})) as {
      data?: { items: Json[] };
    };
    const hit = (out.data?.items ?? []).find((item) => item.id === 'i-a1');
    expect(hit?.qcForm?.formId).toBe(saved.id);
  });
});
