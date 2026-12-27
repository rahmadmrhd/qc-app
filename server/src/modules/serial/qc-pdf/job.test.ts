import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { appError } from '@server/core/errors';
import { createLocalFileStore } from '@server/core/file-store';
import { newId } from '@server/core/id';
import { runPendingJobs } from '@server/jobs/runner';
import { loadUserContext } from '@server/modules/access/context';
import { insertFileStmt } from '@server/modules/files/repo';
import { ensureDriveFolder } from '@server/modules/files/service';
import { JOB_MAX_ATTEMPTS, runJobStep } from '@server/modules/jobs/consumer';
import { findJob } from '@server/modules/jobs/repo';
import { saveQcForm } from '@server/modules/qcform/service';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { encodePngRgba } from '../proof/png';
import {
  QC_PDF_ERROR_MAX,
  QC_PDF_WAIT_MAX_MS,
  serialQcPdfHandler,
  serialQcPdfJobStmt,
} from './job';
import { loadQcResultPdfFile } from './store';

// Job `serial_qc_pdf`: tunggu foto bukti, gambar PDF, unggah ke `qc-forms`, tandai `ready` (tiga langkah idempoten),
// lewat runner nyata dan klien Google palsu (`env.BRIDGE`).

setDefaultTimeout(90_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;

let env: TestEnv;
const W = SERIAL_USERS.writer;
const NOW = '2026-11-14T03:00:00.000Z';
const realError = console.error;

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

async function rows(sql: string, ...binds: unknown[]): Promise<Json[]> {
  return (
    await env.DB.prepare(sql)
      .bind(...binds)
      .all<Json>()
  ).results;
}

/** Hasil form tersimpan lewat `serials.saveBatch` (kejadian `recorded` + hasil + job PDF dalam satu batch). */
async function saveResult(extra: Record<string, unknown> = {}, serial = 'QC1'): Promise<Json> {
  const admin = await loadUserContext(env, 'admin@gmail.com');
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
  const out = (await restCall(env, W, 'serials.saveBatch', {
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
        ...extra,
      },
    ],
  })) as Json;
  expect(out.data.results[0].result).toBe('created');
  const [result] = await rows('SELECT * FROM serial_qc_results ORDER BY created_at DESC, id DESC');
  return result;
}

const pdfJobs = () => rows("SELECT * FROM jobs WHERE kind = 'serial_qc_pdf' ORDER BY id");
const jobOf = async (resultId: string): Promise<Json> => {
  const found = (await pdfJobs()).find((job) => JSON.parse(job.input).resultId === resultId);
  if (!found) throw new Error('job tidak ada');
  return found;
};
const resultOf = async (id: string): Promise<Json> =>
  (await rows('SELECT * FROM serial_qc_results WHERE id = ?', id))[0];

const drivePdfs = () =>
  [...env.BRIDGE.state.files.values()].filter(
    (file) => file.name.startsWith('qc-') && file.name.endsWith('.pdf') && !file.trashed,
  );

/** Menjalankan job sampai selesai/gagal; tiap galat sementara menunggu lease habis (jam terkendali). */
async function drain(): Promise<void> {
  for (let round = 0; round < JOB_MAX_ATTEMPTS + 2; round++) {
    await runPendingJobs(env);
    env.clock.advance(5 * 60_000);
  }
}

async function realPng(width = 64, height = 48): Promise<Uint8Array> {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = (i % width) * 3;
    rgba[i * 4 + 1] = Math.floor(i / width) * 4;
    rgba[i * 4 + 2] = 120;
    rgba[i * 4 + 3] = 255;
  }
  return encodePngRgba({ width, height, rgba });
}

/** Foto bukti entri hasil ini: `done` (berkas WebP nyata di Drive) atau status lain tanpa berkas. */
async function addPhoto(
  result: Json,
  state: 'done' | 'processing' | 'queued' | 'failed',
  id = newId(),
): Promise<string> {
  let fileId = '';
  if (state === 'done') fileId = await attachPhotoFile(result, id);
  await env.DB.prepare(
    'INSERT INTO serial_proof_photos (id, serial_id, event_id, state, created_by, created_at, updated_at, file_id, mime, last_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      id,
      result.serial_id,
      result.event_id,
      state,
      W,
      NOW,
      NOW,
      fileId,
      state === 'done' ? 'image/webp' : '',
      state === 'failed' ? 'Berkas rusak' : '',
    )
    .run();
  return id;
}

