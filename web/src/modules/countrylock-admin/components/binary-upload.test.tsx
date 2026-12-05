import type { ClFileDto } from '@shared/contract';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

import { BinaryUploadDialog } from './binary-upload';

const SAVED = { id: 'f9', path: 'firmware/system.npk' } as ClFileDto;
const onUploaded = vi.fn();
const onOpenChange = vi.fn();

beforeEach(() => {
  onUploaded.mockReset();
  onOpenChange.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string) => {
    if (id === 'clUploads.start') return { uploadId: 'u1', chunkBytes: 4 * 1024 * 1024 };
    if (id === 'clUploads.chunk') return { received: 1 };
    if (id === 'clUploads.finish') return SAVED;
    throw new Error(`api tak terduga: ${id}`);
  });
});

const target = (path: string) => ({ id: 'f9', path, headRev: 3 });

const dialog = (path = 'firmware/system.npk') =>
  renderInRouter(
    <BinaryUploadDialog
      open
      onOpenChange={onOpenChange}
      onUploaded={onUploaded}
      target={target(path)}
    />,
  );

const biner = () => new File([new Uint8Array([1, 2, 3, 4, 5])], 'lain.npk');

describe('BinaryUploadDialog (Ganti berkas)', () => {
  test('jalur tetap: nama terkunci, lalu Unggah menjalankan start, chunk, dan finish', async () => {
    await dialog();
    const input = (await screen.findByLabelText(/Nama berkas di bundel/)) as HTMLInputElement;
    expect(input.value).toBe('firmware/system.npk');
    expect(input.disabled).toBe(true);
    await userEvent.upload(screen.getByTestId('file-picker-input'), biner());
    await userEvent.click(screen.getByRole('button', { name: 'Unggah' }));
    await waitFor(() => expect(onUploaded).toHaveBeenCalledWith(SAVED));
    expect(apiMock.mock.calls.map((call) => call[0])).toEqual([
      'clUploads.start',
      'clUploads.chunk',
      'clUploads.finish',
    ]);
    expect(apiMock.mock.calls[0]?.[1]).toMatchObject({
      path: 'firmware/system.npk',
      role: 'router',
      size: 5,
      replaceFileId: 'f9',
      baseSeq: 3,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('revisi yang dikirim adalah yang terlihat saat dialog dibuka', async () => {
    let bump: () => void = () => undefined;
    function Host() {
      const [headRev, setHeadRev] = useState(3);
      bump = () => setHeadRev(4);
      return (
        <BinaryUploadDialog
          open
          onOpenChange={onOpenChange}
          onUploaded={onUploaded}
          target={{ id: 'f9', path: 'firmware/system.npk', headRev }}
        />
      );
    }
    await renderInRouter(<Host />);
    await userEvent.upload(await screen.findByTestId('file-picker-input'), biner());
    act(() => bump());
    await userEvent.click(screen.getByRole('button', { name: 'Unggah' }));
    await waitFor(() => expect(apiMock.mock.calls[0]?.[1]).toMatchObject({ baseSeq: 3 }));
  });

  test('tanpa berkas: pesan galat dan server tidak dihubungi', async () => {
    await dialog();
    await userEvent.click(await screen.findByRole('button', { name: 'Unggah' }));
    expect(await screen.findByText('Pilih berkas yang akan diunggah')).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalled();
  });

  test('versi baru berkas lama bernama melanggar tetap dapat diunggah', async () => {
    await dialog('lama/a b.npk');
    await userEvent.upload(await screen.findByTestId('file-picker-input'), biner());
    await userEvent.click(screen.getByRole('button', { name: 'Unggah' }));
    await waitFor(() => expect(apiMock.mock.calls[0]?.[1]).toMatchObject({ path: 'lama/a b.npk' }));
  });

  test('dialog ditutup saat unggahan hampir selesai: tidak berpindah halaman (onUploaded tak dipanggil)', async () => {
    let finishUpload: (file: ClFileDto) => void = () => undefined;
    apiMock.mockImplementation(async (id: string) => {
      if (id === 'clUploads.start') return { uploadId: 'u1', chunkBytes: 4 * 1024 * 1024 };
      if (id === 'clUploads.chunk') return { received: 1 };
      if (id === 'clUploads.finish') {
        return new Promise<ClFileDto>((resolve) => {
          finishUpload = resolve;
        });
      }
      throw new Error(`api tak terduga: ${id}`);
    });
    let close: () => void = () => undefined;
    function Host() {
      const [open, setOpen] = useState(true);
      close = () => setOpen(false);
      return (
        <BinaryUploadDialog
          open={open}
          onOpenChange={onOpenChange}
          onUploaded={onUploaded}
          target={target('firmware/system.npk')}
        />
      );
    }
    await renderInRouter(<Host />);
    await userEvent.upload(await screen.findByTestId('file-picker-input'), biner());
    await userEvent.click(screen.getByRole('button', { name: 'Unggah' }));
    await waitFor(() =>
      expect(apiMock.mock.calls.map((call) => call[0])).toContain('clUploads.finish'),
    );
    act(() => close());
    await act(async () => finishUpload(SAVED));
    expect(onUploaded).not.toHaveBeenCalled();
  });
});
