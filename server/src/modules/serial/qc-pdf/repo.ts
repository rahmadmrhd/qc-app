import type { Db } from '@server/core/db';
import type { Env } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';
import { parseQcFieldsJson } from '@server/modules/qcform/model';
import { findQcFormAny, findQcFormVersion } from '@server/modules/qcform/repo';
import { formatBuLabel } from '@shared/business-units';
import { parseQcAnswersJson, type QcAnswers, type QcFormField } from '@shared/qc-form';
import { loadBuHistory, loadSerialRowAny, type SerialRow } from '../repo';

/**
 * Pemuat bersama hasil Form QC (job PDF, halaman publik, dan rute REST): satu tempat yang tahu cara merangkai hasil,
 * versi form, nomor unit, label Tipe/BU/lokasi, tanggal uji, pelaku, dan foto bukti entri itu. Hanya membaca.
 */

export interface QcResultRecord {
  id: string;
  serialId: string;
  eventId: string;
  formId: string;
  versionId: string;
  answers: QcAnswers;
  verdict: 'pass' | 'fail';
  failNote: string;
  publicToken: string;
  pdfState: 'pending' | 'ready' | 'failed';
  pdfFileId: string;
  pdfError: string;
  revokedAt: string;
  createdAt: string;
  createdBy: string;
}

interface ResultRow {
  id: string;
  serial_id: string;
  event_id: string;
  form_id: string;
  version_id: string;
  answers_json: string;
  verdict: string;
  fail_note: string;
  public_token: string;
  pdf_state: string;
  pdf_file_id: string;
  pdf_error: string;
  revoked_at: string;
  created_at: string;
  created_by: string;
}

const RESULT_COLUMNS =
  'id, serial_id, event_id, form_id, version_id, answers_json, verdict, fail_note, public_token, pdf_state, pdf_file_id, pdf_error, revoked_at, created_at, created_by';

/** Jawaban tersimpan -> `QcAnswers`; data rusak dibaca sebagai kosong (tampilan tak boleh gagal). */
export function parseAnswersJson(text: string): QcAnswers {
  return parseQcAnswersJson(text);
}

function toRecord(row: ResultRow): QcResultRecord {
  const pdfState = row.pdf_state.trim();
  return {
    id: row.id.trim(),
    serialId: row.serial_id.trim(),
    eventId: row.event_id.trim(),
    formId: row.form_id.trim(),
    versionId: row.version_id.trim(),
    answers: parseAnswersJson(row.answers_json),
    verdict: row.verdict.trim() === 'fail' ? 'fail' : 'pass',
    failNote: row.fail_note,
    publicToken: row.public_token.trim(),
    pdfState: pdfState === 'ready' || pdfState === 'failed' ? pdfState : 'pending',
    pdfFileId: row.pdf_file_id.trim(),
    pdfError: row.pdf_error,
    revokedAt: row.revoked_at.trim(),
    createdAt: row.created_at,
    createdBy: row.created_by,
  };
}

/** Hasil HIDUP menurut id (terhapus lunak = `null`). */
export async function findQcResult(db: Db, id: string): Promise<QcResultRecord | null> {
  const row = await db
    .prepare(`SELECT ${RESULT_COLUMNS} FROM serial_qc_results WHERE id = ? AND ${liveWhere()}`)
    .bind(id)
    .first<ResultRow>();
  return row ? toRecord(row) : null;
}

/** Hasil HIDUP menurut token publik (bentuk token sudah diperiksa pemanggil SEBELUM memanggil ini). */
export async function findQcResultByToken(db: Db, token: string): Promise<QcResultRecord | null> {
  const row = await db
    .prepare(
      `SELECT ${RESULT_COLUMNS} FROM serial_qc_results WHERE public_token = ? AND ${liveWhere()}`,
    )
    .bind(token)
    .first<ResultRow>();
  return row ? toRecord(row) : null;
}

/** Id hasil Form QC HIDUP (milik serial HIDUP) pada kejadian `eventId`; `null` bila entri tanpa form QC. */
export async function findQcResultIdByEvent(
  db: Db,
  serialId: string,
  eventId: string,
): Promise<string | null> {
  if (serialId === '' || eventId === '') return null;
  const row = await db
    .prepare(
      `SELECT r.id FROM serial_qc_results r JOIN serials s ON s.id = r.serial_id AND ${liveWhere('s')} WHERE r.serial_id = ? AND r.event_id = ? AND ${liveWhere('r')} LIMIT 1`,
    )
    .bind(serialId, eventId)
    .first<{ id: string }>();
  return row ? row.id.trim() : null;
}

/** Foto bukti entri hasil (urut unggah). `pending` = belum `done` dan belum `failed` (masih dikerjakan job foto). */
export interface QcResultPhoto {
  proofId: string;
  state: string;
  /** Id berkas (`files.id`) bila `done`, selain itu `''`. */
  fileId: string;
}

