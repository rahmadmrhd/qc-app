import type { ClBundleDetailDto, ClBundleDto, ClDraftDto } from '@shared/contract';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

import { PublishDialog } from './publish-dialog';

function draft(overrides: Partial<ClDraftDto> = {}): ClDraftDto {
  return {
    files: [],
    firmwares: [],
    issues: [],
    computerHash: 'c'.repeat(64),
    routerHash: 'd'.repeat(64),
    changed: true,
    ...overrides,
  };
}

const PUBLISHED = { number: 4 } as ClBundleDto;
let current: ClDraftDto;
const onOpenChange = vi.fn();
const onPublished = vi.fn();

type RouterFile = { fileId?: string; path: string; sha256: string };
/** Bundel terbit yang dikenal server tes: nomor -> berkas router-nya. */
let published: Record<number, RouterFile[]>;

const draftRouter = (...files: [id: string, path: string, sha: string][]): ClDraftDto['files'] =>
  files.map(
    ([id, path, sha256]) => ({ id, path, sha256, role: 'router' }) as ClDraftDto['files'][number],
  );

function bundleReply(id: string, input: unknown): unknown {
  if (id === 'clBundles.list') {
    return Object.keys(published).map((number) => ({ number: Number(number) }) as ClBundleDto);
  }
  if (id !== 'clBundles.get') throw new Error(`api tak terduga: ${id}`);
  const number = Number((input as { number: string }).number);
  return {
    number,
    files: (published[number] ?? []).map((file) => ({ ...file, role: 'router', size: 1 })),
    firmwares: [],
  } as unknown as ClBundleDetailDto;
}

beforeEach(() => {
  current = draft();
  published = {};
  onOpenChange.mockReset();
  onPublished.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: unknown) => {
    if (id === 'clBundles.draft') return current;
    if (id === 'clBundles.publish') return PUBLISHED;
    return bundleReply(id, input);
  });
});

const dialog = () =>
  renderInRouter(<PublishDialog open onOpenChange={onOpenChange} onPublished={onPublished} />);
const publishButton = async () =>
  (await screen.findByRole('button', { name: 'Terbitkan' })) as HTMLButtonElement;

