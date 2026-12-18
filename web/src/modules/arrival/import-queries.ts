import type {
  ArrivalDto,
  ArrivalSkuCheckDto,
  CheckArrivalSkusInput,
  MapArrivalSkuInput,
  UnmapArrivalSkuInput,
} from '@shared/contract';
import { type QueryClient, queryOptions, useMutation } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { markStale } from '@/lib/query-cache';
import { serialKeys } from '@/modules/serial/keys';
import { arrivalKeys } from './keys';

/** Batas SKU per permintaan `arrivals.checkSkus` di server (Task 3). */
const SKU_CHECK_BATCH_MAX = 500;

export const arrivalImportKeys = {
  skuCheckRoot: [...arrivalKeys.all, 'sku-check'] as const,
  skuCheck: (brandId: string, buId: string, skus: readonly string[]) =>
    [...arrivalKeys.all, 'sku-check', brandId, buId, skus.join('\x1f')] as const,
  itemSearch: (brandId: string, buId: string, query: string) =>
    [...arrivalKeys.all, 'item-search', brandId, buId, query] as const,
};

async function fetchSkuChecks(input: CheckArrivalSkusInput): Promise<ArrivalSkuCheckDto[]> {
  if (input.skus.length === 0) return [];
  if (input.skus.length <= SKU_CHECK_BATCH_MAX) {
    return api('arrivals.checkSkus', input);
  }
  const combined: ArrivalSkuCheckDto[] = [];
  for (let offset = 0; offset < input.skus.length; offset += SKU_CHECK_BATCH_MAX) {
    const batch = input.skus.slice(offset, offset + SKU_CHECK_BATCH_MAX);
    const part = await api('arrivals.checkSkus', {
      brandId: input.brandId,
      buId: input.buId,
      skus: batch,
    });
    combined.push(...part);
  }
  return combined;
}

/** Pemeriksaan daftar SKU unik terhadap Item milik Brand dan BU entry di server. */
export function arrivalSkuCheckQueryOptions(input: CheckArrivalSkusInput) {
  return queryOptions({
    queryKey: arrivalImportKeys.skuCheck(input.brandId, input.buId, input.skus),
    queryFn: () => fetchSkuChecks(input),
    enabled: input.brandId !== '' && input.buId !== '' && input.skus.length > 0,
    staleTime: 0,
    retry: false,
  });
}

/** Pencarian Item hidup (aktif dan nonaktif) milik Brand dan BU tertentu untuk pemetaan manual SKU. */
export function arrivalMapItemSearchQueryOptions(brandId: string, buId: string, query: string) {
  const trimmed = query.trim();
  return queryOptions({
    queryKey: arrivalImportKeys.itemSearch(brandId, buId, trimmed),
    queryFn: () =>
      api('items.list', {
        brandIds: [brandId],
        buIds: [buId],
        ...(trimmed !== '' ? { query: trimmed } : {}),
      }),
    enabled: brandId !== '' && buId !== '',
    staleTime: 10_000,
  });
}

/** Memetakan satu SKU ke Item yang sudah ada (diingat per Brand di server). */
export function useMapArrivalSku() {
  return useMutation({
    mutationFn: (input: MapArrivalSkuInput) => api('arrivals.mapSku', input),
  });
}

/** Melepas pemetaan manual sebuah SKU pada Brand terkait. */
export function useUnmapArrivalSku() {
  return useMutation({
    mutationFn: (input: UnmapArrivalSkuInput) => api('arrivals.unmapSku', input),
  });
}

/** Pasang hasil entry baru ke cache detail dan tandai daftar Barang Masuk + serial sebagai basi. */
export function applyImportedArrivalToCache(queryClient: QueryClient, entry: ArrivalDto): void {
  queryClient.setQueryData(arrivalKeys.one(entry.id), entry);
  markStale(queryClient, arrivalKeys.listRoot, serialKeys.all);
}
