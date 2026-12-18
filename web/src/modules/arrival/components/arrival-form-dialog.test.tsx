import type { ArrivalDto } from '@shared/contract';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/modules/markdown/wysiwyg-editor', () => ({
  WysiwygEditor: ({
    id,
    value,
    onChange,
  }: {
    id: string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      id={id}
      aria-label="Catatan"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

import { STALE_SAVE_MESSAGE } from '@/modules/sticker/lib/stale';
import { arrivalKeys } from '../keys';
import { arrivalQueryOptions } from '../queries';
import { ArrivalFormDialog } from './arrival-form-dialog';

const baseEntry: ArrivalDto = {
  id: 'arr-1',
  number: 'BM/UNF/2612-0001',
  status: 'active',
  arrivedOn: '2026-12-15',
  poNumber: 'PO-LAMA',
  brandId: 'b1',
  brandName: 'Ubiquiti',
  buId: 'bu-a',
  buCode: 'UNF',
  buName: 'Ubiquiti',
  fileName: 'arrival.xlsx',
  rowCount: 10,
  itemCount: 2,
  cartonCount: 3,
  createdAt: '2026-12-15T00:00:00.000Z',
  createdBy: 'dev@test',
  updatedAt: '2026-12-15T01:00:00.000Z',
  updatedBy: 'dev@test',
  note: 'Catatan lama',
  groups: [],
  canEdit: true,
};

function makeStaleError() {
  return new ApiError(
    'CONFLICT',
    'Entry Barang Masuk sudah berubah, muat ulang halaman',
    '-',
    undefined,
    { status: 412 },
  );
}

function CachedDialogHarness({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { data } = useQuery(arrivalQueryOptions(baseEntry.id));
  if (!data) return null;
  return <ArrivalFormDialog open={open} onOpenChange={onOpenChange} entry={data} />;
}

beforeEach(() => {
  apiMock.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});

describe('ArrivalFormDialog (useFrozen & galat 412)', () => {
  test('setelah galat 412 dan entry berubah di cache, isian dan pesan basi tetap tampil serta simpan ulang ditolak lagi', async () => {
    const updatedServerEntry: ArrivalDto = {
      ...baseEntry,
      poNumber: 'PO-ORANG-LAIN',
      note: 'Diubah orang lain',
      updatedAt: '2026-12-15T02:00:00.000Z',
    };
    const updateCalls: Array<{ expectedUpdatedAt: string; poNumber: string }> = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'arrivals.get') return updatedServerEntry;
      if (id === 'arrivals.update') {
        const req = input as { expectedUpdatedAt: string; poNumber: string };
        updateCalls.push({ expectedUpdatedAt: req.expectedUpdatedAt, poNumber: req.poNumber });
        if (req.expectedUpdatedAt !== updatedServerEntry.updatedAt) {
          throw makeStaleError();
        }
        return { ...updatedServerEntry, poNumber: req.poNumber };
      }
      throw new Error(`unexpected api: ${id}`);
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
    });
    client.setQueryData(arrivalKeys.one(baseEntry.id), baseEntry);

    const onOpenChange = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <CachedDialogHarness open onOpenChange={onOpenChange} />
      </QueryClientProvider>,
    );

    const poInput = await screen.findByLabelText('No PO');
    expect(poInput).toHaveValue('PO-LAMA');

    await userEvent.clear(poInput);
    await userEvent.type(poInput, 'PO-SAYA');

    // Simpan pertama: gagal 412 lalu invalidasi query memuat entry versi terbaru ke cache.
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(STALE_SAVE_MESSAGE);
    await waitFor(() =>
      expect(client.getQueryData<ArrivalDto>(arrivalKeys.one(baseEntry.id))?.updatedAt).toBe(
        '2026-12-15T02:00:00.000Z',
      ),
    );

    // Isian pengguna dan pesan basi HARUS tetap tampil (form tidak ter-remount).
    expect(screen.getByLabelText('No PO')).toHaveValue('PO-SAYA');
    expect(screen.getByRole('alert')).toHaveTextContent(STALE_SAVE_MESSAGE);

    // Simpan ulang tanpa menutup dialog tetap mengirim expectedUpdatedAt lama (ditolak lagi).
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));

    await waitFor(() => expect(updateCalls).toHaveLength(2));
    expect(updateCalls[0]).toEqual({
      expectedUpdatedAt: '2026-12-15T01:00:00.000Z',
      poNumber: 'PO-SAYA',
    });
    expect(updateCalls[1]).toEqual({
      expectedUpdatedAt: '2026-12-15T01:00:00.000Z',
      poNumber: 'PO-SAYA',
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(STALE_SAVE_MESSAGE);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  test('mengizinkan tanggal kedatangan di masa depan (keputusan pemilik D2)', async () => {
    const savedDates: string[] = [];
    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'arrivals.update') {
        const req = input as { arrivedOn: string };
        savedDates.push(req.arrivedOn);
        return { ...baseEntry, arrivedOn: req.arrivedOn, updatedAt: '2026-12-15T03:00:00.000Z' };
      }
      throw new Error(`unexpected api: ${id}`);
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
    });
    const onOpenChange = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <ArrivalFormDialog open onOpenChange={onOpenChange} entry={baseEntry} />
      </QueryClientProvider>,
    );

    const dateInput = await screen.findByLabelText(/Tanggal kedatangan/i);
    expect(dateInput).not.toHaveAttribute('max');

    await userEvent.clear(dateInput);
    await userEvent.type(dateInput, '2099-01-01');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));

    await waitFor(() => expect(savedDates).toEqual(['2099-01-01']));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
