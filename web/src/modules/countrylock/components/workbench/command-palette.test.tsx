import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { CommandPalette } from './command-palette';
import type { WorkbenchCommand } from './commands';

function commandsOf(): WorkbenchCommand[] {
  return [
    { id: 'inject', label: 'Inject', hint: 'Ctrl+Enter', run: vi.fn() },
    { id: 'inject-all', label: 'Inject All', run: vi.fn() },
    { id: 'sync-bundle', label: 'Sinkron bundel', run: vi.fn() },
  ];
}

function setup(commands: WorkbenchCommand[] = commandsOf(), open = true) {
  const onOpenChange = vi.fn();
  render(<CommandPalette open={open} onOpenChange={onOpenChange} commands={commands} />);
  return { commands, onOpenChange };
}

test('tertutup: tidak merender isi palet', () => {
  setup(commandsOf(), false);
  expect(screen.queryByPlaceholderText('Cari perintah…')).not.toBeInTheDocument();
  // Judul tersembunyi pun tak boleh tertinggal di halaman: ia dulu membuat halaman bisa digulir.
  expect(document.body.textContent).toBe('');
});

test('terbuka: semua perintah tampil', () => {
  setup();
  expect(screen.getByText('Inject')).toBeInTheDocument();
  expect(screen.getByText('Inject All')).toBeInTheDocument();
  expect(screen.getByText('Sinkron bundel')).toBeInTheDocument();
  expect(screen.getByText('Ctrl+Enter')).toBeInTheDocument();
});

test('mengetik menyaring daftar', async () => {
  setup();
  const input = screen.getByPlaceholderText('Cari perintah…');
  await userEvent.type(input, 'sinkron');
  expect(screen.getByText('Sinkron bundel')).toBeInTheDocument();
  expect(screen.queryByText('Inject All')).not.toBeInTheDocument();
  expect(screen.queryByText('Inject')).not.toBeInTheDocument();
});

test('klik butir memanggil run lalu menutup palet', async () => {
  const syncBundle = vi.fn();
  const commands: WorkbenchCommand[] = [
    { id: 'inject', label: 'Inject', run: vi.fn() },
    { id: 'sync-bundle', label: 'Sinkron bundel', run: syncBundle },
  ];
  const { onOpenChange } = setup(commands);
  await userEvent.click(screen.getByText('Sinkron bundel'));
  expect(syncBundle).toHaveBeenCalledTimes(1);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test('tidak ada yang cocok menampilkan pesan kosong', async () => {
  setup();
  const input = screen.getByPlaceholderText('Cari perintah…');
  await userEvent.type(input, 'tidak-ada-perintah-begini');
  expect(screen.getByText('Tidak ada perintah yang cocok.')).toBeInTheDocument();
});
