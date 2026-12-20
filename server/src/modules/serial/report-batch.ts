import { writeAudit } from '@server/core/audit';
import { isGuardFailure } from '@server/core/cas';
import { DbError, type DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError, isAppError } from '@server/core/errors';
import { statementsFor } from '@server/core/events';
import { newId } from '@server/core/id';
import type { UserContext } from '@server/modules/access/context';
import { planAttachFiles } from '@server/modules/files/service';
import type {
  SerialChangeDto,
  SerialReportActBatchInput,
  SerialReportDetailDto,
  SerialReportServiceBatchInput,
} from '@shared/contract';
import { wibDateIso } from '@shared/postel';
import { resolveAction, SERIAL_FLOW, sendLegOf } from '@shared/serial-flow';
import {
  SERIAL_CUSTODIES,
  SERIAL_CUSTODY_LABELS,
  SERIAL_LIMITS,
  SERIAL_REPORT_LIMITS,
  SERIAL_STATUS_LABELS,
  SERIAL_STATUSES,
  type SerialCustody,
  type SerialEventType,
  type SerialStatus,
  serialsOf,
} from '@shared/serials';
import { wibParts } from '@shared/wib';
import { modulesOn, readableBuIds } from './access';
import { resolveBuTarget, stickerRaise } from './act';
import { moveBuStatements } from './bu-history';
import {
  closeCaseStmt,
  loadCasesByReport,
  setCaseOriginStmt,
  setCaseUnitNoteStmt,
} from './case-repo';
import { daysBetween } from './dates';
import { planProofAttach } from './proof/attach';
import { qcResultStmts, resolveQcResult } from './qc-result';
import {
  activeLocationName,
  escapeLike,
  insertNextEventStmt,
  loadSerialRow,
  locationNameOf,
  type SerialColumn,
  updateSerialStmt,
} from './repo';
import { getSerialReport } from './report-read';
import { loadReportRow, touchReportStmt, updateReportStmt } from './report-repo';
import { LOCATION_MESSAGE, nextStamp, SerialLookupMemo, validationError } from './service';
import { effectiveServiceLocations } from './service-locations';

const REPORT_NOT_FOUND = 'Laporan tidak ditemukan';
const REPORT_CLOSED = 'Laporan sudah selesai dan tidak dapat ditindak';
const REPLAY_CONFLICT = 'Permintaan ini sudah dipakai';
const STATUS_SET: readonly string[] = SERIAL_STATUSES;
const CUSTODY_SET: readonly string[] = SERIAL_CUSTODIES;

const asStatus = (value: string): SerialStatus =>
  (STATUS_SET.includes(value.trim()) ? value.trim() : 'good') as SerialStatus;
const asCustody = (value: string): SerialCustody =>
  (CUSTODY_SET.includes(value.trim()) ? value.trim() : 'qc') as SerialCustody;

async function checkBatchEventReplay(
  env: Env,
  user: UserContext,
  input: {
    clientId: string;
    occurredOn: string;
    reportId: string;
    serialIds: readonly string[];
    allowedTypes: readonly string[];
  },
): Promise<boolean> {
  if (input.serialIds.length === 0) return false;
  const rows = await env.DB.prepare(
    "SELECT serial_id, actor_id, type, occurred_on, data_json FROM serial_events WHERE client_id LIKE ? ESCAPE '!'",
  )
    .bind(`${escapeLike(input.clientId)}:%`)
    .all<{
      serial_id: string;
      actor_id: string;
      type: string;
      occurred_on: string;
      data_json: string;
    }>();
  if (rows.results.length === 0) return false;
  if (rows.results.length !== input.serialIds.length) {
    throw appError('CONFLICT', REPLAY_CONFLICT);
  }
  const wanted = new Set(input.serialIds);
  for (const row of rows.results) {
    let reportMatch = false;
    try {
      const parsed = JSON.parse(row.data_json) as { reportId?: unknown };
      reportMatch = parsed.reportId === input.reportId;
    } catch {
      reportMatch = false;
    }
    const ok =
      wanted.has(row.serial_id.trim()) &&
      row.actor_id.trim() === (user.userId ?? '') &&
      row.occurred_on.trim() === input.occurredOn &&
      input.allowedTypes.includes(row.type.trim()) &&
      reportMatch;
    if (!ok) throw appError('CONFLICT', REPLAY_CONFLICT);
  }
  return true;
}

