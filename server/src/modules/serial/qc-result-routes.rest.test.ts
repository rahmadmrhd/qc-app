import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { app } from '@server/app';
import { runPendingJobs } from '@server/jobs/runner';
import { loadUserContext } from '@server/modules/access/context';
import { saveQcForm } from '@server/modules/qcform/service';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { restCall } from '@server-test/rest-call';
import { restClient } from '@server-test/rest-client';
import { SERIAL_USERS, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';
import { pdfFilename } from './qc-result-routes';

// Rute REST hasil Form QC: `serialQcResults.get|pdf|regenerate|revoke` (rancangan 2026-12-17 §5.6-5.7).

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
const W = SERIAL_USERS.writer;
const VIEWER = SERIAL_USERS.viewer;
const SERVICE = SERIAL_USERS.service;
const MIXED = SERIAL_USERS.mixed;
const NOBU = SERIAL_USERS.nobu;
const ADMIN = 'admin@gmail.com';
const MGR_A = 'mgr-a@gmail.com';
const MGR_B = 'mgr-b@gmail.com';
const MGR_AB = 'mgr-ab@gmail.com';
const VIEW_B = 'lihat-b@gmail.com';

let counter = 0;
const cid = () => `cid${String(++counter).padStart(8, '0')}-0000-4000-8000-000000000000`;

const call = async (email: string, id: string, input: unknown): Promise<CallOut> =>
  (await restCall(env, email, id, input)) as CallOut;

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

async function rows(sql: string, ...binds: unknown[]): Promise<Json[]> {
  return (
    await env.DB.prepare(sql)
      .bind(...binds)
      .all<Json>()
  ).results;
}

async function saveResult(serial = 'QC1'): Promise<Json> {
  const admin = await loadUserContext(env, ADMIN);
  if (!admin) throw new Error('admin tidak termuat');
  const form = await saveQcForm(
    env,
    {
      name: `Form ${serial}`,
      description: '',
      fields: [field('a', { required: true, label: 'Catatan visual' })],
      itemIds: ['i-a1'],
    },
    admin,
  );
  const out = await call(W, 'serials.saveBatch', {
    rows: [
      {
        clientId: cid(),
        serial,
        itemId: 'i-a1',
        buId: 'bu-a',
        testDate: '2026-11-01',
        locationId: 'loc-sby',
        sample: false,
        note: '',
        stickers: [],
        qcForm: {
          versionId: form.versionId,
          answers: { a: 'baik' },
          verdict: 'pass',
          failNote: '',
        },
      },
    ],
  });
  expect(out.data.results[0].result).toBe('created');
  return (
    await rows('SELECT * FROM serial_qc_results WHERE serial_id = ?', out.data.results[0].id)
  )[0];
}

const drivePdfs = () =>
  [...env.BRIDGE.state.files.values()].filter(
    (file) => file.name.endsWith('.pdf') && !file.trashed,
  );
const pdfJobs = () => rows("SELECT id FROM jobs WHERE kind = 'serial_qc_pdf'");
const resultOf = async (id: string): Promise<Json> =>
  (await rows('SELECT * FROM serial_qc_results WHERE id = ?', id))[0];
const auditActions = async (action: string): Promise<Json[]> =>
  rows('SELECT actor, action, target, target_id FROM audit_log WHERE action = ?', action);

/** Serial dipindah ke BU B dengan riwayat A dan B (BU saat ini = B). */
async function moveToB(serialId: string): Promise<void> {
  await env.DB.prepare("UPDATE serials SET bu_id = 'bu-b' WHERE id = ?").bind(serialId).run();
  for (const [buId, left] of [
    ['bu-a', '2026-11-02T00:00:00.000Z'],
    ['bu-b', ''],
  ] as const) {
    await env.DB.prepare(
      'INSERT IGNORE INTO serial_business_units (serial_id, bu_id, first_at, left_at) VALUES (?, ?, ?, ?)',
    )
      .bind(serialId, buId, '2026-11-01T00:00:00.000Z', left)
      .run();
  }
}

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-14T03:00:00.000Z'));
  await seedSerialWorld(env);
  await seedRole(env, { id: 'r-manage', name: 'Serial manage', permissions: { serial: 'manage' } });
  await seedUser(env, {
    id: 'u-mgr-a',
    email: MGR_A,
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-manage'] }],
  });
  await seedUser(env, {
    id: 'u-mgr-b',
    email: MGR_B,
    buAssignments: [{ buId: 'bu-b', roleIds: ['r-manage'] }],
  });
  await seedUser(env, {
    id: 'u-mgr-ab',
    email: MGR_AB,
    buAssignments: [
      { buId: 'bu-a', roleIds: ['r-manage'] },
      { buId: 'bu-b', roleIds: ['r-manage'] },
    ],
  });
  await seedUser(env, {
    id: 'u-view-b',
    email: VIEW_B,
    buAssignments: [{ buId: 'bu-b', roleIds: ['r-view'] }],
  });
});