async function attachPhotoFile(result: Json, name: string): Promise<string> {
  const webp = await new Bun.Image(await realPng()).webp({ quality: 80 }).bytes();
  const folder = await ensureDriveFolder(env);
  const uploaded = await env.BRIDGE.uploadFile(folder, `proof-${name}.webp`, 'image/webp', webp);
  const fileId = newId();
  await insertFileStmt(env.DB, {
    id: fileId,
    driveId: uploaded.id,
    storage: 'drive',
    mime: 'image/webp',
    size: webp.length,
    width: 64,
    height: 48,
    ownerType: 'serialproof',
    ownerId: result.serial_id,
    createdAt: NOW,
    createdBy: W,
    status: 'active',
  }).run();
  return fileId;
}

async function finishPhoto(photoId: string, result: Json): Promise<void> {
  const fileId = await attachPhotoFile(result, photoId);
  await env.DB.prepare(
    "UPDATE serial_proof_photos SET state = 'done', file_id = ?, mime = 'image/webp' WHERE id = ?",
  )
    .bind(fileId, photoId)
    .run();
}

async function pageCount(pdfFileRowId: string): Promise<{ pages: number; bytes: Uint8Array }> {
  const [file] = await rows('SELECT drive_id FROM files WHERE id = ?', pdfFileRowId);
  const stored = env.BRIDGE.state.files.get(file.drive_id);
  if (!stored) throw new Error('berkas Drive tidak ada');
  const bytes = new Uint8Array(Buffer.from(stored.base64, 'base64'));
  return { pages: (await PDFDocument.load(bytes)).getPageCount(), bytes };
}

async function pdfTextOf(pdfFileRowId: string): Promise<string> {
  const { bytes } = await pageCount(pdfFileRowId);
  const doc = await PDFDocument.load(bytes);
  const parts: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    if (!contents) continue;
    const streams =
      contents instanceof PDFRawStream
        ? [contents]
        : 'asArray' in contents
          ? contents
              .asArray()
              .map((ref) => doc.context.lookup(ref))
              .filter((obj): obj is PDFRawStream => obj instanceof PDFRawStream)
          : [];
    for (const stream of streams) {
      const filter = stream.dict.get(PDFName.of('Filter'));
      const raw =
        filter?.toString() === '/FlateDecode' ? inflateSync(stream.contents) : stream.contents;
      const body = Buffer.from(raw).toString('latin1');
      for (const match of body.matchAll(/<([0-9A-Fa-f]+)>\s*Tj|\(([^)]*)\)\s*Tj/g)) {
        if (match[1]) parts.push(Buffer.from(match[1], 'hex').toString('latin1'));
        else if (match[2] !== undefined) parts.push(match[2]);
      }
    }
  }
  return parts.join('\n');
}

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse(NOW));
  await seedSerialWorld(env);
  console.error = () => undefined;
});

afterEach(() => {
  console.error = realError;
});

describe('pemasangan job', () => {
  test('hasil tersimpan membawa job serial_qc_pdf (dibuat sistem, input = resultId) di batch yang sama', async () => {
    const result = await saveResult();
    const jobs = await pdfJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ status: 'queued', created_by: 'system', step: 0 });
    expect(JSON.parse(jobs[0].input)).toEqual({ resultId: result.id });
    expect(result.pdf_state).toBe('pending');
  });

  test('serialQcPdfJobStmt: satu pernyataan INSERT job', async () => {
    const result = await saveResult();
    await env.DB.batch([serialQcPdfJobStmt(env, result.id)]);
    expect(await pdfJobs()).toHaveLength(2);
  });
});

