import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError } from '@server/core/errors';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { skuKeyOf, stripCountryCode } from '@shared/arrival';
import type {
  ArrivalSkuCheckDto,
  MapArrivalSkuInput,
  UnmapArrivalSkuInput,
} from '@shared/contract';
import { arrivalBuIds } from './access';

/**
 * Memetakan SKU vendor (setelah kode negara dibuang) ke Item hidup milik Brand yang sama, diingat per Brand
 * di `arrival_sku_map`. Butuh `arrival: edit` pada sedikitnya satu BU Item.
 */
export async function mapSku(
  env: Env,
  user: UserContext,
  input: MapArrivalSkuInput,
): Promise<ArrivalSkuCheckDto> {
  const editBus = arrivalBuIds(user, 'edit');
  if (editBus.length === 0) {
    throw appError('FORBIDDEN', 'Anda tidak memiliki akses untuk memetakan SKU');
  }
  const cleanSku = stripCountryCode(input.sku);
  const key = skuKeyOf(input.sku);
  if (key === '') {
    throw appError('VALIDATION', 'SKU tidak valid', { sku: 'SKU tidak valid' });
  }

  const item = await env.DB.prepare(
    `SELECT id, brand_id, model FROM items WHERE id = ? AND ${liveWhere()}`,
  )
    .bind(input.itemId)
    .first<{ id: string; brand_id: string; model: string }>();
  if (!item) {
    throw appError('VALIDATION', 'Item tidak ditemukan atau sudah terhapus', {
      itemId: 'Item tidak ditemukan atau sudah terhapus',
    });
  }
  if (item.brand_id.trim() !== input.brandId) {
    throw appError('VALIDATION', 'Item bukan milik Brand yang dipilih', {
      itemId: 'Item bukan milik Brand yang dipilih',
    });
  }

  const buRows = await env.DB.prepare(
    `SELECT l.bu_id FROM item_business_units l JOIN items i ON i.id = l.item_id AND ${liveWhere('i')} WHERE l.item_id = ?`,
  )
    .bind(item.id.trim())
    .all<{ bu_id: string }>();
  const allowed = buRows.results.some((row) => editBus.includes(row.bu_id.trim()));
  if (!allowed) {
    throw appError('FORBIDDEN', 'Anda tidak memiliki akses edit Barang Masuk pada BU Item ini');
  }

  const now = nowIso(env);
  await env.DB.prepare(
    'INSERT INTO arrival_sku_map (brand_id, sku_key, item_id, created_at, created_by) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE item_id = VALUES(item_id), created_at = VALUES(created_at), created_by = VALUES(created_by)',
  )
    .bind(input.brandId, key, item.id.trim(), now, user.email)
    .run();

  return {
    sku: cleanSku,
    key,
    status: 'mapped',
    itemId: item.id.trim(),
    itemName: item.model.trim(),
    suggestions: [],
  };
}

/** Melepas pemetaan SKU untuk Brand tertentu; idempoten bila belum ada. */
export async function unmapSku(
  env: Env,
  user: UserContext,
  input: UnmapArrivalSkuInput,
): Promise<void> {
  const editBus = arrivalBuIds(user, 'edit');
  if (editBus.length === 0) {
    throw appError('FORBIDDEN', 'Anda tidak memiliki akses untuk melepas pemetaan SKU');
  }
  const key = skuKeyOf(input.sku);
  if (key === '') {
    throw appError('VALIDATION', 'SKU tidak valid', { sku: 'SKU tidak valid' });
  }

  const existing = await env.DB.prepare(
    'SELECT item_id FROM arrival_sku_map WHERE brand_id = ? AND sku_key = ?',
  )
    .bind(input.brandId, key)
    .first<{ item_id: string }>();
  if (!existing) return;

  // Jika pemetaan menunjuk item hidup yang punya BU, pastikan pelaku punya `arrival: edit` pada minimal satu BU-nya.
  const buRows = await env.DB.prepare(
    `SELECT l.bu_id FROM item_business_units l JOIN items i ON i.id = l.item_id AND ${liveWhere('i')} WHERE l.item_id = ?`,
  )
    .bind(existing.item_id.trim())
    .all<{ bu_id: string }>();
  if (buRows.results.length > 0) {
    const allowed = buRows.results.some((row) => editBus.includes(row.bu_id.trim()));
    if (!allowed) {
      throw appError('FORBIDDEN', 'Anda tidak memiliki akses edit Barang Masuk pada BU Item ini');
    }
  }

  await env.DB.prepare('DELETE FROM arrival_sku_map WHERE brand_id = ? AND sku_key = ?')
    .bind(input.brandId, key)
    .run();
}
