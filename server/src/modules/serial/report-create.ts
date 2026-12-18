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
import { canWriteBu } from './access';
import { reserveCaseNumber, runWithCaseNumber } from './case-repo';
import { getSerialReport } from './report-read';
import { insertReportStmt, loadReportByClientId } from './report-repo';
import { prepareReportUnits } from './report-units';
import { SERIAL_CONFLICTS, validationError } from './service';

const REPLAY_CONFLICT = 'Permintaan ini sudah dipakai';

/**
 * Membuat Laporan Rusak banyak unit (`serialReports.create`): satu baris induk `serial_reports` beserta 1..100
 * unit (`serial_cases` bernomor `<LP>#<seq>`). Semua unit wajib satu BU target; idempoten lewat `client_id`.
 */
export async function createSerialReport(
  env: Env,
  user: UserContext,
  input: CreateSerialReportInput,
): Promise<SerialReportDetailDto> {
  const preExisting = await loadReportByClientId(env.DB, input.clientId);
  if (preExisting) {
    if (preExisting.created_by !== user.email) {
      throw appError('CONFLICT', REPLAY_CONFLICT);
    }
    return getSerialReport(env, user, { id: preExisting.id.trim() });
  }

  const today = wibDateIso(nowOf(env));
  if (input.openedOn > today) {
    throw validationError('openedOn', 'Tanggal tidak boleh di masa depan');
  }
  if (!canWriteBu(user, input.buId)) {
    throw appError('FORBIDDEN', 'Kamu tidak punya hak Lapor Rusak pada BU ini');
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
      if (insideExisting.created_by !== user.email) {
        throw appError('CONFLICT', REPLAY_CONFLICT);
      }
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
        if (raced.created_by === user.email) {
          return getSerialReport(env, user, { id: raced.id.trim() });
        }
        throw appError('CONFLICT', REPLAY_CONFLICT);
      }
      throw mapDuplicateError(error, SERIAL_CONFLICTS);
    }
    throw error;
  }

  return getSerialReport(env, user, { id: createdReportId });
}