describe('PublishDialog', () => {
  test('berkas yang tidak ikut: daftar tersendiri, jumlah isi bundel, dan Dihapus di daftar kerja router', async () => {
    current = draft({
      files: draftRouter(['r1', 'os/a.cfg', 'a'.repeat(64)], ['r2', 'os/lama.cfg', 'b'.repeat(64)]),
      issues: [
        {
          severity: 'warning',
          code: 'NOT_IN_BUNDLE',
          path: 'os/lama.cfg',
          message: 'Tidak ikut bundel: tidak dirujuk skrip atau berkas router yang ikut bundel',
        },
      ],
    });
    published = {
      3: [
        { fileId: 'r1', path: 'os/a.cfg', sha256: 'a'.repeat(64) },
        { fileId: 'r2', path: 'os/lama.cfg', sha256: 'b'.repeat(64) },
      ],
    };
    await dialog();
    expect(await screen.findByText('1 berkas, 0 firmware')).toBeTruthy();
    expect(screen.getByText('Isi bundel')).toBeTruthy();
    const outside = screen.getByRole('region', { name: 'Tidak ikut bundel' });
    expect(within(outside).getByText('os/lama.cfg')).toBeTruthy();
    expect(
      within(outside).getByText('tidak dirujuk skrip atau berkas router yang ikut bundel'),
    ).toBeTruthy();
    // Tidak diulang di daftar peringatan.
    expect(screen.queryByText(/peringatan \(tidak menghalangi terbit\)/)).toBeNull();
    expect(await screen.findByText('Dihapus: /temp/os/lama.cfg')).toBeTruthy();
    expect(screen.queryByText('Dihapus: /temp/os/a.cfg')).toBeNull();
    expect(
      screen.getByText(
        'Bundel memuat revisi terbaru berkas yang dipakai firmware beserta rujukannya, dan tidak dapat diubah setelah terbit.',
      ),
    ).toBeTruthy();
  });

  test('temuan berat error memblokir tombol Terbitkan dan ditampilkan', async () => {
    current = draft({
      issues: [
        {
          severity: 'error',
          code: 'TEMP_REF_MISSING',
          path: 'MIKROTIK/mikrotik-ac.txt',
          message: 'Rujukan /temp/x.npk tidak ada',
        },
      ],
    });
    await dialog();
    expect(await screen.findByText('Rujukan /temp/x.npk tidak ada')).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/Catatan/), 'Rilis awal');
    expect((await publishButton()).disabled).toBe(true);
  });

  test('hanya peringatan: tombol aktif setelah catatan diisi, peringatan tetap tampil', async () => {
    current = draft({
      issues: [
        {
          severity: 'warning',
          code: 'ARP_FLUSH_GLOBAL',
          path: 'a.npk',
          message: 'Berkas a.npk tak dirujuk',
        },
      ],
    });
    await dialog();
    expect(await screen.findByText('Berkas a.npk tak dirujuk')).toBeTruthy();
    expect((await publishButton()).disabled).toBe(true); // catatan wajib
    await userEvent.type(screen.getByLabelText(/Catatan/), 'Rilis awal');
    await waitFor(async () => expect((await publishButton()).disabled).toBe(false));
    await userEvent.click(await publishButton());
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clBundles.publish', { note: 'Rilis awal' }),
    );
    await waitFor(() => expect(onPublished).toHaveBeenCalledWith(PUBLISHED));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('ADDRESS_CHANGED: peringatan mencolok, tombol Terbitkan butuh centang "Saya paham akibatnya"', async () => {
    current = draft({
      issues: [
        {
          severity: 'warning',
          code: 'ADDRESS_CHANGED',
          path: 'settings.json',
          message: 'Alamat router berubah dari 192.168.88.2 ke 10.0.0.2.',
        },
        {
          severity: 'warning',
          code: 'ADDRESS_CHANGED',
          path: 'settings.json',
          message: 'IP komputer berubah dari 192.168.88.3 ke 10.0.0.3.',
        },
      ],
    });
    await dialog();
    expect(
      await screen.findByText('Alamat atau jaringan berubah dari bundel terbit terakhir'),
    ).toBeTruthy();
    expect(screen.getByText(/Alamat router berubah dari 192\.168\.88\.2/)).toBeTruthy();
    expect(screen.getByText(/router yang sudah terpasang masih di alamat lama/i)).toBeTruthy();
    expect(screen.getByText(/komputer operator harus pindah segmen/i)).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/Catatan/), 'Pindah jaringan');
    expect((await publishButton()).disabled).toBe(true);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Saya paham akibatnya' }));
    await waitFor(async () => expect((await publishButton()).disabled).toBe(false));
    await userEvent.click(await publishButton());
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clBundles.publish', { note: 'Pindah jaringan' }),
    );
  });

  test('tanpa ADDRESS_CHANGED tidak ada kotak "Saya paham akibatnya"', async () => {
    await dialog();
    await screen.findByLabelText(/Catatan/);
    expect(screen.queryByRole('checkbox', { name: 'Saya paham akibatnya' })).toBeNull();
  });

  test('draf sama dengan bundel terbit terakhir: tidak ada yang diterbitkan', async () => {
    current = draft({ changed: false });
    await dialog();
    expect(await screen.findByText(/Tidak ada perubahan/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/Catatan/), 'Coba');
    expect((await publishButton()).disabled).toBe(true);
  });

  test('menampilkan hash kandidat dan ringkasan jumlah berkas', async () => {
    current = draft({
      files: [{ id: 'a', path: 'a', role: 'script' } as ClDraftDto['files'][number]],
    });
    await dialog();
    expect(await screen.findByText(/ccccccccccc/)).toBeTruthy();
    expect(within(screen.getByRole('alertdialog')).getByText(/1 berkas/)).toBeTruthy();
  });

  test('galat server (mis. konflik penerbit serentak) ditampilkan di dialog', async () => {
    const { ApiError } = await import('@/lib/api/api-error');
    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'clBundles.draft') return current;
      if (id !== 'clBundles.publish') return bundleReply(id, input);
      throw new ApiError('CONFLICT', 'Draf berubah saat diterbitkan. Coba lagi.', '-');
    });
    await dialog();
    await userEvent.type(await screen.findByLabelText(/Catatan/), 'x');
    await userEvent.click(await publishButton());
    expect(await screen.findByText('Draf berubah saat diterbitkan. Coba lagi.')).toBeTruthy();
    expect(onPublished).not.toHaveBeenCalled();
  });
});

