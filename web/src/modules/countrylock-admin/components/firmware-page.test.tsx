import type { ClFileDto, ClFirmwareDto, MeDto } from '@shared/contract';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { makeMe } from '@/test/make-me';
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

import { FirmwarePage } from './firmware-page';

function firmware(id: string, code: string, overrides: Partial<ClFirmwareDto> = {}): ClFirmwareDto {
  return {
    id,
    brandId: 'b-mikrotik',
    brandName: 'Mikrotik',
    code,
    label: `Label ${code}`,
    scriptPath: `MIKROTIK/${code}.txt`,
    sort: 10,
    inUseCount: 0,
    updatedAt: '2026-11-28T01:00:00.000Z',
    ...overrides,
  };
}

function file(id: string, path: string, role: ClFileDto['role'] = 'script'): ClFileDto {
  return {
    id,
    path,
    role,
    kind: 'text',
    headRev: 1,
    size: 1,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-11-28T01:00:00.000Z',
    updatedBy: 'x',
    removed: false,
  };
}

let firmwares: ClFirmwareDto[];

const BRAND_ROWS = [
  { id: 'b-mikrotik', name: 'Mikrotik', status: 'active' },
  { id: 'b-ubiquiti', name: 'Ubiquiti', status: 'active' },
];

beforeEach(() => {
  installIntersectionObserver();
  me = makeMe({ permissions: { countrylock: 'manage' } });
  firmwares = [
    firmware('f1', 'AC', { inUseCount: 3 }),
    firmware('f2', 'AX', { scriptPath: null }),
    firmware('f3', 'OLD', { brandId: 'lama', brandName: '', unmapped: true }),
  ];
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'clFirmwares.list') return firmwares;
    if (id === 'clBrands.options') {
      const ids = input.ids as string[] | undefined;
      const query = String(input.query ?? '').toLowerCase();
      const items = BRAND_ROWS.filter((row) =>
        ids ? ids.includes(row.id) : row.name.toLowerCase().includes(query),
      );
      return { items, next: null };
    }
    if (id === 'clFolders.list') return [];
    if (id === 'clFiles.list') {
      return [
        file('s1', 'MIKROTIK/AC.txt'),
        file('s2', 'MIKROTIK/baru.txt'),
        file('r1', 'firmware/system.npk', 'router'),
        file('st', 'settings.json', 'settings'),
      ];
    }
    if (id === 'clFirmwares.save') return { ...firmware('fn', String(input.code)), ...input };
    if (id === 'clFirmwares.remove') return null;
    // Daftar berkas sengaja tidak ikut memuat skrip baru: field harus menampilkannya tanpa menunggu muat ulang.
    if (id === 'clFiles.save') return { ...file('sn', String(input.path)), text: input.text };
    throw new Error(`api tak terduga: ${id}`);
  });
});

const page = () => renderInRouter(<FirmwarePage />);

