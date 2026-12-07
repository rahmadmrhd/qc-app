import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { type DraftRow, DraftTable } from './draft-table';

const ROWS: DraftRow[] = [
  {
    id: '1',
    serial: 'SN0001',
    type: 'Router A',
    bu: 'BU1',
    location: 'Jakarta',
    source: 'countrylock',
  },
  {
    id: '2',
    serial: 'SN0002',
    type: 'Router B',
    bu: 'BU1',
    location: 'Jakarta',
    source: 'countrylock',
    needsRecheck: true,
  },
];

test('baris needsRecheck=true menampilkan badge "Perlu dicek ulang" berwarna beda dari status centang biasa', () => {
  render(<DraftTable rows={ROWS} canRecord={true} note="" onRecord={vi.fn()} />);
  const rows = screen.getAllByRole('row').slice(1); // lewati header
  expect(rows[0]).toHaveTextContent('Tersimpan');
  expect(rows[0]).not.toHaveTextContent('Perlu dicek ulang');
  expect(rows[1]).toHaveTextContent('Perlu dicek ulang');
  const normalBadge = screen.getByText('Tersimpan');
  const recheckBadge = screen.getByText('Perlu dicek ulang');
  expect(normalBadge.getAttribute('data-color')).not.toBe(recheckBadge.getAttribute('data-color'));
});

test('tombol "Catat Serial Number" hanya bila canRecord', () => {
  render(<DraftTable rows={ROWS} canRecord={false} note="" onRecord={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Catat Serial Number' })).toBeNull();
});

test('canRecord=true: klik tombol memanggil onRecord', async () => {
  const onRecord = vi.fn();
  render(<DraftTable rows={ROWS} canRecord={true} note="" onRecord={onRecord} />);
  await userEvent.click(screen.getByRole('button', { name: 'Catat Serial Number' }));
  expect(onRecord).toHaveBeenCalledTimes(1);
});

test('tanpa baris: pesan kosong, bukan tabel kosong', () => {
  render(<DraftTable rows={[]} canRecord={true} note="" onRecord={vi.fn()} />);
  expect(screen.getByText('Belum ada serial di draft.')).toBeInTheDocument();
  expect(screen.queryByRole('table')).toBeNull();
});

test('kolom Business Unit dan Lokasi tampil (diport dari DraftSummary lama, regresi Task 9)', () => {
  render(<DraftTable rows={ROWS} canRecord={true} note="" onRecord={vi.fn()} />);
  const rows = screen.getAllByRole('row').slice(1);
  expect(rows[0]).toHaveTextContent('BU1');
  expect(rows[0]).toHaveTextContent('Jakarta');
});

test('note tampil sebagai status beralasan di bawah judul', () => {
  render(
    <DraftTable
      rows={[]}
      canRecord={false}
      note="Masuk dulu untuk mencatat ke Daftar Serial Number. Hasil inject disimpan di komputer ini."
      onRecord={vi.fn()}
    />,
  );
  expect(screen.getByRole('status')).toHaveTextContent(/Masuk dulu untuk mencatat/);
});
