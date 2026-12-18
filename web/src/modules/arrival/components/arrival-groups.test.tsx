import type { ArrivalGroupDto, ArrivalRowDto, ListArrivalRowsInput } from '@shared/contract';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));

import { ArrivalGroups } from './arrival-groups';

const GROUPS: ArrivalGroupDto[] = [
  { itemId: 'item-lbe', itemName: 'LBE-M5-23', count: 3, recordedCount: 2 },
  { itemId: 'item-af', itemName: 'AF-5G30-S45', count: 1, recordedCount: 0 },
];

const ROWS_PAGE_1: ArrivalRowDto[] = [
  {
    id: 'r1',
    serial: '58D61FE6DE6C',
    sku: 'LBE-M5-23',
    itemId: 'item-lbe',
    itemName: 'LBE-M5-23',
    cartonId: 'CK2609103DDC',
    serialId: 'ser-1',
  },
  {
    id: 'r2',
    serial: '58D61FEA6AF7',
    sku: 'LBE-M5-23',
    itemId: 'item-lbe',
    itemName: 'LBE-M5-23',
    cartonId: 'CK2609103DCA',
    serialId: null,
  },
];

const ROWS_PAGE_2: ArrivalRowDto[] = [
  {
    id: 'r3',
    serial: '58D61FEA651B',
    sku: 'LBE-M5-23',
    itemId: 'item-lbe',
    itemName: 'LBE-M5-23',
    cartonId: 'CK2609103DB3',
    serialId: 'ser-3',
  },
];

let media: ReturnType<typeof mockMatchMedia> | undefined;

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: ListArrivalRowsInput) => {
    if (id !== 'arrivals.rows') throw new Error(`api tak terduga: ${id}`);
    if (input.q) {
      const term = input.q.toLowerCase();
      const all = [...ROWS_PAGE_1, ...ROWS_PAGE_2];
      return {
        items: all.filter(
          (row) =>
            (!input.itemId || row.itemId === input.itemId) &&
            (row.serial.toLowerCase().includes(term) || row.cartonId.toLowerCase().includes(term)),
        ),
        nextCursor: null,
      };
    }
    if (input.cursor === 'c2') {
      return { items: ROWS_PAGE_2, nextCursor: null };
    }
    return { items: ROWS_PAGE_1, nextCursor: 'c2' };
  });
});

afterEach(() => {
  media?.restore();
  media = undefined;
  window.innerWidth = 1024;
});

test('grup tampil terurut AF-5G30-S45 sebelum LBE-M5-23 dan memuat baris saat dibuka', async () => {
  await renderInRouter(<ArrivalGroups entryId="arr-1" groups={GROUPS} />);
  const container = screen.getByTestId('arrival-groups');
  const buttons = within(container).getAllByRole('button');
  expect(buttons[0]).toHaveTextContent('AF-5G30-S45');
  expect(buttons[1]).toHaveTextContent('LBE-M5-23');
  // Belum dibuka: tidak ada permintaan baris.
  expect(apiMock).not.toHaveBeenCalled();

  await userEvent.click(buttons[1] as HTMLElement);
  const link = await screen.findByRole('link', { name: '58D61FE6DE6C' });
  expect(link).toHaveAttribute('href', '/serial/ser-1');
  // Baris tanpa serialId tampil sebagai teks biasa, bukan tautan.
  expect(screen.getByText('58D61FEA6AF7')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '58D61FEA6AF7' })).toBeNull();
  expect(screen.getByText('CK2609103DDC')).toBeInTheDocument();
});

test('Muat lebih banyak mengambil halaman berikutnya dan menambah baris', async () => {
  await renderInRouter(<ArrivalGroups entryId="arr-1" groups={GROUPS} />);
  await userEvent.click(screen.getByRole('button', { name: /LBE-M5-23/ }));
  await screen.findByRole('link', { name: '58D61FE6DE6C' });

  await userEvent.click(screen.getByRole('button', { name: 'Muat lebih banyak' }));
  expect(await screen.findByRole('link', { name: '58D61FEA651B' })).toHaveAttribute(
    'href',
    '/serial/ser-3',
  );
  expect(apiMock).toHaveBeenCalledWith('arrivals.rows', {
    id: 'arr-1',
    itemId: 'item-lbe',
    cursor: 'c2',
  });
  expect(screen.queryByRole('button', { name: 'Muat lebih banyak' })).toBeNull();
});

test('pencarian menyaring berdasarkan serial atau karton pada grup terbuka', async () => {
  await renderInRouter(<ArrivalGroups entryId="arr-1" groups={GROUPS} />);
  await userEvent.click(screen.getByRole('button', { name: /LBE-M5-23/ }));
  await screen.findByRole('link', { name: '58D61FE6DE6C' });

  await userEvent.type(screen.getByRole('searchbox', { name: 'Cari serial atau karton' }), '6AF7');
  await waitFor(() =>
    expect(apiMock).toHaveBeenCalledWith('arrivals.rows', {
      id: 'arr-1',
      itemId: 'item-lbe',
      q: '6AF7',
    }),
  );
  expect(await screen.findByText('58D61FEA6AF7')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '58D61FE6DE6C' })).toBeNull();
});

test('ponsel (< 768 px) menampilkan daftar tanpa tabel saat grup dibuka', async () => {
  window.innerWidth = 360;
  media = mockMatchMedia(false);
  await renderInRouter(<ArrivalGroups entryId="arr-1" groups={GROUPS} />);
  await userEvent.click(screen.getByRole('button', { name: /LBE-M5-23/ }));
  expect(await screen.findByRole('link', { name: '58D61FE6DE6C' })).toHaveAttribute(
    'href',
    '/serial/ser-1',
  );
  expect(screen.queryByRole('table')).toBeNull();
});
