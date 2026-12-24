import { writeAudit } from '@server/core/audit';
import { isGuardFailure } from '@server/core/cas';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError, isAppError } from '@server/core/errors';
import type { RouteTable } from '@server/core/router';
import { liveWhere } from '@server/core/soft-delete';
import { readObject } from '@server/core/validate';
import type { UserContext } from '@server/modules/access/context';
import type {
  GetSerialQcResultInput,
  SerialQcResultDto,
  SerialQcResultPdfDto,
} from '@shared/contract';
import { canManageSerial } from './access';
import { involvedBuIds } from './bu-history';
import { previousChangedRowGuard } from './proof/repo';
import { serialQcPdfJobStmt } from './qc-pdf/job';
import {
  findQcResult,
  loadQcResultView,
  type QcResultRecord,
  type QcResultView,
  shownPhotos,
} from './qc-pdf/repo';
import { loadQcResultPdfFile, qcPdfFilename } from './qc-pdf/store';
import { loadReadableSerialRow } from './readable';

/**
 * Rute REST hasil Form QC (`serialQcResults.*`): detail, unduh PDF, buat ulang PDF, dan cabut tautan publik. Akses baca =
 * hak baca serial pemiliknya (BU saat ini atau riwayat; `loadReadableSerialRow`). Penolakan baca selalu `NOT_FOUND`
 * dengan pesan yang sama, baik hasil tak ada, serial di luar hak, maupun terhapus. Token mentah hanya keluar sebagai
 * `publicUrl` dan hanya lewat rute yang sudah memeriksa hak baca itu.
 */

const NOT_FOUND_MESSAGE = 'Hasil Form QC tidak ditemukan';
const NO_RIGHT_MESSAGE = 'Kamu tidak punya hak atas hasil Form QC ini';
const PDF_NOT_READY_MESSAGE = 'PDF belum siap';

export function validateGetSerialQcResult(raw: unknown): GetSerialQcResultInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  reader.done();
  return { id };
}

/** Hasil hidup yang serialnya boleh dibaca pemanggil; selain itu `NOT_FOUND` seragam. */
async function loadReadable(
  env: Env,
  user: UserContext,
  id: string,
): Promise<{ record: QcResultRecord; serial: Awaited<ReturnType<typeof loadReadableSerialRow>> }> {
  const record = await findQcResult(env.DB, id);
  if (!record) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  try {
    return { record, serial: await loadReadableSerialRow(env, user, record.serialId) };
  } catch (error) {
    if (isAppError(error) && error.code === 'NOT_FOUND') {
      throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
    }
    throw error;
  }
}

function publicUrlOf(env: Env, record: QcResultRecord): string | null {
  const origin = (env.APP_ORIGIN ?? '').replace(/\/+$/, '');
  return record.revokedAt === '' && origin !== ''
    ? `${origin}/hasil-qc/${record.publicToken}`
    : null;
}

export function toResultDto(env: Env, view: QcResultView): SerialQcResultDto {
  const { record } = view;
  const publicUrl = publicUrlOf(env, record);
  return {
    id: record.id,
    versionId: record.versionId,
    formName: view.formName,
    version: view.version,
    verdict: record.verdict,
    failNote: record.failNote,
    answers: record.answers,
    fields: view.fields,
    pdfState: record.pdfState,
    pdfAvailable: record.pdfFileId !== '',
    ...(publicUrl === null ? {} : { publicUrl }),
    createdAt: record.createdAt,
    createdBy: record.createdBy,
    serialId: record.serialId,
    serials: view.serials,
    itemLabel: view.itemLabel,
    testDate: view.testDate,
    revoked: record.revokedAt !== '',
    photos: shownPhotos(view.photos).map(({ id, label }) => ({ id, label })),
  };
}

async function dtoOf(env: Env, record: QcResultRecord): Promise<SerialQcResultDto> {
  const fresh = (await findQcResult(env.DB, record.id)) ?? record;
  const view = await loadQcResultView(env, fresh);
  if (!view) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  return toResultDto(env, view);
}

export async function getQcResult(
  env: Env,
  user: UserContext,
  input: GetSerialQcResultInput,
): Promise<SerialQcResultDto> {
  const { record } = await loadReadable(env, user, input.id);
  return dtoOf(env, record);
}

export { qcPdfFilename as pdfFilename };

export async function downloadQcResultPdf(
  env: Env,
  user: UserContext,
  input: GetSerialQcResultInput,
): Promise<SerialQcResultPdfDto> {
  const { record, serial } = await loadReadable(env, user, input.id);
  // Selama berkas PDF lama masih terpasang (`pdfFileId` ada), unduhan tetap diizinkan walau `pdfState` pending/failed.
  if (record.pdfFileId === '') {
    throw appError('CONFLICT', PDF_NOT_READY_MESSAGE);
  }
  const pdf = await loadQcResultPdfFile(env, record, serial.serial);
  if (!pdf) throw appError('NOT_FOUND', 'PDF tidak ditemukan');
  return { id: record.id, ...pdf };
}

