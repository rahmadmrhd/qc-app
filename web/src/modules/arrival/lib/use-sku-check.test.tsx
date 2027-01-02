import type { ArrivalSkuCheckDto } from '@shared/contract';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));

import { useSkuCheck } from './use-sku-check';

beforeEach(() => {
  apiMock.mockReset();
  onlineManager.setOnline(true);
});

afterEach(() => {
  onlineManager.setOnline(true);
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

  test('meneruskan skuMap lokal ke arrivals.checkSkus dan memuat ulang bila skuMap berubah', async () => {
    const missing: ArrivalSkuCheckDto[] = [
      {
        sku: 'U-PoE+',
        key: 'upoe+',
        status: 'missing',
        itemId: null,
        itemName: null,
        suggestions: [{ itemId: 'i1', name: 'U-PoE' }],
      },
    ];
    const mapped: ArrivalSkuCheckDto[] = [
      {
        sku: 'U-PoE+',
        key: 'upoe+',
        status: 'mapped',
        itemId: 'i1',
        itemName: 'U-PoE',
        suggestions: [],
      },
    ];
    apiMock.mockResolvedValueOnce(missing).mockResolvedValueOnce(mapped);

    const { result, rerender } = renderHook(
      ({ skuMap }: { skuMap: Array<{ sku: string; itemId: string }> }) =>
        useSkuCheck({ brandId: 'b1', buId: 'bu-1', skus: ['U-PoE+'], skuMap }),
      {
        initialProps: { skuMap: [] as Array<{ sku: string; itemId: string }> },
        wrapper: makeWrapper(),
      },
    );

    await waitFor(() => expect(result.current.results).toEqual(missing));
    expect(apiMock).toHaveBeenNthCalledWith(1, 'arrivals.checkSkus', {
      brandId: 'b1',
      buId: 'bu-1',
      skus: ['U-PoE+'],
    });

    rerender({ skuMap: [{ sku: 'U-PoE+', itemId: 'i1' }] });
    await waitFor(() => expect(result.current.results).toEqual(mapped));
    expect(apiMock).toHaveBeenNthCalledWith(2, 'arrivals.checkSkus', {
      brandId: 'b1',
      buId: 'bu-1',
      skus: ['U-PoE+'],
      skuMap: [{ sku: 'U-PoE+', itemId: 'i1' }],
    });
  });

  test('mengekspor isPaused = true saat offline (fetchStatus === paused) dan false saat online', async () => {
    onlineManager.setOnline(false);
    const { result } = renderHook(
      () => useSkuCheck({ brandId: 'b1', buId: 'bu-1', skus: ['U-PoE+'] }),
      { wrapper: makeWrapper() },
    );

    expect(result.current.isPaused).toBe(true);
    expect(apiMock).not.toHaveBeenCalled();

    apiMock.mockResolvedValueOnce([]);
    act(() => {
      onlineManager.setOnline(true);
    });
    await waitFor(() => expect(result.current.isPaused).toBe(false));
  });

  test('hasil lama bertahan saat hanya pemetaan berubah, tidak saat daftar SKU berubah', async () => {
    const first = [
      { sku: 'A', key: 'a', status: 'missing', itemId: null, itemName: null, suggestions: [] },
    ];
    apiMock.mockResolvedValueOnce(first).mockReturnValue(new Promise(() => {}));
    const { result, rerender } = renderHook(
      (props: { skus: string[]; skuMap: { sku: string; itemId: string }[] }) =>
        useSkuCheck({ brandId: 'b1', buId: 'bu-1', ...props }),
      {
        wrapper: makeWrapper(),
        initialProps: { skus: ['A'], skuMap: [] as { sku: string; itemId: string }[] },
      },
    );
    await waitFor(() => expect(result.current.results).toEqual(first));

    rerender({ skus: ['A'], skuMap: [{ sku: 'A', itemId: 'i1' }] });
    expect(result.current.results).toEqual(first);
    expect(result.current.isLoading).toBe(false);
    // Simpan dan pembuangan pemetaan bergantung pada tanda ini.
    expect(result.current.isFetching).toBe(true);

    rerender({ skus: ['B'], skuMap: [] });
    expect(result.current.results).toEqual([]);
    expect(result.current.isLoading).toBe(true);
  });
});
