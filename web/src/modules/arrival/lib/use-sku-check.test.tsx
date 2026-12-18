import type { ArrivalSkuCheckDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));

import { useSkuCheck } from './use-sku-check';

beforeEach(() => {
  apiMock.mockReset();
});

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe('useSkuCheck', () => {
  test('tidak memanggil server bila brandId atau buId kosong', () => {
    const { result } = renderHook(
      () => useSkuCheck({ brandId: '', buId: 'bu-1', skus: ['U-PoE'] }),
      { wrapper: makeWrapper() },
    );
    expect(result.current.results).toEqual([]);
    expect(apiMock).not.toHaveBeenCalled();
  });

  test('memanggil arrivals.checkSkus dan refresh memuat ulang dari server', async () => {
    const first: ArrivalSkuCheckDto[] = [
      {
        sku: 'U-PoE+',
        key: 'upoe+',
        status: 'missing',
        itemId: null,
        itemName: null,
        suggestions: [],
      },
    ];
    const second: ArrivalSkuCheckDto[] = [
      {
        sku: 'U-PoE+',
        key: 'upoe+',
        status: 'match',
        itemId: 'i1',
        itemName: 'U-PoE+',
        suggestions: [],
      },
    ];
    apiMock.mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    const { result } = renderHook(
      () => useSkuCheck({ brandId: 'b1', buId: 'bu-1', skus: ['U-PoE+'] }),
      { wrapper: makeWrapper() },
    );

    await waitFor(() => expect(result.current.results).toEqual(first));
    result.current.refresh();
    await waitFor(() => expect(result.current.results).toEqual(second));
    expect(apiMock).toHaveBeenCalledTimes(2);
  });
});
