import type { DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowOf } from '@server/core/env';
import { appError, isAppError } from '@server/core/errors';
import { statementsFor } from '@server/core/events';
import { newId } from '@server/core/id';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { itemModelOf } from '@server/modules/arrival/gate';
import { planAttachFiles } from '@server/modules/files/service';
import { arrivalMismatchMessage } from '@shared/arrival';
import type { SerialChangeDto, SerialReportUnitInput, SerialStickerPick } from '@shared/contract';
import { wibDateIso } from '@shared/postel';
import { entryOutcome } from '@shared/serial-outcome';
import {
  normalizeSerial,
  SERIAL_STATUS_LABELS,
  type SerialStatus,
  serialReportUnitNumber,
  serialsOf,
} from '@shared/serials';
import { canWriteBu } from './access';
import { type StickerRaise, stickerRaise } from './act';
import { insertCaseStmt } from './case-repo';
import { loadStampItemInfo, planProofAttach } from './proof/attach';
import { type QcResultPlan, qcResultStmts, resolveQcResult } from './qc-result';
import { PAIR_MISMATCH_MESSAGE } from './recheck-entry';
import { RecorderResolver, savedByData } from './recorder';
import {
  findSerialByClientId,
  insertEventStmt,
  insertNextEventStmt,
  insertSerialNumberStmt,
  insertSerialStickerStmt,
  insertSerialStmts,
  itemLabelOf,
  loadSerialRow,
  loadSerialRowByNumber,
  pairItemGuardStmt,
  type SerialColumn,
  type SerialRow,
  updateSerialStmt,
} from './repo';
import {
  ITEM_MESSAGE,
  LOCATION_MESSAGE,
  nextStamp,
  PAIR_NOT_ALLOWED_MESSAGE,
  PAIR_REQUIRED_MESSAGE,
  SerialLookupMemo,
  STICKER_MESSAGE,
  validationError,
} from './service';
import { loadEntry, takeOverData, takeOverStatements } from './take-over';

const DUPLICATE_SERIAL_MESSAGE = 'Serial Number sudah terdaftar';

/** Gerbang Barang Masuk per unit laporan: tipe serial harus sama dengan rujukan entry aktif terbaru. */
async function assertArrivalGate(
  env: Env,
  memo: SerialLookupMemo,
  row: { serial: string; serial2?: string; itemId: string },
  rowNum: number,
): Promise<void> {
  const hit = await memo.arrivalMismatchFor(row);
  if (!hit) return;
  const model = (await itemModelOf(env.DB, row.itemId)) ?? '';
  throw validationError(
    'units',
    `Baris #${rowNum} (${row.serial}): ${arrivalMismatchMessage(hit.serial, model, hit.mismatch)}`,
  );
}

export interface PreparedUnitsResult {
  statements: DbStatement[];
  affectedSerials: string[];
  affectedCaseIds: string[];
}

/**
 * Catatan yang diambil alih unit `new` (serial di BU lain atau terhapus, spek 2027-01-01 §3), `null` = serial baru.
 * Nomor yang dipakai unit hidup di BU ini atau tak cocok satu unit = `CONFLICT`.
 */
