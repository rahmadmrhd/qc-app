import type { Env } from '@server/core/env';
import { appError } from '@server/core/errors';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { skuKeyOf, stripCountryCode } from '@shared/arrival';
import type {
  ArrivalSkuCheckDto,
  ArrivalSkuMapEntry,
  CheckArrivalSkusInput,
} from '@shared/contract';
import { normalizeModelKey } from '@shared/items';
import { editDistance } from '@shared/suggest';
import { assertArrivalBu } from './access';

const SUGGESTION_MAX = 5;

export interface CandidateItem {
  id: string;
  model: string;
  key: string;
  compact: string;
  boxSize: number;
}

export const compactOf = (key: string): string => key.replace(/\s+/g, '');

function sharedPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;
  return i;
}

/**
 * Saran tipe mirip (maks. 5) dari daftar Item hidup milik Brand dan BU entry:
 * kemiripan berdasar kunci tanpa pemisah (jarak edit kecil atau awalan sama).
 */
export function suggestItems(
  skuKey: string,
  candidates: readonly CandidateItem[],
): Array<{ itemId: string; name: string }> {
  const skuCompact = compactOf(skuKey);
  if (skuCompact === '') return [];
  const scored: Array<{ item: CandidateItem; rank: number; distance: number }> = [];
  for (const item of candidates) {
    if (item.compact === '') continue;
    const maxLen = Math.max(skuCompact.length, item.compact.length);
    const minLen = Math.min(skuCompact.length, item.compact.length);
    const maxDist = Math.min(4, Math.max(2, Math.floor(maxLen * 0.35)));
    const distance = editDistance(skuCompact, item.compact, maxDist);
    const prefix =
      minLen >= 3 && (item.compact.startsWith(skuCompact) || skuCompact.startsWith(item.compact));
    const common = sharedPrefixLength(skuCompact, item.compact);
    const strongCommon = minLen >= 4 && common >= Math.max(4, Math.ceil(minLen * 0.6));
    if (distance <= maxDist) {
      // Jarak edit kecil (semakin kecil semakin atas); awalan sama jadi pemecah seri.
      scored.push({ item, rank: prefix ? 0 : 1, distance });
    } else if (prefix) {
      scored.push({ item, rank: 2, distance: Math.abs(item.compact.length - skuCompact.length) });
    } else if (strongCommon) {
      scored.push({ item, rank: 3, distance: maxLen - common });
    }
  }
  scored.sort(
    (a, b) =>
      a.rank - b.rank || a.distance - b.distance || a.item.model.localeCompare(b.item.model),
  );
  return scored.slice(0, SUGGESTION_MAX).map(({ item }) => ({
    itemId: item.id,
    name: item.model,
  }));
}

/**
 * Satu-satunya penentu `item_id` dari SKU (dipakai `arrivals.checkSkus` DAN `arrivals.importRows`, spek §5.3 +
 * keputusan pemilik 2026-12-18). Urutan hasil mengikuti kemunculan pertama di `skus`; SKU duplikat setelah kode
 * negara dibuang dan dinormalisasi digabung (`key` unik).
 *
 * Urutan penentuan:
 * (1) cocok otomatis lewat kunci `model` (`match`/`warn`) atau alias (`item_alias_keys`, `match`) Item hidup
 *     milik Brand & BU entry (nonaktif ikut); cocok otomatis SELALU menang atas `skuMap`;
 * (2) pemetaan manual sementara `skuMap` (status `mapped`), dengan tiap `itemId` divalidasi hidup, milik Brand
 *     entry, dan terhubung ke BU entry (galat generik `VALIDATION` "Tipe tidak ditemukan" bila tidak sah);
 * (3) `missing` + saran tipe mirip maks. 5.
 */
