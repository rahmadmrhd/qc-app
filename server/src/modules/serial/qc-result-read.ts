import type { Env } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';
import { parseQcFieldsJson } from '@server/modules/qcform/model';
import type {
  SerialExistingDto,
  SerialItemQcFormDto,
  SerialQcResultSummaryDto,
} from '@shared/contract';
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

interface SeedRow {
  serial_id: string;
  version_id: string;
  answers_json: string;
  verdict: string;
  version: number | string | null;
  fields_json: string | null;
}

/**
 * Hasil terbaru yang hidup untuk BANYAK serial sekaligus (satu kueri), sebagai nilai awal cek ulang di Catat
 * (`serials.lookupMany`). Hanya yang dibutuhkan pembawa jawaban: versi, jawaban, isian versi itu, dan verdict (tanpa
 * token, catatan tidak lolos, atau tautan). Pemanggil sudah memastikan pengguna boleh membaca serial-serial itu.
 */
export async function loadLatestQcResultSeeds(
  env: Env,
  serialIds: readonly string[],
): Promise<Map<string, NonNullable<SerialExistingDto['qcResult']>>> {
  const seeds = new Map<string, NonNullable<SerialExistingDto['qcResult']>>();
  if (serialIds.length === 0) return seeds;
  const rows = await env.DB.prepare(
    `SELECT t.serial_id, t.version_id, t.answers_json, t.verdict, v.version, v.fields_json FROM (SELECT r.serial_id, r.version_id, r.answers_json, r.verdict, ROW_NUMBER() OVER (PARTITION BY r.serial_id ORDER BY r.created_at DESC, r.id DESC) AS rn FROM serial_qc_results r WHERE ${liveWhere('r')} AND r.serial_id IN (${serialIds.map(() => '?').join(', ')})) t LEFT JOIN qc_form_versions v ON v.id = t.version_id WHERE t.rn = 1`,
  )
    .bind(...serialIds)
    .all<SeedRow>();
  for (const row of rows.results) {
    seeds.set(row.serial_id.trim(), {
      versionId: row.version_id.trim(),
      version: Number(row.version ?? 0),
      answers: parseAnswers(row.answers_json),
      fields: parseQcFieldsJson(row.fields_json ?? ''),
      verdict: row.verdict.trim() === 'fail' ? 'fail' : 'pass',
    });
  }
  return seeds;
}

interface ItemActiveFormRow {
  item_id: string;
  form_id: string;
  name: string;
  version_id: string;
  version: number | string;
  fields_json: string;
}

/**
 * Definisi Form QC AKTIF terbaru milik sekumpulan Tipe hidup (satu kueri), tanpa menyaring status atau BU item.
 * Dipakai `serials.lookupMany` agar cek ulang tetap membawa definisi form meski item nonaktif atau di luar BU pemilih.
 */
export async function loadActiveQcFormsByItemIds(
  env: Env,
  itemIds: readonly string[],
): Promise<Map<string, SerialItemQcFormDto>> {
  const forms = new Map<string, SerialItemQcFormDto>();
  const unique = [...new Set(itemIds.filter((id) => id !== ''))];
  if (unique.length === 0) return forms;
  const rows = await env.DB.prepare(
    `SELECT i.id AS item_id, f.id AS form_id, f.name, v.id AS version_id, v.version, v.fields_json FROM items i JOIN qc_forms f ON f.id = i.qc_form_id JOIN qc_form_versions v ON v.id = f.current_version_id WHERE ${liveWhere('i')} AND ${liveWhere('f')} AND f.status = 'active' AND i.id IN (${unique.map(() => '?').join(', ')})`,
  )
    .bind(...unique)
    .all<ItemActiveFormRow>();
  for (const row of rows.results) {
    forms.set(row.item_id.trim(), {
      formId: row.form_id.trim(),
      name: row.name,
      versionId: row.version_id.trim(),
      version: Number(row.version),
      fields: parseQcFieldsJson(row.fields_json),
    });
  }
  return forms;
}
