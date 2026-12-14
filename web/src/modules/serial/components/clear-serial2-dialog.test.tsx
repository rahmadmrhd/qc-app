import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { ClearSerial2Dialog } from './clear-serial2-dialog';

test('menyebut jumlah baris; Kosongkan dan Batal memanggil pemanggilnya', async () => {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(<ClearSerial2Dialog open count={2} onConfirm={onConfirm} onCancel={onCancel} />);
  expect(
    screen.getByRole('alertdialog', { name: 'Kosongkan SN 2 pada 2 baris?' }),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Kosongkan' }));
  expect(onConfirm).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
  expect(onCancel).toHaveBeenCalledOnce();
});

test('tertutup tidak merender apa pun', () => {
  render(<ClearSerial2Dialog open={false} count={1} onConfirm={vi.fn()} onCancel={vi.fn()} />);
  expect(screen.queryByRole('alertdialog')).toBeNull();
});
