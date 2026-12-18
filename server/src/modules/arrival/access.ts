import { appError } from '@server/core/errors';
import type { UserContext } from '@server/modules/access/context';
import { buIdsWithLevel } from '@shared/business-units';

export type ArrivalLevel = 'view' | 'edit';

/** BU yang memberi hak `arrival` (termasuk BU terhapus: BU terhapus tetap memberi hak seperti BU nonaktif). */
export function arrivalBuIds(user: UserContext, level: ArrivalLevel): string[] {
  return buIdsWithLevel(user.businessUnits, 'arrival', level);
}

/** Seperti `arrivalBuIds` tetapi tanpa BU terhapus: dipakai untuk pilihan/impor baru. */
export function arrivalLiveBuIds(user: UserContext, level: ArrivalLevel): string[] {
  const deleted = new Set(user.deletedBuIds);
  return arrivalBuIds(user, level).filter((id) => !deleted.has(id));
}

export function canArrival(user: UserContext, buId: string, level: ArrivalLevel): boolean {
  return arrivalBuIds(user, level).includes(buId);
}

/** BU di luar hak = `NOT_FOUND` seragam agar keberadaan entry tidak bocor. */
export function assertArrivalBu(
  user: UserContext,
  buId: string,
  level: ArrivalLevel,
  message = 'Entry Barang Masuk tidak ditemukan',
): void {
  if (!canArrival(user, buId, level)) throw appError('NOT_FOUND', message);
}
