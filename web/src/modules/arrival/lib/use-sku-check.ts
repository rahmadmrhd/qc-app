import type { ArrivalSkuCheckDto, ArrivalSkuMapEntry } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { arrivalSkuCheckQueryOptions } from '../import-queries';

const EMPTY_RESULTS: ArrivalSkuCheckDto[] = [];

export interface UseSkuCheckResult {
  results: ArrivalSkuCheckDto[];
  refresh: () => void;
  isLoading: boolean;
  isFetching: boolean;
  isPaused: boolean;
  error: unknown;
}

/**
 * Memeriksa daftar SKU unik terhadap Item milik Brand dan BU entry lewat `arrivals.checkSkus`,
 * termasuk pemetaan manual lokal (`skuMap`) yang berlaku selama sesi impor ini.
 * Panggil `refresh()` setelah ganti nama atau buat tipe agar daftar hasil terbarui dari server.
 */
export function useSkuCheck({
  brandId,
  buId,
  skus,
  skuMap,
}: {
  brandId: string;
  buId: string;
  skus: string[];
  skuMap?: readonly ArrivalSkuMapEntry[];
}): UseSkuCheckResult {
  const query = useQuery(
    arrivalSkuCheckQueryOptions({
      brandId,
      buId,
      skus,
      ...(skuMap && skuMap.length > 0 ? { skuMap: [...skuMap] } : {}),
    }),
  );
  const { refetch } = query;
  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  return {
    results: query.data ?? EMPTY_RESULTS,
    refresh,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isPaused: query.fetchStatus === 'paused',
    error: query.error,
  };
}
