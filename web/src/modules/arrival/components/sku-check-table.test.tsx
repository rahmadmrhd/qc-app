import type {
  ArrivalSkuCheckDto,
  BrandDto,
  BusinessUnitOptionDto,
  ItemDto,
  ItemPageDto,
} from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Suspense } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const isDesktopMock = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/hooks/use-is-desktop', () => ({ useIsDesktop: isDesktopMock }));
vi.mock('@/modules/files/use-upload-image', () => ({ useUploadImage: () => vi.fn() }));
vi.mock('@/modules/files/queries', () => ({
  useFileUrl: () => ({ url: 'data:image/png;base64,AAA', isLoading: false, isError: false }),
}));

import { meQueryKey } from '@/modules/auth/queries';
import { makeMe } from '@/test/make-me';
import { SkuCheckTable } from './sku-check-table';

const brands: BrandDto[] = [
  {
    id: 'b1',
    name: 'Ubiquiti',
    status: 'active',
    itemCount: 1,
    updatedAt: '',
    businessUnitIds: ['bu-a'],
  },
];

const businessUnits: BusinessUnitOptionDto[] = [
  { id: 'bu-a', code: 'UNF', name: 'Ubiquiti', status: 'active' },
  { id: 'bu-b', code: 'WHL', name: 'Wholesale', status: 'active' },
];

const sampleItem: ItemDto = {
  id: 'item-warn',
  brandId: 'b1',
  brand: 'Ubiquiti',
  model: 'USW PRO MAX 16',
  isCountryLock: false,
  firmware: '',
  parallelInject: false,
  proofRequired: false,
  proofMin: 1,
  boxSize: 0,
  serialCount: 1,
  status: 'active',
  aliases: [],
  imageCount: 0,
  businessUnits: [{ id: 'bu-a', code: 'UNF', name: 'Ubiquiti' }],
  updatedAt: '2026-12-18T00:00:00.000Z',
  hasInstructions: false,
  hasManualBook: false,
  hasPostel: false,
  manualBook: null,
  postel: null,
  stickerPhotos: [],
  accessories: [],
  attachments: [],
  detail: '',
  createdAt: '',
  updatedBy: '',
};

const sampleResults: ArrivalSkuCheckDto[] = [
  {
    sku: 'RD-5G30-LW',
    key: 'rd5g30lw',
    status: 'match',
    itemId: 'item-match',
    itemName: 'RD-5G30-LW',
    suggestions: [],
  },
  {
    sku: 'U-PoE+',
    key: 'upoe+',
    status: 'missing',
    itemId: null,
    itemName: null,
    suggestions: [{ itemId: 'item-upoe', name: 'U-PoE' }],
  },
  {
    sku: 'USW-Pro-Max-16',
    key: 'uswpromax16',
    status: 'warn',
    itemId: 'item-warn',
    itemName: 'USW PRO MAX 16',
    suggestions: [],
  },
  {
    sku: 'U7-EXT-MAP',
    key: 'u7extmap',
    status: 'mapped',
    itemId: 'item-mapped',
    itemName: 'U7-Pro-XG',
    suggestions: [],
  },
];

let calls: Array<{ id: string; input: unknown }> = [];

function setupApi(itemPageOverride?: ItemPageDto) {
  calls = [];
  apiMock.mockImplementation(async (id: string, input: unknown) => {
    calls.push({ id, input });
    switch (id) {
      case 'brands.list':
        return brands;
      case 'businessUnits.options':
        return businessUnits;
      case 'stickers.list':
      case 'stickerTypes.list':
        return [];
      case 'items.list':
        return (
          itemPageOverride ?? {
            items: [
              {
                id: 'item-warn',
                brandId: 'b1',
                brand: 'Ubiquiti',
                model: 'USW PRO MAX 16',
                isCountryLock: false,
                status: 'active',
                aliases: [],
                imageCount: 0,
                hasInstructions: false,
                hasManualBook: false,
                hasPostel: false,
                businessUnits: [{ id: 'bu-a', code: 'UNF', name: 'Ubiquiti' }],
                updatedAt: '2026-12-18T00:00:00.000Z',
              },
            ],
            nextCursor: null,
          }
        );
      case 'items.get':
        return sampleItem;
      case 'items.save':
        return { ...sampleItem, model: (input as { model: string }).model };
      case 'arrivals.mapSku':
        return {
          sku: (input as { sku: string }).sku,
          key: 'upoe+',
          status: 'mapped',
          itemId: (input as { itemId: string }).itemId,
          itemName: 'U-PoE',
          suggestions: [],
        };
      case 'arrivals.unmapSku':
        return { ok: true };
      default:
        throw new Error(`unexpected api: ${id}`);
    }
  });
}

function makeQueryClient(buItemLevels: {
  buA: 'none' | 'view' | 'edit';
  buB?: 'none' | 'view' | 'edit';
}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(
    meQueryKey,
    makeMe({
      itemLevel: buItemLevels.buA,
      businessUnits: [
        {
          id: 'bu-a',
          code: 'UNF',
          name: 'Ubiquiti',
          status: 'active',
          permissions: {
            item: buItemLevels.buA,
            serial: 'none',
            serialservice: 'none',
            serialwh: 'none',
            arrival: 'edit',
          },
        },
        {
          id: 'bu-b',
          code: 'WHL',
          name: 'Wholesale',
          status: 'active',
          permissions: {
            item: buItemLevels.buB ?? 'none',
            serial: 'none',
            serialservice: 'none',
            serialwh: 'none',
            arrival: 'none',
          },
        },
      ],
    }),
  );
  return client;
}

beforeEach(() => {
  apiMock.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  isDesktopMock.mockReturnValue(true);
  setupApi();
});