async function takenOverRecord(
  env: Env,
  unit: { serial: string; serial2?: string },
  buId: string,
  date: string,
): Promise<SerialRow | null> {
  const first = await loadSerialRowByNumber(env.DB, unit.serial);
  const second =
    unit.serial2 === undefined ? null : await loadSerialRowByNumber(env.DB, unit.serial2);
  if (second && second.id.trim() !== first?.id.trim()) {
    throw appError('CONFLICT', `${DUPLICATE_SERIAL_MESSAGE}: ${unit.serial2}`);
  }
  if (first && first.serial2 !== '') {
    if (unit.serial2 === undefined || !second) {
      throw appError('CONFLICT', `${unit.serial}: ${PAIR_MISMATCH_MESSAGE}`);
    }
  }
  const { row, state } = await loadEntry(env, first ? [first.serial] : serialsOf(unit));
  const outcome = entryOutcome({ mode: 'new', buId, date }, state);
  if (outcome === 'create') return null;
  if (outcome === 'move' || outcome === 'revive') return row;
  throw appError(
    'CONFLICT',
    outcome === 'refuse-case'
      ? `Serial ${unit.serial} sedang ada laporan aktif`
      : `${DUPLICATE_SERIAL_MESSAGE}: ${unit.serial}`,
  );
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
  const touchedStickers = new Set<string>();
  const memo = new SerialLookupMemo(env);
  const recorders = new RecorderResolver(env, user);
  const today = wibDateIso(nowOf(env));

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

    // Izin dan pelaku unit = pencatatnya bila buktinya berlaku, selain itu penyimpan (`user`).
    const actor = await recorders.actorFor(
      unit.recorder,
      args.buId,
      unit.kind === 'new' ? unit.itemId : undefined,
    );
    const by = actor.effective;
    if (!canWriteBu(by, args.buId)) {
      throw appError('FORBIDDEN', 'Kamu tidak punya hak Lapor Rusak pada BU ini');
    }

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
      const eventOccurredOn = unit.testDate ?? args.occurredOn;
      if (unit.testDate !== undefined) {
        if (unit.testDate > today) {
          throw validationError(
            'units',
            `Baris #${i + 1} (${serialRow.serial}): Tanggal uji tidak boleh di masa depan`,
          );
        }
        if (args.occurredOn < unit.testDate) {
          throw validationError(
            'occurredOn',
            `Tanggal laporan tidak boleh sebelum tanggal uji ${serialRow.serial} (${unit.testDate})`,
          );
        }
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
      const existingItemId = serialRow.item_id.trim();
      await assertArrivalGate(
        env,
        memo,
        {
          serial: serialRow.serial,
          ...(serialRow.serial2 !== '' ? { serial2: serialRow.serial2 } : {}),
          itemId: existingItemId,
        },
        i + 1,
      );
      let effectiveLocationId = serialRow.location_id.trim();
      let effectiveLocationName = serialRow.location_name ?? '';
      let locationChanged = false;
      if (unit.locationId !== undefined) {
        const locName = await memo.activeLocationName(unit.locationId);
        if (locName === null) {
          throw validationError(
            'units',
            `Baris #${i + 1} (${serialRow.serial}): ${LOCATION_MESSAGE}`,
          );
        }
        effectiveLocationId = unit.locationId;
        effectiveLocationName = locName;
        locationChanged = effectiveLocationId !== serialRow.location_id.trim();
      }
      let qcPlan: QcResultPlan | null = null;
      if (unit.qcForm !== undefined) {
        const proofMin = await memo.proofMinOf(existingItemId);
        if (proofMin > (unit.proofPhotoIds?.length ?? 0)) {
          throw validationError(
            'units',
            `Baris #${i + 1} (${serialRow.serial}): Tipe ini wajib foto bukti minimal ${proofMin}`,
          );
        }
        const qc = await resolveQcResult(env, existingItemId, unit.qcForm);
        if (!qc.ok) {
          throw validationError('units', `Baris #${i + 1} (${serialRow.serial}): ${qc.message}`);
        }
        if (qc.plan !== null && qc.plan.verdict !== 'fail') {
          throw validationError(
            'units',
            `Baris #${i + 1} (${serialRow.serial}): Hasil Form QC pada laporan rusak harus Tidak lolos`,
          );
        }
        qcPlan = qc.plan;
      }
      const rowNow = nextStamp(args.now, serialRow.updated_at);
      const eventId = newId();
      const stickerIds = unit.stickerIds ?? [];
      let raise: StickerRaise | null = null;
      if (stickerIds.length > 0) {
        try {
          raise = await stickerRaise(
            env,
            serialRow,
            eventId,
            effectiveLocationId,
            stickerIds,
            by,
            rowNow,
            false,
            args.buId,
            true,
          );
        } catch (error) {
          if (isAppError(error) && error.code === 'VALIDATION') {
            throw validationError(
              'units',
              `Baris #${i + 1} (${serialRow.serial}): ${error.message}`,
            );
          }
          throw error;
        }
        for (const sid of stickerIds) touchedStickers.add(sid);
      }
      const effectiveUnitNote = unit.unitNote !== '' ? unit.unitNote : (qcPlan?.failNote ?? '');
      // Catatan baris cek ulang (`unit.note`) bersifat internal: JANGAN digabung ke `message` kejadian yang dikirim
      // apa adanya ke halaman publik laporan; simpan di `data.note` dan tampilkan hanya lewat jalur internal.
      const rowNote = unit.note?.trim() ?? '';
      const attach = await planAttachFiles(
        env,
        unit.unitPhotoIds,
        'serial',
        serialId,
        undefined,
        user.email,
      );
      let proofStatements: DbStatement[] = [];
      if (unit.proofPhotoIds && unit.proofPhotoIds.length > 0) {
        try {
          proofStatements = await planProofAttach(env, unit.proofPhotoIds, {
            actor,
            serialId,
            eventId,
            snapshot: {
              serial: serialsOf({ serial: serialRow.serial, serial2: serialRow.serial2 }).join(
                ' / ',
              ),
              ...(await loadStampItemInfo(env.DB, existingItemId, args.buId)),
              locationName: effectiveLocationName,
              actorName: by.name,
              actorTeam: 'qc',
            },
            now: rowNow,
          });
        } catch (error) {
          if (isAppError(error) && error.code === 'VALIDATION') {
            throw validationError(
              'units',
              `Baris #${i + 1} (${serialRow.serial}): ${error.message}`,
            );
          }
          throw error;
        }
      }
      const qcStatements: DbStatement[] =
        qcPlan === null
          ? []
          : qcResultStmts(env, {
              serialId,
              eventId,
              plan: qcPlan,
              actorEmail: by.email,
              now: rowNow,
            }).stmts;
      const serialSet: Partial<Record<SerialColumn, string | number>> = {
        status: 'reported',
        custody: 'qc',
        open_case_id: caseId,
        ...(locationChanged ? { location_id: effectiveLocationId } : {}),
      };
      const changes: SerialChangeDto[] = [
        { field: 'status', from: SERIAL_STATUS_LABELS.good, to: SERIAL_STATUS_LABELS.reported },
        ...(locationChanged
          ? [
              {
                field: 'location' as const,
                from: serialRow.location_name ?? '',
                to: effectiveLocationName,
              },
            ]
          : []),
        ...(raise ? raise.changes : []),
      ];
      statements.push(
        updateSerialStmt(env.DB, {
          id: serialId,
          expectedUpdatedAt: serialRow.updated_at,
          now: rowNow,
          actorEmail: by.email,
          set: serialSet,
        }),
        insertCaseStmt(env.DB, {
          id: caseId,
          reportId: args.reportId,
          number: caseNumber,
          serialId,
          buId: args.buId,
          openedOn: args.occurredOn,
          originLocationId: effectiveLocationId,
          unitNote: effectiveUnitNote,
          unitPhotoIds: unit.unitPhotoIds,
          now: rowNow,
          actorEmail: user.email,
        }),
        insertNextEventStmt(env.DB, {
          id: eventId,
          serialId,
          caseId,
          type: 'report_failure',
          occurredOn: eventOccurredOn,
          now: rowNow,
          actorId: by.userId ?? '',
          actorName: by.name,
          actorTeam: 'qc',
          message: effectiveUnitNote,
          changes,
          data: {
            reportId: args.reportId,
            reportNumber: args.reportNumber,
            caseNumber,
            batchId: args.batchId,
            ...savedByData(actor),
            ...(args.sharedNote !== '' ? { batchMessage: args.sharedNote } : {}),
            ...(rowNote !== '' ? { note: rowNote } : {}),
            ...(unit.unitPhotoIds.length > 0 ? { photoIds: unit.unitPhotoIds } : {}),
            ...(raise && raise.raised.length > 0 ? { stickers: raise.raised } : {}),
            ...(qcPlan !== null || locationChanged || (raise !== null && raise.raised.length > 0)
              ? {
                  locationId: effectiveLocationId,
                  locationName: effectiveLocationName,
                }
              : {}),
            ...(qcPlan === null ? {} : { qcResultId: qcPlan.resultId }),
          },
        }),
        ...(raise ? raise.statements : []),
        ...qcStatements,
        ...proofStatements,
        ...attach,
      );
      affectedSerials.push(serialRow.serial);
      continue;
    }

    // Unit belum tercatat (`kind === 'new'`)
    if (!(await memo.activeItemWritableForBu(unit.itemId, args.buId, by))) {
      throw validationError('units', `Baris #${i + 1} (${unit.serial}): ${ITEM_MESSAGE}`);
    }
    const serialCount = await memo.serialCountOf(unit.itemId);
    if (serialCount === 2 && unit.serial2 === undefined) {
      throw validationError('units', `Baris #${i + 1} (${unit.serial}): ${PAIR_REQUIRED_MESSAGE}`);
    }
    if (serialCount === 1 && unit.serial2 !== undefined) {
      throw validationError(
        'units',
        `Baris #${i + 1} (${unit.serial}): ${PAIR_NOT_ALLOWED_MESSAGE}`,
      );
    }
    await assertArrivalGate(
      env,
      memo,
      {
        serial: normalizeSerial(unit.serial),
        ...(unit.serial2 !== undefined ? { serial2: normalizeSerial(unit.serial2) } : {}),
        itemId: unit.itemId,
      },
      i + 1,
    );
    const locationName = await memo.activeLocationName(unit.locationId);
    if (locationName === null) {
      throw validationError('units', `Baris #${i + 1} (${unit.serial}): ${LOCATION_MESSAGE}`);
    }
    const testDate = unit.testDate ?? args.occurredOn;
    if (testDate > today) {
      throw validationError(
        'units',
        `Baris #${i + 1} (${unit.serial}): Tanggal uji tidak boleh di masa depan`,
      );
    }
    if (args.occurredOn < testDate) {
      throw validationError(
        'occurredOn',
        `Tanggal laporan tidak boleh sebelum tanggal uji ${unit.serial} (${testDate})`,
      );
    }
    if (unit.clientId !== undefined) {
      const existingByClient = await findSerialByClientId(env.DB, unit.clientId);
      if (existingByClient) {
        throw appError('CONFLICT', `${DUPLICATE_SERIAL_MESSAGE}: ${unit.serial}`);
      }
      // `clientId` baris yang sudah tersimpan sebagai cek ulang (Catat) tak boleh menjadi unit laporan lagi.
      const usedByEvent = await env.DB.prepare(
        'SELECT 1 AS ok FROM serial_events WHERE client_id = ?',
      )
        .bind(unit.clientId)
        .first<{ ok: number }>();
      if (usedByEvent) {
        throw appError('CONFLICT', `${DUPLICATE_SERIAL_MESSAGE}: ${unit.serial}`);
      }
    }
    for (const num of serialsOf(unit)) claimBatchSerial(num, i + 1);
    const taken = await takenOverRecord(env, unit, args.buId, testDate);

    // Form QC (jalur Catat Serial Tidak lolos): validasi jawaban + minimum foto bukti sebelum menulis apa pun.
    let qcPlan: QcResultPlan | null = null;
    if (unit.qcForm !== undefined) {
      const proofMin = await memo.proofMinOf(unit.itemId);
      if (proofMin > (unit.proofPhotoIds?.length ?? 0)) {
        throw validationError(
          'units',
          `Baris #${i + 1} (${unit.serial}): Tipe ini wajib foto bukti minimal ${proofMin}`,
        );
      }
      const qc = await resolveQcResult(env, unit.itemId, unit.qcForm);
      if (!qc.ok) {
        throw validationError('units', `Baris #${i + 1} (${unit.serial}): ${qc.message}`);
      }
      if (qc.plan !== null && qc.plan.verdict !== 'fail') {
        throw validationError(
          'units',
          `Baris #${i + 1} (${unit.serial}): Hasil Form QC pada laporan rusak harus Tidak lolos`,
        );
      }
      qcPlan = qc.plan;
    }

    const stickerPicks: SerialStickerPick[] = unit.stickers ?? [];
    let pickedStickers: { pick: SerialStickerPick; name: string }[] = [];
    if (stickerPicks.length > 0) {
      const applicable = await memo.applicable(unit.itemId, args.buId);
      pickedStickers = stickerPicks.map((pick) => {
        const sticker = applicable.get(pick.stickerId);
        if (!sticker) {
          throw validationError('units', `Baris #${i + 1} (${unit.serial}): ${STICKER_MESSAGE}`);
        }
        return { pick, name: sticker.name };
      });
    }

    const serialId = taken ? taken.id.trim() : newId();
    const recordedEventId = newId();
    const effectiveUnitNote = unit.unitNote !== '' ? unit.unitNote : (qcPlan?.failNote ?? '');
    const eventId = newId();
    // Ambil alih: satu kejadian `report_failure` (tanpa `recorded`); foto dan hasil QC menempel padanya.
    const entryEventId = taken ? eventId : recordedEventId;
    const rowNow = taken ? nextStamp(args.now, taken.updated_at) : args.now;
    const attach = await planAttachFiles(
      env,
      unit.unitPhotoIds,
      'serial',
      serialId,
      undefined,
      user.email,
    );
    let proofStatements: DbStatement[] = [];
    if (unit.proofPhotoIds && unit.proofPhotoIds.length > 0) {
      try {
        proofStatements = await planProofAttach(env, unit.proofPhotoIds, {
          actor,
          serialId,
          eventId: entryEventId,
          snapshot: {
            serial: serialsOf(unit).join(' / '),
            ...(await loadStampItemInfo(env.DB, unit.itemId, args.buId)),
            locationName,
            actorName: by.name,
            actorTeam: 'qc',
          },
          now: rowNow,
        });
      } catch (error) {
        if (isAppError(error) && error.code === 'VALIDATION') {
          throw validationError('units', `Baris #${i + 1} (${unit.serial}): ${error.message}`);
        }
        throw error;
      }
    }
    const qcStatements: DbStatement[] =
      qcPlan === null
        ? []
        : qcResultStmts(env, {
            serialId,
            eventId: entryEventId,
            plan: qcPlan,
            actorEmail: by.email,
            now: rowNow,
          }).stmts;
    const openedData = {
      reportId: args.reportId,
      reportNumber: args.reportNumber,
      caseNumber,
      batchId: args.batchId,
      ...savedByData(actor),
      ...(unit.clientId === undefined ? {} : { unitClientId: unit.clientId }),
      ...(args.sharedNote !== '' ? { batchMessage: args.sharedNote } : {}),
      ...(unit.unitPhotoIds.length > 0 ? { photoIds: unit.unitPhotoIds } : {}),
    };
    const caseStmt = insertCaseStmt(env.DB, {
      id: caseId,
      reportId: args.reportId,
      number: caseNumber,
      serialId,
      buId: args.buId,
      openedOn: args.occurredOn,
      originLocationId: unit.locationId,
      unitNote: effectiveUnitNote,
      unitPhotoIds: unit.unitPhotoIds,
      now: rowNow,
      actorEmail: user.email,
    });

    if (taken) {
      let raise: StickerRaise | null = null;
      if (stickerPicks.length > 0) {
        try {
          raise = await stickerRaise(
            env,
            { ...taken, item_id: unit.itemId },
            eventId,
            unit.locationId,
            stickerPicks.map((pick) => pick.stickerId),
            by,
            rowNow,
            false,
            args.buId,
            true,
            new Map(stickerPicks.map((pick) => [pick.stickerId, pick.qty])),
          );
        } catch (error) {
          if (isAppError(error) && error.code === 'VALIDATION') {
            throw validationError('units', `Baris #${i + 1} (${unit.serial}): ${error.message}`);
          }
          throw error;
        }
        for (const pick of stickerPicks) touchedStickers.add(pick.stickerId);
      }
      const addedSerial2 = taken.serial2 === '' ? (unit.serial2 ?? '') : '';
      const note = unit.serialNote ?? '';
      const sample = unit.sample ?? false;
      const status = taken.status.trim() as SerialStatus;
      const set: Partial<Record<SerialColumn, string | number>> = {
        status: 'reported',
        custody: 'qc',
        open_case_id: caseId,
        transit_from_location_id: '',
        transit_to_location_id: '',
        transit_on: '',
        item_id: unit.itemId,
        location_id: unit.locationId,
        test_date: testDate,
        sample: sample ? 1 : 0,
        ...(note === '' ? {} : { note }),
      };
      const changes: SerialChangeDto[] = [
        {
          field: 'status',
          from: SERIAL_STATUS_LABELS[status] ?? status,
          to: SERIAL_STATUS_LABELS.reported,
        },
      ];
      if (unit.locationId !== taken.location_id.trim()) {
        changes.push({ field: 'location', from: taken.location_name ?? '', to: locationName });
      }
      if (unit.itemId !== taken.item_id.trim()) {
        changes.push({
          field: 'item',
          from: (await itemLabelOf(env.DB, taken.item_id.trim())) ?? '',
          to: (await itemLabelOf(env.DB, unit.itemId)) ?? '',
        });
      }
      if (addedSerial2 !== '') changes.push({ field: 'serial2', from: null, to: addedSerial2 });
      if (testDate !== taken.test_date) {
        changes.push({ field: 'testDate', from: taken.test_date, to: testDate });
      }
      if (sample !== (Number(taken.sample) === 1)) {
        changes.push({
          field: 'sample',
          from: sample ? 'Tidak' : 'Ya',
          to: sample ? 'Ya' : 'Tidak',
        });
      }
      if (note !== '' && note !== taken.note) {
        changes.push({ field: 'note', from: taken.note, to: note });
      }
      if (raise) changes.push(...raise.changes);
      const buRow = await env.DB.prepare(
        `SELECT code FROM business_units WHERE id = ? AND ${liveWhere()}`,
      )
        .bind(args.buId)
        .first<{ code: string }>();
      statements.push(
        // Menghidupkan dan pindah BU lebih dulu; `updateSerialStmt` sesudahnya menjaga `updated_at`.
        ...takeOverStatements(env, taken, { toBuId: args.buId, now: rowNow }),
        updateSerialStmt(env.DB, {
          id: serialId,
          expectedUpdatedAt: taken.updated_at,
          now: rowNow,
          actorEmail: by.email,
          set,
        }),
        ...(unit.serial2 === undefined ? [] : [pairItemGuardStmt(env.DB, unit.itemId)]),
        ...(addedSerial2 === '' ? [] : [insertSerialNumberStmt(env.DB, serialId, 2, addedSerial2)]),
        caseStmt,
        insertNextEventStmt(env.DB, {
          id: eventId,
          serialId,
          caseId,
          // `serials.client_id` tetap milik baris lama, jadi kunci baris ini disimpan di kejadiannya: kirim ulang
          // (lewat Catat atau laporan lain) tak boleh menghidupkan serial yang kemudian dihapus.
          ...(unit.clientId === undefined ? {} : { clientId: unit.clientId }),
          type: 'report_failure',
          // Tanggal catat baris ini (`entryHistory` membaca `occurredOn` untuk jenis ini).
          occurredOn: testDate,
          now: rowNow,
          actorId: by.userId ?? '',
          actorName: by.name,
          actorTeam: 'qc',
          message: effectiveUnitNote,
          changes,
          data: {
            ...openedData,
            ...takeOverData(taken, { buId: args.buId, buCode: buRow?.code.trim() ?? '' }),
            locationId: unit.locationId,
            locationName,
            ...(raise && raise.raised.length > 0 ? { stickers: raise.raised } : {}),
            ...(qcPlan === null ? {} : { qcResultId: qcPlan.resultId }),
          },
        }),
        ...(raise ? raise.statements : []),
        ...qcStatements,
        ...proofStatements,
        ...attach,
      );
      affectedSerials.push(unit.serial);
      continue;
    }

    const stockStatements: DbStatement[] =
      stickerPicks.length > 0
        ? await statementsFor(env, 'serial.recorded', {
            serialId,
            eventId: recordedEventId,
            locationId: unit.locationId,
            picks: stickerPicks,
            actor: by.email,
            now: args.now,
          })
        : [];
    statements.push(
      ...insertSerialStmts(env.DB, {
        id: serialId,
        clientId: unit.clientId ?? `lapor-${serialId}`,
        buId: args.buId,
        serial: unit.serial,
        ...(unit.serial2 === undefined ? {} : { serial2: unit.serial2 }),
        itemId: unit.itemId,
        testDate,
        sample: unit.sample ?? false,
        note: unit.serialNote ?? '',
        locationId: unit.locationId,
        status: 'reported',
        openCaseId: caseId,
        now: args.now,
        actorEmail: by.email,
      }),
      ...pickedStickers.map(({ pick }) =>
        insertSerialStickerStmt(env.DB, serialId, pick.stickerId, pick.qty),
      ),
      caseStmt,
      insertEventStmt(env.DB, {
        id: recordedEventId,
        serialId,
        caseId: '',
        seq: 1,
        type: 'recorded',
        occurredOn: testDate,
        now: args.now,
        actorId: by.userId ?? '',
        actorName: by.name,
        actorTeam: 'qc',
        message: '',
        changes: [],
        data: {
          stickers: pickedStickers.map(({ pick, name }) => ({
            stickerId: pick.stickerId,
            name,
            qty: pick.qty,
          })),
          locationId: unit.locationId,
          locationName,
          source: 'report',
          testDate,
          ...savedByData(actor),
          ...(qcPlan === null ? {} : { qcResultId: qcPlan.resultId }),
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
        actorId: by.userId ?? '',
        actorName: by.name,
        actorTeam: 'qc',
        message: effectiveUnitNote,
        changes: [{ field: 'status', from: null, to: SERIAL_STATUS_LABELS.reported }],
        data: openedData,
      }),
      ...stockStatements,
      ...qcStatements,
      ...proofStatements,
      ...attach,
    );
    affectedSerials.push(unit.serial);
  }

  if (touchedStickers.size > 0) {
    statements.push(
      ...(await statementsFor(env, 'serial.stickers_settled', {
        stickerIds: [...touchedStickers],
        actor: user.email,
        now: args.now,
      })),
    );
  }

  return { statements, affectedSerials, affectedCaseIds };
}
