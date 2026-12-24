import type {
  ArrivalDto,
  ArrivalSkuCheckDto,
  BrandDto,
  BusinessUnitOptionDto,
} from '@shared/contract';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const replaceMock = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-stack-navigation', () => ({
  useStackNavigation: () => ({
    push: vi.fn(),
    replace: replaceMock,
    pop: vi.fn(),
  }),
}));
const isDesktopMock = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/hooks/use-is-desktop', () => ({ useIsDesktop: isDesktopMock }));
const isMobileMock = vi.hoisted(() => vi.fn(() => false));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: isMobileMock }));
vi.mock('@/modules/markdown/wysiwyg-editor', () => ({
  WysiwygEditor: ({
    id,
    mode,
    value,
    onChange,
  }: {
    id: string;
    mode?: string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      id={id}
      aria-label="Catatan"
      data-testid="wysiwyg-editor"
      data-mode={mode}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

import { hasUnsavedChanges, resetUnsavedChangesForTests } from '@/app/pwa/unsaved-changes';
import { ApiError } from '@/lib/api/api-error';
import { meQueryKey } from '@/modules/auth/queries';
import { pickLink } from '@/test/link-field';
import { makeMe } from '@/test/make-me';
import type { ParsedSheet } from '../lib/read-sheet';
import { ImportEntryStep } from './import-entry-step';

const brands: BrandDto[] = [
  {
    id: 'b1',
    name: 'Ubiquiti',
    status: 'active',
    itemCount: 2,
    updatedAt: '',
    businessUnitIds: ['bu-a'],
  },
  {
    id: 'b2',
    name: 'MikroTik',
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

const sheet: ParsedSheet = {
  sheetName: 'MacIDReport',
  header: ['MAC_ID', 'SKU_NO', 'CARTON_ID'],
  rows: [
    ['BP26060403945', 'RD-5G30-LW', 'CZ2607901218'],
    ['BP26060403915', 'U-PoE+-EU', 'CZ2607901212'],
  ],
};

const savedEntry: ArrivalDto = {
  id: 'arr-99',
  number: 'BM/UNF/2612-0001',
  status: 'active',
  arrivedOn: '2026-12-18',
  poNumber: '',
  brandId: 'b1',
  brandName: 'Ubiquiti',
  buId: 'bu-a',
  buCode: 'UNF',
  buName: 'Ubiquiti',
  fileName: 'BK91608.xls',
  rowCount: 2,
  itemCount: 2,
  cartonCount: 2,
  createdAt: '2026-12-18T00:00:00.000Z',
  createdBy: 'dev@test',
  updatedAt: '2026-12-18T00:00:00.000Z',
  updatedBy: 'dev@test',
  note: '',
  groups: [],
  canEdit: true,
};

function makeClient() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(
    meQueryKey,
    makeMe({
      itemLevel: 'edit',
      businessUnits: [
        {
          id: 'bu-a',
          code: 'UNF',
          name: 'Ubiquiti',
          status: 'active',
          permissions: {
            item: 'edit',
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
            item: 'edit',
            serial: 'none',
            serialservice: 'none',
            serialwh: 'none',
            arrival: 'edit',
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
  toast.warning.mockReset();
  replaceMock.mockReset();
  isDesktopMock.mockReturnValue(true);
  isMobileMock.mockReturnValue(false);
  onlineManager.setOnline(true);
  resetUnsavedChangesForTests();
});

afterEach(() => {
  onlineManager.setOnline(true);
});

describe('ImportEntryStep', () => {
  test('Simpan nonaktif selama masih ada SKU missing dengan alasan jelas, field wajib bertanda required, catatan mode="note", dan useUnsavedChanges aktif', async () => {
    const checkResult: ArrivalSkuCheckDto[] = [
      {
        sku: 'RD-5G30-LW',
        key: 'rd5g30lw',
        status: 'match',
        itemId: 'i1',
        itemName: 'RD-5G30-LW',
        suggestions: [],
      },
      {
        sku: 'U-PoE+',
        key: 'upoe+',
        status: 'missing',
        itemId: null,
        itemName: null,
        suggestions: [],
      },
    ];

    apiMock.mockImplementation(async (id: string) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') return checkResult;
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    // useUnsavedChanges aktif saat draf terisi.
    expect(hasUnsavedChanges()).toBe(true);

    // Field wajib bertanda required; Brand & BU memakai LinkField (combobox); catatan mode="note".
    expect(screen.getByLabelText(/Tanggal kedatangan/i)).toHaveAttribute('aria-required', 'true');
    expect(screen.getByRole('combobox', { name: 'Brand' })).toHaveAttribute(
      'aria-required',
      'true',
    );
    expect(screen.getByRole('combobox', { name: 'BU' })).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText(/No PO/i)).not.toHaveAttribute('aria-required', 'true');
    expect(screen.getByTestId('wysiwyg-editor')).toHaveAttribute('data-mode', 'note');

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');

    await screen.findByText('Selesaikan 1 SKU yang belum ada tipenya');
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
  });

  test('bila semua SKU cocok, Simpan aktif tanpa No PO dan sukses berpindah ke detail entry dengan replace', async () => {
    const checkResult: ArrivalSkuCheckDto[] = [
      {
        sku: 'RD-5G30-LW',
        key: 'rd5g30lw',
        status: 'match',
        itemId: 'i1',
        itemName: 'RD-5G30-LW',
        suggestions: [],
      },
      {
        sku: 'U-PoE+',
        key: 'upoe+',
        status: 'match',
        itemId: 'i2',
        itemName: 'U-PoE+',
        suggestions: [],
      },
    ];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') return checkResult;
      if (id === 'arrivals.importStart') return { entryId: 'arr-99' };
      if (id === 'arrivals.importRows') {
        const rows = (input as { rows: unknown[] }).rows;
        return { accepted: rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') return savedEntry;
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    const onGuardChange = vi.fn();
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
              onGuardChange={onGuardChange}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');

    const saveBtn = screen.getByRole('button', { name: 'Simpan' });
    await waitFor(() => expect(saveBtn).toBeEnabled());

    await userEvent.click(saveBtn);

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith({
        to: '/serial/barang-masuk/$entryId',
        params: { entryId: 'arr-99' },
      }),
    );
    expect(onGuardChange).toHaveBeenLastCalledWith(false);
    expect(hasUnsavedChanges()).toBe(false);
  });

  test('tombol "Pratinjau serial" di data entry membuka dialog daftar serial dengan pencarian', async () => {
    apiMock.mockImplementation(async (id: string) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') return [];
      throw new Error(`unexpected api: ${id}`);
    });
    await act(async () => {
      render(
        <QueryClientProvider client={makeClient()}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
              onGuardChange={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });
    await userEvent.click(screen.getByRole('button', { name: /Pratinjau serial/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Pratinjau serial' });
    expect(within(dialog).getByLabelText('Cari serial, SKU, atau Carton ID')).toBeInTheDocument();
  });

  test('retry setelah mengubah tanggal kedatangan memulai percobaan baru (clientId & entryId baru) bukan memakai kepala lama', async () => {
    const checkResult: ArrivalSkuCheckDto[] = [
      {
        sku: 'RD-5G30-LW',
        key: 'rd5g30lw',
        status: 'match',
        itemId: 'i1',
        itemName: 'RD-5G30-LW',
        suggestions: [],
      },
      {
        sku: 'U-PoE+',
        key: 'upoe+',
        status: 'match',
        itemId: 'i2',
        itemName: 'U-PoE+',
        suggestions: [],
      },
    ];

    const startCalls: Array<{ clientId: string; arrivedOn: string }> = [];
    const rowEntryIds: string[] = [];
    let failFirstRows = true;

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') return checkResult;
      if (id === 'arrivals.importStart') {
        const req = input as { clientId: string; arrivedOn: string };
        startCalls.push({ clientId: req.clientId, arrivedOn: req.arrivedOn });
        return { entryId: `arr-${startCalls.length}` };
      }
      if (id === 'arrivals.importRows') {
        const req = input as { id: string; rows: unknown[] };
        rowEntryIds.push(req.id);
        if (failFirstRows) {
          failFirstRows = false;
          throw new Error('Koneksi terputus');
        }
        return { accepted: req.rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') {
        return { ...savedEntry, id: (input as { id: string }).id };
      }
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');

    const dateInput = screen.getByLabelText(/Tanggal kedatangan/i);
    await userEvent.clear(dateInput);
    await userEvent.type(dateInput, '2026-12-10');

    const saveBtn = screen.getByRole('button', { name: 'Simpan' });
    await waitFor(() => expect(saveBtn).toBeEnabled());
    await userEvent.click(saveBtn);

    await screen.findByText('Impor gagal');
    expect(startCalls).toHaveLength(1);
    expect(startCalls[0]?.arrivedOn).toBe('2026-12-10');

    // Ubah tanggal lalu simpan ulang: wajib membuat percobaan baru (clientId baru & entryId baru).
    await userEvent.clear(dateInput);
    await userEvent.type(dateInput, '2026-12-12');
    await userEvent.click(saveBtn);

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith({
        to: '/serial/barang-masuk/$entryId',
        params: { entryId: 'arr-2' },
      }),
    );
    expect(startCalls).toHaveLength(2);
    expect(startCalls[1]?.arrivedOn).toBe('2026-12-12');
    expect(startCalls[1]?.clientId).not.toBe(startCalls[0]?.clientId);
    expect(rowEntryIds).toEqual(['arr-1', 'arr-2']);
  });

  test('tanggal kedatangan di masa depan diizinkan (tanpa max dan bisa disimpan)', async () => {
    const checkResult: ArrivalSkuCheckDto[] = [
      {
        sku: 'RD-5G30-LW',
        key: 'rd5g30lw',
        status: 'match',
        itemId: 'i1',
        itemName: 'RD-5G30-LW',
        suggestions: [],
      },
      {
        sku: 'U-PoE+',
        key: 'upoe+',
        status: 'match',
        itemId: 'i2',
        itemName: 'U-PoE+',
        suggestions: [],
      },
    ];
    const startDates: string[] = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') return checkResult;
      if (id === 'arrivals.importStart') {
        startDates.push((input as { arrivedOn: string }).arrivedOn);
        return { entryId: 'arr-future' };
      }
      if (id === 'arrivals.importRows') {
        return { accepted: (input as { rows: unknown[] }).rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') return { ...savedEntry, id: 'arr-future' };
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');

    const dateInput = screen.getByLabelText(/Tanggal kedatangan/i);
    expect(dateInput).not.toHaveAttribute('max');

    await userEvent.clear(dateInput);
    await userEvent.type(dateInput, '2099-01-01');

    const saveBtn = screen.getByRole('button', { name: 'Simpan' });
    await waitFor(() => expect(saveBtn).toBeEnabled());
    await userEvent.click(saveBtn);

    await waitFor(() => expect(startDates).toEqual(['2099-01-01']));
  });

  test('pemetaan SKU lokal (saran & Lepas) dikirim sebagai skuMap pada checkSkus dan importRows', async () => {
    const checkCalls: Array<{ skuMap?: Array<{ sku: string; itemId: string }> }> = [];
    const rowCalls: Array<{ skuMap?: Array<{ sku: string; itemId: string }> }> = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') {
        const req = input as { skuMap?: Array<{ sku: string; itemId: string }> };
        checkCalls.push({ skuMap: req.skuMap });
        const mappedUpoe = req.skuMap?.find((entry) => entry.sku === 'U-PoE+');
        return [
          {
            sku: 'RD-5G30-LW',
            key: 'rd5g30lw',
            status: 'match',
            itemId: 'i1',
            itemName: 'RD-5G30-LW',
            suggestions: [],
          },
          mappedUpoe
            ? {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'mapped',
                itemId: mappedUpoe.itemId,
                itemName: 'U-PoE',
                suggestions: [],
              }
            : {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'missing',
                itemId: null,
                itemName: null,
                suggestions: [{ itemId: 'item-upoe', name: 'U-PoE' }],
              },
        ] satisfies ArrivalSkuCheckDto[];
      }
      if (id === 'arrivals.importStart') return { entryId: 'arr-mapped' };
      if (id === 'arrivals.importRows') {
        const req = input as {
          rows: unknown[];
          skuMap?: Array<{ sku: string; itemId: string }>;
        };
        rowCalls.push({ skuMap: req.skuMap });
        return { accepted: req.rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') return { ...savedEntry, id: 'arr-mapped' };
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');

    await screen.findByText('Selesaikan 1 SKU yang belum ada tipenya');
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();

    // Klik saran: pemetaan disimpan di state lokal, checkSkus dipanggil ulang membawa skuMap.
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));
    await screen.findByText('Dipetakan ke U-PoE');
    expect(checkCalls[checkCalls.length - 1]?.skuMap).toEqual([
      { sku: 'U-PoE+', itemId: 'item-upoe' },
    ]);

    // Lepas lalu petakan lagi: Lepas menghapus dari state lokal dan kembali missing.
    await userEvent.click(screen.getByRole('button', { name: 'Lepas' }));
    await screen.findByText('Selesaikan 1 SKU yang belum ada tipenya');
    expect(checkCalls[checkCalls.length - 1]?.skuMap).toBeUndefined();

    // Petakan ulang lalu simpan: importRows menerima skuMap yang sama.
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));
    const saveBtn = screen.getByRole('button', { name: 'Simpan' });
    await waitFor(() => expect(saveBtn).toBeEnabled());
    await userEvent.click(saveBtn);

    await waitFor(() => expect(rowCalls).toHaveLength(1));
    expect(rowCalls[0]?.skuMap).toEqual([{ sku: 'U-PoE+', itemId: 'item-upoe' }]);
  });

  test('pengguna hanya arrival:edit (tanpa item:view) dapat memetakan SKU lewat arrivals.itemOptions dan menyimpan impor tanpa memanggil rute item:*', async () => {
    const calledRoutes: string[] = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      calledRoutes.push(id);
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.itemOptions') {
        return {
          items: [
            { id: 'item-upoe', model: 'U-PoE', brandName: 'Ubiquiti', active: true, canEdit: true },
          ],
          nextCursor: null,
        };
      }
      if (id === 'arrivals.checkSkus') {
        const req = input as { skuMap?: Array<{ sku: string; itemId: string }> };
        const mappedUpoe = req.skuMap?.find((entry) => entry.sku === 'U-PoE+');
        return [
          {
            sku: 'RD-5G30-LW',
            key: 'rd5g30lw',
            status: 'match',
            itemId: 'i1',
            itemName: 'RD-5G30-LW',
            suggestions: [],
          },
          mappedUpoe
            ? {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'mapped',
                itemId: mappedUpoe.itemId,
                itemName: 'U-PoE',
                suggestions: [],
              }
            : {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'missing',
                itemId: null,
                itemName: null,
                suggestions: [],
              },
        ] satisfies ArrivalSkuCheckDto[];
      }
      if (id === 'arrivals.importStart') return { entryId: 'arr-arrival-only' };
      if (id === 'arrivals.importRows') {
        return { accepted: (input as { rows: unknown[] }).rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') return { ...savedEntry, id: 'arr-arrival-only' };
      throw new Error(`unexpected api: ${id}`);
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(
      meQueryKey,
      makeMe({
        itemLevel: 'none',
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
              arrival: 'edit',
            },
          },
        ],
      }),
    );

    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');

    // BU otomatis terpilih (hanya 1 BU aktif); SKU U-PoE+ missing, Buat tipe nonaktif.
    await screen.findByText('Selesaikan 1 SKU yang belum ada tipenya');
    expect(screen.getByRole('button', { name: 'Buat tipe' })).toBeDisabled();

    // Pilih tipe yang ada lewat dialog -> memakai arrivals.itemOptions.
    await userEvent.click(screen.getByRole('button', { name: 'Pilih tipe yang ada' }));
    const dialog = await screen.findByRole('dialog');
    await pickLink(screen, 'Tipe di sistem', 'U-PoE');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Petakan' }));

    const saveBtn = screen.getByRole('button', { name: 'Simpan' });
    await waitFor(() => expect(saveBtn).toBeEnabled());
    await userEvent.click(saveBtn);

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith({
        to: '/serial/barang-masuk/$entryId',
        params: { entryId: 'arr-arrival-only' },
      }),
    );
    expect(calledRoutes).toContain('arrivals.itemOptions');
    expect(calledRoutes.some((route) => route.startsWith('items.'))).toBe(false);
  });

  test.each([
    ['NOT_FOUND', 'Entry Barang Masuk tidak ditemukan'],
    ['CONFLICT', 'Serial tersimpan sebagai dua tipe berbeda, ulangi impor'],
  ] as const)(
    'Coba lagi setelah galat %s mereset attempt dan memulai entry baru dari awal',
    async (code, detail) => {
      const checkResult: ArrivalSkuCheckDto[] = [
        {
          sku: 'RD-5G30-LW',
          key: 'rd5g30lw',
          status: 'match',
          itemId: 'i1',
          itemName: 'RD-5G30-LW',
          suggestions: [],
        },
        {
          sku: 'U-PoE+',
          key: 'upoe+',
          status: 'match',
          itemId: 'i2',
          itemName: 'U-PoE+',
          suggestions: [],
        },
      ];
      const startClientIds: string[] = [];
      const rowCalls: Array<{ id: string; chunkIndex: number }> = [];
      let failOnce = true;

      apiMock.mockImplementation(async (id: string, input: unknown) => {
        if (id === 'brands.list') return brands;
        if (id === 'businessUnits.options') return businessUnits;
        if (id === 'arrivals.checkSkus') return checkResult;
        if (id === 'arrivals.importStart') {
          startClientIds.push((input as { clientId: string }).clientId);
          return { entryId: `arr-${startClientIds.length}` };
        }
        if (id === 'arrivals.importRows') {
          const req = input as { id: string; chunkIndex: number; rows: unknown[] };
          rowCalls.push({ id: req.id, chunkIndex: req.chunkIndex });
          if (failOnce) {
            failOnce = false;
            throw new ApiError(code, detail, '-');
          }
          return { accepted: req.rows.length, duplicates: 0, invalid: 0 };
        }
        if (id === 'arrivals.importFinish') {
          return { ...savedEntry, id: (input as { id: string }).id };
        }
        throw new Error(`unexpected api: ${id}`);
      });

      const client = makeClient();
      await act(async () => {
        render(
          <QueryClientProvider client={client}>
            <Suspense fallback={<p>memuat</p>}>
              <ImportEntryStep
                fileName="BK91608.xls"
                sheet={sheet}
                roles={['serial', 'sku', 'carton']}
                onBack={vi.fn()}
                onCancel={vi.fn()}
              />
            </Suspense>
          </QueryClientProvider>,
        );
      });

      await pickLink(screen, 'Brand', 'Ubiquiti');
      await pickLink(screen, 'BU', 'UNF - Ubiquiti');

      const saveBtn = screen.getByRole('button', { name: 'Simpan' });
      await waitFor(() => expect(saveBtn).toBeEnabled());
      await userEvent.click(saveBtn);

      await screen.findByText('Impor gagal');
      expect(startClientIds).toHaveLength(1);

      // Tekan "Coba lagi": wajib membuat clientId baru & entryId baru dari chunk 0.
      await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));

      await waitFor(() =>
        expect(replaceMock).toHaveBeenCalledWith({
          to: '/serial/barang-masuk/$entryId',
          params: { entryId: 'arr-2' },
        }),
      );
      expect(startClientIds).toHaveLength(2);
      expect(startClientIds[1]).not.toBe(startClientIds[0]);
      expect(rowCalls).toEqual([
        { id: 'arr-1', chunkIndex: 0 },
        { id: 'arr-2', chunkIndex: 0 },
      ]);
    },
  );

  test('pemetaan lokal dibuang otomatis bila server mengembalikan SKU itu sebagai missing (Item tujuan tidak lagi valid)', async () => {
    const checkCalls: Array<{ skuMap?: Array<{ sku: string; itemId: string }> }> = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') {
        const req = input as { skuMap?: Array<{ sku: string; itemId: string }> };
        checkCalls.push({ skuMap: req.skuMap });
        const mappedRd = req.skuMap?.find((entry) => entry.sku === 'RD-5G30-LW');
        return [
          mappedRd
            ? {
                sku: 'RD-5G30-LW',
                key: 'rd5g30lw',
                status: 'mapped',
                itemId: mappedRd.itemId,
                itemName: 'RD-5G30',
                suggestions: [],
              }
            : {
                sku: 'RD-5G30-LW',
                key: 'rd5g30lw',
                status: 'missing',
                itemId: null,
                itemName: null,
                suggestions: [{ itemId: 'item-rd', name: 'RD-5G30' }],
              },
          // Server selalu mengembalikan U-PoE+ sebagai missing (Item tujuan pemetaan tidak lagi valid).
          {
            sku: 'U-PoE+',
            key: 'upoe+',
            status: 'missing',
            itemId: null,
            itemName: null,
            suggestions: [{ itemId: 'item-upoe', name: 'U-PoE' }],
          },
        ] satisfies ArrivalSkuCheckDto[];
      }
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');

    await screen.findByText('Selesaikan 2 SKU yang belum ada tipenya');

    // Petakan U-PoE+ ke item yang ternyata sudah tidak valid -> server mengembalikan missing.
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));
    await waitFor(() =>
      expect(checkCalls.some((c) => c.skuMap?.some((e) => e.sku === 'U-PoE+'))).toBe(true),
    );
    expect(await screen.findByText('Selesaikan 2 SKU yang belum ada tipenya')).toBeInTheDocument();
    expect(screen.queryByText('Dipetakan ke U-PoE')).toBeNull();
    // Toast peringatan muncul sekali (tidak dibuang diam-diam).
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(toast.warning).toHaveBeenCalledWith(
      'Pemetaan U-PoE+ tidak berlaku lagi, pilih tipe lain',
    );

    // Saat user memetakan SKU lain (RD-5G30-LW), entri basi U-PoE+ sudah otomatis dibuang dari skuMap.
    await userEvent.click(screen.getByRole('button', { name: 'RD-5G30' }));
    await screen.findByText('Dipetakan ke RD-5G30');
    await waitFor(() =>
      expect(checkCalls[checkCalls.length - 1]?.skuMap).toEqual([
        { sku: 'RD-5G30-LW', itemId: 'item-rd' },
      ]),
    );
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Selesaikan 1 SKU yang belum ada tipenya')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
  });

  test('pemetaan lokal ke SKU yang dikembalikan server berstatus match dibuang otomatis dan tidak ikut terkirim ke importRows', async () => {
    const rowCalls: Array<{ skuMap?: Array<{ sku: string; itemId: string }> }> = [];
    let upoeAutoMatched = false;

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') {
        const req = input as { skuMap?: Array<{ sku: string; itemId: string }> };
        const mappedUpoe = req.skuMap?.find((entry) => entry.sku === 'U-PoE+');
        // Saat skuMap pertama kali dikirim, server sudah menemukan tipe cocok otomatis (`match`)
        // sehingga mengembalikan `match` (mengabaikan skuMap basi).
        if (mappedUpoe) upoeAutoMatched = true;
        return [
          {
            sku: 'RD-5G30-LW',
            key: 'rd5g30lw',
            status: 'match',
            itemId: 'i1',
            itemName: 'RD-5G30-LW',
            suggestions: [],
          },
          upoeAutoMatched
            ? {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'match',
                itemId: 'i-upoe-auto',
                itemName: 'U-PoE+',
                suggestions: [],
              }
            : {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'missing',
                itemId: null,
                itemName: null,
                suggestions: [{ itemId: 'item-upoe-old', name: 'U-PoE' }],
              },
        ] satisfies ArrivalSkuCheckDto[];
      }
      if (id === 'arrivals.importStart') return { entryId: 'arr-pruned-match' };
      if (id === 'arrivals.importRows') {
        const req = input as {
          rows: unknown[];
          skuMap?: Array<{ sku: string; itemId: string }>;
        };
        rowCalls.push({ skuMap: req.skuMap });
        return { accepted: req.rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') return { ...savedEntry, id: 'arr-pruned-match' };
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');

    await screen.findByText('Selesaikan 1 SKU yang belum ada tipenya');
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));

    const saveBtn = screen.getByRole('button', { name: 'Simpan' });
    await waitFor(() => expect(saveBtn).toBeEnabled());
    // Karena statusnya `match` (bukan `missing`), tidak keluar toast peringatan.
    expect(toast.warning).not.toHaveBeenCalled();

    await userEvent.click(saveBtn);

    await waitFor(() => expect(rowCalls).toHaveLength(1));
    expect(rowCalls[0]?.skuMap).toBeUndefined();
  });

  test('galat VALIDATION saat importRows memanggil ulang checkSkus, membuang pemetaan basi, dan tetap menampilkan pesan galat server', async () => {
    let checkCount = 0;
    let itemDeletedOnServer = false;

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') {
        checkCount++;
        const req = input as { skuMap?: Array<{ sku: string; itemId: string }> };
        const mappedUpoe = req.skuMap?.find((entry) => entry.sku === 'U-PoE+');
        return [
          {
            sku: 'RD-5G30-LW',
            key: 'rd5g30lw',
            status: 'match',
            itemId: 'i1',
            itemName: 'RD-5G30-LW',
            suggestions: [],
          },
          mappedUpoe && !itemDeletedOnServer
            ? {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'mapped',
                itemId: mappedUpoe.itemId,
                itemName: 'U-PoE',
                suggestions: [],
              }
            : {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'missing',
                itemId: null,
                itemName: null,
                suggestions: [{ itemId: 'item-upoe', name: 'U-PoE' }],
              },
        ] satisfies ArrivalSkuCheckDto[];
      }
      if (id === 'arrivals.importStart') return { entryId: 'arr-val' };
      if (id === 'arrivals.importRows') {
        itemDeletedOnServer = true;
        throw new ApiError('VALIDATION', 'Tipe pemetaan U-PoE+ sudah tidak aktif', '-');
      }
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');

    await screen.findByText('Selesaikan 1 SKU yang belum ada tipenya');
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));
    const saveBtn = screen.getByRole('button', { name: 'Simpan' });
    await waitFor(() => expect(saveBtn).toBeEnabled());
    const checksBeforeSave = checkCount;

    await userEvent.click(saveBtn);

    // Pesan galat server tampil dan tidak terhapus oleh auto-refresh checkSkus.
    await screen.findByText('Tipe pemetaan U-PoE+ sudah tidak aktif');
    // checkSkus dipanggil ulang dan status U-PoE+ kembali missing + toast peringatan keluar sekali.
    await waitFor(() => expect(checkCount).toBeGreaterThan(checksBeforeSave));
    await screen.findByText('Selesaikan 1 SKU yang belum ada tipenya');
    expect(screen.getByText('Tipe pemetaan U-PoE+ sudah tidak aktif')).toBeInTheDocument();
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(toast.warning).toHaveBeenCalledWith(
      'Pemetaan U-PoE+ tidak berlaku lagi, pilih tipe lain',
    );
    expect(saveBtn).toBeDisabled();
  });

  test('menampilkan peringatan angka panjang di langkah 2 tanpa memblokir tombol Simpan', async () => {
    const big18 = 123456789012345680;
    const warningSheet: ParsedSheet = {
      sheetName: 'MacIDReport',
      header: ['MAC_ID', 'SKU_NO', 'CARTON_ID'],
      rows: [
        ['123456789012345680', 'RD-5G30-LW', 'CZ2607901218'],
        ['BP26060403915', 'RD-5G30-LW', '7.88112E+11'],
      ],
      rowExcelNumbers: [2, 3],
      numericMeta: [
        [{ v: big18, w: '1.23457E+17', z: 'General' }, undefined, undefined],
        undefined,
      ],
    };

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') {
        return [
          {
            sku: 'RD-5G30-LW',
            key: 'rd5g30lw',
            status: 'match',
            itemId: 'i1',
            itemName: 'RD-5G30-LW',
            suggestions: [],
          },
        ] satisfies ArrivalSkuCheckDto[];
      }
      if (id === 'arrivals.importStart') return { entryId: 'arr-warn-ok' };
      if (id === 'arrivals.importRows') {
        return { accepted: (input as { rows: unknown[] }).rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') return { ...savedEntry, id: 'arr-warn-ok' };
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    const { container } = await act(async () =>
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="big.xlsx"
              sheet={warningSheet}
              roles={['serial', 'sku', 'carton']}
              stepper={<div data-testid="stepper">Langkah 2</div>}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      ),
    );

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');

    const alertTitle = screen.getByText('Periksa nilai angka panjang dan notasi ilmiah');
    expect(alertTitle).toBeInTheDocument();
    expect(
      screen.getByText(
        /Ada 2 sel angka panjang atau notasi ilmiah di kolom MAC_ID, CARTON_ID.*Kolom "MAC_ID" baris 2 \(A2: 123456789012345680\), Kolom "CARTON_ID" baris 3 \(C3: 7\.88112E\+11\)/,
      ),
    ).toBeInTheDocument();

    // Posisi Alert berada di bawah stepper dan di ATAS formulir langkah 2.
    const stepperEl = screen.getByTestId('stepper');
    const formEl = container.querySelector('form');
    expect(formEl).not.toBeNull();
    expect(stepperEl.compareDocumentPosition(alertTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      alertTitle.compareDocumentPosition(formEl as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    const saveBtn = screen.getByRole('button', { name: 'Simpan' });
    await waitFor(() => expect(saveBtn).toBeEnabled());
    await userEvent.click(saveBtn);

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith({
        to: '/serial/barang-masuk/$entryId',
        params: { entryId: 'arr-warn-ok' },
      }),
    );
  });

  test('mengganti Brand atau BU mereset skuMap di handler onChange sehingga checkSkus baru tidak membawa skuMap lama', async () => {
    const checkCalls: Array<{
      brandId: string;
      buId: string;
      skuMap?: Array<{ sku: string; itemId: string }>;
    }> = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') {
        const req = input as {
          brandId: string;
          buId: string;
          skuMap?: Array<{ sku: string; itemId: string }>;
        };
        checkCalls.push({ brandId: req.brandId, buId: req.buId, skuMap: req.skuMap });
        const mappedUpoe = req.skuMap?.find((entry) => entry.sku === 'U-PoE+');
        return [
          {
            sku: 'RD-5G30-LW',
            key: 'rd5g30lw',
            status: 'match',
            itemId: 'i1',
            itemName: 'RD-5G30-LW',
            suggestions: [],
          },
          mappedUpoe
            ? {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'mapped',
                itemId: mappedUpoe.itemId,
                itemName: 'U-PoE',
                suggestions: [],
              }
            : {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'missing',
                itemId: null,
                itemName: null,
                suggestions: [{ itemId: 'item-upoe', name: 'U-PoE' }],
              },
        ] satisfies ArrivalSkuCheckDto[];
      }
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');
    await screen.findByText('Selesaikan 1 SKU yang belum ada tipenya');

    // Petakan U-PoE+ pada Brand b1 + BU bu-a.
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));
    await screen.findByText('Dipetakan ke U-PoE');

    // Ganti Brand ke b2 (MikroTik): panggilan checkSkus untuk b2 TIDAK boleh pernah membawa skuMap lama.
    await pickLink(screen, 'Brand', 'MikroTik');
    await waitFor(() => expect(checkCalls.some((c) => c.brandId === 'b2')).toBe(true));
    const b2Calls = checkCalls.filter((c) => c.brandId === 'b2');
    expect(b2Calls).toHaveLength(1);
    expect(b2Calls[0]?.skuMap).toBeUndefined();

    // Petakan lagi pada b2 + bu-a lalu ganti BU ke bu-b (Wholesale).
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));
    await screen.findByText('Dipetakan ke U-PoE');
    await pickLink(screen, 'BU', 'WHL - Wholesale');
    await waitFor(() => expect(checkCalls.some((c) => c.buId === 'bu-b')).toBe(true));
    const buBCalls = checkCalls.filter((c) => c.buId === 'bu-b');
    expect(buBCalls).toHaveLength(1);
    expect(buBCalls[0]?.skuMap).toBeUndefined();
  });

  test('saat offline (paused) dengan cache basi missing, pemetaan lokal tidak di-prune dan tombol Coba lagi memulihkan error checkSkus', async () => {
    const checkCalls: Array<{ skuMap?: Array<{ sku: string; itemId: string }> }> = [];
    let failCheck = false;

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') {
        const req = input as { skuMap?: Array<{ sku: string; itemId: string }> };
        checkCalls.push({ skuMap: req.skuMap });
        if (failCheck) throw new Error('Jaringan putus');
        const mappedUpoe = req.skuMap?.find((entry) => entry.sku === 'U-PoE+');
        return [
          {
            sku: 'RD-5G30-LW',
            key: 'rd5g30lw',
            status: 'match',
            itemId: 'i1',
            itemName: 'RD-5G30-LW',
            suggestions: [],
          },
          mappedUpoe
            ? {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'mapped',
                itemId: mappedUpoe.itemId,
                itemName: 'U-PoE',
                suggestions: [],
              }
            : {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'missing',
                itemId: null,
                itemName: null,
                suggestions: [{ itemId: 'item-upoe', name: 'U-PoE' }],
              },
        ] satisfies ArrivalSkuCheckDto[];
      }
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    // Siapkan cache basi `missing` untuk kunci ber-skuMap agar saat offline (paused) data lama terlihat.
    client.setQueryData(
      ['arrival', 'sku-check', 'b1', 'bu-a', 'RD-5G30-LW\x1fU-PoE+', 'u poe+=item-upoe'],
      [
        {
          sku: 'RD-5G30-LW',
          key: 'rd5g30lw',
          status: 'match',
          itemId: 'i1',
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
      ] satisfies ArrivalSkuCheckDto[],
    );

    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');
    await screen.findByText('Selesaikan 1 SKU yang belum ada tipenya');

    // Masuk mode offline lalu petakan U-PoE+: query paused dengan cache basi `missing`, skuMap TIDAK boleh dibuang.
    act(() => {
      onlineManager.setOnline(false);
    });
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));
    await screen.findByText('Pemeriksaan SKU tertunda karena tidak ada koneksi.');
    expect(toast.warning).not.toHaveBeenCalled();

    // Kembali online tetapi server gagal sekali -> tombol Coba lagi di SkuCheckTable memanggil refresh.
    failCheck = true;
    act(() => {
      onlineManager.setOnline(true);
    });
    await screen.findByText('Gagal memeriksa SKU');
    expect(toast.warning).not.toHaveBeenCalled();

    failCheck = false;
    await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    await screen.findByText('Dipetakan ke U-PoE');
    expect(checkCalls[checkCalls.length - 1]?.skuMap).toEqual([
      { sku: 'U-PoE+', itemId: 'item-upoe' },
    ]);
  });

  test('refetch checkSkus yang gagal jaringan tidak membuang pemetaan lokal dan tidak memunculkan toast tidak berlaku lagi', async () => {
    const checkCalls: Array<{ skuMap?: Array<{ sku: string; itemId: string }> }> = [];
    let failMappedCheck = false;

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'brands.list') return brands;
      if (id === 'businessUnits.options') return businessUnits;
      if (id === 'arrivals.checkSkus') {
        const req = input as { skuMap?: Array<{ sku: string; itemId: string }> };
        checkCalls.push({ skuMap: req.skuMap });
        const mappedUpoe = req.skuMap?.find((entry) => entry.sku === 'U-PoE+');
        if (mappedUpoe && failMappedCheck) {
          throw new Error('Koneksi terputus');
        }
        return [
          {
            sku: 'RD-5G30-LW',
            key: 'rd5g30lw',
            status: 'match',
            itemId: 'i1',
            itemName: 'RD-5G30-LW',
            suggestions: [],
          },
          mappedUpoe
            ? {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'mapped',
                itemId: mappedUpoe.itemId,
                itemName: 'U-PoE',
                suggestions: [],
              }
            : {
                sku: 'U-PoE+',
                key: 'upoe+',
                status: 'missing',
                itemId: null,
                itemName: null,
                suggestions: [{ itemId: 'item-upoe', name: 'U-PoE' }],
              },
        ] satisfies ArrivalSkuCheckDto[];
      }
      throw new Error(`unexpected api: ${id}`);
    });

    const client = makeClient();
    // Sediakan hasil cache basi (`missing`) untuk kunci yang memuat pemetaan U-PoE+,
    // sehingga saat refetch gagal jaringan, query masih memegang data lama `missing` + `error` non-null.
    client.setQueryData(
      ['arrival', 'sku-check', 'b1', 'bu-a', 'RD-5G30-LW\x1fU-PoE+', 'u poe+=item-upoe'],
      [
        {
          sku: 'RD-5G30-LW',
          key: 'rd5g30lw',
          status: 'match',
          itemId: 'i1',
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
      ] satisfies ArrivalSkuCheckDto[],
    );

    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <Suspense fallback={<p>memuat</p>}>
            <ImportEntryStep
              fileName="BK91608.xls"
              sheet={sheet}
              roles={['serial', 'sku', 'carton']}
              onBack={vi.fn()}
              onCancel={vi.fn()}
            />
          </Suspense>
        </QueryClientProvider>,
      );
    });

    await pickLink(screen, 'Brand', 'Ubiquiti');
    await pickLink(screen, 'BU', 'UNF - Ubiquiti');
    await screen.findByText('Selesaikan 1 SKU yang belum ada tipenya');

    // Aktifkan kegagalan jaringan lalu petakan U-PoE+ -> refetch gagal sambil memegang data basi `missing`.
    failMappedCheck = true;
    await userEvent.click(screen.getByRole('button', { name: 'U-PoE' }));

    await screen.findByText('Pemeriksaan SKU gagal. Muat ulang sebelum menyimpan.');
    expect(toast.warning).not.toHaveBeenCalled();

    // Pulihkan jaringan dan refetch ulang query aktif: pemetaan U-PoE+ masih ada di skuMap (tidak terbuang).
    failMappedCheck = false;
    await act(async () => {
      await client.refetchQueries({ queryKey: ['arrival', 'sku-check'], type: 'active' });
    });

    await screen.findByText('Dipetakan ke U-PoE');
    expect(toast.warning).not.toHaveBeenCalled();
    expect(checkCalls[checkCalls.length - 1]?.skuMap).toEqual([
      { sku: 'U-PoE+', itemId: 'item-upoe' },
    ]);
  });
});
