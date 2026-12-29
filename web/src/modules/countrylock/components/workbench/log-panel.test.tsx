import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { LogPanel } from './log-panel';
import { type LogLine, logKind } from './merge-logs';

test('tanpa baris: pesan kosong, bukan log kosong membingungkan', () => {
  render(<LogPanel lines={[]} />);
  expect(screen.getByText('Belum ada log.')).toBeInTheDocument();
  expect(screen.queryByLabelText('Log perangkat')).toBeNull();
});

test('merender tiap baris dengan jam, sumber, dan teks', () => {
  const lines: LogLine[] = [
    { time: '12:00:01', source: '10.0.0.1', text: 'Terhubung' },
    { time: '12:00:05', source: '10.0.0.2', text: 'Kirim skrip' },
  ];
  render(<LogPanel lines={lines} />);
  const log = screen.getByLabelText('Log perangkat');
  expect(log).toHaveTextContent('[12:00:01] 10.0.0.1: Terhubung');
  expect(log).toHaveTextContent('[12:00:05] 10.0.0.2: Kirim skrip');
});

test('tab Log mewarnai baris menurut jenis; jenis dari sumber menang atas teks', () => {
  const at = { time: '12:00:00', source: 'ether1' };
  render(
    <LogPanel
      colored
      lines={[
        { ...at, text: 'Serial sudah ada di draft', kind: 'warning' },
        { ...at, text: 'Inject gagal: kredensial ditolak' },
        { ...at, text: 'Inject berhasil' },
        { ...at, text: 'Masuk antrean inject' },
      ]}
    />,
  );
  expect(screen.getByText(/sudah ada di draft/)).toHaveClass('text-warning-text');
  expect(screen.getByText(/kredensial ditolak/)).toHaveClass('text-destructive-text');
  expect(screen.getByText(/Inject berhasil/)).toHaveClass('text-success-text');
  expect(screen.getByText(/antrean/)).toHaveClass('text-info-text');
});

test('tanpa colored (log SSH) baris tidak diwarnai', () => {
  render(<LogPanel lines={[{ time: '1', source: 's', text: 'gagal' }]} />);
  expect(screen.getByText(/gagal/).className).toBe('');
});

test.each([
  ['Hasil inject berhasil dicatat', 'success'],
  ['Inject dibatalkan operator', 'warning'],
  ['IP berubah menjadi 10.0.0.2', 'warning'],
  ['Inject gagal: timeout', 'error'],
  ['Inject gagal: koneksi ditahan', 'error'],
  ['Permission denied!!!', 'error'],
  ['Kredensial sudah kedaluwarsa, memeriksa ulang', 'warning'],
  ['Inject sebelumnya ke perangkat ini masih ditutup.', 'warning'],
  ['Perangkat terdeteksi (10.0.0.2)', 'info'],
])('logKind("%s") = %s', (text, kind) => {
  expect(logKind(text)).toBe(kind);
});