export async function resolveSkus(
  env: Env,
  input: {
    brandId: string;
    buId: string;
    skus: readonly string[];
    skuMap?: readonly ArrivalSkuMapEntry[];
    /** Pemeriksaan (bukan simpan): pemetaan yang Itemnya sudah tidak valid dilewati (SKU jadi `missing`), bukan menggagalkan seluruh daftar. */
    skipInvalidMap?: boolean;
  },
): Promise<ArrivalSkuCheckDto[]> {
  const unique: Array<{ sku: string; key: string }> = [];
  const seenKeys = new Set<string>();
  for (const raw of input.skus) {
    const clean = stripCountryCode(raw);
    const key = skuKeyOf(raw);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    unique.push({ sku: clean, key });
  }
  const hasSkuMap = input.skuMap !== undefined && input.skuMap.length > 0;
  if (unique.length === 0 && !hasSkuMap) return [];

  const [itemsRes, aliasRes] = await Promise.all([
    env.DB.prepare(
      `SELECT i.id, i.model, i.box_size FROM items i WHERE ${liveWhere('i')} AND i.brand_id = ? AND EXISTS (SELECT 1 FROM item_business_units l WHERE l.item_id = i.id AND l.bu_id = ?)`,
    )
      .bind(input.brandId, input.buId)
      .all<{ id: string; model: string; box_size: number | string }>(),
    env.DB.prepare(
      `SELECT a.\`key\`, i.id, i.model, i.box_size FROM item_alias_keys a JOIN items i ON i.id = a.item_id AND ${liveWhere('i')} WHERE i.brand_id = ? AND EXISTS (SELECT 1 FROM item_business_units l WHERE l.item_id = i.id AND l.bu_id = ?)`,
    )
      .bind(input.brandId, input.buId)
      .all<{ key: string; id: string; model: string; box_size: number | string }>(),
  ]);

  const candidates: CandidateItem[] = itemsRes.results.map((row) => {
    const model = row.model.trim();
    const key = normalizeModelKey(model);
    return {
      id: row.id.trim(),
      model,
      key,
      compact: compactOf(key),
      boxSize: Number(row.box_size),
    };
  });

  const candidatesById = new Map<string, CandidateItem>();
  const byModelKey = new Map<string, CandidateItem>();
  for (const item of candidates) {
    candidatesById.set(item.id, item);
    if (item.key !== '' && !byModelKey.has(item.key)) byModelKey.set(item.key, item);
  }

  const byAliasKey = new Map<string, { id: string; model: string; boxSize: number }>();
  for (const row of aliasRes.results) {
    const key = row.key.trim();
    if (key !== '' && !byAliasKey.has(key)) {
      byAliasKey.set(key, {
        id: row.id.trim(),
        model: row.model.trim(),
        boxSize: Number(row.box_size),
      });
    }
  }

  const byMappedKey = new Map<string, { id: string; model: string; boxSize: number }>();
  const seenMapKeys = new Set<string>();
  if (input.skuMap) {
    for (const entry of input.skuMap) {
      const key = skuKeyOf(entry.sku);
      if (key === '' || seenMapKeys.has(key)) {
        throw appError('VALIDATION', 'Pemetaan SKU tidak valid', {
          skuMap: 'Pemetaan SKU tidak valid',
        });
      }
      seenMapKeys.add(key);
      // Cocok otomatis SELALU menang: pemetaan untuk kunci yang sudah cocok tak dipakai dan tak divalidasi,
      // sehingga pemetaan basi (Item dihapus setelah tipe bernama sama dibuat) tak menggagalkan penyimpanan.
      if (byModelKey.has(key) || byAliasKey.has(key)) continue;
      // Validasi seragam: item wajib hidup, milik Brand entry, dan terhubung ke BU entry (yang sudah lolos
      // `assertArrivalBu` edit pemanggil). Tidak membedakan FORBIDDEN agar keberadaan item lain tidak bocor.
      const target = candidatesById.get(entry.itemId.trim());
      if (!target) {
        if (input.skipInvalidMap) continue;
        throw appError('VALIDATION', 'Tipe tidak ditemukan', { skuMap: 'Tipe tidak ditemukan' });
      }
      byMappedKey.set(key, { id: target.id, model: target.model, boxSize: target.boxSize });
    }
  }

  return unique.map(({ sku, key }): ArrivalSkuCheckDto => {
    const byModel = byModelKey.get(key);
    if (byModel) {
      return {
        sku,
        key,
        status: byModel.model === sku ? 'match' : 'warn',
        itemId: byModel.id,
        itemName: byModel.model,
        itemBoxSize: byModel.boxSize,
        suggestions: [],
      };
    }

    const byAlias = byAliasKey.get(key);
    if (byAlias) {
      return {
        sku,
        key,
        status: 'match',
        itemId: byAlias.id,
        itemName: byAlias.model,
        itemBoxSize: byAlias.boxSize,
        suggestions: [],
      };
    }

    const mapped = byMappedKey.get(key);
    if (mapped) {
      return {
        sku,
        key,
        status: 'mapped',
        itemId: mapped.id,
        itemName: mapped.model,
        itemBoxSize: mapped.boxSize,
        suggestions: [],
      };
    }

    return {
      sku,
      key,
      status: 'missing',
      itemId: null,
      itemName: null,
      suggestions: suggestItems(key, candidates),
    };
  });
}

/** Rute `arrivals.checkSkus`: menegakkan `arrival: edit` pada BU entry sebelum membaca katalog Item. */
export async function checkArrivalSkus(
  env: Env,
  user: UserContext,
  input: CheckArrivalSkusInput,
): Promise<ArrivalSkuCheckDto[]> {
  assertArrivalBu(user, input.buId, 'edit');
  return resolveSkus(env, { ...input, skipInvalidMap: true });
}