/**
 * Aksi massal tim QC pada LP banyak unit (`serialReports.actBatch`): `send` (Kirim ke servis), `receive` (Terima di QC),
 * `recheck_pass` (Lolos cek ulang, opsional pindah BU & tempel stiker per unit), `recheck_fail` (Gagal cek ulang).
 */
export async function actSerialReportBatch(
  env: Env,
  user: UserContext,
  input: SerialReportActBatchInput,
): Promise<SerialReportDetailDto> {
  const report = await loadReportRow(env.DB, input.id);
  if (!report) throw appError('NOT_FOUND', REPORT_NOT_FOUND);
  const reportId = report.id.trim();
  const reportBuId = report.bu_id.trim();
  if (!readableBuIds(user).includes(reportBuId)) {
    throw appError('NOT_FOUND', REPORT_NOT_FOUND);
  }
  const mods = modulesOn(user, reportBuId);
  if (!mods.serial) {
    throw appError('FORBIDDEN', 'Aksi ini hanya untuk tim QC');
  }
  const serialIds = input.rows.map((r) => r.serialId);
  if (
    await checkBatchEventReplay(env, user, {
      clientId: input.clientId,
      occurredOn: input.occurredOn,
      reportId,
      serialIds,
      allowedTypes: [input.action],
    })
  ) {
    return getSerialReport(env, user, { id: reportId });
  }

  const today = wibDateIso(nowOf(env));
  if (input.occurredOn > today) {
    throw validationError('occurredOn', 'Tanggal tidak boleh di masa depan');
  }
  const cases = await loadCasesByReport(env.DB, reportId);
  const activeBySerial = new Map(
    cases
      .filter((c) => c.closed_on === '' && c.removed_at === '')
      .map((c) => [c.serial_id.trim(), c] as const),
  );
  if (activeBySerial.size === 0) throw appError('CONFLICT', REPORT_CLOSED);

  // Untuk `send`: muat opsi lokasi servis efektif sekali saja sebelum memproses tiap unit.
  let sendTarget: { id: string; name: string } | undefined;
  if (input.action === 'send') {
    const options = await effectiveServiceLocations(env);
    if (options.length === 0) {
      throw validationError('toLocationId', 'Belum ada lokasi servis yang aktif');
    }
    sendTarget =
      input.toLocationId !== undefined
        ? options.find((o) => o.id === input.toLocationId)
        : options.length === 1
          ? options[0]
          : undefined;
    if (input.toLocationId !== undefined && !sendTarget) {
      throw validationError('toLocationId', 'Lokasi tujuan bukan lokasi servis');
    }
    if (!sendTarget) {
      throw validationError('toLocationId', 'Pilih dulu lokasi servis tujuannya');
    }
  }

  const baseNow = nowIso(env);
  const batchId = newId();
  const memo = new SerialLookupMemo(env);
  const touchedStickers = new Set<string>();
  const stmts: DbStatement[] = [];
  const affectedSerials: string[] = [];
  const proofChecks: (() => Promise<void>)[] = [];

  for (const item of input.rows) {
    const activeCase = activeBySerial.get(item.serialId);
    if (!activeCase) {
      throw appError('CONFLICT', 'Salah satu unit tidak lagi aktif di laporan ini');
    }
    const row = await loadSerialRow(env.DB, item.serialId);
    if (!row) throw appError('NOT_FOUND', 'Serial Number tidak ditemukan');
    if (input.occurredOn < activeCase.opened_on.trim()) {
      throw validationError(
        'occurredOn',
        `Tanggal tidak boleh sebelum ${row.serial} dilaporkan (${activeCase.opened_on.trim()})`,
      );
    }

    const serialId = row.id.trim();
    const caseId = activeCase.id.trim();
    const status = asStatus(row.status);
    const custody = asCustody(row.custody);
    const resolved = resolveAction(input.action, { status, custody }, mods);
    if ('error' in resolved) {
      throw resolved.error === 'state'
        ? appError(
            'CONFLICT',
            `Unit ${row.serial} tidak bisa ditindak dengan aksi ini pada status sekarang`,
          )
        : appError('FORBIDDEN', 'Aksi ini bukan bagian tim kamu');
    }

    const flow = resolved.row;
    const now = nextStamp(baseNow, row.updated_at);
    const set: Partial<Record<SerialColumn, string | number>> = {};
    const caseStmts: DbStatement[] = [];
    const tail: DbStatement[] = [];
    const preEvents: {
      id: string;
      type: SerialEventType;
      message: string;
      changes: SerialChangeDto[];
      data: Record<string, unknown>;
    }[] = [];

    let currentLocId = row.location_id.trim();
    let currentLocName = row.location_name ?? '';
    let midCustody: SerialCustody = custody;

    // Terima otomatis bila cek ulang dari `transit`
    if (
      custody === 'transit' &&
      (input.action === 'recheck_pass' || input.action === 'recheck_fail')
    ) {
      if (row.transit_on !== '' && input.occurredOn < row.transit_on) {
        throw validationError(
          'occurredOn',
          `Tanggal untuk ${row.serial} tidak boleh sebelum tanggal kirim (${row.transit_on})`,
        );
      }
      const leg = sendLegOf('receive', status);
      const recvFlow = SERIAL_FLOW.find((f) => f.action === 'receive' && f.leg === leg);
      midCustody = recvFlow && recvFlow.toCustody !== 'same' ? recvFlow.toCustody : custody;
      const targetId = row.transit_to_location_id.trim();
      if (targetId !== '' && (await activeLocationName(env.DB, targetId)) === null) {
        throw validationError('action', `Terima dulu unit ${row.serial} di lokasi aktif`);
      }
      const targetName = row.transit_to_name ?? currentLocName;
      const autoChanges: SerialChangeDto[] = [
        {
          field: 'custody',
          from: SERIAL_CUSTODY_LABELS[custody],
          to: SERIAL_CUSTODY_LABELS[midCustody],
        },
      ];
      if (targetId !== '' && targetId !== currentLocId) {
        set.location_id = targetId;
        autoChanges.push({ field: 'location', from: currentLocName, to: targetName });
        currentLocId = targetId;
        currentLocName = targetName;
      }
      set.transit_from_location_id = '';
      set.transit_to_location_id = '';
      set.transit_on = '';
      preEvents.push({
        id: newId(),
        type: 'receive',
        message: '',
        changes: autoChanges,
        data: {
          leg,
          auto: true,
          batchId,
          reportId,
          reportNumber: report.number,
          fromLocationName: row.transit_from_name ?? '',
          toLocationName: targetName,
          daysInTransit: daysBetween(row.transit_on, input.occurredOn),
        },
      });
    }

    const newStatus = flow.toStatus === 'same' ? status : flow.toStatus;
    const newCustody = flow.toCustody === 'same' ? midCustody : flow.toCustody;
    const mainChanges: SerialChangeDto[] = [];
    if (newStatus !== status) {
      set.status = newStatus;
      mainChanges.push({
        field: 'status',
        from: SERIAL_STATUS_LABELS[status],
        to: SERIAL_STATUS_LABELS[newStatus],
      });
    }
    if (newCustody !== custody) set.custody = newCustody;
    if (newCustody !== midCustody) {
      mainChanges.push({
        field: 'custody',
        from: SERIAL_CUSTODY_LABELS[midCustody],
        to: SERIAL_CUSTODY_LABELS[newCustody],
      });
    }

    const mainId = newId();
    let mainData: Record<string, unknown> = {};
    let buMove: { toBuId: string; toCode: string } | null = null;

    if (input.action === 'send' && sendTarget) {
      caseStmts.push(setCaseOriginStmt(env.DB, caseId, currentLocId, now));
      set.transit_from_location_id = currentLocId;
      set.transit_to_location_id = sendTarget.id;
      set.transit_on = input.occurredOn;
      mainData = {
        leg: flow.leg,
        caseNumber: activeCase.number,
        reportId,
        reportNumber: report.number,
        batchId,
        ...(input.message !== '' ? { batchMessage: input.message } : {}),
        fromLocationId: currentLocId,
        fromLocationName: currentLocName,
        toLocationId: sendTarget.id,
        toLocationName: sendTarget.name,
        ...(input.shipmentNote ? { shipmentNote: input.shipmentNote } : {}),
      };
    } else if (input.action === 'receive') {
      if (row.transit_on !== '' && input.occurredOn < row.transit_on) {
        throw validationError(
          'occurredOn',
          `Tanggal terima ${row.serial} tidak boleh sebelum tanggal kirim (${row.transit_on})`,
        );
      }
      let targetId = row.transit_to_location_id.trim();
      let targetName = row.transit_to_name ?? currentLocName;
      const originActive = targetId !== '' && (await activeLocationName(env.DB, targetId)) !== null;
      if (originActive) {
        if (input.toLocationId !== undefined && input.toLocationId !== targetId) {
          throw validationError('toLocationId', 'Lokasi sudah ditentukan dari lokasi QC asal');
        }
      } else {
        if (input.toLocationId === undefined) {
          throw validationError(
            'toLocationId',
            `Lokasi QC asal ${row.serial} sudah tidak aktif, pilih lokasi penerimaan`,
          );
        }
        const chosen = await activeLocationName(env.DB, input.toLocationId);
        if (chosen === null) throw validationError('toLocationId', LOCATION_MESSAGE);
        targetId = input.toLocationId;
        targetName = chosen;
      }
      if (targetId !== '' && targetId !== currentLocId) {
        set.location_id = targetId;
        mainChanges.push({ field: 'location', from: currentLocName, to: targetName });
      }
      set.transit_from_location_id = '';
      set.transit_to_location_id = '';
      set.transit_on = '';
      mainData = {
        leg: flow.leg,
        reportId,
        reportNumber: report.number,
        batchId,
        ...(input.message !== '' ? { batchMessage: input.message } : {}),
        fromLocationName: row.transit_from_name ?? '',
        toLocationName: targetName,
        daysInTransit: daysBetween(row.transit_on, input.occurredOn),
      };
    } else if (input.action === 'recheck_pass' || input.action === 'recheck_fail') {
      const expectedVerdict = input.action === 'recheck_pass' ? 'pass' : 'fail';
      if (item.qcForm !== undefined && item.qcForm.verdict !== expectedVerdict) {
        throw validationError(
          'rows',
          `Unit ${row.serial}: Hasil Form QC tidak cocok dengan hasil cek ulang`,
        );
      }
      const qc = await resolveQcResult(env, row.item_id.trim(), item.qcForm);
      if (!qc.ok) {
        throw validationError('rows', `Unit ${row.serial}: ${qc.message}`);
      }
      let qcResultId = '';
      if (qc.plan !== null) {
        const proofMin = await memo.proofMinOf(row.item_id.trim());
        if (proofMin > (item.proofPhotoIds?.length ?? 0)) {
          throw validationError(
            'rows',
            `Unit ${row.serial}: Item ini wajib foto bukti minimal ${proofMin}`,
          );
        }
        const planned = qcResultStmts(env, {
          serialId,
          eventId: mainId,
          plan: qc.plan,
          actorEmail: user.email,
          now,
        });
        tail.push(...planned.stmts);
        qcResultId = planned.resultId;
      }
      const unitBuId = row.bu_id.trim();
      const wantedBuId = input.buId ?? '';
      if (wantedBuId !== '' && wantedBuId !== unitBuId) {
        buMove = {
          toBuId: wantedBuId,
          toCode: await resolveBuTarget(env, user, serialId, unitBuId, wantedBuId),
        };
      }
      if (item.proofPhotoIds && item.proofPhotoIds.length > 0) {
        const attachProofs = async (): Promise<DbStatement[]> => {
          try {
            return await planProofAttach(env, item.proofPhotoIds, {
              user,
              serialId,
              eventId: mainId,
              snapshot: {
                serial: serialsOf({ serial: row.serial, serial2: row.serial2 }).join(' / '),
                brand: row.brand_name ?? '',
                model: (row.model ?? '').trim(),
                buCode: buMove?.toCode ?? row.bu_code.trim(),
                locationName: currentLocName,
                actorName: user.name,
                actorTeam: 'qc',
              },
              now,
            });
          } catch (error) {
            if (isAppError(error) && error.code === 'VALIDATION') {
              throw validationError('rows', `Unit ${row.serial}: ${error.message}`);
            }
            throw error;
          }
        };
        const proofStatements = await attachProofs();
        proofChecks.push(async () => {
          await attachProofs();
        });
        tail.push(...proofStatements);
      }
      const stickerIds = item.stickerIds ?? [];
      const raise = await stickerRaise(
        env,
        row,
        mainId,
        currentLocId,
        stickerIds,
        user,
        now,
        false,
        buMove?.toBuId ?? unitBuId,
        true,
      );
      for (const sid of stickerIds) touchedStickers.add(sid);
      mainChanges.push(...raise.changes);
      tail.push(...raise.statements);
      if (buMove) {
        mainChanges.push({ field: 'bu', from: row.bu_code.trim(), to: buMove.toCode });
        tail.push(
          ...moveBuStatements(env, { serialId, fromBuId: unitBuId, toBuId: buMove.toBuId, now }),
        );
      }
      mainData = {
        caseNumber: activeCase.number,
        reportId,
        reportNumber: report.number,
        batchId,
        ...(input.message !== '' ? { batchMessage: input.message } : {}),
        result: input.action === 'recheck_pass' ? 'pass' : 'fail',
        locationId: currentLocId,
        locationName: currentLocName,
        stickers: raise.raised,
        ...(buMove
          ? {
              toBuId: buMove.toBuId,
              toBuCode: buMove.toCode,
              bu: {
                fromId: unitBuId,
                fromCode: row.bu_code.trim(),
                toId: buMove.toBuId,
                toCode: buMove.toCode,
              },
            }
          : {}),
        ...(qcResultId !== '' ? { qcResultId } : {}),
      };
      if (input.action === 'recheck_pass') {
        caseStmts.push(closeCaseStmt(env.DB, caseId, 'good', input.occurredOn, now));
        set.open_case_id = '';
        mainData.outcome = 'good';
      }
    }

    stmts.push(
      updateSerialStmt(env.DB, {
        id: serialId,
        expectedUpdatedAt: row.updated_at,
        now,
        actorEmail: user.email,
        set,
      }),
      ...caseStmts,
      ...preEvents.map((pe) =>
        insertNextEventStmt(env.DB, {
          id: pe.id,
          serialId,
          caseId,
          type: pe.type,
          occurredOn: input.occurredOn,
          now,
          actorId: user.userId ?? '',
          actorName: user.name,
          actorTeam: 'qc',
          message: pe.message,
          changes: pe.changes,
          data: pe.data,
        }),
      ),
      insertNextEventStmt(env.DB, {
        id: mainId,
        serialId,
        caseId,
        type: input.action,
        occurredOn: input.occurredOn,
        now,
        actorId: user.userId ?? '',
        actorName: user.name,
        actorTeam: 'qc',
        message: input.message,
        changes: mainChanges,
        data: mainData,
        clientId: `${input.clientId}:${serialId}`,
      }),
      ...tail,
    );
    affectedSerials.push(row.serial);
  }

  if (touchedStickers.size > 0) {
    stmts.push(
      ...(await statementsFor(env, 'serial.stickers_settled', {
        stickerIds: [...touchedStickers],
        actor: user.email,
        now: baseNow,
      })),
    );
  }
  if (input.action === 'recheck_pass') {
    stmts.push(
      touchReportStmt(env.DB, reportId, nextStamp(baseNow, report.updated_at), user.email),
    );
  }
  stmts.push(
    writeAudit(env.DB, {
      ts: baseNow,
      actor: user.email,
      action: `serialreport.act_${input.action}`,
      target: report.number,
      targetId: reportId,
      after: { count: affectedSerials.length, serials: affectedSerials },
    }),
  );

  try {
    await env.DB.batch(stmts);
  } catch (error) {
    if (
      error instanceof DbError &&
      error.kind === 'duplicate' &&
      error.key === 'serial_events_client_id'
    ) {
      if (
        await checkBatchEventReplay(env, user, {
          clientId: input.clientId,
          occurredOn: input.occurredOn,
          reportId,
          serialIds,
          allowedTypes: [input.action],
        })
      ) {
        return getSerialReport(env, user, { id: reportId });
      }
      throw appError('CONFLICT', REPLAY_CONFLICT);
    }
    if (isGuardFailure(error)) {
      // Penjaga gagal: bisa karena unit berubah (stale) ATAU foto bukti diklaim/disapu di sela validasi & komit.
      // Validasi ulang foto menghasilkan pesan foto yang tepat (seperti `act.ts`); bila semua foto masih sah, unit usang.
      for (const check of proofChecks) await check();
      throw appError('CONFLICT', 'Ada unit yang berubah di sela proses; muat ulang dan coba lagi');
    }
    throw error;
  }

  return getSerialReport(env, user, { id: reportId });
}

