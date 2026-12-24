import type {
  ArrivalItemOptionDto,
  ArrivalItemOptionsPageDto,
  ArrivalSkuCheckDto,
  BrandDto,
  BusinessUnitOptionDto,
  ItemDto,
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
import { pickLink } from '@/test/link-field';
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

function setupApi(itemOptionsOverride?: ArrivalItemOptionsPageDto) {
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
      case 'arrivals.itemOptions':
        return (
          itemOptionsOverride ?? {
            items: [
              {
                id: 'item-warn',
                model: 'USW PRO MAX 16',
                brandName: 'Ubiquiti',
                active: true,
                canEdit: true,
              },
              {
                id: 'item-inactive',
                model: 'U6-Legacy',
                brandName: 'Ubiquiti',
                active: false,
                canEdit: false,
              },
            ],
            nextCursor: null,
          }
        );
      case 'items.get':
        return sampleItem;
      case 'items.save':
        return { ...sampleItem, model: (input as { model: string }).model };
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
  test('menampilkan status missing/warn/mapped/match dan aksi saran serta Lepas mengubah state lokal tanpa memanggil server', async () => {
    const onChanged = vi.fn();
    const onMapSku = vi.fn();
    const onUnmapSku = vi.fn();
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
              onMapSku={onMapSku}
              onUnmapSku={onUnmapSku}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    expect(screen.getByText('Belum ada')).toBeInTheDocument();
    expect(screen.getByText('Beda penulisan')).toBeInTheDocument();
    expect(screen.getByText('Dipetakan ke U7-Pro-XG')).toBeInTheDocument();
    expect(screen.getByText('Cocok')).toBeInTheDocument();

    // Klik saran tipe mirip langsung memanggil callback lokal onMapSku (tanpa mutation server).
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));
    expect(onMapSku).toHaveBeenCalledWith('U-PoE+', 'item-upoe');

    // Klik Lepas pada baris mapped langsung memanggil callback lokal onUnmapSku.
    await userEvent.click(screen.getByRole('button', { name: 'Lepas' }));
    expect(onUnmapSku).toHaveBeenCalledWith('U7-EXT-MAP');

    expect(calls.some((c) => c.id === 'arrivals.mapSku' || c.id === 'arrivals.unmapSku')).toBe(
      false,
    );
    expect(onChanged).not.toHaveBeenCalled();
  });

  test('dialog Pilih tipe yang ada memakai arrivals.itemOptions bagi pengguna hanya arrival:edit (tanpa item:view)', async () => {
    const onMapSku = vi.fn();
    const client = makeQueryClient({ buA: 'none', buB: 'none' });

    render(
      <QueryClientProvider client={client}>
        <SkuCheckTable
          brandId="b1"
          buId="bu-a"
          results={sampleResults}
          onChanged={vi.fn()}
          onMapSku={onMapSku}
          onUnmapSku={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Tidak ada panggilan items.list atau items.get.
    expect(calls.some((c) => c.id === 'items.list' || c.id === 'items.get')).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'Pilih tipe yang ada' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(calls.some((c) => c.id === 'arrivals.itemOptions')).toBe(true));
    expect(calls.some((c) => c.id === 'items.list')).toBe(false);

    await pickLink(screen, 'Tipe di sistem', /U6-Legacy/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Petakan' }));
    expect(onMapSku).toHaveBeenCalledWith('U-PoE+', 'item-inactive');
  });

  test('Buat tipe membuka ItemFormDialog terisi Brand, BU, dan nama SKU bersih', async () => {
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
              onChanged={onChanged}
              onMapSku={vi.fn()}
              onUnmapSku={vi.fn()}
            />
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

  test('Samakan nama memuat ringkasan lewat arrivals.itemOptions (pecah maks. 20 ids) dan mengaktifkan tombol sesuai canEdit dari server', async () => {
    let resolveFirst!: (page: ArrivalItemOptionsPageDto) => void;
    const firstPromise = new Promise<ArrivalItemOptionsPageDto>((resolve) => {
      resolveFirst = resolve;
    });
    const optionBatches: string[][] = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'arrivals.itemOptions') {
        const req = input as { brandId: string; buId: string; ids?: string[] };
        const ids = req.ids ?? [];
        optionBatches.push(ids);
        if (optionBatches.length === 1) return firstPromise;
        return {
          items: ids.map(
            (itemId): ArrivalItemOptionDto => ({
              id: itemId,
              model: `MODEL-${itemId}`,
              brandName: 'Ubiquiti',
              active: true,
              canEdit: true,
            }),
          ),
          nextCursor: null,
        } satisfies ArrivalItemOptionsPageDto;
      }
      throw new Error(`unexpected api: ${id}`);
    });

    // 25 baris warn -> harus dipecah menjadi 2 panggilan arrivals.itemOptions (20 + 5).
    const manyWarns: ArrivalSkuCheckDto[] = Array.from({ length: 25 }, (_, i) => {
      const id = `item-${String(i + 1).padStart(2, '0')}`;
      return {
        sku: `SKU-${i + 1}`,
        key: `sku${i + 1}`,
        status: 'warn',
        itemId: id,
        itemName: `MODEL-${id}`,
        suggestions: [],
      };
    });

    const client = makeQueryClient({ buA: 'edit', buB: 'edit' });
    render(
      <QueryClientProvider client={client}>
        <SkuCheckTable
          brandId="b1"
          buId="bu-a"
          results={manyWarns}
          onChanged={vi.fn()}
          onMapSku={vi.fn()}
          onUnmapSku={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Saat masih memuat: fail-closed dengan alasan terlihat.
    expect(screen.getAllByRole('button', { name: 'Samakan nama' })[0]).toBeDisabled();
    expect(screen.getAllByText('Memeriksa hak ubah tipe…')[0]).toBeInTheDocument();

    resolveFirst({
      items: (optionBatches[0] ?? []).map(
        (itemId): ArrivalItemOptionDto => ({
          id: itemId,
          model: `MODEL-${itemId}`,
          brandName: 'Ubiquiti',
          active: true,
          canEdit: true,
        }),
      ),
      nextCursor: null,
    });

    // Setelah termuat: hak ubah mengikuti canEdit dari server (semua true di sini -> tombol aktif).
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Samakan nama' })[0]).toBeEnabled(),
    );
    expect(optionBatches).toHaveLength(2);
    expect(optionBatches[0]).toHaveLength(20);
    expect(optionBatches[1]).toHaveLength(5);
    expect(screen.queryByText(/Anda tidak berhak mengubah tipe ini/i)).not.toBeInTheDocument();
  });

  test('tanpa item:edit pada BU entry, tombol Buat tipe dan Samakan nama nonaktif tanpa memanggil itemOptions', () => {
    const clientNoEdit = makeQueryClient({ buA: 'none', buB: 'none' });
    render(
      <QueryClientProvider client={clientNoEdit}>
        <SkuCheckTable
          brandId="b1"
          buId="bu-a"
          results={sampleResults}
          onChanged={vi.fn()}
          onMapSku={vi.fn()}
          onUnmapSku={vi.fn()}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: 'Buat tipe' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Samakan nama' })).toBeDisabled();
    expect(screen.getByText(/Butuh izin ubah Item pada BU ini/i)).toBeInTheDocument();
    expect(screen.getByText(/Anda tidak berhak mengubah tipe ini/i)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  test('menampilkan tombol Coba lagi pada Alert Gagal memeriksa SKU dan memanggil onRetry saat diklik', async () => {
    const onRetry = vi.fn();
    const client = makeQueryClient({ buA: 'edit', buB: 'edit' });

    render(
      <QueryClientProvider client={client}>
        <SkuCheckTable
          brandId="b1"
          buId="bu-a"
          results={[]}
          error={new Error('Koneksi terputus')}
          onRetry={onRetry}
          onChanged={vi.fn()}
          onMapSku={vi.fn()}
          onUnmapSku={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText('Gagal memeriksa SKU')).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: 'Coba lagi' });
    await userEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('di ponsel merender kartu MobileCard', () => {
    isDesktopMock.mockReturnValue(false);
    const client = makeQueryClient({ buA: 'edit', buB: 'edit' });

    const { container } = render(
      <QueryClientProvider client={client}>
        <SkuCheckTable
          brandId="b1"
          buId="bu-a"
          results={sampleResults}
          onChanged={vi.fn()}
          onMapSku={vi.fn()}
          onUnmapSku={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelectorAll('[data-slot="mobile-card"]')).toHaveLength(4);
  });

  test('Qty/Unit per carton: tampil unit/carton, peringatan beda dengan sistem, dan Sesuaikan Qty/Unit menyimpan nilai terpilih', async () => {
    const onChanged = vi.fn();
    const client = makeQueryClient({ buA: 'edit' });
    const results: ArrivalSkuCheckDto[] = [
      {
        sku: 'RD-5G30-LW',
        key: 'rd5g30lw',
        status: 'match',
        itemId: 'item-warn',
        itemName: 'RD-5G30-LW',
        itemBoxSize: 0,
        suggestions: [],
      },
    ];
    const boxStats = new Map([
      [
        'rd5g30lw',
        {
          dominant: 20,
          candidates: [
            { value: 20, cartons: 12 },
            { value: 10, cartons: 1 },
          ],
        },
      ],
    ]);

    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <SkuCheckTable
              brandId="b1"
              buId="bu-a"
              results={results}
              boxStats={boxStats}
              onChanged={onChanged}
              onMapSku={vi.fn()}
              onUnmapSku={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    expect(screen.getByText('20 unit/carton')).toBeInTheDocument();
    expect(
      screen.getByText(/Beragam antar carton: 20 \(12 carton\), 10 \(1 carton\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('Di sistem belum diisi')).toBeInTheDocument();

    const button = await screen.findByRole('button', { name: 'Sesuaikan Qty/Unit' });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await userEvent.click(screen.getByRole('radio', { name: /10 unit\/carton/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sesuaikan' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const save = calls.find((c) => c.id === 'items.save')?.input as {
      boxSize: number;
      model: string;
    };
    expect(save.boxSize).toBe(10);
    // Nama tidak berubah pada penyesuaian Qty/Unit saja.
    expect(save.model).toBe('RD-5G30-LW');
  });
});
