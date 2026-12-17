import { writeAudit } from '@server/core/audit';
import { CAS_FAIL_SQL, isGuardFailure } from '@server/core/cas';
import { DbError, type DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { softDeleteWithChildren } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { mapDuplicateError } from '@server/modules/access/repo';
import { planAttachFiles } from '@server/modules/files/service';
import type {
  AddSerialReportNoteInput,
  AddSerialReportUnitsInput,
  RemoveSerialReportUnitsInput,
  SerialReportDetailDto,
  UpdateSerialReportInput,
  UpdateSerialReportUnitInput,
} from '@shared/contract';
import { wibDateIso } from '@shared/postel';
import { SERIAL_LIMITS, SERIAL_REPORT_LIMITS, SERIAL_STATUS_LABELS } from '@shared/serials';
import { modulesOn, readableBuIds } from './access';
import {
  hasEarlierCase,
  loadCasesByReport,
  markCaseRemovedStmt,
  type SerialCaseRow,
  updateCaseUnitContentStmt,
} from './case-repo';
import { insertNextEventStmt, loadSerialRow, updateSerialStmt } from './repo';
import { getSerialReport } from './report-read';
import {
  guardReportActiveUnitsMinStmt,
  guardReportNonRemovedMaxStmt,
  insertReportEventStmt,
  loadReportRow,
  parsePhotoIdsJson,
  type SerialReportRow,
  updateReportStmt,
} from './report-repo';
import { prepareReportUnits } from './report-units';
import { nextStamp, SERIAL_CONFLICTS, STALE_MESSAGE, validationError } from './service';

const REPORT_NOT_FOUND = 'Laporan tidak ditemukan';
const REPORT_CLOSED = 'Laporan sudah selesai dan tidak dapat diubah';
const REPLAY_CONFLICT = 'Permintaan ini sudah dipakai';

async function loadEditableReport(
  env: Env,
  user: UserContext,
  reportId: string,
  permissionMode: 'edit_or_note' | 'qc_units',
): Promise<{
  report: SerialReportRow;
  cases: SerialCaseRow[];
  mods: ReturnType<typeof modulesOn>;
}> {
  const report = await loadReportRow(env.DB, reportId);
  if (!report) throw appError('NOT_FOUND', REPORT_NOT_FOUND);
  const buId = report.bu_id.trim();
  if (!readableBuIds(user).includes(buId)) {
    throw appError('NOT_FOUND', REPORT_NOT_FOUND);
  }
  const mods = modulesOn(user, buId);
  if (permissionMode === 'qc_units' && !mods.serial) {
    throw appError('FORBIDDEN', 'Hanya tim QC yang berhak mengelola unit laporan');
  }
  if (permissionMode === 'edit_or_note' && !mods.serial && !mods.serialservice) {
    throw appError('FORBIDDEN', 'Kamu tidak punya hak mengubah laporan ini');
  }
  const cases = await loadCasesByReport(env.DB, reportId);
  const isOpen = cases.some((c) => c.closed_on === '' && c.removed_at === '');
  if (!isOpen) throw appError('CONFLICT', REPORT_CLOSED);
  return { report, cases, mods };
}

async function checkReportEventReplay(
  env: Env,
  user: UserContext,
  reportId: string,
  clientId: string,
  expectedType: string,
): Promise<boolean> {
  const row = await env.DB.prepare(
    'SELECT report_id, type, actor_id FROM serial_report_events WHERE client_id = ? LIMIT 1',
  )
    .bind(clientId)
    .first<{ report_id: string; type: string; actor_id: string }>();
  if (!row) return false;
  if (
    row.report_id.trim() !== reportId ||
    row.type.trim() !== expectedType ||
    row.actor_id.trim() !== (user.userId ?? '')
  ) {
    throw appError('CONFLICT', REPLAY_CONFLICT);
  }
  return true;
}

/** Mengubah catatan global & galeri foto induk LP selama laporan terbuka (`serial: edit` atau `serialservice: edit`). */
export async function updateSerialReport(
  env: Env,
  user: UserContext,
  input: UpdateSerialReportInput,
): Promise<SerialReportDetailDto> {
  const { report } = await loadEditableReport(env, user, input.id, 'edit_or_note');
  if (report.updated_at !== input.expectedUpdatedAt) {
    throw staleError(STALE_MESSAGE);
  }
  const reportId = report.id.trim();
  const oldPhotos = parsePhotoIdsJson(report.photo_ids);
  const today = wibDateIso(nowOf(env));
  const now = nextStamp(nowIso(env), report.updated_at);
  const attach = await planAttachFiles(
    env,
    input.photoIds,
    'serialreport',
    reportId,
    undefined,
    user.email,
  );

  const noteChanged = input.note !== report.note;
  const photosChanged =
    oldPhotos.length !== input.photoIds.length ||
    oldPhotos.some((id, idx) => id !== input.photoIds[idx]);

  const stmts: DbStatement[] = [
    updateReportStmt(env.DB, {
      id: reportId,
      expectedUpdatedAt: report.updated_at,
      now,
      actorEmail: user.email,
      note: input.note,
      photoIds: input.photoIds,
    }),
    ...attach,
    insertReportEventStmt(env.DB, {
      id: newId(),
      reportId,
      type: 'report_updated',
      occurredOn: today,
      message: '',
      data: {
        kind: 'report_updated',
        noteChanged,
        photosChanged,
        photoCountBefore: oldPhotos.length,
        photoCountAfter: input.photoIds.length,
      },
      actorId: user.userId ?? '',
      actorName: user.name,
      actorTeam: modulesOn(user, report.bu_id.trim()).serial ? 'qc' : 'service',
      now,
    }),
    writeAudit(env.DB, {
      ts: now,
      actor: user.email,
      action: 'serialreport.update',
      target: report.number,
      targetId: reportId,
      before: { photoCount: oldPhotos.length },
      after: { photoCount: input.photoIds.length, noteChanged, photosChanged },
    }),
  ];

  try {
    await env.DB.batch(stmts);
  } catch (error) {
    if (isGuardFailure(error)) throw staleError(STALE_MESSAGE);
    throw error;
  }
  return getSerialReport(env, user, { id: reportId });
}

/** Mengubah catatan & foto lampiran khusus satu unit aktif di dalam LP terbuka. */
export async function updateSerialReportUnit(
  env: Env,
  user: UserContext,
  input: UpdateSerialReportUnitInput,
): Promise<SerialReportDetailDto> {
  const { report, cases, mods } = await loadEditableReport(env, user, input.id, 'edit_or_note');
  if (report.updated_at !== input.expectedUpdatedAt) {
    throw staleError(STALE_MESSAGE);
  }
  const reportId = report.id.trim();
  const targetCase = cases.find((c) => c.id.trim() === input.caseId);
  if (targetCase === undefined || targetCase.closed_on !== '' || targetCase.removed_at !== '') {
    throw appError('CONFLICT', 'Unit sudah selesai atau dikeluarkan dan tidak bisa diubah');
  }
  const serialId = targetCase.serial_id.trim();
  const serialRow = await loadSerialRow(env.DB, serialId);
  if (!serialRow) throw appError('NOT_FOUND', 'Serial Number tidak ditemukan');

  const today = wibDateIso(nowOf(env));
  const now = nextStamp(nowIso(env), report.updated_at);
  const attach = await planAttachFiles(
    env,
    input.unitPhotoIds,
    'serial',
    serialId,
    undefined,
    user.email,
  );

  const stmts: DbStatement[] = [
    updateReportStmt(env.DB, {
      id: reportId,
      expectedUpdatedAt: report.updated_at,
      now,
      actorEmail: user.email,
    }),
    updateCaseUnitContentStmt(
      env.DB,
      targetCase.id.trim(),
      input.unitNote,
      input.unitPhotoIds,
      now,
    ),
    ...attach,
    insertReportEventStmt(env.DB, {
      id: newId(),
      reportId,
      type: 'report_updated',
      occurredOn: today,
      message: '',
      data: {
        kind: 'unit_updated',
        caseId: targetCase.id.trim(),
        serialId,
        serial: serialRow.serial,
      },
      actorId: user.userId ?? '',
      actorName: user.name,
      actorTeam: mods.serial ? 'qc' : 'service',
      now,
    }),
    writeAudit(env.DB, {
      ts: now,
      actor: user.email,
      action: 'serialreport.update_unit',
      target: `${report.number} (${serialRow.serial})`,
      targetId: reportId,
      before: { photoCount: parsePhotoIdsJson(targetCase.unit_photo_ids).length },
      after: { caseId: targetCase.id.trim(), photoCount: input.unitPhotoIds.length },
    }),
  ];

  try {
    await env.DB.batch(stmts);
  } catch (error) {
    if (isGuardFailure(error)) throw staleError(STALE_MESSAGE);
    throw error;
  }
  return getSerialReport(env, user, { id: reportId });
}

/** Menambahkan catatan tingkat LP pada linimasa (`serial_report_events`). */
export async function addSerialReportNote(
  env: Env,
  user: UserContext,
  input: AddSerialReportNoteInput,
): Promise<SerialReportDetailDto> {
  const { report, mods } = await loadEditableReport(env, user, input.id, 'edit_or_note');
  const reportId = report.id.trim();
  if (await checkReportEventReplay(env, user, reportId, input.clientId, 'note')) {
    return getSerialReport(env, user, { id: reportId });
  }
  const today = wibDateIso(nowOf(env));
  if (input.occurredOn > today) {
    throw validationError('occurredOn', 'Tanggal tidak boleh di masa depan');
  }
  if (input.occurredOn < report.opened_on.trim()) {
    throw validationError('occurredOn', 'Tanggal tidak boleh sebelum laporan dibuka');
  }
  const now = nowIso(env);
  // Catatan tambahan juga dituang ke catatan laporan (paragraf baru) agar pembaca tak perlu mencarinya di linimasa.
  // Diberi atribusi (penulis, tim, tanggal kejadian) karena catatan laporan dapat ditulis tim QC maupun servis.
  const author = (user.name.trim() || user.email).replace(/[*_`[\]<>\\]/g, '');
  const attributed = `**${author}** (${mods.serial ? 'QC' : 'Servis'}, ${input.occurredOn}):\n${input.message}`;
  const appended = report.note === '' ? attributed : `${report.note}\n\n${attributed}`;
  if ([...appended].length > SERIAL_LIMITS.messageMax) {
    throw validationError(
      'message',
      `Catatan laporan akan melebihi ${SERIAL_LIMITS.messageMax} karakter. Ringkas catatan laporan lebih dulu.`,
    );
  }

  try {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE serial_reports SET note = CASE WHEN NOT EXISTS (SELECT 1 FROM serial_cases cx WHERE cx.report_id = ? AND cx.closed_on = '' AND cx.removed_at = '') THEN ${CAS_FAIL_SQL} WHEN CHAR_LENGTH(note) + CASE WHEN note = '' THEN 0 ELSE 2 END + CHAR_LENGTH(?) > ? THEN ${CAS_FAIL_SQL} WHEN note = '' THEN ? ELSE CONCAT(note, CHAR(10), CHAR(10), ?) END, updated_at = ?, updated_by = ? WHERE id = ?`,
      ).bind(
        reportId,
        attributed,
        SERIAL_LIMITS.messageMax,
        attributed,
        attributed,
        nextStamp(now, report.updated_at),
        user.email,
        reportId,
      ),
      insertReportEventStmt(env.DB, {
        id: newId(),
        reportId,
        type: 'note',
        occurredOn: input.occurredOn,
        message: input.message,
        data: {},
        actorId: user.userId ?? '',
        actorName: user.name,
        actorTeam: mods.serial ? 'qc' : 'service',
        now,
        clientId: input.clientId,
      }),
      writeAudit(env.DB, {
        ts: now,
        actor: user.email,
        action: 'serialreport.note',
        target: report.number,
        targetId: reportId,
        after: { occurredOn: input.occurredOn },
      }),
    ]);
  } catch (error) {
    // Penjaga panjang di SQL: dua catatan serentak tak boleh melewati batas gabungan.
    if (isGuardFailure(error)) {
      // Laporan bisa tertutup tepat setelah dimuat: jawab konflik, bukan pesan batas panjang.
      const nowCases = await loadCasesByReport(env.DB, reportId);
      if (!nowCases.some((c) => c.closed_on === '' && c.removed_at === '')) {
        throw appError('CONFLICT', REPORT_CLOSED);
      }
      throw validationError(
        'message',
        `Catatan laporan akan melebihi ${SERIAL_LIMITS.messageMax} karakter. Ringkas catatan laporan lebih dulu.`,
      );
    }
    if (
      error instanceof DbError &&
      error.kind === 'duplicate' &&
      error.key === 'serial_report_events_client_id'
    ) {
      if (await checkReportEventReplay(env, user, reportId, input.clientId, 'note')) {
        return getSerialReport(env, user, { id: reportId });
      }
      throw appError('CONFLICT', REPLAY_CONFLICT);
    }
    throw error;
  }
  return getSerialReport(env, user, { id: reportId });
}