const SERVICE_STAGE_NOTE_LABEL: Record<string, string> = {
  diagnosis: 'Diagnosis',
  repairing: 'Perbaikan',
  done: 'Selesai, kembali ke QC',
  broken: 'Rusak',
};

/** Satu entri catatan servis beratribusi (penulis, tim, tanggal, tahap) yang ditambahkan ke catatan laporan/unit. */
function serviceNoteEntry(
  user: UserContext,
  occurredOn: string,
  stage: string,
  text: string,
  actedAt: string,
  serial?: string,
): string {
  const author = (user.name.trim() || user.email).replace(/[*_`[\]<>\\]/g, '');
  const label = SERVICE_STAGE_NOTE_LABEL[stage] ?? stage;
  const who = serial === undefined ? '' : `${serial} · `;
  const at = Date.parse(actedAt);
  const stamp = Number.isNaN(at)
    ? occurredOn
    : (() => {
        const p = wibParts(at);
        const two = (n: number) => String(n).padStart(2, '0');
        return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)} WIB`;
      })();
  return `**${author}** · Servis · ${stamp}\n${who}${label} (tanggal kejadian ${occurredOn}):\n${text}`;
}

/** Menempel `entry` ke catatan yang ada, dipisah garis (`---`) antar update; `null` bila hasilnya melewati `max` karakter. */
function appendNote(current: string, entry: string, max: number): string | null {
  const next = current === '' ? entry : `${current}\n\n---\n\n${entry}`;
  return [...next].length > max ? null : next;
}

