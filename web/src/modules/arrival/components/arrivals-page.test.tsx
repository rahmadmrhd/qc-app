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
});
