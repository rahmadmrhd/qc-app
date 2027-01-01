import { writeAudit } from '@server/core/audit';
import { DbError, type DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { mapDuplicateError } from '@server/modules/access/repo';
import { planAttachFiles } from '@server/modules/files/service';
import type { CreateSerialReportInput, SerialReportDetailDto } from '@shared/contract';
import { wibDateIso } from '@shared/postel';
import { caseNumberPeriod } from '@shared/serials';
import { canWriteBu, readableBuIds } from './access';
import { reserveCaseNumber, runWithCaseNumber } from './case-repo';
import { RecorderResolver } from './recorder';
import { getSerialReport } from './report-read';
import { insertReportStmt, loadReportByClientId, type SerialReportRow } from './report-repo';
import { prepareReportUnits } from './report-units';
import { SERIAL_CONFLICTS, validationError } from './service';

/** Jawaban minimal kiriman ulang: hanya isi yang dikirim penyimpan sendiri, tanpa keadaan laporan sekarang. */
function sentOnly(report: SerialReportRow, input: CreateSerialReportInput): SerialReportDetailDto {
  const count = input.units.length;
  return {
    id: report.id.trim(),
    number: report.number.trim(),
    buId: input.buId,
    buCode: '',
    buName: '',
    openedOn: input.openedOn,
    closedOn: null,
    isOpen: true,
    durationDays: 0,
    reporter: report.created_by,
    reporterName: '',
    summary: '',
    activeUnitCount: count,
    totalUnitCount: count,
    removedUnitCount: 0,
    statusCounts: { reported: count },
    outcomeCounts: { good: 0, broken: 0, removed: 0 },
    photoCount: input.photoIds.length,
    lastActivityAt: report.created_at,
    updatedAt: report.created_at,
    note: input.note,
    photoIds: input.photoIds,
    units: [],
    timeline: [],
    canEditReport: false,
    canManageUnits: false,
    canServiceAct: false,
    canQcAct: false,
  };
}

const REPLAY_CONFLICT = 'Permintaan ini sudah dipakai';

function unitClientIdOf(data: string | null): string {
  try {
    const parsed = JSON.parse(data ?? '{}') as { unitClientId?: unknown };
    return typeof parsed.unitClientId === 'string' ? parsed.unitClientId : '';
  } catch {
    return '';
  }
}

/**
 * Memastikan kiriman ulang ber-`clientId` sama benar-benar milik pelaku, BU, dan serial yang pernah menjadi unit
 * laporan itu: membaca `serial_cases + serials + serial_numbers` TANPA saringan hidup agar serial terhapus lunak,
 * unit yang dikeluarkan, tambahan unit (`addUnits`), dan perubahan nomor (`serials.update`) tidak menimbulkan CONFLICT
 * palsu, sambil tetap menolak pemakaian ulang `clientId` untuk serial berbeda.
 */
async function assertReportReplayMatches(
  env: Env,
  existing: SerialReportRow,
  user: UserContext,
  input: CreateSerialReportInput,
): Promise<void> {
  if (existing.created_by !== user.email || existing.bu_id.trim() !== input.buId) {
    throw appError('CONFLICT', REPLAY_CONFLICT);
  }
  const stored = await env.DB.prepare(
    `SELECT c.serial_id, s.client_id, (SELECT e.data_json FROM serial_events e WHERE e.case_id = c.id AND e.type = 'report_failure' ORDER BY e.seq LIMIT 1) AS opened_data, s.serial, COALESCE(sn2.serial, '') AS serial2 FROM serial_cases c JOIN serials s ON s.id = c.serial_id LEFT JOIN serial_numbers sn2 ON sn2.serial_id = s.id AND sn2.slot = 2 WHERE c.report_id = ?`,
  )
    .bind(existing.id.trim())
    .all<{
      serial_id: string;
      client_id: string;
      opened_data: string | null;
      serial: string;
      serial2: string;
    }>();

  interface StoredUnit {
    serialId: string;
    /** `serials.client_id` dan `data.unitClientId` (catatan yang diambil alih memakai `client_id` lamanya). */
    clientIds: Set<string>;
    serial: string;
    serial2: string;
    knownSerials: Set<string>;
    hadSerial2Later: boolean;
  }
  const unitsById = new Map<string, StoredUnit>();
  for (const row of stored.results) {
    const sid = row.serial_id.trim();
    const claimedId = unitClientIdOf(row.opened_data);
    const known = unitsById.get(sid);
    if (known) {
      if (claimedId !== '') known.clientIds.add(claimedId);
      continue;
    }
    const sn1 = row.serial.trim();
    const sn2 = row.serial2.trim();
    const knownSerials = new Set<string>([sn1]);
    if (sn2 !== '') knownSerials.add(sn2);
    unitsById.set(sid, {
      serialId: sid,
      clientIds: new Set([row.client_id.trim(), ...(claimedId === '' ? [] : [claimedId])]),
      serial: sn1,
      serial2: sn2,
      knownSerials,
      hadSerial2Later: false,
    });
  }
  if (unitsById.size === 0) {
    throw appError('CONFLICT', REPLAY_CONFLICT);
  }

  const tryMatch = (
    unit: CreateSerialReportInput['units'][number],
    claimed: Set<string>,
    useHistory: boolean,
  ): string | null => {
    const matchesNumbers = (candidate: StoredUnit): boolean => {
      if (!useHistory) {
        if (candidate.serial !== unit.serial) return false;
        if (unit.serial2 !== undefined && candidate.serial2 !== unit.serial2) return false;
        if (unit.kind === 'new' && unit.serial2 === undefined && candidate.serial2 !== '') {
          return false;
        }
        return true;
      }
      if (!candidate.knownSerials.has(unit.serial)) return false;
      if (unit.serial2 !== undefined && !candidate.knownSerials.has(unit.serial2)) return false;
      if (
        unit.kind === 'new' &&
        unit.serial2 === undefined &&
        candidate.serial2 !== '' &&
        !candidate.hadSerial2Later
      ) {
        return false;
      }
      return true;
    };

    if (unit.kind === 'existing') {
      const candidate = unitsById.get(unit.serialId);
      if (!candidate || claimed.has(candidate.serialId)) return null;
      return matchesNumbers(candidate) ? candidate.serialId : null;
    }

    // Unit `new`: cocokkan lewat `client_id` unit lebih dulu bila dikirim (terutama bila nomor diganti sesudahnya).
    if (unit.clientId !== undefined) {
      for (const candidate of unitsById.values()) {
        if (claimed.has(candidate.serialId)) continue;
        if (candidate.clientIds.has(unit.clientId)) {
          return matchesNumbers(candidate) ? candidate.serialId : null;
        }
      }
      return null;
    }

    for (const candidate of unitsById.values()) {
      if (claimed.has(candidate.serialId)) continue;
      if (matchesNumbers(candidate)) return candidate.serialId;
    }
    return null;
  };

  let claimed = new Set<string>();
  let allMatched = true;
  for (const unit of input.units) {
    const matchedId = tryMatch(unit, claimed, false);
    if (matchedId === null) {
      allMatched = false;
      break;
    }
    claimed.add(matchedId);
  }
  if (allMatched) return;

  // Tahap cadangan (hanya bila nomor tak cocok keadaan kini, mis. sesudah ganti nomor lewat `serials.update`):
  // kumpulkan riwayat nomor dari `data_changed` agar replay sah tidak ditolak, sementara nomor asing tetap CONFLICT.
  const ids = [...unitsById.keys()];
  const changes = await env.DB.prepare(
    `SELECT serial_id, changes_json FROM serial_events WHERE serial_id IN (${ids.map(() => '?').join(', ')}) AND type = 'data_changed'`,
  )
    .bind(...ids)
    .all<{ serial_id: string; changes_json: string }>();
  for (const ev of changes.results) {
    const target = unitsById.get(ev.serial_id.trim());
    if (!target) continue;
    try {
      const list: unknown = JSON.parse(ev.changes_json);
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const { field, from, to } = entry as { field?: unknown; from?: unknown; to?: unknown };
        if (field !== 'serial' && field !== 'serial2') continue;
        if (typeof from === 'string' && from.trim() !== '') target.knownSerials.add(from.trim());
        if (typeof to === 'string' && to.trim() !== '') target.knownSerials.add(to.trim());
        if (field === 'serial2' && (from === null || from === '')) target.hadSerial2Later = true;
      }
    } catch {
      // Abaikan JSON rusak.
    }
  }

  claimed = new Set<string>();
  for (const unit of input.units) {
    const matchedId = tryMatch(unit, claimed, true);
    if (matchedId === null) {
      throw appError('CONFLICT', REPLAY_CONFLICT);
    }
    claimed.add(matchedId);
  }
}

