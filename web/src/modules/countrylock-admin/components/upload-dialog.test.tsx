import type { ClFileDto, ClFolderDto } from '@shared/contract';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster, toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, type MockInstance, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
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

import { UploadDialog, type UploadRequest } from './upload-dialog';

function file(id: string, path: string, overrides: Partial<ClFileDto> = {}): ClFileDto {
  return {
    id,
    path,
    role: 'router',
    kind: 'text',
    headRev: 2,
    size: 10,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-11-28T01:00:00.000Z',
    updatedBy: 'x',
    removed: false,
    ...overrides,
  };
}

let files: ClFileDto[];
let folders: ClFolderDto[];
/** Jalur yang pembukaan sesi unggahnya ditolak sekali. */
let failOnce: Set<string>;
let session: string;
/** Rujukan `/temp/<ref>` yang dilaporkan draf belum ada berkasnya. */
let missingRefs: string[];
const missingIssue = (ref: string) => ({
  severity: 'error',
  code: 'TEMP_REF_MISSING',
  path: 'MIKROTIK/ac.rsc',
  ref,
  message: `Skrip merujuk /temp/${ref}`,
});
let media: ReturnType<typeof mockMatchMedia> | undefined;
const onClose = vi.fn();
/** Toast `sonner` tersimpan global antar tes: notifikasi diperiksa dari pemanggilannya, bukan dari DOM. */
let announced: MockInstance<typeof toast.success>;

beforeEach(() => {
  files = [];
  folders = [];
  failOnce = new Set();
  session = '';
  missingRefs = [];
  onClose.mockReset();
  announced = vi.spyOn(toast, 'success');
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'clFiles.list') return files;
    if (id === 'clFolders.list') return folders;
    if (id === 'clFirmwares.list') return [];
    if (id === 'clBundles.draft') return { issues: missingRefs.map(missingIssue) };
    if (id === 'clUploads.start') {
      const path = String(input.path);
      if (failOnce.delete(path)) throw new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-');
      session = path;
      return { uploadId: path, chunkBytes: 4 * 1024 * 1024 };
    }
    if (id === 'clFolders.create') {
      const path = String(input.path);
      if (failOnce.delete(path)) throw new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-');
      const created = {
        id: path,
        area: input.area as ClFolderDto['area'],
        path,
        updatedAt: '2026-12-04T01:00:00.000Z',
      };
      folders = [...folders, created];
      return created;
    }
    if (id === 'clUploads.chunk') return { received: 1 };
    if (id === 'clUploads.finish') return file('u', session, { headRev: 3 });
    if (id === 'clFiles.save') {
      return { ...file('n', String(input.path)), role: input.role, text: input.text, headRev: 3 };
    }
    throw new Error(`api tak terduga: ${id}`);
  });
});

afterEach(() => {
  announced.mockRestore();
  media?.restore();
  media = undefined;
});

async function open(request: Partial<UploadRequest> = {}) {
  await renderInRouter(
    <>
      <UploadDialog request={{ area: 'router', folder: '', ...request }} onClose={onClose} />
      <Toaster />
    </>,
  );
  const dialog = await screen.findByRole('alertdialog');
  // Daftar berkas draf dipakai untuk mengenali bentrok: tunggu termuat.
  await waitFor(() => expect(apiMock).toHaveBeenCalledWith('clFiles.list', null));
  return dialog;
}

const inputs = (dialog: HTMLElement, directory: boolean) =>
  within(dialog)
    .getAllByTestId('file-picker-input')
    .filter((input) => input.hasAttribute('webkitdirectory') === directory);

const text = (name: string, content = 'isi\n') => new File([content], name);
const binary = (name: string) => new File([new Uint8Array([1, 0, 2])], name);

const pickFiles = (dialog: HTMLElement, picked: File[]) =>
  userEvent.upload(inputs(dialog, false)[0] as HTMLElement, picked);

function inFolder(path: string, content = 'isi\n'): File {
  const parts = path.split('/');
  const result = new File([content], parts.at(-1) ?? path);
  Object.defineProperty(result, 'webkitRelativePath', { value: path });
  return result;
}

const rows = (dialog: HTMLElement) =>
  Array.from(dialog.querySelectorAll<HTMLElement>('[data-slot="upload-row"]'));

/** Jalur tiap baris pohon (folder berakhiran garis miring; akar = "/"). */
const paths = (dialog: HTMLElement) => rows(dialog).map((row) => row.dataset.path);

const row = (dialog: HTMLElement, path: string) => {
  const found = rows(dialog).find((entry) => entry.dataset.path === path);
  if (!found) throw new Error(`baris ${path} tidak ada: ${paths(dialog).join(', ')}`);
  return found;
};

const saveButton = (dialog: HTMLElement) =>
  within(dialog).getByRole('button', { name: /^(Simpan \d+ berkas|Ulangi yang gagal)$/ });

const calls = (id: string) => apiMock.mock.calls.filter((call) => call[0] === id);
const writes = () =>
  apiMock.mock.calls.filter((call) => /^cl(Uploads|Files\.save|Folders\.create)/.test(call[0]));

const choice = (dialog: HTMLElement, path: string, name: string) =>
  within(within(dialog).getByRole('group', { name: `Pilihan untuk ${path}` })).getByRole('button', {
    name,
  });

