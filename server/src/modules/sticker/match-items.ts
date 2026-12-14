import type { Preparer } from '@server/core/db';
import { parseStrings } from '@server/modules/item/repo';
import type { MatchItem } from '@shared/item-match';

interface Row {
  id: string;
  brand_name: string | null;
  model: string;
  aliases: string;
  firmware: string;
}

/**
 * Data pencocokan aturan tipe (`shared/item-match.ts`) beberapa item menurut id. Item terhapus ikut dibaca (tampilan
 * instruksi item terhapus tetap diterjemahkan dengan aturan yang sama); id tak dikenal tak muncul di hasil.
 */
export async function loadMatchItems(
  db: Preparer,
  itemIds: readonly string[],
): Promise<Map<string, MatchItem>> {
  const result = new Map<string, MatchItem>();
  const ids = [...new Set(itemIds)];
  for (let at = 0; at < ids.length; at += 500) {
    const chunk = ids.slice(at, at + 500);
    const rows = await db
      .prepare(
        `SELECT i.id, b.name AS brand_name, i.model, i.aliases, i.firmware FROM items i LEFT JOIN brands b ON b.id = i.brand_id WHERE i.id IN (${chunk.map(() => '?').join(', ')})`,
      )
      .bind(...chunk)
      .all<Row>();
    for (const row of rows.results) {
      result.set(row.id.trim(), {
        brand: row.brand_name ?? '',
        model: row.model.trim(),
        aliases: parseStrings(row.aliases),
        firmware: row.firmware.trim(),
      });
    }
  }
  return result;
}
