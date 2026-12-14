import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { PairSerialField } from './pair-serial-field';

test('dua nomor tampil berjejer; slot 2 kosong menunggu scan', () => {
  render(<PairSerialField serial="A1" serial2="" onChange={() => null} />);
  expect((screen.getByLabelText('SN 1 A1') as HTMLInputElement).value).toBe('A1');
  expect((screen.getByLabelText('SN 2 A1') as HTMLInputElement).placeholder).toBe('menunggu scan');
});

test('mengisi SN 2 menormalisasi lalu mengirim kedua nomor', async () => {
  const onChange = vi.fn(() => null);
  render(<PairSerialField serial="A1" serial2="" onChange={onChange} />);
  await userEvent.type(screen.getByLabelText('SN 2 A1'), ' b1 ');
  await userEvent.tab();
  expect(onChange).toHaveBeenCalledWith({ serial: 'A1', serial2: 'B1' });
});

test('kedua nomor sama ditolak tanpa memanggil onChange', async () => {
  const onChange = vi.fn(() => null);
  render(<PairSerialField serial="A1" serial2="" onChange={onChange} />);
  await userEvent.type(screen.getByLabelText('SN 2 A1'), 'a1');
  await userEvent.tab();
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('tidak boleh sama');
});

test('galat dari pemanggil (ganda di tabel) ditampilkan dan nilai lama kembali', async () => {
  render(<PairSerialField serial="A1" serial2="" onChange={() => 'Serial sudah ada di tabel'} />);
  const input = screen.getByLabelText('SN 2 A1') as HTMLInputElement;
  await userEvent.type(input, 'B1');
  await userEvent.tab();
  expect(screen.getByRole('alert').textContent).toBe('Serial sudah ada di tabel');
  expect(input.value).toBe('');
});

test('SN 1 terkunci (lockedFirst, serial dari perangkat) sementara SN 2 tetap bisa diisi', async () => {
  const onChange = vi.fn(() => null);
  render(<PairSerialField serial="A1" serial2="" lockedFirst onChange={onChange} />);
  expect(screen.queryByLabelText('SN 1 A1')).toBeNull();
  expect(screen.getByText('A1')).toBeTruthy();
  await userEvent.type(screen.getByLabelText('SN 2 A1'), 'b1');
  await userEvent.tab();
  expect(onChange).toHaveBeenCalledWith({ serial: 'A1', serial2: 'B1' });
});