describe('serialQcResults.get', () => {
  test('pembaca BU: ringkasan + serials, itemLabel, testDate, publicUrl, pdfState, tanpa token mentah di luar publicUrl', async () => {
    const result = await saveResult();
    const out = await call(VIEWER, 'serialQcResults.get', { id: result.id });
    expect(out.ok).toBe(true);
    expect(out.data).toMatchObject({
      id: result.id,
      versionId: result.version_id,
      serialId: result.serial_id,
      formName: 'Form QC1',
      version: 1,
      verdict: 'pass',
      answers: { a: 'baik' },
      serials: ['QC1'],
      itemLabel: 'Merk Alfa',
      testDate: '2026-11-01',
      pdfState: 'pending',
      pdfAvailable: false,
      revoked: false,
      photos: [],
      publicUrl: `https://qc.test/hasil-qc/${result.public_token}`,
    });
    expect(out.data.fields).toHaveLength(1);
    // Pembaca servis (`serialservice: view`) juga boleh membaca.
    expect((await call(SERVICE, 'serialQcResults.get', { id: result.id })).ok).toBe(true);
  });

  test('di luar hak = NOT_FOUND seragam: id asing, BU lain, tanpa izin serial, serial terhapus, hasil terhapus', async () => {
    const result = await saveResult();
    const unknown = await call(W, 'serialQcResults.get', { id: 'tidak-ada' });
    const otherBu = await call(VIEW_B, 'serialQcResults.get', { id: result.id });
    expect(unknown.error.code).toBe('NOT_FOUND');
    expect(otherBu.error.code).toBe('NOT_FOUND');
    expect(otherBu.error.message).toBe(unknown.error.message);
    expect((await call(NOBU, 'serialQcResults.get', { id: result.id })).ok).toBe(false);
    // Hasil terhapus lunak.
    await env.DB.prepare('UPDATE serial_qc_results SET deleted_at = ? WHERE id = ?')
      .bind('2026-11-14T03:00:00.000Z', result.id)
      .run();
    expect((await call(W, 'serialQcResults.get', { id: result.id })).error.code).toBe('NOT_FOUND');
    await env.DB.prepare("UPDATE serial_qc_results SET deleted_at = '' WHERE id = ?")
      .bind(result.id)
      .run();
    // Serial terhapus: pembaca biasa tak melihatnya.
    await env.DB.prepare('UPDATE serials SET deleted_at = ? WHERE id = ?')
      .bind('2026-11-14T03:00:00.000Z', result.serial_id)
      .run();
    expect((await call(VIEWER, 'serialQcResults.get', { id: result.id })).error.code).toBe(
      'NOT_FOUND',
    );
  });

  test('BU riwayat tetap boleh membaca walau serial sudah pindah BU', async () => {
    const result = await saveResult();
    await moveToB(result.serial_id);
    expect((await call(VIEWER, 'serialQcResults.get', { id: result.id })).ok).toBe(true);
    expect((await call(VIEW_B, 'serialQcResults.get', { id: result.id })).ok).toBe(true);
  });

  test('tautan dicabut: revoked true, publicUrl hilang dan token mentah tak ada di DTO', async () => {
    const result = await saveResult();
    await env.DB.prepare('UPDATE serial_qc_results SET revoked_at = ? WHERE id = ?')
      .bind('2026-11-14T03:00:00.000Z', result.id)
      .run();
    const out = await call(W, 'serialQcResults.get', { id: result.id });
    expect(out.data.revoked).toBe(true);
    expect(out.data.publicUrl).toBeUndefined();
    expect(JSON.stringify(out.data)).not.toContain(result.public_token);
  });
});

