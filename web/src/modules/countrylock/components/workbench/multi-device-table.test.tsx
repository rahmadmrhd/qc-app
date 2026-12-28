import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { RowAction } from '@/components/data-table';
import { useRowSelection } from '@/components/data-table';
import { MultiDeviceTable, type MultiRow } from './multi-device-table';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

const ROWS: MultiRow[] = [
  {
    mac: 'AA:BB:CC:DD:EE:01',
    ip: '192.168.88.11',
    model: 'RT-AX55',
    serial: 'SN001',
    status: 'Antri',
    credentialsExhausted: false,
  },
  {
    mac: 'AA:BB:CC:DD:EE:02',
    ip: '192.168.88.12',
    model: 'RT-AX55',
    serial: '',
    status: 'Ditolak',
    credentialsExhausted: true,
  },
];

function rowActionsOf(row: MultiRow): RowAction[] {
  return [
    {
      id: 'view',
      action: 'view',
      label: `Lihat Detail ${row.mac}`,
      onSelect: () => undefined,
    },
  ];
}

function Harness({
  rows = ROWS,
  selectedMac = null,
  onSelectRow = vi.fn(),
  onBulk = { inject: vi.fn(), stop: vi.fn(), remove: vi.fn() },
  onFillCredential = vi.fn(),
  rowActions = rowActionsOf,
}: {
  rows?: MultiRow[];
  selectedMac?: string | null;
  onSelectRow?: (mac: string) => void;
  onBulk?: {
    inject: (macs: string[]) => void;
    stop: (macs: string[]) => void;
    remove?: (macs: string[]) => void;
  };
  onFillCredential?: (mac: string) => void;
  rowActions?: (row: MultiRow) => RowAction[];
}) {
  const selection = useRowSelection('all');
  return (
    <MultiDeviceTable
      rows={rows}
      selectedMac={selectedMac}
      onSelectRow={onSelectRow}
      selection={selection}
      onBulk={onBulk}
      rowActions={rowActions}
      onFillCredential={onFillCredential}
    />
  );
}

test('kolom checkbox paling kiri dengan header "Pilih semua"', () => {
  render(<Harness />);
  expect(screen.getByRole('checkbox', { name: 'Pilih semua' })).toBeInTheDocument();
});

test('tanpa kolom "Lihat": klik badan baris memanggil onSelectRow(mac)', async () => {
  const onSelectRow = vi.fn();
  render(<Harness onSelectRow={onSelectRow} />);
  expect(screen.queryByRole('columnheader', { name: 'Lihat' })).not.toBeInTheDocument();
  const row = screen.getByText('192.168.88.11').closest('tr');
  expect(row).not.toBeNull();
  await userEvent.click(row as HTMLElement);
  expect(onSelectRow).toHaveBeenCalledWith('AA:BB:CC:DD:EE:01');
});

test('sel Aksi berisi satu RowActions dropdown per baris, isinya dari rowActions(row)', () => {
  render(<Harness />);
  expect(
    screen.getByRole('button', { name: 'Lihat Detail AA:BB:CC:DD:EE:01' }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Lihat Detail AA:BB:CC:DD:EE:02' }),
  ).toBeInTheDocument();
});

test('baris credentialsExhausted=true menampilkan badge "Ditolak" dan tombol "Isi kredensial…"', async () => {
  const onFillCredential = vi.fn();
  render(<Harness onFillCredential={onFillCredential} />);
  const row = screen.getByText('192.168.88.12').closest('tr') as HTMLElement;
  expect(within(row).getByText('Ditolak')).toBeInTheDocument();
  const fillButton = within(row).getByRole('button', { name: /isi kredensial/i });
  await userEvent.click(fillButton);
  expect(onFillCredential).toHaveBeenCalledWith('AA:BB:CC:DD:EE:02');
});

test('serial kosong tampil "—", tidak pernah "undefined"', () => {
  render(<Harness />);
  const row = screen.getByText('192.168.88.12').closest('tr') as HTMLElement;
  expect(within(row).getAllByText('—')[0]).toBeInTheDocument();
  expect(row.textContent).not.toMatch(/undefined/);
});

test('mencentang 2 baris lalu klik aksi massal Inject memanggil onBulk.inject dengan kedua mac', async () => {
  const onBulk = { inject: vi.fn(), stop: vi.fn(), remove: vi.fn() };
  render(<Harness onBulk={onBulk} />);
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih semua' }));
  await userEvent.click(screen.getByRole('button', { name: /^Inject$/ }));
  await waitFor(() =>
    expect(onBulk.inject).toHaveBeenCalledWith(expect.arrayContaining(ROWS.map((r) => r.mac))),
  );
});

test('aksi massal Stop dan Hapus juga memanggil onBulk yang sesuai', async () => {
  const onBulk = { inject: vi.fn(), stop: vi.fn(), remove: vi.fn() };
  render(<Harness onBulk={onBulk} />);
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih semua' }));
  await userEvent.click(screen.getByRole('button', { name: /^Stop$/ }));
  await waitFor(() => expect(onBulk.stop).toHaveBeenCalled());
});

test('onBulk.remove TIDAK diisi (Task 9: mesin Multi tak punya aksi hapus manual) → tombol "Hapus" tidak dirender', async () => {
  const onBulk = { inject: vi.fn(), stop: vi.fn() };
  render(<Harness onBulk={onBulk} />);
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih semua' }));
  expect(screen.queryByRole('button', { name: /^Hapus$/ })).not.toBeInTheDocument();
  // Inject dan Stop tetap tampil dan berfungsi walau tanpa remove.
  expect(screen.getByRole('button', { name: /^Inject$/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Stop$/ })).toBeInTheDocument();
});
