import { runCas } from '@server/core/cas';
import { DbError } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { baseIndexName } from '@server/core/index-names';
import type { UserContext } from '@server/modules/access/context';
import type { UpdateSerialInjectInput, UpdateSerialInjectOutput } from '@shared/contract';
import { wibDateIso } from '@shared/postel';
import { readSerialInject } from '@shared/serials';
import { canWriteBu } from './access';
import { injectEventData } from './inject-at';
import { RecorderResolver, savedByData } from './recorder';
import { insertNextEventStmt, loadSerialRowByNumber, updateSerialStmt } from './repo';
import { nextStamp, STALE_MESSAGE } from './service';

/** Hasil berwaktu kiriman `sentAt` (ms) sudah ada di riwayat: sama persis, atau tak lebih baru dari yang terbaru. */
async function alreadyRecorded(env: Env, serialId: string, sentAt: number): Promise<boolean> {
  const rows = await env.DB.prepare(
    'SELECT data_json FROM serial_events WHERE serial_id = ? AND LOCATE(\'"inject"\', data_json) > 0',
  )
    .bind(serialId)
    .all<{ data_json: string }>();
  return rows.results.some((row) => {
    const data = JSON.parse(row.data_json) as { inject?: unknown; injectSentAt?: string };
    const inject = readSerialInject(data.inject);
    // `injectSentAt` hanya dibandingkan sama persis: sebagai batas, hasil berikutnya tertahan sampai waktu itu lewat.
    return (
      inject !== null &&
      (sentAt <= Date.parse(inject.at) || sentAt === Date.parse(data.injectSentAt ?? ''))
    );
  });
}

/**
 * `serials.updateInject`: hasil inject terverifikasi yang menyusul. Hanya menambah kejadian `inject_updated`; status,
 * posisi, laporan, dan stok tidak disentuh. Hasil yang tak lebih baru dari yang tersimpan = `recorded: false`.
 */
export async function updateSerialInject(
  env: Env,
  input: UpdateSerialInjectInput,
  user: UserContext,
): Promise<UpdateSerialInjectOutput> {
  // Perbandingan dan kunci idempoten memakai waktu kiriman; yang DISIMPAN dijepit ke jam server bila jam PC terlalu maju
  // (ditolak = hasil sah hilang; disimpan apa adanya = hasil berikutnya tertahan sampai waktu itu lewat).
  const sentAt = Date.parse(input.inject.at);
  const data = injectEventData(env, input.inject);
  const recorders = new RecorderResolver(env, user);
  try {
    return await runCas(
      async () => {
        const row = await loadSerialRowByNumber(env.DB, input.serial);
        const actor = row ? await recorders.actorFor(input.recorder, row.bu_id.trim()) : null;
        if (!row || !actor || !canWriteBu(actor.effective, row.bu_id.trim())) {
          throw appError('NOT_FOUND', 'Serial Number tidak ditemukan');
        }
        const by = actor.effective;
        const serialId = row.id.trim();
        if (await alreadyRecorded(env, serialId, sentAt)) return { recorded: false };
        const now = nextStamp(nowIso(env), row.updated_at);
        await env.DB.batch([
          updateSerialStmt(env.DB, {
            id: serialId,
            expectedUpdatedAt: row.updated_at,
            now,
            actorEmail: by.email,
            set: {},
          }),
          insertNextEventStmt(env.DB, {
            id: newId(),
            serialId,
            caseId: '',
            type: 'inject_updated',
            occurredOn: wibDateIso(Date.parse(data.inject.at)),
            now,
            actorId: by.userId ?? '',
            actorName: by.name,
            actorTeam: 'qc',
            message: '',
            changes: [],
            data: { ...data, ...savedByData(actor) },
            clientId: `inject:${serialId}:${new Date(sentAt).toISOString()}`,
          }),
        ]);
        return { recorded: true };
      },
      STALE_MESSAGE,
      5,
    );
  } catch (error) {
    // Kiriman yang sama sudah tercatat.
    if (
      error instanceof DbError &&
      error.kind === 'duplicate' &&
      baseIndexName(error.key ?? '') === 'serial_events_client_id'
    ) {
      return { recorded: false };
    }
    throw error;
  }
}
