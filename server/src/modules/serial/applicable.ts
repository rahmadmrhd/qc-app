import type { Env } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';
import { automaticStickersOf, groupStickersOf } from '@server/modules/sticker/automatic';
import { loadItemInstructions, loadItemNeeds } from '@server/modules/sticker/instruction-repo';
import { buildItemInstructions } from '@server/modules/sticker/instruction-service';
import { loadMatchItems } from '@server/modules/sticker/match-items';
import type { ApplicableStickerDto } from '@shared/contract';
import { SERIAL_LIMITS } from '@shared/serials';

/**
 * Stiker yang berlaku bagi `itemId` pada BU `buId`: gabungan stiker hasil terjemahan semua penanda foto DAN stiker
 * tanpa foto item (`resolved`), memakai SATU definisi yang sama dengan tampilan detail item (`buildItemInstructions` ->
 * `stickersForType`) dengan BU item = BU serial. Stiker nonaktif dibuang; tanpa duplikat; urut nama lalu id.
 */
export async function applicableStickersOf(
  env: Env,
  itemId: string,
  buId: string,
): Promise<ApplicableStickerDto[]> {
  const photos = (await loadItemInstructions(env.DB, [itemId])).get(itemId) ?? [];
  const needs = (await loadItemNeeds(env.DB, [itemId])).get(itemId) ?? [];
  const views = await buildItemInstructions(env, itemId, [buId], photos, needs);
  const resolved = new Map<string, { id: string; name: string; alias: string }>();
  for (const target of [...views.photos.flatMap((photo) => photo.marks), ...views.needs]) {
    for (const sticker of target.resolved) {
      if (sticker.inactive || resolved.has(sticker.id)) continue;
      resolved.set(sticker.id, { id: sticker.id, name: sticker.name, alias: sticker.alias });
    }
  }
  // Stiker terbawa otomatis (jenis `bu` dengan `applies_to_all_items`) untuk BU serial; tanpa penanda pun berlaku.
  for (const sticker of [
    ...(await automaticStickersOf(
      env,
      [buId],
      (await loadMatchItems(env.DB, [itemId])).get(itemId),
    )),
    ...(await groupStickersOf(env, itemId)),
  ]) {
    if (!resolved.has(sticker.id)) {
      resolved.set(sticker.id, { id: sticker.id, name: sticker.name, alias: sticker.alias });
    }
  }
  if (resolved.size === 0) return [];
  const ids = [...resolved.keys()];
  const rows = await env.DB.prepare(
    `SELECT s.id, t.name AS type_name FROM stickers s JOIN sticker_types t ON t.id = s.type_id WHERE s.id IN (${ids.map(() => '?').join(', ')}) AND ${liveWhere('s')}`,
  )
    .bind(...ids)
    .all<{ id: string; type_name: string }>();
  const typeName = new Map(rows.results.map((row) => [row.id, row.type_name]));
  return [...resolved.values()]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1))
    .map((sticker) => ({
      id: sticker.id,
      name: sticker.name,
      alias: sticker.alias,
      typeName: typeName.get(sticker.id) ?? '',
      defaultQty: Math.min(1, SERIAL_LIMITS.stickerQtyMax),
    }));
}
