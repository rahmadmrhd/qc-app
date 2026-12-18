// `serials.lookupMany` membawa hasil Form QC terbaru sebagai nilai awal cek ulang (Task 10 rencana form QC custom).
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { loadUserContext } from '@server/modules/access/context';
import { saveQcForm, setQcFormStatus } from '@server/modules/qcform/service';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';
import { moveBuStatements } from './bu-history';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
const W = SERIAL_USERS.writer; // serial: edit di BU A
const BOTH = SERIAL_USERS.both; // serial: edit di BU A dan B
const call = async (email: string, id: string, input: unknown): Promise<CallOut> =>
  (await restCall(env, email, id, input)) as CallOut;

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
    serial: 'LK1',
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

const qc = (versionId: string, extra: Record<string, unknown> = {}) => ({
  versionId,
  answers: { a: 'baik' },
  verdict: 'pass',
  failNote: '',
  ...extra,
});

let formId: string;
let versionId: string;

async function admin() {
  const user = await loadUserContext(env, 'admin@gmail.com');
  if (!user) throw new Error('admin tidak termuat');
  return user;
}

const lookup = async (email: string, serials: string[]): Promise<Json[]> =>
  ((await call(email, 'serials.lookupMany', { serials })).data as Json).found;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-14T03:00:00.000Z'));
  await seedSerialWorld(env);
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
  formId = saved.id;
  versionId = saved.versionId;
});

async function record(serial: string, extra: Record<string, unknown> = {}): Promise<string> {
  const out = await call(W, 'serials.saveBatch', {
    rows: [row({ serial, qcForm: qc(versionId, extra) })],
  });
  const first = (out.data as Json).results[0];
  expect(['created', 'rechecked']).toContain(first.result);
  return first.id as string;
}

describe('serials.lookupMany: qcResult', () => {
  test('serial berhasil Form QC membawa versi, jawaban, isian, dan verdict terbaru', async () => {
    await record('LK1', { answers: { a: 'baik', s: 'x' } });
    const [found] = await lookup(W, ['LK1']);
    expect(found.qcResult).toMatchObject({
      versionId,
      version: 1,
      answers: { a: 'baik', s: 'x' },
      verdict: 'pass',
    });
    expect(found.qcResult.fields.map((f: QcFormField) => f.key)).toEqual(['a', 's']);
    // Hanya data yang dibutuhkan nilai awal: tanpa token, catatan tidak lolos, atau tautan publik.
    expect(Object.keys(found.qcResult).sort()).toEqual([
      'answers',
      'fields',
      'verdict',
      'version',
      'versionId',
    ]);
  });

  test('cek ulang berikutnya (lolos via saveBatch maupun gagal via serialReports.create) menjadi hasil terbaru', async () => {
    const serialId = await record('LK1', { answers: { a: 'pertama' } });
    env.clock.advance(5000);
    await record('LK1', { answers: { a: 'kedua' } });
    const [afterPass] = await lookup(W, ['LK1']);
    expect(afterPass.qcResult.answers).toEqual({ a: 'kedua' });
    expect(afterPass.qcResult.verdict).toBe('pass');

    env.clock.advance(5000);
    const rep = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Gagal saat cek ulang',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId,
          serial: 'LK1',
          qcForm: qc(versionId, { answers: { a: 'ketiga' }, verdict: 'fail', failNote: 'retak' }),
          unitNote: 'retak',
          unitPhotoIds: [],
        },
      ],
    });
    expect(rep.ok).toBe(true);
    const [afterFail] = await lookup(W, ['LK1']);
    expect(afterFail.qcResult.answers).toEqual({ a: 'ketiga' });
    expect(afterFail.qcResult.verdict).toBe('fail');
  });

  test('serial tanpa hasil form tidak punya qcResult', async () => {
    await call(W, 'serials.saveBatch', { rows: [row({ serial: 'POLOS', itemId: 'i-a2' })] });
    const [found] = await lookup(W, ['POLOS']);
    expect(found).toBeDefined();
    expect('qcResult' in found).toBe(false);
  });

  test('hasil yang dihapus lunak tidak dibawa', async () => {
    await record('LK1', { answers: { a: 'pertama' } });
    env.clock.advance(5000);
    await record('LK1', { answers: { a: 'kedua' } });
    await env.DB.prepare(
      "UPDATE serial_qc_results SET deleted_at = '2026-11-14T04:00:00.000Z', deleted_by = 'x' WHERE answers_json LIKE '%kedua%'",
    ).run();
    const [found] = await lookup(W, ['LK1']);
    expect(found.qcResult.answers).toEqual({ a: 'pertama' });
  });

  test('BU saat ini tak terbaca pengguna = tanpa qcResult (pengungkapan minimal)', async () => {
    const id = await record('LK1');
    await env.DB.batch(
      moveBuStatements(env, {
        serialId: id,
        fromBuId: 'bu-a',
        toBuId: 'bu-b',
        now: '2026-11-13T00:00:00.000Z',
      }),
    );
    const hidden = (await lookup(W, ['LK1']))[0];
    expect(hidden.buCode).toBe('B');
    expect('qcResult' in hidden).toBe(false);
    const visible = (await lookup(BOTH, ['LK1']))[0];
    expect(visible.qcResult.answers).toEqual({ a: 'baik' });
  });

  test('beberapa serial sekaligus: tiap serial memakai hasil miliknya', async () => {
    await record('LK1', { answers: { a: 'satu' } });
    await record('LK2', { answers: { a: 'dua' } });
    const found = await lookup(W, ['LK1', 'LK2']);
    const byNumber = new Map(found.map((f) => [f.serial, f]));
    expect(byNumber.get('LK1')?.qcResult.answers).toEqual({ a: 'satu' });
    expect(byNumber.get('LK2')?.qcResult.answers).toEqual({ a: 'dua' });
  });
});

