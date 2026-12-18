import type { Env } from '@server/core/env';
import { parseQcFieldsJson } from '@server/modules/qcform/model';
import type { SerialQcResultSummaryDto } from '@shared/contract';
import type { QcAnswers } from '@shared/qc-form';

interface ResultRow {
  id: string;
  version_id: string;
  answers_json: string;
  verdict: string;
  fail_note: string;
  public_token: string;
  pdf_state: string;
  revoked_at: string;
  created_at: string;
  created_by: string;
  form_name: string | null;
  version: number | string | null;
  fields_json: string | null;
}

function parseAnswers(text: string): QcAnswers {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const answers: QcAnswers = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') answers[key] = value;
      else if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
        answers[key] = value as string[];
      }
    }
    return answers;
  } catch {
    return {};
  }
}

/**
 * Hasil Form QC terbaru yang hidup untuk satu serial (`null` bila belum ada). Pemanggil sudah memastikan pengguna boleh
 * membaca serial itu; `publicUrl` hanya ada bila tautan belum dicabut dan `APP_ORIGIN` terisi.
 */
export async function loadLatestQcResult(
  env: Env,
  serialId: string,
): Promise<SerialQcResultSummaryDto | null> {
  const row = await env.DB.prepare(
    "SELECT r.id, r.version_id, r.answers_json, r.verdict, r.fail_note, r.public_token, r.pdf_state, r.revoked_at, r.created_at, r.created_by, f.name AS form_name, v.version, v.fields_json FROM serial_qc_results r LEFT JOIN qc_forms f ON f.id = r.form_id LEFT JOIN qc_form_versions v ON v.id = r.version_id WHERE r.serial_id = ? AND r.deleted_at = '' ORDER BY r.created_at DESC, r.id DESC LIMIT 1",
  )
    .bind(serialId)
    .first<ResultRow>();
  if (!row) return null;
  const pdfState = row.pdf_state.trim();
  const origin = (env.APP_ORIGIN ?? '').replace(/\/+$/, '');
  return {
    id: row.id.trim(),
    versionId: row.version_id.trim(),
    formName: row.form_name ?? '',
    version: Number(row.version ?? 0),
    verdict: row.verdict.trim() === 'fail' ? 'fail' : 'pass',
    failNote: row.fail_note,
    answers: parseAnswers(row.answers_json),
    fields: parseQcFieldsJson(row.fields_json ?? ''),
    pdfState: pdfState === 'ready' || pdfState === 'failed' ? pdfState : 'pending',
    ...(row.revoked_at.trim() === '' && origin !== ''
      ? { publicUrl: `${origin}/hasil-qc/${row.public_token.trim()}` }
      : {}),
    createdAt: row.created_at,
    createdBy: row.created_by,
  };
}
