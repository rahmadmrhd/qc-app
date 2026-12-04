import type { ClFileDto } from '@shared/contract';
import { CL_NAME_MESSAGE } from '@shared/countrylock-bundle';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { pickLink } from '@/test/link-field';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

import { AddFileDialog, type AddFileMode } from './add-file-dialog';

function file(id: string, path: string, overrides: Partial<ClFileDto> = {}): ClFileDto {
  return {
    id,
    path,
    role: 'script',
    kind: 'text',
    headRev: 1,
    size: 10,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-11-28T01:00:00.000Z',
    updatedBy: 'x',
    removed: false,
    ...overrides,
  };
}

const onCreated = vi.fn();
const onOpenChange = vi.fn();
let files: ClFileDto[];

beforeEach(() => {
  onCreated.mockReset();
  onOpenChange.mockReset();
  files = [
    file('s', 'settings.json', { role: 'settings' }),
    file('a', 'MIKROTIK/a.txt'),
    file('x', 'x'),
    file('r1', 'fw/os.npk', { role: 'router', kind: 'binary' }),
  ];
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'clFiles.list') return files;
    if (id === 'clFiles.save') return { ...file('n', String(input.path)), role: input.role };
    throw new Error(`api tak terduga: ${id}`);
  });
});

const dialog = (props: { area: 'computer' | 'router'; folder?: string; mode?: AddFileMode }) =>
  renderInRouter(
    <AddFileDialog
      open
      onOpenChange={onOpenChange}
      area={props.area}
      folder={props.folder ?? ''}
      {...(props.mode === undefined ? {} : { mode: props.mode })}
      onCreated={onCreated}
    />,
  );

async function submitWith(folder: string | null, name: string, label = 'Buat') {
  const form = await screen.findByRole('alertdialog');
  if (folder !== null) {
    const folderField = within(form).getByLabelText('Folder');
    await userEvent.clear(folderField);
    if (folder !== '') await userEvent.type(folderField, folder);
  }
  await userEvent.type(within(form).getByLabelText(/Nama berkas/), name);
  await userEvent.click(within(form).getByRole('button', { name: label }));
  return form;
}

const saveCalls = () => apiMock.mock.calls.filter((call) => call[0] === 'clFiles.save');

