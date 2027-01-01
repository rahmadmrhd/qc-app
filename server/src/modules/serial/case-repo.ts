import { CAS_FAIL_SQL, isGuardFailure } from '@server/core/cas';
import { DbError, type DbStatement, type Preparer } from '@server/core/db';
import type { Env } from '@server/core/env';
import { isAppError, staleError } from '@server/core/errors';
import { liveWhere } from '@server/core/soft-delete';
import { serialCaseNumber } from '@shared/serials';

/**
 * Kasus tidak lolos (`serial_cases`, unit anggota LP `serial_reports`) dan nomor `LP/<kode BU>/YYMM-iiii`. Nomor LP
 * dibagikan penghitung CAS di tabel `counters` (kunci `lp:<kode BU>:YYMM`, per BU dan bulan WIB): penjaga digabung ke
 * pernyataan penyimpan, jadi dua pembukaan LP serentak tidak pernah mendapat nomor sama dan salah satunya diulang oleh
 * `runWithCaseNumber`. Nomor lama `LP-YYYYMMDD-NNN` tetap sah, tidak ikut urutan baru, dan tidak diubah.
 * Penulis UPDATE tabel ini hanya berkas ini (dijaga `events-append-only.test.ts`; tidak pernah DELETE).
 */

export interface CaseReservation {
  number: string;
  statements: DbStatement[];
}

/**
 * Memesan SATU nomor LP untuk (`buCode`, `period`): `period` = `YYMM` bulan WIB hari dibuat (`caseNumberPeriod`).
 * `statements` (penjaga + simpan penghitung) WAJIB ikut `batch()` yang menulis laporannya. Tanpa baris penghitung,
 * urutan dilanjutkan dari nomor tertinggi pada (BU, bulan) itu di `serial_reports` maupun `serial_cases` (akhiran
 * `#urutan` pada unit banyak-unit dilepas).
 */
export async function reserveCaseNumber(
  env: Env,
  buCode: string,
  period: string,
): Promise<CaseReservation> {
  const key = `lp:${buCode}:${period}`;
  const row = await env.DB.prepare('SELECT value FROM counters WHERE `key` = ?')
    .bind(key)
    .first<{ value: number }>();
  let base: number;
  let expected: number;
  if (row) {
    base = Number(row.value);
    expected = Number(row.value);
  } else {
    // Awalan 'LP/<BU>/YYMM-' diikuti urutan; '.' tepat setelah '-' (ASCII) menutup rentang awalan. Kode BU berpola
    // ^[A-Z0-9-]+$ dan diakhiri '/', jadi 'UM' dan 'UM-1' tidak pernah berbagi rentang.
    const prefix = `LP/${buCode}/${period}-`;
    const upper = `LP/${buCode}/${period}.`;
    const start = prefix.length + 1;
    const max = await env.DB.prepare(
      "SELECT GREATEST(COALESCE((SELECT MAX(CAST(SUBSTR(number, ?) AS UNSIGNED)) FROM serial_reports WHERE number >= ? AND number < ?), 0), COALESCE((SELECT MAX(CAST(SUBSTRING_INDEX(SUBSTR(number, ?), '#', 1) AS UNSIGNED)) FROM serial_cases WHERE number >= ? AND number < ?), 0)) AS m",
    )
      .bind(start, prefix, upper, start, prefix, upper)
      .first<{ m: number | string | null }>();
    base = max?.m === null || max?.m === undefined ? 0 : Number(max.m);
    expected = -1;
  }
  return {
    number: serialCaseNumber(buCode, period, base + 1),
    // Penjaga + simpan dalam SATU pernyataan: nilai yang sudah berubah membatalkan batch (galat 1690); baris yang
    // belum ada disisipkan, dan penulis serentak yang menyisipkannya lebih dulu memicu cabang gagal atau PRIMARY.
    statements: [
      env.DB.prepare(
        `INSERT INTO counters (\`key\`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = CASE WHEN value = ? THEN VALUES(value) ELSE ${CAS_FAIL_SQL} END`,
      ).bind(key, base + 1, expected),
    ],
  };
}

export interface NewCase {
  id: string;
  reportId?: string;
  number: string;
  serialId: string;
  buId: string;
  openedOn: string;
  now: string;
  actorEmail: string;
  /** Lokasi unit saat dilaporkan; dipakai sebagai lokasi QC asal sampai Kirim ke servis memperbaruinya. */
  originLocationId?: string;
  unitNote?: string;
  unitPhotoIds?: readonly string[];
}

export function insertCaseStmt(db: Preparer, c: NewCase): DbStatement {
  return db
    .prepare(
      'INSERT INTO serial_cases (id, report_id, number, serial_id, bu_id, opened_on, origin_location_id, unit_note, unit_photo_ids, created_at, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      c.id,
      c.reportId ?? '',
      c.number,
      c.serialId,
      c.buId,
      c.openedOn,
      c.originLocationId ?? '',
      c.unitNote ?? '',
      JSON.stringify(c.unitPhotoIds ?? []),
      c.now,
      c.actorEmail,
      c.now,
    );
}