/** Menambahkan 1+ unit susulan ke LP terbuka (khusus `serial: edit`). */
export async function addSerialReportUnits(
  env: Env,
  user: UserContext,
  input: AddSerialReportUnitsInput,
): Promise<SerialReportDetailDto> {
  const { report, cases } = await loadEditableReport(env, user, input.id, 'qc_units');
  const reportId = report.id.trim();
  if (await checkReportEventReplay(env, user, reportId, input.clientId, 'units_added')) {
    return getSerialReport(env, user, { id: reportId });
  }
  const today = wibDateIso(nowOf(env));
  if (input.occurredOn > today) {
    throw validationError('occurredOn', 'Tanggal tidak boleh di masa depan');
  }
  if (input.occurredOn < report.opened_on.trim()) {
    throw validationError('occurredOn', 'Tanggal tidak boleh sebelum laporan dibuka');
  }
  const nonRemovedCount = cases.filter((c) => c.removed_at === '').length;
  if (nonRemovedCount + input.units.length > SERIAL_REPORT_LIMITS.unitsMax) {
    throw validationError(
      'units',
      `Total unit laporan tidak boleh melebihi ${SERIAL_REPORT_LIMITS.unitsMax}`,
    );
  }
  let maxSeq = cases.length;
  for (const c of cases) {
    const match = /#(\d+)$/.exec(c.number);
    if (match?.[1]) maxSeq = Math.max(maxSeq, Number(match[1]));
  }

  const now = nextStamp(nowIso(env), report.updated_at);
  const batchId = newId();
  const prepared = await prepareReportUnits(env, user, {
    reportId,
    reportNumber: report.number,
    buId: report.bu_id.trim(),
    occurredOn: input.occurredOn,
    now,
    startSeq: maxSeq + 1,
    batchId,
    sharedNote: input.note,
    units: input.units,
  });

  const stmts: DbStatement[] = [
    updateReportStmt(env.DB, {
      id: reportId,
      expectedUpdatedAt: report.updated_at,
      now,
      actorEmail: user.email,
    }),
    guardReportActiveUnitsMinStmt(env.DB, reportId, 1),
    ...prepared.statements,
    guardReportNonRemovedMaxStmt(env.DB, reportId, SERIAL_REPORT_LIMITS.unitsMax),
    insertReportEventStmt(env.DB, {
      id: newId(),
      reportId,
      type: 'units_added',
      occurredOn: input.occurredOn,
      message: input.note,
      data: { unitCount: input.units.length, serials: prepared.affectedSerials, batchId },
      actorId: user.userId ?? '',
      actorName: user.name,
      actorTeam: 'qc',
      now,
      clientId: input.clientId,
    }),
    writeAudit(env.DB, {
      ts: now,
      actor: user.email,
      action: 'serialreport.add_units',
      target: report.number,
      targetId: reportId,
      after: { addedCount: input.units.length, serials: prepared.affectedSerials },
    }),
  ];

  try {
    await env.DB.batch(stmts);
  } catch (error) {
    if (
      error instanceof DbError &&
      error.kind === 'duplicate' &&
      error.key === 'serial_report_events_client_id'
    ) {
      if (await checkReportEventReplay(env, user, reportId, input.clientId, 'units_added')) {
        return getSerialReport(env, user, { id: reportId });
      }
      throw appError('CONFLICT', REPLAY_CONFLICT);
    }
    if (error instanceof DbError && error.kind === 'duplicate') {
      throw mapDuplicateError(error, {
        ...SERIAL_CONFLICTS,
        serial_cases_number: {
          message: 'Nomor unit laporan berubah di sela proses; muat ulang dan coba lagi',
          field: 'units',
        },
      });
    }
    if (isGuardFailure(error)) throw staleError(STALE_MESSAGE);
    throw error;
  }
  return getSerialReport(env, user, { id: reportId });
}

