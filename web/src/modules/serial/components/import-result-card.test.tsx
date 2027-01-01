import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { ImportResultCard, type ResultRow } from './import-result-card';

const row = (serial: string, patch: Partial<ResultRow> = {}): ResultRow => ({
  key: serial,
  clientId: `c-${serial}`,
  serial,
  typeLabel: 'Merk X1',
  testDate: '2026-01-05',
  status: { text: 'Baru', tone: '' },
  badges: [],
  ignored: null,
  hold: null,
  askSecond: false,
  typed2: undefined,
  decided: false,
  attention: false,
  choice: null,
  ...patch,
});

function draw(rows: ResultRow[]) {
  const handlers = { onSkip: vi.fn(), onDecide: vi.fn(), onChoose: vi.fn() };
  render(<ImportResultCard rows={rows} locked={false} {...handlers} />);
  return handlers;
}

describe('ImportResultCard', () => {
  test('aksi massal per jenis masalah memuat jumlah dan kunci barisnya', async () => {
    const user = userEvent.setup();
    const handlers = draw([
      row('A', { hold: 'missing2', askSecond: true }),
      row('B', { hold: 'missing2', askSecond: true }),
      row('C', { hold: 'swap', serial2: 'Z' }),
      row('D', { hold: 'recorded2', dropped2: 'Y' }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Abaikan 2: SN 2 kosong' }));
    expect(handlers.onSkip).toHaveBeenLastCalledWith(['A', 'B'], true);
    await user.click(screen.getByRole('button', { name: 'Tukar 1' }));
    expect(handlers.onDecide).toHaveBeenLastCalledWith(['C'], { swap: 'swapped' });
    await user.click(screen.getByRole('button', { name: 'Pakai apa adanya 1' }));
    expect(handlers.onDecide).toHaveBeenLastCalledWith(['C'], { swap: 'as-is' });
    await user.click(screen.getByRole('button', { name: 'Tetap simpan 1' }));
    expect(handlers.onDecide).toHaveBeenLastCalledWith(['D'], { keepRecorded: true });
  });

  test('SN 2 ketikan tampil di bawah SN 1, dan Ubah membuka isiannya lagi', async () => {
    const user = userEvent.setup();
    const handlers = draw([
      row('A', { serial2: 'B2', typed2: 'b2', decided: true, badges: ['SN 2 diisi'] }),
    ]);
    expect(screen.getByText('B2')).toBeInTheDocument();
    expect(screen.getByText('SN 2 diisi')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ubah A' }));
    const input = screen.getByRole('textbox', { name: 'SN 2 untuk A' });
    expect(input).toHaveValue('b2');
    await user.clear(input);
    await user.type(input, 'c3{Enter}');
    expect(handlers.onDecide).toHaveBeenLastCalledWith(['A'], { typed2: 'c3' });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  test('keputusan selain ketikan dibatalkan lewat Ubah; baris diabaikan bisa dikembalikan', async () => {
    const user = userEvent.setup();
    const handlers = draw([
      row('A', { decided: true, badges: ['Ditukar'] }),
      row('B', { ignored: 'row', status: { text: 'Diabaikan', tone: '' } }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Ubah A' }));
    expect(handlers.onDecide).toHaveBeenLastCalledWith(['A'], null);
    await user.click(screen.getByRole('button', { name: 'Batal abaikan serial B' }));
    expect(handlers.onSkip).toHaveBeenLastCalledWith(['B'], false);
  });
});
