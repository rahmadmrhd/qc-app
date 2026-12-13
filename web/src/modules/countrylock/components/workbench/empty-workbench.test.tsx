import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { EmptyWorkbench } from './empty-workbench';

test('menampilkan teks status kosong dan dua tombol pulihkan panel', async () => {
  const onShowWeb = vi.fn();
  const onShowBottom = vi.fn();
  render(<EmptyWorkbench onShowWeb={onShowWeb} onShowBottom={onShowBottom} />);
  expect(screen.getByText(/Semua panel tersembunyi/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Panel web/ }));
  expect(onShowWeb).toHaveBeenCalledTimes(1);
  expect(onShowBottom).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: /Panel bawah/ }));
  expect(onShowBottom).toHaveBeenCalledTimes(1);
});
