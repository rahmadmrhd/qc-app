import type { MultiCounts } from '@countrylock/multi/snapshot';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { StatusBar, type StatusBarProps } from './status-bar';

function propsOf(patch: Partial<StatusBarProps> = {}): StatusBarProps {
  return {
    network: { tone: 'success', label: 'Jaringan OK' },
    router: { tone: 'success', label: 'Router OK' },
    modeLabel: 'Mode: Tunggal',
    layoutLabel: 'Layout: Standar',
    dataItemLabel: 'Data Item: sinkron 5 menit lalu',
    onSyncDataItem: vi.fn(),
    onSyncBundle: vi.fn(),
    onItem: vi.fn(),
    ...patch,
  };
}

test('tidak pernah menampilkan kata "Katalog" (butir 61: berlabel Data Item)', () => {
  render(<StatusBar {...propsOf()} />);
  expect(screen.queryByText(/katalog/i)).not.toBeInTheDocument();
});

test('merender network, router, mode, dan layout', () => {
  render(<StatusBar {...propsOf()} />);
  expect(screen.getByText('Jaringan OK')).toBeInTheDocument();
  expect(screen.getByText('Router OK')).toBeInTheDocument();
  expect(screen.getByText('Mode: Tunggal')).toBeInTheDocument();
  expect(screen.getByText('Layout: Standar')).toBeInTheDocument();
});

test('klik area Data Item memanggil onSyncDataItem', async () => {
  const props = propsOf();
  render(<StatusBar {...props} />);
  await userEvent.click(screen.getByText('Data Item: sinkron 5 menit lalu'));
  expect(props.onSyncDataItem).toHaveBeenCalledTimes(1);
});

test('klik segmen mode/layout memanggil onItem dengan id-nya', async () => {
  const props = propsOf();
  render(<StatusBar {...props} />);
  await userEvent.click(screen.getByText('Mode: Tunggal'));
  expect(props.onItem).toHaveBeenCalledWith('mode');
  await userEvent.click(screen.getByText('Layout: Standar'));
  expect(props.onItem).toHaveBeenCalledWith('layout');
});

test('segmen network/router tanpa `detail` hanya label pendek, tak dapat diklik (bukan tombol)', () => {
  render(<StatusBar {...propsOf()} />);
  expect(screen.queryByRole('button', { name: /Jaringan OK/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Router OK/ })).not.toBeInTheDocument();
});

test('segmen network/router dengan `detail` membuka Popover berisi rincian saat diklik', async () => {
  const props = propsOf({
    network: { tone: 'warning', label: 'Jaringan', detail: <p>Rincian jaringan di sini</p> },
  });
  render(<StatusBar {...props} />);
  expect(screen.queryByText('Rincian jaringan di sini')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Jaringan/ }));
  expect(await screen.findByText('Rincian jaringan di sini')).toBeInTheDocument();
});

test('multiCounts opsional: tampil hanya bila diisi', () => {
  const { rerender } = render(<StatusBar {...propsOf()} />);
  expect(screen.queryByText(/perangkat/)).not.toBeInTheDocument();
  const counts: MultiCounts = {
    waiting: 1,
    queued: 0,
    injecting: 0,
    success: 2,
    failed: 0,
    active: 3,
  };
  rerender(<StatusBar {...propsOf({ multiCounts: counts })} />);
  expect(screen.getByText('3 perangkat (3 aktif)')).toBeInTheDocument();
});

test('bundleLabel opsional: tampil hanya bila diisi', () => {
  const { rerender } = render(<StatusBar {...propsOf()} />);
  expect(screen.queryByText(/Bundel/)).not.toBeInTheDocument();
  rerender(<StatusBar {...propsOf({ bundleLabel: 'Bundel v1.2.3' })} />);
  expect(screen.getByText('Bundel v1.2.3')).toBeInTheDocument();
});

test('klik segmen bundel menyinkronkan; selama sinkron berjalan segmen nonaktif', async () => {
  const props = propsOf({ bundleLabel: 'Bundel nomor 4' });
  const { rerender } = render(<StatusBar {...props} />);
  await userEvent.click(screen.getByRole('button', { name: 'Bundel nomor 4' }));
  expect(props.onSyncBundle).toHaveBeenCalledTimes(1);
  rerender(<StatusBar {...props} bundleLabel="Mengunduh bundel 40%" bundleBusy />);
  expect(screen.getByRole('button', { name: 'Mengunduh bundel 40%' })).toBeDisabled();
});