describe('serials.lookupMany: qcForm (definisi form aktif terbaru milik Tipe)', () => {
  test('mengembalikan qcForm aktif terbaru untuk serial terbaca, termasuk saat item nonaktif atau di luar BU item', async () => {
    await record('LK-OFF');
    // Item dinonaktifkan DAN tautan BU-nya dilepas dari bu-a: serials.itemOptions tak memuatnya lagi, tetapi lookupMany
    // tetap mengembalikan qcForm selama BU saat ini serial terbaca pengguna.
    await env.DB.prepare("UPDATE items SET status = 'inactive' WHERE id = 'i-a1'").run();
    await env.DB.prepare("DELETE FROM item_business_units WHERE item_id = 'i-a1'").run();

    const [found] = await lookup(W, ['LK-OFF']);
    expect(found.qcForm).toMatchObject({
      formId,
      name: 'Form A',
      versionId,
      version: 1,
    });
    expect(found.qcForm.fields.map((f: QcFormField) => f.key)).toEqual(['a', 's']);
  });

  test('tidak mengembalikan qcForm bila form nonaktif atau BU saat ini serial tak terbaca pengguna', async () => {
    const id = await record('LK-GATE');
    await env.DB.batch(
      moveBuStatements(env, {
        serialId: id,
        fromBuId: 'bu-a',
        toBuId: 'bu-b',
        now: '2026-11-13T00:00:00.000Z',
      }),
    );
    // W tidak boleh membaca BU B -> qcForm tidak boleh bocor.
    const hidden = (await lookup(W, ['LK-GATE']))[0];
    expect('qcForm' in hidden).toBe(false);
    // BOTH boleh membaca BU B -> qcForm muncul.
    const visible = (await lookup(BOTH, ['LK-GATE']))[0];
    expect(visible.qcForm?.formId).toBe(formId);

    // Nonaktifkan form -> qcForm hilang untuk semua pembaca.
    await setQcFormStatus(env, { id: formId, status: 'inactive' }, await admin());
    const afterOff = (await lookup(BOTH, ['LK-GATE']))[0];
    expect('qcForm' in afterOff).toBe(false);
  });
});