/**
 * Update Servis massal pada LP banyak unit (`serialReports.serviceBatch`, khusus `serialservice: edit`): menerima campuran
 * unit berstatus servis (`at_service`, `diagnosis`, `service_repair`), melakukan Terima otomatis dari `transit`,
 * menyimpan tahap + catatan + foto per baris (`service_diagnosis` atau `declare_broken`), serta mengirim SATU surel
 * peringatan terkelompok bila ada baris bertahap `broken`.
 */
export async function serviceBatchSerialReport(
  env: Env,
  user: UserContext,
  input: SerialReportServiceBatchInput,
): Promise<SerialReportDetailDto> {
  const report = await loadReportRow(env.DB, input.id);
  if (!report) throw appError('NOT_FOUND', REPORT_NOT_FOUND);
  const reportId = report.id.trim();
  const reportBuId = report.bu_id.trim();
  if (!readableBuIds(user).includes(reportBuId)) {
    throw appError('NOT_FOUND', REPORT_NOT_FOUND);
  }
  const mods = modulesOn(user, reportBuId);
  if (!mods.serialservice) {
    throw appError('FORBIDDEN', 'Aksi ini hanya untuk tim servis');
  }
  const serialIds = input.rows.map((r) => r.serialId);
  if (
    await checkBatchEventReplay(env, user, {
      clientId: input.clientId,
      occurredOn: input.occurredOn,
      reportId,
      serialIds,
      allowedTypes: ['service_diagnosis', 'declare_broken'],
    })
  ) {
    return getSerialReport(env, user, { id: reportId });
  }

  const today = wibDateIso(nowOf(env));
  if (input.occurredOn > today) {
    throw validationError('occurredOn', 'Tanggal tidak boleh di masa depan');
  }
  const cases = await loadCasesByReport(env.DB, reportId);
  const activeBySerial = new Map(
    cases
      .filter((c) => c.closed_on === '' && c.removed_at === '')
      .map((c) => [c.serial_id.trim(), c] as const),
  );
  if (activeBySerial.size === 0) throw appError('CONFLICT', REPORT_CLOSED);

  const baseNow = nowIso(env);
  const batchId = newId();
  const stmts: DbStatement[] = [];
  const brokenItems: { serialId: string; caseId: string; eventId: string }[] = [];
  const affectedSerials: string[] = [];
  // Catatan servis (per baris, atau catatan bersama bila baris kosong) ikut dituang ke catatan laporan dan catatan
  // unit agar pembaca tak perlu menelusuri linimasa. Melewati batas panjang = tidak ditambahkan (linimasa tetap memuat).
  let reportNote = report.note;
  let reportNoteChanged = false;

  for (const item of input.rows) {
    const activeCase = activeBySerial.get(item.serialId);
    if (!activeCase) {
      throw appError('CONFLICT', 'Salah satu unit tidak lagi aktif di laporan ini');
    }
    const row = await loadSerialRow(env.DB, item.serialId);
    if (!row) throw appError('NOT_FOUND', 'Serial Number tidak ditemukan');
    if (input.occurredOn < activeCase.opened_on.trim()) {
      throw validationError(
        'occurredOn',
        `Tanggal tidak boleh sebelum ${row.serial} dilaporkan (${activeCase.opened_on.trim()})`,
      );
    }

    const serialId = row.id.trim();
    const caseId = activeCase.id.trim();
    const status = asStatus(row.status);
    const custody = asCustody(row.custody);
    const action = item.stage === 'broken' ? 'declare_broken' : 'service_diagnosis';
    const resolved = resolveAction(
      action,
      { status, custody },
      mods,
      undefined,
      item.stage === 'broken' ? undefined : item.stage,
    );
    if ('error' in resolved) {
      throw resolved.error === 'state'
        ? appError('CONFLICT', `Unit ${row.serial} tidak berstatus servis aktif (${status})`)
        : appError('FORBIDDEN', 'Aksi ini bukan bagian tim kamu');
    }
    const flow = resolved.row;
    const now = nextStamp(baseNow, row.updated_at);
    const set: Partial<Record<SerialColumn, string | number>> = {};
    const preEvents: {
      id: string;
      type: SerialEventType;
      message: string;
      changes: SerialChangeDto[];
      data: Record<string, unknown>;
    }[] = [];

    let currentLocId = row.location_id.trim();
    let currentLocName = row.location_name ?? '';
    let midCustody: SerialCustody = custody;

    if (custody === 'transit') {
      if (row.transit_on !== '' && input.occurredOn < row.transit_on) {
        throw validationError(
          'occurredOn',
          `Tanggal untuk ${row.serial} tidak boleh sebelum tanggal kirim (${row.transit_on})`,
        );
      }
      const leg = sendLegOf('receive', status);
      const recvFlow = SERIAL_FLOW.find((f) => f.action === 'receive' && f.leg === leg);
      midCustody = recvFlow && recvFlow.toCustody !== 'same' ? recvFlow.toCustody : custody;
      const targetId = row.transit_to_location_id.trim();
      if (targetId !== '' && (await activeLocationName(env.DB, targetId)) === null) {
        throw validationError('action', `Terima dulu unit ${row.serial} di lokasi aktif`);
      }
      const targetName = row.transit_to_name ?? currentLocName;
      const autoChanges: SerialChangeDto[] = [
        {
          field: 'custody',
          from: SERIAL_CUSTODY_LABELS[custody],
          to: SERIAL_CUSTODY_LABELS[midCustody],
        },
      ];
      if (targetId !== '' && targetId !== currentLocId) {
        set.location_id = targetId;
        autoChanges.push({ field: 'location', from: currentLocName, to: targetName });
        currentLocId = targetId;
        currentLocName = targetName;
      }
      set.transit_from_location_id = '';
      set.transit_to_location_id = '';
      set.transit_on = '';
      preEvents.push({
        id: newId(),
        type: 'receive',
        message: '',
        changes: autoChanges,
        data: {
          leg,
          auto: true,
          batchId,
          reportId,
          reportNumber: report.number,
          fromLocationName: row.transit_from_name ?? '',
          toLocationName: targetName,
          daysInTransit: daysBetween(row.transit_on, input.occurredOn),
        },
      });
    }

    const newStatus = flow.toStatus === 'same' ? status : flow.toStatus;
    const newCustody = flow.toCustody === 'same' ? midCustody : flow.toCustody;
    const mainChanges: SerialChangeDto[] = [];
    if (newStatus !== status) {
      set.status = newStatus;
      mainChanges.push({
        field: 'status',
        from: SERIAL_STATUS_LABELS[status],
        to: SERIAL_STATUS_LABELS[newStatus],
      });
    }
    if (newCustody !== custody) set.custody = newCustody;
    if (newCustody !== midCustody) {
      mainChanges.push({
        field: 'custody',
        from: SERIAL_CUSTODY_LABELS[midCustody],
        to: SERIAL_CUSTODY_LABELS[newCustody],
      });
    }

    const eventId = newId();
    const attach = await planAttachFiles(
      env,
      item.photoIds,
      'serial',
      serialId,
      undefined,
      user.email,
    );

    let mainMessage = item.message;
    let mainData: Record<string, unknown>;
    const caseStmts: DbStatement[] = [];

    if (item.stage === 'broken') {
      if (mainMessage.trim() === '') mainMessage = input.message;
      caseStmts.push(closeCaseStmt(env.DB, caseId, 'broken', input.occurredOn, now));
      set.open_case_id = '';
      mainData = {
        caseNumber: activeCase.number,
        reportId,
        reportNumber: report.number,
        batchId,
        ...(input.message !== '' ? { batchMessage: input.message } : {}),
        outcome: 'broken',
        ...(item.photoIds.length > 0 ? { photoIds: item.photoIds } : {}),
      };
      brokenItems.push({ serialId, caseId, eventId });
    } else {
      mainData = {
        caseNumber: activeCase.number,
        reportId,
        reportNumber: report.number,
        batchId,
        ...(input.message !== '' ? { batchMessage: input.message } : {}),
        stage: item.stage,
        ...(item.photoIds.length > 0 ? { photoIds: item.photoIds } : {}),
      };
      if (item.stage === 'done') {
        const destinationId = activeCase.origin_location_id.trim() || currentLocId;
        const destinationName = (await locationNameOf(env.DB, destinationId)) ?? '';
        set.transit_from_location_id = currentLocId;
        set.transit_to_location_id = destinationId;
        set.transit_on = input.occurredOn;
        mainData = {
          ...mainData,
          leg: 'to_qc',
          fromLocationId: currentLocId,
          fromLocationName: currentLocName,
          toLocationId: destinationId,
          toLocationName: destinationName,
        };
      }
    }

    const noteText = (mainMessage.trim() !== '' ? mainMessage : input.message).trim();
    if (noteText !== '') {
      const nextReport = appendNote(
        reportNote,
        serviceNoteEntry(user, input.occurredOn, item.stage, noteText, now, row.serial),
        SERIAL_LIMITS.messageMax,
      );
      if (nextReport !== null) {
        reportNote = nextReport;
        reportNoteChanged = true;
      }
      const nextUnit = appendNote(
        activeCase.unit_note,
        serviceNoteEntry(user, input.occurredOn, item.stage, noteText, now),
        SERIAL_REPORT_LIMITS.unitNoteMax,
      );
      if (nextUnit !== null) {
        caseStmts.push(setCaseUnitNoteStmt(env.DB, caseId, activeCase.unit_note, nextUnit, now));
      }
    }

    stmts.push(
      updateSerialStmt(env.DB, {
        id: serialId,
        expectedUpdatedAt: row.updated_at,
        now,
        actorEmail: user.email,
        set,
      }),
      ...caseStmts,
      ...preEvents.map((pe) =>
        insertNextEventStmt(env.DB, {
          id: pe.id,
          serialId,
          caseId,
          type: pe.type,
          occurredOn: input.occurredOn,
          now,
          actorId: user.userId ?? '',
          actorName: user.name,
          actorTeam: 'service',
          message: pe.message,
          changes: pe.changes,
          data: pe.data,
        }),
      ),
      insertNextEventStmt(env.DB, {
        id: eventId,
        serialId,
        caseId,
        type: action,
        occurredOn: input.occurredOn,
        now,
        actorId: user.userId ?? '',
        actorName: user.name,
        actorTeam: 'service',
        message: mainMessage,
        changes: mainChanges,
        data: mainData,
        clientId: `${input.clientId}:${serialId}`,
      }),
      ...attach,
    );
    affectedSerials.push(row.serial);
  }

  const firstBroken = brokenItems[0];
  if (reportNoteChanged) {
    stmts.push(
      updateReportStmt(env.DB, {
        id: reportId,
        expectedUpdatedAt: report.updated_at,
        now: nextStamp(baseNow, report.updated_at),
        actorEmail: user.email,
        note: reportNote,
      }),
    );
  }
  if (firstBroken) {
    stmts.push(
      ...(reportNoteChanged
        ? []
        : [touchReportStmt(env.DB, reportId, nextStamp(baseNow, report.updated_at), user.email)]),
      ...(await statementsFor(env, 'serial.declared_broken', {
        serialId: firstBroken.serialId,
        caseId: firstBroken.caseId,
        eventId: firstBroken.eventId,
        now: baseNow,
        reportId,
        items: brokenItems,
        batchMessage: input.message,
      })),
    );
  }
  stmts.push(
    writeAudit(env.DB, {
      ts: baseNow,
      actor: user.email,
      action: 'serialreport.service_batch',
      target: report.number,
      targetId: reportId,
      after: {
        count: affectedSerials.length,
        brokenCount: brokenItems.length,
        serials: affectedSerials.slice(0, 50),
      },
    }),
  );

  try {
    await env.DB.batch(stmts);
  } catch (error) {
    if (
      error instanceof DbError &&
      error.kind === 'duplicate' &&
      error.key === 'serial_events_client_id'
    ) {
      if (
        await checkBatchEventReplay(env, user, {
          clientId: input.clientId,
          occurredOn: input.occurredOn,
          reportId,
          serialIds,
          allowedTypes: ['service_diagnosis', 'declare_broken'],
        })
      ) {
        return getSerialReport(env, user, { id: reportId });
      }
      throw appError('CONFLICT', REPLAY_CONFLICT);
    }
    if (isGuardFailure(error)) {
      throw appError('CONFLICT', 'Ada unit yang berubah di sela proses; muat ulang dan coba lagi');
    }
    throw error;
  }

  return getSerialReport(env, user, { id: reportId });
}
