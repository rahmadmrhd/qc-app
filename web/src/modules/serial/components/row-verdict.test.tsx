import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { StagingRow } from '../lib/draft';
import { RowVerdictControl } from './row-verdict';

function row(extra: Partial<StagingRow> = {}): StagingRow {
  return {
    clientId: 'c1',
    serial: 'SN1',
    itemId: 'i1',
    itemLabel: 'Zyra',
    buId: 'b1',
    buLabel: 'NET',
    testDate: '2026-12-18',
    locationId: 'l1',
    locationLabel: 'Gudang',
    sample: false,
    note: '',
    capturedAt: '',
    source: 'manual',
    stickers: [],
    proofPhotos: [],
    selected: false,
    ...extra,
  };
}

test('bawaan Lolos; Tidak lolos meminta catatan lalu mengirim hasil', async () => {
  const onChange = vi.fn();
  render(<RowVerdictControl row={row()} onChange={onChange} />);
  expect(screen.getByRole('button', { name: 'Lolos' })).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(screen.getByRole('button', { name: 'Tidak lolos' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog).toHaveTextContent('laporan rusak saat simpan');
  const confirm = screen.getByRole('button', { name: 'Tandai Tidak lolos' });
  expect(confirm).toBeDisabled();
  await userEvent.type(screen.getByLabelText(/Catatan tidak lolos/), ' Port mati ');
  await userEvent.click(confirm);
  expect(onChange).toHaveBeenCalledWith('fail', 'Port mati');
});

test('Lolos langsung mengirim tanpa catatan; formPending mengunci tombol', async () => {
  const onChange = vi.fn();
  const { rerender } = render(
    <RowVerdictControl row={row({ verdict: 'fail', failNote: 'x' })} onChange={onChange} />,
  );
  expect(screen.getByRole('button', { name: 'Tidak lolos' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Lolos' }));
  expect(onChange).toHaveBeenCalledWith('pass', '');
  rerender(<RowVerdictControl row={row()} formPending onChange={onChange} />);
  expect(screen.getByRole('button', { name: 'Lolos' })).toBeDisabled();
});
