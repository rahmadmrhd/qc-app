import type { SerialDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { optionsApi, TEST_ITEMS, testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => testMe() }));

import { EditSerialDialog } from './edit-serial-dialog';

// Item i1 dijadikan berpasangan (tipe baru ditandai pair); i2 tetap bernomor satu.
const PAIR_ITEMS = TEST_ITEMS.map((item) =>
  item.id === 'i1' ? { ...item, serialCount: 2 as const } : item,
);

function unit(over: Partial<SerialDto> = {}): SerialDto {
  return {
    id: 's1',
    buId: 'b1',
    buCode: 'BU1',
    serial: 'AAA111',
    itemId: 'i1',
    itemLabel: 'Cisco C9200',
    testDate: '2026-11-10',
    sample: false,
    locationId: 'l1',
    locationName: 'Jakarta',
    status: 'good',
    custody: 'qc',
    note: '',
    updatedAt: '2026-11-11T03:00:00.000Z',
    ...over,
  } as unknown as SerialDto;
}

let updateError: Error | null = null;

beforeEach(() => {
  updateError = null;
  apiMock.mockReset();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.update') {
      return updateError ? Promise.reject(updateError) : Promise.resolve({ ...unit(), ...input });
    }
    if (id === 'serials.itemOptions') {
      const ids = input.itemIds as string[] | undefined;
      return Promise.resolve({
        items: ids ? PAIR_ITEMS.filter((item) => ids.includes(item.id)) : PAIR_ITEMS,
        nextCursor: null,
      });
    }
    return optionsApi(id, input);
  });
});

function renderDialog(serial: SerialDto) {
  const onClose = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <EditSerialDialog serial={serial} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
}

const updates = () => apiMock.mock.calls.filter((call) => call[0] === 'serials.update');

test('unit lama bernomor satu dari item pair: SN 2 tampil dan dapat diisi lewat Ubah', async () => {
  renderDialog(unit());
  const dialog = await screen.findByRole('dialog');
  const second = await within(dialog).findByLabelText('SN 2 Serial');
  expect(within(dialog).getByText('Item ini berpasangan: serial ke-2 belum diisi.')).toBeVisible();
  // Belum ada perubahan: Simpan nonaktif.
  expect(within(dialog).getByRole('button', { name: 'Simpan' })).toBeDisabled();
  await userEvent.type(second, ' bbb222 ');
  await userEvent.tab();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
  await waitFor(() => expect(updates()).toHaveLength(1));
  expect(updates()[0]?.[1]).toMatchObject({ serial: 'AAA111', serial2: 'BBB222' });
});

test('unit yang sudah punya SN 2 tidak dapat dikosongkan lagi', async () => {
  renderDialog(unit({ serial2: 'BBB222' }));
  const dialog = await screen.findByRole('dialog');
  const second = (await within(dialog).findByLabelText('SN 2 Serial')) as HTMLInputElement;
  expect(second.value).toBe('BBB222');
  await userEvent.clear(second);
  await userEvent.tab();
  expect(await within(dialog).findByText('Nomor ke-2 tidak bisa dikosongkan')).toBeVisible();
  expect(second.value).toBe('BBB222');
  expect(within(dialog).getByRole('button', { name: 'Simpan' })).toBeDisabled();
});

test('galat serial2 dari server tampil di bawah field', async () => {
  updateError = new ApiError('CONFLICT', 'Bentrok', '-', {
    serial2: 'Serial CCC333 sudah dipakai unit lain',
  });
  renderDialog(unit({ serial2: 'BBB222' }));
  const dialog = await screen.findByRole('dialog');
  const second = await within(dialog).findByLabelText('SN 2 Serial');
  await userEvent.clear(second);
  await userEvent.type(second, 'ccc333');
  await userEvent.tab();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
  expect(await within(dialog).findByText('Serial CCC333 sudah dipakai unit lain')).toBeVisible();
});

test('item bernomor satu tanpa SN 2: tetap satu field serial', async () => {
  renderDialog(unit({ itemId: 'i2', itemLabel: 'Aruba 2930' }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByLabelText('Serial', { selector: 'input' });
  expect(within(dialog).queryByLabelText('SN 2 Serial')).toBeNull();
});