describe('jalur sukses', () => {
  test('PDF dibuat SEKALI: berkas qc-forms, baris files serialqc, hasil ready', async () => {
    const result = await saveResult();
    const job = await jobOf(result.id);
    expect(await runPendingJobs(env)).toBe(1);
    expect((await findJob(env, job.id))?.status).toBe('done');
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    expect(after.pdf_error).toBe('');
    expect(after.pdf_file_id).not.toBe('');
    const files = await rows('SELECT * FROM files WHERE id = ?', after.pdf_file_id);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      owner_type: 'serialqc',
      owner_id: result.id,
      mime: 'application/pdf',
      status: 'active',
    });
    // Subfolder `qc-forms` dibuat otomatis dan dicatat di settings; tepat satu PDF di sana.
    const [setting] = await rows("SELECT value FROM settings WHERE `key` = 'QC_FORMS_FOLDER_ID'");
    expect(env.BRIDGE.state.folders.has(setting.value)).toBe(true);
    const pdfs = drivePdfs();
    expect(pdfs).toHaveLength(1);
    expect(pdfs[0]?.folderId).toBe(setting.value);
    const { pages, bytes } = await pageCount(after.pdf_file_id);
    expect(pages).toBe(1);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    // job yang sama tak dijalankan ulang
    expect(await runPendingJobs(env)).toBe(0);
    expect(drivePdfs()).toHaveLength(1);
  });

  test('pair: kedua SN masuk PDF (satu hasil, satu berkas)', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a1'").run();
    const result = await saveResult({ serial2: 'QC1B' });
    await runPendingJobs(env);
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    expect(drivePdfs()).toHaveLength(1);
  });

  test('galat sementara Drive diulang: tetap SATU berkas', async () => {
    const result = await saveResult();
    env.BRIDGE.failNext('uploadFile', new Error('Drive gangguan'));
    await drain();
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    expect(drivePdfs()).toHaveLength(1);
  });

  test('dua job untuk hasil yang sama menyisakan satu berkas (yang lama dibuang)', async () => {
    const result = await saveResult();
    await runPendingJobs(env);
    const first = await resultOf(result.id);
    env.clock.advance(1000);
    await env.DB.batch([serialQcPdfJobStmt(env, result.id)]);
    await runPendingJobs(env);
    const second = await resultOf(result.id);
    expect(second.pdf_state).toBe('ready');
    expect(second.pdf_file_id).not.toBe(first.pdf_file_id);
    expect(drivePdfs()).toHaveLength(1);
    const live = await rows(
      "SELECT id FROM files WHERE owner_type = 'serialqc' AND owner_id = ?",
      result.id,
    );
    expect(live.map((row) => row.id)).toEqual([second.pdf_file_id]);
  });

  test('cek ulang pindah BU lewat saveBatch: PDF memuat label BU asal -> BU tujuan (formatBuLabel)', async () => {
    await env.DB.prepare("UPDATE business_units SET name = 'Alfa' WHERE id = 'bu-a'").run();
    await env.DB.prepare("UPDATE business_units SET name = 'Beta' WHERE id = 'bu-b'").run();
    const first = await saveResult({}, 'QC-MOVE-1');
    await runPendingJobs(env);
    const firstText = await pdfTextOf((await resultOf(first.id)).pdf_file_id);
    expect(firstText).toContain('A - Alfa');
    expect(firstText).not.toContain('->');

    env.clock.advance(5000);
    const out = (await restCall(env, SERIAL_USERS.both, 'serials.saveBatch', {
      rows: [
        {
          clientId: cid(),
          serial: 'QC-MOVE-1',
          itemId: 'i-a1',
          buId: 'bu-b',
          testDate: '2026-11-12',
          locationId: 'loc-sby',
          sample: false,
          note: '',
          stickers: [],
          qcForm: {
            versionId: first.version_id,
            answers: { a: 'pindah lewat catat' },
            verdict: 'pass',
            failNote: '',
          },
        },
      ],
    })) as Json;
    expect(out.data.results[0].result).toBe('rechecked');
    const [latest] = await rows(
      'SELECT * FROM serial_qc_results WHERE serial_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
      first.serial_id,
    );
    expect(latest.id).not.toBe(first.id);
    await runPendingJobs(env);
    const after = await resultOf(latest.id);
    expect(after.pdf_state).toBe('ready');
    const movedText = await pdfTextOf(after.pdf_file_id);
    expect(movedText).toContain('A - Alfa -> B - Beta');

    // S7: hasil lama (dicatat saat di BU A, tanpa data.bu) tetap menampilkan BU A setelah serial pindah ke B,
    // juga bila PDF hasil lama dibuat ulang sesudah serial pindah BU.
    env.clock.advance(5000);
    await env.DB.batch([serialQcPdfJobStmt(env, first.id)]);
    await runPendingJobs(env);
    const regeneratedFirstText = await pdfTextOf((await resultOf(first.id)).pdf_file_id);
    expect(regeneratedFirstText).toContain('A - Alfa');
    expect(regeneratedFirstText).not.toContain('B - Beta');
  });

  test('cek ulang pindah BU lewat serials.act (recheck dan recheck_pass): PDF memuat BU asal -> BU tujuan dan tanggal aksi', async () => {
    await env.DB.prepare("UPDATE business_units SET name = 'Alfa' WHERE id = 'bu-a'").run();
    await env.DB.prepare("UPDATE business_units SET name = 'Beta' WHERE id = 'bu-b'").run();
    const first = await saveResult({}, 'QC-ACT-MOVE');
    await runPendingJobs(env);

    // Laporkan dulu agar kita menguji jalur recheck_pass (menutup laporan + pindah BU).
    const serialBefore = (
      await rows('SELECT updated_at FROM serials WHERE id = ?', first.serial_id)
    )[0];
    env.clock.advance(5000);
    const reported = (await restCall(env, SERIAL_USERS.both, 'serials.act', {
      id: first.serial_id,
      expectedUpdatedAt: serialBefore.updated_at,
      action: 'report_failure',
      occurredOn: '2026-11-10',
      message: 'Port bermasalah',
    })) as Json;
    expect(reported.ok).toBe(true);

    env.clock.advance(5000);
    const acted = (await restCall(env, SERIAL_USERS.both, 'serials.act', {
      id: first.serial_id,
      expectedUpdatedAt: reported.data.updatedAt,
      action: 'recheck_pass',
      occurredOn: '2026-11-13',
      message: 'Sudah beres',
      buId: 'bu-b',
      qcForm: {
        versionId: first.version_id,
        answers: { a: 'lolos setelah perbaikan' },
        verdict: 'pass',
        failNote: '',
      },
    })) as Json;
    expect(acted.ok).toBe(true);
    const [latest] = await rows(
      'SELECT * FROM serial_qc_results WHERE serial_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
      first.serial_id,
    );
    expect(latest.id).not.toBe(first.id);
    await runPendingJobs(env);
    const after = await resultOf(latest.id);
    expect(after.pdf_state).toBe('ready');
    const movedText = await pdfTextOf(after.pdf_file_id);
    expect(movedText).toContain('A - Alfa -> B - Beta');
    expect(movedText).toContain('2026-11-13');
  });
});

