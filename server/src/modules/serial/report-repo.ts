import { CAS_FAIL_SQL, CAS_UPDATED_AT_SET } from '@server/core/cas';
import type { Db, DbStatement, Preparer } from '@server/core/db';
import { newId } from '@server/core/id';
import { linkCaseToReportStmt } from './case-repo';

export interface SerialReportRow {
  id: string;
  number: string;
  bu_id: string;
  note: string;
  photo_ids: string;
  opened_on: string;
  client_id: string | null;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
}

export interface SerialReportEventRow {
  id: string;
  report_id: string;
  type: string;
  occurred_on: string;
  message: string;
  data_json: string;
  actor_id: string;
  actor_name: string;
  actor_team: string;
  created_at: string;
  client_id: string | null;
}

export interface NewSerialReport {
  id: string;
  number: string;
  buId: string;
  note: string;
  photoIds?: readonly string[];
  openedOn: string;
  clientId?: string | null;
  now: string;
  actorEmail: string;
}

export interface NewSerialReportEvent {
  id: string;
  reportId: string;
  type: string;
  occurredOn: string;
  message: string;
  data: Record<string, unknown>;
  actorId: string;
  actorName: string;
  actorTeam: 'qc' | 'service' | 'system';
  now: string;
  clientId?: string | null;
}

const REPORT_COLUMNS =
  'id, number, bu_id, note, photo_ids, opened_on, client_id, created_at, created_by, updated_at, updated_by';

const REPORT_EVENT_COLUMNS =
  'id, report_id, type, occurred_on, message, data_json, actor_id, actor_name, actor_team, created_at, client_id';

export function parsePhotoIdsJson(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id !== '');
  } catch {
    return [];
  }
}

export function insertReportStmt(db: Preparer, r: NewSerialReport): DbStatement {
  return db
    .prepare(
      'INSERT INTO serial_reports (id, number, bu_id, note, photo_ids, opened_on, client_id, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      r.id,
      r.number,
      r.buId,
      r.note,
      JSON.stringify(r.photoIds ?? []),
      r.openedOn,
      r.clientId ?? null,
      r.now,
      r.actorEmail,
      r.now,
      r.actorEmail,
    );
}

/**
 * Memperbarui catatan/foto global LP dengan penjaga CAS `updated_at` (`CAS_UPDATED_AT_SET`). Mengunci baris sehingga
 * pengubah serentak pada LP yang sama terurut.
 */
export function updateReportStmt(
  db: Preparer,
  args: {
    id: string;
    expectedUpdatedAt: string;
    now: string;
    actorEmail: string;
    note?: string;
    photoIds?: readonly string[];
  },
): DbStatement {
  const parts: string[] = [CAS_UPDATED_AT_SET, 'updated_by = ?'];
  const binds: unknown[] = [args.expectedUpdatedAt, args.now, args.actorEmail];
  if (args.note !== undefined) {
    parts.push('note = ?');
    binds.push(args.note);
  }
  if (args.photoIds !== undefined) {
    parts.push('photo_ids = ?');
    binds.push(JSON.stringify(args.photoIds));
  }
  binds.push(args.id);
  return db.prepare(`UPDATE serial_reports SET ${parts.join(', ')} WHERE id = ?`).bind(...binds);
}

/** Menggeser `updated_at` LP saat penutupan unit agar pengedit LP yang membawa versi lama ditolak CAS. */
export function touchReportStmt(
  db: Preparer,
  reportId: string,
  now: string,
  actorEmail: string,
): DbStatement {
  return db
    .prepare('UPDATE serial_reports SET updated_at = ?, updated_by = ? WHERE id = ?')
    .bind(now, actorEmail, reportId);
}

/** Penjaga invarian SQL: jumlah unit aktif (belum tutup dan belum dikeluarkan) di LP minimal `min`. */
export function guardReportActiveUnitsMinStmt(
  db: Preparer,
  reportId: string,
  min: number,
): DbStatement {
  return db
    .prepare(
      `UPDATE serial_reports SET updated_at = CASE WHEN (SELECT COUNT(*) FROM serial_cases WHERE report_id = ? AND closed_on = '' AND removed_at = '') >= ? THEN updated_at ELSE ${CAS_FAIL_SQL} END WHERE id = ?`,
    )
    .bind(reportId, min, reportId);
}

/** Penjaga invarian SQL: jumlah total unit tidak-dikeluarkan di LP maksimal `max`. */
export function guardReportNonRemovedMaxStmt(
  db: Preparer,
  reportId: string,
  max: number,
): DbStatement {
  return db
    .prepare(
      `UPDATE serial_reports SET updated_at = CASE WHEN (SELECT COUNT(*) FROM serial_cases WHERE report_id = ? AND removed_at = '') <= ? THEN updated_at ELSE ${CAS_FAIL_SQL} END WHERE id = ?`,
    )
    .bind(reportId, max, reportId);
}

