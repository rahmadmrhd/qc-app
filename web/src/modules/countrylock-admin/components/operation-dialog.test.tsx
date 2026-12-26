import type { ClFileDto, ClFolderDto } from '@shared/contract';
import { CL_NAME_MESSAGE } from '@shared/countrylock-bundle';
import type { ClOperation, ClOperationPreviewDto } from '@shared/countrylock-operations';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

import { OperationDialog, type OperationIntent } from './operation-dialog';

function file(id: string, path: string, overrides: Partial<ClFileDto> = {}): ClFileDto {
  return {
    id,
    path,
    role: 'script',
    kind: 'text',
    headRev: 1,
    size: 10,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-12-04T01:00:00.000Z',
    updatedBy: 'admin@x.com',
    removed: false,
    ...overrides,
  };
}

const folder = (area: ClFolderDto['area'], path: string): ClFolderDto => ({
  id: `${area}:${path}`,
  area,
  path,
  updatedAt: '2026-12-04T01:00:00.000Z',
});

const TOKEN = 'f'.repeat(64);

function preview(overrides: Partial<ClOperationPreviewDto> = {}): ClOperationPreviewDto {
  return {
    token: TOKEN,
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
    ...overrides,
  };
}

let files: ClFileDto[];
let folders: ClFolderDto[];
let previewOf: (operation: ClOperation) => ClOperationPreviewDto;
let applyError: ApiError | null;
const onOpenChange = vi.fn();
const onDone = vi.fn();

beforeEach(() => {
  installIntersectionObserver();
  onOpenChange.mockReset();
  onDone.mockReset();
  files = [
    file('s', 'MIKROTIK/ac.rsc'),
    file('r', 'os/boot.cfg', { role: 'router' }),
    file('b', 'os/system.npk', { role: 'router', kind: 'binary' }),
  ];
  folders = [folder('computer', 'MIKROTIK'), folder('router', 'os')];
  previewOf = () => preview();
  applyError = null;
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: unknown) => {
    if (id === 'clFiles.list') return files;
    if (id === 'clFolders.list') return folders;
    if (id === 'clOps.preview') return previewOf(input as ClOperation);
    if (id === 'clOps.apply') {
      if (applyError !== null) throw applyError;
      return { moved: 1, removed: 0, rewritten: 0 };
    }
    throw new Error(`api tak terduga: ${id}`);
  });
});

const open = (intent: OperationIntent) =>
  renderInRouter(<OperationDialog intent={intent} onOpenChange={onOpenChange} onDone={onDone} />);

const renameBoot: OperationIntent = {
  type: 'rename',
  target: { kind: 'file', id: 'r' },
  area: 'router',
  path: 'os/boot.cfg',
};
const moveBoot: OperationIntent = { ...renameBoot, type: 'move' };

const callsOf = (id: string) => apiMock.mock.calls.filter((call) => call[0] === id);
const lastPreview = () => callsOf('clOps.preview').at(-1)?.[1] as ClOperation;

const button = (scope: HTMLElement, name: string | RegExp) =>
  within(scope).getByRole('button', { name }) as HTMLButtonElement;

const tree = (area: 'Komputer' | 'Router jump') =>
  screen.getByRole('list', { name: `Folder di ${area}` });

/** Isi baris diff (tanpa tanda − dan +): yang lama (`del`) atau baru (`ins`). */
const diffLines = (scope: HTMLElement, tag: 'del' | 'ins') =>
  [...scope.querySelectorAll(`${tag} code`)].map((code) => code.textContent);
const marks = (scope: HTMLElement, tag: 'del' | 'ins') =>
  [...scope.querySelectorAll(`${tag} mark`)].map((mark) => mark.textContent);

/** Pilih akar Komputer pada pemilih pohon lalu minta pratinjau. */
async function previewMoveToComputerRoot(dialog: HTMLElement) {
  await screen.findByRole('list', { name: 'Folder di Komputer' });
  await userEvent.click(button(tree('Komputer'), 'Komputer (/)'));
  await userEvent.click(button(dialog, 'Lihat pratinjau'));
}

