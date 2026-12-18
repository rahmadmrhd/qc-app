import { DbError, type DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { newId } from '@server/core/id';
import type { UserContext } from '@server/modules/access/context';
import { mapDuplicateError } from '@server/modules/access/repo';
import { findArrivalMismatches, itemModelOf } from '@server/modules/arrival/gate';
import { planAttachFiles } from '@server/modules/files/service';
import { arrivalMismatchMessage } from '@shared/arrival';
import type {
  SerialDto,
  SerialLookupInput,
  SerialLookupMatchDto,
  SerialLookupOutput,
  SerialReportNewInput,
} from '@shared/contract';
import { extractFileRefs } from '@shared/items';
import { wibDateIso } from '@shared/postel';
import {
  caseNumberPeriod,
  normalizeSerial,
  SERIAL_STATUS_LABELS,
  serialProblem,
  serialsOf,
} from '@shared/serials';
import { writableBuIds } from './access';
import { insertCaseStmt, reserveCaseNumber, runWithCaseNumber } from './case-repo';
import {
  activeItemWritableForBu,
  activeLocationName,
  insertEventStmt,
  insertSerialStmts,
  loadSerialRowByNumber,
} from './repo';
import { insertReportStmt } from './report-repo';
import {
  ITEM_MESSAGE,
  LOCATION_MESSAGE,
  loadSerialDtoAfterWrite,
  PAIR_NOT_ALLOWED_MESSAGE,
  PAIR_REQUIRED_MESSAGE,
  serialCountOfItem,
  toSummary,
  validationError,
} from './service';

/**
 * Lapor Rusak (rancangan 2026-11-14 §4.3). `serials.lookup` mencocokkan Serial Number yang diketik/dipindai dengan serial
 * yang BU SAAT INI-nya dapat DITULIS pengguna (Serial Number unik se-sistem); serial di BU lain hanya mengungkap kode BU
 * saat ini (`elsewhere`), tanpa data lain. `serials.reportNew`
 * membuat serial yang belum tercatat langsung berstatus Dilaporkan beserta laporannya, dalam satu transaksi.
 */
const DUPLICATE_MESSAGE = 'Serial Number sudah terdaftar, cari dulu lewat kolom Serial Number';

export async function lookupSerials(
  env: Env,
  user: UserContext,
  input: SerialLookupInput,
): Promise<SerialLookupOutput> {
  const buIds = writableBuIds(user);
  // Validator sudah menormalkan; dinormalkan lagi di sini agar pemanggil langsung (tes, layanan lain) tetap aman.
  const serial = normalizeSerial(input.serial);
  if (buIds.length === 0 || serialProblem(serial) !== null) return { matches: [], elsewhere: null };
  // Serial Number unik se-sistem: cari global lalu nilai hak tulis pada BU SAAT INI. Di luar hak tulis, hanya kode BU
  // saat ini yang terungkap (`elsewhere`), tanpa data lain.
  const found = await loadSerialRowByNumber(env.DB, serial);
  if (!found) return { matches: [], elsewhere: null };
  if (!buIds.includes(found.bu_id.trim())) {
    return { matches: [], elsewhere: { buCode: found.bu_code.trim() } };
  }
  const rows = [found];
  const matches = rows.map((row): SerialLookupMatchDto => {
    const summary = toSummary(row);
    return {
      id: summary.id,
      buId: summary.buId,
      buCode: summary.buCode,
      buName: summary.buName,
      itemLabel: summary.itemLabel,
      serial: summary.serial,
      status: summary.status,
      custody: summary.custody,
      locationName: summary.locationName,
      openCaseId: row.open_case_id.trim() === '' ? null : row.open_case_id.trim(),
      openCaseNumber: summary.openCaseNumber,
      updatedAt: row.updated_at,
    };
  });
  return { matches, elsewhere: null };
}

/**
 * Membuat serial baru berstatus Dilaporkan: kejadian `recorded` (seq 1) lalu `report_failure` (seq 2), tanggal uji =
 * `occurredOn`, tanpa stiker/stok. Urutan penolakan: tanggal masa depan, BU di luar hak tulis atau item/lokasi tak dikenal
 * (pesan generik tanpa menyebut BU/item lain), serial sudah ada di BU mana pun (unik se-sistem; `CONFLICT` generik). Nomor LP (LP/<BU>/YYMM-iiii) dipesan lewat
 * penghitung CAS dan seluruh pembuatan diulang bila penghitung diperebutkan (`runWithCaseNumber`).
 */
export async function reportNewSerial(
  env: Env,
  input: SerialReportNewInput,
  user: UserContext,
): Promise<SerialDto> {
  const today = wibDateIso(nowOf(env));
  if (input.occurredOn > today) {
    throw validationError('occurredOn', 'Tanggal tidak boleh di masa depan');
  }
  if (!(await activeItemWritableForBu(env.DB, input.itemId, input.buId, user))) {
    throw validationError('itemId', ITEM_MESSAGE);
  }
  const serialCount = await serialCountOfItem(env.DB, input.itemId);
  if (serialCount === 2 && input.serial2 === undefined) {
    throw validationError('serial2', PAIR_REQUIRED_MESSAGE);
  }
  if (serialCount === 1 && input.serial2 !== undefined) {
    throw validationError('serial2', PAIR_NOT_ALLOWED_MESSAGE);
  }
  const numbers = serialsOf(input);
  const mismatches = await findArrivalMismatches(
    env.DB,
    numbers.map((serial) => ({ serial, itemId: input.itemId })),
  );
  for (const number of numbers) {
    const normalized = normalizeSerial(number);
    const mismatch = mismatches.get(normalized);
    if (mismatch) {
      const chosenModel = (await itemModelOf(env.DB, input.itemId)) ?? '';
      throw validationError('itemId', arrivalMismatchMessage(normalized, chosenModel, mismatch));
    }
  }
  const locationName = await activeLocationName(env.DB, input.locationId);
  if (locationName === null) throw validationError('locationId', LOCATION_MESSAGE);

  const serialId = newId();
  const reportId = newId();
  const caseId = newId();
  const recordedEventId = newId();
  const reportEventId = newId();
  // Kode BU target (BU sudah tervalidasi lewat activeItemWritableForBu) dan periode WIB untuk nomor LP/<BU>/YYMM-iiii.
  const buRow = await env.DB.prepare('SELECT code FROM business_units WHERE id = ?')
    .bind(input.buId)
    .first<{ code: string }>();
  if (!buRow) throw validationError('itemId', ITEM_MESSAGE);
  const buCode = buRow.code.trim();
  const period = caseNumberPeriod(today);

  let writtenAt = '';
  const attempt = async (): Promise<void> => {
    for (const number of serialsOf(input)) {
      const exists = await env.DB.prepare(
        "SELECT 1 AS present FROM serial_numbers WHERE serial = ? AND deleted_at = ''",
      )
        .bind(number)
        .first<{ present: number }>();
      if (exists) throw appError('CONFLICT', DUPLICATE_MESSAGE, { serial: DUPLICATE_MESSAGE });
    }
    const reservation = await reserveCaseNumber(env, buCode, period);
    const now = nowIso(env);
    const actor = {
      actorId: user.userId ?? '',
      actorName: user.name,
      actorTeam: 'qc' as const,
    };
    const photoIds = input.photoIds ?? [];
    const attach = await planAttachFiles(
      env,
      [...extractFileRefs(input.message), ...photoIds],
      'serial',
      serialId,
      undefined,
      user.email,
    );
    const statements: DbStatement[] = [
      // Penghitung nomor LP paling depan: rebutan muncul sebagai kegagalan penjaganya dan diulang.
      ...reservation.statements,
      ...insertSerialStmts(env.DB, {
        id: serialId,
        clientId: `lapor-${serialId}`,
        buId: input.buId,
        serial: input.serial,
        ...(input.serial2 === undefined ? {} : { serial2: input.serial2 }),
        itemId: input.itemId,
        testDate: input.occurredOn,
        sample: false,
        note: '',
        locationId: input.locationId,
        status: 'reported',
        openCaseId: caseId,
        now,
        actorEmail: user.email,
      }),
      insertReportStmt(env.DB, {
        id: reportId,
        number: reservation.number,
        buId: input.buId,
        note: input.message,
        photoIds: [],
        openedOn: input.occurredOn,
        now,
        actorEmail: user.email,
      }),
      insertCaseStmt(env.DB, {
        id: caseId,
        reportId,
        number: reservation.number,
        serialId,
        buId: input.buId,
        openedOn: input.occurredOn,
        originLocationId: input.locationId,
        unitPhotoIds: photoIds,
        now,
        actorEmail: user.email,
      }),
      insertEventStmt(env.DB, {
        id: recordedEventId,
        serialId,
        caseId: '',
        seq: 1,
        type: 'recorded',
        occurredOn: input.occurredOn,
        now,
        ...actor,
        message: '',
        changes: [],
        data: { stickers: [], locationId: input.locationId, locationName, source: 'report' },
      }),
      insertEventStmt(env.DB, {
        id: reportEventId,
        serialId,
        caseId,
        seq: 2,
        type: 'report_failure',
        occurredOn: input.occurredOn,
        now,
        ...actor,
        message: input.message,
        changes: [{ field: 'status', from: null, to: SERIAL_STATUS_LABELS.reported }],
        data: {
          caseNumber: reservation.number,
          reportId,
          reportNumber: reservation.number,
          ...(photoIds.length > 0 ? { photoIds } : {}),
        },
      }),
      ...attach,
    ];
    await env.DB.batch(statements);
    writtenAt = now;
  };

  try {
    await runWithCaseNumber(
      env,
      serialId,
      null,
      attempt,
      'Serial Number sedang diproses orang lain; coba lagi',
    );
  } catch (error) {
    if (error instanceof DbError && error.kind === 'duplicate') {
      // Serial yang sama dilaporkan serentak: pemenang sudah komit; yang kalah dijawab generik.
      throw mapDuplicateError(error, {
        serials_bu_serial: { message: DUPLICATE_MESSAGE, field: 'serial' },
        serials_serial: { message: DUPLICATE_MESSAGE, field: 'serial' },
        serial_numbers: { message: DUPLICATE_MESSAGE, field: 'serial' },
        serials_client_id: { message: DUPLICATE_MESSAGE, field: 'serial' },
      });
    }
    throw error;
  }
  return loadSerialDtoAfterWrite(env, user, serialId, {
    updatedAt: writtenAt,
    updatedBy: user.email,
  });
}
