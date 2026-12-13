import type { Env } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { visibleBuIds } from '@server/modules/item/access';
import { parseStrings } from '@server/modules/item/repo';
import type {
  StickerTypeAffectedDto,
  StickerTypeAffectedInput,
  StickerTypeAffectedItemDto,
} from '@shared/contract';
import {
  evaluateItemFilter,
  ITEM_FILTER_FIELD_LABEL,
  type ItemFilter,
  type MatchItem,
} from '@shared/item-match';

/** Batas baris yang dikirim ke pratinjau "Tipe terdampak". */
export const AFFECTED_LIST_MAX = 100;

/** Kuota minimal baris "dikecualikan" di daftar, agar efek pola exclude tetap terlihat saat yang lolos sangat banyak. */
export const AFFECTED_EXCLUDED_RESERVE = 20;

/** Batas pengaman jumlah item yang dibaca untuk satu pratinjau (katalog nyata jauh di bawahnya). */
const AFFECTED_ITEMS_READ_MAX = 50_000;

interface VisibleItem extends MatchItem {
  id: string;
}

interface ItemRow {
  id: string;
  brand_name: string | null;
  model: string;
  aliases: string;
  firmware: string;
}

/**
 * Item HIDUP yang beririsan dengan BU yang boleh dilihat `user` (aturan baca item yang sama dengan `items.list`),
 * urut menurut kunci. Pencocokan memakai `evaluateItemFilter` (satu definisi), jadi pratinjau selalu sama dengan
 * perilaku nyata aturan.
 */
async function loadVisibleItems(env: Env, user: UserContext): Promise<VisibleItem[]> {
  const visible = visibleBuIds(user);
  if (visible.length === 0) return [];
  const result = await env.DB.prepare(
    `SELECT i.id, b.name AS brand_name, i.model, i.aliases, i.firmware FROM items i LEFT JOIN brands b ON b.id = i.brand_id WHERE ${liveWhere('i')} AND EXISTS (SELECT 1 FROM item_business_units x WHERE x.item_id = i.id AND x.bu_id IN (${visible.map(() => '?').join(',')})) ORDER BY i.\`key\`, i.id LIMIT ${AFFECTED_ITEMS_READ_MAX}`,
  )
    .bind(...visible)
    .all<ItemRow>();
  return result.results.map((row) => ({
    id: row.id.trim(),
    brand: row.brand_name ?? '',
    model: row.model.trim(),
    aliases: parseStrings(row.aliases),
    firmware: row.firmware.trim(),
  }));
}

/**
 * Pratinjau item yang terdampak sebuah filter yang BELUM disimpan (`stickerTypes.affectedItems`): jumlah yang
 * memenuhi, yang dikecualikan oleh pola exclude, dan daftar maks. 100 baris (yang memenuhi lebih dulu). Hanya item yang
 * boleh dibaca pemanggil yang ikut (BU terlihat); tanpa BU terlihat hasilnya kosong.
 */
export async function stickerTypeAffectedItems(
  env: Env,
  input: StickerTypeAffectedInput,
  user: UserContext,
): Promise<StickerTypeAffectedDto> {
  const items = await loadVisibleItems(env, user);
  const matched: StickerTypeAffectedItemDto[] = [];
  const excluded: StickerTypeAffectedItemDto[] = [];
  let matchedCount = 0;
  let excludedCount = 0;
  for (const item of items) {
    const verdict = evaluateItemFilter(item, input.filter);
    if (verdict.pass) {
      matchedCount++;
      if (matched.length < AFFECTED_LIST_MAX) {
        matched.push({ id: item.id, brand: item.brand, model: item.model });
      }
    } else if (verdict.excludedBy) {
      excludedCount++;
      if (excluded.length < AFFECTED_LIST_MAX) {
        excluded.push({
          id: item.id,
          brand: item.brand,
          model: item.model,
          excludedBy: `${ITEM_FILTER_FIELD_LABEL[verdict.excludedBy.field]}: ${verdict.excludedBy.pattern}`,
        });
      }
    }
  }
  // Kuota: baris dikecualikan mendapat minimal `AFFECTED_EXCLUDED_RESERVE` (atau sisa ruang bila yang lolos sedikit);
  // sisanya untuk yang lolos. Total tetap maks. `AFFECTED_LIST_MAX`.
  const excludedShown = Math.min(
    excluded.length,
    Math.max(AFFECTED_EXCLUDED_RESERVE, AFFECTED_LIST_MAX - matched.length),
  );
  const rows = [
    ...matched.slice(0, AFFECTED_LIST_MAX - excludedShown),
    ...excluded.slice(0, excludedShown),
  ];
  return {
    total: items.length,
    matched: matchedCount,
    excluded: excludedCount,
    items: rows,
    truncated: matchedCount + excludedCount > rows.length,
  };
}

/**
 * Jumlah item (yang terlihat `user`) yang memenuhi filter tiap jenis berbatas. Katalog dimuat SEKALI untuk semua jenis;
 * tanpa jenis berbatas tidak ada kueri.
 */
export async function restrictedItemCounts(
  env: Env,
  filters: ReadonlyMap<string, ItemFilter>,
  user: UserContext | undefined,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (filters.size === 0 || !user || visibleBuIds(user).length === 0) return counts;
  const items = await loadVisibleItems(env, user);
  for (const [typeId, filter] of filters) {
    counts.set(typeId, items.filter((item) => evaluateItemFilter(item, filter).pass).length);
  }
  return counts;
}