describe('OperationDialog: ganti nama', () => {
  test('berkas di akar area: letaknya ditulis sebagai /', async () => {
    files = [file('s', 'ac.rsc')];
    await open({
      type: 'rename',
      target: { kind: 'file', id: 's' },
      area: 'computer',
      path: 'ac.rsc',
    });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Di / (Komputer)')).toBeTruthy();
  });

  test('rename: isi nama, pratinjau menampilkan lama → baru, baris skrip, firmware, dan Berkas di router yang ikut berubah', async () => {
    previewOf = () =>
      preview({
        moves: [
          {
            fileId: 'r',
            from: 'os/boot.cfg',
            fromArea: 'router',
            to: 'os/boot2.cfg',
            toArea: 'router',
          },
        ],
        scripts: [
          {
            path: 'MIKROTIK/ac.rsc',
            lines: [{ line: 2, before: 'get /temp/os/boot.cfg', after: 'get /temp/os/boot2.cfg' }],
          },
        ],
        firmwares: [{ id: 'fw', label: 'TP-Link AC', from: 'a/lama.rsc', to: 'a/baru.rsc' }],
        routerWork: [{ kind: 'moved', from: 'os/boot.cfg', path: 'os/boot2.cfg' }],
        warnings: ['Jalur yang disusun dari variabel tidak ikut diubah'],
      });
    await open(renameBoot);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Ganti nama os/boot.cfg' })).toBeTruthy();
    const name = within(dialog).getByLabelText(/^Nama baru/) as HTMLInputElement;
    expect(name.value).toBe('boot.cfg');
    expect(button(dialog, 'Lihat pratinjau').disabled).toBe(true);
    await userEvent.clear(name);
    await userEvent.type(name, 'boot2.cfg');
    expect(callsOf('clOps.preview')).toHaveLength(0);
    await userEvent.click(button(dialog, 'Lihat pratinjau'));

    expect(await within(dialog).findByText('os/boot.cfg → os/boot2.cfg')).toBeTruthy();
    expect(lastPreview()).toEqual({
      type: 'move',
      target: { kind: 'file', id: 'r' },
      toArea: 'router',
      toPath: 'os/boot2.cfg',
    });
    expect(within(dialog).getByText('Rujukan di skrip diperbaiki otomatis')).toBeTruthy();
    expect(within(dialog).getByText('MIKROTIK/ac.rsc')).toBeTruthy();
    expect(diffLines(dialog, 'del')).toEqual(['get /temp/os/boot.cfg', 'Skrip: a/lama.rsc']);
    expect(diffLines(dialog, 'ins')).toEqual(['get /temp/os/boot2.cfg', 'Skrip: a/baru.rsc']);
    expect(marks(dialog, 'del')).toEqual(['boot', 'lama']);
    expect(marks(dialog, 'ins')).toEqual(['boot2', 'baru']);
    expect(within(dialog).getByText('Baris 2')).toBeTruthy();
    expect(within(dialog).getByText('Firmware terdampak')).toBeTruthy();
    expect(within(dialog).getByText('TP-Link AC')).toBeTruthy();
    expect(within(dialog).getByText('Berkas di router yang ikut berubah')).toBeTruthy();
    expect(
      within(dialog).getByText('Pindah/ganti nama: /temp/os/boot.cfg → /temp/os/boot2.cfg'),
    ).toBeTruthy();
    expect(
      within(dialog).getByText('Jalur yang disusun dari variabel tidak ikut diubah'),
    ).toBeTruthy();

    await userEvent.click(button(dialog, 'Ganti nama'));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(callsOf('clOps.apply')[0]?.[1]).toEqual({
      operation: lastPreview(),
      token: TOKEN,
    });
  });

  test('nama dengan garis miring ditolak di isian; folder diganti lewat Pindah', async () => {
    await open(renameBoot);
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText(/^Nama baru/);
    await userEvent.clear(name);
    await userEvent.type(name, 'lain/boot.cfg');
    expect(
      within(dialog).getByText('Nama tidak boleh memuat garis miring; pakai Pindah'),
    ).toBeTruthy();
    expect(button(dialog, 'Lihat pratinjau').disabled).toBe(true);
  });

  /** Mengisi nama baru dengan sekali tempel: mengetik ratusan karakter satu per satu melewati batas waktu saat paralel. */
  async function fillName(intent: OperationIntent, value: string) {
    await open(intent);
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText(/^Nama baru/);
    await userEvent.clear(name);
    await userEvent.paste(value);
    return dialog;
  }

  test.each([
    ['a b.cfg', CL_NAME_MESSAGE],
    ['foto.png', 'Berkas ditolak: berkas gambar .png'],
    ['x'.repeat(198), 'Nama berkas maksimal 200 karakter'],
  ])(
    'nama baru %s diberi tahu di bawah isian dan tidak dapat dipratinjau',
    async (value, message) => {
      const dialog = await fillName(renameBoot, value);
      expect(within(dialog).getByText(message)).toBeTruthy();
      expect(button(dialog, 'Lihat pratinjau').disabled).toBe(true);
    },
  );

  test('nama lama yang melanggar tidak ditegur selama belum diubah', async () => {
    files.push(file('l', 'os/logo lama.png', { role: 'router', kind: 'binary' }));
    await open({
      type: 'rename',
      target: { kind: 'file', id: 'l' },
      area: 'router',
      path: 'os/logo lama.png',
    });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText(CL_NAME_MESSAGE)).toBeNull();
    expect(within(dialog).queryByText(/^Berkas ditolak/)).toBeNull();
    const name = within(dialog).getByLabelText(/^Nama baru/);
    await userEvent.clear(name);
    await userEvent.type(name, 'logo.png');
    expect(within(dialog).getByText('Berkas ditolak: berkas gambar .png')).toBeTruthy();
  });

  test('nama folder tidak terkena daftar tolak berkas; nama folder yang sudah ada tidak diperiksa lagi', async () => {
    folders.push(folder('computer', 'lama sekali'));
    const dialog = await fillName(
      {
        type: 'rename',
        target: { kind: 'folder', area: 'computer', path: 'MIKROTIK' },
        area: 'computer',
        path: 'MIKROTIK',
      },
      'foto.png',
    );
    expect(within(dialog).queryByText(/^Berkas ditolak/)).toBeNull();
    expect(button(dialog, 'Lihat pratinjau').disabled).toBe(false);
    const name = within(dialog).getByLabelText(/^Nama baru/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Lama Sekali');
    await waitFor(() => expect(button(dialog, 'Lihat pratinjau').disabled).toBe(false));
    expect(within(dialog).queryByText(CL_NAME_MESSAGE)).toBeNull();
    await userEvent.type(name, ' baru');
    expect(within(dialog).getByText(CL_NAME_MESSAGE)).toBeTruthy();
  });

  test('rename folder kosong: baris folder kosong tampil walau tak ada berkas yang berpindah', async () => {
    folders.push(folder('computer', 'kosong'));
    await open({
      type: 'rename',
      target: { kind: 'folder', area: 'computer', path: 'kosong' },
      area: 'computer',
      path: 'kosong',
    });
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText(/^Nama baru/);
    await userEvent.clear(name);
    await userEvent.type(name, 'arsip');
    await userEvent.click(button(dialog, 'Lihat pratinjau'));
    expect(await within(dialog).findByText('kosong → arsip (folder kosong)')).toBeTruthy();
    expect(button(dialog, 'Ganti nama').disabled).toBe(false);
  });

  test('Kembali mengembalikan ke isian dengan nama yang sudah diketik', async () => {
    await open(renameBoot);
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText(/^Nama baru/);
    await userEvent.clear(name);
    await userEvent.type(name, 'x.cfg');
    await userEvent.click(button(dialog, 'Lihat pratinjau'));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Kembali' }));
    expect((within(dialog).getByLabelText(/^Nama baru/) as HTMLInputElement).value).toBe('x.cfg');
  });
});

