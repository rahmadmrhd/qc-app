// `serials.act` cek ulang untuk Tipe berform QC (Keputusan pemilik 2026-12-18 Butir D):
// wajib `qcForm` pada form aktif, konsistensi verdict dengan aksi/hasil, validasi via `resolveQcResult`,
// penulisan atomik `serial_qc_results` + job `serial_qc_pdf`, tautan `data.qcResultId`, anti-duplikasi kiriman ulang,
// foto bukti wajib bila Tipe wajib foto, dan regresi Tipe tanpa form.
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { loadUserContext } from '@server/modules/access/context';
import { saveQcForm, setQcFormStatus } from '@server/modules/qcform/service';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
const BOTH = SERIAL_USERS.both;
const AT = '2026-11-12T00:00:00.000Z';
const TODAY = '2026-11-12';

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

let form: { formId: string; v1: string; updatedAt: string };

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-12T03:00:00.000Z'));
  await seedSerialWorld(env);
  await env.DB.prepare(
    "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 10, ''), ('s2', 'loc-sby', 10, '')",
  ).run();
  const saved = await saveQcForm(
    env,
    {
      name: 'Form Cek Ulang',
      description: '',
      fields: [
        field('visual', { required: true, label: 'Kondisi fisik' }),
        field('port', { type: 'passfail', label: 'Port LAN' }),
      ],
      itemIds: ['i-a1'],
    },
    await admin(),
  );
  form = { formId: saved.id, v1: saved.versionId, updatedAt: saved.updatedAt };
});

const act = async (
  action: string,
  extra: Record<string, unknown> = {},
  options: { id?: string; at?: string; email?: string } = {},
): Promise<CallOut> =>
  (await restCall(env, options.email ?? BOTH, 'serials.act', {
    id: options.id ?? 'sn1',
    expectedUpdatedAt: options.at ?? AT,
    action,
    occurredOn: TODAY,
    message: '',
    ...extra,
  })) as CallOut;

const qc = (versionId: string, extra: Record<string, unknown> = {}) => ({
  versionId,
  answers: { visual: 'mulus', port: 'Lulus' },
  verdict: 'pass',
  failNote: '',
  ...extra,
});

const resultRows = async (serialId = 'sn1'): Promise<Json[]> =>
  (
    await env.DB.prepare(
      'SELECT * FROM serial_qc_results WHERE serial_id = ? ORDER BY created_at, id',
    )
      .bind(serialId)
      .all()
  ).results;

const pdfJobs = async (): Promise<Json[]> =>
  (await env.DB.prepare("SELECT * FROM jobs WHERE kind = 'serial_qc_pdf' ORDER BY id").all())
    .results;

const lastEvent = async (serialId = 'sn1') => {
  const row = await env.DB.prepare(
    'SELECT id, type, case_id, message, data_json FROM serial_events WHERE serial_id = ? ORDER BY seq DESC LIMIT 1',
  )
    .bind(serialId)
    .first<{ id: string; type: string; case_id: string; message: string; data_json: string }>();
  return row ? { ...row, data: JSON.parse(row.data_json) as Json } : null;
};