/**
 * Mengeluarkan 1+ unit aktif dari LP terbuka (`serial: edit`): hanya diizinkan bila unit masih `reported`, posisi `qc`,
 * belum pernah ada kejadian `send` di kasusnya, dan menyisakan minimal 1 unit aktif di LP. Unit yang berasal dari Catat
 * Serial kembali `good`; unit yang lahir dari Lapor Rusak dihapus lunak dan tak dapat dipulihkan.
 */
export async function removeSerialReportUnits(
  env: Env,
  user: UserContext,
  input: RemoveSerialReportUnitsInput,
): Promise<SerialReportDetailDto> {
  const { report, cases } = await loadEditableReport(env, user, input.id, 'qc_units');
  const reportId = report.id.trim();
  if (await checkReportEventReplay(env, user, reportId, input.clientId, 'units_removed')) {
    return getSerialReport(env, user, { id: reportId });
  }
  const today = wibDateIso(nowOf(env));
  if (input.occurredOn > today) {
    throw validationError('occurredOn', 'Tanggal tidak boleh di masa depan');
  }
  if (input.occurredOn < report.opened_on.trim()) {
    throw validationError('occurredOn', 'Tanggal tidak boleh sebelum laporan dibuka');
  }

  const activeCases = cases.filter((c) => c.closed_on === '' && c.removed_at === '');
  if (input.serialIds.length >= activeCases.length) {
    throw appError(
      'CONFLICT',
      'Minimal satu unit aktif harus tetap ada di laporan; tindak langsung unit terakhir bila ingin menutup laporan',
    );
  }
  const activeBySerial = new Map(activeCases.map((c) => [c.serial_id.trim(), c] as const));

  const now = nextStamp(nowIso(env), report.updated_at);
  const batchId = newId();
  const unitStmts: DbStatement[] = [];
  const removedMeta: {
    serialId: string;
    serial: string;
    caseId: string;
    bornFromReport: boolean;
  }[] = [];

  for (const serialId of input.serialIds) {
    const activeCase = activeBySerial.get(serialId);
    if (!activeCase) {
      throw appError('CONFLICT', 'Salah satu unit sudah tidak aktif di laporan ini');
    }
    const serialRow = await loadSerialRow(env.DB, serialId);
    if (!serialRow) throw appError('NOT_FOUND', 'Serial Number tidak ditemukan');
    if (serialRow.status.trim() !== 'reported' || serialRow.custody.trim() !== 'qc') {
      throw appError(
        'CONFLICT',
        `Unit ${serialRow.serial} tidak bisa dikeluarkan karena sudah diproses (${serialRow.status.trim()})`,
      );
    }
    const caseId = activeCase.id.trim();
    if (input.occurredOn < activeCase.opened_on.trim()) {
      throw validationError(
        'occurredOn',
        `Tanggal keluar tidak boleh sebelum ${serialRow.serial} ditambahkan (${activeCase.opened_on.trim()})`,
      );
    }

    const sentBefore = await env.DB.prepare(
      "SELECT 1 AS ok FROM serial_events WHERE serial_id = ? AND case_id = ? AND type = 'send' LIMIT 1",
    )
      .bind(serialId, caseId)
      .first<{ ok: number }>();
    if (sentBefore) {
      throw appError(
        'CONFLICT',
        `Unit ${serialRow.serial} sudah pernah dikirim ke servis dan tidak bisa dikeluarkan`,
      );
    }

    const recorded = await env.DB.prepare(
      "SELECT data_json FROM serial_events WHERE serial_id = ? AND type = 'recorded' ORDER BY seq ASC LIMIT 1",
    )
      .bind(serialId)
      .first<{ data_json: string }>();
    let recordedFromReport = false;
    if (recorded) {
      try {
        const parsed = JSON.parse(recorded.data_json) as { source?: unknown };
        recordedFromReport = parsed.source === 'report';
      } catch {
        recordedFromReport = false;
      }
    }
    const bornFromReport =
      recordedFromReport &&
      !(await hasEarlierCase(env.DB, serialId, activeCase.created_at, caseId));
    const serialNow = nextStamp(now, serialRow.updated_at);

    unitStmts.push(
      markCaseRemovedStmt(env.DB, caseId, input.occurredOn, now, user.email, input.reason),
      updateSerialStmt(env.DB, {
        id: serialId,
        expectedUpdatedAt: serialRow.updated_at,
        now: serialNow,
        actorEmail: user.email,
        set: bornFromReport
          ? { open_case_id: '' }
          : { status: 'good', custody: 'qc', open_case_id: '' },
      }),
      insertNextEventStmt(env.DB, {
        id: newId(),
        serialId,
        caseId,
        type: 'removed_from_report',
        occurredOn: input.occurredOn,
        now,
        actorId: user.userId ?? '',
        actorName: user.name,
        actorTeam: 'qc',
        message: input.reason,
        changes: bornFromReport
          ? [{ field: 'status', from: SERIAL_STATUS_LABELS.reported, to: 'Dihapus' }]
          : [
              {
                field: 'status',
                from: SERIAL_STATUS_LABELS.reported,
                to: SERIAL_STATUS_LABELS.good,
              },
            ],
        data: {
          reportId,
          reportNumber: report.number,
          caseNumber: activeCase.number,
          reason: input.reason,
          bornFromReport,
          batchId,
        },
      }),
    );
    if (bornFromReport) {
      unitStmts.push(
        ...softDeleteWithChildren(
          env.DB,
          'serials',
          [{ table: 'serial_numbers', fk: 'serial_id' }],
          serialId,
          user.email,
          serialNow,
        ),
      );
    }
    removedMeta.push({
      serialId,
      serial: serialRow.serial,
      caseId,
      bornFromReport,
    });
  }

  const stmts: DbStatement[] = [
    updateReportStmt(env.DB, {
      id: reportId,
      expectedUpdatedAt: report.updated_at,
      now,
      actorEmail: user.email,
    }),
    ...unitStmts,
    guardReportActiveUnitsMinStmt(env.DB, reportId, 1),
    insertReportEventStmt(env.DB, {
      id: newId(),
      reportId,
      type: 'units_removed',
      occurredOn: input.occurredOn,
      message: input.reason,
      data: { removed: removedMeta, batchId },
      actorId: user.userId ?? '',
      actorName: user.name,
      actorTeam: 'qc',
      now,
      clientId: input.clientId,
    }),
    writeAudit(env.DB, {
      ts: now,
      actor: user.email,
      action: 'serialreport.remove_units',
      target: report.number,
      targetId: reportId,
      after: { reason: input.reason, removed: removedMeta.map((m) => m.serial) },
    }),
  ];

  try {
    await env.DB.batch(stmts);
  } catch (error) {
    if (
      error instanceof DbError &&
      error.kind === 'duplicate' &&
      error.key === 'serial_report_events_client_id'
    ) {
      if (await checkReportEventReplay(env, user, reportId, input.clientId, 'units_removed')) {
        return getSerialReport(env, user, { id: reportId });
      }
      throw appError('CONFLICT', REPLAY_CONFLICT);
    }
    if (isGuardFailure(error)) throw staleError(STALE_MESSAGE);
    throw error;
  }
  return getSerialReport(env, user, { id: reportId });
}