describe('UploadDialog', () => {
  test('banyak berkas sekaligus tampil sebagai pohon; tidak ada yang dikirim sebelum Simpan', async () => {
    const dialog = await open({ folder: 'fw' });
    expect(
      within(dialog).getByText(/Belum ada yang dikirim sebelum Anda menekan Simpan/),
    ).toBeTruthy();
    await pickFiles(dialog, [text('boot.cfg'), binary('os.npk')]);
    await waitFor(() => expect(paths(dialog)).toEqual(['/', 'fw/', 'fw/boot.cfg', 'fw/os.npk']));
    expect(within(row(dialog, 'fw/boot.cfg')).getByText('Teks')).toBeTruthy();
    expect(within(row(dialog, 'fw/os.npk')).getByText('Biner')).toBeTruthy();
    expect(within(dialog).getByRole('status').textContent).toBe('2 baru');
    expect(writes()).toHaveLength(0);
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(calls('clUploads.finish')).toHaveLength(2));
    // Berkas dari komputer ke router jump dikirim apa adanya (byte demi byte).
    expect(calls('clUploads.start').map((call) => call[1].path)).toEqual([
      'fw/boot.cfg',
      'fw/os.npk',
    ]);
    // Berkas baru: server menolak bila jalurnya ternyata sudah terisi.
    for (const call of calls('clUploads.start')) {
      expect(call[1]).toMatchObject({ baseSeq: 0 });
      expect(call[1]).not.toHaveProperty('replaceFileId');
    }
    // Semua berhasil: dialog menutup sendiri.
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(announced).toHaveBeenLastCalledWith('2 berkas tersimpan');
  });

  test('area Komputer menyimpan skrip lewat clFiles.save tanpa BOM; biner ditandai dan tidak dikirim', async () => {
    const dialog = await open({ area: 'computer' });
    await pickFiles(dialog, [text('a.rsc', '\uFEFF:put 1\n'), binary('b.npk')]);
    await waitFor(() => expect(paths(dialog)).toContain('b.npk'));
    expect(within(row(dialog, 'b.npk')).getByText('Area Komputer hanya berisi teks')).toBeTruthy();
    await userEvent.click(saveButton(dialog));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFiles.save', {
        path: 'a.rsc',
        role: 'script',
        text: ':put 1\n',
        message: 'Skrip dibuat',
      }),
    );
    expect(calls('clUploads.start')).toHaveLength(0);
  });

  test('memilih folder memuat semua isinya secara rekursif dan menjaga susunannya', async () => {
    const dialog = await open({ folder: 'fw' });
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [
      inFolder('paket/sub/dalam/c.cfg'),
      inFolder('paket/a.cfg'),
    ]);
    await waitFor(() =>
      expect(paths(dialog)).toEqual([
        '/',
        'fw/',
        'fw/paket/',
        'fw/paket/sub/',
        'fw/paket/sub/dalam/',
        'fw/paket/sub/dalam/c.cfg',
        'fw/paket/a.cfg',
      ]),
    );
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(calls('clUploads.finish')).toHaveLength(2));
    expect(calls('clUploads.start').map((call) => call[1].path)).toEqual([
      'fw/paket/sub/dalam/c.cfg',
      'fw/paket/a.cfg',
    ]);
  });

  test('menjatuhkan berkas pada baris folder di dialog memasukkannya ke folder itu', async () => {
    const dialog = await open();
    await pickFiles(dialog, [inFolder('x.cfg')]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Folder baru' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    const target = row(dialog, 'folder-baru/');
    const dataTransfer = { types: ['Files'], items: [], files: [text('y.cfg')] };
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    await waitFor(() => expect(paths(dialog)).toContain('folder-baru/y.cfg'));
  });

  test('berkas yang ditolak tampil dengan alasan dan tidak dihitung', async () => {
    const dialog = await open();
    await pickFiles(dialog, [text('foto.jpg'), text('catatan.cfg', '%PDF-1.7'), text('ok.cfg')]);
    expect(await within(dialog).findByText('2 berkas ditolak')).toBeTruthy();
    expect(within(dialog).getByText('(berkas gambar .jpg)')).toBeTruthy();
    expect(within(dialog).getByText('(isinya PDF)')).toBeTruthy();
    expect(paths(dialog)).toEqual(['/', 'ok.cfg']);
    expect(saveButton(dialog).textContent).toBe('Simpan 1 berkas');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Tutup daftar berkas ditolak' }),
    );
    expect(within(dialog).queryByText('2 berkas ditolak')).toBeNull();
  });

  test('lebih dari 400 berkas ditolak', async () => {
    files = Array.from({ length: 398 }, (_, index) => file(String(index), `ada/${index}.cfg`));
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg'), text('b.cfg'), text('c.cfg')]);
    expect(
      await screen.findByText('1 tidak dimuat (maksimal 400 berkas per bundel).'),
    ).toBeTruthy();
    expect(saveButton(dialog).textContent).toBe('Simpan 2 berkas');
  });

  test('ganti nama menjadi ekstensi terlarang diblokir', async () => {
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg')]);
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Ganti nama a.cfg' }));
    const input = within(dialog).getByLabelText('Nama baru');
    await userEvent.clear(input);
    await userEvent.type(input, 'x.png{Enter}');
    expect(
      within(row(dialog, 'x.png')).getByText('Berkas ditolak: berkas gambar .png'),
    ).toBeTruthy();
    expect((saveButton(dialog) as HTMLButtonElement).disabled).toBe(true);
    expect(writes()).toHaveLength(0);
  });

  test('Escape saat mengganti nama membatalkan isian tanpa menutup dialog', async () => {
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg')]);
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Ganti nama a.cfg' }));
    await userEvent.type(within(dialog).getByLabelText('Nama baru'), 'zzz{Escape}');
    expect(within(dialog).queryByLabelText('Nama baru')).toBeNull();
    expect(paths(dialog)).toEqual(['/', 'a.cfg']);
    expect(onClose).not.toHaveBeenCalled();
  });

  test('nama tidak sah diperbaiki sekaligus lewat Perbaiki semua', async () => {
    const dialog = await open();
    await pickFiles(dialog, [text('a b.cfg'), text('c(1).cfg')]);
    expect(await within(dialog).findByText('2 nama tidak sah (tidak ikut disimpan)')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Perbaiki semua nama' }));
    expect(paths(dialog)).toEqual(['/', 'a-b.cfg', 'c-1-.cfg']);
    expect(saveButton(dialog).textContent).toBe('Simpan 2 berkas');
  });

  test('pilihan per berkas dan massal: Lewati, Timpa, Nama otomatis', async () => {
    files = [file('1', 'fw/os.cfg'), file('2', 'fw/boot.cfg')];
    const dialog = await open({ folder: 'fw' });
    await pickFiles(dialog, [text('os.cfg'), text('boot.cfg')]);
    expect(await within(dialog).findByText('2 nama bentrok')).toBeTruthy();
    expect(choice(dialog, 'fw/os.cfg', 'Lewati').getAttribute('aria-pressed')).toBe('true');
    expect(within(row(dialog, 'fw/os.cfg')).getByText('Sudah ada (revisi 2)')).toBeTruthy();
    expect((saveButton(dialog) as HTMLButtonElement).disabled).toBe(true);

    await userEvent.click(choice(dialog, 'fw/os.cfg', 'Nama otomatis'));
    expect(
      within(dialog).getByText(
        '→ disimpan sebagai os-2.cfg (belum dirujuk, jadi belum ikut bundel)',
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole('status').textContent).toBe('1 nama otomatis · 1 dilewati');

    const bulk = within(dialog).getByRole('group', { name: 'Untuk semuanya' });
    await userEvent.click(within(bulk).getByRole('button', { name: 'Timpa' }));
    expect(
      within(row(dialog, 'fw/os.cfg')).getByText('→ menjadi revisi 3, riwayat tetap'),
    ).toBeTruthy();
    await userEvent.click(within(bulk).getByRole('button', { name: 'Lewati' }));
    expect(within(dialog).getByRole('status').textContent).toBe('2 dilewati');
    await userEvent.click(choice(dialog, 'fw/boot.cfg', 'Timpa'));
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(calls('clUploads.finish')).toHaveLength(1));
    // Timpa membawa berkas dan revisi yang dilihat pengunggah.
    expect(calls('clUploads.start')[0]?.[1]).toMatchObject({
      path: 'fw/boot.cfg',
      replaceFileId: '2',
      baseSeq: 2,
    });
    expect(await within(row(dialog, 'fw/boot.cfg')).findByText('Ditimpa (revisi 3)')).toBeTruthy();
  });

  test('Timpa yang terlarang dinonaktifkan beserta alasannya; massal memberi tahu yang tetap dilewati', async () => {
    files = [file('s', 'M/a.rsc', { role: 'script' })];
    const dialog = await open();
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [inFolder('M/a.rsc')]);
    expect(await within(dialog).findByText('Nama sudah dipakai di area Komputer')).toBeTruthy();
    expect((choice(dialog, 'M/a.rsc', 'Timpa') as HTMLButtonElement).disabled).toBe(true);
    const bulk = within(dialog).getByRole('group', { name: 'Untuk semuanya' });
    await userEvent.click(within(bulk).getByRole('button', { name: 'Timpa' }));
    expect(await screen.findByText('1 berkas tidak bisa ditimpa, tetap dilewati.')).toBeTruthy();
  });

  test('Timpa skrip di area Komputer membawa revisi yang ditimpa', async () => {
    files = [file('s', 'a.rsc', { role: 'script', updatedAt: '2026-12-01T00:00:00.000Z' })];
    const dialog = await open({ area: 'computer' });
    await pickFiles(dialog, [text('a.rsc', ':put 2\n')]);
    await userEvent.click(
      within(await within(dialog).findByRole('group', { name: 'Pilihan untuk a.rsc' })).getByRole(
        'button',
        { name: 'Timpa' },
      ),
    );
    await userEvent.click(saveButton(dialog));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFiles.save', {
        path: 'a.rsc',
        role: 'script',
        text: ':put 2\n',
        message: 'Diganti lewat unggah',
        baseSeq: 2,
        expectedUpdatedAt: '2026-12-01T00:00:00.000Z',
      }),
    );
  });

  test('Skrip baru menambah baris teks yang bisa disunting', async () => {
    const dialog = await open({ folder: 'fw' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Skrip baru' }));
    const editor = await screen.findByRole('alertdialog', { name: 'Skrip baru' });
    expect((within(editor).getByLabelText(/^Nama/) as HTMLInputElement).value).toBe('baru.cfg');
    await userEvent.type(within(editor).getByLabelText('Isi skrip'), 'satu');
    await userEvent.click(within(editor).getByRole('button', { name: 'Tambahkan ke daftar' }));
    await waitFor(() => expect(paths(dialog)).toContain('fw/baru.cfg'));
    expect(writes()).toHaveLength(0);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Sunting fw/baru.cfg' }));
    const again = await screen.findByRole('alertdialog', { name: 'Sunting skrip' });
    const content = within(again).getByLabelText('Isi skrip') as HTMLTextAreaElement;
    expect(content.value).toBe('satu');
    await userEvent.type(content, ' dua');
    await userEvent.click(within(again).getByRole('button', { name: 'Perbarui' }));
    await userEvent.click(saveButton(dialog));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFiles.save', {
        path: 'fw/baru.cfg',
        role: 'router',
        text: 'satu dua',
        message: 'Berkas dibuat',
      }),
    );
  });

  test('berkas teks dari komputer yang disunting dikirim sebagai isi suntingan', async () => {
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg', 'lama')]);
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Sunting a.cfg' }));
    const editor = await screen.findByRole('alertdialog', { name: 'Sunting skrip' });
    const content = within(editor).getByLabelText('Isi skrip');
    await userEvent.clear(content);
    await userEvent.type(content, 'baru');
    await userEvent.click(within(editor).getByRole('button', { name: 'Perbarui' }));
    await userEvent.click(saveButton(dialog));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFiles.save',
        expect.objectContaining({ path: 'a.cfg', role: 'router', text: 'baru' }),
      ),
    );
    expect(calls('clUploads.start')).toHaveLength(0);
  });

  test('seret pegangan memindah berkas atau folder baru; folder tidak bisa masuk ke dirinya sendiri', async () => {
    const dialog = await open();
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [
      inFolder('satu/dalam/a.cfg'),
      inFolder('lepas.cfg'),
    ]);
    await waitFor(() => expect(paths(dialog)).toContain('lepas.cfg'));
    const original = document.elementFromPoint;
    let under: Element | null = null;
    document.elementFromPoint = () => under;
    const drag = (path: string, target: string) => {
      const handle = within(dialog).getByRole('button', {
        name: `Pindahkan ${path} (seret, atau tekan untuk memilih folder)`,
      });
      under = row(dialog, target);
      fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, clientX: 0, clientY: 0 }));
      act(() => {
        window.dispatchEvent(new MouseEvent('pointermove', { clientX: 40, clientY: 40 }));
      });
    };
    const release = () =>
      act(() => {
        window.dispatchEvent(new MouseEvent('pointerup', { clientX: 40, clientY: 40 }));
      });
    try {
      drag('satu', 'satu/dalam/');
      expect(within(dialog).getByRole('status').textContent).toBe(
        'Tidak bisa: folder tidak bisa masuk ke dirinya sendiri',
      );
      release();
      expect(paths(dialog)).toContain('satu/dalam/a.cfg');

      drag('lepas.cfg', 'satu/dalam/');
      expect(within(dialog).getByRole('status').textContent).toBe(
        'Lepaskan untuk memindahkan lepas.cfg ke satu/dalam',
      );
      release();
      expect(paths(dialog)).toContain('satu/dalam/lepas.cfg');

      drag('satu/dalam', '/');
      expect(within(dialog).getByRole('status').textContent).toBe(
        'Lepaskan untuk memindahkan satu/dalam ke / (Router jump)',
      );
      release();
      // `satu` hanya ada karena isinya, jadi ikut hilang setelah isinya dipindah.
      expect(paths(dialog)).toEqual(['/', 'dalam/', 'dalam/a.cfg', 'dalam/lepas.cfg']);
    } finally {
      document.elementFromPoint = original;
    }
  });

  test('Pindahkan lewat pemilih pohon; folder bernama sama digabung', async () => {
    const dialog = await open();
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [
      inFolder('a/x.cfg'),
      inFolder('b/a/y.cfg'),
    ]);
    await waitFor(() => expect(paths(dialog)).toContain('b/a/y.cfg'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Pindah b/a' }));
    const picker = await screen.findByRole('alertdialog', { name: 'Pindahkan a' });
    expect(
      (within(picker).getByRole('button', { name: /^b \(lokasi sekarang\)/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (
        within(picker).getByRole('button', {
          name: /\(folder yang dipindah\)/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await userEvent.click(within(picker).getByRole('button', { name: /^\/( |$)/ }));
    expect(within(picker).getByText('Folder bernama sama sudah ada')).toBeTruthy();
    await userEvent.click(within(picker).getByRole('button', { name: 'Pindahkan' }));
    await waitFor(() => expect(paths(dialog)).toEqual(['/', 'a/', 'a/x.cfg', 'a/y.cfg']));
  });

  test('pemilih pohon dapat membuat folder tujuan baru', async () => {
    const dialog = await open();
    await pickFiles(dialog, [text('x.cfg')]);
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Pindah x.cfg' }));
    const picker = await screen.findByRole('alertdialog', { name: 'Pindahkan x.cfg' });
    await userEvent.click(within(picker).getByRole('button', { name: 'Folder baru di /' }));
    await userEvent.type(within(picker).getByLabelText('Nama folder baru'), 'tujuan{Enter}');
    await userEvent.click(within(picker).getByRole('button', { name: 'Pindahkan' }));
    await waitFor(() => expect(paths(dialog)).toEqual(['/', 'tujuan/', 'tujuan/x.cfg']));
  });

  test('keluarkan dari daftar membuang berkas atau folder baru beserta isinya', async () => {
    const dialog = await open();
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [
      inFolder('p/a.cfg'),
      inFolder('b.cfg'),
    ]);
    await waitFor(() => expect(paths(dialog)).toContain('b.cfg'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keluarkan p dari daftar' }));
    expect(paths(dialog)).toEqual(['/', 'b.cfg']);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Keluarkan b.cfg dari daftar' }),
    );
    expect(paths(dialog)).toEqual([]);
    expect(within(dialog).getByText('Seret berkas atau folder ke sini')).toBeTruthy();
  });

  test('yang gagal tetap di daftar dan bisa diulang', async () => {
    failOnce.add('b.cfg');
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg'), text('b.cfg')]);
    await waitFor(() => expect(saveButton(dialog).textContent).toBe('Simpan 2 berkas'));
    await userEvent.click(saveButton(dialog));
    expect(await within(row(dialog, 'b.cfg')).findByText(/^Gagal: Tidak ada koneksi/)).toBeTruthy();
    expect(within(row(dialog, 'a.cfg')).getByText('Tersimpan')).toBeTruthy();
    await waitFor(() => expect(saveButton(dialog).textContent).toBe('Ulangi yang gagal'));
    await userEvent.click(saveButton(dialog));
    expect(await within(row(dialog, 'b.cfg')).findByText('Tersimpan')).toBeTruthy();
    expect(calls('clUploads.start').map((call) => call[1].path)).toEqual([
      'a.cfg',
      'b.cfg',
      'b.cfg',
    ]);
    // Hitungannya mencakup yang berhasil di putaran sebelumnya.
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(announced).toHaveBeenLastCalledWith('2 berkas tersimpan');
  });

  test('selama menyimpan dialog tidak dapat ditutup', async () => {
    let finish: () => void = () => undefined;
    const base = apiMock.getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'clUploads.finish') {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      }
      return base(id, input);
    });
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg')]);
    await waitFor(() => expect(saveButton(dialog).textContent).toBe('Simpan 1 berkas'));
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(calls('clUploads.finish')).toHaveLength(1));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(await screen.findByText('Tunggu sampai penyimpanan selesai.')).toBeTruthy();
    await act(async () => finish());
  });

  test('rujukan yang belum ada: berkas tunggal yang dipilih diberi nama rujukan', async () => {
    const dialog = await open({ folder: 'MIKROTIK', suggestedName: 'x.npk' });
    expect(within(dialog).getByText(/diberi nama x\.npk/)).toBeTruthy();
    await pickFiles(dialog, [binary('unduhan.npk')]);
    await waitFor(() => expect(paths(dialog)).toContain('MIKROTIK/x.npk'));
  });

  test('mengganti area mempertahankan daftar dan membuang pilihan bentrok', async () => {
    files = [file('1', 'a.cfg')];
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg')]);
    await within(dialog).findByRole('group', { name: 'Pilihan untuk a.cfg' });
    await userEvent.click(choice(dialog, 'a.cfg', 'Timpa'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Komputer' }));
    expect(paths(dialog)).toEqual(['/', 'a.cfg']);
    expect(within(dialog).getByText('Nama sudah dipakai di area Router jump')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Router jump' }));
    expect(choice(dialog, 'a.cfg', 'Lewati').getAttribute('aria-pressed')).toBe('true');
  });

  test('ponsel: aksi baris lewat satu tombol yang membuka lembar bawah', async () => {
    media = mockMatchMedia(false);
    const dialog = await open();
    expect(within(dialog).getByText('Belum ada berkas')).toBeTruthy();
    await pickFiles(dialog, [text('a.cfg')]);
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Aksi untuk a.cfg' }));
    const sheet = await screen.findByRole('dialog');
    for (const name of ['Sunting', 'Ganti nama', 'Pindah', 'Keluarkan dari daftar']) {
      expect(within(sheet).getByRole('button', { name })).toBeTruthy();
    }
    await userEvent.click(within(sheet).getByRole('button', { name: 'Keluarkan dari daftar' }));
    await waitFor(() => expect(paths(dialog)).toEqual([]));
  });
});

describe('UploadDialog: seret-lepas terpotong', () => {
  test('batas pembacaan tercapai diberi tahu', async () => {
    await open({
      dropped: { files: [{ file: text('a.cfg'), folder: '' }], failed: false, truncated: true },
    });
    expect(
      await screen.findByText('Hanya 1000 berkas pertama yang dibaca; sisanya tidak dimasukkan.'),
    ).toBeTruthy();
  });
});

describe('UploadDialog: jalur akhir', () => {
  test('berkas dikirim memakai penulisan folder tersimpan dan jalur dari server ditampilkan', async () => {
    folders = [
      { id: 'f', area: 'router', path: 'MIKROTIK', updatedAt: '2026-12-04T01:00:00.000Z' },
    ];
    const dialog = await open();
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [inFolder('mikrotik/a.cfg')]);
    await waitFor(() => expect(saveButton(dialog).textContent).toBe('Simpan 1 berkas'));
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(calls('clUploads.finish')).toHaveLength(1));
    expect(calls('clUploads.start')[0]?.[1].path).toBe('MIKROTIK/a.cfg');
    expect(
      await within(row(dialog, 'mikrotik/a.cfg')).findByText('Tersimpan sebagai MIKROTIK/a.cfg'),
    ).toBeTruthy();
  });

  test('jalur yang diubah server tampil walau daftar folder di web belum mengetahuinya', async () => {
    const base = apiMock.getMockImplementation() as (
      id: string,
      input: Record<string, unknown>,
    ) => Promise<unknown>;
    apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) =>
      id === 'clUploads.finish' ? file('u', 'OS/a.cfg') : base(id, input),
    );
    const dialog = await open();
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [inFolder('os/a.cfg')]);
    await waitFor(() => expect(saveButton(dialog).textContent).toBe('Simpan 1 berkas'));
    await userEvent.click(saveButton(dialog));
    expect(
      await within(row(dialog, 'os/a.cfg')).findByText('Tersimpan sebagai OS/a.cfg'),
    ).toBeTruthy();
  });
});

