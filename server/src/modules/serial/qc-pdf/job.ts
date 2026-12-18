import { getBridge, viaBridge } from '@server/core/bridge-client';
import type { DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError, isAppError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { redactSecrets } from '@server/core/redact';
import { liveWhere } from '@server/core/soft-delete';
import { insertFileStmt } from '@server/modules/files/repo';
import { markFilesPendingDelete, purgePendingFilesById } from '@server/modules/files/service';
import { insertJobStmt } from '@server/modules/jobs/repo';
import { JOB_SYSTEM_ACTOR } from '@server/modules/jobs/service';
import type { JobHandler, StepContext, StepOutcome } from '../../jobs/consumer';
import { renderQcPdf } from './render';
import {
  findQcResult,
  hasPendingPhotos,
  loadQcResultView,
  type QcResultView,
  shownPhotos,
} from './repo';
import { ensureQcFormsFolder, photoForPdf, QC_PDF_MIME, readProofFileBytes } from './store';

/**
 * Job `serial_qc_pdf` (satu per permintaan pembuatan PDF hasil Form QC; `input` = `{ resultId }`; dibuat sistem), tiga
 * langkah yang masing-masing idempoten:
 * 0 = tunggu foto bukti entri itu `done`/`failed` (selama masih ada yang belum, job DITUNDA lewat lease, tanpa memajukan
 *     langkah dan tanpa menghabiskan percobaan; foto `failed` dilewati);
 * 1 = gambar PDF lalu unggah ke subfolder Drive `qc-forms` (nama unik per job; pengulangan sesudah unggah yang mungkin
 *     sudah sampai memakai berkas bernama sama, tidak mengunggah ganda);
 * 2 = SATU `batch()`: sisipkan baris `files` (pemilik `serialqc`) dan tandai hasil `ready`; berkas PDF lama hasil yang sama
 *     dibuang sesudahnya, jadi dua job untuk hasil yang sama menyisakan SATU berkas.
 * Kegagalan permanen: `pdf_state = 'failed'` + `pdf_error` (dibersihkan `redactSecrets`, maks. 200 karakter); berkas Drive
 * yang sudah terunggah tetapi tak jadi dipakai dibuang.
 */

const GENERIC_ERROR = 'PDF gagal dibuat. Coba lagi nanti.';
export const QC_PDF_ERROR_MAX = 200;
/** Jeda antar pemeriksaan foto bukti saat menunggu. */
export const QC_PDF_WAIT_SECONDS = 15;
/** Batas menunggu foto bukti selesai (sesudahnya PDF gagal dan dapat dibuat ulang). */
export const QC_PDF_WAIT_MAX_MS = 30 * 60 * 1000;

/** Pernyataan `INSERT` job `serial_qc_pdf` (`input` = `{ resultId }`; dibuat sistem, seperti `serialProofJobStmt`). */
export function serialQcPdfJobStmt(env: Env, resultId: string): DbStatement {
  const now = nowIso(env);
  return insertJobStmt(env.DB, {
    id: newId(),
    kind: 'serial_qc_pdf',
    status: 'queued',
    progress: 0,
    result: '',
    error: '',
    createdBy: JOB_SYSTEM_ACTOR,
    createdAt: now,
    updatedAt: now,
    input: JSON.stringify({ resultId }),
    state: '',
    step: 0,
    leaseUntil: 0,
  });
}

/**
 * Mengembalikan `pdf_state` ke `pending` (token publik tetap) lalu memasang job `serial_qc_pdf` baru dalam `batch()`
 * yang sama. Dipakai saat foto bukti entri berform QC diunggah ulang (`replace`) atau dicoba ulang (`retry`); job PDF
 * menunggu semua foto entri itu `done` atau `failed` sebelum menggambar PDF baru dan membuang yang lama.
 */
export function requeueQcPdfStmts(env: Env, resultId: string): DbStatement[] {
  return [
    env.DB.prepare(
      `UPDATE serial_qc_results SET pdf_state = 'pending', pdf_error = '' WHERE id = ? AND ${liveWhere()}`,
    ).bind(resultId),
    serialQcPdfJobStmt(env, resultId),
  ];
}

interface PdfJobState extends Record<string, unknown> {
  /** Epoch ms saat mulai menunggu foto (batas `QC_PDF_WAIT_MAX_MS`). */
  waitingSince?: number;
  /** Ditulis SEBELUM mengunggah: bila ada saat langkah unggah dimulai, langkah ini pengulangan (cek Drive dulu). */
  uploading?: boolean;
  driveId?: string;
  size?: number;
  /** Alasan ringkas galat terakhir (dibaca `onFail`). */
  lastError?: string;
}

const stateOf = (ctx: StepContext): PdfJobState => ctx.state as PdfJobState;

function resultIdOf(ctx: StepContext): string {
  try {
    const input: unknown = JSON.parse(ctx.job.input);
    const id = (input as { resultId?: unknown } | null)?.resultId;
    if (typeof id === 'string' && id !== '') return id;
  } catch {
    // jatuh ke galat di bawah
  }
  throw appError('INTERNAL', 'Masukan job PDF hasil Form QC tidak valid');
}

/** Teks galat untuk `pdf_error`: rahasia dan karakter kontrol dibuang, maks. 200 karakter. */
export function cleanPdfError(env: Env, text: string): string {
  const redacted = redactSecrets(text, env.SESSION_SECRET);
  let out = '';
  for (const ch of redacted) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 0x20 || (code >= 0x7f && code <= 0x9f) ? ' ' : ch;
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, QC_PDF_ERROR_MAX);
}

