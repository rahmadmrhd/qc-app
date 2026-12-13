import type {
  ClFileDetailDto,
  ClFileDto,
  ClRevisionDetailDto,
  ClRevisionDto,
} from '@shared/contract';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { clickMoreAction, hasNoMoreActions, moreActionNames } from '@/test/more-actions';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

// Editor dan diff dimuat malas di aplikasi nyata; di tes diganti tiruan sederhana.
vi.mock('./code-editor', () => ({
  CodeEditor: ({
    value,
    onChange,
    label,
    readOnly,
  }: {
    value: string;
    onChange?: (value: string) => void;
    label: string;
    readOnly?: boolean;
  }) => (
    <textarea
      aria-label={label}
      value={value}
      readOnly={readOnly}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));
vi.mock('./diff-view', () => ({
  DiffView: ({ original, modified }: { original: string; modified: string }) => (
    <div data-testid="diff">{`${original} => ${modified}`}</div>
  ),
}));

import { FileEditorPage } from './file-editor-page';

function detail(overrides: Partial<ClFileDetailDto> = {}): ClFileDetailDto {
  return {
    id: 'f1',
    path: 'MIKROTIK/mikrotik-ac.txt',
    role: 'script',
    kind: 'text',
    headRev: 3,
    size: 11,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-11-28T01:00:00.000Z',
    updatedBy: 'admin@x.com',
    removed: false,
    text: 'isi lama',
    ...overrides,
  };
}

const REVISIONS: ClRevisionDto[] = [
  {
    seq: 1,
    sha256: 'b'.repeat(64),
    size: 4,
    message: 'Berkas dibuat',
    author: 'admin@x.com',
    createdAt: '2026-11-26T01:00:00.000Z',
  },
  {
    seq: 2,
    sha256: 'c'.repeat(64),
    size: 8,
    message: '',
    author: 'admin@x.com',
    createdAt: '2026-11-27T01:00:00.000Z',
  },
  {
    seq: 3,
    sha256: 'a'.repeat(64),
    size: 11,
    message: 'Tambah bridge',
    author: 'admin@x.com',
    createdAt: '2026-11-28T01:00:00.000Z',
  },
];

let current: ClFileDetailDto;
let listed: ClFileDto[] = [];
const onBack = vi.fn();

beforeEach(() => {
  installIntersectionObserver();
  current = detail();
  listed = [];
  onBack.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'clFiles.get') return current;
    if (id === 'clFiles.list') return listed;
    if (id === 'clBundles.draft') return { issues: [] };
    if (id === 'clFiles.history') return REVISIONS;
    if (id === 'clFiles.revision') {
      const seq = Number(input.seq);
      return {
        ...REVISIONS.find((revision) => revision.seq === seq),
        text: `teks ${seq}`,
      } as ClRevisionDetailDto;
    }
    if (id === 'clFiles.save') {
      // Server menyimpan lalu `clFiles.get` berikutnya mengembalikan revisi baru itu.
      current = {
        ...current,
        headRev: 4,
        updatedAt: '2026-11-28T02:00:00.000Z',
        text: String(input.text),
      };
      return current;
    }
    if (id === 'clFiles.revert') return { ...current, headRev: 4, text: 'teks 1' };
    if (id === 'clFolders.list') return [];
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
    if (id === 'clOps.apply') {
      const { operation } = input as { operation: { type: string; toPath?: string } };
      if (operation.type === 'move') {
        current = {
          ...current,
          path: String(operation.toPath),
          updatedAt: '2026-11-28T03:00:00.000Z',
        };
      }
      return { moved: 1, removed: 0, rewritten: 0 };
    }
    throw new Error(`api tak terduga: ${id}`);
  });
});

const page = () => renderInRouter(<FileEditorPage fileId="f1" onBack={onBack} />);
const editor = async () =>
  (await screen.findByLabelText('Isi MIKROTIK/mikrotik-ac.txt')) as HTMLTextAreaElement;

