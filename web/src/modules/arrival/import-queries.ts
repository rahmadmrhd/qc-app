import { skuKeyOf } from '@shared/arrival';
import type {
  ArrivalDto,
  ArrivalItemOptionDto,
  ArrivalSkuCheckDto,
  ArrivalSkuMapEntry,
  CheckArrivalSkusInput,
} from '@shared/contract';
import { type QueryClient, queryOptions } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { markStale } from '@/lib/query-cache';
import { serialKeys } from '@/modules/serial/keys';
import { arrivalKeys } from './keys';

/** Batas SKU per permintaan `arrivals.checkSkus` di server (Task 3). */
const SKU_CHECK_BATCH_MAX = 500;
/** Batas `ids` per permintaan `arrivals.itemOptions` di server (`ListArrivalItemOptionsInput`). */
const ITEM_OPTIONS_IDS_BATCH_MAX = 20;

/** Sidik kanonis daftar `skuMap` agar urutan entri tidak menggandakan kunci cache atau memicu reset palsu. */
export function serializeSkuMap(skuMap?: readonly ArrivalSkuMapEntry[]): string {
  if (!skuMap || skuMap.length === 0) return '';
  return [...skuMap]
    .map((entry) => `${skuKeyOf(entry.sku)}=${entry.itemId}`)
    .sort()
    .join('\x1f');
}

export const arrivalImportKeys = {
  skuCheckRoot: [...arrivalKeys.all, 'sku-check'] as const,
  skuCheck: (
    brandId: string,
    buId: string,
    skus: readonly string[],
    skuMap?: readonly ArrivalSkuMapEntry[],
  ) =>
    [
      ...arrivalKeys.all,
      'sku-check',
      brandId,
      buId,
      skus.join('\x1f'),
      serializeSkuMap(skuMap),
    ] as const,
  itemSearch: (brandId: string, buId: string, query: string) =>
    [...arrivalKeys.all, 'item-search', brandId, buId, query] as const,
  warnItems: (brandId: string, buId: string, itemIds: readonly string[]) =>
    [...arrivalKeys.all, 'warn-items', brandId, buId, itemIds.join(',')] as const,
};

function filterSkuMapForSkus(
  skus: readonly string[],
  skuMap?: readonly ArrivalSkuMapEntry[],
): ArrivalSkuMapEntry[] {
  if (!skuMap || skuMap.length === 0) return [];
  const wanted = new Set(skus.map((sku) => skuKeyOf(sku)));
  const out: ArrivalSkuMapEntry[] = [];
  const seen = new Set<string>();
  for (const entry of skuMap) {
    const key = skuKeyOf(entry.sku);
    if (!wanted.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push({ sku: entry.sku, itemId: entry.itemId });
  }
  return out;
}

async function fetchSkuChecks(input: CheckArrivalSkusInput): Promise<ArrivalSkuCheckDto[]> {
  if (input.skus.length === 0) return [];
  if (input.skus.length <= SKU_CHECK_BATCH_MAX) {
    const batchMap = filterSkuMapForSkus(input.skus, input.skuMap);
    return api('arrivals.checkSkus', {
      brandId: input.brandId,
      buId: input.buId,
      skus: input.skus,
      ...(batchMap.length > 0 ? { skuMap: batchMap } : {}),
    });
  }
  const combined: ArrivalSkuCheckDto[] = [];
  for (let offset = 0; offset < input.skus.length; offset += SKU_CHECK_BATCH_MAX) {
    const batch = input.skus.slice(offset, offset + SKU_CHECK_BATCH_MAX);
    const batchMap = filterSkuMapForSkus(batch, input.skuMap);
    const part = await api('arrivals.checkSkus', {
      brandId: input.brandId,
      buId: input.buId,
      skus: batch,
      ...(batchMap.length > 0 ? { skuMap: batchMap } : {}),
    });
    combined.push(...part);
  }
  return combined;
}

/** Pemeriksaan daftar SKU unik terhadap Item milik Brand dan BU entry di server, termasuk `skuMap` lokal. */
export function arrivalSkuCheckQueryOptions(input: CheckArrivalSkusInput) {
  const queryKey = arrivalImportKeys.skuCheck(input.brandId, input.buId, input.skus, input.skuMap);
  // Kunci tanpa bagian pemetaan.
  const scope = (key: readonly unknown[]) => JSON.stringify(key.slice(0, -1));
  return queryOptions({
    queryKey,
    queryFn: () => fetchSkuChecks(input),
    // Hanya pemetaan yang berubah: hasil lama tetap tampil (posisi scroll bertahan), `isFetching` menahan Simpan.
    placeholderData: (previous, previousQuery) =>
      previousQuery && scope(previousQuery.queryKey) === scope(queryKey) ? previous : undefined,
    enabled: input.brandId !== '' && input.buId !== '' && input.skus.length > 0,
    staleTime: 0,
    retry: false,
  });
}

/** Pencarian Item hidup (aktif dan nonaktif) milik Brand dan BU tertentu lewat `arrivals.itemOptions` (tanpa butuh `item: view`). */
export function arrivalMapItemSearchQueryOptions(brandId: string, buId: string, query: string) {
  const trimmed = query.trim();
  return queryOptions({
    queryKey: arrivalImportKeys.itemSearch(brandId, buId, trimmed),
    queryFn: () =>
      api('arrivals.itemOptions', {
        brandId,
        buId,
        ...(trimmed !== '' ? { query: trimmed } : {}),
      }),
    enabled: brandId !== '' && buId !== '',
    staleTime: 10_000,
  });
}

export type WarnItemSummary = ArrivalItemOptionDto;

async function fetchWarnItemSummaries(
  brandId: string,
  buId: string,
  itemIds: readonly string[],
): Promise<Record<string, WarnItemSummary>> {
  const result: Record<string, WarnItemSummary> = {};
  if (itemIds.length === 0) return result;

  for (let offset = 0; offset < itemIds.length; offset += ITEM_OPTIONS_IDS_BATCH_MAX) {
    const batch = itemIds.slice(offset, offset + ITEM_OPTIONS_IDS_BATCH_MAX);
    const page = await api('arrivals.itemOptions', {
      brandId,
      buId,
      ids: batch,
    });
    for (const item of page.items) {
      result[item.id] = item;
    }
  }

  return result;
}

/**
 * Memuat ringkasan tiap Item berstatus `warn` lewat `arrivals.itemOptions` (`ids` maks. 20 per panggilan)
 * untuk memastikan hak `item: edit` pada SEMUA BU Item sebelum mengaktifkan tombol "Samakan nama" (spek §5.2).
 */
export function arrivalWarnItemsQueryOptions(
  brandId: string,
  buId: string,
  itemIds: readonly string[],
) {
  return queryOptions({
    queryKey: arrivalImportKeys.warnItems(brandId, buId, itemIds),
    queryFn: () => fetchWarnItemSummaries(brandId, buId, itemIds),
    enabled: brandId !== '' && buId !== '' && itemIds.length > 0,
    staleTime: 10_000,
    retry: false,
  });
}

/** Pasang hasil entry baru ke cache detail dan tandai daftar Barang Masuk + serial sebagai basi. */
export function applyImportedArrivalToCache(queryClient: QueryClient, entry: ArrivalDto): void {
  queryClient.setQueryData(arrivalKeys.one(entry.id), entry);
  markStale(queryClient, arrivalKeys.listRoot, arrivalKeys.serialsRoot, serialKeys.all);
}