describe('SkuCheckTable', () => {
  test('menampilkan status missing/warn/mapped/match dan aksi satu klik saran memanggil mapSku serta Lepas memanggil unmapSku', async () => {
    const onChanged = vi.fn();
    const client = makeQueryClient({ buA: 'edit', buB: 'edit' });

    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <SkuCheckTable
              brandId="b1"
              buId="bu-a"
              results={sampleResults}
              serialCountBySku={
                new Map([
                  ['upoe+', 5],
                  ['uswpromax16', 8],
                ])
              }
              onChanged={onChanged}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    expect(screen.getByText('Belum ada')).toBeInTheDocument();
    expect(screen.getByText('Beda penulisan')).toBeInTheDocument();
    expect(screen.getByText('Dipetakan ke U7-Pro-XG')).toBeInTheDocument();
    expect(screen.getByText('Cocok')).toBeInTheDocument();

    // Klik saran tipe mirip langsung memanggil mapSku.
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));
    await waitFor(() =>
      expect(calls.find((c) => c.id === 'arrivals.mapSku')?.input).toEqual({
        brandId: 'b1',
        sku: 'U-PoE+',
        itemId: 'item-upoe',
      }),
    );
    expect(onChanged).toHaveBeenCalledTimes(1);

    // Klik Lepas pada baris mapped memanggil unmapSku.
    await userEvent.click(screen.getByRole('button', { name: 'Lepas' }));
    await waitFor(() =>
      expect(calls.find((c) => c.id === 'arrivals.unmapSku')?.input).toEqual({
        brandId: 'b1',
        sku: 'U7-EXT-MAP',
      }),
    );
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  test('Samakan nama meminta konfirmasi yang memuat "seluruh aplikasi" sebelum memanggil items.save', async () => {
    const onChanged = vi.fn();
    const client = makeQueryClient({ buA: 'edit', buB: 'edit' });

    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <SkuCheckTable brandId="b1" buId="bu-a" results={sampleResults} onChanged={onChanged} />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await userEvent.click(screen.getByRole('button', { name: 'Samakan nama' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/seluruh aplikasi/i)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Samakan nama' }));
    await waitFor(() =>
      expect(calls.find((c) => c.id === 'items.save')?.input).toMatchObject({
        id: 'item-warn',
        model: 'USW-Pro-Max-16',
      }),
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  test('Buat tipe membuka ItemFormDialog terisi Brand, BU, dan nama SKU bersih', async () => {
    const onChanged = vi.fn();
    const client = makeQueryClient({ buA: 'edit', buB: 'edit' });

    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <SkuCheckTable brandId="b1" buId="bu-a" results={sampleResults} onChanged={onChanged} />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await userEvent.click(screen.getByRole('button', { name: 'Buat tipe' }));
    const dialog = await screen.findByRole('alertdialog');
    const tipeInput = await within(dialog).findByLabelText('Tipe');
    expect(tipeInput).toHaveValue('U-PoE+');
    expect(within(dialog).getByText('UNF - Ubiquiti')).toBeInTheDocument();
  });

  test('tombol Buat tipe dan Samakan nama nonaktif dengan alasan terlihat bila tanpa item:edit pada semua BU Item', async () => {
    // Item warn ada di bu-a DAN bu-b, sedangkan user hanya punya item:edit di bu-a (tidak di bu-b).
    setupApi({
      items: [
        {
          id: 'item-warn',
          brandId: 'b1',
          brand: 'Ubiquiti',
          model: 'USW PRO MAX 16',
          isCountryLock: false,
          status: 'active',
          aliases: [],
          imageCount: 0,
          hasInstructions: false,
          hasManualBook: false,
          hasPostel: false,
          businessUnits: [
            { id: 'bu-a', code: 'UNF', name: 'Ubiquiti' },
            { id: 'bu-b', code: 'WHL', name: 'Wholesale' },
          ],
          updatedAt: '2026-12-18T00:00:00.000Z',
        },
      ],
      nextCursor: null,
    });

    // Kasus 1: user tidak punya item:edit di BU entry sama sekali.
    const clientNoEdit = makeQueryClient({ buA: 'view', buB: 'none' });
    const { unmount } = render(
      <QueryClientProvider client={clientNoEdit}>
        <SkuCheckTable brandId="b1" buId="bu-a" results={sampleResults} onChanged={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: 'Buat tipe' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Samakan nama' })).toBeDisabled();
    expect(screen.getByText(/Butuh izin ubah Item pada BU ini/i)).toBeInTheDocument();
    expect(screen.getByText(/Butuh izin ubah Item pada semua BU tipe ini/i)).toBeInTheDocument();
    unmount();

    // Kasus 2: user punya item:edit di bu-a, tapi item-warn juga terpasang di bu-b (tanpa edit).
    const clientPartial = makeQueryClient({ buA: 'edit', buB: 'view' });
    render(
      <QueryClientProvider client={clientPartial}>
        <SkuCheckTable brandId="b1" buId="bu-a" results={sampleResults} onChanged={vi.fn()} />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Samakan nama' })).toBeDisabled(),
    );
    expect(screen.getByText(/Butuh izin ubah Item pada semua BU tipe ini/i)).toBeInTheDocument();
  });

  test('di ponsel merender kartu MobileCard', () => {
    isDesktopMock.mockReturnValue(false);
    const client = makeQueryClient({ buA: 'edit', buB: 'edit' });

    const { container } = render(
      <QueryClientProvider client={client}>
        <SkuCheckTable brandId="b1" buId="bu-a" results={sampleResults} onChanged={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelectorAll('[data-slot="mobile-card"]')).toHaveLength(4);
  });
});
