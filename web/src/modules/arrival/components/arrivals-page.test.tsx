import type { ArrivalsPageDto, BrandDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));
vi.mock('@/hooks/use-stack-navigation', () => ({
  useStackNavigation: () => ({ push: vi.fn(), replace: vi.fn(), pop: vi.fn() }),
}));
vi.mock('@/hooks/use-is-desktop', () => ({ useIsDesktop: () => true }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

import { meQueryKey } from '@/modules/auth/queries';
import { makeMe } from '@/test/make-me';
import { ArrivalsPage } from './arrivals-page';

const brands: BrandDto[] = [
  {
    id: 'b1',
    name: 'Ubiquiti',
    status: 'active',
    itemCount: 5,
    updatedAt: '',
    businessUnitIds: ['bu-a'],
  },
];

const emptyPage: ArrivalsPageDto = { items: [], nextCursor: null };

beforeEach(() => {
  apiMock.mockReset();
});

describe('ArrivalsPage', () => {
  test('pengguna hanya arrival:view (tanpa item:view) tetap memuat brands.list untuk chip filter Brand', async () => {
    const called: string[] = [];
    apiMock.mockImplementation(async (id: string) => {
      called.push(id);
      if (id === 'brands.list') return brands;
      if (id === 'arrivals.list') return emptyPage;
      throw new Error(`unexpected api: ${id}`);
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(
      meQueryKey,
      makeMe({
        itemLevel: 'none',
        permissions: { arrival: 'view' },
        businessUnits: [
          {
            id: 'bu-a',
            code: 'UNF',
            name: 'Ubiquiti',
            status: 'active',
            permissions: {
              item: 'none',
              serial: 'none',
              serialservice: 'none',
              serialwh: 'none',
              arrival: 'view',
            },
          },
        ],
      }),
    );

    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <ArrivalsPage search={{}} onSearchChange={vi.fn()} />
        </QueryClientProvider>,
      );
    });

    await waitFor(() => expect(called).toContain('brands.list'));
    expect(await screen.findByRole('button', { name: /Brand/i })).toBeInTheDocument();
  });

  test('tampilan Per Serial memanggil arrivals.serials dengan groupBy dan mengelompokkan menurut urutan pilihan', async () => {
    const serialCalls: unknown[] = [];
    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'arrivals.serials') {
        serialCalls.push(input);
        return {
          items: [
            {
              id: 'r1',
              serial: 'SN1',
              sku: 'U-A',
              itemId: 'i-a',
              itemName: 'U-A',
              cartonId: 'C1',
              serialId: null,
              entryId: 'e1',
              entryNumber: 'BM/UNF/2612-0001',
              arrivedOn: '2026-12-18',
              buCode: 'UNF',
            },
            {
              id: 'r2',
              serial: 'SN2',
              sku: 'U-A',
              itemId: 'i-a',
              itemName: 'U-A',
              cartonId: 'C2',
              serialId: null,
              entryId: 'e2',
              entryNumber: 'BM/UNF/2612-0002',
              arrivedOn: '2026-12-19',
              buCode: 'UNF',
            },
          ],
          nextCursor: null,
        };
      }
      throw new Error(`unexpected api: ${id}`);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(
      meQueryKey,
      makeMe({
        itemLevel: 'none',
        permissions: { arrival: 'view' },
        businessUnits: [
          {
            id: 'bu-a',
            code: 'UNF',
            name: 'Ubiquiti',
            status: 'active',
            permissions: {
              item: 'none',
              serial: 'none',
              serialservice: 'none',
              serialwh: 'none',
              arrival: 'view',
            },
          },
        ],
      }),
    );
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <ArrivalsPage
            search={{ view: 'serial', groupBy: 'item-entry' }}
            onSearchChange={vi.fn()}
          />
        </QueryClientProvider>,
      );
    });
    expect(await screen.findByText('SN1')).toBeInTheDocument();
    expect(serialCalls[0]).toEqual({ groupBy: 'item-entry' });
    // Tipe -> Kode BM: satu judul tipe, lalu dua judul entry.
    expect(screen.getAllByText('U-A').length).toBeGreaterThan(0);
    expect(screen.getByText(/BM\/UNF\/2612-0001/)).toBeInTheDocument();
    expect(screen.getByText(/BM\/UNF\/2612-0002/)).toBeInTheDocument();
  });
});
