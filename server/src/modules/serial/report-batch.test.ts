import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import type { MailMessage } from '@server/core/mail';
import { putSetting } from '@server/core/settings';
import { runPendingJobs } from '@server/jobs/runner';
import { loadUserContext } from '@server/modules/access/context';
import { saveQcForm } from '@server/modules/qcform/service';
import { restCall } from '@server-test/rest-call';
import { jsonOf, restClient } from '@server-test/rest-client';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';
import { SETTING_SERIAL_ALERT } from './alert';
import { SETTING_SERIAL_SERVICE_LOCATIONS } from './service-locations';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk JSON bervariasi per kasus
type Json = any;

let env: TestEnv;
let sent: MailMessage[];
const W = SERIAL_USERS.writer;
const SVC = SERIAL_USERS.svcEdit;
const TODAY = '2026-11-12';
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const call = (email: string, id: string, input: unknown): Promise<Json> =>
  restCall(env, email, id, input);

async function uploadImage(email: string, marker: number): Promise<string> {
  const bytes = new Uint8Array(16);
  bytes.set(PNG_HEAD, 0);
  bytes[8] = marker;
  const response = await restClient(env).post('/files?width=2&height=2', {
    email,
    raw: bytes,
    headers: { 'content-type': 'image/png' },
  });
  expect(response.status).toBe(201);
  return (await jsonOf(response)).id as string;
}

beforeEach(async () => {
  sent = [];
  env = await createTestEnv({
    APP_ORIGIN: 'https://qc.test',
    MAILER: {
      async send(message) {
        sent.push(message);
      },
    },
  });
  env.clock.set(Date.parse('2026-11-12T03:00:00.000Z'));
  await seedSerialWorld(env);
  await env.DB.prepare(
    "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 10, ''), ('s2', 'loc-jkt', 10, '')",
  ).run();
  await putSetting(
    env,
    SETTING_SERIAL_SERVICE_LOCATIONS,
    JSON.stringify({ locationIds: ['loc-jkt'], updatedAt: '' }),
  );
  await putSetting(
    env,
    SETTING_SERIAL_ALERT,
    JSON.stringify({ enabled: true, recipients: ['ops@contoh.com'], updatedAt: '' }),
  );
  await seedSerial(env, { id: 'u1', serial: 'UNIT-1', locationId: 'loc-sby' });
  await seedSerial(env, { id: 'u2', serial: 'UNIT-2', locationId: 'loc-sby' });
  await seedSerial(env, { id: 'u3', serial: 'UNIT-3', locationId: 'loc-sby' });
});

