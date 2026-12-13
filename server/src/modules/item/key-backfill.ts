import { DbError } from '@server/core/db';
import type { Env } from '@server/core/env';
import {
  aliasKeyList,
  aliasKeysOf,
  insertAliasKeyStmts,
  parseStrings,
} from '@server/modules/item/repo';
import { compactItemField } from '@shared/item-match';
import { itemKey } from '@shared/items';

interface KeyRow {
  id: string;
  model: string;
  key: string;
  aliases: string;
  alias_keys: string;
  firmware: string;
  model_compact: string;
  firmware_compact: string;
  deleted_at: string;
  brand_name: string | null;
}

export interface ItemKeyBackfillResult {
  /** Item yang kuncinya (merk+tipe atau nama lain) ditulis ulang. */
  updated: number;
  /** Item yang dilewati karena penulisannya gagal (mis. bentrok tak terduga); dicatat di log. */
  skipped: number;
}

/**
 * Pengisi idempoten kunci item setelah aturan kunci tipe berubah (keputusan pemilik 2026-12-13: `+` dan titik di antara
 * dua angka kini bermakna, `shared/items.ts` `normalizeModelKey`). Dijalankan tiap start server, tanpa migrasi SQL:
 * `items.key`, `items.alias_keys`, kolom rapat pencocok aturan stiker (`model_compact`, `firmware_compact`), dan (untuk item hidup) baris `item_alias_keys` dihitung ulang dari merk, tipe, dan
 * nama lain; hanya item yang nilainya BERUBAH yang ditulis, jadi putaran kedua tak menulis apa pun.
 *
 * Item terhapus ikut dihitung ulang (kunci uniknya `items_key_live` memuat `deleted_at`), tetapi `item_alias_keys`
 * milik item terhapus kosong (dibuang saat hapus, dipasang lagi saat pulihkan) sehingga tak disentuh. `updated_at` tidak
 * dinaikkan (bukan perubahan isi, jadi ETag/CAS formulir yang terbuka tetap berlaku). Kunci baru lebih halus daripada
 * yang lama, jadi tak ada bentrokan baru; bentrokan tak terduga hanya melewati item itu dan dicatat.
 */
export async function backfillItemKeys(env: Env): Promise<ItemKeyBackfillResult> {
  // Semua item (juga terhapus) dibaca sengaja: kunci item terhapus harus ikut mengikuti aturan baru.
  const rows = await env.DB.prepare(
    'SELECT i.id, i.model, i.`key`, i.aliases, i.alias_keys, i.firmware, i.model_compact, i.firmware_compact, i.deleted_at, b.name AS brand_name FROM items i LEFT JOIN brands b ON b.id = i.brand_id',
  ).all<KeyRow>();
  const result: ItemKeyBackfillResult = { updated: 0, skipped: 0 };
  for (const row of rows.results) {
    if (row.brand_name === null) continue;
    const aliases = parseStrings(row.aliases);
    const nextKey = itemKey(row.brand_name, row.model);
    const nextAliasKeys = aliasKeysOf(aliases);
    const nextModelCompact = compactItemField('model', row.model);
    const nextFirmwareCompact = compactItemField('firmware', row.firmware);
    if (
      nextKey === row.key &&
      nextAliasKeys === row.alias_keys &&
      nextModelCompact === row.model_compact &&
      nextFirmwareCompact === row.firmware_compact
    ) {
      continue;
    }
    const stmts = [
      env.DB.prepare(
        'UPDATE items SET `key` = ?, alias_keys = ?, model_compact = ?, firmware_compact = ? WHERE id = ? AND `key` = ?',
      ).bind(nextKey, nextAliasKeys, nextModelCompact, nextFirmwareCompact, row.id, row.key),
    ];
    if (row.deleted_at === '') {
      stmts.push(
        env.DB.prepare('DELETE FROM item_alias_keys WHERE item_id = ?').bind(row.id),
        ...insertAliasKeyStmts(env.DB, row.id, aliasKeyList(aliases)),
      );
    }
    try {
      await env.DB.batch(stmts);
      result.updated++;
    } catch (error) {
      // Satu item bermasalah tidak boleh menahan yang lain, apalagi menggagalkan start.
      if (error instanceof DbError && error.kind === 'duplicate') {
        console.warn(`Kunci item ${row.id} tidak ditulis ulang: bentrok dengan kunci lain`);
      } else {
        console.warn(`Kunci item ${row.id} tidak ditulis ulang:`, error);
      }
      result.skipped++;
    }
  }
  if (result.updated > 0 || result.skipped > 0) {
    console.log(
      `Kunci item dihitung ulang: ${result.updated} diperbarui, ${result.skipped} dilewati`,
    );
  }
  return result;
}
