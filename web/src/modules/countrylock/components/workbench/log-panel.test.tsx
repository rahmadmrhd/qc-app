import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { LogPanel } from './log-panel';
import type { LogLine } from './merge-logs';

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