describe('UploadDialog: pindah di daftar dengan folder beda huruf', () => {
  test('lokasi sekarang dan folder yang dipindah tetap dikenali', async () => {
    folders = [{ id: 'f', area: 'router', path: 'OS', updatedAt: '2026-12-04T01:00:00.000Z' }];
    const dialog = await open();
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [inFolder('os/sub/a.cfg')]);
    await waitFor(() => expect(paths(dialog)).toContain('os/sub/a.cfg'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Pindah os/sub' }));
    const picker = await screen.findByRole('alertdialog', { name: 'Pindahkan sub' });
    const target = (name: string) =>
      within(picker).getByRole('button', { name }) as HTMLButtonElement;
    expect(target('OS (lokasi sekarang)').disabled).toBe(true);
    expect(target('sub (folder yang dipindah)').disabled).toBe(true);
    expect(target('Folder baru di OS/sub').disabled).toBe(true);
  });
});

describe('UploadDialog: rujukan skrip beda huruf besar/kecil', () => {
  const warning = (ref: string, path: string) =>
    `Skrip MIKROTIK/ac.rsc merujuk /temp/${ref}, tetapi berkas ini disimpan sebagai /temp/${path}. Perbaiki rujukan di skrip.`;
  const stored = () => {
    folders = [
      { id: 'f', area: 'router', path: 'MIKROTIK', updatedAt: '2026-12-04T01:00:00.000Z' },
    ];
  };

  test('memperingatkan sebelum dan sesudah disimpan, tanpa mengikuti penulisan rujukan', async () => {
    stored();
    missingRefs = ['mikrotik/a.cfg'];
    const dialog = await open();
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [inFolder('mikrotik/a.cfg')]);
    await waitFor(() => expect(paths(dialog)).toContain('mikrotik/a.cfg'));
    const text = warning('mikrotik/a.cfg', 'MIKROTIK/a.cfg');
    expect(await within(row(dialog, 'mikrotik/a.cfg')).findByText(text)).toBeTruthy();
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(calls('clUploads.finish')).toHaveLength(1));
    expect(calls('clUploads.start')[0]?.[1].path).toBe('MIKROTIK/a.cfg');
    await within(row(dialog, 'mikrotik/a.cfg')).findByText(/Tersimpan/);
    expect(within(row(dialog, 'mikrotik/a.cfg')).getByText(text)).toBeTruthy();
  });

  test('tanpa peringatan bila rujukannya persis, berbeda nama, atau baris tidak disimpan', async () => {
    stored();
    files = [file('1', 'MIKROTIK/b.cfg')];
    missingRefs = ['MIKROTIK/a.cfg', 'lain/c.cfg', 'mikrotik/B.cfg'];
    const dialog = await open({ folder: 'MIKROTIK' });
    await pickFiles(dialog, [text('a.cfg'), text('c.cfg'), text('b.cfg')]);
    await within(dialog).findByText('1 nama bentrok');
    await waitFor(() => expect(calls('clBundles.draft')).not.toHaveLength(0));
    expect(within(dialog).queryByText(/Perbaiki rujukan di skrip/)).toBeNull();
    // Dipilih Timpa: berkas itu kini disimpan, jadi beda hurufnya diperingatkan.
    await userEvent.click(choice(dialog, 'MIKROTIK/b.cfg', 'Timpa'));
    expect(
      await within(row(dialog, 'MIKROTIK/b.cfg')).findByText(
        warning('mikrotik/B.cfg', 'MIKROTIK/b.cfg'),
      ),
    ).toBeTruthy();
  });

  test('area Komputer tidak diperiksa', async () => {
    missingRefs = ['A.rsc'];
    const dialog = await open({ area: 'computer' });
    await pickFiles(dialog, [text('a.rsc')]);
    await waitFor(() => expect(paths(dialog)).toContain('a.rsc'));
    expect(within(dialog).queryByText(/Perbaiki rujukan di skrip/)).toBeNull();
  });
});