/** Menulis kejadian append-only pada tabel `serial_report_events`. */
export function insertReportEventStmt(db: Preparer, e: NewSerialReportEvent): DbStatement {
  return db
    .prepare(
      'INSERT INTO serial_report_events (id, report_id, type, occurred_on, message, data_json, actor_id, actor_name, actor_team, created_at, client_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      e.id,
      e.reportId,
      e.type,
      e.occurredOn,
      e.message,
      JSON.stringify(e.data),
      e.actorId,
      e.actorName,
      e.actorTeam,
      e.now,
      e.clientId ?? null,
    );
}

export async function loadReportRow(db: Preparer, id: string): Promise<SerialReportRow | null> {
  return db
    .prepare(`SELECT ${REPORT_COLUMNS} FROM serial_reports WHERE id = ?`)
    .bind(id)
    .first<SerialReportRow>();
}

export async function loadReportByClientId(
  db: Preparer,
  clientId: string,
): Promise<SerialReportRow | null> {
  return db
    .prepare(`SELECT ${REPORT_COLUMNS} FROM serial_reports WHERE client_id = ?`)
    .bind(clientId)
    .first<SerialReportRow>();
}

export async function loadReportEvents(
  db: Preparer,
  reportId: string,
): Promise<SerialReportEventRow[]> {
  const rows = await db
    .prepare(
      `SELECT ${REPORT_EVENT_COLUMNS} FROM serial_report_events WHERE report_id = ? ORDER BY created_at ASC, id ASC`,
    )
    .bind(reportId)
    .all<SerialReportEventRow>();
  return rows.results;
}

/**
 * Pengisian ulang idempoten `serial_reports` saat server start untuk semua baris `serial_cases` lama (atau kasus tunggal
 * yang ditulis image lama setelah rollback) yang `report_id`-nya masih kosong.
 *
 * Jika nomor base (`<nomor>` sebelum `#`) sudah ada di `serial_reports`, kasus ditautkan ke induk tersebut; bila belum,
 * satu baris induk `serial_reports` dibuat dengan catatan dari kejadian `report_failure` kasus tersebut. Idempoten dan
 * aman dijalankan ulang atau bersaing di start serentak.
 */
export async function backfillSerialReports(db: Db): Promise<number> {
  const orphans = await db
    .prepare(
      "SELECT c.id, c.number, c.serial_id, c.bu_id, c.opened_on, c.created_at, c.created_by, c.updated_at, COALESCE((SELECT e.message FROM serial_events e WHERE e.serial_id = c.serial_id AND e.case_id = c.id AND e.type = 'report_failure' ORDER BY e.seq LIMIT 1), '') AS report_message FROM serial_cases c WHERE c.report_id = '' ORDER BY c.created_at ASC, c.id ASC",
    )
    .all<{
      id: string;
      number: string;
      serial_id: string;
      bu_id: string;
      opened_on: string;
      created_at: string;
      created_by: string;
      updated_at: string;
      report_message: string;
    }>();
  if (orphans.results.length === 0) return 0;

  let linked = 0;
  for (const c of orphans.results) {
    // Kasus hasil rollback ke image lama hanya menulis format tunggal (tanpa '#'); namun bila ada akhiran '#n',
    // lepaskan akhiran untuk mencari nomor induk LP-nya.
    const hash = c.number.indexOf('#');
    const baseNumber = hash === -1 ? c.number : c.number.slice(0, hash);
    let report = await db
      .prepare('SELECT id FROM serial_reports WHERE number = ?')
      .bind(baseNumber)
      .first<{ id: string }>();
    if (!report) {
      const candidateId = newId();
      const createdAt = c.created_at || new Date().toISOString();
      const updatedAt = c.updated_at || createdAt;
      await db
        .prepare(
          'INSERT IGNORE INTO serial_reports (id, number, bu_id, note, photo_ids, opened_on, client_id, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)',
        )
        .bind(
          candidateId,
          baseNumber,
          c.bu_id,
          c.report_message,
          '[]',
          c.opened_on,
          createdAt,
          c.created_by,
          updatedAt,
          c.created_by,
        )
        .run();
      report = await db
        .prepare('SELECT id FROM serial_reports WHERE number = ?')
        .bind(baseNumber)
        .first<{ id: string }>();
    }
    if (report) {
      await linkCaseToReportStmt(db, c.id, report.id).run();
      linked++;
    }
  }
  return linked;
}
