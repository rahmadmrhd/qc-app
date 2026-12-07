import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { DeviceDataRow } from './device-data';
import { DeviceDataPanel } from './device-data-panel';

test('merender tiap rows[] sebagai baris berlabel', () => {
  const rows: DeviceDataRow[] = [
    { label: 'Alamat', value: '10.0.0.1' },
    { label: 'Model', value: '—' },
  ];
  render(<DeviceDataPanel rows={rows} />);
  const panel = screen.getByLabelText('Data perangkat');
  expect(panel).toHaveTextContent('Alamat');
  expect(panel).toHaveTextContent('10.0.0.1');
  expect(panel).toHaveTextContent('Model');
  expect(panel).toHaveTextContent('—');
});

test('tanpa baris: pesan kosong, bukan daftar kosong membingungkan', () => {
  render(<DeviceDataPanel rows={[]} />);
  expect(screen.getByText('Belum ada perangkat terpilih.')).toBeInTheDocument();
  expect(screen.queryByLabelText('Data perangkat')).toBeNull();
});
