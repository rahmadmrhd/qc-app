import type { ArrivalDto, MeDto } from '@shared/contract';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { STALE_SAVE_MESSAGE } from '@/modules/sticker/lib/stale';
import { makeMe } from '@/test/make-me';
import { clickMoreAction, hasNoMoreActions } from '@/test/more-actions';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), pop: vi.fn() }));
vi.mock('@/hooks/use-stack-navigation', () => ({ useStackNavigation: () => nav }));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock, Toaster: () => null }));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));
vi.mock('@/modules/markdown/wysiwyg-editor', () => ({
  WysiwygEditor: (props: {
    id: string;
    value: string;
    onChange: (value: string) => void;
    labelledBy?: string;
    mode?: string;
  }) => (
    <textarea
      id={props.id}
      aria-labelledby={props.labelledBy}
      data-mode={props.mode}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));

import { ArrivalDetailView } from './arrival-detail-view';

const ENTRY: ArrivalDto = {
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
  fileName: 'BK91608 mac id ok.xls',
  rowCount: 641,
  itemCount: 24,
  cartonCount: 183,
  note: 'Kedatangan **gelombang 2** dari distributor.',
  groups: [
    { itemId: 'item-lbe', itemName: 'LBE-M5-23', count: 80, recordedCount: 31 },
    { itemId: 'item-af', itemName: 'AF-5G30-S45', count: 26, recordedCount: 9 },
  ],
  canEdit: true,
  createdAt: '2026-12-18T07:02:00.000Z',
  createdBy: 'Rahmad',
  updatedAt: '2026-12-18T07:20:00.000Z',
  updatedBy: 'Rahmad',
};

let current: ArrivalDto;

beforeEach(() => {
  apiMock.mockReset();
  nav.pop.mockReset();
  nav.push.mockReset();
  nav.replace.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  current = structuredClone(ENTRY);
  me = makeMe({ permissions: { item: 'view', access: 'view', arrival: 'edit' } });
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'arrivals.get') return structuredClone(current);
    if (id === 'activity.list') {
      return {
        entries: [
          {
            id: 'act-1',
            ts: '2026-12-18T07:02:00.000Z',
            actor: 'Rahmad',
            action: 'arrival.import',
          },
        ],
        nextCursor: null,
      };
    }
    if (id === 'arrivals.update') {
      current = {
        ...current,
        arrivedOn: input.arrivedOn as string,
        poNumber: input.poNumber as string,
        note: input.note as string,
        updatedAt: '2026-12-18T08:00:00.000Z',
      };
      return structuredClone(current);
    }
    if (id === 'arrivals.remove') return { id: current.id };
    if (id === 'arrivals.restore') {
      const { deleted: _deleted, ...rest } = current;
      current = rest;
      return structuredClone(current);
    }
    throw new Error(`api tak terduga: ${id}`);
  });
});

test('merender ringkasan, catatan Markdown, grup terurut, ViewMeta, dan ActivityLog kind arrival', async () => {
  await renderInRouter(<ArrivalDetailView entryId="arr-1" />);
  expect(
    await screen.findByRole('heading', { level: 1, name: 'BM/UNF/2612-0003' }),
  ).toBeInTheDocument();
  expect(screen.getByText('18 Des 2026')).toBeInTheDocument();
  expect(screen.getByText('CO1021215')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Ubiquiti' })).toHaveAttribute(
    'href',
    '/item/brands/br-1',
  );
  expect(screen.getByRole('link', { name: 'UNF - Ubiquiti' })).toHaveAttribute(
    'href',
    '/access/business-units/bu-1',
  );
  expect(screen.getByText('641 serial · 24 tipe · 183 karton')).toBeInTheDocument();
  expect(screen.getByText('BK91608 mac id ok.xls')).toBeInTheDocument();
  expect(screen.getByText('gelombang 2').tagName).toBe('STRONG');

  // Panel samping memuat ActivityLog kind="arrival".
  await waitFor(() =>
    expect(apiMock).toHaveBeenCalledWith(
      'activity.list',
      expect.objectContaining({ kind: 'arrival', id: 'arr-1' }),
    ),
  );
});

test('aksi Ubah membuka dialog, menyimpan perubahan, dan menampilkan pesan data basi pada konflik 412', async () => {
  await renderInRouter(<ArrivalDetailView entryId="arr-1" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Ubah' }));
  const dialog = await screen.findByRole('alertdialog');
  const poInput = within(dialog).getByLabelText('No PO');
  await userEvent.clear(poInput);
  await userEvent.type(poInput, 'CO9999');

  const original = apiMock.getMockImplementation();
  let attempt = 0;
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'arrivals.update' && attempt === 0) {
      attempt++;
      throw new ApiError('CONFLICT', 'basi', '-', undefined, { status: 412 });
    }
    return original?.(id, input);
  });

  await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(STALE_SAVE_MESSAGE);

  // Percobaan berikutnya berhasil dan menutup dialog.
  await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(apiMock).toHaveBeenCalledWith(
    'arrivals.update',
    expect.objectContaining({
      id: 'arr-1',
      expectedUpdatedAt: '2026-12-18T07:20:00.000Z',
      poNumber: 'CO9999',
    }),
  );
});

test('aksi Hapus ada di Aksi lainnya, konfirmasi lalu kembali ke daftar dengan toast Pulihkan', async () => {
  await renderInRouter(<ArrivalDetailView entryId="arr-1" />);
  await screen.findByRole('button', { name: 'Ubah' });
  expect(screen.queryByRole('button', { name: 'Hapus' })).toBeNull();

  await clickMoreAction('Hapus');
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog).toHaveTextContent('Hapus 1 entry Barang Masuk?');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Hapus' }));

  await waitFor(() => expect(apiMock).toHaveBeenCalledWith('arrivals.remove', { id: 'arr-1' }));
  expect(nav.pop).toHaveBeenCalledWith({ to: '/serial/barang-masuk' });
  expect(toastMock.success).toHaveBeenCalledWith(
    'Dihapus',
    expect.objectContaining({ action: expect.objectContaining({ label: 'Pulihkan' }) }),
  );
});

test('entry terhapus menampilkan DeletedBanner dan tombol Pulihkan memanggil arrivals.restore', async () => {
  current = {
    ...ENTRY,
    deleted: { deletedAt: '2026-12-18T08:00:00.000Z', deletedBy: 'Rahmad' },
  };
  await renderInRouter(<ArrivalDetailView entryId="arr-1" />);
  expect(await screen.findByText('Data ini sudah dihapus')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ubah' })).toBeNull();

  const restoreButtons = screen.getAllByRole('button', { name: 'Pulihkan' });
  await userEvent.click(restoreButtons[0] as HTMLElement);
  await waitFor(() => expect(apiMock).toHaveBeenCalledWith('arrivals.restore', { id: 'arr-1' }));
});

test('pembaca tanpa hak edit tidak melihat tombol Ubah maupun Hapus', async () => {
  current = { ...ENTRY, canEdit: false };
  me = makeMe({ permissions: { arrival: 'view' } });
  await renderInRouter(<ArrivalDetailView entryId="arr-1" />);
  expect(
    await screen.findByRole('heading', { level: 1, name: 'BM/UNF/2612-0003' }),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ubah' })).toBeNull();
  expect(hasNoMoreActions()).toBe(true);
});
