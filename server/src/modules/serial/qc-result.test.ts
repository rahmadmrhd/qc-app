// Hasil Form QC pada Catat dan cek ulang (Task 5 rencana form QC custom).
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { loadUserContext } from '@server/modules/access/context';
import { saveQcForm } from '@server/modules/qcform/service';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
const W = SERIAL_USERS.writer;
const call = async (id: string, input: unknown): Promise<CallOut> =>
  (await restCall(env, W, id, input)) as CallOut;

let counter = 0;
const cid = () => `cid${String(++counter).padStart(8, '0')}-0000-4000-8000-000000000000`;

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

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    clientId: cid(),
    serial: 'QC1',
    itemId: 'i-a1',
    buId: 'bu-a',
    testDate: '2026-11-01',
    locationId: 'loc-sby',
    sample: false,
    note: '',
    stickers: [],
    ...overrides,
  };
}
const save = async (rows: Record<string, unknown>[]): Promise<Json[]> =>
  ((await call('serials.saveBatch', { rows })).data as Json).results;

interface Form {
  formId: string;
  v1: string;
}
let form: Form;

async function admin() {
  const user = await loadUserContext(env, 'admin@gmail.com');
  if (!user) throw new Error('admin tidak termuat');
  return user;
}

async function linkForm(): Promise<Form> {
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
  return { formId: saved.id, v1: saved.versionId };
}

const qc = (versionId: string, extra: Record<string, unknown> = {}) => ({
  versionId,
  answers: { a: 'baik' },
  verdict: 'pass',
  failNote: '',
  ...extra,
});

const resultRows = async (): Promise<Json[]> =>
  (await env.DB.prepare('SELECT * FROM serial_qc_results ORDER BY id').all()).results;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-14T03:00:00.000Z'));
  await seedSerialWorld(env);
  form = await linkForm();
});

describe('saveBatch: hasil Form QC', () => {
  test('item berform tanpa qcForm = invalid', async () => {
    const [r] = await save([row()]);
    expect(r.result).toBe('invalid');
    expect(r.message).toContain('Form QC');
    expect(await resultRows()).toHaveLength(0);
  });

  test('item tanpa form dengan qcForm = invalid', async () => {
    const [r] = await save([row({ itemId: 'i-a2', qcForm: qc(form.v1) })]);
    expect(r.result).toBe('invalid');
    expect(await resultRows()).toHaveLength(0);
  });

  test('versi lama diterima walau versi terbaru sudah v2', async () => {
    const user = await admin();
    const current = await saveQcForm(
      env,
      {
        id: form.formId,
        expectedUpdatedAt: (
          await env.DB.prepare('SELECT updated_at FROM qc_forms WHERE id = ?')
            .bind(form.formId)
            .first<{ updated_at: string }>()
        )?.updated_at,
        name: 'Form A',
        description: '',
        fields: [field('a', { required: true }), field('z')],
        itemIds: ['i-a1'],
      },
      user,
    );
    expect(current.version).toBe(2);
    const [r] = await save([row({ qcForm: qc(form.v1) })]);
    expect(r.result).toBe('created');
    const rows = await resultRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].version_id).toBe(form.v1);
    expect(rows[0].serial_id).toBe(r.id);
    expect(rows[0].pdf_state).toBe('pending');
    // Hasil menempel pada kejadian `recorded` yang memuat `qcResultId`.
    const event = await env.DB.prepare(
      "SELECT id, data_json FROM serial_events WHERE serial_id = ? AND type = 'recorded'",
    )
      .bind(r.id)
      .first<{ id: string; data_json: string }>();
    expect(rows[0].event_id).toBe(event?.id);
    expect(JSON.parse(event?.data_json ?? '{}').qcResultId).toBe(rows[0].id);
  });

  test('versi milik form lain atau tak dikenal = invalid', async () => {
    const [r] = await save([row({ qcForm: qc('tidak-ada') })]);
    expect(r.result).toBe('invalid');
  });

  test('fail tanpa failNote = invalid; dengan catatan tersimpan dan status tetap good', async () => {
    const [bad] = await save([row({ qcForm: qc(form.v1, { verdict: 'fail' }) })]);
    expect(bad.result).toBe('invalid');
    const [ok] = await save([
      row({
        serial: 'QC2',
        qcForm: qc(form.v1, { verdict: 'fail', failNote: 'goresan‮ dalam\nbaris' }),
      }),
    ]);
    expect(ok.result).toBe('created');
    const rows = await resultRows();
    expect(rows[0].verdict).toBe('fail');
    expect(rows[0].fail_note).toBe('goresan dalam\nbaris');
    const serial = await env.DB.prepare('SELECT status FROM serials WHERE id = ?')
      .bind(ok.id)
      .first<{ status: string }>();
    expect(serial?.status).toBe('good');
  });

  test('jawaban dengan key tak dikenal atau wajib kosong = invalid', async () => {
    const [unknown] = await save([row({ qcForm: qc(form.v1, { answers: { a: 'x', zzz: 'y' } }) })]);
    expect(unknown.result).toBe('invalid');
    const [empty] = await save([row({ serial: 'QC3', qcForm: qc(form.v1, { answers: {} }) })]);
    expect(empty.result).toBe('invalid');
  });

  test('kirim ulang clientId sama tidak menggandakan hasil', async () => {
    const base = row({ qcForm: qc(form.v1) });
    const [first] = await save([base]);
    const [again] = await save([base]);
    expect(first.result).toBe('created');
    expect(again.id).toBe(first.id);
    expect(await resultRows()).toHaveLength(1);
  });

  test('token 22 karakter dan unik antar hasil', async () => {
    await save([row({ qcForm: qc(form.v1) }), row({ serial: 'QC9', qcForm: qc(form.v1) })]);
    const rows = await resultRows();
    expect(rows).toHaveLength(2);
    expect(rows[0].public_token).toHaveLength(22);
    expect(rows[0].public_token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(rows[0].public_token).not.toBe(rows[1].public_token);
  });

  test('pair = satu hasil', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a1'").run();
    const [r] = await save([row({ serial2: 'QC1B', qcForm: qc(form.v1) })]);
    expect(r.result).toBe('created');
    expect(await resultRows()).toHaveLength(1);
  });
});