describe('foto bukti', () => {
  test('foto processing menunda: PDF belum dibuat, langkah tak maju dan percobaan tak habis; selesai = PDF memuat foto', async () => {
    const result = await saveResult();
    const photoId = await addPhoto(result, 'processing');
    const job = await jobOf(result.id);
    expect((await runJobStep(env, job.id, 1)).kind).toBe('waiting');
    const waiting = await findJob(env, job.id);
    expect(waiting).toMatchObject({ status: 'running', step: 0 });
    expect(waiting?.leaseUntil).toBeGreaterThan(Date.parse(NOW));
    expect(drivePdfs()).toHaveLength(0);
    expect((await resultOf(result.id)).pdf_state).toBe('pending');
    // Berulang kali menunggu tidak menghabiskan percobaan: tetap waiting walau `attempts` melewati batas.
    env.clock.advance(20_000);
    expect((await runJobStep(env, job.id, JOB_MAX_ATTEMPTS + 5)).kind).toBe('waiting');
    expect(await runPendingJobs(env)).toBe(0); // masih dalam jeda
    // Foto selesai: job melanjutkan dan PDF memuat lampiran foto (di bawah isian, JPEG hasil ubah WebP).
    await finishPhoto(photoId, result);
    env.clock.advance(60_000);
    expect(await runPendingJobs(env)).toBe(1);
    expect((await findJob(env, job.id))?.status).toBe('done');
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    const { pages, bytes } = await pageCount(after.pdf_file_id);
    expect(pages).toBe(1);
    expect(Buffer.from(bytes).includes('/DCTDecode')).toBe(true);
  });

  test('foto queued ikut menunda; lewat batas menunggu = gagal dengan pesan jelas', async () => {
    const result = await saveResult();
    await addPhoto(result, 'queued');
    const job = await jobOf(result.id);
    expect(await runPendingJobs(env)).toBe(1);
    expect((await findJob(env, job.id))?.status).toBe('running');
    env.clock.advance(QC_PDF_WAIT_MAX_MS + 60_000);
    await runPendingJobs(env);
    expect((await findJob(env, job.id))?.status).toBe('failed');
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('failed');
    expect(after.pdf_error).toContain('Foto bukti belum selesai');
    expect(drivePdfs()).toHaveLength(0);
  });

  test('foto failed dilewati: PDF tetap dibuat dengan catatan "1 foto bukti tidak tersedia"', async () => {
    const result = await saveResult();
    await addPhoto(result, 'failed');
    expect(await runPendingJobs(env)).toBe(1);
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    expect((await pageCount(after.pdf_file_id)).pages).toBe(1);
    expect(await pdfTextOf(after.pdf_file_id)).toContain('1 foto bukti tidak tersedia');
  });

  test('foto done + failed: hanya yang selesai dilampirkan dan yang gagal dicatat', async () => {
    const result = await saveResult();
    await addPhoto(result, 'failed');
    await addPhoto(result, 'done');
    await runPendingJobs(env);
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    expect((await pageCount(after.pdf_file_id)).pages).toBe(1);
    const text = await pdfTextOf(after.pdf_file_id);
    expect(text).toContain('Foto 1');
    expect(text).toContain('1 foto bukti tidak tersedia');
  });

  test('foto done yang berkasnya hilang di Drive dihitung sebagai tidak tersedia', async () => {
    const result = await saveResult();
    const photoId = await addPhoto(result, 'done');
    const [photo] = await rows('SELECT file_id FROM serial_proof_photos WHERE id = ?', photoId);
    const [file] = await rows('SELECT drive_id FROM files WHERE id = ?', photo.file_id);
    env.BRIDGE.state.files.delete(file.drive_id);
    await runPendingJobs(env);
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    expect(await pdfTextOf(after.pdf_file_id)).toContain('1 foto bukti tidak tersedia');
  });

  test('kejadian dengan data.bu.toId/toCode memuat nama BU yang sama; BU tak dikenal hanya menampilkan kode', async () => {
    await env.DB.prepare("UPDATE business_units SET name = 'Divisi Satu' WHERE id = 'bu-a'").run();
    await env.DB.prepare("UPDATE business_units SET name = 'Divisi Dua' WHERE id = 'bu-b'").run();
    const known = await saveResult({}, 'QC-BU-1');
    await env.DB.prepare('UPDATE serial_events SET data_json = ? WHERE id = ?')
      .bind(JSON.stringify({ bu: { toId: 'bu-b', toCode: 'B' } }), known.event_id)
      .run();
    await runPendingJobs(env);
    const knownText = await pdfTextOf((await resultOf(known.id)).pdf_file_id);
    expect(knownText).toContain('B - Divisi Dua');
    expect(knownText).not.toContain('Divisi Satu');

    const unknown = await saveResult({}, 'QC-BU-2');
    await env.DB.prepare('UPDATE serial_events SET data_json = ? WHERE id = ?')
      .bind(JSON.stringify({ bu: { toId: 'bu-hilang', toCode: 'Z' } }), unknown.event_id)
      .run();
    await runPendingJobs(env);
    const unknownText = await pdfTextOf((await resultOf(unknown.id)).pdf_file_id);
    expect(unknownText).toContain('\nZ\n');
    expect(unknownText).not.toContain('Divisi Satu');
  });
});

