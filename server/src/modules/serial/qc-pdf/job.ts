import { getBridge, viaBridge } from '@server/core/bridge-client';
import type { DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError, isAppError } from '@server/core/errors';
import { defaultStorage, type FileStorage, storeFor } from '@server/core/file-store';
import { newId } from '@server/core/id';
import { redactSecrets } from '@server/core/redact';
import { liveWhere } from '@server/core/soft-delete';
import { discardPlaced } from '@server/modules/files/placement';
import { findActiveFile, insertFileStmt } from '@server/modules/files/repo';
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
  /** Penyimpanan lokal: id baris `files` yang dialokasikan saat unggah (kunci berkas di disk) dan penanda isinya sudah tertulis. */
  fileId?: string;
  placed?: boolean;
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

/**
 * Saat job dilewati (mis. serial terhapus selagi job di antrean/berjalan): jangan biarkan `pdf_state` tertahan
 * `'pending'` selamanya (jika serial nanti dipulihkan, "Buat ulang PDF" mengabaikan status `pending`). Kembalikan ke
 * `'ready'` bila berkas lama masih terpasang (`pdf_file_id <> ''`), selain itu `'failed'`; hanya menyentuh baris hidup
 * yang masih `pdf_state = 'pending'`.
 */
async function settleSkippedPdfState(env: Env, resultId: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE serial_qc_results SET pdf_state = CASE WHEN pdf_file_id <> '' THEN 'ready' ELSE 'failed' END, pdf_error = CASE WHEN pdf_file_id <> '' THEN '' ELSE 'Serial terhapus saat PDF dibuat' END WHERE id = ? AND pdf_state = 'pending' AND ${liveWhere()}`,
  )
    .bind(resultId)
    .run();
}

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
  if (!view) {
    await settleSkippedPdfState(ctx.env, resultIdOf(ctx));
    return SKIPPED;
  }
  return waitForPhotos(ctx, view) ?? { progress: 20 };
}

async function renderAndUploadStep(ctx: StepContext): Promise<StepOutcome> {
  const { env } = ctx;
  const state = stateOf(ctx);
  const view = await loadLiveView(ctx);
  if (!view) {
    await dropUnattachedFile(env, state);
    await settleSkippedPdfState(env, resultIdOf(ctx));
    return SKIPPED;
  }
  if (state.driveId || state.placed) return { progress: 66 };
  // Foto dicoba ulang di antara dua langkah: tunggu lagi, jangan membuat PDF tanpa foto itu.
  const waiting = waitForPhotos(ctx, view);
  if (waiting) return waiting;

  const origin = (env.APP_ORIGIN ?? '').replace(/\/+$/, '');
  if (origin === '') throw appError('INTERNAL', 'APP_ORIGIN belum dikonfigurasi');
  const photos: Parameters<typeof renderQcPdf>[0]['photos'] = [];
  let unavailablePhotoCount = view.photos.filter(
    (photo) => photo.state === 'failed' || (photo.state === 'done' && photo.fileId === ''),
  ).length;
  for (const shown of shownPhotos(view.photos)) {
    const file = await readProofFileBytes(env, shown.id, view.record.serialId);
    // Berkas foto yang hilang dari Drive diperlakukan seperti foto `failed`: dilewati dan dicatat di lampiran PDF.
    if (!file) {
      unavailablePhotoCount++;
      continue;
    }
    const prepared = await photoForPdf(file.bytes, file.mime);
    photos.push({
      bytes: prepared.bytes,
      mime: prepared.mime,
      label: `Foto ${photos.length + 1}`,
    });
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
    ...(unavailablePhotoCount > 0 ? { unavailablePhotoCount } : {}),
  });

  if (defaultStorage(env) === 'local') {
    // Kunci lokal = id baris `files` (dialokasikan sekali); `put` atomik, jadi pengulangan cukup memeriksa `exists`.
    const fileId = state.fileId ?? newId();
    state.fileId = fileId;
    await ctx.save(); // id tercatat sebelum menulis: crash di antara keduanya tak meninggalkan berkas tanpa rujukan
    const local = storeFor(env, 'local');
    if (!(await local.exists(fileId))) await local.put(fileId, pdf, { size: pdf.length });
    state.placed = true;
    state.size = pdf.length;
    await ctx.save();
    return { progress: 66 };
  }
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
  const liveSerial = record
    ? await env.DB.prepare(`SELECT id FROM serials WHERE id = ? AND ${liveWhere()}`)
        .bind(record.serialId)
        .first<{ id: string }>()
    : null;
  if (!record || !liveSerial) {
    // Hasil atau serial terhapus selagi job berjalan: berkas yang sudah terunggah tak dipakai siapa pun.
    await dropUnattachedFile(env, state);
    await settleSkippedPdfState(env, resultId);
    return SKIPPED;
  }
  if (!(state.driveId || state.placed) || !state.size)
    throw appError('INTERNAL', 'Hasil unggah PDF tidak lengkap');
  // Idempoten: bila pengulangan terjadi sesudah batch komit (sebelum status job tersimpan), berkas aktif yang sama
  // (drive_id sama, atau id yang dialokasikan job untuk penyimpanan lokal) sudah terpasang sebagai `pdf_file_id`;
  // langsung selesai tanpa menyisipkan baris `files` kedua.
  if (record.pdfFileId !== '') {
    const attached = await findActiveFile(env, record.pdfFileId);
    if (
      attached?.ownerType === 'serialqc' &&
      attached.ownerId === record.id &&
      (state.placed ? attached.id === state.fileId : attached.driveId === state.driveId)
    ) {
      await discardSupersededPdfs(env, record.id);
      return { progress: 100, done: { result: attached.id } };
    }
  }
  const now = nowIso(env);
  const storage: FileStorage = state.placed ? 'local' : 'drive';
  const fileId = state.placed ? (state.fileId as string) : newId();
  await env.DB.batch([
    insertFileStmt(env.DB, {
      id: fileId,
      driveId: state.driveId ?? '',
      storage,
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
 * Membuang PDF lama hasil ini: semua berkas `serialqc` aktif milik hasil selain yang kini ditunjuk `pdf_file_id`
 * DAN bukan berkas Drive yang sama (`drive_id`). Best-effort: kegagalan pembersihan dicatat (rahasia dibersihkan) tanpa menggagalkan
 * langkah penutup.
 */
async function discardSupersededPdfs(env: Env, resultId: string): Promise<void> {
  try {
    const current = await findQcResult(env.DB, resultId);
    if (!current || current.pdfFileId === '') return;
    const attached = await findActiveFile(env, current.pdfFileId);
    if (!attached) return;
    const rows = await env.DB.prepare(
      "SELECT id FROM files WHERE owner_type = 'serialqc' AND owner_id = ? AND status = 'active' AND id <> ? AND NOT (storage = 'drive' AND drive_id = ?)",
    )
      .bind(resultId, current.pdfFileId, attached.driveId)
      .all<{ id: string }>();
    const ids = rows.results.map((row) => row.id.trim());
    if (ids.length === 0) return;
    await env.DB.batch(markFilesPendingDelete(env, ids));
    await purgePendingFilesById(env, ids);
  } catch (error: unknown) {
    console.error(
      `PDF lama hasil Form QC ${resultId} gagal dibuang: ${cleanPdfError(env, String(error))}`,
    );
  }
}

/** Membuang berkas hasil unggah job ini HANYA bila belum terpasang di baris `files` aktif mana pun. */
async function dropUnattachedFile(env: Env, state: PdfJobState): Promise<void> {
  try {
    if (state.placed && state.fileId) {
      const attached = await env.DB.prepare(
        "SELECT 1 AS present FROM files WHERE id = ? AND status = 'active' LIMIT 1",
      )
        .bind(state.fileId)
        .first<{ present: number }>();
      if (attached) return;
      await discardPlaced(
        env,
        { id: state.fileId, storage: 'local', driveId: '' },
        { permanent: true },
      );
      return;
    }
    if (!state.driveId) return;
    const attached = await env.DB.prepare(
      "SELECT 1 AS present FROM files WHERE drive_id = ? AND status = 'active' LIMIT 1",
    )
      .bind(state.driveId)
      .first<{ present: number }>();
    if (attached) return;
    await viaBridge(() => getBridge(env).deleteFile(state.driveId as string));
  } catch {
    // pembersihan best-effort
  }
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
    // Berkas Drive yang sudah terunggah tapi tak jadi dipakai dibuang; yang sudah terpasang di `files` aktif tetap utuh.
    await dropUnattachedFile(env, state);
    let resultId: string;
    try {
      resultId = resultIdOf(ctx);
    } catch {
      return;
    }
    const message = state.lastError ?? cleanPdfError(env, GENERIC_ERROR);
    // Hanya menandai `failed` bila masih `pending` (job gagal yang terlambat tak boleh menimpa hasil `ready`).
    await env.DB.prepare(
      `UPDATE serial_qc_results SET pdf_state = 'failed', pdf_error = ? WHERE id = ? AND pdf_state = 'pending' AND ${liveWhere()}`,
    )
      .bind(message, resultId)
      .run();
  },
};