describe('serialQcResults.pdf', () => {
  test('belum siap = CONFLICT; siap = biner application/pdf, attachment qc-<SN>.pdf, tanpa cache bersama', async () => {
    const result = await saveResult();
    const early = await call(W, 'serialQcResults.pdf', { id: result.id });
    expect(early.error.code).toBe('CONFLICT');
    await runPendingJobs(env);
    const rest = restClient(env);
    const response = await rest.get(`/serial-qc-results/${result.id}/pdf`, { email: VIEWER });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toContain(
      'attachment; filename="qc-QC1.pdf"',
    );
    expect(response.headers.get('cache-control')).toBe('private, no-cache');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    // Tautan dicabut tidak mematikan unduhan bagi yang berhak.
    await env.DB.prepare("UPDATE serial_qc_results SET revoked_at = 'x' WHERE id = ?")
      .bind(result.id)
      .run();
    expect((await call(VIEWER, 'serialQcResults.pdf', { id: result.id })).ok).toBe(true);
  });

  test('tanpa pdf_file_id (gagal awal) = CONFLICT; berkas lama tetap dapat diunduh walau pending/failed; di luar hak = NOT_FOUND', async () => {
    const fresh = await saveResult('QC-NOFILE');
    await env.DB.prepare("UPDATE serial_qc_results SET pdf_state = 'failed' WHERE id = ?")
      .bind(fresh.id)
      .run();
    expect((await call(W, 'serialQcResults.pdf', { id: fresh.id })).error.code).toBe('CONFLICT');

    const result = await saveResult('QC-KEEPFILE');
    await runPendingJobs(env);
    expect((await call(VIEW_B, 'serialQcResults.pdf', { id: result.id })).error.code).toBe(
      'NOT_FOUND',
    );
    // Selama berkas PDF lama ada, status pending (sedang dibuat ulang) maupun failed tetap mengizinkan unduh.
    await env.DB.prepare("UPDATE serial_qc_results SET pdf_state = 'pending' WHERE id = ?")
      .bind(result.id)
      .run();
    expect((await call(W, 'serialQcResults.pdf', { id: result.id })).ok).toBe(true);
    await env.DB.prepare("UPDATE serial_qc_results SET pdf_state = 'failed' WHERE id = ?")
      .bind(result.id)
      .run();
    expect((await call(W, 'serialQcResults.pdf', { id: result.id })).ok).toBe(true);
  });

  test('berkas PDF yang bukan milik hasil ini ditolak (pdf_file_id menunjuk berkas lain)', async () => {
    const first = await saveResult('QC1');
    const second = await saveResult('QC2');
    await runPendingJobs(env);
    const other = await resultOf(second.id);
    await env.DB.prepare('UPDATE serial_qc_results SET pdf_file_id = ? WHERE id = ?')
      .bind(other.pdf_file_id, first.id)
      .run();
    expect((await call(W, 'serialQcResults.pdf', { id: first.id })).error.code).toBe('NOT_FOUND');
  });

  test('pdfFilename membersihkan nama', () => {
    expect(pdfFilename('SN-123')).toBe('qc-SN-123.pdf');
    expect(pdfFilename('a/b "c"\r\n..\\x')).toBe('qc-a_b_c_.._x.pdf');
    expect(pdfFilename('###')).toBe('qc-hasil.pdf');
    expect(pdfFilename('x'.repeat(300)).length).toBeLessThanOrEqual(87);
  });
});

