import type { ArrivalSkuCheckDto } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { arrivalSkuCheckQueryOptions } from '../import-queries';

const EMPTY_RESULTS: ArrivalSkuCheckDto[] = [];

export interface UseSkuCheckResult {
  results: ArrivalSkuCheckDto[];
  refresh: () => void;
  isLoading: boolean;
  isFetching: boolean;
  error: unknown;
}

/**
 * Memeriksa daftar SKU unik terhadap Item milik Brand dan BU entry lewat `arrivals.checkSkus`.
 * Panggil `refresh()` setelah pemetaan/lepas/ganti nama/buat tipe agar daftar hasil terbarui dari server.
 */
export function useSkuCheck({
  brandId,
  buId,
  skus,
}: {
  brandId: string;
  buId: string;
  skus: string[];
}): UseSkuCheckResult {
  const query = useQuery(arrivalSkuCheckQueryOptions({ brandId, buId, skus }));
  const { refetch } = query;
  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  return {
    results: query.data ?? EMPTY_RESULTS,
    refresh,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
  };
}
