import type { Preparer } from '@server/core/db';
import { liveWhere } from '@server/core/soft-delete';
import { ARRIVAL_LIMITS, type ArrivalMismatch } from '@shared/arrival';
import { normalizeSerial } from '@shared/serials';

interface GateRow {
  serial: string;
  item_id: string;
  sku: string;
  carton_id: string;
  entry_number: string;
  item_model: string | null;
}

interface LatestRef {
  itemId: string;
  itemName: string;
  entryNumber: string;
  cartonId: string;
}

const placeholders = (count: number): string => Array.from({ length: count }, () => '?').join(', ');

/**
 * Gerbang tipe Barang Masuk: memeriksa daftar `{ serial, itemId }` terhadap rujukan entry hidup berstatus `active`
 * terbaru (urut `arrived_on`, lalu `created_at`, lalu `id`, menurun).
 *
 * Kunci peta = serial ternormalisasi; hanya serial yang rujukan terbarunya berbeda `itemId` yang dimasukkan.
 * Serial tanpa rujukan di entry aktif mana pun lolos. Masukan dipecah per 500 serial (`ARRIVAL_LIMITS.chunkRows`).
 */
export async function findArrivalMismatches(
  db: Preparer,
  checks: readonly { serial: string; itemId: string }[],
): Promise<Map<string, ArrivalMismatch>> {
  const normalized = checks
    .map((check) => ({ serial: normalizeSerial(check.serial), itemId: check.itemId.trim() }))
    .filter((check) => check.serial !== '');
  const mismatches = new Map<string, ArrivalMismatch>();
  if (normalized.length === 0) return mismatches;

  const uniqueSerials = [...new Set(normalized.map((check) => check.serial))];
  const latestBySerial = new Map<string, LatestRef>();

  for (let start = 0; start < uniqueSerials.length; start += ARRIVAL_LIMITS.chunkRows) {
    const slice = uniqueSerials.slice(start, start + ARRIVAL_LIMITS.chunkRows);
    const result = await db
      .prepare(
        `SELECT r.serial, r.item_id, r.sku, r.carton_id, e.number AS entry_number, i.model AS item_model FROM arrival_rows r JOIN arrival_entries e ON e.id = r.entry_id LEFT JOIN items i ON i.id = r.item_id AND ${liveWhere('i')} WHERE ${liveWhere('e')} AND e.status = 'active' AND r.serial IN (${placeholders(slice.length)}) ORDER BY e.arrived_on DESC, e.created_at DESC, e.id DESC`,
      )
      .bind(...slice)
      .all<GateRow>();
    for (const row of result.results) {
      if (latestBySerial.has(row.serial)) continue;
      latestBySerial.set(row.serial, {
        itemId: row.item_id.trim(),
        itemName: (row.item_model ?? '').trim() || row.sku.trim(),
        entryNumber: row.entry_number.trim(),
        cartonId: row.carton_id.trim(),
      });
    }
  }

  for (const check of normalized) {
    const ref = latestBySerial.get(check.serial);
    if (!ref || ref.itemId === check.itemId) continue;
    mismatches.set(check.serial, {
      itemName: ref.itemName,
      entryNumber: ref.entryNumber,
      cartonId: ref.cartonId,
    });
  }
  return mismatches;
}

/** Nama tipe (`items.model`) sebuah item hidup, atau `null` bila item tidak ada/terhapus. */
export async function itemModelOf(db: Preparer, itemId: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT model FROM items WHERE ${liveWhere()} AND id = ?`)
    .bind(itemId)
    .first<{ model: string }>();
  return row ? row.model.trim() : null;
}

/** Nama tipe (`items.model`) sebuah item termasuk yang terhapus, khusus untuk pesan gerbang tipe. */
export async function itemModelAny(db: Preparer, itemId: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT model FROM items WHERE id = ?')
    .bind(itemId)
    .first<{ model: string }>();
  return row ? row.model.trim() : null;
}

/**
 * Nama tipe item (termasuk yang terhapus, agar Cek ulang serial ber-Item terhapus tetap dijaga gerbang) sekaligus
 * penanda apakah item itu HIDUP dan tertaut ke salah satu BU tulis pemanggil (dipakai `SerialLookupMemo` di
 * `serial/service.ts` agar gerbang tidak membocorkan nama item BU lain atau item terhapus pada baris baru).
 */
export async function itemForArrivalGate(
  db: Preparer,
  itemId: string,
  writableBuIds: readonly string[],
): Promise<{ model: string; writable: boolean } | null> {
  if (writableBuIds.length === 0) {
    const model = await itemModelAny(db, itemId);
    return model === null ? null : { model, writable: false };
  }
  const row = await db
    .prepare(
      `SELECT i.model, (i.deleted_at = '' AND EXISTS (SELECT 1 FROM item_business_units l WHERE l.item_id = i.id AND l.bu_id IN (${placeholders(writableBuIds.length)}))) AS writable FROM items i WHERE i.id = ?`,
    )
    .bind(...writableBuIds, itemId)
    .first<{ model: string; writable: number | string }>();
  return row ? { model: row.model.trim(), writable: Number(row.writable) === 1 } : null;
}