describe('OperationDialog: pindah', () => {
  test('pindah: pemilih pohon dua area; folder yang dipindah, lokasi sekarang, dan area Komputer untuk biner tidak bisa dipilih, dengan alasan', async () => {
    folders.push(folder('computer', 'MIKROTIK/lama'));
    const moving = await open({
      type: 'move',
      target: { kind: 'folder', area: 'computer', path: 'MIKROTIK' },
      area: 'computer',
      path: 'MIKROTIK',
    });
    await screen.findByRole('list', { name: 'Folder di Komputer' });
    const computer = tree('Komputer');
    expect(button(computer, 'Komputer (lokasi sekarang)').disabled).toBe(true);
    expect(button(computer, 'MIKROTIK (folder yang dipindah)').disabled).toBe(true);
    expect(button(computer, 'MIKROTIK/lama (folder yang dipindah)').disabled).toBe(true);
    expect(button(computer, 'Folder baru di MIKROTIK').disabled).toBe(true);
    expect(button(tree('Router jump'), 'Router jump (/)').disabled).toBe(false);
    expect(button(tree('Router jump'), 'os').disabled).toBe(false);
    expect(button(screen.getByRole('dialog'), 'Lihat pratinjau').disabled).toBe(true);
    moving.unmount();

    await open({
      type: 'move',
      target: { kind: 'file', id: 'b' },
      area: 'router',
      path: 'os/system.npk',
    });
    await screen.findByRole('list', { name: 'Folder di Komputer' });
    expect(button(tree('Komputer'), 'Komputer (Komputer hanya berisi teks)').disabled).toBe(true);
    expect(button(tree('Komputer'), 'MIKROTIK (Komputer hanya berisi teks)').disabled).toBe(true);
    expect(button(tree('Router jump'), 'os (lokasi sekarang)').disabled).toBe(true);
  });

  test('pindah folder berisi biner: area Komputer tidak bisa dipilih', async () => {
    await open({
      type: 'move',
      target: { kind: 'folder', area: 'router', path: 'os' },
      area: 'router',
      path: 'os',
    });
    await screen.findByRole('list', { name: 'Folder di Komputer' });
    expect(button(tree('Komputer'), 'Komputer (Komputer hanya berisi teks)').disabled).toBe(true);
  });

  test('pindah ke folder lain memakai nama tetap dan menyebut area tujuan', async () => {
    previewOf = () =>
      preview({
        moves: [
          {
            fileId: 'r',
            from: 'os/boot.cfg',
            fromArea: 'router',
            to: 'MIKROTIK/boot.cfg',
            toArea: 'computer',
          },
        ],
      });
    await open(moveBoot);
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('list', { name: 'Folder di Komputer' });
    await userEvent.click(button(tree('Komputer'), 'MIKROTIK'));
    await userEvent.click(button(dialog, 'Lihat pratinjau'));
    expect(
      await within(dialog).findByText('os/boot.cfg → MIKROTIK/boot.cfg (Komputer)'),
    ).toBeTruthy();
    expect(lastPreview()).toEqual({
      type: 'move',
      target: { kind: 'file', id: 'r' },
      toArea: 'computer',
      toPath: 'MIKROTIK/boot.cfg',
    });
  });

  test('folder baru dari pemilih pohon ikut diterapkan', async () => {
    previewOf = () =>
      preview({
        moves: [
          {
            fileId: 'r',
            from: 'os/boot.cfg',
            fromArea: 'router',
            to: 'os/v2/boot.cfg',
            toArea: 'router',
          },
        ],
      });
    await open(moveBoot);
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('list', { name: 'Folder di Router jump' });
    await userEvent.click(button(tree('Router jump'), 'Folder baru di os'));
    await userEvent.type(within(dialog).getByLabelText('Nama folder baru'), 'v2{Enter}');
    expect(button(tree('Router jump'), 'os/v2 (folder baru)').getAttribute('aria-pressed')).toBe(
      'true',
    );
    // Enter di isian nama folder tidak langsung meminta pratinjau.
    expect(callsOf('clOps.preview')).toHaveLength(0);
    await userEvent.click(button(dialog, 'Lihat pratinjau'));
    expect(await within(dialog).findByText('Folder baru')).toBeTruthy();
    expect(within(dialog).getByText('os/v2 (Router jump)')).toBeTruthy();
    const expected = {
      type: 'move',
      target: { kind: 'file', id: 'r' },
      toArea: 'router',
      toPath: 'os/v2/boot.cfg',
      createFolders: [{ area: 'router', path: 'os/v2' }],
    };
    expect(lastPreview()).toEqual(expected);
    await userEvent.click(button(dialog, 'Pindahkan'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(callsOf('clOps.apply')[0]?.[1]).toEqual({ operation: expected, token: TOKEN });
  });

  const moveScript: OperationIntent = {
    type: 'move',
    target: { kind: 'file', id: 's' },
    area: 'computer',
    path: 'MIKROTIK/ac.rsc',
  };

  async function createFolder(area: 'Komputer' | 'Router jump', parent: string, name: string) {
    await userEvent.click(button(tree(area), `Folder baru di ${parent}`));
    await userEvent.type(screen.getByLabelText('Nama folder baru'), `${name}{Enter}`);
  }

  /** `createFolders` pada pratinjau yang diminta dengan tujuan baris `row`. */
  async function foldersSentFor(area: 'Komputer' | 'Router jump', row: string) {
    const dialog = screen.getByRole('dialog');
    await userEvent.click(button(tree(area), row));
    const before = callsOf('clOps.preview').length;
    await userEvent.click(button(dialog, 'Lihat pratinjau'));
    await waitFor(() => expect(callsOf('clOps.preview').length).toBeGreaterThan(before));
    const sent = lastPreview() as Extract<ClOperation, { type: 'move' }>;
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Kembali' }));
    return sent.createFolders?.map((item) => `${item.area}:${item.path}`) ?? [];
  }

  test('hanya folder baru di jalur tujuan yang dikirim; yang lain dibuang', async () => {
    await open(moveScript);
    await screen.findByRole('list', { name: 'Folder di Router jump' });
    await createFolder('Komputer', 'Komputer', 'lepas');
    await createFolder('Router jump', 'os', 'v2');
    await createFolder('Router jump', 'os/v2', 'v3');
    await createFolder('Router jump', 'Router jump', 'lain');

    expect(await foldersSentFor('Router jump', 'os/v2/v3 (folder baru)')).toEqual([
      'router:os/v2',
      'router:os/v2/v3',
    ]);
    expect(await foldersSentFor('Router jump', 'os/v2 (folder baru)')).toEqual(['router:os/v2']);
    expect(await foldersSentFor('Router jump', 'os')).toEqual([]);
    expect(await foldersSentFor('Komputer', 'Komputer (/)')).toEqual([]);
  });

  test('pratinjau hanya menyebut folder baru yang dikirim', async () => {
    previewOf = () =>
      preview({
        moves: [
          {
            fileId: 's',
            from: 'MIKROTIK/ac.rsc',
            fromArea: 'computer',
            to: 'baru/ac.rsc',
            toArea: 'computer',
          },
        ],
      });
    await open(moveScript);
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('list', { name: 'Folder di Komputer' });
    await createFolder('Router jump', 'os', 'lepas');
    await createFolder('Komputer', 'Komputer', 'baru');
    await userEvent.click(button(dialog, 'Lihat pratinjau'));
    expect(await within(dialog).findByText('baru (Komputer)')).toBeTruthy();
    expect(within(dialog).queryByText(/lepas/)).toBeNull();
  });

  test('batas 20 folder hanya menghitung folder baru yang akan dikirim', async () => {
    folders = Array.from({ length: 19 }, (_, index) => folder('computer', `f${index}`));
    await open(moveScript);
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('list', { name: 'Folder di Router jump' });
    await createFolder('Router jump', 'Router jump', 'satu');
    // "satu" tidak berada di jalur "dua", jadi hanya "dua" yang menambah hitungan.
    await createFolder('Router jump', 'Router jump', 'dua');
    expect(within(dialog).queryByText('Paling banyak 20 folder')).toBeNull();
    await createFolder('Router jump', 'dua', 'tiga');
    expect(within(dialog).getByText('Paling banyak 20 folder')).toBeTruthy();
  });

  test('folder baru yang namanya sudah dipakai atau melewati batas ditolak di pemilih', async () => {
    await open(moveBoot);
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('list', { name: 'Folder di Router jump' });
    await userEvent.click(button(tree('Router jump'), 'Folder baru di Router jump'));
    await userEvent.type(within(dialog).getByLabelText('Nama folder baru'), 'OS{Enter}');
    expect(within(dialog).getByText('Sudah ada berkas atau folder bernama OS')).toBeTruthy();
  });

  test('batas 20 folder berlaku bagi folder baru di pemilih', async () => {
    folders = Array.from({ length: 20 }, (_, index) => folder('computer', `f${index}`));
    await open(moveBoot);
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('list', { name: 'Folder di Router jump' });
    await userEvent.click(button(tree('Router jump'), 'Folder baru di Router jump'));
    await userEvent.type(within(dialog).getByLabelText('Nama folder baru'), 'baru{Enter}');
    expect(within(dialog).getByText('Paling banyak 20 folder')).toBeTruthy();
  });
});

describe('OperationDialog: bentrok', () => {
  /** Bentrok mengikuti pilihan yang dikirim, seperti rencana server. */
  const clashingPreview = (operation: ClOperation): ClOperationPreviewDto => {
    if (operation.type !== 'move') return preview();
    const choices = operation.onFileClash ?? {};
    const clashes = [
      { fileId: 'x', from: 'os/a.cfg', to: 'MIKROTIK/a.cfg', canOverwrite: true, reason: '' },
      {
        fileId: 'y',
        from: 'os/b.cfg',
        to: 'MIKROTIK/b.cfg',
        canOverwrite: false,
        reason: 'Ada folder bernama sama',
      },
    ].map((clash) => ({
      ...clash,
      choice: choices[clash.fileId] ?? null,
      renamedTo: choices[clash.fileId] === 'rename' ? `${clash.to}-2` : null,
    }));
    return preview({ clashes, unresolved: clashes.filter((c) => c.choice === null).length });
  };

  const group = (name: string) => screen.getByRole('group', { name });

  test('bentrok: Timpa atau Nama otomatis wajib dipilih (ada pilihan massal); Gabungkan untuk folder; tombol terapkan nonaktif selama belum dipilih', async () => {
    previewOf = clashingPreview;
    await open(moveBoot);
    const dialog = await screen.findByRole('dialog');
    await previewMoveToComputerRoot(dialog);
    expect(await within(dialog).findByText('MIKROTIK/a.cfg sudah ada')).toBeTruthy();
    expect(within(dialog).getByText('Ada folder bernama sama')).toBeTruthy();
    expect(button(dialog, 'Pindahkan').disabled).toBe(true);
    expect(button(group('MIKROTIK/b.cfg sudah ada'), 'Timpa').disabled).toBe(true);

    await userEvent.click(button(group('MIKROTIK/a.cfg sudah ada'), 'Nama otomatis'));
    expect(await within(dialog).findByText('→ menjadi MIKROTIK/a.cfg-2')).toBeTruthy();
    expect(lastPreview()).toMatchObject({ onFileClash: { x: 'rename' } });
    expect(button(dialog, 'Pindahkan').disabled).toBe(true);

    // Pilihan massal Timpa: baris yang tidak boleh ditimpa mendapat Nama otomatis.
    await userEvent.click(button(group('Untuk semua berkas bentrok'), 'Timpa'));
    expect(
      await within(dialog).findByText('→ berkas tujuan diganti; riwayatnya tetap tersimpan'),
    ).toBeTruthy();
    expect(lastPreview()).toMatchObject({ onFileClash: { x: 'overwrite', y: 'rename' } });
    await waitFor(() => expect(button(dialog, 'Pindahkan').disabled).toBe(false));
    expect(button(group('MIKROTIK/a.cfg sudah ada'), 'Timpa').getAttribute('aria-pressed')).toBe(
      'true',
    );

    await userEvent.click(button(group('Untuk semua berkas bentrok'), 'Nama otomatis'));
    await waitFor(() =>
      expect(lastPreview()).toMatchObject({ onFileClash: { x: 'rename', y: 'rename' } }),
    );
  });

  test('Gabungkan atau Nama otomatis untuk folder; mengganti pilihan folder membuang pilihan berkas', async () => {
    previewOf = (operation) => {
      if (operation.type !== 'move' || operation.onFolderClash === undefined) {
        return preview({
          folderClash: { path: 'MIKROTIK/os', canMerge: true, choice: null, renamedTo: null },
          unresolved: 1,
        });
      }
      const merged = operation.onFolderClash === 'merge';
      const folderClash = {
        path: 'MIKROTIK/os',
        canMerge: true,
        choice: operation.onFolderClash,
        renamedTo: merged ? null : 'MIKROTIK/os-2',
      };
      if (!merged) return preview({ folderClash });
      const choice = operation.onFileClash?.x ?? null;
      return preview({
        folderClash,
        clashes: [
          {
            fileId: 'x',
            from: 'os/a.cfg',
            to: 'MIKROTIK/os/a.cfg',
            canOverwrite: true,
            reason: '',
            choice,
            renamedTo: null,
          },
        ],
        unresolved: choice === null ? 1 : 0,
      });
    };
    await open({
      type: 'move',
      target: { kind: 'folder', area: 'router', path: 'os' },
      area: 'router',
      path: 'os',
    });
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('list', { name: 'Folder di Router jump' });
    // Folder biner hanya dapat tetap di Router jump: lewat folder baru.
    await userEvent.click(button(tree('Router jump'), 'Folder baru di Router jump'));
    await userEvent.type(within(dialog).getByLabelText('Nama folder baru'), 'arsip{Enter}');
    await userEvent.click(button(dialog, 'Lihat pratinjau'));

    expect(await within(dialog).findByText('Tujuan "MIKROTIK/os" sudah ada')).toBeTruthy();
    expect(button(dialog, 'Pindahkan').disabled).toBe(true);
    const folderGroup = () => group('Tujuan "MIKROTIK/os" sudah ada');
    await userEvent.click(button(folderGroup(), 'Gabungkan'));
    await userEvent.click(
      button(await screen.findByRole('group', { name: 'MIKROTIK/os/a.cfg sudah ada' }), 'Timpa'),
    );
    await waitFor(() =>
      expect(lastPreview()).toMatchObject({
        onFolderClash: 'merge',
        onFileClash: { x: 'overwrite' },
      }),
    );

    await userEvent.click(button(folderGroup(), 'Nama otomatis'));
    expect(await within(dialog).findByText('→ menjadi MIKROTIK/os-2')).toBeTruthy();
    expect(lastPreview()).toMatchObject({ onFolderClash: 'rename' });
    expect(lastPreview()).not.toHaveProperty('onFileClash');
  });

  test('Gabungkan nonaktif bila tujuan tidak bisa digabung', async () => {
    previewOf = () =>
      preview({
        folderClash: { path: 'MIKROTIK/boot', canMerge: false, choice: null, renamedTo: null },
        unresolved: 1,
      });
    await open(moveBoot);
    const dialog = await screen.findByRole('dialog');
    await previewMoveToComputerRoot(dialog);
    expect(await within(dialog).findByText('Ada berkas bernama sama')).toBeTruthy();
    expect(button(group('Tujuan "MIKROTIK/boot" sudah ada'), 'Gabungkan').disabled).toBe(true);
  });
});

describe('OperationDialog: hasil pratinjau', () => {
  const oneMove = () =>
    preview({
      moves: [
        { fileId: 'r', from: 'os/boot.cfg', fromArea: 'router', to: 'boot.cfg', toArea: 'router' },
      ],
    });

  async function previewMoveToRouterRoot() {
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('list', { name: 'Folder di Router jump' });
    await userEvent.click(button(tree('Router jump'), 'Router jump (/)'));
    await userEvent.click(button(dialog, 'Lihat pratinjau'));
    return dialog;
  }

  test('tanpa dampak: konfirmasi singkat', async () => {
    previewOf = oneMove;
    await open(moveBoot);
    const dialog = await previewMoveToRouterRoot();
    expect(
      await within(dialog).findByText(
        'Tidak ada skrip, firmware, atau berkas router yang terdampak.',
      ),
    ).toBeTruthy();
    for (const heading of [
      'Rujukan di skrip diperbaiki otomatis',
      'Firmware terdampak',
      'Berkas di router yang ikut berubah',
      'Peringatan',
      'Tidak bisa diterapkan',
      'Akan ditimpa',
    ]) {
      expect(within(dialog).queryByText(heading)).toBeNull();
    }
    expect(button(dialog, 'Pindahkan').disabled).toBe(false);
  });

  test('ada penghalang: tombol terapkan nonaktif', async () => {
    previewOf = () => preview({ blockers: ['settings.json tidak dapat dipindah'] });
    await open(moveBoot);
    const dialog = await previewMoveToRouterRoot();
    expect(await within(dialog).findByText('Tidak bisa diterapkan')).toBeTruthy();
    expect(within(dialog).getByText('settings.json tidak dapat dipindah')).toBeTruthy();
    expect(button(dialog, 'Pindahkan').disabled).toBe(true);
    expect(
      within(dialog).queryByText(
        'Tidak ada skrip, firmware, atau berkas router yang terdampak.',
      ),
    ).toBeNull();
  });

  test('berkas yang ditimpa dan firmware yang dikosongkan disebut', async () => {
    previewOf = () =>
      preview({
        moves: [
          {
            fileId: 's',
            from: 'MIKROTIK/ac.rsc',
            fromArea: 'computer',
            to: 'ac.rsc',
            toArea: 'router',
          },
        ],
        overwritten: [{ fileId: 'z', path: 'ac.rsc', area: 'router' }],
        firmwares: [
          { id: 'f1', label: 'Pindah', from: 'MIKROTIK/ac.rsc', to: null },
          { id: 'f2', label: 'Lain', from: 'x.rsc', to: null },
        ],
      });
    await open(moveBoot);
    const dialog = await previewMoveToRouterRoot();
    expect(await within(dialog).findByText('Akan ditimpa')).toBeTruthy();
    expect(
      within(dialog).getByText(
        'ac.rsc: diganti berkas yang dipindah; riwayat lamanya tetap tersimpan',
      ),
    ).toBeTruthy();
    expect(diffLines(dialog, 'del')).toEqual(['Skrip: MIKROTIK/ac.rsc', 'Skrip: x.rsc']);
    expect(diffLines(dialog, 'ins')).toEqual(['Skrip: (dikosongkan)', 'Skrip: (dikosongkan)']);
    // Alasannya hanya untuk skrip yang dikosongkan karena pindah ke Router jump.
    expect(within(dialog).getAllByText('Dikosongkan karena pindah ke Router jump')).toHaveLength(1);
    expect(within(dialog).getByText('Pindah')).toBeTruthy();
    expect(within(dialog).getByText('Lain')).toBeTruthy();
  });

  test('penerapan usang: pratinjau dihitung ulang dan pesannya tampil', async () => {
    previewOf = oneMove;
    applyError = new ApiError(
      'CONFLICT',
      'Data berubah sejak pratinjau. Periksa pratinjau yang baru.',
      'r1',
    );
    await open(moveBoot);
    const dialog = await previewMoveToRouterRoot();
    await within(dialog).findByText('os/boot.cfg → boot.cfg');
    const before = callsOf('clOps.preview').length;
    await userEvent.click(button(dialog, 'Pindahkan'));
    expect(
      await within(dialog).findByText('Data berubah sejak pratinjau. Periksa pratinjau yang baru.'),
    ).toBeTruthy();
    await waitFor(() => expect(callsOf('clOps.preview').length).toBe(before + 1));
    expect(onDone).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();

    // Keadaan berubah jadi berpenghalang saat diterapkan (VALIDATION): diperlakukan sama.
    applyError = new ApiError('VALIDATION', 'Masih ada nama bentrok yang belum dipilih', 'r2');
    await waitFor(() => expect(button(dialog, 'Pindahkan').disabled).toBe(false));
    await userEvent.click(button(dialog, 'Pindahkan'));
    expect(
      await within(dialog).findByText('Masih ada nama bentrok yang belum dipilih'),
    ).toBeTruthy();
    await waitFor(() => expect(callsOf('clOps.preview').length).toBe(before + 2));
  });

  test('sasaran hilang saat diterapkan: pratinjau lama dibuang, terapkan nonaktif, daftar dimuat ulang', async () => {
    let gone = false;
    previewOf = () => {
      if (gone) throw new ApiError('NOT_FOUND', 'Berkas tidak ditemukan', 'r4');
      return oneMove();
    };
    await open(moveBoot);
    const dialog = await previewMoveToRouterRoot();
    await within(dialog).findByText('os/boot.cfg → boot.cfg');
    gone = true;
    applyError = new ApiError('NOT_FOUND', 'Berkas tidak ditemukan', 'r4');
    const lists = callsOf('clFiles.list').length;
    await userEvent.click(button(dialog, 'Pindahkan'));
    expect(await within(dialog).findByText('Berkas tidak ditemukan')).toBeTruthy();
    await waitFor(() => expect(within(dialog).queryByText('os/boot.cfg → boot.cfg')).toBeNull());
    expect(button(dialog, 'Pindahkan').disabled).toBe(true);
    await waitFor(() => expect(callsOf('clFiles.list').length).toBeGreaterThan(lists));
    expect(onDone).not.toHaveBeenCalled();
  });

  test('sisipan folder pada rujukan: hanya bagian itu yang disorot', async () => {
    previewOf = () =>
      preview({
        ...oneMove(),
        scripts: [
          {
            path: 'MIKROTIK/ac.rsc',
            lines: [{ line: 4, before: '/temp/ac.npk', after: '/temp/MIKROTIK/ac.npk' }],
          },
        ],
      });
    await open(moveBoot);
    const dialog = await previewMoveToRouterRoot();
    await within(dialog).findByText('Baris 4');
    expect(marks(dialog, 'ins')).toEqual(['MIKROTIK/']);
    expect(marks(dialog, 'del')).toEqual([]);
    expect(dialog.querySelector('del')?.textContent).toBe('−/temp/ac.npk');
    expect(dialog.querySelector('ins')?.textContent).toBe('+/temp/MIKROTIK/ac.npk');
  });

  test('baris bertuliskan sama tampil semua tanpa kunci kembar', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    previewOf = () => preview({ ...oneMove(), warnings: ['Peringatan sama', 'Peringatan sama'] });
    await open(moveBoot);
    const dialog = await previewMoveToRouterRoot();
    expect(await within(dialog).findAllByText('Peringatan sama')).toHaveLength(2);
    expect(errors.mock.calls.filter((call) => String(call[0]).includes('same key'))).toEqual([]);
    errors.mockRestore();
  });

  test('pratinjau yang gagal dimuat: pesan dan Coba lagi; tombol terapkan nonaktif', async () => {
    let fails = true;
    previewOf = () => {
      if (fails) throw new ApiError('INTERNAL', 'Server galat', 'r3');
      return oneMove();
    };
    await open(moveBoot);
    const dialog = await previewMoveToRouterRoot();
    expect(await within(dialog).findByRole('button', { name: 'Coba lagi' })).toBeTruthy();
    expect(button(dialog, 'Pindahkan').disabled).toBe(true);
    fails = false;
    await userEvent.click(button(dialog, 'Coba lagi'));
    expect(await within(dialog).findByText('os/boot.cfg → boot.cfg')).toBeTruthy();
  });
});

describe('OperationDialog: hapus', () => {
  test('hapus berkas: pratinjau langsung, lalu menerapkan', async () => {
    previewOf = () =>
      preview({
        removed: [{ fileId: 'r', path: 'os/boot.cfg', area: 'router' }],
        warnings: ['Skrip MIKROTIK/ac.rsc merujuk /temp/os/boot.cfg yang akan dihapus'],
        routerWork: [{ kind: 'removed', path: 'os/boot.cfg' }],
      });
    await open({ ...renameBoot, type: 'delete' });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Hapus os/boot.cfg' })).toBeTruthy();
    expect(within(dialog).getByText('Periksa dampaknya sebelum menghapus.')).toBeTruthy();
    expect(await within(dialog).findByText('Akan dihapus')).toBeTruthy();
    expect(within(dialog).getByText('os/boot.cfg')).toBeTruthy();
    expect(within(dialog).getByText('Dihapus: /temp/os/boot.cfg')).toBeTruthy();
    expect(within(dialog).getByText(/Riwayat revisinya tetap tersimpan/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Kembali' })).toBeNull();
    expect(callsOf('clOps.apply')).toHaveLength(0);
    expect(lastPreview()).toEqual({ type: 'delete', target: { kind: 'file', id: 'r' } });

    await userEvent.click(button(dialog, 'Hapus'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(callsOf('clOps.apply')[0]?.[1]).toEqual({
      operation: { type: 'delete', target: { kind: 'file', id: 'r' } },
      token: TOKEN,
    });
  });

  test('hapus folder kosong: disebut folder kosong', async () => {
    folders.push(folder('computer', 'kosong'));
    await open({
      type: 'delete',
      target: { kind: 'folder', area: 'computer', path: 'kosong' },
      area: 'computer',
      path: 'kosong',
    });
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Folder kosong')).toBeTruthy();
    expect(button(dialog, 'Hapus').disabled).toBe(false);
  });

  test('Batal menutup tanpa menerapkan', async () => {
    await open({ ...renameBoot, type: 'delete' });
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(button(dialog, 'Batal'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(callsOf('clOps.apply')).toHaveLength(0);
  });
});
