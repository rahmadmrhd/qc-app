import type { Preparer } from '@server/core/db';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { buIdsWithLevel, formatBuLabel } from '@shared/business-units';
import type { SerialArrivalDto } from '@shared/contract';
import { normalizeSerial } from '@shared/serials';

const MAX_OTHERS = 10;

export interface SerialArrivalRow {
  entry_id: string;
  number: string;
  arrived_on: string;
  po_number: string;
  bu_id: string;
  bu_code: string | null;
  bu_name: string | null;
  brand_name: string | null;
  carton_id: string;
  sku: string;
  item_id: string;
  item_model: string | null;
}

const placeholders = (count: number): string => Array.from({ length: count }, () => '?').join(', ');

/**
 * Daftar entry Barang Masuk hidup dan aktif yang memuat salah satu nomor `serials`, terbaru dulu
 * (`arrived_on`, `created_at`, `id` menurun). Satu entry paling banyak muncul sekali (unit berpasangan yang kedua
 * nomornya ada di entry yang sama tidak menggandakan entry). Maksimal 1 + `MAX_OTHERS` (11) entry.
 */
export async function latestArrivalOfSerial(
  db: Preparer,
  serials: readonly string[],
): Promise<SerialArrivalRow[]> {
  const unique = [...new Set(serials.map(normalizeSerial).filter((serial) => serial !== ''))];
  const primary = unique[0];
  if (primary === undefined) return [];
  const rowLimit = (1 + MAX_OTHERS) * unique.length;
  const result = await db
    .prepare(
      `SELECT e.id AS entry_id, e.number, e.arrived_on, e.po_number, e.bu_id, bu.code AS bu_code, bu.name AS bu_name, b.name AS brand_name, r.carton_id, r.sku, r.item_id, i.model AS item_model FROM arrival_rows r JOIN arrival_entries e ON e.id = r.entry_id LEFT JOIN brands b ON b.id = e.brand_id LEFT JOIN business_units bu ON bu.id = e.bu_id LEFT JOIN items i ON i.id = r.item_id WHERE ${liveWhere('e')} AND e.status = 'active' AND r.serial IN (${placeholders(unique.length)}) ORDER BY e.arrived_on DESC, e.created_at DESC, e.id DESC, (r.serial = ?) DESC, r.seq ASC LIMIT ?`,
    )
    .bind(...unique, primary, rowLimit)
    .all<SerialArrivalRow>();
  const seen = new Set<string>();
  const deduped: SerialArrivalRow[] = [];
  for (const row of result.results) {
    const entryId = row.entry_id.trim();
    if (seen.has(entryId)) continue;
    seen.add(entryId);
    deduped.push(row);
    if (deduped.length >= 1 + MAX_OTHERS) break;
  }
  return deduped;
}

/** Membentuk `SerialArrivalDto` dari hasil `latestArrivalOfSerial`; `null` bila serial tak ada di entry mana pun. */
export function toSerialArrivalDto(
  rows: readonly SerialArrivalRow[],
  user: UserContext,
): SerialArrivalDto | null {
  const latest = rows[0];
  if (!latest) return null;
  const entryBuId = latest.bu_id.trim();
  const canOpen = buIdsWithLevel(user.businessUnits, 'arrival', 'view').includes(entryBuId);
  return {
    entryId: latest.entry_id.trim(),
    number: latest.number.trim(),
    arrivedOn: latest.arrived_on.trim(),
    poNumber: latest.po_number.trim(),
    brandName: (latest.brand_name ?? '').trim(),
    buLabel: formatBuLabel({ code: latest.bu_code, name: latest.bu_name }),
    cartonId: latest.carton_id.trim(),
    sku: latest.sku.trim(),
    itemId: latest.item_id.trim(),
    itemName: (latest.item_model ?? '').trim() || latest.sku.trim(),
    canOpen,
    others: rows.slice(1, 1 + MAX_OTHERS).map((entry) => ({
      entryId: entry.entry_id.trim(),
      number: entry.number.trim(),
      arrivedOn: entry.arrived_on.trim(),
      itemName: (entry.item_model ?? '').trim() || entry.sku.trim(),
    })),
  };
}

/** Muat keterangan Kedatangan untuk detail sebuah serial (memeriksa nomor 1 dan nomor 2 unit berpasangan). */
export async function loadSerialArrival(
  db: Preparer,
  user: UserContext,
  numbers: { serial: string; serial2?: string },
): Promise<SerialArrivalDto | null> {
  const list =
    numbers.serial2 !== undefined && numbers.serial2 !== ''
      ? [numbers.serial, numbers.serial2]
      : [numbers.serial];
  const rows = await latestArrivalOfSerial(db, list);
  return toSerialArrivalDto(rows, user);
}