describe('serialReports.actBatch & serviceBatch', () => {
  test('alur penuh LP 3 unit: Kirim -> Update Servis campuran (termasuk 1 Rusak -> 1 surel batch) -> Terima QC -> Cek ulang Lolos + pindah BU + LP tutup otomatis', async () => {
    const created = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Kerusakan batch 3 unit',
      photoIds: [],
      units: [
        { kind: 'existing', serialId: 'u1', serial: 'UNIT-1', unitNote: '', unitPhotoIds: [] },
        { kind: 'existing', serialId: 'u2', serial: 'UNIT-2', unitNote: '', unitPhotoIds: [] },
        { kind: 'existing', serialId: 'u3', serial: 'UNIT-3', unitNote: '', unitPhotoIds: [] },
      ],
    });
    expect(created.ok).toBe(true);
    const lp = created.data;

    // 1. Kirim ke servis (u1, u2, u3) -> semua unit tak lagi boleh dikeluarkan setelah send.
    const sentToService = await call(W, 'serialReports.actBatch', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      action: 'send',
      occurredOn: TODAY,
      message: 'Kirim serentak ke Jakarta',
      shipmentNote: 'JNE-001',
      rows: [{ serialId: 'u1' }, { serialId: 'u2' }, { serialId: 'u3' }],
    });
    expect(sentToService.ok).toBe(true);
    expect(
      sentToService.data.units.every((u: Json) => !u.canRemove && u.custody === 'transit'),
    ).toBe(true);

    // 2. Servis batch campuran: u1=diagnosis, u2=done (+foto servis), u3=broken (+foto servis).
    const svcPhotoDone = await uploadImage(SVC, 7);
    const svcPhotoBroken = await uploadImage(SVC, 8);
    const svcClientId = crypto.randomUUID();
    const svc1 = await call(SVC, 'serialReports.serviceBatch', {
      id: lp.id,
      clientId: svcClientId,
      occurredOn: TODAY,
      message: 'Batch update servis',
      rows: [
        { serialId: 'u1', stage: 'diagnosis', message: 'Masih dicek IC', photoIds: [] },
        { serialId: 'u2', stage: 'done', message: 'Sudah beres', photoIds: [svcPhotoDone] },
        { serialId: 'u3', stage: 'broken', message: 'PCB terbakar', photoIds: [svcPhotoBroken] },
      ],
    });
    expect(svc1.ok).toBe(true);
    expect(svc1.data.isOpen).toBe(true);
    expect(svc1.data.units.find((u: Json) => u.serialId === 'u1')).toMatchObject({
      status: 'diagnosis',
      custody: 'service',
    });
    expect(svc1.data.units.find((u: Json) => u.serialId === 'u2')).toMatchObject({
      status: 'recheck',
      custody: 'transit',
      lastServiceSummary: { stage: 'done', photoCount: 1 },
    });
    expect(svc1.data.units.find((u: Json) => u.serialId === 'u3')).toMatchObject({
      status: 'broken',
      outcome: 'broken',
      closedOn: TODAY,
    });

    // Idempotensi serviceBatch mengembalikan data sama tanpa job dobel.
    const svcReplay = await call(SVC, 'serialReports.serviceBatch', {
      id: lp.id,
      clientId: svcClientId,
      occurredOn: TODAY,
      message: 'Batch update servis',
      rows: [
        { serialId: 'u1', stage: 'diagnosis', message: 'Masih dicek IC', photoIds: [] },
        { serialId: 'u2', stage: 'done', message: 'Sudah beres', photoIds: [svcPhotoDone] },
        { serialId: 'u3', stage: 'broken', message: 'PCB terbakar', photoIds: [svcPhotoBroken] },
      ],
    });
    expect(svcReplay.ok).toBe(true);

    // Hanya SATU job `serial_alert` yang terantre; dijalankan -> terkirim dengan link v2.
    const jobs = await env.DB.prepare(
      "SELECT id, input FROM jobs WHERE kind = 'serial_alert'",
    ).all<{
      id: string;
      input: string;
    }>();
    expect(jobs.results).toHaveLength(1);
    const firstJob = jobs.results[0];
    if (!firstJob) throw new Error('Job tidak ditemukan');
    const parsedInput = JSON.parse(firstJob.input);
    expect(parsedInput.reportId).toBe(lp.id);
    expect(parsedInput.items).toHaveLength(1);

    const mailsBefore = sent.length;
    await runPendingJobs(env);
    expect(sent.length - mailsBefore).toBe(1);
    const sentMail = sent.at(-1);
    if (!sentMail) throw new Error('Surel tidak ditemukan');
    expect(sentMail.subject).toContain('Alfa');
    expect(sentMail.text).toContain('Status laporan:');
    expect(sentMail.text).toContain('UNIT-3');
    expect(sentMail.text).toContain('/laporan/v2.');
    expect(sentMail.text).toContain('selama laporan terbuka');

    // Audit log service_batch mencatat daftar serial terdampak.
    const svcAudit = await env.DB.prepare(
      "SELECT `after` FROM audit_log WHERE target_id = ? AND action = 'serialreport.service_batch' ORDER BY id DESC LIMIT 1",
    )
      .bind(lp.id)
      .first<{ after: string }>();
    expect(JSON.parse(svcAudit?.after ?? '{}').serials).toEqual(['UNIT-1', 'UNIT-2', 'UNIT-3']);

    // 3. Servis menyelesaikan u1 (`done`).
    const svc2 = await call(SVC, 'serialReports.serviceBatch', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      occurredOn: TODAY,
      message: '',
      rows: [{ serialId: 'u1', stage: 'done', message: 'Selesai susulan', photoIds: [] }],
    });
    expect(svc2.ok).toBe(true);

    // 4. QC Terima massal (u1, u2), lalu Cek ulang Lolos (u1+stiker s1, u2) -> menutup LP otomatis!
    const received = await call(W, 'serialReports.actBatch', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      action: 'receive',
      occurredOn: TODAY,
      message: 'Diterima di Surabaya',
      rows: [{ serialId: 'u1' }, { serialId: 'u2' }],
    });
    expect(received.ok).toBe(true);
    expect(received.data.units.find((u: Json) => u.serialId === 'u1').custody).toBe('qc');

    const passed = await call(W, 'serialReports.actBatch', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      action: 'recheck_pass',
      occurredOn: TODAY,
      message: 'Semua lolos kembali',
      rows: [{ serialId: 'u1', stickerIds: ['s1'] }, { serialId: 'u2' }],
    });
    expect(passed.ok).toBe(true);
    expect(passed.data.isOpen).toBe(false);
    expect(passed.data.closedOn).toBe(TODAY);
    expect(passed.data.outcomeCounts).toEqual({ good: 2, broken: 1, removed: 0 });
    const recheckTimeline = passed.data.timeline.find(
      (ev: Json) => ev.kind === 'batch' && ev.type === 'recheck_pass',
    );
    expect(recheckTimeline?.message).toBe('Semua lolos kembali');
    expect(recheckTimeline?.units.every((u: Json) => (u.message ?? '') === '')).toBe(true);
  });

  test('S3: actBatch recheck_pass/recheck_fail dengan Form QC per baris (wajib, verdict cocok, campuran berform+tanpa form, atomik, idempoten)', async () => {
    const admin = await loadUserContext(env, 'admin@gmail.com');
    if (!admin) throw new Error('admin tidak termuat');
    const field: QcFormField = {
      key: 'visual',
      type: 'text',
      label: 'Kondisi fisik',
      help: '',
      required: true,
      unit: '',
      options: [],
    };
    // Tautkan form aktif HANYA ke i-a1 (u1, u2), sedangkan i-a2 (u4) tanpa form.
    const form = await saveQcForm(
      env,
      { name: 'Form Batch', description: '', fields: [field], itemIds: ['i-a1'] },
      admin,
    );
    await seedSerial(env, { id: 'u4', serial: 'UNIT-4', itemId: 'i-a2', locationId: 'loc-sby' });

    const created = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Batch berform + tanpa form',
      photoIds: [],
      units: [
        { kind: 'existing', serialId: 'u1', serial: 'UNIT-1', unitNote: '', unitPhotoIds: [] },
        { kind: 'existing', serialId: 'u2', serial: 'UNIT-2', unitNote: '', unitPhotoIds: [] },
        { kind: 'existing', serialId: 'u4', serial: 'UNIT-4', unitNote: '', unitPhotoIds: [] },
      ],
    });
    expect(created.ok).toBe(true);
    const lpId = created.data.id as string;

    const qcResults = async () =>
      (await env.DB.prepare('SELECT * FROM serial_qc_results ORDER BY id').all()).results as Json[];
    const pdfJobs = async () =>
      (await env.DB.prepare("SELECT * FROM jobs WHERE kind = 'serial_qc_pdf'").all()).results;

    // 1. Unit berform tanpa qcForm -> ditolak VALIDATION dengan pesan menyebut nomor serial (atomik: tidak ada yang berubah).
    const missing = await call(W, 'serialReports.actBatch', {
      id: lpId,
      clientId: crypto.randomUUID(),
      action: 'recheck_pass',
      occurredOn: TODAY,
      message: '',
      rows: [
        {
          serialId: 'u1',
          qcForm: {
            versionId: form.versionId,
            answers: { visual: 'ok' },
            verdict: 'pass',
            failNote: '',
          },
        },
        { serialId: 'u2' },
      ],
    });
    expect(missing.ok).toBe(false);
    expect(missing.error.code).toBe('VALIDATION');
    expect(missing.error.fields.rows).toContain('UNIT-2');
    expect(await qcResults()).toHaveLength(0);
    expect(await pdfJobs()).toHaveLength(0);

    // 2. Verdict tidak cocok dengan aksi -> ditolak VALIDATION menyebut serial.
    const mismatchPass = await call(W, 'serialReports.actBatch', {
      id: lpId,
      clientId: crypto.randomUUID(),
      action: 'recheck_pass',
      occurredOn: TODAY,
      message: '',
      rows: [
        {
          serialId: 'u1',
          qcForm: {
            versionId: form.versionId,
            answers: { visual: 'retak' },
            verdict: 'fail',
            failNote: 'retak',
          },
        },
      ],
    });
    expect(mismatchPass.ok).toBe(false);
    expect(mismatchPass.error.code).toBe('VALIDATION');
    expect(mismatchPass.error.fields.rows).toContain('UNIT-1');

    const mismatchFail = await call(W, 'serialReports.actBatch', {
      id: lpId,
      clientId: crypto.randomUUID(),
      action: 'recheck_fail',
      occurredOn: TODAY,
      message: 'Masih gagal',
      rows: [
        {
          serialId: 'u1',
          qcForm: {
            versionId: form.versionId,
            answers: { visual: 'ok' },
            verdict: 'pass',
            failNote: '',
          },
        },
      ],
    });
    expect(mismatchFail.ok).toBe(false);
    expect(mismatchFail.error.code).toBe('VALIDATION');
    expect(mismatchFail.error.fields.rows).toContain('UNIT-1');

    // 3. Unit tanpa form (u4) mengirim qcForm -> ditolak VALIDATION (konsisten dengan serials.act).
    const extraForm = await call(W, 'serialReports.actBatch', {
      id: lpId,
      clientId: crypto.randomUUID(),
      action: 'recheck_pass',
      occurredOn: TODAY,
      message: '',
      rows: [
        {
          serialId: 'u4',
          qcForm: {
            versionId: form.versionId,
            answers: { visual: 'ok' },
            verdict: 'pass',
            failNote: '',
          },
        },
      ],
    });
    expect(extraForm.ok).toBe(false);
    expect(extraForm.error.code).toBe('VALIDATION');
    expect(extraForm.error.fields.rows).toContain('UNIT-4');
    expect(await qcResults()).toHaveLength(0);

    // 4. Aksi non-recheck (send) menolak qcForm.
    const sendWithForm = await call(W, 'serialReports.actBatch', {
      id: lpId,
      clientId: crypto.randomUUID(),
      action: 'send',
      occurredOn: TODAY,
      message: '',
      rows: [
        {
          serialId: 'u1',
          qcForm: {
            versionId: form.versionId,
            answers: { visual: 'ok' },
            verdict: 'pass',
            failNote: '',
          },
        },
      ],
    });
    expect(sendWithForm.ok).toBe(false);
    expect(sendWithForm.error.code).toBe('VALIDATION');

    // 5. recheck_fail campuran: u1 (berform + qcForm fail) + u4 (tanpa form, tanpa qcForm) -> sukses, 1 hasil + 1 PDF job.
    const failCid = crypto.randomUUID();
    const failPayload = {
      id: lpId,
      clientId: failCid,
      action: 'recheck_fail',
      occurredOn: TODAY,
      message: 'Masih ada cacat',
      rows: [
        {
          serialId: 'u1',
          qcForm: {
            versionId: form.versionId,
            answers: { visual: 'baret' },
            verdict: 'fail',
            failNote: 'Baret di port',
          },
        },
        { serialId: 'u4' },
      ],
    };
    const failed = await call(W, 'serialReports.actBatch', failPayload);
    expect(failed.ok).toBe(true);
    expect(await qcResults()).toHaveLength(1);
    expect(await pdfJobs()).toHaveLength(1);
    expect((await qcResults())[0]).toMatchObject({
      serial_id: 'u1',
      verdict: 'fail',
      fail_note: 'Baret di port',
    });

    // Idempoten lewat clientId: kiriman ulang tidak menggandakan hasil atau job PDF.
    const failReplay = await call(W, 'serialReports.actBatch', failPayload);
    expect(failReplay.ok).toBe(true);
    expect(await qcResults()).toHaveLength(1);
    expect(await pdfJobs()).toHaveLength(1);

    // 6. recheck_pass campuran semua 3 unit (u1+u2 berform, u4 tanpa form) -> tutup LP, tambah 2 hasil QC + 2 PDF job.
    const passCid = crypto.randomUUID();
    const passed = await call(W, 'serialReports.actBatch', {
      id: lpId,
      clientId: passCid,
      action: 'recheck_pass',
      occurredOn: TODAY,
      message: 'Semua sudah oke',
      rows: [
        {
          serialId: 'u1',
          qcForm: {
            versionId: form.versionId,
            answers: { visual: 'mulus 1' },
            verdict: 'pass',
            failNote: '',
          },
        },
        {
          serialId: 'u2',
          qcForm: {
            versionId: form.versionId,
            answers: { visual: 'mulus 2' },
            verdict: 'pass',
            failNote: '',
          },
        },
        { serialId: 'u4' },
      ],
    });
    expect(passed.ok).toBe(true);
    expect(passed.data.isOpen).toBe(false);
    expect(await qcResults()).toHaveLength(3);
    expect(await pdfJobs()).toHaveLength(3);
    const u2Event = await env.DB.prepare(
      "SELECT id, data_json FROM serial_events WHERE serial_id = 'u2' AND type = 'recheck_pass'",
    ).first<{ id: string; data_json: string }>();
    const u2Res = (await qcResults()).find((r) => r.serial_id === 'u2');
    expect(u2Res?.event_id).toBe(u2Event?.id);
    expect(JSON.parse(u2Event?.data_json ?? '{}').qcResultId).toBe(u2Res?.id);
  });
});
