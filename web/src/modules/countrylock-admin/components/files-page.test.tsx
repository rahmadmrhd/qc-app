import type { ClFileDto, ClFirmwareDto, ClFolderDto, MeDto } from '@shared/contract';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { pickLink } from '@/test/link-field';
import { makeMe } from '@/test/make-me';
import { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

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
let folders: ClFolderDto[];
let firmwares: Pick<ClFirmwareDto, 'code' | 'scriptPath'>[];
let media: ReturnType<typeof mockMatchMedia> | undefined;
let issues: { severity: 'error' | 'warning'; code: string; path?: string; message: string }[];
let draftFails: boolean;
const onSearchChange = vi.fn();

beforeEach(() => {
  installIntersectionObserver();
  me = makeMe({ permissions: { countrylock: 'manage' } });
  onSearchChange.mockReset();
  files = [
    file('a', 'MIKROTIK/mikrotik-ac.txt'),
    file('b', 'UBIQUITI/XM.txt'),
    file('c', 'firmware/system.npk', { role: 'router', kind: 'binary', size: 5_000_000 }),
    file('d', 'lama/hapus.txt', { removed: true }),
  ];
  folders = [];
  firmwares = [];
  issues = [];
  draftFails = false;
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'clFiles.list') return files;
    if (id === 'clFolders.list') return folders;
    if (id === 'clFolders.create') {
      return {
        id: 'baru',
        area: input.area,
        path: input.path,
        updatedAt: '2026-12-04T01:00:00.000Z',
      };
    }
    if (id === 'clFirmwares.list') return firmwares;
    if (id === 'clBundles.draft') {
      if (draftFails) throw new Error('draf gagal');
      return {
        changed: true,
        files: [],
        firmwares: [],
        issues,
        computerHash: 'c',
        routerHash: 'r',
      };
    }
    if (id === 'clOps.preview') {
      return {
        token: 'f'.repeat(64),
        moves: [],
        removed: [],
        folderClash: null,
        clashes: [],
        overwritten: [],
        unresolved: 0,
        scripts: [],
        firmwares: [],
        routerWork: [],
        warnings: [],
        blockers: [],
      };
    }
    if (id === 'clOps.apply') return { moved: 0, removed: 1, rewritten: 0 };
    if (id === 'clOps.previewBatch') {
      return {
        token: 'f'.repeat(64),
        moves: [],
        removed: [{ fileId: 'a', path: 'MIKROTIK/mikrotik-ac.txt', area: 'computer' }],
        folderClashes: [],
        skipped: [],
        clashes: [],
        overwritten: [],
        unresolved: 0,
        scripts: [],
        firmwares: [],
        routerWork: [],
        warnings: [],
        blockers: [],
      };
    }
    if (id === 'clOps.applyBatch') return { moved: 0, removed: 2, rewritten: 0 };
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

const folder = (area: ClFolderDto['area'], path: string): ClFolderDto => ({
  id: `${area}:${path}`,
  area,
  path,
  updatedAt: '2026-12-04T01:00:00.000Z',
});

/** Nilai `Folder`/`Folder induk` (combobox) di dalam dialog. */
const fieldValue = (scope: HTMLElement, name: string) =>
  (within(scope).getByRole('combobox', { name }) as HTMLInputElement).value;

/** Tombol pilihan area di dialog unggah. */
const areaPressed = (dialog: HTMLElement, name: string) =>
  within(dialog).getByRole('button', { name }).getAttribute('aria-pressed');

describe('FilesPage', () => {
  test('dua area: Komputer dan Router jump, dengan keterangan tujuan /temp dan jumlah berkas', async () => {
    await page();
    expect(await screen.findByText('Komputer (2)')).toBeTruthy();
    expect(screen.getByText('Router jump (1)')).toBeTruthy();
    expect(screen.getByText('Pengaturan dan skrip')).toBeTruthy();
    expect(screen.getByText('Dikirim ke /temp di router jump')).toBeTruthy();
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

  test('baris berkas menampilkan jenis, revisi, ukuran, dan tujuan /temp untuk berkas router', async () => {
    await page();
    await screen.findByText('system.npk');
    expect(screen.getAllByText('Teks').length).toBe(2);
    expect(screen.getAllByText('Biner').length).toBe(1);
    expect(screen.getByText('/temp/firmware/system.npk')).toBeTruthy();
    expect(screen.getAllByText('Revisi 2').length).toBe(3);
    expect(screen.getAllByText('2 KB').length).toBe(2);
  });

  test('klik nama atau badan baris berkas membuka editor berkas itu', async () => {
    const { router } = await page();
    await userEvent.click(await screen.findByRole('link', { name: 'XM.txt' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/countrylock/files/b'));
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

  test('pohon menampilkan folder kosong di areanya', async () => {
    folders = [folder('router', 'kosong'), folder('router', 'firmware')];
    await page();
    await screen.findByText('kosong');
    expect(screen.getByText('0 berkas')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unggah ke kosong' })).toBeTruthy();
    await userEvent.click(screen.getByText(/^Router jump/));
    expect(screen.queryByText('kosong')).toBeNull();
  });

  test('Folder baru tersedia di kedua area, di header, area, dan folder; dialognya punya Area dan Folder induk', async () => {
    await page();
    await screen.findByText('system.npk');
    expect(screen.getByRole('button', { name: 'Folder baru' })).toBeTruthy();
    for (const scope of ['Komputer', 'Router jump', 'MIKROTIK']) {
      expect(screen.getByRole('button', { name: `Folder baru di ${scope}` })).toBeTruthy();
    }
    await userEvent.click(screen.getByRole('button', { name: 'Folder baru di firmware' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(fieldValue(dialog, 'Area')).toBe('Router jump');
    expect(fieldValue(dialog, 'Folder induk')).toBe('firmware');
    await userEvent.type(within(dialog).getByLabelText(/^Nama/), 'v7');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Buat' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFolders.create', {
        area: 'router',
        path: 'firmware/v7',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  test('Folder baru dari header: akar area Komputer, area bisa diganti, nama tidak sah ditolak', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Folder baru' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(fieldValue(dialog, 'Area')).toBe('Komputer');
    expect(fieldValue(dialog, 'Folder induk')).toBe('');
    const create = () => userEvent.click(within(dialog).getByRole('button', { name: 'Buat' }));
    await userEvent.type(within(dialog).getByLabelText(/^Nama/), 'a/b');
    await create();
    expect(await within(dialog).findByText(/tidak boleh memuat garis miring/)).toBeTruthy();
    await userEvent.clear(within(dialog).getByLabelText(/^Nama/));
    await userEvent.type(within(dialog).getByLabelText(/^Nama/), 'settings.json');
    await create();
    expect(await within(dialog).findByText(/hanya untuk berkas pengaturan/)).toBeTruthy();
    await userEvent.clear(within(dialog).getByLabelText(/^Nama/));
    await userEvent.type(within(dialog).getByLabelText(/^Nama/), 'mikrotik');
    await create();
    expect(await within(dialog).findByText('Folder sudah ada')).toBeTruthy();
    expect(apiMock.mock.calls.some((call) => call[0] === 'clFolders.create')).toBe(false);
    await pickLink(within(dialog), 'Area', 'Router jump');
    await create();
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFolders.create', {
        area: 'router',
        path: 'mikrotik',
      }),
    );
  });

  test('Skrip baru ada di kedua area; di Router jump nama bawaannya baru.cfg', async () => {
    const { router } = await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Skrip baru di Router jump' }));
    const dialog = await screen.findByRole('alertdialog');
    expect((within(dialog).getByLabelText(/^Nama/) as HTMLInputElement).value).toBe('baru.cfg');
    expect(fieldValue(dialog, 'Folder')).toBe('');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFiles.save', {
        path: 'baru.cfg',
        role: 'router',
        text: '',
        message: 'Berkas dibuat',
      }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/countrylock/files/n'));
  });

  test('Skrip baru pada folder komputer mengisi folder dan nama baru.rsc dengan peran skrip', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Skrip baru di MIKROTIK' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(fieldValue(dialog, 'Folder')).toBe('MIKROTIK');
    expect((within(dialog).getByLabelText(/^Nama/) as HTMLInputElement).value).toBe('baru.rsc');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFiles.save', {
        path: 'MIKROTIK/baru.rsc',
        role: 'script',
        text: '',
        message: 'Skrip dibuat',
      }),
    );
  });

  test('Skrip baru dari header: area bisa diganti dan nama bawaan mengikuti area', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Skrip baru' }));
    const dialog = await screen.findByRole('alertdialog');
    const name = () => (within(dialog).getByLabelText(/^Nama/) as HTMLInputElement).value;
    expect(name()).toBe('baru.rsc');
    await pickLink(within(dialog), 'Area', 'Router jump');
    expect(name()).toBe('baru.cfg');
    await userEvent.clear(within(dialog).getByLabelText(/^Nama/));
    await userEvent.type(within(dialog).getByLabelText(/^Nama/), 'punyaku.cfg');
    await pickLink(within(dialog), 'Area', 'Komputer');
    expect(name()).toBe('punyaku.cfg');
  });

  test('Unggah pada baris folder membuka dialog unggah di area dan folder itu', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Unggah ke MIKROTIK' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Unggah berkas' });
    expect(within(dialog).getByText(/^Masuk ke MIKROTIK\./)).toBeTruthy();
    expect(areaPressed(dialog, 'Komputer')).toBe('true');
  });

  test('header desktop: Terbitkan bundel dan Unggah berkas membuka dialognya', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Terbitkan bundel' }));
    let dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByLabelText(/Catatan rilis/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Unggah berkas' }));
    dialog = await screen.findByRole('alertdialog', { name: 'Unggah berkas' });
    expect(areaPressed(dialog, 'Router jump')).toBe('true');
  });

  test('seret-lepas ke baris folder di halaman mengisi folder tujuan', async () => {
    await page();
    const name = await screen.findByText('UBIQUITI');
    const target = name.closest('li') as HTMLElement;
    const dataTransfer = {
      types: ['Files'],
      items: [],
      files: [new File([':put 1\n'], 'jatuh.rsc')],
    };
    fireEvent.dragEnter(target, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    expect(screen.getByText('Lepaskan untuk mengunggah ke Komputer / UBIQUITI')).toBeTruthy();
    fireEvent.drop(target, { dataTransfer });
    const dialog = await screen.findByRole('alertdialog', { name: 'Unggah berkas' });
    expect(areaPressed(dialog, 'Komputer')).toBe('true');
    await waitFor(() =>
      expect(dialog.querySelector('[data-path="UBIQUITI/jatuh.rsc"]')).toBeTruthy(),
    );
  });

  test('seret-lepas di luar baris folder membuka unggah ke akar Router jump', async () => {
    await page();
    const note = await screen.findByText(/^Draf bundel/);
    const dataTransfer = { types: ['Files'], items: [], files: [new File(['x'], 'jatuh.cfg')] };
    fireEvent.dragOver(note, { dataTransfer });
    fireEvent.drop(note, { dataTransfer });
    const dialog = await screen.findByRole('alertdialog', { name: 'Unggah berkas' });
    expect(areaPressed(dialog, 'Router jump')).toBe('true');
    await waitFor(() => expect(dialog.querySelector('[data-path="jatuh.cfg"]')).toBeTruthy());
  });

  test('Terbitkan bundel hanya untuk pengelola', async () => {
    me = makeMe({ permissions: { countrylock: 'edit' } });
    await page();
    await screen.findByText('system.npk');
    expect(screen.getByRole('button', { name: 'Skrip baru' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Terbitkan bundel' })).toBeNull();
  });

  test('Sunting untuk berkas teks; Lihat dan Ganti berkas untuk berkas biner', async () => {
    const { router } = await page();
    await screen.findByText('system.npk');
    expect(screen.getByRole('button', { name: 'Sunting MIKROTIK/mikrotik-ac.txt' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lihat firmware/system.npk' })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Ganti berkas MIKROTIK/mikrotik-ac.txt' }),
    ).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Ganti berkas firmware/system.npk' }));
    const dialog = await screen.findByRole('alertdialog');
    expect((within(dialog).getByLabelText(/Nama berkas di bundel/) as HTMLInputElement).value).toBe(
      'firmware/system.npk',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Sunting UBIQUITI/XM.txt' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/countrylock/files/b'));
  });

  test('keterangan baris: firmware pemakai berkas router dan skrip firmware', async () => {
    files = [
      file('r1', 'firmware/dipakai.npk', { role: 'router', kind: 'binary', usedBy: ['AC', 'XM'] }),
      file('r2', 'firmware/yatim.npk', { role: 'router', kind: 'binary', usedBy: [] }),
      file('a', 'MIKROTIK/mikrotik-ac.txt'),
    ];
    firmwares = [
      { code: 'AC', scriptPath: 'MIKROTIK/mikrotik-ac.txt' },
      { code: 'XM', scriptPath: null },
    ];
    await page();
    expect(await screen.findByText('/temp/firmware/dipakai.npk · dipakai AC, XM')).toBeTruthy();
    expect(screen.getByText('/temp/firmware/yatim.npk · tidak ikut bundel')).toBeTruthy();
    expect(await screen.findByText('skrip firmware AC')).toBeTruthy();
    expect(screen.queryAllByText(/· dipakai|tidak ikut bundel|^skrip firmware/)).toHaveLength(3);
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
    expect(screen.getByText('Wajib ada; tidak dapat dipindah atau dihapus')).toBeTruthy();
  });

  test('lencana per berkas dari temuan draf: merah bila ada error, kuning bila hanya peringatan', async () => {
    issues = [
      { severity: 'error', code: 'X', path: 'MIKROTIK/mikrotik-ac.txt', message: 'Rujukan rusak' },
      { severity: 'warning', code: 'Y', path: 'UBIQUITI/XM.txt', message: 'Perlu dicek' },
      { severity: 'warning', code: 'Z', path: 'UBIQUITI/XM.txt', message: 'Perlu dicek lagi' },
      { severity: 'error', code: 'W', message: 'Tanpa jalur' },
    ];
    const { router } = await page();
    const merah = await screen.findByRole('button', {
      name: '1 peringatan untuk MIKROTIK/mikrotik-ac.txt (1 kesalahan)',
    });
    expect(merah.textContent).toBe('1 peringatan');
    expect(merah.querySelector('[data-slot="badge"]')?.getAttribute('data-color')).toBe(
      'destructive',
    );
    expect(merah.getAttribute('title')).toBeNull();
    const kuning = screen.getByRole('button', { name: '2 peringatan untuk UBIQUITI/XM.txt' });
    expect(kuning.querySelector('[data-slot="badge"]')?.getAttribute('data-color')).toBe('warning');
    // Mengetuk lencana menampilkan temuannya, bukan membuka berkas.
    await userEvent.click(kuning);
    const tip = await screen.findByRole('tooltip');
    expect(within(tip).getByText('Perlu dicek lagi', { exact: false })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/');
    expect(screen.queryByText('Tanpa jalur')).toBeNull();
  });

  test('draf yang gagal dimuat tidak merusak halaman: berkas tampil tanpa lencana', async () => {
    draftFails = true;
    await page();
    expect(await screen.findByText('mikrotik-ac.txt')).toBeTruthy();
    expect(screen.queryByText(/peringatan$/)).toBeNull();
  });

  test('pencarian menyaring berkas di klien dan hanya menampilkan folder yang memuat hasil', async () => {
    folders = [folder('computer', 'kosong')];
    await page('xm');
    await screen.findByText('XM.txt');
    expect(screen.getByText('UBIQUITI')).toBeTruthy();
    expect(screen.queryByText('mikrotik-ac.txt')).toBeNull();
    expect(screen.queryByText('MIKROTIK')).toBeNull();
    expect(screen.queryByText('kosong')).toBeNull();
  });

  test('hapus: pratinjau dampak dulu, lalu menerapkan operasi hapus', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Hapus UBIQUITI/XM.txt' }));
    const dialog = await screen.findByRole('dialog');
    const operation = { type: 'delete', target: { kind: 'file', id: 'b' } };
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('clOps.preview', operation));
    expect(apiMock.mock.calls.some((call) => call[0] === 'clOps.apply')).toBe(false);
    const confirm = within(dialog).getByRole('button', { name: 'Hapus' }) as HTMLButtonElement;
    await waitFor(() => expect(confirm.disabled).toBe(false));
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clOps.apply', { operation, token: 'f'.repeat(64) }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('berkas dan folder punya aksi Ganti nama, Pindah, Hapus; settings.json tidak', async () => {
    files = [
      file('s', 'settings.json', { role: 'settings' }),
      file('a', 'MIKROTIK/mikrotik-ac.txt'),
      file('c', 'firmware/system.npk', { role: 'router', kind: 'binary' }),
    ];
    await page();
    await screen.findByText('settings.json');
    for (const verb of ['Ganti nama', 'Pindah', 'Hapus']) {
      for (const name of [
        'MIKROTIK/mikrotik-ac.txt',
        'firmware/system.npk',
        'folder MIKROTIK',
        'folder firmware',
      ]) {
        expect(screen.getByRole('button', { name: `${verb} ${name}` })).toBeTruthy();
      }
      expect(screen.queryByRole('button', { name: `${verb} settings.json` })).toBeNull();
      expect(screen.queryByRole('button', { name: `${verb} folder Komputer` })).toBeNull();
      expect(screen.queryByRole('button', { name: `${verb} folder Router jump` })).toBeNull();
    }
  });

  test('Pindah folder membuka dialog dengan sasaran folder itu', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Pindah folder UBIQUITI' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Pindah UBIQUITI' })).toBeTruthy();
    expect(await within(dialog).findByRole('list', { name: 'Folder di Router jump' })).toBeTruthy();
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

  test('tombol baris berupa ikon dengan aria-label dan tooltip', async () => {
    await page();
    const remove = await screen.findByRole('button', { name: 'Hapus UBIQUITI/XM.txt' });
    expect(remove.textContent).toBe('');
    expect(remove.getAttribute('title')).toBeNull();
    expect(remove.querySelector('svg')).toBeTruthy();
    await userEvent.hover(remove);
    expect((await screen.findByRole('tooltip')).textContent).toBe('Hapus UBIQUITI/XM.txt');
  });

  test('ponsel: satu tombol ⋯ per baris membuka lembar bawah berikon dan berlabel', async () => {
    media = mockMatchMedia(false);
    await page();
    await screen.findByText('mikrotik-ac.txt');
    expect(screen.queryByRole('button', { name: 'Skrip baru di MIKROTIK' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hapus MIKROTIK/mikrotik-ac.txt' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Aksi untuk MIKROTIK' }));
    const sheet = await screen.findByRole('dialog');
    for (const label of ['Unggah', 'Skrip baru', 'Folder baru', 'Ganti nama', 'Pindah', 'Hapus']) {
      expect(within(sheet).getByRole('button', { name: label }).querySelector('svg')).toBeTruthy();
    }
    // Membuka lembar tidak melipat barisnya.
    expect(screen.getByText('mikrotik-ac.txt')).toBeTruthy();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Skrip baru' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(fieldValue(dialog, 'Folder')).toBe('MIKROTIK');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('ponsel: lembar baris berkas memuat Sunting, Ganti nama, Pindah, dan Hapus', async () => {
    media = mockMatchMedia(false);
    await page();
    await screen.findByText('mikrotik-ac.txt');
    expect(screen.getAllByText('Teks · Revisi 2 · 2 KB')).toHaveLength(2);
    await userEvent.click(
      screen.getByRole('button', { name: 'Aksi untuk MIKROTIK/mikrotik-ac.txt' }),
    );
    const sheet = await screen.findByRole('dialog');
    for (const label of ['Sunting', 'Ganti nama', 'Pindah']) {
      expect(within(sheet).getByRole('button', { name: label })).toBeTruthy();
    }
    await userEvent.click(within(sheet).getByRole('button', { name: 'Hapus' }));
    const dialog = await screen.findByRole('dialog', { name: 'Hapus MIKROTIK/mikrotik-ac.txt' });
    const confirm = within(dialog).getByRole('button', { name: 'Hapus' }) as HTMLButtonElement;
    await waitFor(() => expect(confirm.disabled).toBe(false));
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clOps.apply', {
        operation: { type: 'delete', target: { kind: 'file', id: 'a' } },
        token: 'f'.repeat(64),
      }),
    );
  });

  test('ponsel: satu tombol melayang berisi Unggah, Skrip baru, Folder baru, Terbitkan bundel', async () => {
    media = mockMatchMedia(false);
    await page();
    await screen.findByText('mikrotik-ac.txt');
    expect(screen.queryByRole('button', { name: 'Terbitkan bundel' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Tambah atau unggah' }));
    const sheet = await screen.findByRole('dialog');
    expect(
      within(sheet)
        .getAllByRole('button')
        .map((button) => button.textContent)
        .filter((label) => label !== ''),
    ).toEqual(
      expect.arrayContaining([
        'Unggah berkas atau folder',
        'Skrip baru',
        'Folder baru',
        'Terbitkan bundel',
      ]),
    );
    await userEvent.click(within(sheet).getByRole('button', { name: 'Folder baru' }));
    expect(fieldValue(await screen.findByRole('alertdialog'), 'Area')).toBe('Komputer');
  });
});

describe('FilesPage: batas 20 folder', () => {
  const full = () => {
    folders = Array.from({ length: 20 }, (_, index) => folder('computer', `f${index}`));
  };

  test('dialog Folder baru menolak sebelum mengirim', async () => {
    full();
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Folder baru' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.type(within(dialog).getByLabelText(/^Nama/), 'baru');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Buat' }));
    expect(await within(dialog).findByText('Paling banyak 20 folder')).toBeTruthy();
    expect(apiMock.mock.calls.some((call) => call[0] === 'clFolders.create')).toBe(false);
  });

  test('field Folder tidak menawarkan folder baru dan menyebut alasannya', async () => {
    full();
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Skrip baru' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.type(within(dialog).getByRole('combobox', { name: 'Folder' }), 'zzz');
    expect(await screen.findByText('Paling banyak 20 folder')).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Folder "zzz"/ })).toBeNull();
  });
});