describe('idempotensi langkah penutup dan ketahanan onFail (D)', () => {
  test('finishStep idempoten: mengulang langkah penutup dengan driveId sama tidak menggandakan baris files atau membuang berkas terpasang', async () => {
    const result = await saveResult({}, 'QC-IDEM');
    await runPendingJobs(env);
    const first = await resultOf(result.id);
    const [file] = await rows(
      'SELECT id, drive_id, size FROM files WHERE id = ?',
      first.pdf_file_id,
    );
    const job = await jobOf(result.id);
    // Simulasi langkah 2 dijalankan ulang setelah batch komit (sebelum status job sempat ditulis).
    const outcome = await serialQcPdfHandler.run({
      env,
      job: { ...job, step: 2, input: JSON.stringify({ resultId: result.id }) },
      state: { driveId: file.drive_id, size: Number(file.size) },
      save: async () => undefined,
    });
    expect(outcome.done).toEqual({ result: file.id });
    const allFiles = await rows(
      "SELECT id, status FROM files WHERE owner_type = 'serialqc' AND owner_id = ?",
      result.id,
    );
    expect(allFiles).toEqual([{ id: file.id, status: 'active' }]);
    expect(drivePdfs()).toHaveLength(1);
  });

  test('finishStep memeriksa serial hidup: serial terhapus saat langkah penutup dilewati dan berkas belum terpasang dibuang', async () => {
    const result = await saveResult({}, 'QC-DEL-STEP2');
    const job = await jobOf(result.id);
    // Jalankan langkah 0 dan 1 dulu sehingga berkas Drive sudah terunggah tetapi belum masuk `files`.
    await runJobStep(env, job.id, 1);
    await runJobStep(env, job.id, 1);
    expect(drivePdfs()).toHaveLength(1);
    await env.DB.prepare('UPDATE serials SET deleted_at = ? WHERE id = ?')
      .bind(NOW, result.serial_id)
      .run();
    await runJobStep(env, job.id, 1);
    expect((await findJob(env, job.id))?.result).toBe('dilewati');
    expect((await resultOf(result.id)).pdf_file_id).toBe('');
    expect(drivePdfs()).toHaveLength(0);
  });

  test('kegagalan pembersihan PDF lama bersifat best-effort dan menyamarkan rahasia pada log', async () => {
    const result = await saveResult({}, 'QC-BESTEFFORT');
    await runPendingJobs(env);
    const logged: string[] = [];
    console.error = (...args: unknown[]) => logged.push(args.map(String).join(' '));
    env.clock.advance(1000);
    await env.DB.batch([serialQcPdfJobStmt(env, result.id)]);
    env.BRIDGE.failNext('deleteFile', new Error(`gagal hapus ${env.SESSION_SECRET}`));
    await runPendingJobs(env);
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    expect(logged.join('\n')).not.toContain(env.SESSION_SECRET);
  });

  test('onFail hanya menandai failed bila pdf_state pending dan tidak membuang driveId yang sudah terpasang di files aktif', async () => {
    const result = await saveResult({}, 'QC-ONFAIL');
    await runPendingJobs(env);
    const ready = await resultOf(result.id);
    const [file] = await rows('SELECT drive_id FROM files WHERE id = ?', ready.pdf_file_id);
    const job = await jobOf(result.id);
    await serialQcPdfHandler.onFail?.({
      env,
      job: { ...job, input: JSON.stringify({ resultId: result.id }) },
      state: { driveId: file.drive_id, lastError: 'Terlambat gagal' },
      save: async () => undefined,
    });
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    expect(after.pdf_error).toBe('');
    expect(after.pdf_file_id).toBe(ready.pdf_file_id);
    expect(drivePdfs()).toHaveLength(1);
  });
});

