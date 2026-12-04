import type { ClFileDto } from '@shared/contract';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { pickLink } from '@/test/link-field';
import { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

vi.mock('./code-editor', () => ({
  CodeEditor: ({
    value,
    onChange,
    label,
  }: {
    value: string;
    onChange?: (value: string) => void;
    label: string;
  }) => (
    <textarea
      aria-label={label}
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

import { FilesPage } from './files-page';

function file(id: string, path: string, overrides: Partial<ClFileDto> = {}): ClFileDto {
  return {
    id,
    path,
    role: 'script',
    kind: 'text',
    headRev: 2,
    size: 2048,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-11-28T01:00:00.000Z',
    updatedBy: 'admin@x.com',
    removed: false,
    ...overrides,
  };
}

let files: ClFileDto[];
let media: ReturnType<typeof mockMatchMedia> | undefined;
let issues: { severity: 'error' | 'warning'; code: string; path?: string; message: string }[];
let draftFails: boolean;
const onSearchChange = vi.fn();

beforeEach(() => {
  installIntersectionObserver();
  onSearchChange.mockReset();
  files = [
    file('a', 'MIKROTIK/mikrotik-ac.txt'),
    file('b', 'UBIQUITI/XM.txt'),
    file('c', 'firmware/system.npk', { role: 'router', kind: 'binary', size: 5_000_000 }),
    file('d', 'lama/hapus.txt', { removed: true }),
  ];
  issues = [];
  draftFails = false;
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'clFiles.list') return files;
    if (id === 'clBundles.draft') {
      if (draftFails) throw new Error('draf gagal');
      return { issues };
    }
    if (id === 'clFiles.remove') return null;
    if (id === 'clFiles.save') {
      return { ...file('n', String(input.path)), role: input.role, text: '' };
    }
    throw new Error(`api tak terduga: ${id}`);
  });
});

afterEach(() => {
  media?.restore();
  media = undefined;
});

const page = (q = '') => renderInRouter(<FilesPage q={q} onSearchChange={onSearchChange} />);

describe('FilesPage', () => {
  test('dua area: Komputer dan Router jump, dengan keterangan folder transfer /temp', async () => {
    await page();
    expect(await screen.findByText(/^Komputer/)).toBeTruthy();
    expect(screen.getByText(/^Router jump/)).toBeTruthy();
    expect(
      screen.getByText(/Berkas yang dikirim ke folder transfer \/temp di router jump saat inject/),
    ).toBeTruthy();
    expect(screen.getByText(/Pengaturan dan skrip yang dijalankan di komputer ini/)).toBeTruthy();
  });

  test('berkas ditampilkan dengan nama dasar di bawah folder; yang terhapus disembunyikan', async () => {
    await page();
    expect(await screen.findByText('mikrotik-ac.txt')).toBeTruthy();
    expect(screen.getByText('MIKROTIK')).toBeTruthy();
    expect(screen.getByText('XM.txt')).toBeTruthy();
    expect(screen.getByText('system.npk')).toBeTruthy();
    expect(screen.queryByText('hapus.txt')).toBeNull();
    expect(screen.queryByText('lama')).toBeNull();
  });

  test('kolom Jenis menampilkan Teks atau Biner dan berkas router menampilkan tujuan /temp/<jalur>', async () => {
    await page();
    await screen.findByText('system.npk');
    expect(screen.getByRole('columnheader', { name: 'Jenis' })).toBeTruthy();
    expect(screen.getAllByText('Teks').length).toBe(2);
    expect(screen.getAllByText('Biner').length).toBe(1);
    expect(screen.getByText('Dikirim ke folder transfer /temp/firmware/system.npk')).toBeTruthy();
    expect(screen.getAllByText('Berkas router jump (/temp)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Revisi 2').length).toBeGreaterThan(0);
  });

  test('melipat folder dan area lewat tombol panah dan lewat klik barisnya', async () => {
    await page();
    await screen.findByText('mikrotik-ac.txt');
    await userEvent.click(screen.getByRole('button', { name: 'Lipat MIKROTIK' }));
    expect(screen.queryByText('mikrotik-ac.txt')).toBeNull();
    expect(screen.getByText('MIKROTIK')).toBeTruthy();
    await userEvent.click(screen.getByText('MIKROTIK'));
    expect(await screen.findByText('mikrotik-ac.txt')).toBeTruthy();
    await userEvent.click(screen.getByText(/^Router jump/));
    expect(screen.queryByText('system.npk')).toBeNull();
    expect(screen.getByRole('button', { name: 'Buka Router jump' })).toBeTruthy();
  });

  test('baris area dan folder tidak membuka halaman detail', async () => {
    const { router } = await page();
    await screen.findByText('mikrotik-ac.txt');
    await userEvent.click(screen.getByText('UBIQUITI'));
    expect(screen.queryByText('XM.txt')).toBeNull();
    await userEvent.click(screen.getByText(/^Komputer/));
    expect(screen.queryByText('mikrotik-ac.txt')).toBeNull();
    expect(router.state.location.pathname).toBe('/');
  });

  test('Skrip baru pada folder MIKROTIK mengisi awalan dan peran skrip', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Tambah skrip di MIKROTIK' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Skrip baru di MIKROTIK' }));
    const dialog = await screen.findByRole('alertdialog');
    expect((within(dialog).getByLabelText('Folder') as HTMLInputElement).value).toBe('MIKROTIK');
    await userEvent.type(within(dialog).getByLabelText(/Nama berkas/), 'baru.txt');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Buat' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFiles.save', {
        path: 'MIKROTIK/baru.txt',
        role: 'script',
        text: '',
        message: 'Berkas dibuat',
      }),
    );
  });

  test('area Komputer dan tiap foldernya menawarkan Skrip baru dan Unggah berkas teks', async () => {
    await page();
    for (const scope of ['Komputer', 'MIKROTIK', 'UBIQUITI']) {
      await userEvent.click(
        await screen.findByRole('button', { name: `Tambah skrip di ${scope}` }),
      );
      expect(await screen.findByRole('menuitem', { name: `Skrip baru di ${scope}` })).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: `Unggah berkas teks di ${scope}` })).toBeTruthy();
      await userEvent.keyboard('{Escape}');
    }
  });

  test('Unggah berkas teks pada folder MIKROTIK membuka dialog skrip, lalu membuka editor berkasnya', async () => {
    const { router } = await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Tambah skrip di MIKROTIK' }));
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Unggah berkas teks di MIKROTIK' }),
    );
    const dialog = await screen.findByRole('alertdialog');
    expect((within(dialog).getByLabelText('Folder') as HTMLInputElement).value).toBe('MIKROTIK');
    await userEvent.upload(
      within(dialog).getByTestId('file-picker-input'),
      new File([':put 1\n'], 'unggah.rsc'),
    );
    await waitFor(() =>
      expect((within(dialog).getByLabelText('Isi skrip') as HTMLTextAreaElement).value).toBe(
        ':put 1\n',
      ),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFiles.save', {
        path: 'MIKROTIK/unggah.rsc',
        role: 'script',
        text: ':put 1\n',
        message: 'Skrip dibuat',
      }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/countrylock/files/n'));
  });

  test('area Router jump menawarkan Berkas teks dan Unggah berkas', async () => {
    await page();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Tambah berkas di Router jump' }),
    );
    expect(
      await screen.findByRole('menuitem', { name: 'Unggah berkas di Router jump' }),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Berkas teks di Router jump' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.type(within(dialog).getByLabelText(/Nama berkas/), 'system.cfg');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Buat' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFiles.save',
        expect.objectContaining({ path: 'system.cfg', role: 'router' }),
      ),
    );
  });

  test('Unggah berkas pada folder router membuka dialog dengan pemilih berkas', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Tambah berkas di firmware' }));
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Unggah berkas di firmware' }),
    );
    const dialog = await screen.findByRole('alertdialog');
    expect((within(dialog).getByLabelText('Folder') as HTMLInputElement).value).toBe('firmware');
    expect(within(dialog).getByRole('button', { name: 'Unggah' })).toBeTruthy();
  });

  test('tombol header Tambah berkas membuka dialog dengan pilihan area; tombol Unggah berkas biner sudah tiada', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Tambah berkas' }));
    expect(screen.queryByRole('button', { name: 'Unggah berkas biner' })).toBeNull();
    const dialog = await screen.findByRole('alertdialog');
    expect((within(dialog).getByLabelText('Folder') as HTMLInputElement).value).toBe('');
    await pickLink(within(dialog), 'Area', 'Router jump');
    expect(within(dialog).getByLabelText('Cara menambah')).toBeTruthy();
  });

  test('Ganti berkas hanya untuk berkas biner', async () => {
    await page();
    await screen.findByText('system.npk');
    expect(screen.getByRole('button', { name: 'Ganti berkas firmware/system.npk' })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Ganti berkas MIKROTIK/mikrotik-ac.txt' }),
    ).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Ganti berkas firmware/system.npk' }));
    const dialog = await screen.findByRole('alertdialog');
    expect((within(dialog).getByLabelText(/Nama berkas di bundel/) as HTMLInputElement).value).toBe(
      'firmware/system.npk',
    );
  });

  test('berkas router menampilkan firmware pemakainya; kosong = belum dirujuk; skrip tidak punya keterangan ini', async () => {
    files = [
      file('r1', 'firmware/dipakai.npk', { role: 'router', kind: 'binary', usedBy: ['AC', 'XM'] }),
      file('r2', 'firmware/yatim.npk', { role: 'router', kind: 'binary', usedBy: [] }),
      file('a', 'MIKROTIK/mikrotik-ac.txt'),
    ];
    await page();
    expect(await screen.findByText('Dipakai oleh: AC, XM')).toBeTruthy();
    expect(screen.getByText('Belum dirujuk skrip mana pun')).toBeTruthy();
    expect(screen.queryAllByText(/Dipakai oleh|Belum dirujuk/)).toHaveLength(2);
  });

  test('settings.json tidak dapat dihapus dari daftar: tombol Hapus tersembunyi dan alasannya tampil', async () => {
    files = [
      file('s', 'settings.json', { role: 'settings' }),
      file('a', 'MIKROTIK/mikrotik-ac.txt'),
    ];
    await page();
    await screen.findByText('settings.json');
    expect(screen.queryByRole('button', { name: 'Hapus settings.json' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Hapus MIKROTIK/mikrotik-ac.txt' })).toBeTruthy();
    expect(screen.getByText(/Wajib ada; diubah lewat Pengaturan Router/)).toBeTruthy();
  });

  test('lencana per berkas dari temuan draf: merah bila ada error, kuning bila hanya peringatan', async () => {
    issues = [
      { severity: 'error', code: 'X', path: 'MIKROTIK/mikrotik-ac.txt', message: 'Rujukan rusak' },
      { severity: 'warning', code: 'Y', path: 'UBIQUITI/XM.txt', message: 'Perlu dicek' },
      { severity: 'warning', code: 'Z', path: 'UBIQUITI/XM.txt', message: 'Perlu dicek lagi' },
      { severity: 'error', code: 'W', message: 'Tanpa jalur' },
    ];
    await page();
    const merah = await screen.findByTitle('Rujukan rusak');
    expect(merah.textContent).toBe('1 peringatan');
    expect(merah.className).toMatch(/destructive/);
    const kuning = screen.getByTitle(/Perlu dicek Perlu dicek lagi/);
    expect(kuning.textContent).toBe('2 peringatan');
    expect(kuning.className).toMatch(/warning/);
    expect(screen.queryByText('Tanpa jalur')).toBeNull();
  });

  test('draf yang gagal dimuat tidak merusak halaman: berkas tampil tanpa lencana', async () => {
    draftFails = true;
    await page();
    expect(await screen.findByText('mikrotik-ac.txt')).toBeTruthy();
    expect(screen.queryByText(/peringatan$/)).toBeNull();
  });

  test('pencarian menyaring berkas di klien dan hanya menampilkan folder yang memuat hasil', async () => {
    await page('xm');
    await screen.findByText('XM.txt');
    expect(screen.getByText('UBIQUITI')).toBeTruthy();
    expect(screen.queryByText('mikrotik-ac.txt')).toBeNull();
    expect(screen.queryByText('MIKROTIK')).toBeNull();
  });

  test('hapus: konfirmasi dulu, lalu memanggil clFiles.remove', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Hapus UBIQUITI/XM.txt' }));
    expect(apiMock.mock.calls.some((call) => call[0] === 'clFiles.remove')).toBe(false);
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hapus' }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('clFiles.remove', { id: 'b' }));
  });

  test('daftar kosong tetap menampilkan kedua area dengan keterangan belum ada berkas', async () => {
    files = [];
    await page();
    expect(await screen.findByText(/^Komputer/)).toBeTruthy();
    expect(screen.getByText(/^Router jump/)).toBeTruthy();
    expect(screen.getAllByText(/Belum ada berkas\./).length).toBe(2);
  });

  test('ponsel (kartu): ketuk badan kartu area dan folder melipat/membuka, tidak membuka detail, dan tidak dihitung berkas', async () => {
    media = mockMatchMedia(false);
    const { router } = await page();
    await screen.findByText('UBIQUITI');
    await userEvent.click(screen.getByText('UBIQUITI'));
    expect(screen.queryByText('XM.txt')).toBeNull();
    await userEvent.click(screen.getByText('UBIQUITI'));
    expect(await screen.findByText('XM.txt')).toBeTruthy();
    await userEvent.click(screen.getByText(/^Router jump/));
    expect(screen.queryByText('system.npk')).toBeNull();
    expect(router.state.location.pathname).toBe('/');
    // Hitungan di header hanya berkas yang tampil (2 berkas komputer), bukan baris area/folder.
    expect(screen.getByText('2 berkas')).toBeTruthy();
  });
});
