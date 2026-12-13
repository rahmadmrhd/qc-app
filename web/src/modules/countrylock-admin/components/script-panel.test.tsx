import type { ClFileDto } from '@shared/contract';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

import { ScriptPanel } from './script-panel';

function file(id: string, path: string, overrides: Partial<ClFileDto> = {}): ClFileDto {
  return {
    id,
    path,
    role: 'router',
    kind: 'binary',
    headRev: 1,
    size: 10,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-11-28T01:00:00.000Z',
    updatedBy: 'x',
    removed: false,
    ...overrides,
  };
}

const PATH = 'MIKROTIK/mikrotik-ac.txt';
let files: ClFileDto[];
let filesFail: boolean;
let draftIssues: { severity: 'error' | 'warning'; code: string; path?: string; message: string }[];
let draftFails: boolean;
let scriptDrivers: Record<string, ('mikrotik' | 'ubiquiti')[]> | undefined;

beforeEach(() => {
  installIntersectionObserver();
  files = [file('r1', 'fw/os.npk')];
  filesFail = false;
  draftIssues = [];
  draftFails = false;
  scriptDrivers = undefined;
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string) => {
    if (id === 'clFiles.list') {
      if (filesFail) throw new Error('daftar gagal');
      return files;
    }
    if (id === 'clBundles.draft') {
      if (draftFails) throw new Error('draf gagal');
      return { issues: draftIssues, scriptDrivers };
    }
    if (id === 'clFolders.list') return [];
    throw new Error(`api tak terduga: ${id}`);
  });
});

const panel = (text: string, canEdit = true) =>
  renderInRouter(<ScriptPanel path={PATH} text={text} canEdit={canEdit} />);

/** Editor tiruan: teks diketik di textarea dan panel menerima isi yang belum disimpan. */
function Harness({ initial }: { initial: string }) {
  const [text, setText] = useState(initial);
  return (
    <>
      <textarea
        aria-label="editor"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <ScriptPanel path={PATH} text={text} canEdit />
    </>
  );
}

