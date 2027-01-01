import type { DbStatement, Preparer } from '@server/core/db';
import type { Env } from '@server/core/env';
import { newId } from '@server/core/id';
import { liveWhere } from '@server/core/soft-delete';
import { parseQcFieldsJson } from '@server/modules/qcform/model';
import { findQcFormAny, findQcFormVersion } from '@server/modules/qcform/repo';
import type { SerialRowQcForm } from '@shared/contract';
import {
  QC_FORM_LIMITS,
  type QcAnswers,
  type QcFormField,
  validateQcAnswers,
} from '@shared/qc-form';
import { BIDI_RANGES } from '@shared/text';
import { serialQcPdfJobStmt } from './qc-pdf/job';

export const QC_FORM_REQUIRED_MESSAGE = 'Isi Form QC dulu';
export const QC_FORM_NOT_ALLOWED_MESSAGE = 'Tipe ini tidak memakai Form QC';
export const QC_VERSION_MESSAGE = 'Versi Form QC tidak dikenal';
export const QC_FAIL_NOTE_MESSAGE = 'Catatan wajib diisi bila hasilnya Tidak lolos';

/** Rencana satu hasil Form QC yang sudah tervalidasi; `resultId` dan `token` dibuat sekali per rencana. */
export interface QcResultPlan {
  resultId: string;
  /** Token tautan publik: 16 byte acak, base64url tanpa padding (22 karakter). */
  token: string;
  formId: string;
  versionId: string;
  answersJson: string;
  verdict: 'pass' | 'fail';
  failNote: string;
}

export type QcResolve = { ok: true; plan: QcResultPlan | null } | { ok: false; message: string };

function isBidiCode(code: number): boolean {
  return BIDI_RANGES.some(([from, to]) => code >= from && code <= to);
}

/**
 * Membersihkan teks bebas: karakter kontrol dan pengatur arah teks dibuang, tetapi baris baru dipertahankan
 * (`\r\n` dan `\r` menjadi `\n`), lalu dipangkas.
 */
