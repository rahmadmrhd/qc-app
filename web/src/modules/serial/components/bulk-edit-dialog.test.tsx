import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { pickLink } from '@/test/link-field';
import { optionsApi, testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => testMe() }));

import { BulkEditDialog } from './bulk-edit-dialog';

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation(optionsApi);
});

function renderDialog(over: Partial<Parameters<typeof BulkEditDialog>[0]> = {}) {
  const onApply = vi.fn();
  const onClose = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <BulkEditDialog open count={3} onApply={onApply} onClose={onClose} {...over} />
    </QueryClientProvider>,
  );
  return { onApply, onClose };
}

test('tertutup tidak merender form', () => {
  renderDialog({ open: false });
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('Terapkan nonaktif sampai ada kolom yang diisi; kolom kosong tidak masuk patch', async () => {
  const { onApply } = renderDialog();
  const dialog = screen.getByRole('dialog', { name: 'Ubah 3 baris' });
  const apply = within(dialog).getByRole('button', { name: 'Terapkan ke 3 baris' });
  expect(apply).toBeDisabled();
  await userEvent.type(within(dialog).getByLabelText('Catatan (ubah massal)'), '  periksa ulang ');
  expect(apply).toBeEnabled();
  await userEvent.click(apply);
  expect(onApply).toHaveBeenCalledWith({ note: 'periksa ulang' });
});

test('mengganti lokasi hanya membawa lokasi; Kosongkan catatan membawa catatan kosong', async () => {
  const { onApply } = renderDialog();
  await pickLink(screen, 'Lokasi (ubah massal)', 'Surabaya (SBY)');
  await userEvent.click(screen.getByRole('checkbox', { name: 'Kosongkan catatan' }));
  await userEvent.click(screen.getByRole('button', { name: 'Terapkan ke 3 baris' }));
  expect(onApply).toHaveBeenCalledWith({
    locationId: 'l2',
    locationLabel: 'Surabaya (SBY)',
    note: '',
  });
});

test('Batal menutup tanpa menerapkan', async () => {
  const { onApply, onClose } = renderDialog();
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onApply).not.toHaveBeenCalled();
});

test('BU dapat diubah sendiri (tanpa item) ke BU mana pun dan hanya membawa BU', async () => {
  const { onApply } = renderDialog();
  const dialog = screen.getByRole('dialog', { name: 'Ubah 3 baris' });
  // Field BU selalu tampil, juga sebelum item dipilih.
  expect(
    within(dialog).getByRole('combobox', { name: 'Business Unit (ubah massal)' }),
  ).toBeEnabled();
  await pickLink(screen, 'Business Unit (ubah massal)', 'BU2 - Business Unit 2');
  await userEvent.click(screen.getByRole('button', { name: 'Terapkan ke 3 baris' }));
  expect(onApply).toHaveBeenCalledWith({ buId: 'b2', buLabel: 'BU2 - Business Unit 2' });
});

test('item dipilih lalu BU dikosongkan: Terapkan tertahan dan petunjuk BU muncul', async () => {
  renderDialog();
  await pickLink(screen, 'Item (ubah massal)', 'Cisco C9200');
  await userEvent.click(
    screen.getByRole('button', { name: 'Kosongkan Business Unit (ubah massal)' }),
  );
  expect(screen.getByText('Pilih Business Unit untuk item ini.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Terapkan ke 3 baris' })).toBeDisabled();
});

test('catatan memakai editor Markdown, dan Kosongkan catatan menonaktifkannya', async () => {
  renderDialog();
  const note = screen.getByRole('textbox', { name: 'Catatan (ubah massal)' });
  expect(note).toHaveAttribute('contenteditable', 'true');
  await userEvent.click(screen.getByRole('checkbox', { name: 'Kosongkan catatan' }));
  expect(screen.getByRole('textbox', { name: 'Catatan (ubah massal)' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
});

test('P6: dialog Ubah massal layar penuh di ponsel; lebar desktop tetap', () => {
  renderDialog();
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveAttribute('data-size', 'full-on-phone');
  expect(dialog.className).toContain('max-md:data-[size=full-on-phone]:h-[var(--vvh,100dvh)]');
  expect(dialog.className).toContain(
    'max-md:data-[size=full-on-phone]:pt-[env(safe-area-inset-top)]',
  );
  expect(dialog.className).toContain('sm:max-w-lg');
});

test('ganti ke item bernomor satu saat ada baris ber-SN 2: konfirmasi; Batal tidak menerapkan, Kosongkan menerapkan', async () => {
  const { onApply } = renderDialog({ serial2Count: 2 });
  await pickLink(screen, 'Item (ubah massal)', 'Cisco C9200');
  await userEvent.click(screen.getByRole('button', { name: 'Terapkan ke 3 baris' }));
  const confirm = await screen.findByRole('alertdialog', { name: 'Kosongkan SN 2 pada 2 baris?' });
  await userEvent.click(within(confirm).getByRole('button', { name: 'Batal' }));
  expect(onApply).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Terapkan ke 3 baris' }));
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Kosongkan' }),
  );
  expect(onApply).toHaveBeenCalledOnce();
  expect(onApply.mock.calls[0]?.[0]).toMatchObject({ itemId: 'i1', serialCount: 1 });
});

test('tanpa baris ber-SN 2, ganti item langsung diterapkan', async () => {
  const { onApply } = renderDialog({ serial2Count: 0 });
  await pickLink(screen, 'Item (ubah massal)', 'Cisco C9200');
  await userEvent.click(screen.getByRole('button', { name: 'Terapkan ke 3 baris' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(onApply).toHaveBeenCalledOnce();
});