export interface QcResultView {
  record: QcResultRecord;
  serial: SerialRow;
  formName: string;
  version: number;
  fields: QcFormField[];
  /** Satu nomor, atau dua nomor pada unit berpasangan. */
  serials: string[];
  itemLabel: string;
  buLabel: string;
  /** BU pemegang serial saat hasil dicatat (sumber logo kop PDF). */
  buId: string;
  /** Perpindahan BU pada cek ulang (`data.bu` di kejadian); hanya ada bila BU berpindah. */
  buMove?: { from: string; to: string };
  locationLabel: string;
  /** `YYYY-MM-DD`. */
  testDate: string;
  photos: QcResultPhoto[];
}

interface EventRow {
  seq: number | string;
  type: string;
  occurred_on: string;
  created_at: string;
  data_json: string;
}

function parseData(text: string): Record<string, unknown> {
  const out = Object.create(null) as Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return out;
    const record = parsed as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!Object.hasOwn(record, key) || key === '__proto__') continue;
      out[key] = record[key];
    }
    return out;
  } catch {
    return out;
  }
}

/**
 * BU serial pada urutan kejadian `seq` menurut perpindahan (`data.bu`): tujuan pindah terakhir sebelum itu, atau asal
 * pindah pertama sesudahnya; `''` bila serial tak pernah pindah. Rentang `first_at`/`left_at` tak cukup karena serial
 * boleh kembali ke BU lama.
 */
async function buIdAtSeq(db: Db, serialId: string, seq: number): Promise<string> {
  const rows = await db
    .prepare(
      `SELECT e.seq, e.data_json FROM serial_events e JOIN serials s ON s.id = e.serial_id AND ${liveWhere('s')} WHERE e.serial_id = ? AND LOCATE('"bu":', e.data_json) > 0 ORDER BY e.seq`,
    )
    .bind(serialId)
    .all<{ seq: number | string; data_json: string }>();
  let found = '';
  for (const row of rows.results) {
    const move = parseData(row.data_json).bu as { fromId?: unknown; toId?: unknown } | undefined;
    const after = Number(row.seq) > seq;
    const id = after ? move?.fromId : move?.toId;
    if (after) return found !== '' ? found : typeof id === 'string' ? id.trim() : '';
    if (typeof id === 'string') found = id.trim();
  }
  return found;
}

/** Foto bukti entri ini: hanya untuk serial hidup (tabel anak diperiksa lewat induknya). */
async function loadPhotos(db: Db, serialId: string, eventId: string): Promise<QcResultPhoto[]> {
  const rows = await db
    .prepare(
      `SELECT p.id, p.state, p.file_id FROM serial_proof_photos p JOIN serials s ON s.id = p.serial_id AND ${liveWhere('s')} WHERE p.serial_id = ? AND p.event_id = ? ORDER BY p.created_at ASC, p.id ASC`,
    )
    .bind(serialId, eventId)
    .all<{ id: string; state: string; file_id: string }>();
  return rows.results.map((row) => ({
    proofId: row.id.trim(),
    state: row.state.trim(),
    fileId: row.file_id.trim(),
  }));
}

/**
 * Merangkai pandangan lengkap satu hasil. `null` bila serialnya tak ada. Serial TERHAPUS tetap dimuat (`serial.deleted_at`
 * terisi; pemanggil yang menolaknya) tetapi tanpa foto dan pelaku kejadian (tabel anak hanya dibaca untuk serial hidup).
 */
