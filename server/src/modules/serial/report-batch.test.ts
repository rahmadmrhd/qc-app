import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { inflateSync } from 'node:zlib';
import type { MailMessage } from '@server/core/mail';
import { putSetting } from '@server/core/settings';
import { runPendingJobs } from '@server/jobs/runner';
import { loadUserContext } from '@server/modules/access/context';
import { saveQcForm } from '@server/modules/qcform/service';
import { seedUser } from '@server-test/access-fixtures';
import { restCall } from '@server-test/rest-call';
import { jsonOf, restClient } from '@server-test/rest-client';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { SETTING_SERIAL_ALERT } from './alert';
import { encodePngRgba } from './proof/png';
import { newStagedName } from './proof/store';
import { findQcResult, loadQcResultView } from './qc-pdf/repo';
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

    // Catatan servis ikut masuk ke catatan laporan dan catatan unit (tanpa menelusuri linimasa).
    const reportRow = await env.DB.prepare('SELECT note FROM serial_reports WHERE id = ?')
      .bind(lp.id)
      .first<{ note: string }>();
    expect(reportRow?.note).toContain(
      'UNIT-1 · Diagnosis (tanggal kejadian 2026-11-12):\nMasih dicek IC',
    );
    expect(reportRow?.note).toContain(
      'UNIT-3 · Rusak (tanggal kejadian 2026-11-12):\nPCB terbakar',
    );
    // Antar update dipisah garis, tiap entri memuat pelaku dan waktu.
    expect(reportRow?.note).toContain(
      '\n\n---\n\n**servis-edit@gmail.com** · Servis · 2026-11-12 10:00 WIB',
    );
    const unitRow = await env.DB.prepare(
      'SELECT unit_note FROM serial_cases WHERE report_id = ? AND serial_id = ?',
    )
      .bind(lp.id, 'u1')
      .first<{ unit_note: string }>();
    expect(unitRow?.unit_note).toContain(
      'Diagnosis (tanggal kejadian 2026-11-12):\nMasih dicek IC',
    );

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

  test('catatan Update Servis melewati batas catatan unit: tak ditempel ke unit, tetap ke laporan, linimasa utuh', async () => {
    const created = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Laporan uji batas',
      photoIds: [],
      units: [
        { kind: 'existing', serialId: 'u1', serial: 'UNIT-1', unitNote: '', unitPhotoIds: [] },
      ],
    });
    expect(created.ok).toBe(true);
    const lp = created.data;
    const sentOut = await call(W, 'serialReports.actBatch', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      action: 'send',
      occurredOn: TODAY,
      message: '',
      shipmentNote: 'JNE-9',
      rows: [{ serialId: 'u1' }],
    });
    expect(sentOut.ok).toBe(true);
    const longText = 'x'.repeat(1990);
    const svc = await call(SVC, 'serialReports.serviceBatch', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      occurredOn: TODAY,
      message: '',
      rows: [{ serialId: 'u1', stage: 'diagnosis', message: longText, photoIds: [] }],
    });
    expect(svc.ok).toBe(true);
    const unit = await env.DB.prepare(
      'SELECT unit_note FROM serial_cases WHERE report_id = ? AND serial_id = ?',
    )
      .bind(lp.id, 'u1')
      .first<{ unit_note: string }>();
    expect(unit?.unit_note).toBe('');
    const report = await env.DB.prepare('SELECT note FROM serial_reports WHERE id = ?')
      .bind(lp.id)
      .first<{ note: string }>();
    expect(report?.note).toContain(longText);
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

  test('F2 & F10(c): actBatch wajib foto bukti (proofMin, draft milik sendiri), pindah BU + PDF from->to, dan otorisasi negatif', async () => {
    const admin = await loadUserContext(env, 'admin@gmail.com');
    if (!admin) throw new Error('admin tidak termuat');
    await env.DB.prepare("UPDATE business_units SET name = 'Alfa' WHERE id = 'bu-a'").run();
    await env.DB.prepare("UPDATE business_units SET name = 'Beta' WHERE id = 'bu-b'").run();
    await env.DB.prepare(
      "UPDATE items SET proof_required = 1, proof_min = 2 WHERE id = 'i-a1'",
    ).run();
    await env.DB.prepare(
      "UPDATE items SET proof_required = 1, proof_min = 1 WHERE id = 'i-a2'",
    ).run();
    const field: QcFormField = {
      key: 'visual',
      type: 'text',
      label: 'Kondisi fisik',
      help: '',
      required: true,
      unit: '',
      options: [],
    };
    const form = await saveQcForm(
      env,
      { name: 'Form Wajib Foto', description: '', fields: [field], itemIds: ['i-a1'] },
      admin,
    );
    await seedSerial(env, { id: 'u4', serial: 'UNIT-4', itemId: 'i-a2', locationId: 'loc-sby' });

    const seedDraftProof = async (id: string, owner: string) => {
      const rgba = new Uint8Array(16 * 16 * 4).fill(180);
      const png = await encodePngRgba({ width: 16, height: 16, rgba });
      const stagedName = newStagedName();
      if (!env.PROOF_STORE) throw new Error('PROOF_STORE belum siap');
      await env.PROOF_STORE.write(stagedName, png);
      await env.DB.prepare(
        "INSERT INTO serial_proof_photos (id, state, staged_name, mime, size, width, height, created_by, created_at, updated_at) VALUES (?, 'draft', ?, 'image/png', ?, 16, 16, ?, ?, ?)",
      )
        .bind(
          id,
          stagedName,
          png.length,
          owner,
          '2026-11-12T03:00:00.000Z',
          '2026-11-12T03:00:00.000Z',
        )
        .run();
    };

    const created = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Batch wajib foto',
      photoIds: [],
      units: [
        { kind: 'existing', serialId: 'u1', serial: 'UNIT-1', unitNote: '', unitPhotoIds: [] },
        { kind: 'existing', serialId: 'u4', serial: 'UNIT-4', unitNote: '', unitPhotoIds: [] },
      ],
    });
    expect(created.ok).toBe(true);
    const lpId = created.data.id as string;

    const qcPayload = {
      versionId: form.versionId,
      answers: { visual: 'mulus' },
      verdict: 'pass' as const,
      failNote: '',
    };

    // Otorisasi negatif dengan qcForm: pengguna BU lain (NOT_FOUND), tim servis (FORBIDDEN), viewer (FORBIDDEN).
    const writerB = 'pencatat-b@gmail.com';
    await seedUser(env, {
      id: 'u-wb',
      email: writerB,
      buAssignments: [{ buId: 'bu-b', roleIds: ['r-edit'] }],
    });
    for (const [email, code] of [
      [writerB, 'NOT_FOUND'],
      [SVC, 'FORBIDDEN'],
      [SERIAL_USERS.viewer, 'FORBIDDEN'],
    ] as const) {
      const denied = await call(email, 'serialReports.actBatch', {
        id: lpId,
        clientId: crypto.randomUUID(),
        action: 'recheck_pass',
        occurredOn: TODAY,
        message: '',
        rows: [{ serialId: 'u1', qcForm: qcPayload }],
      });
      expect(denied.ok).toBe(false);
      expect(denied.error.code).toBe(code);
    }
    expect((await env.DB.prepare('SELECT id FROM serial_qc_results').all()).results).toHaveLength(
      0,
    );

    // Kurang foto bukti pada unit berform (butuh 2, kirim 1) -> VALIDATION menyebut serial + minimal 2, atomik batal.
    await seedDraftProof('pf-1', SERIAL_USERS.both);
    const tooFewForm = await call(SERIAL_USERS.both, 'serialReports.actBatch', {
      id: lpId,
      clientId: crypto.randomUUID(),
      action: 'recheck_pass',
      occurredOn: TODAY,
      message: '',
      rows: [{ serialId: 'u1', qcForm: qcPayload, proofPhotoIds: ['pf-1'] }],
    });
    expect(tooFewForm.ok).toBe(false);
    expect(tooFewForm.error.code).toBe('VALIDATION');
    expect(tooFewForm.error.fields.rows).toContain('UNIT-1');
    expect(tooFewForm.error.fields.rows).toContain('minimal 2');
    expect((await env.DB.prepare('SELECT id FROM serial_qc_results').all()).results).toHaveLength(
      0,
    );

    // G1: unit TANPA form pada Tipe wajib foto (u4, i-a2 proofMin=1) -> foto OPSIONAL (0 foto tidak ditolak; jika dikirim tetap dilampirkan).
    await seedDraftProof('pf-2', SERIAL_USERS.both);
    const plainNoPhoto = await call(SERIAL_USERS.both, 'serialReports.actBatch', {
      id: lpId,
      clientId: crypto.randomUUID(),
      action: 'recheck_fail',
      occurredOn: TODAY,
      message: 'Cek ulang gagal unit tanpa form tanpa foto',
      rows: [{ serialId: 'u4' }],
    });
    expect(plainNoPhoto.ok).toBe(true);

    // Foto milik orang lain ditolak VALIDATION.
    await seedDraftProof('pf-other', W);
    const foreignPhoto = await call(SERIAL_USERS.both, 'serialReports.actBatch', {
      id: lpId,
      clientId: crypto.randomUUID(),
      action: 'recheck_pass',
      occurredOn: TODAY,
      message: '',
      rows: [{ serialId: 'u1', qcForm: qcPayload, proofPhotoIds: ['pf-1', 'pf-other'] }],
    });
    expect(foreignPhoto.ok).toBe(false);
    expect(foreignPhoto.error.code).toBe('VALIDATION');

    // Lengkap: u1 (2 foto + qcForm + pindah BU ke bu-b) dan u4 (1 foto, tanpa form) -> sukses + PDF menampilkan A - Alfa -> B - Beta.
    await seedDraftProof('pf-3', SERIAL_USERS.both);
    const passed = await call(SERIAL_USERS.both, 'serialReports.actBatch', {
      id: lpId,
      clientId: crypto.randomUUID(),
      action: 'recheck_pass',
      occurredOn: TODAY,
      message: 'Lolos pindah BU',
      buId: 'bu-b',
      rows: [
        { serialId: 'u1', qcForm: qcPayload, proofPhotoIds: ['pf-1', 'pf-2'] },
        { serialId: 'u4', proofPhotoIds: ['pf-3'] },
      ],
    });
    expect(passed.ok).toBe(true);
    expect(passed.data.isOpen).toBe(false);

    // Verifikasi event data.bu, foto menempel pada kejadian recheck, dan job PDF selesai dengan buMove from -> to.
    const u1Event = await env.DB.prepare(
      "SELECT id, data_json FROM serial_events WHERE serial_id = 'u1' AND type = 'recheck_pass'",
    ).first<{ id: string; data_json: string }>();
    const u1Data = JSON.parse(u1Event?.data_json ?? '{}');
    expect(u1Data.bu).toEqual({ fromId: 'bu-a', fromCode: 'A', toId: 'bu-b', toCode: 'B' });

    const attached = (
      await env.DB.prepare(
        "SELECT id, serial_id, event_id, state FROM serial_proof_photos WHERE id IN ('pf-1', 'pf-2', 'pf-3') ORDER BY id",
      ).all<{ id: string; serial_id: string; event_id: string; state: string }>()
    ).results;
    expect(attached.map((p) => ({ id: p.id, serial_id: p.serial_id, state: p.state }))).toEqual([
      { id: 'pf-1', serial_id: 'u1', state: 'queued' },
      { id: 'pf-2', serial_id: 'u1', state: 'queued' },
      { id: 'pf-3', serial_id: 'u4', state: 'queued' },
    ]);
    expect(attached[0]?.event_id).toBe(u1Event?.id);

    // Jalankan job foto bukti dulu, lalu majukan jam melewati tunda tunggu PDF, lalu jalankan job PDF.
    await runPendingJobs(env);
    env.clock.advance(60_000);
    await runPendingJobs(env);
    const rec = await findQcResult(env.DB, u1Data.qcResultId as string);
    expect(rec?.pdfState).toBe('ready');
    expect(rec?.pdfFileId).not.toBe('');
    const view = rec ? await loadQcResultView(env, rec) : null;
    expect(view?.buMove).toEqual({ from: 'A - Alfa', to: 'B - Beta' });
    expect(view?.photos.filter((p) => p.state === 'done')).toHaveLength(2);
    // Verifikasi isi PDF memuat perpindahan BU asal -> tujuan.
    const pdfFile = await env.DB.prepare('SELECT drive_id FROM files WHERE id = ?')
      .bind(rec?.pdfFileId ?? '')
      .first<{ drive_id: string }>();
    const storedPdf = pdfFile ? env.BRIDGE.state.files.get(pdfFile.drive_id) : undefined;
    expect(storedPdf).toBeDefined();
    const pdfBytes = new Uint8Array(Buffer.from(storedPdf?.base64 ?? '', 'base64'));
    const pdfDoc = await PDFDocument.load(pdfBytes);
    const pdfParts: string[] = [];
    for (const page of pdfDoc.getPages()) {
      const contents = page.node.Contents();
      if (!contents) continue;
      const streams =
        contents instanceof PDFRawStream
          ? [contents]
          : 'asArray' in contents
            ? contents
                .asArray()
                .map((ref) => pdfDoc.context.lookup(ref))
                .filter((obj): obj is PDFRawStream => obj instanceof PDFRawStream)
            : [];
      for (const stream of streams) {
        const filter = stream.dict.get(PDFName.of('Filter'));
        const raw =
          filter?.toString() === '/FlateDecode' ? inflateSync(stream.contents) : stream.contents;
        const body = Buffer.from(raw).toString('latin1');
        for (const match of body.matchAll(/<([0-9A-Fa-f]+)>\s*Tj|\(([^)]*)\)\s*Tj/g)) {
          if (match[1]) pdfParts.push(Buffer.from(match[1], 'hex').toString('latin1'));
          else if (match[2] !== undefined) pdfParts.push(match[2]);
        }
      }
    }
    expect(pdfParts.join('\n')).toContain('A - Alfa -> B - Beta');
  });

  test('G6, G9(b), G10: replay actBatch ber-proofPhotoIds+stickerIds, recheck_fail ber-proofPhotoIds, changes per-unit batch, dan pesan foto pada race klaim', async () => {
    const admin = await loadUserContext(env, 'admin@gmail.com');
    if (!admin) throw new Error('admin tidak termuat');
    await env.DB.prepare(
      "UPDATE items SET proof_required = 1, proof_min = 1 WHERE id = 'i-a1'",
    ).run();
    const field: QcFormField = {
      key: 'visual',
      type: 'text',
      label: 'Kondisi fisik',
      help: '',
      required: true,
      unit: '',
      options: [],
    };
    const form = await saveQcForm(
      env,
      { name: 'Form G10', description: '', fields: [field], itemIds: ['i-a1'] },
      admin,
    );
    const seedDraftProof = async (id: string, owner: string) => {
      const rgba = new Uint8Array(8 * 8 * 4).fill(150);
      const png = await encodePngRgba({ width: 8, height: 8, rgba });
      const stagedName = newStagedName();
      if (!env.PROOF_STORE) throw new Error('PROOF_STORE belum siap');
      await env.PROOF_STORE.write(stagedName, png);
      await env.DB.prepare(
        "INSERT INTO serial_proof_photos (id, state, staged_name, mime, size, width, height, created_by, created_at, updated_at) VALUES (?, 'draft', ?, 'image/png', ?, 8, 8, ?, ?, ?)",
      )
        .bind(
          id,
          stagedName,
          png.length,
          owner,
          '2026-11-12T03:00:00.000Z',
          '2026-11-12T03:00:00.000Z',
        )
        .run();
    };

    const created = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Batch G10',
      photoIds: [],
      units: [
        { kind: 'existing', serialId: 'u1', serial: 'UNIT-1', unitNote: '', unitPhotoIds: [] },
        { kind: 'existing', serialId: 'u2', serial: 'UNIT-2', unitNote: '', unitPhotoIds: [] },
      ],
    });
    expect(created.ok).toBe(true);
    const lpId = created.data.id as string;

    // 1. recheck_fail dengan proofPhotoIds + stickerIds + replay clientId sama: tidak gagal walau foto sudah queued & stok hanya terpotong sekali.
    await seedDraftProof('pf-fail-1', W);
    await seedDraftProof('pf-fail-2', W);
    const failCid = crypto.randomUUID();
    const failBody = {
      id: lpId,
      clientId: failCid,
      action: 'recheck_fail',
      occurredOn: TODAY,
      message: 'Masih gagal dengan foto bukti',
      rows: [
        {
          serialId: 'u1',
          stickerIds: ['s1'],
          proofPhotoIds: ['pf-fail-1'],
          qcForm: {
            versionId: form.versionId,
            answers: { visual: 'retak' },
            verdict: 'fail',
            failNote: 'Casing retak',
          },
        },
        {
          serialId: 'u2',
          proofPhotoIds: ['pf-fail-2'],
          qcForm: {
            versionId: form.versionId,
            answers: { visual: 'baret' },
            verdict: 'fail',
            failNote: 'Layar baret',
          },
        },
      ],
    };
    const firstFail = await call(W, 'serialReports.actBatch', failBody);
    expect(firstFail.ok).toBe(true);
    // G6: kartu batch recheck_fail menampilkan perubahan stiker khusus pada UNIT-1 saja (tidak menempel pada UNIT-2).
    const failTimeline = firstFail.data.timeline.find(
      (ev: Json) => ev.kind === 'batch' && ev.type === 'recheck_fail',
    );
    expect(failTimeline?.changes).toEqual([]);
    const tlU1 = failTimeline?.units.find((u: Json) => u.serialId === 'u1');
    const tlU2 = failTimeline?.units.find((u: Json) => u.serialId === 'u2');
    expect(tlU1?.changes?.map((c: Json) => c.field)).toEqual(['stickers']);
    expect(tlU2?.changes).toBeUndefined();

    // Replay clientId sama setelah foto sudah queued: sukses, stok s1 tetap 9 (bukan 8), hasil QC tetap 2.
    const replayFail = await call(W, 'serialReports.actBatch', failBody);
    expect(replayFail.ok).toBe(true);
    const stockS1 = await env.DB.prepare(
      "SELECT qty FROM sticker_stock WHERE sticker_id = 's1' AND location_id = 'loc-sby'",
    ).first<{ qty: number }>();
    expect(Number(stockS1?.qty)).toBe(9);
    expect((await env.DB.prepare('SELECT id FROM serial_qc_results').all()).results).toHaveLength(
      2,
    );

    // 2. G9(b): race klaim foto (guard failure saat foto sudah diklaim di sela validasi & batch) -> VALIDATION field `rows` dengan pesan foto jelas.
    await seedDraftProof('pf-race', W);
    const realBatch = env.DB.batch.bind(env.DB);
    let intercepted = false;
    env.DB.batch = async (statements) => {
      if (!intercepted) {
        intercepted = true;
        await env.DB.prepare(
          "UPDATE serial_proof_photos SET state = 'queued' WHERE id = 'pf-race'",
        ).run();
      }
      return realBatch(statements);
    };
    try {
      const raced = await call(W, 'serialReports.actBatch', {
        id: lpId,
        clientId: crypto.randomUUID(),
        action: 'recheck_pass',
        occurredOn: TODAY,
        message: '',
        rows: [
          {
            serialId: 'u1',
            proofPhotoIds: ['pf-race'],
            qcForm: {
              versionId: form.versionId,
              answers: { visual: 'oke' },
              verdict: 'pass',
              failNote: '',
            },
          },
        ],
      });
      expect(raced.ok).toBe(false);
      expect(raced.error.code).toBe('VALIDATION');
      expect(raced.error.fields.rows).toContain('UNIT-1');
      expect(raced.error.fields.rows).toContain('foto');
    } finally {
      env.DB.batch = realBatch;
    }
  });
});