describe('UploadDialog: folder baru yang kosong', () => {
  async function addFolder(dialog: HTMLElement, button = 'Folder baru') {
    await userEvent.click(await within(dialog).findByRole('button', { name: button }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
  }
  const button = (dialog: HTMLElement, name: string) =>
    within(dialog).findByRole('button', { name }) as Promise<HTMLButtonElement>;

  test('daftar yang hanya berisi folder bisa disimpan', async () => {
    const dialog = await open();
    await addFolder(dialog);
    expect(within(dialog).getByRole('status').textContent).toBe('1 folder baru');
    await userEvent.click(await button(dialog, 'Simpan 1 folder'));
    expect(await within(row(dialog, 'folder-baru/')).findByText('Folder dibuat')).toBeTruthy();
    expect(writes()).toEqual([['clFolders.create', { area: 'router', path: 'folder-baru' }]]);
    const footer = dialog.querySelector<HTMLElement>('[data-slot="dialog-footer"]') as HTMLElement;
    expect(within(footer).getByRole('button', { name: 'Tutup' })).toBeTruthy();
    expect(
      within(dialog).queryByRole('button', { name: 'Keluarkan folder-baru dari daftar' }),
    ).toBeNull();
  });

  test('berkas disimpan dulu, lalu folder kosong terdalam; folder berisi berkas tak dibuat terpisah', async () => {
    const dialog = await open();
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [inFolder('p/a.cfg')]);
    await waitFor(() => expect(paths(dialog)).toContain('p/a.cfg'));
    await addFolder(dialog);
    await addFolder(dialog, 'Folder baru di folder-baru');
    await userEvent.click(await button(dialog, 'Simpan 1 berkas dan 1 folder'));
    await waitFor(() => expect(calls('clFolders.create')).toHaveLength(1));
    expect(writes().map((call) => call[0])).toEqual([
      'clUploads.start',
      'clUploads.chunk',
      'clUploads.finish',
      'clFolders.create',
    ]);
    expect(calls('clFolders.create')[0]?.[1].path).toBe('folder-baru/folder-baru');
  });

  test('folder yang gagal tetap di daftar dan bisa diulang', async () => {
    failOnce.add('folder-baru');
    const dialog = await open();
    await addFolder(dialog);
    await userEvent.click(await button(dialog, 'Simpan 1 folder'));
    expect(
      await within(row(dialog, 'folder-baru/')).findByText(/^Gagal: Tidak ada koneksi/),
    ).toBeTruthy();
    await userEvent.click(await button(dialog, 'Ulangi yang gagal'));
    expect(await within(row(dialog, 'folder-baru/')).findByText('Folder dibuat')).toBeTruthy();
    expect(calls('clFolders.create')).toHaveLength(2);
  });

  test('folder yang ternyata sudah dibuat orang lain dianggap tersimpan', async () => {
    const base = apiMock.getMockImplementation() as (
      id: string,
      input: Record<string, unknown>,
    ) => Promise<unknown>;
    apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
      if (id !== 'clFolders.create') return base(id, input);
      await base(id, input);
      throw new ApiError('CONFLICT', 'Folder sudah ada', '-');
    });
    const dialog = await open();
    await addFolder(dialog);
    await userEvent.click(await button(dialog, 'Simpan 1 folder'));
    expect(await within(row(dialog, 'folder-baru/')).findByText('Folder sudah ada')).toBeTruthy();
  });

  test('folder yang sudah disimpan tidak ikut terbawa saat ganti area', async () => {
    const dialog = await open();
    await addFolder(dialog);
    await userEvent.click(await button(dialog, 'Simpan 1 folder'));
    await within(row(dialog, 'folder-baru/')).findByText('Folder dibuat');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Komputer' }));
    expect(paths(dialog)).toEqual([]);
  });
});

