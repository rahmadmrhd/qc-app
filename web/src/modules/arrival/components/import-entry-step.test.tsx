import type {
  ArrivalDto,
  ArrivalSkuCheckDto,
  BrandDto,
  BusinessUnitOptionDto,
} from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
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
  replaceMock.mockReset();
  isDesktopMock.mockReturnValue(true);
  isMobileMock.mockReturnValue(false);
  resetUnsavedChangesForTests();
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
});