describe('cek ulang: hasil baru', () => {
  test('cek ulang membuat hasil kedua, hasil lama utuh, idempoten lewat clientId', async () => {
    const [first] = await save([row({ qcForm: qc(form.v1) })]);
    expect(first.result).toBe('created');
    const before = (await resultRows())[0];
    env.clock.advance(5000);
    const recheck = row({
      qcForm: qc(form.v1, { answers: { a: 'baru' }, verdict: 'fail', failNote: 'retak' }),
    });
    const [second] = await save([recheck]);
    expect(second.result).toBe('rechecked');
    const [replay] = await save([recheck]);
    expect(replay.result).toBe('rechecked');
    const rows = await resultRows();
    expect(rows).toHaveLength(2);
    const old = rows.find((r) => r.id === before.id);
    expect(old?.answers_json).toBe(before.answers_json);
    expect(old?.verdict).toBe('pass');
    const fresh = rows.find((r) => r.id !== before.id);
    expect(fresh?.verdict).toBe('fail');
    const event = await env.DB.prepare(
      "SELECT data_json FROM serial_events WHERE type = 'recheck'",
    ).first<{
      data_json: string;
    }>();
    expect(JSON.parse(event?.data_json ?? '{}').qcResultId).toBe(fresh?.id);
    // Serial tidak berubah status walau hasil terbaru fail.
    const serial = await env.DB.prepare('SELECT status FROM serials WHERE id = ?')
      .bind(first.id)
      .first<{ status: string }>();
    expect(serial?.status).toBe('good');
  });

  test('cek ulang item berform tanpa qcForm = invalid', async () => {
    await save([row({ qcForm: qc(form.v1) })]);
    env.clock.advance(5000);
    const [r] = await save([row()]);
    expect(r.result).toBe('invalid');
    expect(await resultRows()).toHaveLength(1);
  });
});

describe('serials.get', () => {
  test('memuat hasil terbaru dan qcResultId pada kejadian', async () => {
    const [first] = await save([row({ qcForm: qc(form.v1) })]);
    env.clock.advance(5000);
    await save([row({ qcForm: qc(form.v1, { answers: { a: 'kedua' } }) })]);
    const out = await call('serials.get', { id: first.id });
    expect(out.ok).toBe(true);
    const data = out.data as Json;
    expect(data.serial.qcResult.answers).toEqual({ a: 'kedua' });
    expect(data.serial.qcResult.formName).toBe('Form A');
    expect(data.serial.qcResult.version).toBe(1);
    expect(data.serial.qcResult.fields).toHaveLength(2);
    expect(data.serial.qcResult.pdfState).toBe('pending');
    const withResult = (data.events as Json[]).filter((e) => e.qcResultId !== undefined);
    expect(withResult).toHaveLength(2);
  });
});
