import type { ArrivalSummaryDto } from '@shared/contract';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';
import { ArrivalsTable } from './arrivals-table';

const ENTRY_1: ArrivalSummaryDto = {
  id: 'arr-1',
  number: 'BM/UNF/2612-0003',
  status: 'active',
  arrivedOn: '2026-12-18',
  poNumber: 'CO1021215',
  brandId: 'br-1',
  brandName: 'Ubiquiti',
  buId: 'bu-1',
  buCode: 'UNF',
  buName: 'Ubiquiti',
  fileName: 'BK91608.xls',
  rowCount: 641,
  itemCount: 24,
  cartonCount: 183,
  createdAt: '2026-12-18T07:00:00.000Z',
  createdBy: 'Rahmad',
  updatedAt: '2026-12-18T07:00:00.000Z',
  updatedBy: 'Rahmad',
};

const ENTRY_2: ArrivalSummaryDto = {
  ...ENTRY_1,
  id: 'arr-2',
  number: 'BM/UNF/2612-0002',
  arrivedOn: '2026-12-11',
  poNumber: '',
  rowCount: 120,
  itemCount: 5,
  cartonCount: 12,
  createdBy: 'Dewi',
  deleted: { deletedAt: '2026-12-18T08:00:00.000Z', deletedBy: 'Rahmad' },
};

let media: ReturnType<typeof mockMatchMedia> | undefined;

afterEach(() => {
  media?.restore();
  media = undefined;
  window.innerWidth = 1024;
});

test('merender semua kolom, tautan No Entry, format BU, "—" saat No PO kosong, dan badge Terhapus', async () => {
  await renderInRouter(<ArrivalsTable entries={[ENTRY_1, ENTRY_2]} />);
  const table = await screen.findByRole('table', { name: 'Daftar Barang Masuk' });
  const headers = within(table)
    .getAllByRole('columnheader')
    .map((th) => th.textContent?.trim());
  expect(headers).toEqual([
    'No Entry',
    'Tanggal',
    'No PO',
    'Brand',
    'BU',
    'Serial',
    'Tipe',
    'Dibuat oleh',
  ]);
  const [row1, row2] = within(table).getAllByRole('row').slice(1) as [HTMLElement, HTMLElement];
  expect(within(row1).getByRole('link', { name: 'BM/UNF/2612-0003' })).toHaveAttribute(
    'href',
    '/serial/barang-masuk/arr-1',
  );
  expect(row1).toHaveTextContent('18 Des 2026');
  expect(row1).toHaveTextContent('CO1021215');
  expect(row1).toHaveTextContent('Ubiquiti');
  expect(row1).toHaveTextContent('UNF - Ubiquiti');
  expect(row1).toHaveTextContent('641');
  expect(row1).toHaveTextContent('24');
  expect(row1).toHaveTextContent('Rahmad');

  expect(within(row2).getByRole('link', { name: 'BM/UNF/2612-0002' })).toHaveAttribute(
    'href',
    '/serial/barang-masuk/arr-2',
  );
  expect(within(row2).getByText('Terhapus')).toBeInTheDocument();
  expect(within(row2).getByText('—')).toBeInTheDocument();
});

test('klik baris tabel membuka halaman detail entry (rowTo)', async () => {
  const { router } = await renderInRouter(<ArrivalsTable entries={[ENTRY_1]} />);
  const table = await screen.findByRole('table', { name: 'Daftar Barang Masuk' });
  const cell = within(table).getByText('CO1021215');
  await userEvent.click(cell);
  await waitFor(() => expect(router.state.location.pathname).toBe('/serial/barang-masuk/arr-1'));
});

test('ponsel (< 768 px) merender kartu tanpa tabel', async () => {
  window.innerWidth = 360;
  media = mockMatchMedia(false);
  await renderInRouter(<ArrivalsTable entries={[ENTRY_1, ENTRY_2]} />);
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getByRole('link', { name: 'BM/UNF/2612-0003' })).toHaveAttribute(
    'href',
    '/serial/barang-masuk/arr-1',
  );
  // Kolom penting saja (No PO dan BU disembunyikan) sampai "Tampilkan kolom lain" ditekan.
  expect(screen.queryByText('CO1021215')).toBeNull();
  expect(screen.queryAllByText('UNF - Ubiquiti')).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Tampilkan kolom lain' }));
  expect(screen.getByText('CO1021215')).toBeInTheDocument();
  expect(screen.getAllByText('UNF - Ubiquiti')).toHaveLength(2);
  await userEvent.click(screen.getByRole('button', { name: 'Sembunyikan kolom lain' }));
  expect(screen.queryByText('CO1021215')).toBeNull();
});