/** Menautkan baris kasus lama ke induk `serial_reports` (idempoten; hanya dipakai pengisian ulang). */
export function linkCaseToReportStmt(db: Preparer, caseId: string, reportId: string): DbStatement {
  return db
    .prepare("UPDATE serial_cases SET report_id = ? WHERE id = ? AND report_id = ''")
    .bind(reportId, caseId);
}

/**
 * Mengubah catatan & lampiran foto kerusakan unit aktif (belum tertutup dan belum dikeluarkan). Penjaga CAS: kasus
 * yang sudah tertutup atau dikeluarkan membatalkan batch.
 */
export function updateCaseUnitContentStmt(
  db: Preparer,
  caseId: string,
  unitNote: string,
  unitPhotoIds: readonly string[],
  now: string,
): DbStatement {
  return db
    .prepare(
      `UPDATE serial_cases SET closed_on = CASE WHEN closed_on = '' AND removed_at = '' THEN '' ELSE ${CAS_FAIL_SQL} END, unit_note = ?, unit_photo_ids = ?, updated_at = ? WHERE id = ?`,
    )
    .bind(unitNote, JSON.stringify(unitPhotoIds), now, caseId);
}

/**
 * Mengeluarkan unit dari laporan terbuka: mengisi `closed_on` = tanggal keluar, mengosongkan `outcome`, serta mencatat
 * jejak keluar (`removed_at`, `removed_by`, `removed_reason`). Penjaga CAS: sudah tertutup atau dikeluarkan = batal.
 */
export function markCaseRemovedStmt(
  db: Preparer,
  caseId: string,
  removedOn: string,
  now: string,
  actorEmail: string,
  reason: string,
): DbStatement {
  return db
    .prepare(
      `UPDATE serial_cases SET closed_on = CASE WHEN closed_on = '' AND removed_at = '' THEN ? ELSE ${CAS_FAIL_SQL} END, outcome = '', removed_at = ?, removed_by = ?, removed_reason = ?, updated_at = ? WHERE id = ?`,
    )
    .bind(removedOn, now, actorEmail, reason, now, caseId);
}

/**
 * Mencatat lokasi QC asal laporan (lokasi unit saat Kirim ke servis); dipulihkan sebagai lokasi unit saat Terima di QC.
 * Dipasang ke `batch()` aksi kirim (kasus ada: dimuat dalam percobaan yang sama; serial yang sama terkunci CAS).
 */
export function setCaseOriginStmt(
  db: Preparer,
  caseId: string,
  locationId: string,
  now: string,
): DbStatement {
  return db
    .prepare('UPDATE serial_cases SET origin_location_id = ?, updated_at = ? WHERE id = ?')
    .bind(locationId, now, caseId);
}

/**
 * Menutup kasus. Penjaga: kasus yang sudah tertutup (`closed_on` terisi) membatalkan seluruh batch (`CAS_FAIL_SQL`),
 * jadi penutupan ganda yang berebut tidak lolos diam-diam.
 */
export function closeCaseStmt(
  db: Preparer,
  caseId: string,
  outcome: 'good' | 'broken',
  closedOn: string,
  now: string,
): DbStatement {
  return db
    .prepare(
      `UPDATE serial_cases SET closed_on = CASE WHEN closed_on = '' THEN ? ELSE ${CAS_FAIL_SQL} END, outcome = ?, updated_at = ? WHERE id = ?`,
    )
    .bind(closedOn, outcome, now, caseId);
}

export interface SerialCaseRow {
  id: string;
  report_id: string;
  number: string;
  serial_id: string;
  bu_id: string;
  opened_on: string;
  closed_on: string;
  outcome: string;
  /** Lokasi QC asal (diisi saat Kirim ke servis); '' bila belum pernah dikirim. */
  origin_location_id: string;
  unit_note: string;
  unit_photo_ids: string;
  removed_at: string;
  removed_by: string;
  removed_reason: string;
  created_at: string;
  created_by: string;
  updated_at: string;
}

const CASE_COLUMNS =
  'id, report_id, number, serial_id, bu_id, opened_on, closed_on, outcome, origin_location_id, unit_note, unit_photo_ids, removed_at, removed_by, removed_reason, created_at, created_by, updated_at';

/** Semua kasus sebuah serial, terbaru dulu. */
export async function loadCases(db: Preparer, serialId: string): Promise<SerialCaseRow[]> {
  const rows = await db
    .prepare(
      `SELECT ${CASE_COLUMNS} FROM serial_cases WHERE serial_id = ? ORDER BY created_at DESC, number DESC`,
    )
    .bind(serialId)
    .all<SerialCaseRow>();
  return rows.results;
}