/**
 * Membuat Laporan Rusak banyak unit (`serialReports.create`): satu baris induk `serial_reports` beserta 1..100
 * unit (`serial_cases` bernomor `<LP>#<seq>`). Semua unit wajib satu BU target; idempoten lewat `client_id`.
 */
export async function createSerialReport(
  env: Env,
  user: UserContext,
  input: CreateSerialReportInput,
): Promise<SerialReportDetailDto> {
  const recorders = new RecorderResolver(env, user);
  // Jawaban dibaca dengan izin pencatat unit pertama: penyimpan bisa tak berhak membaca BU laporan.
  const effectiveUser = async (): Promise<UserContext> =>
    (await recorders.actorFor(input.units[0]?.recorder, input.buId)).effective;
  const respond = async (id: string): Promise<SerialReportDetailDto> =>
    getSerialReport(env, await effectiveUser(), { id });
  // Kiriman ulang yang cocok tetap sukses walau bukti pencatat tak lagi berlaku dan penyimpan tak boleh membaca BU.
  const replay = (report: SerialReportRow): Promise<SerialReportDetailDto> =>
    effectiveUser().then((reader) =>
      readableBuIds(reader).includes(input.buId)
        ? getSerialReport(env, reader, { id: report.id.trim() })
        : sentOnly(report, input),
    );

  const preExisting = await loadReportByClientId(env.DB, input.clientId);
  if (preExisting) {
    await assertReportReplayMatches(env, preExisting, user, input);
    return replay(preExisting);
  }

  const today = wibDateIso(nowOf(env));
  if (input.openedOn > today) {
    throw validationError('openedOn', 'Tanggal tidak boleh di masa depan');
  }
  for (const unit of input.units) {
    if (!canWriteBu((await recorders.actorFor(unit.recorder, input.buId)).effective, input.buId)) {
      throw appError('FORBIDDEN', 'Kamu tidak punya hak Lapor Rusak pada BU ini');
    }
  }
  const buRow = await env.DB.prepare(
    `SELECT code FROM business_units WHERE ${liveWhere()} AND id = ? AND status = 'active'`,
  )
    .bind(input.buId)
    .first<{ code: string }>();
  if (!buRow) {
    throw validationError('buId', 'BU tidak ditemukan atau tidak aktif');
  }
  const buCode = buRow.code.trim();
  const period = caseNumberPeriod(today);

  let createdReportId = '';
  const attempt = async (): Promise<void> => {
    const insideExisting = await loadReportByClientId(env.DB, input.clientId);
    if (insideExisting) {
      await assertReportReplayMatches(env, insideExisting, user, input);
      createdReportId = insideExisting.id.trim();
      return;
    }

    const reportId = newId();
    const batchId = newId();
    const reservation = await reserveCaseNumber(env, buCode, period);
    const now = nowIso(env);

    const reportAttach = await planAttachFiles(
      env,
      input.photoIds,
      'serialreport',
      reportId,
      undefined,
      user.email,
    );
    const prepared = await prepareReportUnits(env, user, {
      reportId,
      reportNumber: reservation.number,
      buId: input.buId,
      occurredOn: input.openedOn,
      now,
      startSeq: 1,
      batchId,
      sharedNote: input.note,
      units: input.units,
    });

    const auditStmt = writeAudit(env.DB, {
      ts: now,
      actor: user.email,
      action: 'serialreport.create',
      target: reservation.number,
      targetId: reportId,
      after: {
        number: reservation.number,
        buId: input.buId,
        unitCount: input.units.length,
        serials: prepared.affectedSerials,
      },
    });

    const statements: DbStatement[] = [
      ...reservation.statements,
      insertReportStmt(env.DB, {
        id: reportId,
        number: reservation.number,
        buId: input.buId,
        note: input.note,
        photoIds: input.photoIds,
        openedOn: input.openedOn,
        clientId: input.clientId,
        now,
        actorEmail: user.email,
      }),
      ...reportAttach,
      ...prepared.statements,
      auditStmt,
    ];
    await env.DB.batch(statements);
    createdReportId = reportId;
  };

  try {
    await runWithCaseNumber(
      env,
      '',
      null,
      attempt,
      'Laporan sedang dibuat secara bersamaan; coba lagi',
    );
  } catch (error) {
    if (error instanceof DbError && error.kind === 'duplicate') {
      // Balapan retry serentak: pada duplikat APA PUN (bisa serial_reports_client_id, serials_client_id, atau
      // serial_numbers), baca ulang client_id laporan dulu agar kiriman ulang tetap idempoten.
      const raced = await loadReportByClientId(env.DB, input.clientId);
      if (raced) {
        await assertReportReplayMatches(env, raced, user, input);
        return replay(raced);
      }
      throw mapDuplicateError(error, SERIAL_CONFLICTS);
    }
    throw error;
  }

  return respond(createdReportId);
}
