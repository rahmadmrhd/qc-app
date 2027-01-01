import { nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { SESSION_COOKIE, verifySessionToken } from '@server/core/session';
import { liveWhere } from '@server/core/soft-delete';
import { problemResponse, toProblem } from '@server/http/problem';
import { limiterAddress } from '@server/http/proxy';
import { type AppBindings, newRequestId } from '@server/http/security';
import { loadUserContext } from '@server/modules/access/context';
import { findActiveFile } from '@server/modules/files/repo';
import { readFile } from '@server/modules/files/service';
import { extractFileRefs } from '@shared/items';
import { wibDateIso } from '@shared/postel';
import type {
  SerialPublicEventDto,
  SerialPublicReportDto,
  SerialPublicReportUnitNoteDto,
  SerialPublicUnitDto,
} from '@shared/serial-public';
import {
  publicActorName,
  reportLinkExpiresAt,
  SERIAL_CUSTODIES,
  SERIAL_EVENT_TYPES,
  SERIAL_REPORT_EVENT_TYPES,
  SERIAL_STATUSES,
  type SerialCustody,
  type SerialEventType,
  type SerialReportEventType,
  type SerialStatus,
} from '@shared/serials';
import { getCookie } from 'hono/cookie';
import { Hono } from 'hono/tiny';
import { readableBuIds } from './access';
import { reportLinkBaseDate } from './alert-job';
import { caseSummary } from './case-list';
import { loadCase, type SerialCaseRow } from './case-repo';
import { verifyAnyReportToken } from './public-link';
import type { SerialEventRow } from './repo';
import { splitBatchChanges } from './report-read';
import {
  loadReportEvents,
  loadReportRow,
  parsePhotoIdsJson,
  type SerialReportRow,
} from './report-repo';
import { toEvent } from './service';

/**
 * Halaman publik laporan rusak (`/api/public/serial-reports/:token`): mendukung token v2 (LP banyak unit, berlaku
 * selama LP terbuka sampai 60 hari WIB setelah semua unit selesai) maupun token v1 (unit tunggal legacy, menyelesaikan ke
 * LP induk bila sudah tertaut). Tanpa sesi; semua penolakan dijawab 404 problem+json seragam tanpa cache.
 * TANPA angka stok, alamat surel pengguna, foto bukti internal, atau `data` kejadian mentah.
 */
export const publicSerialApp = new Hono<AppBindings>();

const FAIL_LIMIT = 20;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const NOT_FOUND_MESSAGE = 'Laporan tidak ditemukan atau tautan sudah tidak berlaku';
const EVENTS_MAX = 500;
const FILE_ID_MAX_LENGTH = 100;
const FILE_REF_MESSAGES_MAX = 200;
/** Field perubahan yang boleh tampil publik; field lain (catatan, Item, sample, tanggal uji) tetap internal. */
const PUBLIC_CHANGE_FIELDS = new Set([
  'status',
  'stickers',
  'custody',
  'location',
  'serial',
  'bu',
  'units',
]);
/** Saat mengambil alih catatan lama, lokasi dan posisinya ikut internal. */
const TAKE_OVER_PUBLIC_FIELDS = new Set(['status', 'stickers']);

const STATUS_SET: readonly string[] = SERIAL_STATUSES;
const CUSTODY_SET: readonly string[] = SERIAL_CUSTODIES;
const EVENT_SET: readonly string[] = SERIAL_EVENT_TYPES;
const REPORT_EVENT_SET: readonly string[] = SERIAL_REPORT_EVENT_TYPES;

const asStatus = (value: string): SerialStatus =>
  (STATUS_SET.includes(value.trim()) ? value.trim() : 'good') as SerialStatus;
const asCustody = (value: string): SerialCustody =>
  (CUSTODY_SET.includes(value.trim()) ? value.trim() : 'qc') as SerialCustody;

function publicEventContext(
  data: Record<string, unknown>,
  stage?: string,
): Partial<
  Pick<
    SerialPublicEventDto,
    'leg' | 'fromLocationName' | 'toLocationName' | 'shipmentNote' | 'stage'
  >
> {
  return {
    ...(typeof data.leg === 'string' && data.leg !== '' ? { leg: data.leg } : {}),
    ...(typeof data.fromLocationName === 'string' && data.fromLocationName !== ''
      ? { fromLocationName: data.fromLocationName }
      : {}),
    ...(typeof data.toLocationName === 'string' && data.toLocationName !== ''
      ? { toLocationName: data.toLocationName }
      : {}),
    ...(typeof data.shipmentNote === 'string' && data.shipmentNote !== ''
      ? { shipmentNote: data.shipmentNote }
      : {}),
    ...(stage ? { stage } : {}),
  };
}

const noStore = (response: Response): Response => {
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
};

const notFound = (): Response =>
  noStore(problemResponse(toProblem(appError('NOT_FOUND', NOT_FOUND_MESSAGE), newRequestId())));

const tooMany = (): Response =>
  noStore(
    problemResponse(
      toProblem(
        appError('FORBIDDEN', 'Terlalu banyak percobaan, coba lagi nanti'),
        newRequestId(),
        { status: 429 },
      ),
    ),
  );

const limiterKey = (ip: string): string => `serial-report:${limiterAddress(ip)}`;

type PublicContext = { env: AppBindings['Bindings'] };

async function isBlocked(c: PublicContext): Promise<boolean> {
  const row = await c.env.DB.prepare('SELECT count, window_start FROM rate_limits WHERE `key` = ?')
    .bind(limiterKey(c.env.clientIp ?? 'unknown'))
    .first<{ count: number | string; window_start: number | string }>();
  if (!row) return false;
  const fresh = Number(row.window_start) >= nowOf(c.env) - FAIL_WINDOW_MS;
  return fresh && Number(row.count) >= FAIL_LIMIT;
}

async function recordFailure(c: PublicContext): Promise<void> {
  const now = nowOf(c.env);
  const cutoff = now - FAIL_WINDOW_MS;
  try {
    await c.env.DB.prepare(
      'INSERT INTO rate_limits (`key`, count, window_start) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE count = IF(window_start < ?, 1, count + 1), window_start = IF(window_start < ?, ?, window_start)',
    )
      .bind(limiterKey(c.env.clientIp ?? 'unknown'), now, cutoff, cutoff, now)
      .run();
  } catch {
    // pembatas best-effort
  }
}

interface PublicUnitRow {
  case_id: string;
  serial_id: string;
  serial: string;
  serial2: string;
  brand_name: string | null;
  model: string | null;
  bu_id: string;
  bu_code: string;
  bu_name: string;
  location_name: string | null;
  test_date: string;
  sample: number | string;
  status: string;
  custody: string;
  opened_on: string;
  closed_on: string;
  outcome: string;
  unit_note: string;
  unit_photo_ids: string;
  updated_at: string;
}

interface PublicTarget {
  reportId: string;
  number: string;
  buId: string;
  buCode: string;
  buName: string;
  openedOn: string;
  closedOn: string | null;
  isOpen: boolean;
  outcome: 'good' | 'broken' | null;
  reporterName: string;
  expiresOn: string | null;
  note: string;
  photoIds: string[];
  units: PublicUnitRow[];
  /** Kasus fokus untuk v1 compatibility (`serialId`, `caseId`, `unit`). */
  primaryCaseId: string;
}

const PUBLIC_UNIT_SELECT =
  "SELECT c.id AS case_id, c.serial_id, s.serial, COALESCE((SELECT n2.serial FROM serial_numbers n2 WHERE n2.serial_id = s.id AND n2.slot = 2 AND n2.deleted_at = s.deleted_at), '') AS serial2, b.name AS brand_name, i.model, c.bu_id, bu.code AS bu_code, bu.name AS bu_name, l.name AS location_name, s.test_date, s.sample, s.status, s.custody, c.opened_on, c.closed_on, c.outcome, c.unit_note, c.unit_photo_ids, c.updated_at FROM serial_cases c JOIN serials s ON s.id = c.serial_id JOIN business_units bu ON bu.id = c.bu_id LEFT JOIN items i ON i.id = s.item_id LEFT JOIN brands b ON b.id = i.brand_id LEFT JOIN locations l ON l.id = s.location_id";

async function loadPublicUnitsByReport(env: PublicContext['env'], reportId: string) {
  const rows = await env.DB.prepare(
    `${PUBLIC_UNIT_SELECT} WHERE ${liveWhere('s')} AND c.report_id = ? AND c.removed_at = '' ORDER BY c.created_at ASC, c.number ASC`,
  )
    .bind(reportId)
    .all<PublicUnitRow>();
  return rows.results;
}

async function loadPublicUnitByCase(env: PublicContext['env'], caseId: string) {
  return env.DB.prepare(
    `${PUBLIC_UNIT_SELECT} WHERE ${liveWhere('s')} AND c.id = ? AND c.removed_at = ''`,
  )
    .bind(caseId)
    .first<PublicUnitRow>();
}

async function resolvePublicTarget(c: PublicContext, token: string): Promise<PublicTarget | null> {
  const verified = await verifyAnyReportToken(c.env.SESSION_SECRET, token, nowOf(c.env));
  if (!verified) return null;

  let report: SerialReportRow | null = null;
  let legacyCase: SerialCaseRow | null = null;
  let units: PublicUnitRow[] = [];
  let expiresOn: string | null = null;

  if (verified.version === 'v2') {
    report = await loadReportRow(c.env.DB, verified.reportId);
    if (!report) return null;
    units = await loadPublicUnitsByReport(c.env, report.id.trim());
    if (units.length === 0) return null;

    const open = units.some((u) => u.closed_on.trim() === '');
    if (!open) {
      let maxClosedOn = '';
      let maxUpdatedAt = '';
      for (const u of units) {
        const co = u.closed_on.trim();
        if (co > maxClosedOn) {
          maxClosedOn = co;
          maxUpdatedAt = u.updated_at;
        } else if (co === maxClosedOn && u.updated_at > maxUpdatedAt) {
          maxUpdatedAt = u.updated_at;
        }
      }
      const expiresAt = reportLinkExpiresAt(reportLinkBaseDate(maxClosedOn, maxUpdatedAt));
      if (!Number.isFinite(expiresAt) || nowOf(c.env) > expiresAt) return null;
      expiresOn = wibDateIso(expiresAt);
    }
  } else {
    legacyCase = await loadCase(c.env.DB, verified.caseId);
    if (legacyCase === null || legacyCase.removed_at !== '') return null;
    const rid = legacyCase.report_id.trim();
    if (rid !== '') {
      report = await loadReportRow(c.env.DB, rid);
      units = await loadPublicUnitsByReport(c.env, rid);
    }
    if (units.length === 0) {
      const single = await loadPublicUnitByCase(c.env, legacyCase.id.trim());
      if (!single) return null;
      units = [single];
    }
    expiresOn = Number.isFinite(verified.expiresAt) ? wibDateIso(verified.expiresAt) : '';
  }

  const first = units[0];
  if (!first) return null;
  const isOpen = units.some((u) => u.closed_on.trim() === '');
  let maxClosedOn = '';
  for (const u of units) {
    const co = u.closed_on.trim();
    if (co > maxClosedOn) maxClosedOn = co;
  }
  const closedOn = !isOpen && maxClosedOn !== '' ? maxClosedOn : null;
  let outcome: 'good' | 'broken' | null = null;
  if (!isOpen) {
    if (units.some((u) => u.outcome.trim() === 'broken')) outcome = 'broken';
    else if (units.every((u) => u.outcome.trim() === 'good')) outcome = 'good';
  }

  const reporterEmail = report?.created_by ?? legacyCase?.created_by ?? '';
  const reporterUser =
    reporterEmail === ''
      ? null
      : await c.env.DB.prepare(`SELECT name FROM users WHERE email = ? AND ${liveWhere()} LIMIT 1`)
          .bind(reporterEmail)
          .first<{ name: string }>();

  // Laporan yang disimpan orang lain (`data.savedBy`): pelapor = pencatat, nama penyimpan tak boleh tampil di publik.
  const openedBy = await c.env.DB.prepare(
    `SELECT e.actor_name, e.data_json FROM serial_events e JOIN serial_cases sc ON sc.id = e.case_id JOIN serials s ON s.id = e.serial_id AND ${liveWhere('s')} WHERE e.type = 'report_failure' AND (sc.report_id = ? OR sc.id = ?) ORDER BY e.created_at, e.seq, e.id LIMIT 1`,
  )
    .bind(report?.id.trim() ?? '-', legacyCase?.id.trim() ?? '-')
    .first<{ actor_name: string; data_json: string }>();
  const recorderName =
    openedBy && safeParseObj(openedBy.data_json).savedBy ? openedBy.actor_name : '';

  const buRow =
    report && report.bu_id.trim() !== first.bu_id.trim()
      ? await c.env.DB.prepare('SELECT code, name FROM business_units WHERE id = ?')
          .bind(report.bu_id.trim())
          .first<{ code: string; name: string }>()
      : null;

  return {
    reportId: report?.id.trim() ?? legacyCase?.id.trim() ?? '',
    number: report?.number ?? legacyCase?.number ?? '',
    buId: report?.bu_id.trim() ?? first.bu_id.trim(),
    buCode: buRow?.code.trim() ?? first.bu_code.trim(),
    buName: buRow?.name.trim() ?? first.bu_name.trim(),
    openedOn: report?.opened_on.trim() ?? first.opened_on.trim(),
    closedOn,
    isOpen,
    outcome,
    reporterName: publicActorName(recorderName || (reporterUser?.name ?? reporterEmail)),
    expiresOn,
    note: report?.note ?? '',
    photoIds: report ? parsePhotoIdsJson(report.photo_ids) : [],
    units,
    primaryCaseId: legacyCase?.id.trim() ?? first.case_id.trim(),
  };
}

async function rejectToken(c: PublicContext): Promise<Response> {
  if (await isBlocked(c)) return tooMany();
  await recordFailure(c);
  return notFound();
}

async function viewerCanOpen(
  c: PublicContext & { cookie: string | undefined },
  buId: string,
): Promise<boolean> {
  try {
    const session = await verifySessionToken(c.env, c.cookie, nowOf(c.env));
    if (!session) return false;
    const user = await loadUserContext(c.env, session.email);
    return user !== null && readableBuIds(user).includes(buId);
  } catch {
    return false;
  }
}

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');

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

publicSerialApp.get('/serial-reports/:token', async (c) => {
  try {
    const target = await resolvePublicTarget(c, c.req.param('token'));
    if (!target) return rejectToken(c);

    const caseIds = target.units.map((u) => u.case_id.trim());
    const serialIds = [...new Set(target.units.map((u) => u.serial_id.trim()))];

    const [eventResult, reportEvents] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, serial_id, case_id, seq, type, occurred_on, created_at, actor_name, actor_team, message, changes_json, data_json FROM serial_events WHERE serial_id IN (${placeholders(serialIds.length)}) AND case_id IN (${placeholders(caseIds.length)}) ORDER BY created_at DESC, seq DESC LIMIT ?`,
      )
        .bind(...serialIds, ...caseIds, EVENTS_MAX)
        .all<SerialEventRow & { serial_id?: string }>(),
      target.reportId !== '' ? loadReportEvents(c.env.DB, target.reportId) : Promise.resolve([]),
    ]);
    // Laporan banyak unit dapat melewati EVENTS_MAX: yang dibuang harus kejadian TERLAMA (bukan tahap Rusak/Selesai di
    // ujung), jadi dimuat terbaru-dulu lalu dibalik ke urutan kronologis untuk linimasa dan ringkasan servis per unit.
    eventResult.results.reverse();

    const unitByCase = new Map(target.units.map((u) => [u.case_id.trim(), u] as const));
    const unitLastService = new Map<string, SerialPublicUnitDto['lastServiceSummary']>();

    for (const row of eventResult.results) {
      const evType = row.type.trim();
      if (evType !== 'service_diagnosis' && evType !== 'declare_broken') continue;
      const data = safeParseObj(row.data_json);
      const evPhotos = Array.isArray(data.photoIds)
        ? data.photoIds.filter((x): x is string => typeof x === 'string' && x !== '')
        : [];
      unitLastService.set(row.case_id.trim(), {
        occurredOn: row.occurred_on.trim(),
        stage:
          evType === 'declare_broken' ? 'broken' : typeof data.stage === 'string' ? data.stage : '',
        actorName: publicActorName(row.actor_name),
        messageSummary: caseSummary(row.message),
        photoCount: evPhotos.length,
      });
    }

    const publicUnits: SerialPublicUnitDto[] = target.units.map((u) => {
      const cid = u.case_id.trim();
      const closedOn = u.closed_on.trim();
      const outcome = u.outcome.trim();
      const svc = unitLastService.get(cid);
      return {
        caseId: cid,
        serialId: u.serial_id.trim(),
        serial: u.serial,
        ...(u.serial2 === '' ? {} : { serial2: u.serial2 }),
        itemLabel: `${u.brand_name ?? ''} ${(u.model ?? '').trim()}`.trim(),
        locationName: u.location_name ?? '',
        testDate: u.test_date.trim(),
        sample: Number(u.sample) === 1,
        status: asStatus(u.status),
        custody: asCustody(u.custody),
        closedOn: closedOn === '' ? null : closedOn,
        outcome: outcome === 'good' || outcome === 'broken' ? outcome : null,
        unitNote: u.unit_note,
        unitPhotoIds: parsePhotoIdsJson(u.unit_photo_ids),
        ...(svc ? { lastServiceSummary: svc } : {}),
      };
    });

    const publicEvents: SerialPublicEventDto[] = [];
    const batchGroups = new Map<string, SerialPublicEventDto>();

    for (const row of eventResult.results) {
      const event = toEvent(row);
      const u = unitByCase.get(row.case_id.trim());
      const data = safeParseObj(row.data_json);
      const evPhotos = Array.isArray(data.photoIds)
        ? data.photoIds.filter((x): x is string => typeof x === 'string' && x !== '')
        : [];
      const rawType = row.type.trim();
      const type = (EVENT_SET.includes(rawType) ? rawType : 'note') as SerialEventType;
      // Daftar putih: pindah BU atau hidup lagi mencatat isi catatan lama (hanya untuk linimasa internal).
      const takenOver =
        event.type === 'report_failure' && Boolean(event.data.bu || event.data.restored);
      const publicFields = takenOver ? TAKE_OVER_PUBLIC_FIELDS : PUBLIC_CHANGE_FIELDS;
      const changes = event.changes
        .filter((ch) => publicFields.has(ch.field))
        .map((ch) => ({ field: ch.field, from: ch.from, to: ch.to }));
      const stage =
        type === 'declare_broken'
          ? 'broken'
          : typeof data.stage === 'string'
            ? data.stage
            : undefined;
      const itemLabel = u ? `${u.brand_name ?? ''} ${(u.model ?? '').trim()}`.trim() : '';

      const batchId = typeof data.batchId === 'string' && data.batchId !== '' ? data.batchId : null;
      const contextData = publicEventContext(data, stage);
      if (batchId !== null) {
        const key = `${batchId}:${type}`;
        const existing = batchGroups.get(key);
        const batchMsg =
          typeof data.batchMessage === 'string'
            ? data.batchMessage
            : type === 'report_failure' || type === 'service_diagnosis' || type === 'declare_broken'
              ? ''
              : event.message;
        const unitMessage = batchMsg !== '' && event.message === batchMsg ? '' : event.message;
        const unitNote: SerialPublicReportUnitNoteDto = {
          serial: u?.serial ?? '',
          ...(u && u.serial2 !== '' ? { serial2: u.serial2 } : {}),
          itemLabel,
          ...(stage ? { stage } : {}),
          message: unitMessage,
          photoIds: evPhotos,
          ...(changes.length > 0 ? { changes } : {}),
        };
        if (existing) {
          existing.serials = [...(existing.serials ?? []), u?.serial ?? ''].filter(Boolean);
          existing.unitNotes = [...(existing.unitNotes ?? []), unitNote];
          for (const pid of evPhotos) {
            existing.photoIds = existing.photoIds ?? [];
            if (!existing.photoIds.includes(pid)) existing.photoIds.push(pid);
          }
          continue;
        }
        const grouped: SerialPublicEventDto = {
          id: row.id.trim(),
          kind: 'batch',
          seq: event.seq,
          type,
          occurredOn: event.occurredOn,
          createdAt: row.created_at,
          actorName: publicActorName(event.actorName),
          actorTeam: event.actorTeam,
          message: batchMsg,
          changes,
          serials: u ? [u.serial] : [],
          photoIds: [...evPhotos],
          unitNotes: [unitNote],
          ...contextData,
        };
        batchGroups.set(key, grouped);
        publicEvents.push(grouped);
      } else {
        publicEvents.push({
          id: row.id.trim(),
          kind: 'unit',
          seq: event.seq,
          type,
          occurredOn: event.occurredOn,
          createdAt: row.created_at,
          actorName: publicActorName(event.actorName),
          actorTeam: event.actorTeam,
          message: event.message,
          changes,
          ...(u ? { serial: u.serial } : {}),
          ...(evPhotos.length > 0 ? { photoIds: evPhotos } : {}),
          ...contextData,
        });
      }
    }

    for (const group of batchGroups.values()) {
      splitBatchChanges(group, group.unitNotes ?? []);
    }

    for (const re of reportEvents) {
      const rawType = re.type.trim();
      const type = (REPORT_EVENT_SET.includes(rawType) ? rawType : 'note') as SerialReportEventType;
      if (type === 'report_updated') continue;
      publicEvents.push({
        id: re.id.trim(),
        kind: 'report',
        seq: 0,
        type,
        occurredOn: re.occurred_on.trim(),
        createdAt: re.created_at,
        actorName: publicActorName(re.actor_name),
        actorTeam: re.actor_team.trim() === 'service' ? 'service' : 'qc',
        message: re.message,
        changes: [],
      });
    }

    publicEvents.sort((a, b) => {
      const cmp = (a.createdAt ?? '').localeCompare(b.createdAt ?? '');
      return cmp !== 0 ? cmp : a.seq - b.seq;
    });

    const primaryUnit =
      publicUnits.find((u) => u.caseId === target.primaryCaseId) ?? publicUnits[0];
    if (!primaryUnit) return rejectToken(c);
    const firstReportFailure = eventResult.results.find((e) => e.type.trim() === 'report_failure');
    const reportNote = target.note !== '' ? target.note : (firstReportFailure?.message ?? '');

    const body: SerialPublicReportDto = {
      reportId: target.reportId,
      number: target.number,
      buCode: target.buCode,
      buName: target.buName,
      openedOn: target.openedOn,
      closedOn: target.closedOn,
      isOpen: target.isOpen,
      outcome: target.outcome,
      reporterName: target.reporterName,
      expiresOn: target.expiresOn,
      viewerCanOpen: await viewerCanOpen(
        { env: c.env, cookie: getCookie(c, SESSION_COOKIE) },
        target.buId,
      ),
      note: reportNote,
      photoIds: target.photoIds,
      units: publicUnits,
      serialId: primaryUnit.serialId,
      caseId: primaryUnit.caseId,
      unit: {
        serial: primaryUnit.serial,
        ...(primaryUnit.serial2 === undefined ? {} : { serial2: primaryUnit.serial2 }),
        itemLabel: primaryUnit.itemLabel,
        buCode: target.buCode,
        buName: target.buName,
        locationName: primaryUnit.locationName,
        testDate: primaryUnit.testDate,
        sample: primaryUnit.sample,
        status: primaryUnit.status,
      },
      events: publicEvents,
    };
    return noStore(c.json(body));
  } catch (error) {
    return noStore(problemResponse(toProblem(error, newRequestId())));
  }
});

publicSerialApp.get('/serial-reports/:token/files/:fileId', async (c) => {
  try {
    const target = await resolvePublicTarget(c, c.req.param('token'));
    if (!target) return rejectToken(c);
    const fileId = c.req.param('fileId');
    if (fileId === '' || fileId.length > FILE_ID_MAX_LENGTH) return notFound();

    const record = await findActiveFile(c.env, fileId);
    if (!record) return notFound();

    let authorized = false;
    if (
      record.ownerType === 'serialreport' &&
      record.ownerId === target.reportId &&
      target.photoIds.includes(fileId)
    ) {
      authorized = true;
    } else if (record.ownerType === 'serial') {
      const matchingUnits = target.units.filter((u) => u.serial_id.trim() === record.ownerId);
      for (const matchingUnit of matchingUnits) {
        if (parsePhotoIdsJson(matchingUnit.unit_photo_ids).includes(fileId)) {
          authorized = true;
          break;
        }
        const evRows = await c.env.DB.prepare(
          'SELECT message, data_json FROM serial_events WHERE serial_id = ? AND case_id = ? AND (LOCATE(?, message) > 0 OR LOCATE(?, data_json) > 0) ORDER BY seq LIMIT ?',
        )
          .bind(
            matchingUnit.serial_id.trim(),
            matchingUnit.case_id.trim(),
            fileId,
            fileId,
            FILE_REF_MESSAGES_MAX,
          )
          .all<{ message: string; data_json: string }>();
        for (const ev of evRows.results) {
          if (extractFileRefs(ev.message).includes(fileId)) {
            authorized = true;
            break;
          }
          const parsed = safeParseObj(ev.data_json);
          if (Array.isArray(parsed.photoIds) && parsed.photoIds.includes(fileId)) {
            authorized = true;
            break;
          }
        }
        if (authorized) break;
      }
    }

    if (!authorized) return notFound();

    const content = await readFile(
      c.env,
      { id: fileId },
      {
        email: '',
        itemBuIds: null,
        canReadStickerFiles: false,
        serialBuIds: [target.buId],
      },
      record,
    );
    return noStore(
      new Response(content.bytes, {
        status: 200,
        headers: { 'Content-Type': content.mime, 'X-Content-Type-Options': 'nosniff' },
      }),
    );
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'NOT_FOUND') return notFound();
    return noStore(problemResponse(toProblem(error, newRequestId())));
  }
});
