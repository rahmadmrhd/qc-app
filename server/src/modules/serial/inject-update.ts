import { runCas } from '@server/core/cas';
import { DbError } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { baseIndexName } from '@server/core/index-names';
import type { UserContext } from '@server/modules/access/context';
import type { UpdateSerialInjectInput, UpdateSerialInjectOutput } from '@shared/contract';
import { wibDateIso } from '@shared/postel';
import { readSerialInject } from '@shared/serials';
import { canWriteBu } from './access';
import { insertNextEventStmt, loadSerialRowByNumber, updateSerialStmt } from './repo';
import { nextStamp, STALE_MESSAGE } from './service';

/** Jam PC desktop boleh mendahului server sejauh ini sebelum waktunya dijepit. */
const AT_SKEW_MS = 5 * 60_000;

/** Waktu (ms) hasil inject TERBARU di riwayat serial; `-Infinity` bila belum ada. */
async function latestInjectAt(env: Env, serialId: string): Promise<number> {
  const rows = await env.DB.prepare(
    'SELECT data_json FROM serial_events WHERE serial_id = ? AND LOCATE(\'"inject"\', data_json) > 0',
  )
    .bind(serialId)
    .all<{ data_json: string }>();
  let latest = Number.NEGATIVE_INFINITY;
  for (const row of rows.results) {
    const inject = readSerialInject((JSON.parse(row.data_json) as { inject?: unknown }).inject);
    if (inject) latest = Math.max(latest, Date.parse(inject.at));
  }
  return latest;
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
  const serverNow = nowOf(env);
  const at = new Date(sentAt > serverNow + AT_SKEW_MS ? serverNow : sentAt).toISOString();
  try {
    return await runCas(
      async () => {
        const row = await loadSerialRowByNumber(env.DB, input.serial);
        if (!row || !canWriteBu(user, row.bu_id.trim())) {
          throw appError('NOT_FOUND', 'Serial Number tidak ditemukan');
        }
        const serialId = row.id.trim();
        if (sentAt <= (await latestInjectAt(env, serialId))) return { recorded: false };
        const now = nextStamp(nowIso(env), row.updated_at);
        await env.DB.batch([
          updateSerialStmt(env.DB, {
            id: serialId,
            expectedUpdatedAt: row.updated_at,
            now,
            actorEmail: user.email,
            set: {},
          }),
          insertNextEventStmt(env.DB, {
            id: newId(),
            serialId,
            caseId: '',
            type: 'inject_updated',
            occurredOn: wibDateIso(Date.parse(at)),
            now,
            actorId: user.userId ?? '',
            actorName: user.name,
            actorTeam: 'qc',
            message: '',
            changes: [],
            data: { inject: { ...input.inject, at } },
            clientId: `inject:${serialId}:${new Date(sentAt).toISOString()}`,
          }),
        ]);
        return { recorded: true };
      },
      STALE_MESSAGE,
      5,
    );
  } catch (error) {
    // Waktu kiriman yang sama sudah tercatat (waktunya dijepit, jadi perbandingan di atas tak mengenalinya).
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