describe('ScriptPanel', () => {
  test('placeholder dari teks editor tampil tanpa disimpan, yang tak dikenal ditandai', async () => {
    await panel('/x {ipTarget} {nope}');
    expect(await screen.findByText('{ipTarget}')).toBeTruthy();
    expect(screen.getByText('{nope} tidak dikenal')).toBeTruthy();
  });

  test('tanpa placeholder dan tanpa rujukan: keterangan kosong, tanpa peringatan', async () => {
    await panel('/ip address print');
    expect(await screen.findByText('Tidak memakai placeholder.')).toBeTruthy();
    expect(screen.getByText('Tidak merujuk berkas /temp.')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Peringatan skrip' })).toBeNull();
  });

  test('rujukan /temp berjalur lengkap yang ada di folder: tautan ke berkasnya dan tombol Ganti', async () => {
    await panel('/import file-name=/temp/fw/os.npk');
    const link = await screen.findByRole('link', { name: 'Ada: fw/os.npk' });
    expect(link.getAttribute('href')).toContain('r1');
    expect(screen.getByRole('button', { name: 'Ganti fw/os.npk' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unggah fw/os.npk' })).toBeNull();
    expect(screen.queryByText(/tetapi berkas router itu tidak ada/)).toBeNull();
  });

  test('rujukan /temp yang belum ada: tombol Unggah membuka dialog area Router jump dengan nama terisi', async () => {
    await panel('/import file-name=/temp/x.cfg');
    expect(await screen.findByText('Belum ada di bundel')).toBeTruthy();
    expect(screen.getByText(/tetapi berkas router itu tidak ada di bundel/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Unggah x.cfg' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Unggah berkas' });
    expect(
      within(dialog).getByRole('button', { name: 'Router jump' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(within(dialog).getByText(/diberi nama x\.cfg/)).toBeTruthy();
  });

  test('rujukan nama pendek ke berkas di dalam folder dianggap belum ada', async () => {
    await panel('/import file-name=/temp/os.npk');
    expect(await screen.findByText('Belum ada di bundel')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Ada: fw/os.npk' })).toBeNull();
  });

  test('Unggah pada rujukan MIKROTIK/x.npk membuka dialog dengan folder MIKROTIK dan nama x.npk', async () => {
    await panel('/import file-name=/temp/MIKROTIK/x.npk');
    await userEvent.click(await screen.findByRole('button', { name: 'Unggah MIKROTIK/x.npk' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Unggah berkas' });
    expect(within(dialog).getByText(/^Masuk ke MIKROTIK\./)).toBeTruthy();
    expect(within(dialog).getByText(/diberi nama x\.npk/)).toBeTruthy();
  });

  test('rujukan yang cocok dengan berkas router berjenis teks: hanya tautan, tanpa tombol Ganti', async () => {
    files = [file('t1', 'fw/boot.cfg', { kind: 'text' })];
    await panel('/import file-name=/temp/fw/boot.cfg');
    expect(await screen.findByRole('link', { name: 'Ada: fw/boot.cfg' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ganti fw/boot.cfg' })).toBeNull();
  });

  test('Ganti membuka dialog unggah dengan jalur tetap', async () => {
    await panel('/import file-name=/temp/fw/os.npk');
    await userEvent.click(await screen.findByRole('button', { name: 'Ganti fw/os.npk' }));
    const dialog = await screen.findByRole('alertdialog');
    expect((within(dialog).getByLabelText(/Nama berkas di bundel/) as HTMLInputElement).value).toBe(
      'fw/os.npk',
    );
  });

  test('tanpa hak ubah: tanpa tombol Unggah dan Ganti', async () => {
    await panel('/import file-name=/temp/fw/os.npk /temp/x.cfg', false);
    await screen.findByText('Belum ada di bundel');
    expect(screen.queryByRole('button', { name: /^Unggah/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Ganti/ })).toBeNull();
  });

  test('ARP_FLUSH_GLOBAL tampil sebagai peringatan kuning, bukan galat', async () => {
    await panel('/ip arp remove [find]');
    const message = await screen.findByText(/Skrip menghapus semua entri ARP/);
    const alert = message.closest('[role="alert"]') as HTMLElement;
    expect(alert.className).toMatch(/warning/);
    expect(alert.className).not.toMatch(/destructive/);
  });

  test('galat (placeholder tak dikenal) berwarna merah dan muncul sebelum peringatan', async () => {
    await panel('/ip arp remove [find] {nope}');
    await screen.findByText(/Skrip menghapus semua entri ARP/);
    const items = within(screen.getByRole('list', { name: 'Peringatan skrip' })).getAllByRole(
      'listitem',
    );
    expect(items[0]?.textContent).toMatch(/Placeholder \{nope\} tidak dikenal/);
    expect(items[0]?.querySelector('[role="alert"]')?.className).toMatch(/destructive/);
  });

  test('temuan server berjalur sama dengan kode dan pesan sama tidak digandakan', async () => {
    draftIssues = [
      {
        severity: 'error',
        code: 'PLACEHOLDER_UNKNOWN',
        path: PATH,
        message: 'Placeholder {nope} tidak dikenal',
      },
    ];
    await panel('{nope}');
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('clBundles.draft', null));
    await screen.findAllByText('Placeholder {nope} tidak dikenal');
    await waitFor(() =>
      expect(screen.getAllByText('Placeholder {nope} tidak dikenal')).toHaveLength(1),
    );
  });

  test('temuan server basi untuk isi skrip tidak ikut tampil; temuan server lain untuk berkas ini tampil sekali', async () => {
    draftIssues = [
      {
        severity: 'error',
        code: 'PLACEHOLDER_UNKNOWN',
        path: PATH,
        message: 'Placeholder {lama} tidak dikenal',
      },
      {
        severity: 'warning',
        code: 'FILE_FOLDER_CLASH',
        path: PATH,
        message: 'Bentrok dengan folder',
      },
      {
        severity: 'warning',
        code: 'FILE_FOLDER_CLASH',
        path: PATH,
        message: 'Bentrok dengan folder',
      },
      {
        severity: 'warning',
        code: 'FILE_FOLDER_CLASH',
        path: 'lain.txt',
        message: 'Milik berkas lain',
      },
    ];
    await panel('/ip address print');
    expect(await screen.findByText('Bentrok dengan folder')).toBeTruthy();
    expect(screen.getAllByText('Bentrok dengan folder')).toHaveLength(1);
    expect(screen.queryByText('Placeholder {lama} tidak dikenal')).toBeNull();
    expect(screen.queryByText('Milik berkas lain')).toBeNull();
  });

  test('draf gagal dimuat: hanya temuan langsung, tanpa galat halaman', async () => {
    draftFails = true;
    await panel('{nope}');
    expect(await screen.findByText('Placeholder {nope} tidak dikenal')).toBeTruthy();
    expect(screen.queryByText('draf gagal')).toBeNull();
  });

  test('daftar berkas gagal dimuat: rujukan /temp tidak dituduh hilang', async () => {
    filesFail = true;
    await panel('/temp/os.npk {ipTarget}');
    expect(await screen.findByText('{ipTarget}')).toBeTruthy();
    await waitFor(() =>
      expect(apiMock.mock.calls.some((call) => call[0] === 'clFiles.list')).toBe(true),
    );
    expect(screen.queryByText(/tetapi berkas router itu tidak ada/)).toBeNull();
    expect(screen.queryByText('Belum ada di bundel')).toBeNull();
  });

  test('mengetik di editor memperbarui hitungan langsung tanpa memuat ulang draf dari server', async () => {
    await renderInRouter(<Harness initial="/ip address print" />);
    expect(await screen.findByText('Tidak memakai placeholder.')).toBeTruthy();
    const draftCalls = () =>
      apiMock.mock.calls.filter((call) => call[0] === 'clBundles.draft').length;
    await waitFor(() => expect(draftCalls()).toBeGreaterThan(0));
    const before = draftCalls();
    fireEvent.change(screen.getByLabelText('editor'), {
      target: { value: '{nope} /temp/x.cfg /ip arp remove [find]' },
    });
    expect(await screen.findByText('{nope} tidak dikenal')).toBeTruthy();
    expect(screen.getByText('/temp/x.cfg')).toBeTruthy();
    expect(screen.getByText(/Skrip menghapus semua entri ARP/)).toBeTruthy();
    expect(draftCalls()).toBe(before);
  });

  const KEY = 'mikrotik/mikrotik-ac.txt';
  const serverIssue = (code: string, message: string) => ({
    severity: 'error' as const,
    code,
    path: PATH,
    message,
  });

  test('teks editor yang tak dapat dikirim menampilkan Baris N dan hilang setelah diperbaiki', async () => {
    scriptDrivers = { [KEY]: ['ubiquiti'] };
    await renderInRouter(<Harness initial={'echo 1\ncd /tmp'} />);
    const message = await screen.findByText(
      /^Baris 2: Hanya mengubah keadaan.*\(cara inject Ubiquiti\)$/,
    );
    expect(message.closest('[role="alert"]')?.className).toMatch(/destructive/);
    fireEvent.change(screen.getByLabelText('editor'), { target: { value: 'cd /tmp && ls' } });
    await waitFor(() => expect(screen.queryByText(/cara inject/)).toBeNull());
  });

  test('skrip yang dipakai firmware tetapi belum berisi perintah diberi tahu tanpa nomor baris', async () => {
    scriptDrivers = { [KEY]: ['ubiquiti'] };
    await panel('');
    const message = await screen.findByText(/^Belum ada perintah.*\(cara inject Ubiquiti\)$/);
    expect(message.closest('[role="alert"]')?.className).toMatch(/destructive/);
  });

  test('temuan server basi berkode sama diabaikan', async () => {
    scriptDrivers = { [KEY]: ['ubiquiti'] };
    draftIssues = [
      serverIssue('SCRIPT_NOT_SENDABLE', 'Baris 9: temuan lama (cara inject Ubiquiti)'),
      serverIssue('FILE_FOLDER_CLASH', 'Bentrok dengan folder'),
    ];
    await panel('echo 1');
    expect(await screen.findByText('Bentrok dengan folder')).toBeTruthy();
    expect(screen.queryByText(/cara inject/)).toBeNull();
  });

  test('skrip tanpa driver tidak diberi peringatan cara inject', async () => {
    scriptDrivers = { 'lain.txt': ['ubiquiti'] };
    draftIssues = [serverIssue('FILE_FOLDER_CLASH', 'Bentrok dengan folder')];
    await panel('cd /tmp');
    expect(await screen.findByText('Bentrok dengan folder')).toBeTruthy();
    expect(screen.queryByText(/cara inject/)).toBeNull();
  });
});

describe('ScriptPanel: skrip yang tidak ikut bundel', () => {
  test('temuan langsung dari teks tampil sebagai peringatan', async () => {
    draftIssues = [
      {
        severity: 'warning',
        code: 'NOT_IN_BUNDLE',
        path: PATH,
        message: 'Tidak ikut bundel: belum dipasang ke firmware mana pun',
      },
    ];
    await panel(':put {tidakAda}');
    expect(await screen.findByText(/Tidak ikut bundel: belum dipasang/)).toBeTruthy();
    await waitFor(() => {
      const alert = screen
        .getByText('Placeholder {tidakAda} tidak dikenal')
        .closest('[data-slot="alert"]');
      expect(alert?.className).toContain('warning');
      expect(alert?.className).not.toContain('destructive');
    });
  });
});