export function cleanQcText(text: string): string {
  const unified = text.replace(/\r\n?/g, '\n');
  let result = '';
  for (let i = 0; i < unified.length; i++) {
    const code = unified.charCodeAt(i);
    if (code === 0x0a) {
      result += '\n';
      continue;
    }
    const control =
      code <= 0x1f ||
      code === 0x7f ||
      (code >= 0x80 && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029;
    if (control || isBidiCode(code)) continue;
    result += unified.charAt(i);
  }
  return result.trim();
}

function cleanAnswers(answers: QcAnswers, fields: readonly QcFormField[]): QcAnswers {
  const cleaned: QcAnswers = Object.create(null) as QcAnswers;
  const known = new Set(fields.map((f) => f.key));
  // Kunci tak dikenal dipertahankan agar `validateQcAnswers` yang menolaknya.
  for (const key of [
    ...fields.map((f) => f.key),
    ...Object.keys(answers).filter((k) => !known.has(k)),
  ]) {
    if (!Object.hasOwn(answers, key)) continue;
    const value: unknown = answers[key];
    if (value === undefined) continue;
    if (typeof value === 'string') cleaned[key] = cleanQcText(value);
    else if (Array.isArray(value)) {
      cleaned[key] = value
        .filter((item): item is string => typeof item === 'string')
        .map(cleanQcText);
    }
  }
  return cleaned;
}

async function itemQcFormState(
  db: Preparer,
  itemId: string,
): Promise<{ formId: string; active: boolean } | null> {
  const row = await db
    .prepare(
      `SELECT i.qc_form_id AS form_id, f.status FROM items i JOIN qc_forms f ON f.id = i.qc_form_id WHERE i.id = ? AND ${liveWhere('i')} AND ${liveWhere('f')}`,
    )
    .bind(itemId)
    .first<{ form_id: string | null; status: string | null }>();
  const formId = (row?.form_id ?? '').trim();
  if (formId === '') return null;
  return { formId, active: (row?.status ?? '').trim() === 'active' };
}

/** Form QC hidup aktif yang ditautkan ke item; `''` bila item tanpa form, nonaktif, atau terhapus. */
export async function itemQcFormId(db: Preparer, itemId: string): Promise<string> {
  const state = await itemQcFormState(db, itemId);
  return state?.active ? state.formId : '';
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Buffer.from(bytes).toString('base64url');
}

/**
 * Memvalidasi `qcForm` satu baris terhadap item:
 * - `qcForm` WAJIB hanya bila Tipe tertaut ke form HIDUP dan AKTIF (selaras `serials.itemOptions` & katalog);
 * - bila Tipe tertaut ke form HIDUP dan AKTIF: hanya versi milik form itu yang diterima (`isLinked`); versi milik form
 *   lain (aktif, nonaktif, maupun terhapus) ditolak (`QC_VERSION_MESSAGE`);
 * - bila Tipe tidak punya form hidup aktif: terima hanya bila versi milik form tertaut (`isLinked`, mis. form nonaktif)
 *   ATAU form pemilik versi sudah tidak hidup-aktif (draf basi sebelum form dinonaktifkan/dihapus, spek §8.7); tolak
 *   versi milik form lain yang masih hidup dan aktif (mencegah mass assignment).
 * Tanpa efek; penolakan = `{ ok: false, message }`.
 */
export async function resolveQcResult(
  env: Env,
  itemId: string,
  qcForm: SerialRowQcForm | undefined,
  /** Impor: baris tanpa isian diterima walau item berform. */
  optional = false,
): Promise<QcResolve> {
  const state = await itemQcFormState(env.DB, itemId);
  if (qcForm === undefined) {
    return state?.active && !optional
      ? { ok: false, message: QC_FORM_REQUIRED_MESSAGE }
      : { ok: true, plan: null };
  }
  const version = await findQcFormVersion(env.DB, qcForm.versionId);
  if (!version) return { ok: false, message: QC_VERSION_MESSAGE };
  const ownerForm = await findQcFormAny(env.DB, version.formId);
  if (!ownerForm) return { ok: false, message: QC_VERSION_MESSAGE };
  const ownerLiveActive = ownerForm.deletedAt === '' && ownerForm.status === 'active';
  const isLinked = state !== null && version.formId === state.formId;
  if (state?.active && !isLinked) {
    return { ok: false, message: QC_VERSION_MESSAGE };
  }
  if (!isLinked && ownerLiveActive) {
    return {
      ok: false,
      message: state === null ? QC_FORM_NOT_ALLOWED_MESSAGE : QC_VERSION_MESSAGE,
    };
  }
  const fields = parseQcFieldsJson(version.fieldsJson);
  const answers = cleanAnswers(qcForm.answers, fields);
  const problem = validateQcAnswers(fields, answers, qcForm.verdict);
  if (problem !== null) return { ok: false, message: problem };
  const failNote = cleanQcText(qcForm.failNote);
  if (qcForm.verdict === 'fail' && failNote === '') {
    return { ok: false, message: QC_FAIL_NOTE_MESSAGE };
  }
  if ([...failNote].length > QC_FORM_LIMITS.failNoteMax) {
    return {
      ok: false,
      message: `Catatan maksimal ${QC_FORM_LIMITS.failNoteMax} karakter`,
    };
  }
  return {
    ok: true,
    plan: {
      resultId: newId(),
      token: newToken(),
      formId: version.formId,
      versionId: version.id,
      answersJson: JSON.stringify(answers),
      verdict: qcForm.verdict,
      failNote,
    },
  };
}

/**
 * Pernyataan penyimpan hasil, menempel pada `eventId` (kejadian `recorded`/`recheck` dalam `batch()` yang sama). Tak
 * mengubah status serial: verdict hanya catatan. Job `serial_qc_pdf` ikut di batch yang sama (tak ada hasil tanpa job).
 */
export function qcResultStmts(
  env: Env,
  ctx: {
    serialId: string;
    eventId: string;
    plan: QcResultPlan;
    actorEmail: string;
    now: string;
  },
): { stmts: DbStatement[]; resultId: string; token: string } {
  const { plan } = ctx;
  return {
    resultId: plan.resultId,
    token: plan.token,
    stmts: [
      env.DB.prepare(
        "INSERT INTO serial_qc_results (id, serial_id, event_id, form_id, version_id, answers_json, verdict, fail_note, public_token, pdf_state, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)",
      ).bind(
        plan.resultId,
        ctx.serialId,
        ctx.eventId,
        plan.formId,
        plan.versionId,
        plan.answersJson,
        plan.verdict,
        plan.failNote,
        plan.token,
        ctx.now,
        ctx.actorEmail,
      ),
      serialQcPdfJobStmt(env, plan.resultId),
    ],
  };
}
