import type { DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { appError } from '@server/core/errors';
import { newId } from '@server/core/id';
import type { UserContext } from '@server/modules/access/context';
import { planAttachFiles } from '@server/modules/files/service';
import type { SerialReportUnitInput } from '@shared/contract';
import { SERIAL_STATUS_LABELS, serialReportUnitNumber, serialsOf } from '@shared/serials';
import { insertCaseStmt } from './case-repo';
import {
  activeItemWritableForBu,
  activeLocationName,
  insertEventStmt,
  insertNextEventStmt,
  insertSerialStmts,
  loadSerialRow,
  updateSerialStmt,
} from './repo';
import {
  ITEM_MESSAGE,
  LOCATION_MESSAGE,
  PAIR_NOT_ALLOWED_MESSAGE,
  PAIR_REQUIRED_MESSAGE,
  serialCountOfItem,
  validationError,
} from './service';

const DUPLICATE_SERIAL_MESSAGE = 'Serial Number sudah terdaftar';

export interface PreparedUnitsResult {
  statements: DbStatement[];
  affectedSerials: string[];
  affectedCaseIds: string[];
}

/**
 * Menyusun seluruh pernyataan SQL + lampiran foto untuk unit baru maupun unit terdaftar pada `serialReports.create` dan
 * `serialReports.addUnits`. Semua unit wajib satu BU target; unit terdaftar wajib berstatus Lolos (`good`), posisi QC,
 * tanpa laporan terbuka.
 */
export async function prepareReportUnits(
  env: Env,
  user: UserContext,
  args: {
    reportId: string;
    reportNumber: string;
    buId: string;
    occurredOn: string;
    now: string;
    startSeq: number;
    batchId: string;
    sharedNote: string;
    units: readonly SerialReportUnitInput[];
  },
): Promise<PreparedUnitsResult> {
  const statements: DbStatement[] = [];
  const affectedSerials: string[] = [];
  const affectedCaseIds: string[] = [];
  const seenSerials = new Set<string>();

  const claimBatchSerial = (serial: string, rowNum: number) => {
    if (seenSerials.has(serial)) {
      throw validationError(
        'units',
        `Baris #${rowNum}: Nomor serial ${serial} terduplikasi di daftar`,
      );
    }
    seenSerials.add(serial);
  };

  for (const [i, unit] of args.units.entries()) {
    const seq = args.startSeq + i;
    const caseId = newId();
    const caseNumber = serialReportUnitNumber(args.reportNumber, seq);
    affectedCaseIds.push(caseId);

    if (unit.kind === 'existing') {
      const serialRow = await loadSerialRow(env.DB, unit.serialId);
      if (!serialRow) {
        throw appError('NOT_FOUND', `Serial ${unit.serial} tidak ditemukan`);
      }
      if (serialRow.bu_id.trim() !== args.buId) {
        throw appError(
          'CONFLICT',
          `Serial ${serialRow.serial} berada di BU lain; semua unit laporan harus satu BU`,
        );
      }
      if (
        serialRow.serial !== unit.serial ||
        (unit.serial2 !== undefined && serialRow.serial2 !== unit.serial2)
      ) {
        throw appError('CONFLICT', `Data serial ${serialRow.serial} telah berubah; muat ulang`);
      }
      if (serialRow.test_date.trim() !== '' && args.occurredOn < serialRow.test_date.trim()) {
        throw validationError(
          'occurredOn',
          `Tanggal laporan tidak boleh sebelum tanggal uji ${serialRow.serial} (${serialRow.test_date.trim()})`,
        );
      }
      claimBatchSerial(serialRow.serial, i + 1);
      if (serialRow.serial2 !== '') claimBatchSerial(serialRow.serial2, i + 1);
      if (
        serialRow.status.trim() !== 'good' ||
        serialRow.custody.trim() !== 'qc' ||
        serialRow.open_case_id.trim() !== ''
      ) {
        throw appError(
          'CONFLICT',
          `Serial ${serialRow.serial} harus berstatus Lolos di QC tanpa laporan terbuka`,
        );
      }
      const serialId = serialRow.id.trim();
      const eventId = newId();
      const attach = await planAttachFiles(
        env,
        unit.unitPhotoIds,
        'serial',
        serialId,
        undefined,
        user.email,
      );
      statements.push(
        updateSerialStmt(env.DB, {
          id: serialId,
          expectedUpdatedAt: serialRow.updated_at,
          now: args.now,
          actorEmail: user.email,
          set: { status: 'reported', custody: 'qc', open_case_id: caseId },
        }),
        insertCaseStmt(env.DB, {
          id: caseId,
          reportId: args.reportId,
          number: caseNumber,
          serialId,
          buId: args.buId,
          openedOn: args.occurredOn,
          originLocationId: serialRow.location_id.trim(),
          unitNote: unit.unitNote,
          unitPhotoIds: unit.unitPhotoIds,
          now: args.now,
          actorEmail: user.email,
        }),
        insertNextEventStmt(env.DB, {
          id: eventId,
          serialId,
          caseId,
          type: 'report_failure',
          occurredOn: args.occurredOn,
          now: args.now,
          actorId: user.userId ?? '',
          actorName: user.name,
          actorTeam: 'qc',
          message: unit.unitNote,
          changes: [
            { field: 'status', from: SERIAL_STATUS_LABELS.good, to: SERIAL_STATUS_LABELS.reported },
          ],
          data: {
            reportId: args.reportId,
            reportNumber: args.reportNumber,
            caseNumber,
            batchId: args.batchId,
            ...(args.sharedNote !== '' ? { batchMessage: args.sharedNote } : {}),
            ...(unit.unitPhotoIds.length > 0 ? { photoIds: unit.unitPhotoIds } : {}),
          },
        }),
        ...attach,
      );
      affectedSerials.push(serialRow.serial);
      continue;
    }

    // Unit belum tercatat (`kind === 'new'`)
    if (!(await activeItemWritableForBu(env.DB, unit.itemId, args.buId, user))) {
      throw validationError('units', `Baris #${i + 1} (${unit.serial}): ${ITEM_MESSAGE}`);
    }
    const serialCount = await serialCountOfItem(env.DB, unit.itemId);
    if (serialCount === 2 && unit.serial2 === undefined) {
      throw validationError('units', `Baris #${i + 1} (${unit.serial}): ${PAIR_REQUIRED_MESSAGE}`);
    }
    if (serialCount === 1 && unit.serial2 !== undefined) {
      throw validationError(
        'units',
        `Baris #${i + 1} (${unit.serial}): ${PAIR_NOT_ALLOWED_MESSAGE}`,
      );
    }
    const locationName = await activeLocationName(env.DB, unit.locationId);
    if (locationName === null) {
      throw validationError('units', `Baris #${i + 1} (${unit.serial}): ${LOCATION_MESSAGE}`);
    }
    for (const num of serialsOf(unit)) {
      claimBatchSerial(num, i + 1);
      const exists = await env.DB.prepare(
        "SELECT 1 AS present FROM serial_numbers WHERE serial = ? AND deleted_at = ''",
      )
        .bind(num)
        .first<{ present: number }>();
      if (exists) {
        throw appError('CONFLICT', `${DUPLICATE_SERIAL_MESSAGE}: ${num}`);
      }
    }

    const serialId = newId();
    const attach = await planAttachFiles(
      env,
      unit.unitPhotoIds,
      'serial',
      serialId,
      undefined,
      user.email,
    );
    statements.push(
      ...insertSerialStmts(env.DB, {
        id: serialId,
        clientId: `lapor-${serialId}`,
        buId: args.buId,
        serial: unit.serial,
        ...(unit.serial2 === undefined ? {} : { serial2: unit.serial2 }),
        itemId: unit.itemId,
        testDate: args.occurredOn,
        sample: false,
        note: '',
        locationId: unit.locationId,
        status: 'reported',
        openCaseId: caseId,
        now: args.now,
        actorEmail: user.email,
      }),
      insertCaseStmt(env.DB, {
        id: caseId,
        reportId: args.reportId,
        number: caseNumber,
        serialId,
        buId: args.buId,
        openedOn: args.occurredOn,
        originLocationId: unit.locationId,
        unitNote: unit.unitNote,
        unitPhotoIds: unit.unitPhotoIds,
        now: args.now,
        actorEmail: user.email,
      }),
      insertEventStmt(env.DB, {
        id: newId(),
        serialId,
        caseId: '',
        seq: 1,
        type: 'recorded',
        occurredOn: args.occurredOn,
        now: args.now,
        actorId: user.userId ?? '',
        actorName: user.name,
        actorTeam: 'qc',
        message: '',
        changes: [],
        data: {
          stickers: [],
          locationId: unit.locationId,
          locationName,
          source: 'report',
        },
      }),
      insertEventStmt(env.DB, {
        id: newId(),
        serialId,
        caseId,
        seq: 2,
        type: 'report_failure',
        occurredOn: args.occurredOn,
        now: args.now,
        actorId: user.userId ?? '',
        actorName: user.name,
        actorTeam: 'qc',
        message: unit.unitNote,
        changes: [{ field: 'status', from: null, to: SERIAL_STATUS_LABELS.reported }],
        data: {
          reportId: args.reportId,
          reportNumber: args.reportNumber,
          caseNumber,
          batchId: args.batchId,
          ...(args.sharedNote !== '' ? { batchMessage: args.sharedNote } : {}),
          ...(unit.unitPhotoIds.length > 0 ? { photoIds: unit.unitPhotoIds } : {}),
        },
      }),
      ...attach,
    );
    affectedSerials.push(unit.serial);
  }

  return { statements, affectedSerials, affectedCaseIds };
}