function remember(ctx: StepContext, error: unknown): never {
  stateOf(ctx).lastError = cleanPdfError(
    ctx.env,
    isAppError(error) ? error.message : GENERIC_ERROR,
  );
  throw error;
}

const SKIPPED: StepOutcome = { progress: 100, done: { result: 'dilewati' } };

/** Hasil hidup beserta serialnya yang hidup; selain itu job tak perlu mengerjakan apa pun. */
async function loadLiveView(ctx: StepContext): Promise<QcResultView | null> {
  const record = await findQcResult(ctx.env.DB, resultIdOf(ctx));
  if (!record) return null;
  const view = await loadQcResultView(ctx.env, record);
  return view && view.serial.deleted_at === '' ? view : null;
}

/** Foto masih dikerjakan = tunda (`wait`); lewat batas menunggu = gagal permanen. `null` bila semua foto sudah selesai. */
function waitForPhotos(ctx: StepContext, view: QcResultView): StepOutcome | null {
  const state = stateOf(ctx);
  if (!hasPendingPhotos(view.photos)) {
    state.waitingSince = undefined;
    return null;
  }
  const now = nowOf(ctx.env);
  state.waitingSince = typeof state.waitingSince === 'number' ? state.waitingSince : now;
  if (now - state.waitingSince > QC_PDF_WAIT_MAX_MS) {
    throw appError(
      'VALIDATION',
      'Foto bukti belum selesai diproses. Buat ulang PDF setelah foto selesai.',
    );
  }
  return { progress: 10, wait: { delaySeconds: QC_PDF_WAIT_SECONDS } };
}

async function waitStep(ctx: StepContext): Promise<StepOutcome> {
  const view = await loadLiveView(ctx);
  if (!view) return SKIPPED;
  return waitForPhotos(ctx, view) ?? { progress: 20 };
}

async function renderAndUploadStep(ctx: StepContext): Promise<StepOutcome> {
  const { env } = ctx;
  const state = stateOf(ctx);
  const view = await loadLiveView(ctx);
  if (!view) return SKIPPED;
  if (state.driveId) return { progress: 66 };
  // Foto dicoba ulang di antara dua langkah: tunggu lagi, jangan membuat PDF tanpa foto itu.
  const waiting = waitForPhotos(ctx, view);
  if (waiting) return waiting;

  const origin = (env.APP_ORIGIN ?? '').replace(/\/+$/, '');
  if (origin === '') throw appError('INTERNAL', 'APP_ORIGIN belum dikonfigurasi');
  const photos: Parameters<typeof renderQcPdf>[0]['photos'] = [];
  for (const shown of shownPhotos(view.photos)) {
    const file = await readProofFileBytes(env, shown.id, view.record.serialId);
    // Berkas foto yang hilang dari Drive diperlakukan seperti foto `failed`: dilewati, PDF tetap dibuat.
    if (!file) continue;
    const prepared = await photoForPdf(file.bytes, file.mime);
    photos.push({ bytes: prepared.bytes, mime: prepared.mime, label: shown.label });
  }
  const pdf = await renderQcPdf({
    formName: view.formName,
    version: view.version,
    fields: view.fields,
    answers: view.record.answers,
    verdict: view.record.verdict,
    failNote: view.record.failNote,
    serials: view.serials,
    itemLabel: view.itemLabel,
    buLabel: view.buLabel,
    ...(view.buMove ? { buMove: view.buMove } : {}),
    locationLabel: view.locationLabel,
    testDate: view.testDate,
    actor: view.actorName,
    publicUrl: `${origin}/hasil-qc/${view.record.publicToken}`,
    photos,
  });

  const folderId = await ensureQcFormsFolder(env);
  const name = `qc-${view.record.id}-${ctx.job.id}.pdf`;
  const bridge = getBridge(env);
  if (state.uploading) {
    // Pengulangan sesudah unggah yang mungkin sudah sampai ke Drive: pakai berkas bernama sama, jangan ganda.
    const page = await viaBridge(() => bridge.listFolder(folderId, { name, pageSize: 10 }));
    const existing = page.files.find((entry) => entry.name === name);
    if (existing) {
      state.driveId = existing.id;
      state.size = existing.size > 0 ? existing.size : pdf.length;
      await ctx.save();
      return { progress: 66 };
    }
  } else {
    state.uploading = true;
    await ctx.save();
  }
  const uploaded = await viaBridge(() => bridge.uploadFile(folderId, name, QC_PDF_MIME, pdf));
  state.driveId = uploaded.id;
  state.size = pdf.length;
  await ctx.save();
  return { progress: 66 };
}

