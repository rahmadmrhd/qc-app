import type { Env } from '@server/core/env';
import { nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import type {
  GetSerialReportInput,
  SerialChangeDto,
  SerialProofPhotoDto,
  SerialReportDetailDto,
  SerialReportListInput,
  SerialReportListOutput,
  SerialReportServiceSummaryDto,
  SerialReportSummaryDto,
  SerialReportTimelineItemDto,
  SerialReportTimelineUnitDto,
  SerialReportUnitDto,
} from '@shared/contract';
import { markdownToPlain } from '@shared/markdown-plain';
import { wibDateIso } from '@shared/postel';
import {
  normalizeSerial,
  publicActorName,
  SERIAL_CUSTODIES,
  SERIAL_EVENT_TYPES,
  SERIAL_LIMITS,
  SERIAL_STATUSES,
  type SerialCustody,
  type SerialEventType,
  type SerialReportEventType,
  type SerialStatus,
} from '@shared/serials';
import { canManageSerial, modulesOn, readableBuIds } from './access';
import { involvedBuIds } from './bu-history';
import { caseSummary } from './case-list';
import { EARLIER_CASE_EXISTS_SQL, loadCase, RECORDED_BEFORE_CASE_SQL } from './case-repo';
import { daysBetween } from './dates';
import { canManageProof } from './proof/access';
import { listProofsByEvents } from './proof/repo';
import { escapeLike } from './repo';
import { loadReportEvents, loadReportRow, parsePhotoIdsJson } from './report-repo';
import { SERIAL_LIST_DEFAULT_LIMIT } from './validate';

const REPORT_NOT_FOUND = 'Laporan tidak ditemukan';
const placeholders = (count: number): string => Array.from({ length: count }, () => '?').join(', ');

const STATUS_SET: readonly string[] = SERIAL_STATUSES;
const CUSTODY_SET: readonly string[] = SERIAL_CUSTODIES;
const EVENT_TYPE_SET: readonly string[] = SERIAL_EVENT_TYPES;
const SERVICE_ACTION_STATUSES: readonly string[] = ['at_service', 'diagnosis', 'service_repair'];

const asStatus = (value: string): SerialStatus =>
  (STATUS_SET.includes(value.trim()) ? value.trim() : 'good') as SerialStatus;
const asCustody = (value: string): SerialCustody =>
  (CUSTODY_SET.includes(value.trim()) ? value.trim() : 'qc') as SerialCustody;

interface ReportListDbRow {
  id: string;
  number: string;
  bu_id: string;
  bu_code: string;
  bu_name: string;
  note: string;
  photo_ids: string;
  opened_on: string;
  created_at: string;
  created_by: string;
  reporter_name: string | null;
  updated_at: string;
  last_activity: string;
  is_open: number | string;
}

interface ReportCaseAggRow {
  report_id: string;
  serial_status: string;
  closed_on: string;
  outcome: string;
  removed_at: string;
  unit_photo_ids: string;
  unit_note: string;
  serial: string | null;
  serial2: string | null;
}

/** Batas ringkasan daftar (UI hanya menampilkan beberapa baris): per baris dan jumlah baris, sisanya "+N lainnya". */
const SUMMARY_LINE_MAX = SERIAL_LIMITS.reportSummaryMax;
const SUMMARY_LINES_MAX = 6;

/** Ringkasan kolom daftar: catatan laporan di atas, lalu satu baris "<SN>: <catatan>" per Serial Number yang punya catatan. */
function composeReportSummary(reportNote: string, cases: readonly ReportCaseAggRow[]): string {
  const lines: string[] = [];
  const clip = (text: string): string =>
    [...text].length > SUMMARY_LINE_MAX
      ? `${[...text].slice(0, SUMMARY_LINE_MAX).join('')}…`
      : text;
  const head = markdownToPlain(reportNote).text.trim();
  if (head !== '') lines.push(clip(head.replace(/\s*\n\s*/g, ' ')));
  let hidden = 0;
  for (const c of cases) {
    if (c.removed_at !== '') continue;
    const text = markdownToPlain(c.unit_note)
      .text.trim()
      .replace(/\s*\n\s*/g, ' ');
    if (text === '') continue;
    if (lines.length >= SUMMARY_LINES_MAX) hidden += 1;
    else
      lines.push(
        clip(`${c.serial2 ? `${c.serial ?? ''} / ${c.serial2}` : (c.serial ?? '')}: ${text}`),
      );
  }
  if (hidden > 0) lines.push(`+${hidden} lainnya`);
  return lines.join('\n');
}

const LAST_REPORT_ACTIVITY_SQL =
  'GREATEST(r.updated_at, COALESCE((SELECT MAX(e.created_at) FROM serial_cases ce JOIN serial_events e ON e.serial_id = ce.serial_id AND e.case_id = ce.id WHERE ce.report_id = r.id), r.created_at), COALESCE((SELECT MAX(re.created_at) FROM serial_report_events re WHERE re.report_id = r.id), r.created_at))';

const OPEN_EXISTS_SQL = (alias = 'r'): string =>
  `EXISTS (SELECT 1 FROM serial_cases cx JOIN serials sx ON sx.id = cx.serial_id WHERE cx.report_id = ${alias}.id AND ${liveWhere('sx')} AND cx.closed_on = '' AND cx.removed_at = '')`;

/**
 * Daftar Laporan Rusak (`serialReports.list`): satu baris per LP induk (`serial_reports`). Laporan masih terbuka bila
 * minimal satu unit aktif (`closed_on = '' AND removed_at = ''`) hidup. Urutan: aktif di atas selesai, lalu
 * aktivitas terakhir menurun, lalu nomor LP menurun.
 */
export async function listSerialReports(
  env: Env,
  user: UserContext,
  input: SerialReportListInput,
): Promise<SerialReportListOutput> {
  const buIds = readableBuIds(user);
  if (buIds.length === 0) return { items: [], nextCursor: null };
  const limit = input.limit ?? SERIAL_LIST_DEFAULT_LIMIT;
  const where = [
    `r.bu_id IN (${placeholders(buIds.length)})`,
    `EXISTS (SELECT 1 FROM serial_cases cv JOIN serials sv ON sv.id = cv.serial_id WHERE cv.report_id = r.id AND (cv.removed_at <> '' OR ${liveWhere('sv')}))`,
  ];
  const binds: unknown[] = [...buIds];

  if (input.status === 'active') {
    where.push(OPEN_EXISTS_SQL('r'));
  } else if (input.status === 'closed') {
    where.push(
      `NOT ${OPEN_EXISTS_SQL('r')} AND EXISTS (SELECT 1 FROM serial_cases cz WHERE cz.report_id = r.id)`,
    );
  }
  if (input.statuses && input.statuses.length > 0) {
    where.push(
      `EXISTS (SELECT 1 FROM serial_cases cs JOIN serials ss ON ss.id = cs.serial_id WHERE cs.report_id = r.id AND ${liveWhere('ss')} AND cs.removed_at = '' AND ss.status IN (${placeholders(input.statuses.length)}))`,
    );
    binds.push(...input.statuses);
  }
  const buFilter = input.buIds ?? (input.buId !== undefined ? [input.buId] : undefined);
  if (buFilter) {
    where.push(`r.bu_id IN (${placeholders(buFilter.length)})`);
    binds.push(...buFilter);
  }
  const query = normalizeSerial(input.query ?? '');
  if (query !== '') {
    where.push(
      `(r.number LIKE ? ESCAPE '!' OR EXISTS (SELECT 1 FROM serial_cases cq JOIN serials sq ON sq.id = cq.serial_id JOIN serial_numbers sn ON sn.serial_id = sq.id WHERE cq.report_id = r.id AND ${liveWhere('sq')} AND sn.deleted_at = '' AND sn.serial LIKE ? ESCAPE '!'))`,
    );
    binds.push(`${escapeLike(query)}%`, `${escapeLike(query)}%`);
  }

  const closedRankSql = `CASE WHEN ${OPEN_EXISTS_SQL('r')} THEN 0 ELSE 1 END`;
  if (input.cursor !== undefined) {
    const match = /^([01])\|([^|]+)\|([^|]+)$/.exec(input.cursor);
    if (match?.[1] && match[2] && match[3]) {
      const rank = Number(match[1]);
      where.push(
        `(${closedRankSql} > ? OR (${closedRankSql} = ? AND (${LAST_REPORT_ACTIVITY_SQL} < ? OR (${LAST_REPORT_ACTIVITY_SQL} = ? AND r.number < ?))))`,
      );
      binds.push(rank, rank, match[2], match[2], match[3]);
    }
  }

  const sql = `SELECT r.id, r.number, r.bu_id, bu.code AS bu_code, bu.name AS bu_name, r.note, r.photo_ids, r.opened_on, r.created_at, r.created_by, (SELECT u.name FROM users u WHERE u.email = r.created_by AND ${liveWhere('u')} LIMIT 1) AS reporter_name, r.updated_at, ${LAST_REPORT_ACTIVITY_SQL} AS last_activity, ${OPEN_EXISTS_SQL('r')} AS is_open FROM serial_reports r JOIN business_units bu ON bu.id = r.bu_id WHERE ${where.join(' AND ')} ORDER BY ${closedRankSql}, last_activity DESC, r.number DESC LIMIT ?`;

  const rows = await env.DB.prepare(sql)
    .bind(...binds, limit + 1)
    .all<ReportListDbRow>();
  const page = rows.results.slice(0, limit);
  const reportIds = page.map((row) => row.id.trim());

  const aggByReport = new Map<string, ReportCaseAggRow[]>();
  if (reportIds.length > 0) {
    const caseRows = await env.DB.prepare(
      `SELECT c.report_id, s.status AS serial_status, c.closed_on, c.outcome, c.removed_at, c.unit_photo_ids, c.unit_note, s.serial, (SELECT n2.serial FROM serial_numbers n2 WHERE n2.serial_id = s.id AND n2.slot = 2 AND n2.deleted_at = s.deleted_at) AS serial2 FROM serial_cases c LEFT JOIN serials s ON s.id = c.serial_id WHERE c.report_id IN (${placeholders(reportIds.length)}) AND (c.removed_at <> '' OR s.deleted_at = '') ORDER BY c.created_at ASC, c.number ASC`,
    )
      .bind(...reportIds)
      .all<ReportCaseAggRow>();
    for (const c of caseRows.results) {
      const key = c.report_id.trim();
      const list = aggByReport.get(key) ?? [];
      list.push(c);
      aggByReport.set(key, list);
    }
  }

  const today = wibDateIso(nowOf(env));
  const items: SerialReportSummaryDto[] = page.map((row) => {
    const id = row.id.trim();
    const cases = aggByReport.get(id) ?? [];
    const summary = buildReportSummary(row, cases, today);
    return summary;
  });

  const last = page[page.length - 1];
  return {
    items,
    nextCursor:
      rows.results.length > limit && last
        ? `${Number(last.is_open) === 1 ? 0 : 1}|${last.last_activity}|${last.number}`
        : null,
  };
}

function buildReportSummary(
  row: {
    id: string;
    number: string;
    bu_id: string;
    bu_code: string;
    bu_name: string;
    note: string;
    photo_ids: string;
    opened_on: string;
    created_by: string;
    reporter_name: string | null;
    updated_at: string;
    last_activity: string;
  },
  cases: readonly ReportCaseAggRow[],
  today: string,
): SerialReportSummaryDto {
  let activeUnitCount = 0;
  let removedUnitCount = 0;
  let maxClosedOn = '';
  const statusCounts: Partial<Record<SerialStatus, number>> = {};
  const outcomeCounts = { good: 0, broken: 0, removed: 0 };
  let photoCount = parsePhotoIdsJson(row.photo_ids).length;

  for (const c of cases) {
    if (c.removed_at !== '') {
      removedUnitCount++;
      outcomeCounts.removed++;
      continue;
    }
    const closedOn = c.closed_on.trim();
    if (closedOn === '') {
      activeUnitCount++;
    } else if (closedOn > maxClosedOn) {
      maxClosedOn = closedOn;
    }
    const outcome = c.outcome.trim();
    if (outcome === 'good') outcomeCounts.good++;
    else if (outcome === 'broken') outcomeCounts.broken++;

    const status = asStatus(c.serial_status);
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;
    photoCount += parsePhotoIdsJson(c.unit_photo_ids).length;
  }

  const isOpen = activeUnitCount > 0;
  const closedOn = !isOpen && maxClosedOn !== '' ? maxClosedOn : null;
  return {
    id: row.id.trim(),
    number: row.number,
    buId: row.bu_id.trim(),
    buCode: row.bu_code.trim(),
    buName: row.bu_name.trim(),
    openedOn: row.opened_on.trim(),
    closedOn,
    isOpen,
    durationDays: daysBetween(row.opened_on.trim(), closedOn ?? today) ?? 0,
    reporter: row.created_by,
    reporterName: publicActorName(row.reporter_name ?? row.created_by),
    summary: composeReportSummary(row.note, cases),
    activeUnitCount,
    totalUnitCount: cases.length,
    removedUnitCount,
    statusCounts,
    outcomeCounts,
    photoCount,
    lastActivityAt: row.last_activity,
    updatedAt: row.updated_at,
  };
}

interface ReportUnitQueryRow {
  case_id: string;
  case_number: string;
  serial_id: string;
  serial: string;
  serial2: string;
  item_id: string;
  brand_name: string | null;
  model: string | null;
  status: string;
  custody: string;
  serial_bu_id: string;
  deleted_at: string;
  location_id: string;
  location_name: string | null;
  transit_to_location_id: string;
  transit_to_location_name: string | null;
  transit_on: string;
  opened_on: string;
  closed_on: string;
  outcome: string;
  unit_note: string;
  unit_photo_ids: string;
  removed_at: string;
  removed_by: string;
  removed_reason: string;
  updated_at: string;
  status_changed_on: string | null;
  has_send_event: number | string;
  recorded_data_json: string | null;
  has_earlier_case: number | string;
}

interface ReportSerialEventQueryRow {
  id: string;
  serial_id: string;
  case_id: string;
  seq: number;
  type: string;
  occurred_on: string;
  created_at: string;
  actor_id: string;
  actor_name: string;
  actor_team: string;
  message: string;
  changes_json: string;
  data_json: string;
}

/**
 * Detail satu LP banyak unit (`serialReports.get`): menerima id `serial_reports` ATAU id legacy `serial_cases` (otomatis
 * menyelesaikan ke LP induk beserta penanda `redirectedFromCaseId` & `highlightSerialId`).
 */
export async function getSerialReport(
  env: Env,
  user: UserContext,
  input: GetSerialReportInput,
): Promise<SerialReportDetailDto> {
  let report = await loadReportRow(env.DB, input.id);
  let redirectedFromCaseId: string | undefined;
  let highlightSerialId: string | undefined;

  if (!report) {
    const legacyCase = await loadCase(env.DB, input.id);
    if (!legacyCase || legacyCase.report_id.trim() === '') {
      throw appError('NOT_FOUND', REPORT_NOT_FOUND);
    }
    report = await loadReportRow(env.DB, legacyCase.report_id.trim());
    if (!report) throw appError('NOT_FOUND', REPORT_NOT_FOUND);
    redirectedFromCaseId = legacyCase.id.trim();
    highlightSerialId = legacyCase.serial_id.trim();
  }

  const reportId = report.id.trim();
  const reportBuId = report.bu_id.trim();
  const readable = readableBuIds(user);
  // Hak baca mengikuti BU induk LP (selaras dengan serialReports.list & serialReportFileVisible).
  if (!readable.includes(reportBuId)) throw appError('NOT_FOUND', REPORT_NOT_FOUND);

  const [buRow, reporterUser, unitRows, reportEvents] = await Promise.all([
    env.DB.prepare('SELECT code, name FROM business_units WHERE id = ?')
      .bind(reportBuId)
      .first<{ code: string; name: string }>(),
    env.DB.prepare(`SELECT name FROM users WHERE email = ? AND ${liveWhere()} LIMIT 1`)
      .bind(report.created_by)
      .first<{ name: string }>(),
    loadReportUnitRows(env, reportId),
    loadReportEvents(env.DB, reportId),
  ]);

  // Unit terhapus manual (bukan via Keluarkan dari LP) disembunyikan dari non-manager seperti detail lama.
  const visibleRows: ReportUnitQueryRow[] = [];
  for (const row of unitRows) {
    if (row.deleted_at === '' || row.removed_at !== '') {
      visibleRows.push(row);
      continue;
    }
    if (canManageSerial(user, await involvedBuIds(env.DB, row.serial_id.trim()))) {
      visibleRows.push(row);
    }
  }

  // Jika pengguna membuka lewat link legacy caseId yang serialnya ternyata disembunyikan (dihapus manual), tolak seragam.
  if (
    redirectedFromCaseId !== undefined &&
    !visibleRows.some((row) => row.case_id.trim() === redirectedFromCaseId)
  ) {
    throw appError('NOT_FOUND', REPORT_NOT_FOUND);
  }
  if (visibleRows.length === 0) throw appError('NOT_FOUND', REPORT_NOT_FOUND);

  const caseIds = visibleRows.map((row) => row.case_id.trim());
  const eventRows =
    caseIds.length === 0
      ? []
      : (
          await env.DB.prepare(
            `SELECT id, serial_id, case_id, seq, type, occurred_on, created_at, actor_id, actor_name, actor_team, message, changes_json, data_json FROM serial_events WHERE case_id IN (${placeholders(caseIds.length)}) ORDER BY created_at ASC, seq ASC`,
          )
            .bind(...caseIds)
            .all<ReportSerialEventQueryRow>()
        ).results;

  const buBySerialId = new Map(
    visibleRows.map((row) => [row.serial_id.trim(), row.serial_bu_id.trim()] as const),
  );
  const proofEventIds = eventRows
    .filter((e) =>
      ['recorded', 'recheck', 'recheck_pass', 'recheck_fail', 'report_failure'].includes(
        e.type.trim(),
      ),
    )
    .map((e) => e.id.trim());
  const proofsByEvent = await listProofsByEvents(env.DB, proofEventIds, (proof) =>
    canManageProof(user, proof.createdBy, buBySerialId.get(proof.serialId) ?? reportBuId),
  );

  // Hitung lastServiceSummary per case_id dan tentukan activeUnitCount.
  const lastServiceByCase = new Map<string, SerialReportServiceSummaryDto>();
  for (const ev of eventRows) {
    const t = ev.type.trim();
    if (t !== 'service_diagnosis' && t !== 'declare_broken') continue;
    const data = safeParseObj(ev.data_json);
    const evPhotoIds = Array.isArray(data.photoIds)
      ? data.photoIds.filter((x): x is string => typeof x === 'string' && x !== '')
      : [];
    lastServiceByCase.set(ev.case_id.trim(), {
      occurredOn: ev.occurred_on.trim(),
      stage: t === 'declare_broken' ? 'broken' : typeof data.stage === 'string' ? data.stage : '',
      actorName: ev.actor_name,
      messageSummary: caseSummary(ev.message),
      message:
        ev.message.trim() === '' && typeof data.batchMessage === 'string'
          ? data.batchMessage
          : ev.message,
      photoCount: evPhotoIds.length,
    });
  }

  const today = wibDateIso(nowOf(env));
  const activeCount = visibleRows.filter(
    (u) => u.closed_on.trim() === '' && u.removed_at === '',
  ).length;
  const mods = modulesOn(user, reportBuId);

  const units: SerialReportUnitDto[] = visibleRows.map((row) => {
    const cid = row.case_id.trim();
    const sid = row.serial_id.trim();
    const status = asStatus(row.status);
    const custody = asCustody(row.custody);
    const removedAt = row.removed_at === '' ? null : row.removed_at;
    const closedOn = row.closed_on.trim() === '' ? null : row.closed_on.trim();
    const outcome = row.outcome.trim();
    const since =
      row.status_changed_on && row.status_changed_on !== ''
        ? row.status_changed_on
        : row.opened_on.trim();
    const recData = row.recorded_data_json ? safeParseObj(row.recorded_data_json) : {};
    const bornFromReport = recData.source === 'report' && Number(row.has_earlier_case) === 0;
    const hasSent = Number(row.has_send_event) === 1;
    const canRemove =
      mods.serial &&
      activeCount > 1 &&
      closedOn === null &&
      removedAt === null &&
      status === 'reported' &&
      custody === 'qc' &&
      !hasSent;

    const svcSummary = lastServiceByCase.get(cid);
    return {
      caseId: cid,
      caseNumber: row.case_number,
      serialId: sid,
      serial: row.serial,
      ...(row.serial2 === '' ? {} : { serial2: row.serial2 }),
      itemId: row.item_id.trim(),
      itemLabel: `${row.brand_name ?? ''} ${(row.model ?? '').trim()}`.trim(),
      status,
      custody,
      locationId: row.location_id.trim(),
      locationName: row.location_name ?? '',
      transitToLocationId:
        row.transit_to_location_id.trim() === '' ? null : row.transit_to_location_id.trim(),
      transitToLocationName: row.transit_to_location_name ?? null,
      transitOn: row.transit_on.trim() === '' ? null : row.transit_on.trim(),
      daysInStatus: daysBetween(since, today) ?? 0,
      openedOn: row.opened_on.trim(),
      closedOn,
      outcome: outcome === 'good' || outcome === 'broken' ? outcome : null,
      unitNote: row.unit_note,
      unitPhotoIds: parsePhotoIdsJson(row.unit_photo_ids),
      removedAt,
      removedBy: row.removed_by,
      removedReason: row.removed_reason,
      canRemove,
      bornFromReport,
      ...(svcSummary ? { lastServiceSummary: svcSummary } : {}),
      updatedAt: row.updated_at,
    };
  });

  const unitByCaseId = new Map(units.map((u) => [u.caseId, u] as const));
  const timeline = buildTimeline(reportEvents, eventRows, unitByCaseId, proofsByEvent);

  const lastActivityAt = timeline.reduce(
    (max, item) => (item.createdAt > max ? item.createdAt : max),
    report.updated_at,
  );
  const aggRows: ReportCaseAggRow[] = visibleRows.map((u) => ({
    report_id: reportId,
    serial_status: u.status,
    closed_on: u.closed_on,
    outcome: u.outcome,
    removed_at: u.removed_at,
    unit_photo_ids: u.unit_photo_ids,
    unit_note: u.unit_note,
    serial: u.serial,
    serial2: u.serial2 === '' ? null : u.serial2,
  }));
  const summary = buildReportSummary(
    {
      id: reportId,
      number: report.number,
      bu_id: reportBuId,
      bu_code: buRow?.code.trim() ?? '',
      bu_name: buRow?.name.trim() ?? '',
      note: report.note,
      photo_ids: report.photo_ids,
      opened_on: report.opened_on.trim(),
      created_by: report.created_by,
      reporter_name: reporterUser?.name ?? null,
      updated_at: report.updated_at,
      last_activity: lastActivityAt,
    },
    aggRows,
    today,
  );

  // Hitung total foto unik di galeri laporan (foto global LP + foto kerusakan awal unit aktif/tidak dikeluarkan).
  const allGalleryPhotoIds = new Set<string>(parsePhotoIdsJson(report.photo_ids));
  for (const u of units) {
    if (u.removedAt === null) {
      for (const pid of u.unitPhotoIds) allGalleryPhotoIds.add(pid);
    }
  }
  summary.photoCount = allGalleryPhotoIds.size;

  const hasServiceUnit = units.some(
    (u) =>
      u.removedAt === null && u.closedOn === null && SERVICE_ACTION_STATUSES.includes(u.status),
  );
  const hasQcUnit = units.some(
    (u) =>
      u.removedAt === null &&
      u.closedOn === null &&
      (u.status === 'reported' || u.status === 'recheck'),
  );

  return {
    ...summary,
    note: report.note,
    photoIds: parsePhotoIdsJson(report.photo_ids),
    units,
    timeline,
    canEditReport: summary.isOpen && (mods.serial || mods.serialservice),
    canManageUnits: summary.isOpen && mods.serial,
    canServiceAct: summary.isOpen && mods.serialservice && hasServiceUnit,
    canQcAct: summary.isOpen && mods.serial && hasQcUnit,
    ...(redirectedFromCaseId !== undefined ? { redirectedFromCaseId } : {}),
    ...(highlightSerialId !== undefined ? { highlightSerialId } : {}),
  };
}

async function loadReportUnitRows(env: Env, reportId: string): Promise<ReportUnitQueryRow[]> {
  // Membaca seluruh unit anggota LP beserta unit yang dikeluarkan (`removed_at <> ''` meski terhapus lunak saat dikeluarkan)
  // agar riwayat unit yang pernah masuk laporan tetap dapat ditelusuri di halaman detail LP (tampil redup).
  const rows = await env.DB.prepare(
    `SELECT c.id AS case_id, c.number AS case_number, c.serial_id, s.serial, COALESCE((SELECT n2.serial FROM serial_numbers n2 WHERE n2.serial_id = s.id AND n2.slot = 2 AND n2.deleted_at = s.deleted_at), '') AS serial2, s.item_id, b.name AS brand_name, i.model, s.status, s.custody, s.bu_id AS serial_bu_id, s.deleted_at, s.location_id, l.name AS location_name, s.transit_to_location_id, tl.name AS transit_to_location_name, s.transit_on, c.opened_on, c.closed_on, c.outcome, c.unit_note, c.unit_photo_ids, c.removed_at, c.removed_by, c.removed_reason, s.updated_at, (SELECT e.occurred_on FROM serial_events e WHERE e.serial_id = c.serial_id AND e.changes_json LIKE '%"field":"status"%' ORDER BY e.seq DESC LIMIT 1) AS status_changed_on, EXISTS (SELECT 1 FROM serial_events se WHERE se.serial_id = c.serial_id AND se.case_id = c.id AND se.type = 'send') AS has_send_event, (SELECT rec.data_json FROM serial_events rec WHERE rec.serial_id = c.serial_id AND rec.type = 'recorded' ORDER BY rec.seq ASC LIMIT 1) AS recorded_data_json, (${EARLIER_CASE_EXISTS_SQL} OR ${RECORDED_BEFORE_CASE_SQL}) AS has_earlier_case FROM serial_cases c JOIN serials s ON s.id = c.serial_id LEFT JOIN items i ON i.id = s.item_id LEFT JOIN brands b ON b.id = i.brand_id LEFT JOIN locations l ON l.id = s.location_id LEFT JOIN locations tl ON tl.id = s.transit_to_location_id WHERE c.report_id = ? ORDER BY c.created_at ASC, c.number ASC`,
  )
    .bind(reportId)
    .all<ReportUnitQueryRow>();
  return rows.results;
}

function buildTimeline(
  reportEvents: readonly Awaited<ReturnType<typeof loadReportEvents>>[number][],
  unitEvents: readonly ReportSerialEventQueryRow[],
  unitByCaseId: ReadonlyMap<string, SerialReportUnitDto>,
  proofsByEvent: ReadonlyMap<string, SerialProofPhotoDto[]>,
): SerialReportTimelineItemDto[] {
  const items: SerialReportTimelineItemDto[] = [];

  for (const re of reportEvents) {
    const data = safeParseObj(re.data_json);
    items.push({
      id: re.id.trim(),
      kind: 'report',
      seq: 0,
      type: re.type.trim() as SerialReportEventType,
      occurredOn: re.occurred_on.trim(),
      createdAt: re.created_at,
      actorName: re.actor_name,
      actorTeam: asTeam(re.actor_team),
      message: re.message,
      changes: [],
      units: [],
      photoIds: [],
      proofPhotos: [],
      data,
    });
  }

  const batchGroups = new Map<string, SerialReportTimelineItemDto>();
  for (const ev of unitEvents) {
    const cid = ev.case_id.trim();
    const unit = unitByCaseId.get(cid);
    const data = safeParseObj(ev.data_json);
    const evPhotoIds = Array.isArray(data.photoIds)
      ? data.photoIds.filter((x): x is string => typeof x === 'string' && x !== '')
      : [];
    const proofs = proofsByEvent.get(ev.id.trim()) ?? [];
    const rawType = ev.type.trim();
    const evType: SerialEventType = EVENT_TYPE_SET.includes(rawType)
      ? (rawType as SerialEventType)
      : 'note';
    const changes = safeParseChanges(ev.changes_json);
    const stage =
      evType === 'declare_broken'
        ? 'broken'
        : typeof data.stage === 'string'
          ? data.stage
          : undefined;
    const batchId = typeof data.batchId === 'string' && data.batchId !== '' ? data.batchId : null;
    const batchMsg =
      batchId !== null
        ? typeof data.batchMessage === 'string'
          ? data.batchMessage
          : evType === 'report_failure' ||
              evType === 'service_diagnosis' ||
              evType === 'declare_broken'
            ? ''
            : ev.message
        : '';
    const unitMessage =
      batchId !== null && batchMsg !== '' && ev.message === batchMsg ? '' : ev.message;
    // G5: catatan baris cek ulang (`data.note`) hanya ditampilkan di linimasa internal, bukan di `message` publik.
    const internalNote =
      evType === 'report_failure' && typeof data.note === 'string' ? data.note.trim() : '';
    const displayUnitMessage =
      internalNote === ''
        ? unitMessage
        : unitMessage === ''
          ? internalNote
          : internalNote === unitMessage.trim()
            ? unitMessage
            : `${unitMessage}\n${internalNote}`;
    const timelineUnit: SerialReportTimelineUnitDto = {
      caseId: cid,
      serialId: ev.serial_id.trim(),
      serial: unit?.serial ?? '',
      ...(unit?.serial2 ? { serial2: unit.serial2 } : {}),
      itemLabel: unit?.itemLabel ?? '',
      ...(stage ? { stage } : {}),
      ...(displayUnitMessage !== '' ? { message: displayUnitMessage } : {}),
      ...(evPhotoIds.length > 0 ? { photoIds: evPhotoIds } : {}),
      ...(batchId !== null && changes.length > 0 ? { changes } : {}),
    };

    if (batchId !== null) {
      const groupKey = `${batchId}:${evType}`;
      const existing = batchGroups.get(groupKey);
      if (existing) {
        existing.units.push(timelineUnit);
        for (const p of evPhotoIds) {
          if (!existing.photoIds.includes(p)) existing.photoIds.push(p);
        }
        existing.proofPhotos.push(...proofs);
        continue;
      }
      const created: SerialReportTimelineItemDto = {
        id: ev.id.trim(),
        kind: 'batch',
        seq: Number(ev.seq),
        type: evType,
        occurredOn: ev.occurred_on.trim(),
        createdAt: ev.created_at,
        actorName: ev.actor_name,
        actorTeam: asTeam(ev.actor_team),
        message: batchMsg,
        changes,
        units: [timelineUnit],
        photoIds: [...evPhotoIds],
        proofPhotos: [...proofs],
        data,
      };
      batchGroups.set(groupKey, created);
      items.push(created);
    } else {
      items.push({
        id: ev.id.trim(),
        kind: 'unit',
        seq: Number(ev.seq),
        type: evType,
        occurredOn: ev.occurred_on.trim(),
        createdAt: ev.created_at,
        actorName: ev.actor_name,
        actorTeam: asTeam(ev.actor_team),
        message: displayUnitMessage,
        changes,
        units: [timelineUnit],
        photoIds: evPhotoIds,
        proofPhotos: proofs,
        data,
      });
    }
  }

  for (const group of batchGroups.values()) {
    splitBatchChanges(group, group.units);
  }

  // Filter keluar batch `report_failure` awal saat `createSerialReport` hanya jika redundant? Tidak: tampilkan kronologi lengkap;
  // aksi berbarengan auto-receive vs aksi utama diurutkan createdAt lalu seq agar Terima muncul sebelum diagnosis/cek ulang.
  items.sort((a, b) => {
    const cmp = a.createdAt.localeCompare(b.createdAt);
    if (cmp !== 0) return cmp;
    if (a.seq !== b.seq) return a.seq - b.seq;
    return a.id.localeCompare(b.id);
  });
  return items;
}

function asTeam(raw: string): 'qc' | 'service' | 'system' {
  const v = raw.trim();
  if (v === 'service' || v === 'system') return v;
  return 'qc';
}

function safeParseObj(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function safeParseChanges(raw: string): SerialChangeDto[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SerialChangeDto[]) : [];
  } catch {
    return [];
  }
}