describe('FirmwarePage', () => {
  test('daftar firmware: nama Merk, kode, skrip (atau belum ada), tanpa kolom paralel, dan jumlah item pemakai', async () => {
    await page();
    expect(await screen.findByText('Label AC')).toBeTruthy();
    expect(screen.getAllByText('Mikrotik').length).toBeGreaterThan(0);
    expect(screen.getByText('MIKROTIK/AC.txt')).toBeTruthy();
    expect(screen.getByText('Belum ada skrip')).toBeTruthy();
    expect(screen.getByText('3 item')).toBeTruthy();
    expect(screen.queryByText('Paralel')).toBeNull();
  });

  test('firmware dengan Merk yang belum dipetakan ditandai "Merk belum dipetakan"', async () => {
    await page();
    await screen.findByText('Label OLD');
    expect(screen.getByText('Merk belum dipetakan')).toBeTruthy();
  });

  test('hapus firmware yang dipakai item: dialog menyebut jumlah item dan tombol Hapus nonaktif dengan alasan', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Hapus AC' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/Dipakai 3 item/)).toBeTruthy();
    expect(within(dialog).getByText(/pindahkan atau ubah firmware item itu dulu/i)).toBeTruthy();
    expect(
      (within(dialog).getByRole('button', { name: 'Hapus' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(apiMock).not.toHaveBeenCalledWith('clFirmwares.remove', expect.anything());
  });

  test('hapus firmware yang tidak dipakai: tombol aktif dan memanggil clFirmwares.remove', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Hapus AX' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/Tidak dipakai item mana pun/)).toBeTruthy();
    expect(within(dialog).queryByText(/Dipakai 0 item/)).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hapus' }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('clFirmwares.remove', { id: 'f2' }));
  });

  test('pemegang edit TIDAK melihat Hapus firmware, tetapi dapat Ubah', async () => {
    me = makeMe({ permissions: { countrylock: 'edit' } });
    await page();
    await screen.findByText('Label AC');
    expect(screen.queryByRole('button', { name: 'Hapus AC' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ubah AC' })).toBeTruthy();
  });

  test('form firmware tidak memuat panel rujukan skrip; skrip terpilih hanya punya tautan Buka skrip', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Ubah AC' }));
    const dialog = await screen.findByRole('alertdialog');
    const link = await within(dialog).findByRole('link', { name: 'Buka skrip' });
    expect(link.getAttribute('href')).toContain('s1');
    expect(within(dialog).queryByText('Yang dirujuk skrip ini')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /^Unggah/ })).toBeNull();
  });

  test('tanpa skrip terpilih tidak ada tautan Buka skrip', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Ubah AX' }));
    const dialog = await screen.findByRole('alertdialog');
    await within(dialog).findByLabelText(/Kode/);
    expect(within(dialog).queryByRole('link', { name: 'Buka skrip' })).toBeNull();
  });

  test('Tambah firmware: Merk lewat BrandField dan skrip dari berkas role skrip saja, tanpa paralel, lalu clFirmwares.save', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Tambah firmware' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).queryByRole('checkbox', { name: /paralel/i })).toBeNull();
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Merk' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Ubiquiti' }));
    await userEvent.type(within(dialog).getByLabelText(/Kode/), 'NEW');
    await userEvent.type(within(dialog).getByLabelText(/Label/), 'Firmware baru');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Skrip' }));
    const options = (await screen.findAllByRole('option')).map((option) => option.textContent);
    expect(options).toEqual(expect.arrayContaining(['MIKROTIK/AC.txt', 'MIKROTIK/baru.txt']));
    expect(options).not.toContain('firmware/system.npk');
    expect(options).not.toContain('settings.json');
    await userEvent.click(screen.getByRole('option', { name: 'MIKROTIK/baru.txt' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFirmwares.save',
        expect.objectContaining({
          brandId: 'b-ubiquiti',
          code: 'NEW',
          label: 'Firmware baru',
          scriptPath: 'MIKROTIK/baru.txt',
        }),
      ),
    );
    const sent = apiMock.mock.calls.find((call) => call[0] === 'clFirmwares.save')?.[1] as Record<
      string,
      unknown
    >;
    expect(sent.id).toBeUndefined();
    expect(sent).not.toHaveProperty('parallel');
    expect(sent).not.toHaveProperty('brand');
  });

  test('form firmware tidak punya field Urutan dan tidak mengirim sort', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Ubah AX' }));
    const dialog = await screen.findByRole('alertdialog');
    await within(dialog).findByLabelText(/Kode/);
    expect(screen.queryByLabelText('Urutan')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clFirmwares.save', expect.anything()),
    );
    const sent = apiMock.mock.calls.find((call) => call[0] === 'clFirmwares.save')?.[1];
    expect(sent).not.toHaveProperty('sort');
  });

  /** Membuka form Ubah AX, memilih baris "Tambah Skrip", lalu menyimpan skrip baru dari dialognya. */
  async function createScriptFromFirmwareDialog() {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Ubah AX' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Skrip' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Tambah Skrip' }));
    const draft = await screen.findByRole('alertdialog', { name: 'Skrip baru' });
    await userEvent.type(within(draft).getByRole('combobox', { name: 'Folder' }), 'MIKROTIK');
    await userEvent.keyboard('{Enter}');
    await userEvent.type(within(draft).getByLabelText(/^Nama/), 'ax.rsc');
    await userEvent.type(within(draft).getByLabelText('Isi skrip'), ':put 1');
    await userEvent.click(within(draft).getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog', { name: 'Skrip baru' })).toBeNull(),
    );
    return dialog;
  }

  const callsOf = (id: string) => apiMock.mock.calls.filter((call) => call[0] === id);

  test('Tambah Skrip dari dialog firmware menyimpan skrip lalu langsung memilihnya', async () => {
    const dialog = await createScriptFromFirmwareDialog();
    expect(callsOf('clFiles.save')).toEqual([
      [
        'clFiles.save',
        { path: 'MIKROTIK/ax.rsc', role: 'script', text: ':put 1', message: 'Skrip dibuat' },
      ],
    ]);
    // Menyimpan skrip tidak ikut menyimpan firmware (dialog skrip berada di luar form firmware).
    expect(callsOf('clFirmwares.save')).toHaveLength(0);
    expect(
      (within(dialog).getByRole('combobox', { name: 'Skrip' }) as HTMLInputElement).value,
    ).toBe('MIKROTIK/ax.rsc');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFirmwares.save',
        expect.objectContaining({ id: 'f2', scriptPath: 'MIKROTIK/ax.rsc' }),
      ),
    );
  });

  test('membatalkan dialog firmware sesudahnya tidak menghapus skrip', async () => {
    const dialog = await createScriptFromFirmwareDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(callsOf('clFiles.save')).toHaveLength(1);
    expect(callsOf('clFiles.remove')).toHaveLength(0);
    expect(callsOf('clFirmwares.save')).toHaveLength(0);
  });

  test('Merk wajib: tanpa Merk terpilih tidak ada panggilan simpan', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Tambah firmware' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.type(within(dialog).getByLabelText(/Kode/), 'NEW');
    await userEvent.type(within(dialog).getByLabelText(/Label/), 'Firmware baru');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    expect(await within(dialog).findByText('Merk wajib dipilih')).toBeTruthy();
    expect(apiMock).not.toHaveBeenCalledWith('clFirmwares.save', expect.anything());
  });

  test('Merk dan kode terkunci selama firmware dipakai item', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Ubah AC' }));
    const dialog = await screen.findByRole('alertdialog');
    await waitFor(() =>
      expect(
        (within(dialog).getByRole('combobox', { name: /Merk/ }) as HTMLInputElement).value,
      ).toBe('Mikrotik'),
    );
    expect(
      (within(dialog).getByRole('combobox', { name: /Merk/ }) as HTMLInputElement).disabled,
    ).toBe(true);
    expect((within(dialog).getByLabelText(/Kode/) as HTMLInputElement).disabled).toBe(true);
  });

  test('Ubah firmware mengirim id dan expectedUpdatedAt', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Ubah AX' }));
    const dialog = await screen.findByRole('alertdialog');
    const label = within(dialog).getByLabelText(/Label/);
    await userEvent.clear(label);
    await userEvent.type(label, 'AX baru');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFirmwares.save',
        expect.objectContaining({
          id: 'f2',
          label: 'AX baru',
          expectedUpdatedAt: '2026-11-28T01:00:00.000Z',
        }),
      ),
    );
  });

  test('firmware berkode spasi (mis. Mantbox 19s) dapat diubah labelnya walau kodenya terkunci', async () => {
    firmwares = [firmware('f9', 'Mantbox 19s', { inUseCount: 2 })];
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Ubah Mantbox 19s' }));
    const dialog = await screen.findByRole('alertdialog');
    const label = within(dialog).getByLabelText(/Label/);
    await userEvent.clear(label);
    await userEvent.type(label, 'Mantbox baru');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFirmwares.save',
        expect.objectContaining({ id: 'f9', code: 'Mantbox 19s', label: 'Mantbox baru' }),
      ),
    );
  });

  test('kode sepanjang batas server (40 karakter) diterima', async () => {
    await page();
    await userEvent.click(await screen.findByRole('button', { name: 'Tambah firmware' }));
    const dialog = await screen.findByRole('alertdialog');
    const code = within(dialog).getByLabelText(/Kode/) as HTMLInputElement;
    expect(code.maxLength).toBe(40);
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Merk' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Mikrotik' }));
    await userEvent.type(within(dialog).getByLabelText(/Label/), 'Panjang');
    await userEvent.type(code, 'K'.repeat(40));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        'clFirmwares.save',
        expect.objectContaining({ code: 'K'.repeat(40) }),
      ),
    );
  });
});
