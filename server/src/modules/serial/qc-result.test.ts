// Hasil Form QC pada Catat dan cek ulang (Task 5 rencana form QC custom).
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { app } from '@server/app';
import { loadUserContext } from '@server/modules/access/context';
import { removeQcForm, saveQcForm, setQcFormStatus } from '@server/modules/qcform/service';
import { restCall } from '@server-test/rest-call';
import { jsonOf, restClient } from '@server-test/rest-client';
import { SERIAL_USERS, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';
import { signReportTokenV2 } from './public-link';
import { findQcResult, loadQcResultView } from './qc-pdf/repo';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
const W = SERIAL_USERS.writer;
const call = async (id: string, input: unknown, email: string = W): Promise<CallOut> =>
  (await restCall(env, email, id, input)) as CallOut;

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
async function uploadReportPhoto(email: string = W, marker = 1): Promise<string> {
  const bytes = new Uint8Array(24);
  bytes.set(PNG_HEAD, 0);
  bytes.set([0, 0, 0, 2, 0, 0, 0, 2], 16); // dimensi IHDR terbaca server
  bytes[8] = marker;
  const response = await restClient(env).post('/files?width=2&height=2', {
    email,
    raw: bytes,
    headers: { 'content-type': 'image/png' },
  });
  expect(response.status).toBe(201);
  return (await jsonOf(response)).id as string;
}

async function seedDraftProof(id: string, email: string = W): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO serial_proof_photos (id, state, created_by, created_at, mime, width, height, size, staged_name, updated_at) VALUES (?, 'draft', ?, '2026-11-14T03:00:00.000Z', 'image/jpeg', 10, 10, 100, 'x.jpg', '2026-11-14T03:00:00.000Z')",
  )
    .bind(id, email)
    .run();
}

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

  test('versi milik form lain aktif atau tak dikenal = invalid', async () => {
    const [r] = await save([row({ qcForm: qc('tidak-ada') })]);
    expect(r.result).toBe('invalid');
    const other = await saveQcForm(
      env,
      {
        name: 'Form Lain Aktif',
        description: '',
        fields: [field('a', { required: true })],
        itemIds: [],
      },
      await admin(),
    );
    const [cross] = await save([row({ serial: 'QC-CROSS', qcForm: qc(other.versionId) })]);
    expect(cross.result).toBe('invalid');
    expect(await resultRows()).toHaveLength(0);
  });

  test('S1: Tipe berform A aktif menolak versi form B nonaktif/terhapus; Tipe tanpa form tetap menerima versi form B nonaktif (draf basi)', async () => {
    const user = await admin();
    const formB = await saveQcForm(
      env,
      {
        name: 'Form B Cadangan',
        description: '',
        fields: [field('a', { required: true })],
        itemIds: [],
      },
      user,
    );
    await setQcFormStatus(env, { id: formB.id, status: 'inactive' }, user);

    // Tipe i-a1 tertaut form A aktif: versi form B nonaktif HARUS ditolak.
    const [inactiveCross] = await save([
      row({ serial: 'S1-INACT', itemId: 'i-a1', qcForm: qc(formB.versionId) }),
    ]);
    expect(inactiveCross.result).toBe('invalid');
    expect(inactiveCross.message).toContain('Versi Form QC');
    expect(await resultRows()).toHaveLength(0);

    // Tipe i-a2 tanpa form aktif: versi form B nonaktif tetap diterima (draf basi, spek §8.7).
    const [staleDraft] = await save([
      row({ serial: 'S1-STALE', itemId: 'i-a2', qcForm: qc(formB.versionId) }),
    ]);
    expect(staleDraft.result).toBe('created');
    expect(await resultRows()).toHaveLength(1);

    // Hapus form B: Tipe i-a1 (masih tertaut form A aktif) tetap menolak versi form B terhapus.
    env.clock.advance(1000);
    await removeQcForm(env, { id: formB.id }, user);
    const [deletedCross] = await save([
      row({ serial: 'S1-DEL', itemId: 'i-a1', qcForm: qc(formB.versionId) }),
    ]);
    expect(deletedCross.result).toBe('invalid');
    expect(deletedCross.message).toContain('Versi Form QC');

    // Tipe i-a1 dengan versi form A tetap diterima.
    const [validA] = await save([row({ serial: 'S1-OK', itemId: 'i-a1', qcForm: qc(form.v1) })]);
    expect(validA.result).toBe('created');
    expect(await resultRows()).toHaveLength(2);
  });

  test('form nonaktif: tanpa qcForm diterima, dan dengan qcForm versi lama miliknya diterima', async () => {
    await setQcFormStatus(env, { id: form.formId, status: 'inactive' }, await admin());
    const [without] = await save([row({ serial: 'OFF-1' })]);
    expect(without.result).toBe('created');
    expect(await resultRows()).toHaveLength(0);

    const [withOld] = await save([row({ serial: 'OFF-2', qcForm: qc(form.v1) })]);
    expect(withOld.result).toBe('created');
    const saved = await resultRows();
    expect(saved).toHaveLength(1);
    expect(saved[0].form_id).toBe(form.formId);
    expect(saved[0].version_id).toBe(form.v1);
  });

  test('form dihapus: tanpa qcForm diterima, dan draft ber-qcForm versi lama form terhapus tetap diterima (spek §8.7)', async () => {
    await setQcFormStatus(env, { id: form.formId, status: 'inactive' }, await admin());
    env.clock.advance(1000);
    await removeQcForm(env, { id: form.formId }, await admin());

    const [without] = await save([row({ serial: 'DEL-1' })]);
    expect(without.result).toBe('created');
    expect(await resultRows()).toHaveLength(0);

    const [withOld] = await save([row({ serial: 'DEL-2', qcForm: qc(form.v1) })]);
    expect(withOld.result).toBe('created');
    const saved = await resultRows();
    expect(saved).toHaveLength(1);
    expect(saved[0].form_id).toBe(form.formId);
    expect(saved[0].version_id).toBe(form.v1);
  });

  test('jawaban multi duplikat atau key terlarang (__proto__) ditolak', async () => {
    const user = await admin();
    const withMulti = await saveQcForm(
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
        fields: [
          field('a', { required: true }),
          field('m', { type: 'multi', options: ['LAN1', 'LAN2'] }),
        ],
        itemIds: ['i-a1'],
      },
      user,
    );
    const [dupMulti] = await save([
      row({
        serial: 'MULTI-DUP',
        qcForm: qc(withMulti.versionId, { answers: { a: 'ok', m: ['LAN1', 'LAN1'] } }),
      }),
    ]);
    expect(dupMulti.result).toBe('invalid');
    const protoAnswers = JSON.parse('{"a":"ok","__proto__":"x"}');
    const [protoRes] = await save([
      row({
        serial: 'PROTO-1',
        qcForm: qc(withMulti.versionId, { answers: protoAnswers }),
      }),
    ]);
    expect(protoRes.result).toBe('invalid');
    expect(await resultRows()).toHaveLength(0);
  });

  test('fail tanpa failNote atau fail pada serial baru tanpa laporan = invalid (tidak lahir good)', async () => {
    const [bad] = await save([row({ qcForm: qc(form.v1, { verdict: 'fail' }) })]);
    expect(bad.result).toBe('invalid');
    const [noReport] = await save([
      row({
        serial: 'QC2',
        qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Port LAN 3 mati' }),
      }),
    ]);
    expect(noReport.result).toBe('invalid');
    expect(noReport.message).toContain('laporan');
    expect(await resultRows()).toHaveLength(0);
    const serial = await env.DB.prepare("SELECT id FROM serials WHERE serial = 'QC2'").first();
    expect(serial).toBeNull();
    const pdfJobs = (await env.DB.prepare("SELECT id FROM jobs WHERE kind = 'serial_qc_pdf'").all())
      .results;
    expect(pdfJobs).toHaveLength(0);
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
  test('cek ulang lolos membuat hasil kedua, hasil lama utuh, idempoten lewat clientId', async () => {
    const [first] = await save([row({ qcForm: qc(form.v1) })]);
    expect(first.result).toBe('created');
    const before = (await resultRows())[0];
    env.clock.advance(5000);
    const recheck = row({
      qcForm: qc(form.v1, { answers: { a: 'baru' }, verdict: 'pass' }),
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
    expect(fresh?.verdict).toBe('pass');
    expect(JSON.parse(fresh?.answers_json ?? '{}')).toEqual({ a: 'baru' });
    const event = await env.DB.prepare(
      "SELECT data_json FROM serial_events WHERE type = 'recheck'",
    ).first<{
      data_json: string;
    }>();
    expect(JSON.parse(event?.data_json ?? '{}').qcResultId).toBe(fresh?.id);
    const serial = await env.DB.prepare('SELECT status FROM serials WHERE id = ?')
      .bind(first.id)
      .first<{ status: string }>();
    expect(serial?.status).toBe('good');
  });

  test('S2: cek ulang serial yang sudah ada dengan verdict fail ditolak saveBatch (tidak tersimpan sebagai good)', async () => {
    const [first] = await save([row({ qcForm: qc(form.v1) })]);
    expect(first.result).toBe('created');
    env.clock.advance(5000);
    const [rejected] = await save([
      row({
        qcForm: qc(form.v1, { answers: { a: 'retak' }, verdict: 'fail', failNote: 'retak parah' }),
      }),
    ]);
    expect(rejected.result).toBe('invalid');
    expect(rejected.message).toContain('laporan');
    // Hanya hasil pertama yang ada; tidak ada kejadian recheck baru dan tidak ada job PDF kedua.
    expect(await resultRows()).toHaveLength(1);
    const rechecks = (
      await env.DB.prepare("SELECT id FROM serial_events WHERE type = 'recheck'").all()
    ).results;
    expect(rechecks).toHaveLength(0);
    const pdfJobs = (await env.DB.prepare("SELECT id FROM jobs WHERE kind = 'serial_qc_pdf'").all())
      .results;
    expect(pdfJobs).toHaveLength(1);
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

describe('serialReports.create: serial baru Tidak lolos + Form QC atomik', () => {
  test('membuat LP banyak unit + serial langsung reported + hasil Form QC + job PDF + stiker + foto bukti dalam satu batch', async () => {
    await env.DB.prepare(
      "UPDATE items SET proof_required = 1, proof_min = 1 WHERE id = 'i-a1'",
    ).run();
    const reportPhoto = await uploadReportPhoto(W, 11);
    await seedDraftProof('proof-f1', W);
    await seedDraftProof('proof-f2', W);
    const reportCid = crypto.randomUUID();
    const unit1Cid = cid();
    const unit2Cid = cid();

    // Naikkan form ke v2 agar juga memastikan versi lama (v1) diterima di jalur laporan.
    const user = await admin();
    await saveQcForm(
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

    const out = await call('serialReports.create', {
      clientId: reportCid,
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Batch pagi ditemukan 2 unit rusak',
      photoIds: [reportPhoto],
      units: [
        {
          kind: 'new',
          clientId: unit1Cid,
          serial: 'FAIL-1',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          testDate: '2026-11-13',
          sample: true,
          serialNote: 'Unit sampel',
          stickers: [{ stickerId: 's1', qty: 2 }],
          proofPhotoIds: ['proof-f1'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'goresan\u202e dalam\nbaris' }),
          unitNote: '',
          unitPhotoIds: [],
        },
        {
          kind: 'new',
          clientId: unit2Cid,
          serial: 'FAIL-2',
          itemId: 'i-a1',
          locationId: 'loc-jkt',
          testDate: '2026-11-14',
          sample: false,
          serialNote: '',
          stickers: [],
          proofPhotoIds: ['proof-f2'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Port LAN 3 mati' }),
          unitNote: 'Port LAN 3 mati',
          unitPhotoIds: [],
        },
      ],
    });

    expect(out.ok).toBe(true);
    const lp = out.data;
    expect(lp.number).toMatch(/^LP\/A\/2611-\d{4}$/);
    expect(lp.photoIds).toEqual([reportPhoto]);
    expect(lp.units).toHaveLength(2);
    expect(lp.units[0]).toMatchObject({
      serial: 'FAIL-1',
      status: 'reported',
      bornFromReport: true,
      unitNote: 'goresan dalam\nbaris',
    });
    expect(lp.units[1]).toMatchObject({
      serial: 'FAIL-2',
      status: 'reported',
      bornFromReport: true,
      unitNote: 'Port LAN 3 mati',
    });

    // Kedua serial lahir langsung `reported` dengan client_id, test_date, sample, dan note sesuai baris.
    const s1 = await env.DB.prepare(
      'SELECT id, client_id, status, test_date, sample, note, open_case_id FROM serials WHERE id = ?',
    )
      .bind(lp.units[0].serialId)
      .first<Json>();
    expect(s1).toMatchObject({
      client_id: unit1Cid,
      status: 'reported',
      test_date: '2026-11-13',
      sample: 1,
      note: 'Unit sampel',
      open_case_id: lp.units[0].caseId,
    });

    // Hasil Form QC dan job PDF terpasang ke kejadian `recorded` masing-masing.
    const results = await resultRows();
    expect(results).toHaveLength(2);
    const res1 = results.find((r) => r.serial_id === lp.units[0].serialId);
    expect(res1?.verdict).toBe('fail');
    expect(res1?.version_id).toBe(form.v1);
    expect(res1?.fail_note).toBe('goresan dalam\nbaris');
    expect(res1?.public_token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(res1?.pdf_state).toBe('pending');

    const recEvent = await env.DB.prepare(
      "SELECT id, data_json FROM serial_events WHERE serial_id = ? AND type = 'recorded'",
    )
      .bind(lp.units[0].serialId)
      .first<{ id: string; data_json: string }>();
    expect(res1?.event_id).toBe(recEvent?.id);
    expect(JSON.parse(recEvent?.data_json ?? '{}').qcResultId).toBe(res1?.id);

    const pdfJobs = (await env.DB.prepare("SELECT id FROM jobs WHERE kind = 'serial_qc_pdf'").all())
      .results;
    expect(pdfJobs).toHaveLength(2);

    // Stiker unit 1 tercatat dan stok terpotong di loc-sby.
    const stickerRow = await env.DB.prepare(
      "SELECT qty FROM serial_stickers WHERE serial_id = ? AND sticker_id = 's1'",
    )
      .bind(lp.units[0].serialId)
      .first<{ qty: number }>();
    expect(Number(stickerRow?.qty)).toBe(2);
    const stockRow = await env.DB.prepare(
      "SELECT qty FROM sticker_stock WHERE sticker_id = 's1' AND location_id = 'loc-sby'",
    ).first<{ qty: number }>();
    expect(Number(stockRow?.qty)).toBe(-2);

    // Foto bukti diklaim ke kejadian `recorded` dan job `serial_proof` terpasang.
    const proof1 = await env.DB.prepare(
      "SELECT state, serial_id, event_id FROM serial_proof_photos WHERE id = 'proof-f1'",
    ).first<Json>();
    expect(proof1).toMatchObject({
      state: 'queued',
      serial_id: lp.units[0].serialId,
      event_id: recEvent?.id,
    });
    const proofJobs = (
      await env.DB.prepare("SELECT id FROM jobs WHERE kind = 'serial_proof'").all()
    ).results;
    expect(proofJobs).toHaveLength(2);

    // Mengeluarkan FAIL-2 dari LP (unit lahir dari gagal QC) men-soft-delete serial, BUKAN menjadikannya `good`.
    const removed = await call('serialReports.removeUnits', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      occurredOn: '2026-11-14',
      reason: 'Salah pindai',
      serialIds: [lp.units[1].serialId],
    });
    expect(removed.ok).toBe(true);
    const s2After = await env.DB.prepare('SELECT status, deleted_at FROM serials WHERE id = ?')
      .bind(lp.units[1].serialId)
      .first<{ status: string; deleted_at: string }>();
    expect(s2After?.deleted_at).not.toBe('');
    expect(s2After?.status).toBe('reported');
  });

  test('idempoten lewat clientId: kiriman ulang (berurutan dan serentak) tidak menggandakan serial, laporan, hasil, stok, atau job', async () => {
    const payload = {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Uji idempoten',
      photoIds: [],
      units: [
        {
          kind: 'new',
          clientId: cid(),
          serial: 'IDEM-1',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          testDate: '2026-11-14',
          stickers: [{ stickerId: 's1', qty: 1 }],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Mati total' }),
          unitNote: 'Mati total',
          unitPhotoIds: [],
        },
      ],
    };

    const [a, b] = await Promise.all([
      call('serialReports.create', payload),
      call('serialReports.create', payload),
    ]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(a.data.id).toBe(b.data.id);

    const replay = await call('serialReports.create', payload);
    expect(replay.ok).toBe(true);
    expect(replay.data.id).toBe(a.data.id);

    // Pengguna lain memakai clientId yang sama ditolak CONFLICT.
    const otherUser = await call('serialReports.create', payload, SERIAL_USERS.both);
    expect(otherUser.ok).toBe(false);
    expect(otherUser.error.code).toBe('CONFLICT');

    expect((await env.DB.prepare('SELECT id FROM serials').all()).results).toHaveLength(1);
    expect((await env.DB.prepare('SELECT id FROM serial_reports').all()).results).toHaveLength(1);
    expect(await resultRows()).toHaveLength(1);
    expect(
      (await env.DB.prepare("SELECT id FROM jobs WHERE kind = 'serial_qc_pdf'").all()).results,
    ).toHaveLength(1);
    const stock = await env.DB.prepare(
      "SELECT qty FROM sticker_stock WHERE sticker_id = 's1' AND location_id = 'loc-sby'",
    ).first<{ qty: number }>();
    expect(Number(stock?.qty)).toBe(-1);
  });

  test('atomik: unit kedua gagal validasi membatalkan unit pertama (tak ada serial, LP, hasil, stok, atau klaim foto)', async () => {
    await seedDraftProof('proof-atom-1', W);
    const out = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Harus batal semua',
      photoIds: [],
      units: [
        {
          kind: 'new',
          clientId: cid(),
          serial: 'ATOM-1',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          testDate: '2026-11-14',
          stickers: [{ stickerId: 's1', qty: 1 }],
          proofPhotoIds: ['proof-atom-1'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Cacat 1' }),
          unitNote: 'Cacat 1',
          unitPhotoIds: [],
        },
        {
          kind: 'new',
          clientId: cid(),
          serial: 'ATOM-2',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          testDate: '2026-11-14',
          // Jawaban wajib `a` kosong -> gagal validasi Form QC.
          qcForm: qc(form.v1, { answers: {}, verdict: 'fail', failNote: 'Cacat 2' }),
          unitNote: 'Cacat 2',
          unitPhotoIds: [],
        },
      ],
    });
    expect(out.ok).toBe(false);
    expect(out.error.code).toBe('VALIDATION');
    expect((await env.DB.prepare('SELECT id FROM serials').all()).results).toHaveLength(0);
    expect((await env.DB.prepare('SELECT id FROM serial_reports').all()).results).toHaveLength(0);
    expect(await resultRows()).toHaveLength(0);
    expect((await env.DB.prepare('SELECT id FROM jobs').all()).results).toHaveLength(0);
    const proof = await env.DB.prepare(
      "SELECT state FROM serial_proof_photos WHERE id = 'proof-atom-1'",
    ).first<{ state: string }>();
    expect(proof?.state).toBe('draft');
  });

  test('pair + hak akses BU + validasi proofMin dan testDate pada serialReports.create', async () => {
    await env.DB.prepare(
      "UPDATE items SET serial_count = 2, proof_required = 1, proof_min = 1 WHERE id = 'i-a1'",
    ).run();

    // Tanpa hak edit di BU target -> FORBIDDEN.
    const forbidden = await call(
      'serialReports.create',
      {
        clientId: crypto.randomUUID(),
        buId: 'bu-a',
        openedOn: '2026-11-14',
        note: 'Tak berhak',
        photoIds: [],
        units: [
          {
            kind: 'new',
            serial: 'P-1',
            serial2: 'P-2',
            itemId: 'i-a1',
            locationId: 'loc-sby',
            qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Rusak' }),
            unitNote: 'Rusak',
            unitPhotoIds: [],
          },
        ],
      },
      SERIAL_USERS.viewer,
    );
    expect(forbidden.ok).toBe(false);
    expect(forbidden.error.code).toBe('FORBIDDEN');

    // Kurang foto bukti wajib -> VALIDATION.
    const noProof = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Tanpa foto',
      photoIds: [],
      units: [
        {
          kind: 'new',
          serial: 'P-1',
          serial2: 'P-2',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Rusak' }),
          unitNote: 'Rusak',
          unitPhotoIds: [],
        },
      ],
    });
    expect(noProof.ok).toBe(false);
    expect(noProof.error.code).toBe('VALIDATION');

    // Tanggal laporan sebelum tanggal uji -> VALIDATION.
    await seedDraftProof('proof-pair', W);
    const earlyReport = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-12',
      note: 'Mundur',
      photoIds: [],
      units: [
        {
          kind: 'new',
          serial: 'P-1',
          serial2: 'P-2',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          testDate: '2026-11-13',
          proofPhotoIds: ['proof-pair'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Rusak' }),
          unitNote: 'Rusak',
          unitPhotoIds: [],
        },
      ],
    });
    expect(earlyReport.ok).toBe(false);
    expect(earlyReport.error.code).toBe('VALIDATION');

    // Pair lengkap dengan foto bukti -> satu serial, satu hasil, satu PDF job.
    const pairOk = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Pair gagal QC',
      photoIds: [],
      units: [
        {
          kind: 'new',
          clientId: cid(),
          serial: 'P-1',
          serial2: 'P-2',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          testDate: '2026-11-14',
          proofPhotoIds: ['proof-pair'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Layar mati' }),
          unitNote: 'Layar mati',
          unitPhotoIds: [],
        },
      ],
    });
    expect(pairOk.ok).toBe(true);
    expect(pairOk.data.units[0]).toMatchObject({
      serial: 'P-1',
      serial2: 'P-2',
      status: 'reported',
    });
    expect(await resultRows()).toHaveLength(1);
    expect(
      (await env.DB.prepare("SELECT id FROM jobs WHERE kind = 'serial_qc_pdf'").all()).results,
    ).toHaveLength(1);
  });
});

describe('S2: serialReports.create unit existing + Form QC atomik', () => {
  test('unit existing dengan qcForm fail: LP + status reported + hasil QC baru + job PDF + foto bukti atomik & idempoten', async () => {
    await env.DB.prepare(
      "UPDATE items SET proof_required = 1, proof_min = 1 WHERE id = 'i-a1'",
    ).run();
    await seedDraftProof('proof-init', W);
    const [first] = await save([
      row({ serial: 'EX-FAIL-1', proofPhotoIds: ['proof-init'], qcForm: qc(form.v1) }),
    ]);
    expect(first.result).toBe('created');
    env.clock.advance(5000);

    await seedDraftProof('proof-recheck-fail', W);
    const reportCid = crypto.randomUUID();
    const payload = {
      clientId: reportCid,
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Cek ulang ditemukan rusak',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: first.id,
          serial: 'EX-FAIL-1',
          proofPhotoIds: ['proof-recheck-fail'],
          qcForm: qc(form.v1, {
            answers: { a: 'casing retak' },
            verdict: 'fail',
            failNote: 'Casing retak setelah uji',
          }),
          unitNote: '',
          unitPhotoIds: [],
        },
      ],
    };

    const created = await call('serialReports.create', payload);
    expect(created.ok).toBe(true);
    expect(created.data.units[0]).toMatchObject({
      serialId: first.id,
      serial: 'EX-FAIL-1',
      status: 'reported',
      unitNote: 'Casing retak setelah uji',
    });

    // Hasil QC kedua + job PDF kedua menempel pada kejadian `report_failure`.
    const results = await resultRows();
    expect(results).toHaveLength(2);
    const secondResult = results.find((r) => r.verdict === 'fail');
    expect(secondResult).toBeDefined();
    expect(secondResult?.fail_note).toBe('Casing retak setelah uji');
    const reportEvent = await env.DB.prepare(
      "SELECT id, data_json FROM serial_events WHERE serial_id = ? AND type = 'report_failure'",
    )
      .bind(first.id)
      .first<{ id: string; data_json: string }>();
    expect(secondResult?.event_id).toBe(reportEvent?.id);
    expect(JSON.parse(reportEvent?.data_json ?? '{}').qcResultId).toBe(secondResult?.id);
    expect(
      (await env.DB.prepare("SELECT id FROM jobs WHERE kind = 'serial_qc_pdf'").all()).results,
    ).toHaveLength(2);
    const proofRow = await env.DB.prepare(
      "SELECT state, event_id FROM serial_proof_photos WHERE id = 'proof-recheck-fail'",
    ).first<{ state: string; event_id: string }>();
    expect(proofRow).toEqual({ state: 'queued', event_id: reportEvent?.id ?? '' });

    // Idempoten lewat clientId: kiriman ulang tidak menggandakan hasil atau job PDF.
    const replay = await call('serialReports.create', payload);
    expect(replay.ok).toBe(true);
    expect(replay.data.id).toBe(created.data.id);
    expect(await resultRows()).toHaveLength(2);
    expect(
      (await env.DB.prepare("SELECT id FROM jobs WHERE kind = 'serial_qc_pdf'").all()).results,
    ).toHaveLength(2);
  });

  test('unit existing: verdict pass ditolak, hak akses tetap diperiksa, gagal atomik membatalkan seluruh batch, dan tanpa qcForm tetap boleh', async () => {
    const [s1] = await save([row({ serial: 'EX-V1', qcForm: qc(form.v1) })]);
    const [s2] = await save([row({ serial: 'EX-V2', qcForm: qc(form.v1) })]);
    expect(s1.result).toBe('created');
    expect(s2.result).toBe('created');

    // Verdict pass ditolak.
    const badVerdict = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Verdict salah',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: s1.id,
          serial: 'EX-V1',
          qcForm: qc(form.v1, { verdict: 'pass' }),
          unitNote: 'x',
          unitPhotoIds: [],
        },
      ],
    });
    expect(badVerdict.ok).toBe(false);
    expect(badVerdict.error.code).toBe('VALIDATION');

    // Tanpa hak tulis BU -> FORBIDDEN.
    const forbidden = await call(
      'serialReports.create',
      {
        clientId: crypto.randomUUID(),
        buId: 'bu-a',
        openedOn: '2026-11-14',
        note: 'Tak berhak',
        photoIds: [],
        units: [
          {
            kind: 'existing',
            serialId: s1.id,
            serial: 'EX-V1',
            qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Rusak' }),
            unitNote: 'Rusak',
            unitPhotoIds: [],
          },
        ],
      },
      SERIAL_USERS.viewer,
    );
    expect(forbidden.ok).toBe(false);
    expect(forbidden.error.code).toBe('FORBIDDEN');

    // Atomik: unit ke-2 gagal validasi qcForm -> unit ke-1 tetap good dan tak ada hasil baru.
    const atomicFail = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Atomik batal',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: s1.id,
          serial: 'EX-V1',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Cacat 1' }),
          unitNote: 'Cacat 1',
          unitPhotoIds: [],
        },
        {
          kind: 'existing',
          serialId: s2.id,
          serial: 'EX-V2',
          qcForm: qc(form.v1, { answers: {}, verdict: 'fail', failNote: 'Cacat 2' }),
          unitNote: 'Cacat 2',
          unitPhotoIds: [],
        },
      ],
    });
    expect(atomicFail.ok).toBe(false);
    expect(atomicFail.error.code).toBe('VALIDATION');
    expect(await resultRows()).toHaveLength(2);
    const s1Status = await env.DB.prepare('SELECT status FROM serials WHERE id = ?')
      .bind(s1.id)
      .first<{ status: string }>();
    expect(s1Status?.status).toBe('good');

    // Lapor Rusak biasa untuk unit existing TANPA qcForm tetap diizinkan.
    const plainReport = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Lapor tanpa form',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: s2.id,
          serial: 'EX-V2',
          unitNote: 'Rusak biasa',
          unitPhotoIds: [],
        },
      ],
    });
    expect(plainReport.ok).toBe(true);
    expect(plainReport.data.units[0].status).toBe('reported');
    expect(await resultRows()).toHaveLength(2);
  });

  test('F3: unit existing membawa locationId, stickerIds (+1 & potong stok lokasi baru), note, cap foto, dan lokasi PDF/publik', async () => {
    await env.DB.prepare(
      "UPDATE items SET proof_required = 1, proof_min = 1 WHERE id = 'i-a1'",
    ).run();
    await env.DB.prepare(
      "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 10, ''), ('s1', 'loc-jkt', 8, ''), ('s2', 'loc-jkt', 5, '')",
    ).run();
    await seedDraftProof('proof-f3-init', W);
    const [first] = await save([
      row({
        serial: 'EX-F3-1',
        locationId: 'loc-sby',
        stickers: [{ stickerId: 's1', qty: 1 }],
        proofPhotoIds: ['proof-f3-init'],
        qcForm: qc(form.v1),
      }),
    ]);
    expect(first.result).toBe('created');
    env.clock.advance(5000);

    // Lokasi tak aktif/tak dikenal ditolak.
    await seedDraftProof('proof-f3-fail', W);
    const badLoc = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Lokasi salah',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: first.id,
          serial: 'EX-F3-1',
          locationId: 'loc-ghost',
          stickerIds: ['s1'],
          proofPhotoIds: ['proof-f3-fail'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Mati total' }),
          unitNote: 'Mati total',
          unitPhotoIds: [],
        },
      ],
    });
    expect(badLoc.ok).toBe(false);
    expect(badLoc.error.code).toBe('VALIDATION');

    // Stiker nonaktif ditolak dan tidak memotong stok atau mengubah lokasi.
    await env.DB.prepare("UPDATE stickers SET status = 'inactive' WHERE id = 's2'").run();
    const badSticker = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Stiker nonaktif',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: first.id,
          serial: 'EX-F3-1',
          locationId: 'loc-jkt',
          stickerIds: ['s2'],
          proofPhotoIds: ['proof-f3-fail'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Mati total' }),
          unitNote: 'Mati total',
          unitPhotoIds: [],
        },
      ],
    });
    expect(badSticker.ok).toBe(false);
    expect(badSticker.error.code).toBe('VALIDATION');
    const stockBefore = await env.DB.prepare(
      "SELECT qty FROM sticker_stock WHERE sticker_id = 's1' AND location_id = 'loc-jkt'",
    ).first<{ qty: number }>();
    expect(stockBefore?.qty).toBe(8);

    // Kiriman sah: lokasi pindah ke loc-jkt, stiker s1 +1 (1 -> 2), stok dipotong di loc-jkt (8 -> 7), catatan tersimpan.
    const created = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Laporan cek ulang gagal di Jakarta',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: first.id,
          serial: 'EX-F3-1',
          locationId: 'loc-jkt',
          stickerIds: ['s1'],
          note: 'Cek ulang di meja B',
          proofPhotoIds: ['proof-f3-fail'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'LCD bergaris' }),
          unitNote: 'LCD bergaris',
          unitPhotoIds: [],
        },
      ],
    });
    expect(created.ok).toBe(true);

    // Serial berpindah ke loc-jkt, status reported, asal kasus = loc-jkt.
    const serialRow = await env.DB.prepare(
      'SELECT status, location_id, bu_id FROM serials WHERE id = ?',
    )
      .bind(first.id)
      .first<{ status: string; location_id: string; bu_id: string }>();
    expect(serialRow).toEqual({ status: 'reported', location_id: 'loc-jkt', bu_id: 'bu-a' });
    const caseRow = await env.DB.prepare(
      'SELECT origin_location_id FROM serial_cases WHERE serial_id = ?',
    )
      .bind(first.id)
      .first<{ origin_location_id: string }>();
    expect(caseRow?.origin_location_id).toBe('loc-jkt');

    // Stiker s1 bertambah 1 (1 -> 2) dan stok terpotong 1 di loc-jkt (bukan loc-sby yang tetap 9).
    const ss = await env.DB.prepare(
      "SELECT qty FROM serial_stickers WHERE serial_id = ? AND sticker_id = 's1'",
    )
      .bind(first.id)
      .first<{ qty: number }>();
    expect(ss?.qty).toBe(2);
    const jktStock = await env.DB.prepare(
      "SELECT qty FROM sticker_stock WHERE sticker_id = 's1' AND location_id = 'loc-jkt'",
    ).first<{ qty: number }>();
    const sbyStock = await env.DB.prepare(
      "SELECT qty FROM sticker_stock WHERE sticker_id = 's1' AND location_id = 'loc-sby'",
    ).first<{ qty: number }>();
    expect(jktStock?.qty).toBe(7);
    expect(sbyStock?.qty).toBe(9);

    // Kejadian report_failure mencatat perubahan lokasi + stiker, data lokasi/stiker, dan catatan baris di `data.note` (G5: TIDAK di `message` publik).
    const ev = await env.DB.prepare(
      "SELECT message, changes_json, data_json FROM serial_events WHERE serial_id = ? AND type = 'report_failure'",
    )
      .bind(first.id)
      .first<{ message: string; changes_json: string; data_json: string }>();
    expect(ev?.message).toBe('LCD bergaris');
    expect(ev?.message).not.toContain('Cek ulang di meja B');
    const changes = JSON.parse(ev?.changes_json ?? '[]') as { field: string }[];
    expect(changes.map((c) => c.field)).toEqual(['status', 'location', 'stickers']);
    const data = JSON.parse(ev?.data_json ?? '{}');
    expect(data).toMatchObject({
      note: 'Cek ulang di meja B',
      locationId: 'loc-jkt',
      locationName: 'Jakarta',
      stickers: [{ stickerId: 's1', name: 'Segel A', qtyFrom: 1, qtyTo: 2 }],
    });

    // G5: catatan internal (`note`) tampil di linimasa internal `serialReports.get`, tetapi TIDAK pernah bocor ke halaman publik laporan.
    const internalTl = created.data.timeline.find((item: Json) => item.type === 'report_failure');
    expect(internalTl?.units[0]?.message).toContain('Cek ulang di meja B');
    const pubToken = await signReportTokenV2(env.SESSION_SECRET, created.data.id as string);
    const pubRes = await app.request(
      `https://qc.test/api/public/serial-reports/${pubToken}`,
      {},
      { ...env, clientIp: '198.51.100.42' },
    );
    expect(pubRes.status).toBe(200);
    const pubText = await pubRes.text();
    expect(pubText).toContain('LCD bergaris');
    expect(pubText).not.toContain('Cek ulang di meja B');

    // Cap foto bukti memakai lokasi baru (Jakarta), bukan lokasi lama (Surabaya).
    const proof = await env.DB.prepare(
      "SELECT snapshot_json FROM serial_proof_photos WHERE id = 'proof-f3-fail'",
    ).first<{ snapshot_json: string }>();
    expect(JSON.parse(proof?.snapshot_json ?? '{}').locationName).toBe('Jakarta');

    // View hasil QC (PDF & halaman publik) memakai lokasi baru (Jakarta).
    const rec = await findQcResult(env.DB, data.qcResultId as string);
    expect(rec).not.toBeNull();
    const view = rec ? await loadQcResultView(env, rec) : null;
    expect(view?.locationLabel).toBe('Jakarta');
  });

  test('F4: replay clientId sama dengan serial/unit berbeda ditolak CONFLICT generik (bukan sukses palsu)', async () => {
    const reportCid = crypto.randomUUID();
    const firstPayload = {
      clientId: reportCid,
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Laporan awal',
      photoIds: [],
      units: [
        {
          kind: 'new',
          clientId: cid(),
          serial: 'F4-UNIT-A',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          testDate: '2026-11-14',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Gagal A' }),
          unitNote: 'Gagal A',
          unitPhotoIds: [],
        },
      ],
    };
    const created = await call('serialReports.create', firstPayload);
    expect(created.ok).toBe(true);

    // Replay identik tetap sukses dan mengembalikan laporan yang sama.
    const sameReplay = await call('serialReports.create', firstPayload);
    expect(sameReplay.ok).toBe(true);
    expect(sameReplay.data.id).toBe(created.data.id);

    // clientId sama tetapi serial diganti -> CONFLICT generik (tidak dianggap sukses).
    const diffSerial = await call('serialReports.create', {
      ...firstPayload,
      units: [
        {
          ...firstPayload.units[0],
          serial: 'F4-UNIT-B',
        },
      ],
    });
    expect(diffSerial.ok).toBe(false);
    expect(diffSerial.error.code).toBe('CONFLICT');

    // clientId sama tetapi jumlah unit berbeda -> CONFLICT generik.
    const diffCount = await call('serialReports.create', {
      ...firstPayload,
      units: [
        firstPayload.units[0],
        {
          kind: 'new',
          clientId: cid(),
          serial: 'F4-UNIT-C',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          testDate: '2026-11-14',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Gagal C' }),
          unitNote: 'Gagal C',
          unitPhotoIds: [],
        },
      ],
    });
    expect(diffCount.ok).toBe(false);
    expect(diffCount.error.code).toBe('CONFLICT');

    // Pastikan F4-UNIT-B dan F4-UNIT-C tidak pernah dibuat.
    const extras = (
      await env.DB.prepare(
        "SELECT serial FROM serials WHERE serial IN ('F4-UNIT-B', 'F4-UNIT-C')",
      ).all()
    ).results;
    expect(extras).toHaveLength(0);
  });

  test('G2: unit existing membawa testDate -> occurred_on kejadian & tanggal PDF/publik memakai testDate (bukan openedOn); tanpa testDate memakai openedOn', async () => {
    const [first] = await save([
      row({ serial: 'G2-EX-1', testDate: '2026-11-01', qcForm: qc(form.v1) }),
    ]);
    const [second] = await save([
      row({ serial: 'G2-EX-2', testDate: '2026-11-01', qcForm: qc(form.v1) }),
    ]);
    expect(first.result).toBe('created');
    expect(second.result).toBe('created');
    env.clock.advance(5000);

    // Tanggal uji masa depan ditolak VALIDATION pada field `units`.
    const futureDate = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Tanggal masa depan',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: first.id,
          serial: 'G2-EX-1',
          testDate: '2026-11-15',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Rusak' }),
          unitNote: 'Rusak',
          unitPhotoIds: [],
        },
      ],
    });
    expect(futureDate.ok).toBe(false);
    expect(futureDate.error.code).toBe('VALIDATION');
    expect(futureDate.error.fields.units).toContain('G2-EX-1');

    // Tanggal laporan (openedOn) sebelum testDate unit ditolak VALIDATION pada `occurredOn`.
    const earlyOpen = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-10',
      note: 'Tanggal laporan terlalu awal',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: first.id,
          serial: 'G2-EX-1',
          testDate: '2026-11-12',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Rusak' }),
          unitNote: 'Rusak',
          unitPhotoIds: [],
        },
      ],
    });
    expect(earlyOpen.ok).toBe(false);
    expect(earlyOpen.error.code).toBe('VALIDATION');
    expect(earlyOpen.error.fields.occurredOn).toContain('G2-EX-1');

    // Sah: unit 1 kirim testDate 2026-11-12 (< openedOn 2026-11-14); unit 2 tanpa testDate (jatuh ke openedOn 2026-11-14).
    const created = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Laporan uji tanggal',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: first.id,
          serial: 'G2-EX-1',
          testDate: '2026-11-12',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Gagal 12 Nov' }),
          unitNote: 'Gagal 12 Nov',
          unitPhotoIds: [],
        },
        {
          kind: 'existing',
          serialId: second.id,
          serial: 'G2-EX-2',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Gagal tanpa testDate' }),
          unitNote: 'Gagal tanpa testDate',
          unitPhotoIds: [],
        },
      ],
    });
    expect(created.ok).toBe(true);
    expect(created.data.openedOn).toBe('2026-11-14');

    const ev1 = await env.DB.prepare(
      "SELECT occurred_on, data_json FROM serial_events WHERE serial_id = ? AND type = 'report_failure'",
    )
      .bind(first.id)
      .first<{ occurred_on: string; data_json: string }>();
    expect(ev1?.occurred_on).toBe('2026-11-12');
    const rec1 = await findQcResult(
      env.DB,
      JSON.parse(ev1?.data_json ?? '{}').qcResultId as string,
    );
    expect((rec1 ? await loadQcResultView(env, rec1) : null)?.testDate).toBe('2026-11-12');

    const ev2 = await env.DB.prepare(
      "SELECT occurred_on, data_json FROM serial_events WHERE serial_id = ? AND type = 'report_failure'",
    )
      .bind(second.id)
      .first<{ occurred_on: string; data_json: string }>();
    expect(ev2?.occurred_on).toBe('2026-11-14');
    const rec2 = await findQcResult(
      env.DB,
      JSON.parse(ev2?.data_json ?? '{}').qcResultId as string,
    );
    expect((rec2 ? await loadQcResultView(env, rec2) : null)?.testDate).toBe('2026-11-14');
  });

  test('G3: replay serialReports.create tetap sukses setelah addUnits, removeUnits, ganti nomor (serials.update), serial dihapus lunak, dan pair', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a2'").run();
    const reportCid = crypto.randomUUID();
    const u1Cid = cid();
    const pairCid = cid();
    const createPayload = {
      clientId: reportCid,
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Laporan uji replay G3',
      photoIds: [],
      units: [
        {
          kind: 'new' as const,
          clientId: u1Cid,
          serial: 'G3-A1',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          testDate: '2026-11-14',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Gagal 1' }),
          unitNote: 'Gagal 1',
          unitPhotoIds: [],
        },
        {
          kind: 'new' as const,
          clientId: pairCid,
          serial: 'G3-P1',
          serial2: 'G3-P2',
          itemId: 'i-a2',
          locationId: 'loc-sby',
          testDate: '2026-11-14',
          unitNote: 'Pair rusak',
          unitPhotoIds: [],
        },
      ],
    };
    const created = await call('serialReports.create', createPayload);
    expect(created.ok).toBe(true);
    const lpId = created.data.id as string;
    const u1Id = created.data.units.find((u: Json) => u.serial === 'G3-A1').serialId as string;
    const pairId = created.data.units.find((u: Json) => u.serial === 'G3-P1').serialId as string;

    // 1. Setelah addUnits (himpunan tersimpan lebih besar dari permintaan awal) -> replay tetap sukses.
    const added = await call('serialReports.addUnits', {
      id: lpId,
      clientId: crypto.randomUUID(),
      occurredOn: '2026-11-14',
      note: 'Tambah unit',
      units: [
        {
          kind: 'new',
          serial: 'G3-EXTRA',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Susulan' }),
          unitNote: 'Susulan',
          unitPhotoIds: [],
        },
      ],
    });
    expect(added.ok).toBe(true);
    const afterAdd = await call('serialReports.create', createPayload);
    expect(afterAdd.ok).toBe(true);
    expect(afterAdd.data.id).toBe(lpId);

    // 2. Setelah ganti nomor lewat `serials.update` (tunggal G3-A1 -> G3-A1-NEW dan pair G3-P2 -> G3-P2-NEW) -> replay tetap sukses!
    const u1Detail = await call('serials.get', { id: u1Id });
    const upd1 = await call('serials.update', {
      id: u1Id,
      expectedUpdatedAt: u1Detail.data.serial.updatedAt,
      serial: 'G3-A1-NEW',
      itemId: 'i-a1',
      testDate: '2026-11-14',
      sample: false,
      note: '',
      locationId: 'loc-sby',
    });
    expect(upd1.ok).toBe(true);

    const pairDetail = await call('serials.get', { id: pairId });
    const updPair = await call('serials.update', {
      id: pairId,
      expectedUpdatedAt: pairDetail.data.serial.updatedAt,
      serial: 'G3-P1',
      serial2: 'G3-P2-NEW',
      itemId: 'i-a2',
      testDate: '2026-11-14',
      sample: false,
      note: '',
      locationId: 'loc-sby',
    });
    expect(updPair.ok).toBe(true);

    const afterRename = await call('serialReports.create', createPayload);
    expect(afterRename.ok).toBe(true);
    expect(afterRename.data.id).toBe(lpId);

    // 3. Setelah unit dikeluarkan (removeUnits soft-delete unit bornFromReport) -> replay tetap sukses!
    const removed = await call('serialReports.removeUnits', {
      id: lpId,
      clientId: crypto.randomUUID(),
      occurredOn: '2026-11-14',
      reason: 'Keluarkan pair',
      serialIds: [pairId],
    });
    expect(removed.ok).toBe(true);
    const afterRemoveUnit = await call('serialReports.create', createPayload);
    expect(afterRemoveUnit.ok).toBe(true);
    expect(afterRemoveUnit.data.id).toBe(lpId);

    // 4. Setelah serial ditutup dan dihapus lunak manual (`serials.remove`) -> replay tetap sukses!
    const closedU1 = await call('serialReports.actBatch', {
      id: lpId,
      clientId: crypto.randomUUID(),
      action: 'recheck_pass',
      occurredOn: '2026-11-14',
      message: 'Lolos',
      rows: [
        {
          serialId: u1Id,
          qcForm: qc(form.v1, { verdict: 'pass' }),
        },
      ],
    });
    expect(closedU1.ok).toBe(true);
    const softDel = await call('serials.remove', { id: u1Id }, 'admin@gmail.com');
    expect(softDel.ok).toBe(true);
    const afterSoftDelete = await call('serialReports.create', createPayload);
    expect(afterSoftDelete.ok).toBe(true);
    expect(afterSoftDelete.data.id).toBe(lpId);

    // 5. Replay dengan serial berbeda (tak pernah dimiliki unit laporan ini) TETAP CONFLICT.
    const diffSerial = await call('serialReports.create', {
      ...createPayload,
      units: [
        {
          ...createPayload.units[0],
          serial: 'G3-ASING',
        },
      ],
    });
    expect(diffSerial.ok).toBe(false);
    expect(diffSerial.error.code).toBe('CONFLICT');
  });

  test('G9(a) & G10: galat foto -> field units, replay existing ber-stickerIds, stiker lintas BU ditolak, 2 unit existing berbagi stiker deprecated sisa 1, dan addUnits existing lengkap', async () => {
    await env.DB.prepare(
      "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 10, ''), ('s1', 'loc-jkt', 10, '')",
    ).run();
    // Stiker khusus BU B (tidak berlaku di BU A) dan stiker deprecated sisa 1 di loc-sby.
    await env.DB.prepare(
      "INSERT INTO stickers (id, type_id, name, alias, status, min_qty, created_at, updated_at, updated_by) VALUES ('st-bu-b', 't-bu', 'Stiker BU B', '', 'active', 0, '', '', ''), ('st-dep', 't-all', 'Stiker Lama', '', 'deprecated', 0, '', '', '')",
    ).run();
    await env.DB.prepare(
      "INSERT INTO sticker_business_units (sticker_id, bu_id) VALUES ('st-bu-b', 'bu-b')",
    ).run();
    await env.DB.prepare(
      "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('st-dep', 'loc-sby', 1, '')",
    ).run();

    const [ex1] = await save([row({ serial: 'G10-EX-1', qcForm: qc(form.v1) })]);
    const [ex2] = await save([row({ serial: 'G10-EX-2', qcForm: qc(form.v1) })]);
    const [ex3] = await save([row({ serial: 'G10-EX-3', qcForm: qc(form.v1) })]);
    const [ex4] = await save([row({ serial: 'G10-EX-4', qcForm: qc(form.v1) })]);
    expect([ex1.result, ex2.result, ex3.result, ex4.result]).toEqual([
      'created',
      'created',
      'created',
      'created',
    ]);
    env.clock.advance(5000);

    // 1. G9(a): galat `planProofAttach` (foto tidak ada/kedaluwarsa) pada unit baru dan existing -> field `units` dengan nomor baris & serial.
    const badProofNew = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Foto hilang baru',
      photoIds: [],
      units: [
        {
          kind: 'new',
          serial: 'G9-NEW-1',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          proofPhotoIds: ['pf-tidak-ada'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Rusak' }),
          unitNote: 'Rusak',
          unitPhotoIds: [],
        },
      ],
    });
    expect(badProofNew.ok).toBe(false);
    expect(badProofNew.error.code).toBe('VALIDATION');
    expect(badProofNew.error.fields.units).toContain('G9-NEW-1');
    expect(badProofNew.error.fields.proofPhotoIds).toBeUndefined();

    const badProofExisting = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Foto hilang existing',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: ex1.id,
          serial: 'G10-EX-1',
          proofPhotoIds: ['pf-tidak-ada'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Rusak' }),
          unitNote: 'Rusak',
          unitPhotoIds: [],
        },
      ],
    });
    expect(badProofExisting.ok).toBe(false);
    expect(badProofExisting.error.code).toBe('VALIDATION');
    expect(badProofExisting.error.fields.units).toContain('G10-EX-1');
    expect(badProofExisting.error.fields.proofPhotoIds).toBeUndefined();

    // 2. G10: stiker lintas BU pada unit existing ditolak (`VALIDATION` pada `units`).
    const crossBuSticker = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Stiker BU lain',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: ex1.id,
          serial: 'G10-EX-1',
          stickerIds: ['st-bu-b'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Rusak' }),
          unitNote: 'Rusak',
          unitPhotoIds: [],
        },
      ],
    });
    expect(crossBuSticker.ok).toBe(false);
    expect(crossBuSticker.error.code).toBe('VALIDATION');
    expect(crossBuSticker.error.fields.units).toContain('G10-EX-1');

    // 3. G10: replay clientId sama untuk unit existing ber-stickerIds -> stok hanya terpotong sekali.
    const replayPayload = {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Replay existing stiker',
      photoIds: [],
      units: [
        {
          kind: 'existing' as const,
          serialId: ex1.id,
          serial: 'G10-EX-1',
          stickerIds: ['s1'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Gagal 1' }),
          unitNote: 'Gagal 1',
          unitPhotoIds: [],
        },
      ],
    };
    const r1 = await call('serialReports.create', replayPayload);
    expect(r1.ok).toBe(true);
    const r2 = await call('serialReports.create', replayPayload);
    expect(r2.ok).toBe(true);
    expect(r2.data.id).toBe(r1.data.id);
    const s1AfterReplay = await env.DB.prepare(
      "SELECT qty FROM sticker_stock WHERE sticker_id = 's1' AND location_id = 'loc-sby'",
    ).first<{ qty: number }>();
    expect(Number(s1AfterReplay?.qty)).toBe(9);
    const ssEx1 = await env.DB.prepare(
      "SELECT qty FROM serial_stickers WHERE serial_id = ? AND sticker_id = 's1'",
    )
      .bind(ex1.id)
      .first<{ qty: number }>();
    expect(Number(ssEx1?.qty)).toBe(1);

    // 4. G10: dua unit existing satu laporan memakai stiker `deprecated` bersisa 1 (`deferInactivate` + `stickers_settled`).
    // Stiker `deprecated` hanya boleh ditempel bila SUDAH menempel di serial itu (bukan lagi 'berlaku' bagi item).
    await env.DB.prepare(
      'INSERT INTO serial_stickers (serial_id, sticker_id, qty) VALUES (?, ?, 1), (?, ?, 1)',
    )
      .bind(ex2.id, 'st-dep', ex3.id, 'st-dep')
      .run();
    const depReport = await call('serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'Dua unit berbagi stiker deprecated',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: ex2.id,
          serial: 'G10-EX-2',
          stickerIds: ['st-dep'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Cacat 2' }),
          unitNote: 'Cacat 2',
          unitPhotoIds: [],
        },
        {
          kind: 'existing',
          serialId: ex3.id,
          serial: 'G10-EX-3',
          stickerIds: ['st-dep'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Cacat 3' }),
          unitNote: 'Cacat 3',
          unitPhotoIds: [],
        },
      ],
    });
    expect(depReport.ok).toBe(true);
    const depStock = await env.DB.prepare(
      "SELECT qty FROM sticker_stock WHERE sticker_id = 'st-dep' AND location_id = 'loc-sby'",
    ).first<{ qty: number }>();
    expect(Number(depStock?.qty)).toBe(-1);
    const depStatus = await env.DB.prepare(
      "SELECT status FROM stickers WHERE id = 'st-dep'",
    ).first<{
      status: string;
    }>();
    expect(depStatus?.status).toBe('inactive');

    // 5. G10: `serialReports.addUnits` dengan unit existing membawa locationId/stickerIds/note/testDate + G9(a) foto tak dikenal -> field `units`.
    const addBadProof = await call('serialReports.addUnits', {
      id: r1.data.id,
      clientId: crypto.randomUUID(),
      occurredOn: '2026-11-14',
      note: 'Susulan foto hilang',
      units: [
        {
          kind: 'existing',
          serialId: ex4.id,
          serial: 'G10-EX-4',
          proofPhotoIds: ['pf-ghost'],
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Rusak 4' }),
          unitNote: 'Rusak 4',
          unitPhotoIds: [],
        },
      ],
    });
    expect(addBadProof.ok).toBe(false);
    expect(addBadProof.error.code).toBe('VALIDATION');
    expect(addBadProof.error.fields.units).toContain('G10-EX-4');

    const added = await call('serialReports.addUnits', {
      id: r1.data.id,
      clientId: crypto.randomUUID(),
      occurredOn: '2026-11-14',
      note: 'Tambah unit existing lengkap',
      units: [
        {
          kind: 'existing',
          serialId: ex4.id,
          serial: 'G10-EX-4',
          testDate: '2026-11-13',
          locationId: 'loc-jkt',
          stickerIds: ['s1'],
          note: 'Catatan internal susulan',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Konektor patah' }),
          unitNote: 'Konektor patah',
          unitPhotoIds: [],
        },
      ],
    });
    expect(added.ok).toBe(true);
    const ex4Row = await env.DB.prepare('SELECT location_id, status FROM serials WHERE id = ?')
      .bind(ex4.id)
      .first<{ location_id: string; status: string }>();
    expect(ex4Row).toEqual({ location_id: 'loc-jkt', status: 'reported' });
    const jktS1 = await env.DB.prepare(
      "SELECT qty FROM sticker_stock WHERE sticker_id = 's1' AND location_id = 'loc-jkt'",
    ).first<{ qty: number }>();
    expect(Number(jktS1?.qty)).toBe(9);
    const ex4Ev = await env.DB.prepare(
      "SELECT occurred_on, message, data_json FROM serial_events WHERE serial_id = ? AND type = 'report_failure'",
    )
      .bind(ex4.id)
      .first<{ occurred_on: string; message: string; data_json: string }>();
    expect(ex4Ev?.occurred_on).toBe('2026-11-13');
    expect(ex4Ev?.message).toBe('Konektor patah');
    expect(JSON.parse(ex4Ev?.data_json ?? '{}').note).toBe('Catatan internal susulan');
  });
});
