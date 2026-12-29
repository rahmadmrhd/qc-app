import { CAS_FAIL_SQL } from '@server/core/cas';
import type { Db, DbStatement } from '@server/core/db';
import { deletedWhere, liveWhere } from '@server/core/soft-delete';
import { parseQcFieldsJson, type QcFormRecord } from './model';

// Akses basis data modul Form QC. Karena `items.save` juga dapat menulis `items.qc_form_id`, setiap perubahan tautan
// Tipe lewat modul ini ikut menaikkan `items.updated_at` (dan `updated_by`) agar tab Item yang usang ditolak 412.

const IN_CHUNK = 500;

interface FormRow {
  id: string;
  name: string;
  description: string;
  status: string;
  current_version_id: string;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string;
  deleted_by: string;
}

function toRecord(row: FormRow): QcFormRecord {
  return {
    id: row.id.trim(),
    name: row.name,
    description: row.description,
    status: row.status.trim() === 'inactive' ? 'inactive' : 'active',
    currentVersionId: row.current_version_id.trim(),
    createdAt: row.created_at,
    createdBy: row.created_by,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
  };
}

const FORM_COLUMNS =
  'id, name, description, status, current_version_id, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by';

/** Form menurut id, hidup maupun terhapus (pemanggil menilai `deletedAt`); `null` bila id tak dikenal. */
export async function findQcFormAny(db: Db, id: string): Promise<QcFormRecord | null> {
  const row = await db
    .prepare(`SELECT ${FORM_COLUMNS} FROM qc_forms WHERE id = ?`)
    .bind(id)
    .first<FormRow>();
  return row ? toRecord(row) : null;
}

/** Form HIDUP dengan nama persis `name` (selain `exceptId`), untuk pemeriksaan pulihkan. */
export async function findLiveFormByName(
  db: Db,
  name: string,
  exceptId: string,
): Promise<string | null> {
  const row = await db
    .prepare(`SELECT id FROM qc_forms WHERE name = ? AND id <> ? AND ${liveWhere()}`)
    .bind(name, exceptId)
    .first<{ id: string }>();
  return row ? row.id.trim() : null;
}

export interface QcFormVersionRecord {
  id: string;
  formId: string;
  version: number;
  fieldsJson: string;
}

interface VersionRow {
  id: string;
  form_id: string;
  version: number | string;
  fields_json: string;
}

function toVersion(row: VersionRow): QcFormVersionRecord {
  return {
    id: row.id.trim(),
    formId: row.form_id.trim(),
    version: Number(row.version),
    fieldsJson: row.fields_json,
  };
}

export async function findQcFormVersion(
  db: Db,
  versionId: string,
): Promise<QcFormVersionRecord | null> {
  if (versionId === '') return null;
  const row = await db
    .prepare('SELECT id, form_id, version, fields_json FROM qc_form_versions WHERE id = ?')
    .bind(versionId)
    .first<VersionRow>();
  return row ? toVersion(row) : null;
}

export interface QcFormVersionEntry extends QcFormVersionRecord {
  createdAt: string;
  createdBy: string;
}

/** Versi sebuah form, terbaru di atas (maks. `limit`), hanya yang bernomor di bawah `before` bila diisi. */
export async function listQcFormVersionRows(
  db: Db,
  formId: string,
  before: number | null,
  limit: number,
): Promise<QcFormVersionEntry[]> {
  const rows = await db
    .prepare(
      `SELECT id, form_id, version, fields_json, created_at, created_by FROM qc_form_versions WHERE form_id = ?${before === null ? '' : ' AND version < ?'} ORDER BY version DESC LIMIT ?`,
    )
    .bind(formId, ...(before === null ? [] : [before]), limit)
    .all<VersionRow & { created_at: string; created_by: string }>();
  return rows.results.map((row) => ({
    ...toVersion(row),
    createdAt: row.created_at,
    createdBy: row.created_by,
  }));
}

export function insertQcFormStmt(db: Db, form: QcFormRecord): DbStatement {
  return db
    .prepare(
      'INSERT INTO qc_forms (id, name, description, status, current_version_id, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      form.id,
      form.name,
      form.description,
      form.status,
      form.currentVersionId,
      form.createdAt,
      form.createdBy,
      form.updatedAt,
      form.updatedBy,
    );
}

