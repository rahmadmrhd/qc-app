import type { Env } from '@server/core/env';
import type { UserContext } from '@server/modules/access/context';
import { loadSerialRowByNumber } from '@server/modules/serial/repo';
import { type ArrivalMismatch, arrivalMismatchMessage } from '@shared/arrival';
import { buIdsWithLevel } from '@shared/business-units';
import type { ArrivalSerialCheckDto, CheckArrivalSerialsInput } from '@shared/contract';
import { normalizeSerial } from '@shared/serials';
import { findArrivalMismatches, itemForArrivalGate } from './gate';

/**
 * Rute `arrivals.checkSerials` (baca-saja): gerbang tipe Barang Masuk untuk pratinjau di form Serial/Gudang.
 * Aturan pengungkapan sama dengan `SerialLookupMemo` (`serial/service.ts`): pesan (memuat nama tipe rujukan) hanya
 * bila Item dipilih boleh ditulis pemanggil, atau serial yang sudah ada memang bertipe itu; selain itu `ok: true`
 * (penegakan sebenarnya tetap di jalur simpan).
 */
export async function checkArrivalSerials(
  env: Env,
  user: UserContext,
  input: CheckArrivalSerialsInput,
): Promise<ArrivalSerialCheckDto[]> {
  const writable = [
    ...new Set([
      ...buIdsWithLevel(user.businessUnits, 'serial', 'edit'),
      ...buIdsWithLevel(user.businessUnits, 'serialwh', 'edit'),
    ]),
  ];
  // Satu panggilan per Item: peta hasil berkunci serial, jadi serial yang sama dengan Item berbeda harus dinilai terpisah.
  const byItem = new Map<string, string[]>();
  for (const entry of input.items) {
    const list = byItem.get(entry.itemId) ?? [];
    list.push(entry.serial);
    byItem.set(entry.itemId, list);
  }
  const mismatches = new Map<string, ArrivalMismatch>();
  for (const [itemId, serials] of byItem) {
    const found = await findArrivalMismatches(
      env.DB,
      serials.map((serial) => ({ serial, itemId })),
    );
    for (const [serial, mismatch] of found) mismatches.set(`${itemId}\u0000${serial}`, mismatch);
  }
  const itemCache = new Map<string, Promise<{ model: string; writable: boolean } | null>>();
  const itemOf = (itemId: string) => {
    let found = itemCache.get(itemId);
    if (!found) {
      found = itemForArrivalGate(env.DB, itemId, writable);
      itemCache.set(itemId, found);
    }
    return found;
  };

  const out: ArrivalSerialCheckDto[] = [];
  for (const entry of input.items) {
    const base = { serial: entry.serial, itemId: entry.itemId };
    const normalized = normalizeSerial(entry.serial);
    const mismatch = mismatches.get(`${entry.itemId}\u0000${normalized}`);
    if (!mismatch) {
      out.push({ ...base, ok: true });
      continue;
    }
    const item = await itemOf(entry.itemId);
    if (!item) {
      out.push({ ...base, ok: true });
      continue;
    }
    let allowed = item.writable;
    if (!allowed) {
      const existing = await loadSerialRowByNumber(env.DB, normalized);
      allowed = existing !== null && existing.item_id.trim() === entry.itemId;
    }
    out.push(
      allowed
        ? { ...base, ok: false, message: arrivalMismatchMessage(normalized, item.model, mismatch) }
        : { ...base, ok: true },
    );
  }
  return out;
}