describe('serials.act: Tipe berform QC', () => {
  test('recheck, recheck_pass, dan recheck_fail tanpa qcForm ditolak VALIDATION "Isi Form QC dulu"', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'FQ-1', itemId: 'i-a1' });
    const r1 = await act('recheck', { result: 'pass' });
    expect(r1.error?.code).toBe('VALIDATION');
    expect(r1.error?.fields?.qcForm).toBe('Isi Form QC dulu');
    expect(await resultRows('sn1')).toHaveLength(0);
    expect(await pdfJobs()).toHaveLength(0);

    await seedSerial(env, {
      id: 'sn2',
      serial: 'FQ-2',
      itemId: 'i-a1',
      status: 'reported',
      openCase: { id: 'case-1', number: 'LP/A/2611-0001' },
    });
    const r2 = await act('recheck_pass', {}, { id: 'sn2' });
    expect(r2.error?.code).toBe('VALIDATION');
    expect(r2.error?.fields?.qcForm).toBe('Isi Form QC dulu');

    const r3 = await act('recheck_fail', { message: 'Masih rusak' }, { id: 'sn2' });
    expect(r3.error?.code).toBe('VALIDATION');
    expect(r3.error?.fields?.qcForm).toBe('Isi Form QC dulu');
    expect(await resultRows('sn2')).toHaveLength(0);
    expect(await pdfJobs()).toHaveLength(0);
  });

  test('recheck lolos dengan qcForm menulis hasil, job PDF, tautan data.qcResultId, dan mengembalikan qcResult', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'FQ-PASS', itemId: 'i-a1' });
    const out = await act('recheck', {
      result: 'pass',
      buId: 'bu-b',
      qcForm: qc(form.v1),
    });
    expect(out.ok).toBe(true);
    expect(out.data.buId).toBe('bu-b');
    expect(out.data.qcResult).toMatchObject({
      versionId: form.v1,
      formName: 'Form Cek Ulang',
      version: 1,
      verdict: 'pass',
      answers: { visual: 'mulus', port: 'Lulus' },
      pdfState: 'pending',
    });

    const results = await resultRows('sn1');
    expect(results).toHaveLength(1);
    const ev = await lastEvent('sn1');
    expect(ev?.type).toBe('recheck');
    expect(ev?.data.qcResultId).toBe(results[0].id);
    expect(ev?.data.bu).toEqual({ fromId: 'bu-a', fromCode: 'A', toId: 'bu-b', toCode: 'B' });
    expect(results[0].event_id).toBe(ev?.id);

    const jobs = await pdfJobs();
    expect(jobs).toHaveLength(1);
    expect(JSON.parse(jobs[0].input)).toEqual({ resultId: results[0].id });

    // Kiriman ulang dengan expectedUpdatedAt sama ditolak stale dan tidak menggandakan hasil/job.
    const replay = await act('recheck', {
      result: 'pass',
      buId: 'bu-b',
      qcForm: qc(form.v1),
    });
    expect(replay.ok).toBe(false);
    expect(replay.error?.code).toBe('CONFLICT');
    expect(await resultRows('sn1')).toHaveLength(1);
    expect(await pdfJobs()).toHaveLength(1);
  });

  test('recheck gagal pada serial Lolos membuka LP baru sekaligus menulis hasil QC fail dan job PDF atomik', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'FQ-FAIL', itemId: 'i-a1' });
    const out = await act('recheck', {
      result: 'fail',
      message: 'Port 2 mati',
      qcForm: qc(form.v1, {
        verdict: 'fail',
        failNote: 'Port 2 mati',
        answers: { visual: 'retak' },
      }),
    });
    expect(out.ok).toBe(true);
    expect(out.data.status).toBe('reported');
    expect(out.data.openCaseId).not.toBeNull();
    expect(out.data.qcResult).toMatchObject({
      verdict: 'fail',
      failNote: 'Port 2 mati',
      answers: { visual: 'retak' },
    });

    const results = await resultRows('sn1');
    expect(results).toHaveLength(1);
    expect(results[0].verdict).toBe('fail');
    expect(results[0].fail_note).toBe('Port 2 mati');
    const recheckEvent = await env.DB.prepare(
      "SELECT id, data_json FROM serial_events WHERE serial_id = 'sn1' AND type = 'recheck'",
    ).first<{ id: string; data_json: string }>();
    expect(results[0].event_id).toBe(recheckEvent?.id);
    expect(JSON.parse(recheckEvent?.data_json ?? '{}').qcResultId).toBe(results[0].id);
    expect(await pdfJobs()).toHaveLength(1);
  });

  test('recheck_pass (dari transit auto-receive + pindah BU) dan recheck_fail pada laporan aktif', async () => {
    await seedSerial(env, {
      id: 'sn1',
      serial: 'FQ-REP',
      itemId: 'i-a1',
      status: 'reported',
      openCase: { id: 'case-1', number: 'LP/A/2611-0001' },
    });
    // Cek ulang gagal dulu: laporan tetap terbuka, hasil pertama tercatat.
    const failed = await act('recheck_fail', {
      message: 'Masih ada noise',
      qcForm: qc(form.v1, { verdict: 'fail', failNote: 'Masih ada noise' }),
    });
    expect(failed.ok).toBe(true);
    expect(failed.data.status).toBe('reported');
    expect(await resultRows('sn1')).toHaveLength(1);

    // Cek ulang lolos + pindah BU: laporan ditutup, hasil kedua tercatat (hasil pertama tetap utuh).
    env.clock.advance(5000);
    const passed = await act(
      'recheck_pass',
      {
        message: 'Normal',
        buId: 'bu-b',
        qcForm: qc(form.v1, { answers: { visual: 'bagus', port: 'Lulus' } }),
      },
      { at: failed.data.updatedAt },
    );
    expect(passed.ok).toBe(true);
    expect(passed.data.status).toBe('good');
    expect(passed.data.buId).toBe('bu-b');
    expect(passed.data.openCaseId).toBeNull();
    const results = await resultRows('sn1');
    expect(results).toHaveLength(2);
    expect(results[0].verdict).toBe('fail');
    expect(results[1].verdict).toBe('pass');
    expect(await pdfJobs()).toHaveLength(2);
  });

  test('ketidakcocokan verdict dengan aksi/hasil ditolak VALIDATION tanpa efek', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'FQ-MIS1', itemId: 'i-a1' });
    const passWithFail = await act('recheck', {
      result: 'pass',
      qcForm: qc(form.v1, { verdict: 'fail', failNote: 'x' }),
    });
    expect(passWithFail.error?.code).toBe('VALIDATION');
    expect(passWithFail.error?.fields?.qcForm).toBeTruthy();

    const failWithPass = await act('recheck', {
      result: 'fail',
      message: 'gagal',
      qcForm: qc(form.v1, { verdict: 'pass' }),
    });
    expect(failWithPass.error?.code).toBe('VALIDATION');
    expect(failWithPass.error?.fields?.qcForm).toBeTruthy();

    await seedSerial(env, {
      id: 'sn2',
      serial: 'FQ-MIS2',
      itemId: 'i-a1',
      status: 'reported',
      openCase: { id: 'case-1', number: 'LP/A/2611-0001' },
    });
    expect(
      (
        await act(
          'recheck_pass',
          { qcForm: qc(form.v1, { verdict: 'fail', failNote: 'x' }) },
          { id: 'sn2' },
        )
      ).error?.code,
    ).toBe('VALIDATION');
    expect(
      (
        await act(
          'recheck_fail',
          { message: 'gagal', qcForm: qc(form.v1, { verdict: 'pass' }) },
          { id: 'sn2' },
        )
      ).error?.code,
    ).toBe('VALIDATION');
    expect(await resultRows('sn1')).toHaveLength(0);
    expect(await resultRows('sn2')).toHaveLength(0);
  });

  test('validasi resolveQcResult berlaku: versi lama diterima, wajib kosong/failNote kosong/key asing ditolak', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'FQ-VAL', itemId: 'i-a1' });
    // Naikkan versi form menjadi v2.
    const v2 = await saveQcForm(
      env,
      {
        id: form.formId,
        expectedUpdatedAt: form.updatedAt,
        name: 'Form Cek Ulang',
        description: '',
        fields: [field('visual', { required: true, label: 'Kondisi fisik' }), field('baru')],
        itemIds: ['i-a1'],
      },
      await admin(),
    );
    expect(v2.version).toBe(2);

    // Jawaban wajib kosong ditolak.
    expect((await act('recheck', { qcForm: qc(form.v1, { answers: {} }) })).error?.code).toBe(
      'VALIDATION',
    );
    // Key asing ditolak.
    expect(
      (await act('recheck', { qcForm: qc(form.v1, { answers: { visual: 'ok', asing: 'x' } }) }))
        .error?.code,
    ).toBe('VALIDATION');
    // failNote kosong pada verdict fail ditolak.
    expect(
      (
        await act('recheck', {
          result: 'fail',
          message: 'gagal',
          qcForm: qc(form.v1, { verdict: 'fail', failNote: '' }),
        })
      ).error?.code,
    ).toBe('VALIDATION');

    // Versi usang (v1) tetap diterima.
    const ok = await act('recheck', { qcForm: qc(form.v1) });
    expect(ok.ok).toBe(true);
    const [saved] = await resultRows('sn1');
    expect(saved.version_id).toBe(form.v1);
  });

  test('form nonaktif: cek ulang tanpa qcForm boleh (seperti tanpa form); dengan qcForm versi miliknya tetap diterima', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'FQ-OFF1', itemId: 'i-a1' });
    await seedSerial(env, { id: 'sn2', serial: 'FQ-OFF2', itemId: 'i-a1' });
    await setQcFormStatus(env, { id: form.formId, status: 'inactive' }, await admin());

    const withoutForm = await act('recheck', {}, { id: 'sn1' });
    expect(withoutForm.ok).toBe(true);
    expect(await resultRows('sn1')).toHaveLength(0);

    const withOldForm = await act('recheck', { qcForm: qc(form.v1) }, { id: 'sn2' });
    expect(withOldForm.ok).toBe(true);
    expect(await resultRows('sn2')).toHaveLength(1);
  });

  test('item berform + wajib foto bukti: foto kurang ditolak VALIDATION pada proofPhotoIds tanpa menulis hasil', async () => {
    await env.DB.prepare(
      "UPDATE items SET proof_required = 1, proof_min = 2 WHERE id = 'i-a1'",
    ).run();
    await seedSerial(env, { id: 'sn1', serial: 'FQ-PHOTO', itemId: 'i-a1' });
    const out = await act('recheck', { qcForm: qc(form.v1) });
    expect(out.error?.code).toBe('VALIDATION');
    expect(out.error?.fields?.proofPhotoIds).toContain('minimal 2');
    expect(await resultRows('sn1')).toHaveLength(0);
    expect(await pdfJobs()).toHaveLength(0);
  });

  test('aksi non-recheck menolak qcForm', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'FQ-NOTE', itemId: 'i-a1' });
    const out = await act('note', { message: 'halo', qcForm: qc(form.v1) });
    expect(out.error?.code).toBe('VALIDATION');
    expect(out.error?.fields?.qcForm).toBeTruthy();
  });

  test('regresi item tanpa form: cek ulang tanpa qcForm tetap berjalan; mengirim qcForm ditolak', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'NO-FORM', itemId: 'i-a2' });
    const bad = await act('recheck', { qcForm: qc(form.v1) });
    expect(bad.error?.code).toBe('VALIDATION');
    expect(bad.error?.fields?.qcForm).toBeTruthy();

    const ok = await act('recheck', { result: 'pass', buId: 'bu-b' });
    expect(ok.ok).toBe(true);
    expect(ok.data.buId).toBe('bu-b');
    expect(ok.data.qcResult).toBeUndefined();
    expect(await resultRows('sn1')).toHaveLength(0);
    expect(await pdfJobs()).toHaveLength(0);
  });
});