/**
 * Buat ulang PDF: `serial: manage` pada BU SAAT INI serial. Menaruh job baru dan mengembalikan `pdfState` ke `pending`;
 * token publik TIDAK berubah (barcode tercetak tak boleh mati). PDF lama tetap ada sampai yang baru jadi. Bila status
 * sudah `pending`, kembalikan DTO tanpa menumpuk job baru.
 */
export async function regenerateQcResultPdf(
  env: Env,
  user: UserContext,
  input: GetSerialQcResultInput,
): Promise<SerialQcResultDto> {
  const { record, serial } = await loadReadable(env, user, input.id);
  if (serial.deleted_at !== '') throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  if (!canManageSerial(user, [serial.bu_id.trim()])) throw appError('FORBIDDEN', NO_RIGHT_MESSAGE);
  if (record.pdfState === 'pending') return dtoOf(env, record);
  try {
    await env.DB.batch([
      // Syarat `pdf_state <> 'pending'` di WHERE memastikan `ROW_COUNT()` = 0 walau `CLIENT_FOUND_ROWS` aktif,
      // sehingga dua permintaan serentak tidak menumpuk job atau audit ganda.
      env.DB.prepare(
        `UPDATE serial_qc_results SET pdf_state = 'pending', pdf_error = '' WHERE id = ? AND pdf_state <> 'pending' AND ${liveWhere()}`,
      ).bind(record.id),
      previousChangedRowGuard(env.DB),
      serialQcPdfJobStmt(env, record.id),
      writeAudit(env.DB, {
        ts: nowIso(env),
        actor: user.email,
        action: 'serial.qc_pdf_regenerate',
        target: `serial:${record.serialId}`,
        targetId: record.serialId,
        before: { resultId: record.id, pdfState: record.pdfState },
        after: { resultId: record.id, pdfState: 'pending' },
      }),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) {
      const fresh = await findQcResult(env.DB, record.id);
      if (!fresh) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
      return dtoOf(env, fresh);
    }
    throw error;
  }
  return dtoOf(env, record);
}

/**
 * Cabut tautan publik: `serial: manage` pada SEMUA BU riwayat serial. Mengisi `revoked_at`; idempoten (sudah dicabut =
 * tanpa perubahan dan tanpa audit). PDF yang sudah ada tetap dapat diunduh pengguna berhak.
 */
export async function revokeQcResultLink(
  env: Env,
  user: UserContext,
  input: GetSerialQcResultInput,
): Promise<SerialQcResultDto> {
  const { record, serial } = await loadReadable(env, user, input.id);
  if (serial.deleted_at !== '') throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  if (!canManageSerial(user, await involvedBuIds(env.DB, record.serialId))) {
    throw appError('FORBIDDEN', NO_RIGHT_MESSAGE);
  }
  if (record.revokedAt !== '') return dtoOf(env, record);
  const now = nowIso(env);
  try {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE serial_qc_results SET revoked_at = ? WHERE id = ? AND revoked_at = '' AND ${liveWhere()}`,
      ).bind(now, record.id),
      previousChangedRowGuard(env.DB),
      writeAudit(env.DB, {
        ts: now,
        actor: user.email,
        action: 'serial.qc_revoke',
        target: `serial:${record.serialId}`,
        targetId: record.serialId,
        before: { resultId: record.id, revoked: false },
        after: { resultId: record.id, revoked: true },
      }),
    ]);
  } catch (error) {
    // Dicabut serentak oleh orang lain (atau hasil terhapus): hasil akhirnya sama, jadi bukan galat.
    if (!isGuardFailure(error)) throw error;
  }
  return dtoOf(env, record);
}

type QcResultMethod =
  | 'serialQcResults.get'
  | 'serialQcResults.pdf'
  | 'serialQcResults.regenerate'
  | 'serialQcResults.revoke';

/** Pembaca serial: `serial: view` ATAU `serialservice: view`; hak BU dinilai handler (sama dengan `serials.get`). */
const READ_PERMISSION = {
  anyOf: [
    { module: 'serial', level: 'view' },
    { module: 'serialservice', level: 'view' },
  ],
} as const;

export function serialQcResultRoutes(): Pick<RouteTable, QcResultMethod> {
  return {
    'serialQcResults.get': {
      permission: READ_PERMISSION,
      validate: validateGetSerialQcResult,
      handler: (input, ctx) => getQcResult(ctx.env, ctx.user, input),
    },
    'serialQcResults.pdf': {
      permission: READ_PERMISSION,
      validate: validateGetSerialQcResult,
      handler: (input, ctx) => downloadQcResultPdf(ctx.env, ctx.user, input),
    },
    // Gerbang kasar `serial: manage`; hak pada BU saat ini dinilai handler.
    'serialQcResults.regenerate': {
      permission: { module: 'serial', level: 'manage' },
      validate: validateGetSerialQcResult,
      handler: (input, ctx) => regenerateQcResultPdf(ctx.env, ctx.user, input),
    },
    // Gerbang kasar `serial: manage`; hak pada SEMUA BU riwayat dinilai handler.
    'serialQcResults.revoke': {
      permission: { module: 'serial', level: 'manage' },
      validate: validateGetSerialQcResult,
      handler: (input, ctx) => revokeQcResultLink(ctx.env, ctx.user, input),
    },
  };
}