describe('FilesPage: pindah dan hapus massal', () => {
  const box = (name: string) => screen.queryByRole('checkbox', { name });
  const checkbox = (name: string) => screen.getByRole('checkbox', { name }) as HTMLButtonElement;
  const bulk = () => screen.queryByRole('region', { name: 'Aksi massal' });
  const withSettings = () => {
    files = [...files, file('set', 'settings.json', { role: 'settings' })];
  };

  test('centang folder mengunci isinya; area dan settings.json tanpa kotak', async () => {
    withSettings();
    await page();
    await screen.findByText('mikrotik-ac.txt');
    expect(box('Pilih settings.json')).toBeNull();
    expect(box('Pilih Komputer')).toBeNull();
    expect(bulk()).toBeNull();

    await userEvent.click(checkbox('Pilih folder MIKROTIK'));

    const child = checkbox('Pilih MIKROTIK/mikrotik-ac.txt');
    expect(child.getAttribute('aria-checked')).toBe('true');
    expect(child.disabled).toBe(true);
    expect(within(bulk() as HTMLElement).getByText('1 dipilih')).toBeTruthy();
  });

  test('melipat folder tidak membuang pilihan; mencari mengosongkannya', async () => {
    await page();
    await screen.findByText('XM.txt');
    await userEvent.click(checkbox('Pilih UBIQUITI/XM.txt'));
    await userEvent.click(screen.getByRole('button', { name: 'Lipat UBIQUITI' }));
    expect(screen.queryByText('XM.txt')).toBeNull();
    expect(within(bulk() as HTMLElement).getByText('1 dipilih')).toBeTruthy();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Cari berkas' }), 'mik');

    await waitFor(() => expect(bulk()).toBeNull());
  });

  test('shift-klik memilih rentang baris yang tampil', async () => {
    const user = userEvent.setup();
    await page();
    await screen.findByText('XM.txt');
    await user.click(checkbox('Pilih MIKROTIK/mikrotik-ac.txt'));
    await user.keyboard('{Shift>}');
    await user.click(checkbox('Pilih UBIQUITI/XM.txt'));
    await user.keyboard('{/Shift}');
    expect(checkbox('Pilih folder UBIQUITI').getAttribute('aria-checked')).toBe('true');
    expect(checkbox('Pilih MIKROTIK/mikrotik-ac.txt').getAttribute('aria-checked')).toBe('true');
  });

  test('hapus massal mengirim semua sasaran lalu mengosongkan pilihan', async () => {
    await page();
    await screen.findByText('XM.txt');
    await userEvent.click(checkbox('Pilih MIKROTIK/mikrotik-ac.txt'));
    await userEvent.click(checkbox('Pilih folder UBIQUITI'));
    await userEvent.click(within(bulk() as HTMLElement).getByRole('button', { name: 'Hapus' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Hapus 2 pilihan' })).toBeTruthy();
    const confirm = () =>
      within(dialog).getByRole('button', { name: 'Hapus' }) as HTMLButtonElement;
    await waitFor(() => expect(confirm().disabled).toBe(false));
    await userEvent.click(confirm());

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(bulk()).toBeNull();
    const sent = apiMock.mock.calls.find((call) => call[0] === 'clOps.applyBatch')?.[1];
    expect(sent.operation.targets).toEqual([
      { kind: 'file', id: 'a' },
      { kind: 'folder', area: 'computer', path: 'UBIQUITI' },
    ]);
  });

  test('ponsel: kotak centang baru tampil setelah "Pilih" di lembar baris', async () => {
    media = mockMatchMedia(false);
    await page();
    await screen.findByText('XM.txt');
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Aksi untuk UBIQUITI/XM.txt' }));
    const sheet = await screen.findByRole('dialog');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Pilih' }));

    await waitFor(() =>
      expect(checkbox('Pilih UBIQUITI/XM.txt').getAttribute('aria-checked')).toBe('true'),
    );
    // Mode pilih: tombol ⋯ baris disembunyikan.
    expect(screen.queryByRole('button', { name: 'Aksi untuk UBIQUITI/XM.txt' })).toBeNull();
  });
});