/** Semua kasus anak milik satu laporan induk `reportId`. */
export async function loadCasesByReport(db: Preparer, reportId: string): Promise<SerialCaseRow[]> {
  const rows = await db
    .prepare(
      `SELECT ${CASE_COLUMNS} FROM serial_cases WHERE report_id = ? ORDER BY created_at ASC, number ASC`,
    )
    .bind(reportId)
    .all<SerialCaseRow>();
  return rows.results;
}

/** Satu kasus, atau `null`. */
export async function loadCase(db: Preparer, caseId: string): Promise<SerialCaseRow | null> {
  return db
    .prepare(`SELECT ${CASE_COLUMNS} FROM serial_cases WHERE id = ?`)
    .bind(caseId)
    .first<SerialCaseRow>();
}

/** Kondisi SQL (`c` = `serial_cases`): apakah ada kasus lebih awal milik serial yang sama. */
export const EARLIER_CASE_EXISTS_SQL =
  'EXISTS (SELECT 1 FROM serial_cases c2 WHERE c2.serial_id = c.serial_id AND (c2.created_at < c.created_at OR (c2.created_at = c.created_at AND c2.id < c.id)))';

/**
 * Kondisi SQL (`c` = `serial_cases`): catatan serialnya sudah ada SEBELUM laporan kasus ini dibuka (ada kejadian selain
 * `recorded`), pernah dihidupkan (`data.restored`), atau punya riwayat impor (kapan pun), jadi bukan "lahir dari laporan".
 */
export const RECORDED_BEFORE_CASE_SQL = `EXISTS (SELECT 1 FROM serial_events o JOIN serial_events p ON p.serial_id = o.serial_id WHERE o.serial_id = c.serial_id AND o.case_id = c.id AND o.type = 'report_failure' AND ((p.seq < o.seq AND p.type <> 'recorded') OR (p.seq <= o.seq AND LOCATE('"restored":', p.data_json) > 0) OR LOCATE('"historyOnly":true', p.data_json) > 0))`;

/** Memeriksa apakah serial memiliki kasus lain yang dibuat lebih awal sebelum (`createdAt`, `caseId`). */
export async function hasEarlierCase(
  db: Preparer,
  serialId: string,
  createdAt: string,
  caseId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM serial_cases c JOIN serials s ON s.id = c.serial_id WHERE ${liveWhere('s')} AND c.serial_id = ? AND (c.created_at < ? OR (c.created_at = ? AND c.id < ?)) LIMIT 1`,
    )
    .bind(serialId, createdAt, createdAt, caseId)
    .first<{ ok: number }>();
  return row !== null;
}

/** Percobaan ulang bila penghitung nomor/serial diperebutkan (pola `CREATE_TASKS_ATTEMPTS` serah terima). */
export const CASE_NUMBER_ATTEMPTS = 10;

const CASE_RETRYABLE_KEYS = new Set(['PRIMARY', 'serial_cases_number', 'serial_reports_number']);

function isCaseContention(error: unknown): boolean {
  if (isGuardFailure(error)) return true;
  if (isAppError(error)) return error.stale === true;
  if (error instanceof DbError) {
    if (error.kind === 'deadlock') return true;
    return (
      error.kind === 'duplicate' && error.key !== undefined && CASE_RETRYABLE_KEYS.has(error.key)
    );
  }
  return false;
}

/**
 * Menjalankan `attempt` (muat keadaan, pesan nomor, `batch`) dan mengulangnya bila batch dibatalkan oleh penjaga
 * penghitung/CAS atau duplikat nomor. Penjaga serial dan penghitung LP sama-sama `CAS_FAIL_SQL`, jadi kegagalan tak
 * dapat dibedakan dari galatnya: BACA ULANG `updated_at` serial. Bila sama dengan `expectedUpdatedAt`, penyebabnya
 * penghitung (ulangi, maks. `CASE_NUMBER_ATTEMPTS`); bila berbeda, serial benar-benar berubah (stale, 412).
 * `expectedUpdatedAt = null` (serial baru atau LP banyak unit): tidak memakai `expectedUpdatedAt` tunggal serial di sini.
 */
export async function runWithCaseNumber<T>(
  env: Env,
  serialId: string,
  expectedUpdatedAt: string | null,
  attempt: () => Promise<T>,
  staleMessage: string,
): Promise<T> {
  for (let i = 0; i < CASE_NUMBER_ATTEMPTS; i++) {
    try {
      return await attempt();
    } catch (error) {
      if (!isCaseContention(error)) throw error;
      if (expectedUpdatedAt !== null) {
        const current = await env.DB.prepare('SELECT updated_at FROM serials WHERE id = ?')
          .bind(serialId)
          .first<{ updated_at: string }>();
        if (!current || current.updated_at !== expectedUpdatedAt) throw staleError(staleMessage);
      }
    }
  }
  console.error(`Nomor kasus gagal dipesan setelah ${CASE_NUMBER_ATTEMPTS} percobaan`);
  throw staleError(staleMessage);
}
