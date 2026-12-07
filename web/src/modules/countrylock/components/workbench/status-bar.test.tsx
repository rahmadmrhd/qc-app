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

test('klik segmen network/router/mode/layout memanggil onItem dengan id-nya', async () => {
  const props = propsOf();
  render(<StatusBar {...props} />);
  await userEvent.click(screen.getByText('Jaringan OK'));
  expect(props.onItem).toHaveBeenCalledWith('network');
  await userEvent.click(screen.getByText('Router OK'));
  expect(props.onItem).toHaveBeenCalledWith('router');
  await userEvent.click(screen.getByText('Mode: Tunggal'));
  expect(props.onItem).toHaveBeenCalledWith('mode');
  await userEvent.click(screen.getByText('Layout: Standar'));
  expect(props.onItem).toHaveBeenCalledWith('layout');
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