describe('FileEditorPage: menyunting dan menyimpan', () => {
  test('memuat isi terbaru ke editor; Simpan nonaktif sampai ada perubahan', async () => {
    await page();
    expect((await editor()).value).toBe('isi lama');
    const save = screen.getByRole('button', { name: 'Simpan' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await userEvent.type(await editor(), '!');
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Simpan' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
  });

  test('Simpan mengirim baseSeq dan expectedUpdatedAt dari revisi yang dilihat, plus catatan', async () => {
    await page();
    await userEvent.type(await editor(), ' baru');
    await userEvent.type(screen.getByLabelText(/Catatan perubahan/), 'Tambah bridge');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFiles.save', {
        path: 'MIKROTIK/mikrotik-ac.txt',
        role: 'script',
        text: 'isi lama baru',
        message: 'Tambah bridge',
        baseSeq: 3,
        expectedUpdatedAt: '2026-11-28T01:00:00.000Z',
      }),
    );
    // Simpan berikutnya memakai revisi hasil simpan (4) sebagai dasar.
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Simpan' }) as HTMLButtonElement).disabled).toBe(
        true,
      ),
    );
    await userEvent.type(await editor(), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFiles.save',
        expect.objectContaining({ baseSeq: 4, expectedUpdatedAt: '2026-11-28T02:00:00.000Z' }),
      ),
    );
  });

  test('412: dialog muat ulang tampil dan teks yang sedang disunting TIDAK ditimpa', async () => {
    apiMock.mockImplementation(async (id: string) => {
      if (id === 'clFiles.get') return current;
      if (id === 'clFiles.save') {
        throw new ApiError('CONFLICT', 'Data sudah diubah', '-', undefined, { status: 412 });
      }
      throw new Error(`api tak terduga: ${id}`);
    });
    await page();
    await userEvent.type(await editor(), ' suntingan saya');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Berkas diubah orang lain')).toBeTruthy();
    // Tetap di sini: dialog tertutup, suntingan tetap utuh.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tetap di sini' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect((await editor()).value).toBe('isi lama suntingan saya');
  });

  test('412 lalu Muat ulang: suntingan dibuang dan revisi server terpasang', async () => {
    let attempts = 0;
    apiMock.mockImplementation(async (id: string) => {
      if (id === 'clFiles.get') {
        return attempts === 0 ? current : detail({ headRev: 4, text: 'isi dari orang lain' });
      }
      if (id === 'clFiles.save') {
        attempts += 1;
        throw new ApiError('CONFLICT', 'Data sudah diubah', '-', undefined, { status: 412 });
      }
      throw new Error(`api tak terduga: ${id}`);
    });
    await page();
    await userEvent.type(await editor(), ' x');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await userEvent.click(await screen.findByRole('button', { name: /Muat ulang/ }));
    await waitFor(async () => expect((await editor()).value).toBe('isi dari orang lain'));
  });

  test('konflik nama (409) bukan basi: tampil sebagai galat biasa, tanpa dialog muat ulang', async () => {
    apiMock.mockImplementation(async (id: string) => {
      if (id === 'clFiles.get') return current;
      if (id === 'clFiles.save') throw new ApiError('CONFLICT', 'Nama berkas bentrok', '-');
      throw new Error(`api tak terduga: ${id}`);
    });
    await page();
    await userEvent.type(await editor(), ' x');
    await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock.mock.calls.some((call) => call[0] === 'clFiles.save')).toBe(true),
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('settings.json: editor baca-saja dan tanpa Simpan', async () => {
    current = detail({ path: 'settings.json', role: 'settings', text: '{}' });
    await page();
    const area = (await screen.findByLabelText('Isi settings.json')) as HTMLTextAreaElement;
    expect(area.readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: 'Simpan' })).toBeNull();
    expect(screen.getByText(/Pengaturan Router/)).toBeTruthy();
  });
});

