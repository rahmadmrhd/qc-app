import type { ArrivalSummaryDto, BrandDto, ListArrivalsInput } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  type AnyRouter,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentType, Suspense } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { meQueryKey } from '@/modules/auth/queries';
import { closeFilterChip } from '@/test/link-field';
import { makeMe } from '@/test/make-me';
import { mockMatchMedia } from '@/test/match-media';
import { Route } from './index';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const BRANDS: BrandDto[] = [
  {
    id: 'br-1',
    name: 'Ubiquiti',
    status: 'active',
    businessUnitIds: ['bu-1'],
    itemCount: 10,
    updatedAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'br-2',
    name: 'MikroTik',
    status: 'active',
    businessUnitIds: ['bu-2'],
    itemCount: 5,
    updatedAt: '2026-11-01T00:00:00.000Z',
  },
];

const summary = (id: string, patch: Partial<ArrivalSummaryDto> = {}): ArrivalSummaryDto => ({
  id,
  number: `BM/UNF/2612-${id}`,
  status: 'active',
  arrivedOn: '2026-12-18',
  poNumber: `PO-${id}`,
  brandId: 'br-1',
  brandName: 'Ubiquiti',
  buId: 'bu-1',
  buCode: 'UNF',
  buName: 'Ubiquiti',
  fileName: `${id}.xlsx`,
  rowCount: 100,
  itemCount: 4,
  cartonCount: 10,
  createdAt: '2026-12-18T07:00:00.000Z',
  createdBy: 'Rahmad',
  updatedAt: '2026-12-18T07:00:00.000Z',
  updatedBy: 'Rahmad',
  ...patch,
});

let liveRows: ArrivalSummaryDto[] = [];
let deletedRows: ArrivalSummaryDto[] = [];
let calls: { id: string; input: unknown }[] = [];
let media: ReturnType<typeof mockMatchMedia> | undefined;

beforeEach(() => {
  apiMock.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  calls = [];
  liveRows = [summary('0003'), summary('0002', { poNumber: '' })];
  deletedRows = [
    summary('0001', { deleted: { deletedAt: '2026-12-18T09:00:00.000Z', deletedBy: 'Rahmad' } }),
  ];
  apiMock.mockImplementation(async (id: string, input: ListArrivalsInput | null) => {
    calls.push({ id, input });
    if (id === 'brands.list') return BRANDS;
    if (id === 'arrivals.list') {
      const items = input?.status === 'deleted' ? deletedRows : liveRows;
      return { items, nextCursor: null };
    }
    throw new Error(`api tak terduga: ${id}`);
  });
});

afterEach(() => {
  media?.restore();
  media = undefined;
  window.innerWidth = 1024;
});

const callsOf = (id: string) => calls.filter((call) => call.id === id);

async function mount({
  level = 'edit',
  path = '/_app/serial/barang-masuk/',
}: {
  level?: 'view' | 'edit';
  path?: string;
} = {}) {
  const Component = Route.options.component as ComponentType & { preload?: () => Promise<void> };
  await Component.preload?.();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(
    meQueryKey,
    makeMe({
      permissions: { item: 'view', arrival: level },
      businessUnits: [
        {
          id: 'bu-1',
          code: 'UNF',
          name: 'Ubiquiti',
          status: 'active',
          permissions: {
            item: 'view',
            serial: 'view',
            serialservice: 'none',
            serialwh: 'none',
            arrival: level,
          },
        },
        {
          id: 'bu-2',
          code: 'MKT',
          name: 'MikroTik',
          status: 'active',
          permissions: {
            item: 'view',
            serial: 'view',
            serialservice: 'none',
            serialwh: 'none',
            arrival: level,
          },
        },
      ],
    }),
  );
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: '/_app/serial/barang-masuk/',
    validateSearch: Route.options.validateSearch,
    component: Component as never,
  });
  const importRoute = createRoute({
    getParentRoute: () => root,
    path: '/serial/barang-masuk/import',
    component: () => <p>Halaman impor</p>,
  });
  const detailRoute = createRoute({
    getParentRoute: () => root,
    path: '/serial/barang-masuk/$entryId',
    component: () => <p>Halaman detail</p>,
  });
  const router: AnyRouter = createRouter({
    routeTree: root.addChildren([route, importRoute, detailRoute] as never),
    history: createMemoryHistory({ initialEntries: [path] }),
  } as never);
  await act(async () => {
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <Suspense fallback={<p>memuat</p>}>
            <RouterProvider router={router} />
          </Suspense>
        </TooltipProvider>
      </QueryClientProvider>,
    );
  });
  await screen.findByRole('heading', { level: 1, name: 'Barang Masuk' });
  return { router };
}

test('daftar tampil di kit: judul, jumlah entry, tabel, tombol Impor bagi arrival edit', async () => {
  const { router } = await mount();
  await screen.findByRole('table', { name: 'Daftar Barang Masuk' });
  expect(screen.getByText('2 entry')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'BM/UNF/2612-0003' })).toHaveAttribute(
    'href',
    '/serial/barang-masuk/0003',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Impor Barang Masuk' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/serial/barang-masuk/import'));
});

test('arrival view saja: tanpa tombol Impor, tanpa filter Status, ?status=deleted jatuh ke hidup', async () => {
  await mount({ level: 'view', path: '/_app/serial/barang-masuk/?status=deleted' });
  await screen.findByRole('table', { name: 'Daftar Barang Masuk' });
  expect(screen.queryByRole('button', { name: 'Impor Barang Masuk' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Status' })).toBeNull();
  expect(screen.getByRole('link', { name: 'BM/UNF/2612-0003' })).toBeInTheDocument();
  expect(
    callsOf('arrivals.list').some(
      (call) => (call.input as ListArrivalsInput | undefined)?.status === 'deleted',
    ),
  ).toBe(false);
});

test('filter Brand dan BU memakai LinkMultiField dan menerapkan draf saat chip ditutup dengan replace', async () => {
  const { router } = await mount();
  await screen.findByRole('table', { name: 'Daftar Barang Masuk' });
  const before = router.history.length;

  await userEvent.click(screen.getByRole('button', { name: 'Brand' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Ubiquiti' }));
  expect(router.state.location.search).toEqual({});
  await closeFilterChip();
  await waitFor(() => expect(router.state.location.search).toEqual({ brandIds: ['br-1'] }));

  await userEvent.click(screen.getByRole('button', { name: 'BU' }));
  await userEvent.click(await screen.findByRole('option', { name: 'UNF - Ubiquiti' }));
  await closeFilterChip();
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ brandIds: ['br-1'], buIds: ['bu-1'] }),
  );
  expect(router.history.length).toBe(before);
});

test('pemegang arrival edit dapat memilih tampilan Terhapus pada chip Status', async () => {
  await mount();
  await screen.findByRole('table', { name: 'Daftar Barang Masuk' });
  await userEvent.click(screen.getByRole('button', { name: 'Status' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Terhapus' }));
  await waitFor(() =>
    expect(
      callsOf('arrivals.list').some(
        (call) => (call.input as ListArrivalsInput | undefined)?.status === 'deleted',
      ),
    ).toBe(true),
  );
  expect(await screen.findByRole('link', { name: 'BM/UNF/2612-0001' })).toBeInTheDocument();
});

test('ponsel (360 px): kartu tanpa tabel dan FAB Impor Barang Masuk tersedia bagi arrival edit', async () => {
  window.innerWidth = 360;
  media = mockMatchMedia(false);
  await mount();
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getByRole('link', { name: 'BM/UNF/2612-0003' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Impor Barang Masuk' })).toBeInTheDocument();
});