describe('kegagalan', () => {
  test('kegagalan permanen: pdf_state failed + pdf_error dibersihkan (rahasia dibuang, maks. 200 karakter)', async () => {
    const result = await saveResult();
    env.BRIDGE.failNext(
      'uploadFile',
      appError('VALIDATION', `bocor ${env.SESSION_SECRET} ${'x'.repeat(500)}`),
    );
    await runPendingJobs(env);
    const job = await jobOf(result.id);
    expect(job.status).toBe('failed');
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('failed');
    expect(after.pdf_error).not.toContain(env.SESSION_SECRET);
    expect(after.pdf_error).toContain('***');
    expect(after.pdf_error.length).toBeLessThanOrEqual(QC_PDF_ERROR_MAX);
    expect(after.pdf_file_id).toBe('');
    expect(drivePdfs()).toHaveLength(0);
  });

  test('galat sementara berulang habis percobaan: failed dengan pesan ramah, detail internal tak bocor', async () => {
    const result = await saveResult();
    const original = env.BRIDGE.uploadFile;
    env.BRIDGE.uploadFile = async () => {
      throw new Error('Drive gangguan rahasia-internal');
    };
    try {
      await drain();
    } finally {
      env.BRIDGE.uploadFile = original;
    }
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('failed');
    expect(after.pdf_error).toContain('Google Drive');
    expect(after.pdf_error).not.toContain('rahasia-internal');
    expect(drivePdfs()).toHaveLength(0);
  });

  test('APP_ORIGIN kosong = gagal permanen (QR tak dapat dibuat)', async () => {
    const result = await saveResult();
    const origin = env.APP_ORIGIN;
    env.APP_ORIGIN = '';
    try {
      await runPendingJobs(env);
    } finally {
      env.APP_ORIGIN = origin;
    }
    expect((await resultOf(result.id)).pdf_state).toBe('failed');
  });

  test('buat ulang sesudah gagal: job baru menghasilkan PDF dan menghapus pdf_error', async () => {
    const result = await saveResult();
    env.BRIDGE.failNext('uploadFile', appError('VALIDATION', 'gagal permanen'));
    await runPendingJobs(env);
    expect((await resultOf(result.id)).pdf_state).toBe('failed');
    env.clock.advance(1000);
    await env.DB.batch([serialQcPdfJobStmt(env, result.id)]);
    await runPendingJobs(env);
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    expect(after.pdf_error).toBe('');
  });

  test('hasil terhapus lunak atau serial terhapus: job dilewati tanpa berkas', async () => {
    const result = await saveResult();
    await env.DB.prepare('UPDATE serial_qc_results SET deleted_at = ? WHERE id = ?')
      .bind(NOW, result.id)
      .run();
    expect(await runPendingJobs(env)).toBe(1);
    expect((await jobOf(result.id)).result).toBe('dilewati');
    expect(drivePdfs()).toHaveLength(0);
    const second = await saveResult({}, 'QC2');
    await env.DB.prepare('UPDATE serials SET deleted_at = ? WHERE id = ?')
      .bind(NOW, second.serial_id)
      .run();
    await runPendingJobs(env);
    expect((await jobOf(second.id)).result).toBe('dilewati');
    expect((await resultOf(second.id)).pdf_state).toBe('failed');
    expect(drivePdfs()).toHaveLength(0);
  });

  test('S4: simpan -> hapus serial -> job dilewati -> pulihkan -> regenerate memasang job baru dan membuat PDF', async () => {
    const first = await saveResult({}, 'QC-DEL-RES');
    // Hapus serial sebelum job PDF sempat selesai.
    const removed = (await restCall(env, 'admin@gmail.com', 'serials.remove', {
      id: first.serial_id,
    })) as Json;
    expect(removed.ok).toBe(true);
    await runPendingJobs(env);
    expect((await jobOf(first.id)).result).toBe('dilewati');
    expect((await resultOf(first.id)).pdf_state).toBe('failed');

    // Pulihkan serial -> Buat ulang PDF tidak tertahan di pending, memasang job baru dan jadi ready.
    env.clock.advance(1000);
    const restored = (await restCall(env, 'admin@gmail.com', 'serials.restore', {
      id: first.serial_id,
    })) as Json;
    expect(restored.ok).toBe(true);
    const jobsBefore = (await pdfJobs()).length;
    const regen = (await restCall(env, 'admin@gmail.com', 'serialQcResults.regenerate', {
      id: first.id,
    })) as Json;
    expect(regen.ok).toBe(true);
    expect(regen.data.pdfState).toBe('pending');
    expect(regen.data.pdfAvailable).toBe(false);
    expect((await pdfJobs()).length).toBe(jobsBefore + 1);
    await runPendingJobs(env);
    const done = await resultOf(first.id);
    expect(done.pdf_state).toBe('ready');
    expect(done.pdf_file_id).not.toBe('');

    // Kasus berkas PDF lama sudah ada: regenerate -> hapus serial -> job dilewati -> kembali 'ready' (bukan stuck pending).
    env.clock.advance(1000);
    const regen2 = (await restCall(env, 'admin@gmail.com', 'serialQcResults.regenerate', {
      id: first.id,
    })) as Json;
    expect(regen2.ok).toBe(true);
    expect(regen2.data.pdfState).toBe('pending');
    expect(regen2.data.pdfAvailable).toBe(true);
    await restCall(env, 'admin@gmail.com', 'serials.remove', { id: first.serial_id });
    await runPendingJobs(env);
    const settled = await resultOf(first.id);
    expect(settled.pdf_state).toBe('ready');
    expect(settled.pdf_error).toBe('');
    expect(settled.pdf_file_id).toBe(done.pdf_file_id);
  });
});