describe('UploadDialog: menutup selagi ada yang belum disimpan', () => {
  const TITLE = 'Buang daftar unggah?';
  const asked = () => screen.findByRole('alertdialog', { name: TITLE });
  const footerButton = (dialog: HTMLElement, name: string) =>
    within(
      dialog.querySelector<HTMLElement>('[data-slot="dialog-footer"]') as HTMLElement,
    ).getByRole('button', { name });
  async function withFile() {
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg')]);
    await waitFor(() => expect(paths(dialog)).toContain('a.cfg'));
    return dialog;
  }
  const stay = async () => {
    await userEvent.click(within(await asked()).getByRole('button', { name: 'Tetap di sini' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: TITLE })).toBeNull());
  };

  test.each([
    ['tombol Batal', (dialog: HTMLElement) => userEvent.click(footerButton(dialog, 'Batal'))],
    [
      'tombol tutup di sudut',
      (dialog: HTMLElement) =>
        userEvent.click(within(dialog).getByRole('button', { name: 'Tutup' })),
    ],
    ['Escape', () => userEvent.keyboard('{Escape}')],
  ])('%s meminta konfirmasi', async (_way, close) => {
    const dialog = await withFile();
    await close(dialog);
    await stay();
    expect(onClose).not.toHaveBeenCalled();
    expect(paths(dialog)).toContain('a.cfg');
    await close(dialog);
    await userEvent.click(within(await asked()).getByRole('button', { name: 'Tutup dan buang' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('bila yang tersisa hanya baris Dilewati, dialog langsung tertutup', async () => {
    files = [file('1', 'a.cfg')];
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg')]);
    await within(dialog).findByText('1 nama bentrok');
    expect((saveButton(dialog) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(footerButton(dialog, 'Batal'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog', { name: TITLE })).toBeNull();
  });

  test('baris Dilewati bersama baris yang akan hilang tetap ditanyakan', async () => {
    files = [file('1', 'a.cfg')];
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg'), text('b.cfg')]);
    await within(dialog).findByText('1 nama bentrok');
    await userEvent.click(footerButton(dialog, 'Batal'));
    expect(await asked()).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('tombol kembali ponsel meminta konfirmasi, juga sesudah memilih tetap di sini', async () => {
    media = mockMatchMedia(false);
    window.innerWidth = 360;
    try {
      await withFile();
      const back = () =>
        act(async () => {
          window.history.back();
          await new Promise((resolve) => setTimeout(resolve, 150));
        });
      await back();
      await stay();
      await back();
      expect(await asked()).toBeTruthy();
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      window.innerWidth = 1024;
    }
  });

  test('folder baru saja juga ditanyakan', async () => {
    const dialog = await open();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Folder baru' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    await userEvent.click(footerButton(dialog, 'Batal'));
    expect(await asked()).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('daftar kosong ditutup langsung', async () => {
    const dialog = await open();
    await userEvent.click(footerButton(dialog, 'Batal'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog', { name: TITLE })).toBeNull();
  });
});

describe('UploadDialog: Dilewati dan menutup sendiri', () => {
  const settled = (dialog: HTMLElement, path: string) =>
    waitFor(() => expect(within(row(dialog, path)).getByText(/^Tersimpan/)).toBeTruthy());

  test('baris Dilewati tidak dikirim; semua berhasil = dialog menutup dengan notifikasi', async () => {
    files = [file('1', 'a.cfg')];
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg'), text('baru.cfg')]);
    await within(dialog).findByText('1 nama bentrok');
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(announced).toHaveBeenLastCalledWith('1 berkas tersimpan');
    expect(calls('clUploads.start').map((call) => call[1].path)).toEqual(['baru.cfg']);
  });

  test('ada yang gagal: dialog tetap, baris Dilewati keluar, nama otomatis tidak bergeser', async () => {
    files = [file('1', 'a.cfg'), file('2', 'b.cfg')];
    failOnce.add('b-2.cfg');
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg'), text('b.cfg')]);
    await within(dialog).findByText('2 nama bentrok');
    await userEvent.click(choice(dialog, 'b.cfg', 'Nama otomatis'));
    await userEvent.click(saveButton(dialog));
    expect(await within(row(dialog, 'b.cfg')).findByText(/^Gagal: Tidak ada koneksi/)).toBeTruthy();
    expect(paths(dialog)).toEqual(['/', 'b.cfg']);
    expect(onClose).not.toHaveBeenCalled();
    expect(within(row(dialog, 'b.cfg')).getByText(/disimpan sebagai b-2\.cfg/)).toBeTruthy();
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(announced).toHaveBeenLastCalledWith('1 berkas tersimpan');
    expect(calls('clUploads.start').map((call) => call[1].path)).toEqual(['b-2.cfg', 'b-2.cfg']);
  });

  test('baris gagal yang kemudian bentrok tidak dibuang diam-diam; Lewati pilihan sendiri membuangnya', async () => {
    failOnce.add('a.cfg').add('b.cfg').add('c.cfg');
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg'), text('b.cfg'), text('c.cfg')]);
    await waitFor(() => expect(saveButton(dialog).textContent).toBe('Simpan 3 berkas'));
    // Orang lain lebih dulu membuat a.cfg: sesudah daftar diambil ulang, baris itu bentrok.
    files = [file('1', 'a.cfg')];
    await userEvent.click(saveButton(dialog));
    await within(dialog).findByText('1 nama bentrok');
    await userEvent.click(saveButton(dialog));
    await settled(dialog, 'c.cfg');
    expect(paths(dialog)).toContain('a.cfg');
    expect(onClose).not.toHaveBeenCalled();

    // Dipilih sendiri: baris itu keluar pada Simpan berikutnya.
    await userEvent.click(choice(dialog, 'a.cfg', 'Lewati'));
    await pickFiles(dialog, [text('d.cfg')]);
    await waitFor(() => expect(saveButton(dialog).textContent).toBe('Simpan 1 berkas'));
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(paths(dialog)).not.toContain('a.cfg');
  });

  test('folder baru yang isinya hanya baris Dilewati ikut dibuat pada Simpan yang sama', async () => {
    // Jalurnya sudah dipakai berkas router, jadi baris di area Komputer ini hanya bisa dilewati.
    files = [file('1', 'folder-baru/a.rsc')];
    const dialog = await open({ area: 'computer' });
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Folder baru' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [inFolder('folder-baru/a.rsc')]);
    await pickFiles(dialog, [text('b.rsc')]);
    await waitFor(() => expect(saveButton(dialog).textContent).toBe('Simpan 1 berkas'));
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(calls('clFolders.create').map((call) => call[1])).toEqual([
      { area: 'computer', path: 'folder-baru' },
    ]);
    expect(announced).toHaveBeenLastCalledWith('1 berkas dan 1 folder tersimpan');
  });

  test('folder yang hanya lahir dari unggahan direktori ikut hilang bersama baris Dilewati', async () => {
    files = [file('1', 'p/a.rsc')];
    const dialog = await open({ area: 'computer' });
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [inFolder('p/a.rsc')]);
    await pickFiles(dialog, [text('b.rsc')]);
    await waitFor(() => expect(saveButton(dialog).textContent).toBe('Simpan 1 berkas'));
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(calls('clFolders.create')).toHaveLength(0);
    expect(announced).toHaveBeenLastCalledWith('1 berkas tersimpan');
  });

  test('baris bermasalah menahan penutupan', async () => {
    const dialog = await open({ area: 'computer' });
    await pickFiles(dialog, [text('a.rsc'), binary('os.npk')]);
    await within(dialog).findByText('Area Komputer hanya berisi teks');
    await userEvent.click(saveButton(dialog));
    await settled(dialog, 'a.rsc');
    await waitFor(() => expect((saveButton(dialog) as HTMLButtonElement).disabled).toBe(true));
    expect(paths(dialog)).toContain('os.npk');
    expect(onClose).not.toHaveBeenCalled();
  });

  test('folder yang tidak bisa dibuat menahan penutupan', async () => {
    folders = Array.from({ length: 20 }, (_, index) => ({
      id: `f${index}`,
      area: 'router' as const,
      path: `f${index}`,
      updatedAt: '2026-12-04T01:00:00.000Z',
    }));
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg')]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Folder baru' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    await userEvent.click(saveButton(dialog));
    await settled(dialog, 'a.cfg');
    await waitFor(() =>
      expect(within(dialog).getByRole('status').textContent).toBe(
        '1 folder bermasalah · 1 tersimpan',
      ),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  test('daftar berkas ditolak tidak menahan penutupan', async () => {
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg'), binary('foto.png')]);
    await within(dialog).findByText('1 berkas ditolak');
    await userEvent.click(saveButton(dialog));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  test('notifikasi menyebut folder bersama berkas, atau folder saja', async () => {
    const dialog = await open();
    await pickFiles(dialog, [text('a.cfg')]);
    await waitFor(() => expect(paths(dialog)).toContain('a.cfg'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Folder baru' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Simpan 1 berkas dan 1 folder' }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(announced).toHaveBeenLastCalledWith('1 berkas dan 1 folder tersimpan');
  });

  test('hanya folder: notifikasi menghitung folder', async () => {
    const dialog = await open();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Folder baru' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Simpan 1 folder' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(announced).toHaveBeenLastCalledWith('1 folder tersimpan');
  });
});

describe('UploadDialog: batas 20 folder', () => {
  test('folder baru dan berkas yang akan melewati batas menampilkan alasan dan tidak dikirim', async () => {
    folders = Array.from({ length: 20 }, (_, index) => ({
      id: `f${index}`,
      area: 'router' as const,
      path: `f${index}`,
      updatedAt: '2026-12-04T01:00:00.000Z',
    }));
    const dialog = await open();
    await userEvent.upload(inputs(dialog, true)[0] as HTMLElement, [inFolder('baru/a.cfg')]);
    await waitFor(() => expect(paths(dialog)).toContain('baru/a.cfg'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Folder baru' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    const message = 'Paling banyak 20 folder';
    expect(within(row(dialog, 'baru/a.cfg')).getByText(message)).toBeTruthy();
    expect(within(row(dialog, 'folder-baru/')).getByText(message)).toBeTruthy();
    const save = within(dialog).getByRole('button', { name: /^Simpan/ }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });
});