describe('AddFileDialog', () => {
  test('jalur akhir = folder/nama dan area Komputer selalu skrip teks', async () => {
    await dialog({ area: 'computer', folder: 'MIKROTIK' });
    const form = await submitWith(null, 'baru.txt');
    expect(within(form).queryByLabelText('Cara menambah')).toBeNull();
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFiles.save', {
        path: 'MIKROTIK/baru.txt',
        role: 'script',
        text: '',
        message: 'Berkas dibuat',
      }),
    );
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
  });

  test('folder boleh kosong: berkas langsung di akar area', async () => {
    await dialog({ area: 'computer' });
    await submitWith(null, 'akar.txt');
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFiles.save',
        expect.objectContaining({ path: 'akar.txt', role: 'script' }),
      ),
    );
  });

  test('saran folder yang sudah ada di area itu mengisi kolom Folder', async () => {
    await dialog({ area: 'computer' });
    const form = await screen.findByRole('alertdialog');
    await userEvent.click(await within(form).findByRole('button', { name: 'MIKROTIK' }));
    expect((within(form).getByLabelText('Folder') as HTMLInputElement).value).toBe('MIKROTIK');
    expect(within(form).queryByRole('button', { name: 'fw' })).toBeNull();
  });

  test('area Router jump: pilihan cara menambah dan berkas teks berperan router', async () => {
    await dialog({ area: 'router', folder: 'fw' });
    const form = await screen.findByRole('alertdialog');
    expect(within(form).getByLabelText('Cara menambah')).toBeTruthy();
    expect(within(form).getAllByText(/folder transfer/).length).toBeGreaterThan(0);
    await userEvent.type(within(form).getByLabelText(/Nama berkas/), 'baru.cfg');
    await userEvent.click(within(form).getByRole('button', { name: 'Buat' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFiles.save',
        expect.objectContaining({ path: 'fw/baru.cfg', role: 'router' }),
      ),
    );
  });

  test('mode unggah memakai pemilih berkas dan tombol Unggah', async () => {
    await dialog({ area: 'router', mode: 'upload' });
    const form = await screen.findByRole('alertdialog');
    expect(within(form).getByTestId('file-picker-input')).toBeTruthy();
    expect(within(form).getByRole('button', { name: 'Unggah' })).toBeTruthy();
    await pickLink(within(form), 'Cara menambah', 'Ketik teks (isi disunting sesudahnya)');
    expect(within(form).queryByTestId('file-picker-input')).toBeNull();
  });

  test('mode unggah tanpa berkas dipilih ditolak tanpa menghubungi server', async () => {
    await dialog({ area: 'router', mode: 'upload' });
    const form = await submitWith(null, 'os2.npk', 'Unggah');
    expect(await within(form).findByText('Pilih berkas yang akan diunggah')).toBeTruthy();
    expect(apiMock.mock.calls.some((call) => String(call[0]).startsWith('clUploads'))).toBe(false);
  });

  test('nama dasar yang sama dengan berkas router di folder lain sah; tujuan /temp memakai jalur lengkap', async () => {
    await dialog({ area: 'router' });
    const form = await screen.findByRole('alertdialog');
    await userEvent.type(within(form).getByLabelText('Folder'), 'lain');
    await userEvent.type(within(form).getByLabelText(/Nama berkas/), 'os.npk');
    expect(within(form).getByText('/temp/lain/os.npk')).toBeTruthy();
    await userEvent.click(within(form).getByRole('button', { name: 'Buat' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFiles.save',
        expect.objectContaining({ path: 'lain/os.npk', role: 'router' }),
      ),
    );
  });

  test('jalur yang bentrok berkas-lawan-folder ditolak dua arah', async () => {
    await dialog({ area: 'computer' });
    let form = await submitWith('x', 'y.txt');
    expect(await within(form).findByText(/sudah berupa berkas/)).toBeTruthy();
    expect(saveCalls()).toHaveLength(0);
    await userEvent.clear(within(form).getByLabelText(/Nama berkas/));
    await userEvent.clear(within(form).getByLabelText('Folder'));
    await userEvent.type(within(form).getByLabelText(/Nama berkas/), 'MIKROTIK');
    await userEvent.click(within(form).getByRole('button', { name: 'Buat' }));
    form = await screen.findByRole('alertdialog');
    expect(await within(form).findByText(/sudah menjadi folder bagi berkas lain/)).toBeTruthy();
    expect(saveCalls()).toHaveLength(0);
  });

  test('settings.json ditolak, juga dengan huruf besar', async () => {
    await dialog({ area: 'computer' });
    const form = await submitWith('', 'Settings.JSON');
    expect(await within(form).findByText(/diatur lewat halaman Pengaturan Router/)).toBeTruthy();
    expect(saveCalls()).toHaveLength(0);
  });

  test('nama dengan spasi ditolak dengan pesan aturan nama baru', async () => {
    await dialog({ area: 'computer' });
    const form = await submitWith(null, 'a b.rsc');
    expect(await within(form).findByText(CL_NAME_MESSAGE)).toBeTruthy();
    expect(saveCalls()).toHaveLength(0);
  });

  test('nama tak sah ditolak: garis miring di nama dan jalur dengan ..', async () => {
    await dialog({ area: 'computer' });
    const form = await submitWith('', 'a/b.txt');
    expect(await within(form).findByText(/tidak boleh memuat garis miring/)).toBeTruthy();
    await userEvent.clear(within(form).getByLabelText(/Nama berkas/));
    await userEvent.type(within(form).getByLabelText(/Nama berkas/), 'ok.txt');
    await userEvent.clear(within(form).getByLabelText('Folder'));
    await userEvent.type(within(form).getByLabelText('Folder'), 'a/../b');
    await userEvent.click(within(form).getByRole('button', { name: 'Buat' }));
    expect(await within(form).findByText(/tidak boleh memuat \. atau \.\./)).toBeTruthy();
    expect(saveCalls()).toHaveLength(0);
  });
});
