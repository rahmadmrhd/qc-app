import type { Env } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { canActOnAllBus } from '@shared/business-units';
import type {
  ArrivalItemOptionDto,
  ArrivalItemOptionsPageDto,
  ListArrivalItemOptionsInput,
} from '@shared/contract';
import { normalizeModelKey } from '@shared/items';
import { assertArrivalBu } from './access';
import { placeholders } from './repo';
import { ARRIVAL_ITEM_OPTIONS_DEFAULT_LIMIT } from './validate';

interface ItemOptionRow {
  id: string;
  model: string;
  brand_name: string | null;
  status: string;
  key: string;
}

/**
 * Daftar ringkas item hidup (aktif maupun nonaktif) milik Brand + BU entry untuk pemilih pemetaan SKU
 * Barang Masuk (`arrivals.itemOptions`). Hanya mengembalikan item pada BU yang boleh diedit pemanggil
 * (`arrival: edit`); BU di luar hak ditolak `NOT_FOUND` seragam lewat `assertArrivalBu`.
 */
export async function listArrivalItemOptions(
  env: Env,
  user: UserContext,
  input: ListArrivalItemOptionsInput,
): Promise<ArrivalItemOptionsPageDto> {
  assertArrivalBu(user, input.buId, 'edit');

  const where: string[] = [
    'i.brand_id = ?',
    'EXISTS (SELECT 1 FROM item_business_units l WHERE l.item_id = i.id AND l.bu_id = ?)',
  ];
  const binds: unknown[] = [input.brandId, input.buId];
  const byIds = input.ids !== undefined;

  if (byIds) {
    const ids = input.ids ?? [];
    if (ids.length === 0) return { items: [], nextCursor: null };
    where.push(`i.id IN (${placeholders(ids.length)})`);
    binds.push(...ids);
  } else {
    const q = normalizeModelKey(input.query ?? '');
    if (q !== '') {
      where.push('(LOCATE(?, i.`key`) > 0 OR LOCATE(?, i.alias_keys) > 0)');
      binds.push(q, q);
    }
    if (input.cursor !== undefined && input.cursor !== '') {
      where.push('i.`key` > ?');
      binds.push(input.cursor);
    }
  }

  const limit = byIds
    ? (input.ids?.length ?? 0)
    : (input.limit ?? ARRIVAL_ITEM_OPTIONS_DEFAULT_LIMIT);
  const res = await env.DB.prepare(
    `SELECT i.id, i.model, b.name AS brand_name, i.status, i.\`key\` FROM items i LEFT JOIN brands b ON b.id = i.brand_id WHERE ${liveWhere('i')} AND ${where.join(' AND ')} ORDER BY i.\`key\` ASC, i.id ASC LIMIT ?`,
  )
    .bind(...binds, limit + 1)
    .all<ItemOptionRow>();

  const page = res.results.slice(0, limit);
  const last = page[page.length - 1];
  // `canEdit` dihitung server dengan aturan tulis item yang sama (level edit pada SEMUA BU item, BU terhapus diabaikan);
  // id BU lain tidak dikirim ke klien.
  const buIdsByItem = new Map<string, string[]>();
  if (page.length > 0) {
    const links = await env.DB.prepare(
      `SELECT l.item_id, l.bu_id FROM item_business_units l JOIN items i ON i.id = l.item_id WHERE ${liveWhere('i')} AND l.item_id IN (${placeholders(page.length)})`,
    )
      .bind(...page.map((row) => row.id))
      .all<{ item_id: string; bu_id: string }>();
    for (const link of links.results) {
      const list = buIdsByItem.get(link.item_id.trim()) ?? [];
      list.push(link.bu_id.trim());
      buIdsByItem.set(link.item_id.trim(), list);
    }
  }
  const items: ArrivalItemOptionDto[] = page.map((row) => ({
    id: row.id.trim(),
    model: row.model.trim(),
    brandName: (row.brand_name ?? '').trim(),
    active: row.status.trim() === 'active',
    canEdit: canActOnAllBus(
      user.businessUnits,
      'item',
      'edit',
      buIdsByItem.get(row.id.trim()) ?? [],
      user.deletedBuIds,
    ),
  }));

  return {
    items,
    nextCursor: !byIds && res.results.length > limit && last ? last.key : null,
  };
}
