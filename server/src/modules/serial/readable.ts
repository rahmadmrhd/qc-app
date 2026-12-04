import type { Env } from '@server/core/env';
import { appError } from '@server/core/errors';
import type { UserContext } from '@server/modules/access/context';
import { canManageSerial, canReadSerial } from './access';
import { involvedBuIds } from './bu-history';
import { loadSerialRowAny, type SerialRow } from './repo';

const NOT_FOUND_MESSAGE = 'Serial Number tidak ditemukan';

/**
 * Pemeriksaan hak baca BU (BU saat ini atau BU di riwayat) tanpa menolak serial terhapus. `hideDeletion` = serial
 * terhapus dan pengguna bukan pemegang hak Pulihkan (`serial: manage` pada semua BU riwayat; soft delete §4.2). Dipakai
 * langsung HANYA untuk jawaban sesudah tulisan pengguna sendiri; pembacaan memakai `loadReadableSerialRow`.
 */
export async function loadSerialRowForReply(
  env: Env,
  user: UserContext,
  id: string,
): Promise<{ row: SerialRow; hideDeletion: boolean }> {
  const row = await loadSerialRowAny(env.DB, id);
  if (!row) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  if (!(await canReadSerial(env.DB, user, row.id.trim(), row.bu_id.trim()))) {
    throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  }
  const hideDeletion =
    row.deleted_at !== '' && !canManageSerial(user, await involvedBuIds(env.DB, row.id.trim()));
  return { row, hideDeletion };
}

/**
 * Serial yang boleh DIBACA pengguna, hidup atau terhapus: BU saat ini atau BU di riwayat harus terbaca; serial TERHAPUS
 * hanya terbaca pemegang hak Pulihkan. Selain itu seragam `NOT_FOUND`, tanpa membedakan "tak ada", "di luar hak", dan
 * "terhapus".
 */
export async function loadReadableSerialRow(
  env: Env,
  user: UserContext,
  id: string,
): Promise<SerialRow> {
  const { row, hideDeletion } = await loadSerialRowForReply(env, user, id);
  if (hideDeletion) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  return row;
}