export async function loadQcResultView(
  env: Env,
  record: QcResultRecord,
): Promise<QcResultView | null> {
  const serial = await loadSerialRowAny(env.DB, record.serialId);
  if (!serial) return null;
  const [form, version] = await Promise.all([
    findQcFormAny(env.DB, record.formId),
    findQcFormVersion(env.DB, record.versionId),
  ]);
  const live = serial.deleted_at === '';
  const event = live
    ? await env.DB.prepare(
        `SELECT e.seq, e.type, e.occurred_on, e.created_at, e.data_json FROM serial_events e JOIN serials s ON s.id = e.serial_id AND ${liveWhere('s')} WHERE e.id = ? AND e.serial_id = ?`,
      )
        .bind(record.eventId, record.serialId)
        .first<EventRow>()
    : null;
  const data = parseData(event?.data_json ?? '{}');
  const rawBu =
    typeof data.bu === 'object' && data.bu !== null && !Array.isArray(data.bu)
      ? (data.bu as { fromId?: unknown; fromCode?: unknown; toId?: unknown; toCode?: unknown })
      : undefined;
  const fromId = typeof rawBu?.fromId === 'string' ? rawBu.fromId.trim() : '';
  const fromCode = typeof rawBu?.fromCode === 'string' ? rawBu.fromCode.trim() : '';
  const toId = typeof rawBu?.toId === 'string' ? rawBu.toId.trim() : '';
  const toCode = typeof rawBu?.toCode === 'string' ? rawBu.toCode.trim() : '';
  let buId = toId !== '' ? toId : serial.bu_id.trim();
  let buMove: { from: string; to: string } | undefined;
  let buLabel = formatBuLabel({ code: serial.bu_code, name: serial.bu_name });
  if (fromId !== '' || fromCode !== '' || toId !== '' || toCode !== '') {
    // Riwayat BU dan tabel BU memuat kode & nama BU asal maupun tujuan dari BU yang SAMA; bila BU tak dapat dimuat
    // (atau hanya kode yang tersimpan), tampilkan kode saja agar tidak mencampur kode dengan nama BU lain.
    const history = live ? await loadBuHistory(env.DB, record.serialId) : [];
    const byId = new Map(
      history.map((entry) => [
        entry.bu_id.trim(),
        { code: entry.bu_code.trim(), name: entry.bu_name.trim() },
      ]),
    );
    const serialBuId = serial.bu_id.trim();
    if (serialBuId !== '' && !byId.has(serialBuId)) {
      byId.set(serialBuId, { code: serial.bu_code.trim(), name: serial.bu_name.trim() });
    }
    const missingIds = [...new Set([fromId, toId].filter((id) => id !== '' && !byId.has(id)))];
    if (missingIds.length > 0) {
      const extra = await env.DB.prepare(
        `SELECT id, code, name FROM business_units WHERE id IN (${missingIds.map(() => '?').join(', ')})`,
      )
        .bind(...missingIds)
        .all<{ id: string; code: string; name: string }>();
      for (const row of extra.results) {
        byId.set(row.id.trim(), { code: row.code.trim(), name: row.name.trim() });
      }
    }
    const labelOf = (id: string, code: string): string => {
      const found = id !== '' ? byId.get(id) : undefined;
      if (found) return formatBuLabel({ code: found.code || code, name: found.name });
      return formatBuLabel({ code });
    };
    const fromLabel = labelOf(fromId, fromCode);
    const toLabel = labelOf(toId, toCode);
    if (toLabel !== '') buLabel = toLabel;
    if (fromLabel !== '' && toLabel !== '' && fromLabel !== toLabel) {
      buMove = { from: fromLabel, to: toLabel };
    }
  } else if (live) {
    // Kejadian tak membawa `data.bu`: turunkan BU pada waktu kejadian dari `serial_business_units`
    // (`first_at <= ts` dan `left_at = ''` atau `left_at > ts`); bila tak ada yang cocok jatuh ke BU saat ini.
    const eventTs = (event?.created_at ?? '').trim() || record.createdAt.trim();
    if (eventTs !== '') {
      const history = await loadBuHistory(env.DB, record.serialId);
      const movedTo = event ? await buIdAtSeq(env.DB, record.serialId, Number(event.seq)) : '';
      const matched = history.find((entry) =>
        movedTo !== ''
          ? entry.bu_id.trim() === movedTo
          : entry.first_at <= eventTs && (entry.left_at === '' || entry.left_at > eventTs),
      );
      if (matched) {
        buId = matched.bu_id.trim();
        buLabel = formatBuLabel({ code: matched.bu_code, name: matched.bu_name });
      }
    }
  }
  const eventLocation = typeof data.locationName === 'string' ? data.locationName : '';
  const serials = [serial.serial, ...(serial.serial2 === '' ? [] : [serial.serial2])];
  const eventType = event?.type.trim() ?? '';
  const useEventDate =
    eventType === 'recheck' ||
    eventType === 'recheck_pass' ||
    eventType === 'recheck_fail' ||
    eventType === 'report_failure';
  return {
    record,
    serial,
    formName: form?.name ?? '',
    version: version?.version ?? 0,
    fields: version ? parseQcFieldsJson(version.fieldsJson) : [],
    serials,
    itemLabel: `${serial.brand_name ?? ''} ${(serial.model ?? '').trim()}`.trim(),
    buLabel,
    buId,
    ...(buMove ? { buMove } : {}),
    locationLabel: eventLocation !== '' ? eventLocation : (serial.location_name ?? ''),
    testDate:
      useEventDate && event && event.occurred_on.trim() !== ''
        ? event.occurred_on.trim()
        : serial.test_date.trim(),
    photos: live ? await loadPhotos(env.DB, record.serialId, record.eventId) : [],
  };
}

/** Foto yang MASIH dikerjakan (belum `done`, belum `failed`): PDF belum boleh dibuat selama ada. */
export function hasPendingPhotos(photos: readonly QcResultPhoto[]): boolean {
  return photos.some((photo) => photo.state !== 'done' && photo.state !== 'failed');
}

/** Foto yang ikut tampil (selesai dan berkas ada), urut unggah; label `Foto <n>` menghitung hanya yang tampil. */
export function shownPhotos(
  photos: readonly QcResultPhoto[],
): { id: string; label: string; proofId: string }[] {
  return photos
    .filter((photo) => photo.state === 'done' && photo.fileId !== '')
    .map((photo, index) => ({
      id: photo.fileId,
      proofId: photo.proofId,
      label: `Foto ${index + 1}`,
    }));
}