describe('PublishDialog: berkas router', () => {
  const CONFIRM = 'Sudah saya siapkan di router';
  const HINT =
    'Urutan aman: salin dulu ke tempat baru di router (yang lama dibiarkan), terbitkan, lalu hapus yang lama setelah semua komputer memakai bundel baru.';
  const confirmBox = () => screen.queryByRole('checkbox', { name: CONFIRM });
  const typeNote = async () => userEvent.type(await screen.findByLabelText(/Catatan/), 'Rilis');
  const enabled = () => waitFor(async () => expect((await publishButton()).disabled).toBe(false));

  test('perubahan berkas router tampil dan Terbitkan nonaktif sampai dicentang "Sudah saya siapkan di router"', async () => {
    published = {
      1: [{ fileId: 'z', path: 'usang.bin', sha256: 'u' }],
      3: [
        { fileId: '1', path: 'a.npk', sha256: 'x' },
        { fileId: '2', path: 'b.cfg', sha256: 'y' },
        { fileId: '3', path: 'c.bin', sha256: 'z' },
      ],
    };
    current = draft({
      files: draftRouter(['1', 'MIKROTIK/a.npk', 'x'], ['2', 'b.cfg', 'y2'], ['4', 'd.bin', 'q']),
    });
    await dialog();
    expect(
      await screen.findByText('Pindah/ganti nama: /temp/a.npk → /temp/MIKROTIK/a.npk'),
    ).toBeTruthy();
    expect(screen.getByText('Isi diganti: /temp/b.cfg')).toBeTruthy();
    expect(screen.getByText('Dihapus: /temp/c.bin')).toBeTruthy();
    expect(screen.getByText('Ditambah: /temp/d.bin')).toBeTruthy();
    expect(screen.getByText(HINT)).toBeTruthy();
    // Pembanding hanya bundel bernomor tertinggi.
    expect(screen.queryByText(/usang\.bin/)).toBeNull();
    await typeNote();
    expect((await publishButton()).disabled).toBe(true);
    await userEvent.click(screen.getByRole('checkbox', { name: CONFIRM }));
    await enabled();
    await userEvent.click(await publishButton());
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clBundles.publish', { note: 'Rilis' }),
    );
  });

  test('tanpa perubahan router tidak ada daftar dan centang', async () => {
    published = { 1: [{ fileId: '1', path: 'a.npk', sha256: 'x' }] };
    current = draft({
      files: [
        ...draftRouter(['1', 'a.npk', 'x']),
        { id: 's', path: 'ac.rsc', sha256: 'k', role: 'script' } as ClDraftDto['files'][number],
      ],
    });
    await dialog();
    await typeNote();
    await enabled();
    expect(confirmBox()).toBeNull();
    expect(screen.queryByText(HINT)).toBeNull();
  });

  test('belum ada bundel: semua tampil sebagai ditambah', async () => {
    current = draft({ files: draftRouter(['1', 'a.npk', 'x'], ['2', 'os/b.cfg', 'y']) });
    await dialog();
    expect(await screen.findByText('Ditambah: /temp/a.npk')).toBeTruthy();
    expect(screen.getByText('Ditambah: /temp/os/b.cfg')).toBeTruthy();
    await typeNote();
    expect((await publishButton()).disabled).toBe(true);
    expect(apiMock.mock.calls.some((call) => call[0] === 'clBundles.get')).toBe(false);
  });

  test.each(['clBundles.list', 'clBundles.get'])(
    'gagal memuat bundel terakhir (%s): Terbitkan nonaktif, ada Coba lagi',
    async (failing) => {
      published = { 2: [{ fileId: '1', path: 'a.npk', sha256: 'x' }] };
      current = draft({ files: draftRouter(['1', 'a.npk', 'x']) });
      let broken = true;
      apiMock.mockImplementation(async (id: string, input: unknown) => {
        if (id === 'clBundles.draft') return current;
        if (id === failing && broken) throw new Error('putus');
        return bundleReply(id, input);
      });
      await dialog();
      expect(await screen.findByText(/Bundel terbit terakhir tidak dapat dimuat/)).toBeTruthy();
      await typeNote();
      expect((await publishButton()).disabled).toBe(true);
      broken = false;
      await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
      await enabled();
      expect(screen.queryByText(/Bundel terbit terakhir tidak dapat dimuat/)).toBeNull();
    },
  );

  test('berkas router berubah sesudah dicentang: centang batal', async () => {
    current = draft({ files: draftRouter(['1', 'a.npk', 'x']) });
    const { queryClient } = await dialog();
    await screen.findByText('Ditambah: /temp/a.npk');
    await typeNote();
    await userEvent.click(screen.getByRole('checkbox', { name: CONFIRM }));
    await enabled();
    current = draft({ files: draftRouter(['1', 'a.npk', 'x2']) });
    await act(() => queryClient.invalidateQueries({ queryKey: ['countrylock', 'draft'] }));
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: CONFIRM }).getAttribute('aria-checked')).toBe(
        'false',
      ),
    );
    expect((await publishButton()).disabled).toBe(true);
  });
});
