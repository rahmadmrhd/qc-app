import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Defaults } from '../lib/draft';
import type { QcsnImport } from '../lib/qcsn';
import { testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => testMe() }));
const readSheetTabs = vi.hoisted(() => vi.fn());
vi.mock('@/modules/arrival/lib/read-sheet', async (original) => ({
  ...(await original<typeof import('@/modules/arrival/lib/read-sheet')>()),
  readSheetTabs,
}));

import { ImportSheetDialog } from './import-sheet-dialog';

const defaults: Defaults = {
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  buId: 'b1',
  buLabel: 'BU1',
  testDate: '2026-01-02',
  locationId: 'l1',
  locationLabel: 'Jakarta',
  sample: false,
  note: '',
};

beforeEach(() => {
  apiMock.mockImplementation((id: string) => {
    if (id === 'serials.fetchSheet') {
      return Promise.resolve({
        bytes: new Uint8Array([0x50, 0x4b]),
        mime: 'x',
        filename: 'QC Januari 2026.xlsx',
      });
    }
    if (id === 'serials.itemOptions') {
      return Promise.resolve({
        items: [
          { id: 'i2', label: 'Ubiquiti U6', model: 'U6', buIds: [], buOptions: [], proofMin: 1 },
        ],
        nextCursor: null,
      });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
  readSheetTabs.mockResolvedValue({
    date1904: false,
    tabs: [
      {
        sheetName: '2',
        header: ['Serial', 'Tipe'],
        rows: [
          ['sn1', 'u6'],
          ['sn2', ''],
        ],
      },
      { sheetName: 'Rekap', header: ['Serial', 'Tipe'], rows: [['sn3', '']] },
    ],
  });
});

afterEach(() => apiMock.mockReset());

async function open(capacity = 1000) {
  const onImport = vi.fn<(result: QcsnImport, name: string) => void>();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ImportSheetDialog
        open
        onOpenChange={() => undefined}
        defaults={defaults}
        capacity={capacity}
        onImport={onImport}
      />
    </QueryClientProvider>,
  );
  await userEvent.type(
    screen.getByLabelText('Atau tautan Google Spreadsheet'),
    'https://docs.google.com/spreadsheets/d/abc/edit',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Ambil' }));
  return onImport;
}

test('tautan: tab dengan nama tak terbaca tidak ikut, Tipe dicocokkan, sisanya Item Default, tanpa stiker', async () => {
  const onImport = await open();
  expect(await screen.findByText(/Nama tab tidak terbaca sebagai tanggal/)).toBeInTheDocument();
  const add = await screen.findByRole('button', { name: 'Tambahkan 2 baris' });
  await waitFor(() => expect(add).toBeEnabled());
  await userEvent.click(add);
  expect(onImport).toHaveBeenCalledTimes(1);
  expect(onImport.mock.calls[0]?.[0].rows).toEqual([
    expect.objectContaining({ serial: 'SN1', itemId: 'i2', testDate: '2026-01-02', stickers: [] }),
    expect.objectContaining({ serial: 'SN2', itemId: 'i1', locationId: 'l1' }),
  ]);
});

test('melebihi sisa draft: tombol Tambahkan nonaktif dengan alasan', async () => {
  await open(1);
  expect(await screen.findByText(/melebihi sisa draft \(1 baris\)/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tambahkan 2 baris' })).toBeDisabled();
});

test('tab yang menyebut bulan lain tidak dicentang; pencocokan Tipe tak melewati batas server', async () => {
  readSheetTabs.mockResolvedValue({
    date1904: false,
    tabs: [
      { sheetName: '2', header: ['Serial', 'Tipe'], rows: [['sn1', 'u6']] },
      { sheetName: '3 Feb', header: ['Serial', 'Tipe'], rows: [['sn2', '']] },
    ],
  });
  await open();
  expect(await screen.findByRole('button', { name: 'Tambahkan 1 baris' })).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: '3 Feb' })).toBeDisabled();
  expect(screen.getByText(/menyebut bulan atau tahun lain/)).toBeInTheDocument();
  expect(apiMock).toHaveBeenCalledWith('serials.itemOptions', { query: 'u6', limit: 50 });
});

test('Tipe tak dikenal menahan impor sampai Itemnya dipilih', async () => {
  readSheetTabs.mockResolvedValue({
    date1904: false,
    tabs: [{ sheetName: '2', header: ['Serial', 'Tipe'], rows: [['sn1', 'XYZ']] }],
  });
  const onImport = await open();
  const pick = await screen.findByRole('button', { name: /Pakai Item Default .* untuk 1 tipe/ });
  const add = screen.getByRole('button', { name: 'Tambahkan 1 baris' });
  expect(add).toBeDisabled();
  await userEvent.click(pick);
  await userEvent.click(add);
  expect(onImport.mock.calls[0]?.[0].rows).toEqual([
    expect.objectContaining({ serial: 'SN1', itemId: 'i1' }),
  ]);
});
