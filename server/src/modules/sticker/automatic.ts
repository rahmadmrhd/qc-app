import type { Env } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';
import {
  isEmptyItemFilter,
  itemPassesFilter,
  type MatchItem,
  parseItemFilter,
} from '@shared/item-match';

/** Stiker yang berlaku otomatis (jenis aturan `bu` dengan `applies_to_all_items`) untuk BU yang diberikan. */
export interface AutomaticSticker {
  id: string;
  name: string;
  alias: string;
  typeName: string;
}

/**
 * Stiker terbawa otomatis: aktif, hidup, tertaut ke salah satu BU yang diberikan, dan jenisnya bertanda
 * `applies_to_all_items`. Jenis yang tidak bertanda tetap hanya berlaku lewat penanda instruksi item.
 *
 * Jenis yang dibatasi tipe (`item_filter`, keputusan pemilik 2026-12-13) hanya menyumbang stiker bila `item` memenuhi
 * filternya; tanpa `item` jenis berfilter dilewati (gagal tertutup).
 */
export async function automaticStickersOf(
  env: Env,
  buIds: readonly string[],
  item?: MatchItem,
): Promise<AutomaticSticker[]> {
  if (buIds.length === 0) return [];
  const rows = await env.DB.prepare(
    `SELECT DISTINCT s.id, s.name, s.alias, t.name AS type_name, t.item_filter FROM stickers s JOIN sticker_types t ON t.id = s.type_id JOIN sticker_business_units sb ON sb.sticker_id = s.id WHERE t.rule = 'bu' AND t.applies_to_all_items = 1 AND s.status = 'active' AND sb.bu_id IN (${buIds.map(() => '?').join(', ')}) AND ${liveWhere('s')} AND ${liveWhere('t')} ORDER BY s.name, s.id`,
  )
    .bind(...buIds)
    .all<{ id: string; name: string; alias: string; type_name: string; item_filter: string }>();
  return rows.results
    .filter((row) => {
      const filter = parseItemFilter(row.item_filter);
      return isEmptyItemFilter(filter) || (item !== undefined && itemPassesFilter(item, filter));
    })
    .map((row) => ({
      id: row.id.trim(),
      name: row.name,
      alias: row.alias,
      typeName: row.type_name.trim(),
    }));
}

/**
 * Stiker jenis sistem yang terbawa otomatis oleh item: stiker versi TERBARU Manual Book dari konfigurasi QR item
 * (`items.manual_book_design_id`) dan stiker catatan Postel item (`items.postel_id`). Berlaku tanpa penanda.
 */
export async function groupStickersOf(env: Env, itemId: string): Promise<AutomaticSticker[]> {
  const rows = await env.DB.prepare(
    `SELECT s.id, s.name, s.alias, t.name AS type_name, t.system_kind FROM items i
     LEFT JOIN qr_designs dd ON dd.id = i.manual_book_design_id AND ${liveWhere('dd')}
     LEFT JOIN manual_book_versions mv ON mv.design_id = dd.id AND mv.version = (SELECT MAX(v.version) FROM manual_book_versions v WHERE v.design_id = dd.id)
     LEFT JOIN postels p ON p.id = i.postel_id AND ${liveWhere('p')}
     JOIN stickers s ON s.id = COALESCE(mv.sticker_id, p.sticker_id) AND ${liveWhere('s')} AND s.status = 'active'
     JOIN sticker_types t ON t.id = s.type_id AND ${liveWhere('t')}
     WHERE i.id = ? AND ${liveWhere('i')} AND t.rule = 'group' AND (t.system_kind = 'manual_book' OR t.system_kind = 'postel')
       AND (mv.sticker_id IS NOT NULL OR p.sticker_id IS NOT NULL)`,
  )
    .bind(itemId)
    .all<{ id: string; name: string; alias: string; type_name: string }>();
  return rows.results.map((row) => ({
    id: row.id.trim(),
    name: row.name,
    alias: row.alias,
    typeName: row.type_name.trim(),
  }));
}