const changeKey = (c: SerialChangeDto): string =>
  `${c.field}\u0000${c.from ?? ''}\u0000${c.to ?? ''}`;

/**
 * Memisahkan perubahan yang identik di seluruh unit batch (tetap di kartu batch) dari perubahan khusus per serial
 * (lokasi/stiker berbeda antar unit) agar linimasa batch tidak hanya menampilkan perubahan unit pertama.
 */
export function splitBatchChanges<T extends { changes?: SerialChangeDto[] }>(
  group: { changes: SerialChangeDto[] },
  units: T[],
): void {
  if (units.length <= 1) {
    if (units[0]) delete units[0].changes;
    return;
  }
  const unitLists = units.map((u) => u.changes ?? []);
  const commonKeys = new Set((unitLists[0] ?? []).map(changeKey));
  for (let i = 1; i < unitLists.length; i++) {
    const keys = new Set((unitLists[i] ?? []).map(changeKey));
    for (const key of commonKeys) {
      if (!keys.has(key)) commonKeys.delete(key);
    }
  }
  const seenCommon = new Set<string>();
  const common: SerialChangeDto[] = [];
  for (const ch of unitLists[0] ?? []) {
    const key = changeKey(ch);
    if (commonKeys.has(key) && !seenCommon.has(key)) {
      seenCommon.add(key);
      common.push(ch);
    }
  }
  group.changes = common;
  for (const unit of units) {
    const own = (unit.changes ?? []).filter((ch) => !commonKeys.has(changeKey(ch)));
    if (own.length > 0) unit.changes = own;
    else delete unit.changes;
  }
}