/** Mengubah isi form; penjaga versi (`versionGuardStmt`) harus mendahului di `batch()` yang sama. */
export function updateQcFormStmt(db: Db, form: QcFormRecord): DbStatement {
  return db
    .prepare(
      'UPDATE qc_forms SET name = ?, description = ?, status = ?, current_version_id = ?, updated_at = ?, updated_by = ? WHERE id = ?',
    )
    .bind(
      form.name,
      form.description,
      form.status,
      form.currentVersionId,
      form.updatedAt,
      form.updatedBy,
      form.id,
    );
}

export function insertQcFormVersionStmt(
  db: Db,
  version: { id: string; formId: string; version: number; fieldsJson: string },
  createdAt: string,
  createdBy: string,
): DbStatement {
  return db
    .prepare(
      'INSERT INTO qc_form_versions (id, form_id, version, fields_json, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(version.id, version.formId, version.version, version.fieldsJson, createdAt, createdBy);
}

export interface FormCounts {
  itemCount: number;
  resultCount: number;
}

/** Hitungan Tipe hidup tertaut dan hasil pengisian hidup per form. */
export async function loadFormCounts(
  db: Db,
  formIds: readonly string[],
): Promise<Map<string, FormCounts>> {
  const counts = new Map<string, FormCounts>();
  const unique = [...new Set(formIds)];
  for (const id of unique) counts.set(id, { itemCount: 0, resultCount: 0 });
  for (let from = 0; from < unique.length; from += IN_CHUNK) {
    const chunk = unique.slice(from, from + IN_CHUNK);
    const marks = chunk.map(() => '?').join(',');
    const items = await db
      .prepare(
        `SELECT i.qc_form_id AS form_id, COUNT(*) AS n FROM items i WHERE ${liveWhere('i')} AND i.qc_form_id IN (${marks}) GROUP BY i.qc_form_id`,
      )
      .bind(...chunk)
      .all<{ form_id: string; n: number | string }>();
    for (const row of items.results) {
      const entry = counts.get(row.form_id.trim());
      if (entry) entry.itemCount = Number(row.n);
    }
    const results = await db
      .prepare(
        `SELECT r.form_id, COUNT(*) AS n FROM serial_qc_results r JOIN serials s ON s.id = r.serial_id AND ${liveWhere('s')} WHERE ${liveWhere('r')} AND r.form_id IN (${marks}) GROUP BY r.form_id`,
      )
      .bind(...chunk)
      .all<{ form_id: string; n: number | string }>();
    for (const row of results.results) {
      const entry = counts.get(row.form_id.trim());
      if (entry) entry.resultCount = Number(row.n);
    }
  }
  return counts;
}

export interface FormPageQuery {
  state: 'live' | 'deleted';
  status?: 'active' | 'inactive';
  /** Sudah dinormalkan huruf kecil; kosong = tanpa pencarian. */
  query: string;
  /** Kursor `<nama>\u001f<id>`; `null` = halaman pertama. */
  cursor: { name: string; id: string } | null;
  limit: number;
}

export interface FormListRow {
  record: QcFormRecord;
  version: number;
  fieldCount: number;
}

/** Satu halaman form (maks. `limit + 1` baris dikembalikan) terurut nama lalu id. */
export async function listFormRows(db: Db, page: FormPageQuery): Promise<FormListRow[]> {
  const binds: unknown[] = [];
  const where: string[] = [];
  if (page.status) {
    where.push('f.status = ?');
    binds.push(page.status);
  }
  if (page.query !== '') {
    where.push('LOCATE(?, LOWER(f.name)) > 0');
    binds.push(page.query);
  }
  if (page.cursor) {
    where.push('(f.name > ? OR (f.name = ? AND f.id > ?))');
    binds.push(page.cursor.name, page.cursor.name, page.cursor.id);
  }
  const extra = where.length > 0 ? ` AND ${where.join(' AND ')}` : '';
  const columns =
    'f.id, f.name, f.description, f.status, f.current_version_id, f.created_at, f.created_by, f.updated_at, f.updated_by, f.deleted_at, f.deleted_by, v.version AS version, v.fields_json AS fields_json';
  const result =
    page.state === 'live'
      ? await db
          .prepare(
            `SELECT ${columns} FROM qc_forms f LEFT JOIN qc_form_versions v ON v.id = f.current_version_id WHERE ${liveWhere('f')}${extra} ORDER BY f.name, f.id LIMIT ?`,
          )
          .bind(...binds, page.limit + 1)
          .all<FormRow & { version: number | string | null; fields_json: string | null }>()
      : await db
          .prepare(
            `SELECT ${columns} FROM qc_forms f LEFT JOIN qc_form_versions v ON v.id = f.current_version_id WHERE ${deletedWhere('f')}${extra} ORDER BY f.name, f.id LIMIT ?`,
          )
          .bind(...binds, page.limit + 1)
          .all<FormRow & { version: number | string | null; fields_json: string | null }>();
  return result.results.map((row) => ({
    record: toRecord(row),
    version: row.version === null ? 0 : Number(row.version),
    fieldCount: parseQcFieldsJson(row.fields_json ?? '[]').filter((f) => f.type !== 'section')
      .length,
  }));
}

export interface LinkedItem {
  id: string;
  brand: string;
  model: string;
  updatedAt: string;
}

interface LinkedItemRow {
  id: string;
  brand_name: string | null;
  model: string;
  updated_at: string;
}

/** Tipe HIDUP yang tertaut ke `formId`, terurut kunci item. */
export async function listLinkedItems(db: Db, formId: string): Promise<LinkedItem[]> {
  const rows = await db
    .prepare(
      `SELECT i.id, b.name AS brand_name, i.model, i.updated_at FROM items i LEFT JOIN brands b ON b.id = i.brand_id WHERE ${liveWhere('i')} AND i.qc_form_id = ? ORDER BY i.\`key\``,
    )
    .bind(formId)
    .all<LinkedItemRow>();
  return rows.results.map((row) => ({
    id: row.id.trim(),
    brand: row.brand_name ?? '',
    model: row.model.trim(),
    updatedAt: row.updated_at,
  }));
}

export interface ItemState {
  id: string;
  /** Form yang kini menaut item; `''` = belum berform. */
  qcFormId: string;
  updatedAt: string;
}

/** Item HIDUP menurut id (hanya yang ada dan hidup muncul di peta). */
export async function findLiveItemStates(
  db: Db,
  ids: readonly string[],
): Promise<Map<string, ItemState>> {
  const result = new Map<string, ItemState>();
  const unique = [...new Set(ids)];
  for (let from = 0; from < unique.length; from += IN_CHUNK) {
    const chunk = unique.slice(from, from + IN_CHUNK);
    const rows = await db
      .prepare(
        `SELECT i.id, i.qc_form_id, i.updated_at FROM items i WHERE ${liveWhere('i')} AND i.id IN (${chunk.map(() => '?').join(',')})`,
      )
      .bind(...chunk)
      .all<{ id: string; qc_form_id: string | null; updated_at: string }>();
    for (const row of rows.results) {
      result.set(row.id.trim(), {
        id: row.id.trim(),
        qcFormId: (row.qc_form_id ?? '').trim(),
        updatedAt: row.updated_at,
      });
    }
  }
  return result;
}

/** `updated_at` form HIDUP menurut daftar id (untuk memastikan cap waktu form asal naik saat kehilangan Tipe). */
export async function findLiveFormUpdatedAts(db: Db, ids: readonly string[]): Promise<string[]> {
  const result: string[] = [];
  const unique = [...new Set(ids)];
  for (let from = 0; from < unique.length; from += IN_CHUNK) {
    const chunk = unique.slice(from, from + IN_CHUNK);
    const rows = await db
      .prepare(
        `SELECT updated_at FROM qc_forms WHERE ${liveWhere()} AND id IN (${chunk.map(() => '?').join(',')})`,
      )
      .bind(...chunk)
      .all<{ updated_at: string }>();
    for (const row of rows.results) result.push(row.updated_at);
  }
  return result;
}

/**
 * Klausa SET `updated_at` monotonik naik untuk kolom ISO UTC `YYYY-MM-DDTHH:MM:SS.sssZ`: bila `updated_at` tersimpan
 * lebih kecil dari `now`, tulis `now`; bila `updated_at >= now` (mis. transaksi lain baru menaikkan `updated_at`
 * sebelum UPDATE ini berjalan), majukan 1 ms dari nilai tersimpan sambil menjaga format ISO UTC agar tidak pernah
 * mundur atau menyamai versi serentak tersebut. Membutuhkan 4 bind berturut-turut: `(now, now, now, now)`.
 */
const MONOTONIC_ISO_UPDATED_AT_SET =
  "updated_at = CASE WHEN updated_at < ? THEN ? WHEN updated_at LIKE '____-__-__T__:__:__.___Z' THEN COALESCE(CONCAT(LEFT(DATE_FORMAT(DATE_ADD(STR_TO_DATE(CONCAT(LEFT(updated_at, 23), '000'), '%Y-%m-%dT%H:%i:%s.%f'), INTERVAL 1000 MICROSECOND), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z'), GREATEST(updated_at, ?)) ELSE GREATEST(updated_at, ?) END";

/**
 * Memasang `ids` (Tipe hidup) ke form `formId` di dalam `batch()`: Tipe milik form lain DIPINDAHKAN. Hanya Tipe yang
 * tautannya benar-benar berubah yang dinaikkan `updated_at`/`updated_by`-nya agar tab Item lama ditolak 412. Penjaga
 * sesudahnya membatalkan batch (`CAS_FAIL_SQL`) bila ada yang tak terpasang (mis. Tipe terhapus pada saat yang sama).
 * Id diurutkan agar urutan kunci baris konsisten antar penyimpan.
 */
export function claimItemsForFormStmts(
  db: Db,
  formId: string,
  ids: readonly string[],
  now: string,
  actor: string,
): DbStatement[] {
  if (ids.length === 0) return [];
  const sorted = [...ids].sort();
  const marks = sorted.map(() => '?').join(',');
  return [
    db
      .prepare(
        `UPDATE items SET qc_form_id = ?, ${MONOTONIC_ISO_UPDATED_AT_SET}, updated_by = ? WHERE id IN (${marks}) AND deleted_at = '' AND (qc_form_id IS NULL OR qc_form_id <> ?)`,
      )
      .bind(formId, now, now, now, now, actor, ...sorted, formId),
    db
      .prepare(
        `SELECT CASE WHEN (SELECT COUNT(*) FROM items WHERE id IN (${marks}) AND qc_form_id = ? AND deleted_at = '') <> ? THEN ${CAS_FAIL_SQL} ELSE 0 END AS guard_ok`,
      )
      .bind(...sorted, formId, sorted.length),
  ];
}

/** Melepas `ids` dari form `formId` (hanya yang memang miliknya) dan menaikkan `updated_at`/`updated_by`-nya secara monotonik. */
export function releaseItemsFromFormStmt(
  db: Db,
  formId: string,
  ids: readonly string[],
  now: string,
  actor: string,
): DbStatement[] {
  if (ids.length === 0) return [];
  const sorted = [...ids].sort();
  return [
    db
      .prepare(
        `UPDATE items SET qc_form_id = NULL, ${MONOTONIC_ISO_UPDATED_AT_SET}, updated_by = ? WHERE qc_form_id = ? AND id IN (${sorted.map(() => '?').join(',')})`,
      )
      .bind(now, now, now, now, actor, formId, ...sorted),
  ];
}

/** Melepas SEMUA Tipe (apa pun statusnya) dari form dan menaikkan `updated_at`/`updated_by`; dipakai saat form dihapus. */
export function releaseAllItemsStmt(
  db: Db,
  formId: string,
  now: string,
  actor: string,
): DbStatement {
  return db
    .prepare(
      `UPDATE items SET qc_form_id = NULL, ${MONOTONIC_ISO_UPDATED_AT_SET}, updated_by = ? WHERE qc_form_id = ?`,
    )
    .bind(now, now, now, now, actor, formId);
}

/**
 * Menaikkan `updated_at`/`updated_by` form secara monotonik (tidak pernah memundurkan atau menyamai `updated_at` yang
 * baru ditulis transaksi lain); dipakai saat Tipe dipindahkan/dilepas lewat `qcForms.save` atau `items.save`.
 */
export function touchQcFormsStmt(
  db: Db,
  formIds: readonly string[],
  now: string,
  actor: string,
): DbStatement[] {
  if (formIds.length === 0) return [];
  const sorted = [...new Set(formIds)].sort();
  return [
    db
      .prepare(
        `UPDATE qc_forms SET ${MONOTONIC_ISO_UPDATED_AT_SET}, updated_by = ? WHERE ${liveWhere()} AND id IN (${sorted.map(() => '?').join(',')})`,
      )
      .bind(now, now, now, now, actor, ...sorted),
  ];
}