describe('serialQcResults.regenerate', () => {
  test('pemegang serial: manage di BU saat ini: job baru, pending, token TETAP, PDF baru menggantikan yang lama, audit', async () => {
    const result = await saveResult();
    await runPendingJobs(env);
    const before = await resultOf(result.id);
    expect(before.pdf_state).toBe('ready');
    const jobsBefore = (await pdfJobs()).length;
    env.clock.advance(1000);
    const out = await call(MGR_A, 'serialQcResults.regenerate', { id: result.id });
    expect(out.ok).toBe(true);
    expect(out.data.pdfState).toBe('pending');
    expect(out.data.pdfAvailable).toBe(true);
    expect(out.data.publicUrl).toBe(`https://qc.test/hasil-qc/${result.public_token}`);
    // `serials.get` (SerialQcResultSummaryDto) juga melaporkan pdfAvailable = true walau sedang pending dibuat ulang.
    const serialGet = await call(VIEWER, 'serials.get', { id: result.serial_id });
    expect(serialGet.data.serial.qcResult.pdfState).toBe('pending');
    expect(serialGet.data.serial.qcResult.pdfAvailable).toBe(true);
    expect((await pdfJobs()).length).toBe(jobsBefore + 1);
    const mid = await resultOf(result.id);
    expect(mid.public_token).toBe(result.public_token);
    expect(mid.pdf_state).toBe('pending');
    const audit = await auditActions('serial.qc_pdf_regenerate');
    expect(audit).toEqual([
      {
        actor: MGR_A,
        action: 'serial.qc_pdf_regenerate',
        target: `serial:${result.serial_id}`,
        target_id: result.serial_id,
      },
    ]);
    await runPendingJobs(env);
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    expect(after.pdf_file_id).not.toBe(before.pdf_file_id);
    expect(after.public_token).toBe(result.public_token);
    expect(drivePdfs()).toHaveLength(1);
  });

  test('pembuatan ulang sesudah PDF gagal memulihkan', async () => {
    const result = await saveResult();
    await env.DB.prepare(
      "UPDATE serial_qc_results SET pdf_state = 'failed', pdf_error = 'x' WHERE id = ?",
    )
      .bind(result.id)
      .run();
    const out = await call(MGR_A, 'serialQcResults.regenerate', { id: result.id });
    expect(out.ok).toBe(true);
    const mid = await resultOf(result.id);
    expect(mid.pdf_state).toBe('pending');
    expect(mid.pdf_error).toBe('');
    await runPendingJobs(env);
    expect((await resultOf(result.id)).pdf_state).toBe('ready');
  });

  test('regenerate saat sudah pending (berurutan dan serentak) tidak menumpuk job atau audit baru', async () => {
    const result = await saveResult('QC-DEDUP');
    await runPendingJobs(env);
    const jobsBefore = (await pdfJobs()).length;
    const [a, b] = await Promise.all([
      call(MGR_A, 'serialQcResults.regenerate', { id: result.id }),
      call(MGR_A, 'serialQcResults.regenerate', { id: result.id }),
    ]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(a.data.pdfState).toBe('pending');
    expect(b.data.pdfState).toBe('pending');
    // Panggilan berikutnya selagi masih pending juga tidak menambah job.
    const again = await call(MGR_A, 'serialQcResults.regenerate', { id: result.id });
    expect(again.ok).toBe(true);
    expect(again.data.pdfState).toBe('pending');
    expect((await pdfJobs()).length).toBe(jobsBefore + 1);
    expect(await auditActions('serial.qc_pdf_regenerate')).toHaveLength(1);
  });

  test('hak: serial: edit/view saja, manage hanya di BU lain, atau di luar BU = ditolak; manage pada BU saat ini lolos', async () => {
    const result = await saveResult();
    await runPendingJobs(env);
    const jobsBefore = (await pdfJobs()).length;
    expect((await call(W, 'serialQcResults.regenerate', { id: result.id })).error.code).toBe(
      'FORBIDDEN',
    );
    expect((await call(VIEWER, 'serialQcResults.regenerate', { id: result.id })).error.code).toBe(
      'FORBIDDEN',
    );
    expect((await call(SERVICE, 'serialQcResults.regenerate', { id: result.id })).ok).toBe(false);
    expect((await call(VIEW_B, 'serialQcResults.regenerate', { id: result.id })).ok).toBe(false);
    expect((await call(MGR_B, 'serialQcResults.regenerate', { id: result.id })).error.code).toBe(
      'NOT_FOUND',
    );
    // Serial pindah ke BU B (riwayat A+B): MGR_A (manage A saja) ditolak FORBIDDEN, MIXED ditolak, MGR_B (manage BU kini) boleh.
    await moveToB(result.serial_id);
    expect((await call(MIXED, 'serialQcResults.regenerate', { id: result.id })).error.code).toBe(
      'FORBIDDEN',
    );
    expect((await call(MGR_A, 'serialQcResults.regenerate', { id: result.id })).error.code).toBe(
      'FORBIDDEN',
    );
    expect((await pdfJobs()).length).toBe(jobsBefore);
    expect(await auditActions('serial.qc_pdf_regenerate')).toHaveLength(0);
    expect((await call(MGR_B, 'serialQcResults.regenerate', { id: result.id })).ok).toBe(true);
    expect((await pdfJobs()).length).toBe(jobsBefore + 1);
    expect((await call(MGR_A, 'serialQcResults.regenerate', { id: 'tidak-ada' })).error.code).toBe(
      'NOT_FOUND',
    );
  });
});

describe('serialQcResults.revoke', () => {
  test('serial: manage pada semua BU riwayat: tautan publik mati, idempoten, audit sekali', async () => {
    const result = await saveResult();
    const page = () =>
      app.request(
        `https://qc.test/api/public/qc-results/${result.public_token}`,
        {},
        { ...env, clientIp: '203.0.113.50' },
      );
    expect((await page()).status).toBe(200);
    env.clock.advance(1000);
    const out = await call(ADMIN, 'serialQcResults.revoke', { id: result.id });
    expect(out.ok).toBe(true);
    expect(out.data).toMatchObject({ revoked: true });
    expect(out.data.publicUrl).toBeUndefined();
    const revokedAt = (await resultOf(result.id)).revoked_at;
    expect(revokedAt).not.toBe('');
    expect((await page()).status).toBe(404);
    env.clock.advance(5000);
    const again = await call(ADMIN, 'serialQcResults.revoke', { id: result.id });
    expect(again.ok).toBe(true);
    expect((await resultOf(result.id)).revoked_at).toBe(revokedAt);
    const audit = await auditActions('serial.qc_revoke');
    expect(audit).toEqual([
      {
        actor: ADMIN,
        action: 'serial.qc_revoke',
        target: `serial:${result.serial_id}`,
        target_id: result.serial_id,
      },
    ]);
    // Membuat ulang PDF tidak menghidupkan kembali tautan, dan token tak berubah.
    await call(MGR_A, 'serialQcResults.regenerate', { id: result.id });
    expect((await resultOf(result.id)).revoked_at).toBe(revokedAt);
    expect((await page()).status).toBe(404);
  });

  test('hak: serial: edit/view tidak boleh mencabut; manage harus mencakup SEMUA BU riwayat', async () => {
    const result = await saveResult();
    expect((await call(W, 'serialQcResults.revoke', { id: result.id })).error.code).toBe(
      'FORBIDDEN',
    );
    expect((await call(VIEWER, 'serialQcResults.revoke', { id: result.id })).error.code).toBe(
      'FORBIDDEN',
    );
    expect((await resultOf(result.id)).revoked_at).toBe('');
    await moveToB(result.serial_id);
    // Manager A saja: BU B ada di riwayat, jadi tak berhak.
    expect((await call(MGR_A, 'serialQcResults.revoke', { id: result.id })).error.code).toBe(
      'FORBIDDEN',
    );
    expect((await resultOf(result.id)).revoked_at).toBe('');
    expect((await call(MGR_AB, 'serialQcResults.revoke', { id: result.id })).ok).toBe(true);
    expect((await resultOf(result.id)).revoked_at).not.toBe('');
    expect((await call(MGR_AB, 'serialQcResults.revoke', { id: 'tidak-ada' })).error.code).toBe(
      'NOT_FOUND',
    );
  });
});