describe('FileEditorPage: riwayat', () => {
  test('tab Riwayat memuat revisi; Kembalikan memanggil clFiles.revert', async () => {
    await page();
    await userEvent.click(await screen.findByRole('tab', { name: 'Riwayat' }));
    expect(await screen.findByText('Tambah bridge')).toBeTruthy();
    expect(screen.getByText('Berkas dibuat')).toBeTruthy();
    // Revisi terbaru tidak punya tombol kembalikan.
    expect(screen.queryByRole('button', { name: 'Kembalikan revisi 3' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Kembalikan revisi 1' }));
    // Pengembalian membuat revisi baru, jadi harus dikonfirmasi dulu.
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Kembalikan' }),
    );
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFiles.revert', {
        id: 'f1',
        seq: 1,
        baseSeq: 3,
        expectedUpdatedAt: '2026-11-28T01:00:00.000Z',
      }),
    );
  });

  test('Bandingkan menampilkan selisih dua revisi yang dipilih', async () => {
    await page();
    await userEvent.click(await screen.findByRole('tab', { name: 'Riwayat' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Bandingkan' }));
    // Bawaan: revisi sebelumnya (2) dengan terbaru (3).
    expect(await screen.findByTestId('diff')).toHaveProperty('textContent', 'teks 2 => teks 3');
    expect(
      apiMock.mock.calls.filter((call) => call[0] === 'clFiles.revision').map((call) => call[1]),
    ).toEqual(
      expect.arrayContaining([
        { id: 'f1', seq: '2' },
        { id: 'f1', seq: '3' },
      ]),
    );
  });
});

describe('FileEditorPage: berkas biner', () => {
  beforeEach(() => {
    current = detail({
      path: 'firmware/system.npk',
      role: 'router',
      kind: 'binary',
      text: null,
      size: 5_000_000,
    });
  });

  test('hanya tab Riwayat, daftar versi dengan hash, dan aksi unggah versi baru', async () => {
    await page();
    expect(await screen.findByRole('tab', { name: 'Riwayat' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Isi' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Simpan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ganti berkas' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Salin hash revisi 3' })).toBeTruthy();
    // Biner tidak punya diff dan tidak dapat "dikembalikan" dari daftar.
    expect(screen.queryByRole('button', { name: 'Bandingkan' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Kembalikan revisi/ })).toBeNull();
  });

  test('menampilkan firmware yang memakai berkas router ini, atau bahwa belum dirujuk', async () => {
    current = { ...current, usedBy: ['AC', 'XM'] };
    await page();
    expect(await screen.findByText('Dipakai oleh: AC, XM')).toBeTruthy();
  });

  test('berkas router tanpa rujukan: tertulis tidak ikut bundel', async () => {
    current = { ...current, usedBy: [] };
    await page();
    expect(
      await screen.findByText(
        'Tidak ikut bundel: belum dirujuk skrip atau berkas router yang dipakai',
      ),
    ).toBeTruthy();
  });
});

describe('FileEditorPage: berkas tak ada', () => {
  test('NOT_FOUND menampilkan pesan dan tombol kembali', async () => {
    apiMock.mockImplementation(async () => {
      throw new ApiError('NOT_FOUND', 'Berkas tidak ditemukan', '-');
    });
    await page();
    expect(await screen.findByText('Berkas tidak ditemukan')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Kembali ke daftar berkas' }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('FileEditorPage: panel rujukan skrip', () => {
  test('berkas skrip menampilkan panel di tab Isi dan menghitung dari teks yang belum disimpan', async () => {
    await page();
    expect(
      await screen.findByRole('region', { name: 'Rujukan dan peringatan skrip' }),
    ).toBeTruthy();
    expect(screen.getByText('Tidak merujuk berkas /temp.')).toBeTruthy();
    fireEvent.change(await editor(), { target: { value: '/file get {nope} /temp/os.npk' } });
    expect(await screen.findByText('{nope} tidak dikenal')).toBeTruthy();
    expect(screen.getByText('/temp/os.npk')).toBeTruthy();
  });

  // Panel menilai isi editor; sebelum isi berkas terpasang, editor yang masih kosong tak boleh dinilai.
  test('panel menunggu isi berkas terpasang di editor', async () => {
    current = detail({ text: null });
    await page();
    await editor();
    expect(screen.queryByRole('region', { name: 'Rujukan dan peringatan skrip' })).toBeNull();
  });

  test('berkas router dan settings.json tidak menampilkan panel skrip', async () => {
    current = detail({ role: 'router', kind: 'binary', text: null, path: 'fw/os.npk' });
    await page();
    await screen.findByRole('tab', { name: 'Riwayat' });
    expect(screen.queryByRole('region', { name: 'Rujukan dan peringatan skrip' })).toBeNull();
  });

  test('settings.json tidak memakai panel skrip', async () => {
    current = detail({ role: 'settings', path: 'settings.json' });
    await page();
    await screen.findByLabelText('Isi settings.json');
    expect(screen.queryByRole('region', { name: 'Rujukan dan peringatan skrip' })).toBeNull();
  });
});

describe('FileEditorPage: karakter tersembunyi (spek 2026-12-04 §7.10)', () => {
  test.each(['script', 'router'] as const)(
    'berkas %s yang memuatnya tidak dapat disimpan sampai dibersihkan',
    async (role) => {
      current = detail({ role, text: 'satu\u007F' });
      await page();
      await userEvent.type(await editor(), '!');
      const save = () => screen.getByRole('button', { name: 'Simpan' }) as HTMLButtonElement;
      expect(screen.getAllByText('Baris 1 memuat karakter tersembunyi').length).toBeGreaterThan(0);
      expect(save().disabled).toBe(true);
      await userEvent.clear(await editor());
      await userEvent.type(await editor(), 'bersih');
      await waitFor(() => expect(save().disabled).toBe(false));
    },
  );
});

describe('FileEditorPage: ganti nama, pindah, dan hapus (spek 2026-12-04 §7.2)', () => {
  const NAMES = ['Ganti nama', 'Pindah', 'Hapus'];

  test('selagi ada perubahan belum disimpan, aksi itu nonaktif dengan alasan', async () => {
    await page();
    await editor();
    expect(await moreActionNames()).toEqual(NAMES);
    await userEvent.type(await editor(), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Aksi lainnya' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items).toHaveLength(3);
    for (const [index, item] of items.entries()) {
      expect(item.getAttribute('aria-disabled')).toBe('true');
      expect(item.textContent).toBe(`${NAMES[index]}Simpan atau buang perubahan dulu`);
    }
  });

  test('Hapus: pratinjau dampak, terapkan, lalu kembali ke daftar', async () => {
    await page();
    await editor();
    await clickMoreAction('Hapus');
    const dialog = await screen.findByRole('dialog', { name: 'Hapus MIKROTIK/mikrotik-ac.txt' });
    const confirm = within(dialog).getByRole('button', { name: 'Hapus' }) as HTMLButtonElement;
    await waitFor(() => expect(confirm.disabled).toBe(false));
    expect(onBack).not.toHaveBeenCalled();
    await userEvent.click(confirm);
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    expect(apiMock).toHaveBeenCalledWith('clOps.apply', {
      operation: { type: 'delete', target: { kind: 'file', id: 'f1' } },
      token: 'f'.repeat(64),
    });
    expect(apiMock.mock.calls.some((call) => call[0] === 'clFiles.remove')).toBe(false);
  });

  test('Ganti nama: tetap di halaman dan menampilkan nama baru', async () => {
    await page();
    await editor();
    await clickMoreAction('Ganti nama');
    const dialog = await screen.findByRole('dialog', {
      name: 'Ganti nama MIKROTIK/mikrotik-ac.txt',
    });
    const name = within(dialog).getByLabelText(/^Nama baru/);
    await userEvent.clear(name);
    await userEvent.type(name, 'ac.rsc');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lihat pratinjau' }));
    const apply = within(dialog).getByRole('button', { name: 'Ganti nama' }) as HTMLButtonElement;
    await waitFor(() => expect(apply.disabled).toBe(false));
    await userEvent.click(apply);
    expect(await screen.findByLabelText('Isi MIKROTIK/ac.rsc')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
  });

  test('settings.json tidak punya Ganti nama, Pindah, atau Hapus', async () => {
    current = detail({ path: 'settings.json', role: 'settings', text: '{}' });
    await page();
    await screen.findByLabelText('Isi settings.json');
    expect(hasNoMoreActions()).toBe(true);
    for (const name of NAMES) expect(screen.queryByRole('button', { name })).toBeNull();
  });
});