async function finishStep(ctx: StepContext): Promise<StepOutcome> {
  const { env } = ctx;
  const state = stateOf(ctx);
  const resultId = resultIdOf(ctx);
  const record = await findQcResult(env.DB, resultId);
  if (!record) {
    // Hasil terhapus selagi job berjalan: berkas yang sudah terunggah tak dipakai siapa pun.
    await dropDriveFile(env, state);
    return SKIPPED;
  }
  if (!state.driveId || !state.size) throw appError('INTERNAL', 'Hasil unggah PDF tidak lengkap');
  const now = nowIso(env);
  const fileId = newId();
  await env.DB.batch([
    insertFileStmt(env.DB, {
      id: fileId,
      driveId: state.driveId,
      mime: QC_PDF_MIME,
      size: state.size,
      width: 0,
      height: 0,
      ownerType: 'serialqc',
      ownerId: record.id,
      createdAt: now,
      createdBy: JOB_SYSTEM_ACTOR,
      status: 'active',
    }),
    env.DB.prepare(
      `UPDATE serial_qc_results SET pdf_state = 'ready', pdf_file_id = ?, pdf_error = '' WHERE id = ? AND ${liveWhere()}`,
    ).bind(fileId, record.id),
  ]);
  await discardSupersededPdfs(env, record.id);
  return { progress: 100, done: { result: fileId } };
}

/**
 * Membuang PDF lama hasil ini: semua berkas `serialqc` aktif milik hasil selain yang kini ditunjuk `pdf_file_id`.
 * Dibaca SESUDAH batch penutup, jadi dua job serentak saling membersihkan tanpa pernah membuang berkas yang sedang dipakai.
 */
async function discardSupersededPdfs(env: Env, resultId: string): Promise<void> {
  const current = await findQcResult(env.DB, resultId);
  if (!current || current.pdfFileId === '') return;
  const rows = await env.DB.prepare(
    "SELECT id FROM files WHERE owner_type = 'serialqc' AND owner_id = ? AND status = 'active' AND id <> ?",
  )
    .bind(resultId, current.pdfFileId)
    .all<{ id: string }>();
  const ids = rows.results.map((row) => row.id.trim());
  if (ids.length === 0) return;
  await env.DB.batch(markFilesPendingDelete(env, ids));
  // Gagal membuang di Drive = tetap `pending_delete` dan dibuang pembersihan berikutnya (tak mengganggu hasil).
  await purgePendingFilesById(env, ids).catch((error: unknown) => {
    console.error(`PDF lama hasil Form QC ${resultId} gagal dibuang: ${String(error)}`);
  });
}

async function dropDriveFile(env: Env, state: PdfJobState): Promise<void> {
  if (!state.driveId) return;
  await viaBridge(() => getBridge(env).deleteFile(state.driveId as string)).catch(() => undefined);
}

export const serialQcPdfHandler: JobHandler = {
  async run(ctx) {
    try {
      switch (ctx.job.step) {
        case 0:
          return await waitStep(ctx);
        case 1:
          return await renderAndUploadStep(ctx);
        default:
          return await finishStep(ctx);
      }
    } catch (error) {
      return remember(ctx, error);
    }
  },
  async onFail(ctx) {
    const { env } = ctx;
    const state = stateOf(ctx);
    // Berkas Drive yang sudah terunggah tapi tak jadi dipakai dibuang agar percobaan ulang tak menggandakannya.
    await dropDriveFile(env, state);
    let resultId: string;
    try {
      resultId = resultIdOf(ctx);
    } catch {
      return;
    }
    const message = state.lastError ?? cleanPdfError(env, GENERIC_ERROR);
    await env.DB.prepare(
      `UPDATE serial_qc_results SET pdf_state = 'failed', pdf_error = ? WHERE id = ? AND ${liveWhere()}`,
    )
      .bind(message, resultId)
      .run();
  },
};