describe('penyimpanan lokal (FILES_STORAGE_DEFAULT=local)', () => {
  beforeEach(() => {
    env.FILES_STORAGE_DEFAULT = 'local';
  });

  const localStore = () => createLocalFileStore(env.FILES_DIR as string);

  test('PDF ditulis ke disk (kunci = id baris files), tanpa Drive dan tanpa folder qc-forms; terbaca lewat loadQcResultPdfFile', async () => {
    const result = await saveResult();
    const job = await jobOf(result.id);
    expect(await runPendingJobs(env)).toBe(1);
    expect((await findJob(env, job.id))?.status).toBe('done');
    const after = await resultOf(result.id);
    expect(after.pdf_state).toBe('ready');
    const [file] = await rows('SELECT * FROM files WHERE id = ?', after.pdf_file_id);
    expect(file).toMatchObject({
      owner_type: 'serialqc',
      owner_id: result.id,
      mime: 'application/pdf',
      storage: 'local',
      drive_id: '',
      status: 'active',
    });
    expect(drivePdfs()).toHaveLength(0);
    expect(await rows("SELECT value FROM settings WHERE `key` = 'QC_FORMS_FOLDER_ID'")).toEqual([]);
    const stored = await localStore().get(after.pdf_file_id);
    expect(stored?.size).toBe(Number(file.size));
    const loaded = await loadQcResultPdfFile(
      env,
      { id: result.id, pdfFileId: after.pdf_file_id },
      'QC1',
    );
    expect(Buffer.from(loaded?.bytes.slice(0, 5) ?? []).toString()).toBe('%PDF-');
    expect(await runPendingJobs(env)).toBe(0);
  });

  test('dua job untuk hasil yang sama menyisakan satu berkas lokal (yang lama dibuang dari disk)', async () => {
    const result = await saveResult();
    await runPendingJobs(env);
    const first = await resultOf(result.id);
    env.clock.advance(1000);
    await env.DB.batch([serialQcPdfJobStmt(env, result.id)]);
    await runPendingJobs(env);
    const second = await resultOf(result.id);
    expect(second.pdf_state).toBe('ready');
    expect(second.pdf_file_id).not.toBe(first.pdf_file_id);
    expect(await localStore().exists(second.pdf_file_id)).toBe(true);
    expect(await localStore().exists(first.pdf_file_id)).toBe(false);
    const live = await rows(
      "SELECT id FROM files WHERE owner_type = 'serialqc' AND owner_id = ?",
      result.id,
    );
    expect(live.map((row) => row.id)).toEqual([second.pdf_file_id]);
  });

  test('pengulangan langkah penutup tidak menggandakan baris files; PDF tetap satu', async () => {
    const result = await saveResult();
    const job = await jobOf(result.id);
    await runPendingJobs(env);
    await env.DB.prepare(
      "UPDATE jobs SET status = 'running', step = 2, lease_until = 0 WHERE id = ?",
    )
      .bind(job.id)
      .run();
    await runPendingJobs(env);
    expect(
      await rows("SELECT id FROM files WHERE owner_type = 'serialqc' AND owner_id = ?", result.id),
    ).toHaveLength(1);
  });

  test('serial terhapus saat job berjalan: berkas lokal yang belum terpasang dibuang', async () => {
    const result = await saveResult({}, 'QC-DEL-LOCAL');
    const job = await jobOf(result.id);
    // Langkah 0 dan 1: PDF sudah ditulis ke disk tetapi belum masuk `files`.
    await runJobStep(env, job.id, 1);
    await runJobStep(env, job.id, 1);
    const objects = join(env.FILES_DIR as string, 'objects');
    const onDisk = () =>
      existsSync(objects)
        ? readdirSync(objects).flatMap((dir) => readdirSync(join(objects, dir)))
        : [];
    expect(onDisk()).toHaveLength(1);
    await env.DB.prepare('UPDATE serials SET deleted_at = ? WHERE id = ?')
      .bind(NOW, result.serial_id)
      .run();
    await runJobStep(env, job.id, 1);
    expect((await findJob(env, job.id))?.result).toBe('dilewati');
    expect((await resultOf(result.id)).pdf_file_id).toBe('');
    expect(onDisk()).toEqual([]);
  });
});
