import type { ClFileDto, ClFolderDto } from '@shared/contract';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { installIntersectionObserver } from '@/test/intersection-observer';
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

import { ScriptDraftDialog } from './script-draft-dialog';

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
    updatedBy: 'x',
    removed: false,
    ...overrides,
  };
}

let files: ClFileDto[];
let folders: ClFolderDto[];
let saveFails: ApiError | null;
const onSaved = vi.fn();
const onOpenChange = vi.fn();

beforeEach(() => {
  installIntersectionObserver();
  files = [file('r1', 'ada.cfg', { role: 'router' })];
  folders = [];
  saveFails = null;
  onSaved.mockReset();
  onOpenChange.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'clFiles.list') return files;
    if (id === 'clFolders.list') return folders;
    if (id === 'clFiles.save') {
      if (saveFails !== null) throw saveFails;
      return { ...file('n', String(input.path)), text: input.text };
    }
    throw new Error(`api tak terduga: ${id}`);
  });
});

async function open(initialFolder = '') {
  await renderInRouter(
    <ScriptDraftDialog
      open
      onOpenChange={onOpenChange}
      initialFolder={initialFolder}
      onSaved={onSaved}
    />,
  );
  return within(await screen.findByRole('alertdialog'));
}

type Dialog = Awaited<ReturnType<typeof open>>;
const editor = (dialog: Dialog) => dialog.getByLabelText('Isi skrip') as HTMLTextAreaElement;
const nameInput = (dialog: Dialog) => dialog.getByLabelText(/^Nama/) as HTMLInputElement;
const folderInput = (dialog: Dialog) =>
  dialog.getByRole('combobox', { name: 'Folder' }) as HTMLInputElement;
/** Membuka field Folder dan mengetik; daftar saran ada di `document.body`. */
async function typeFolder(dialog: Dialog, value: string) {
  const input = folderInput(dialog);
  await userEvent.click(input);
  await userEvent.clear(input);
  await userEvent.type(input, value);
}
async function newFolderValue(dialog: Dialog, value: string) {
  await typeFolder(dialog, value);
  await userEvent.click(await screen.findByRole('option', { name: `Tambah Folder "${value}"` }));
}
const folder = (path: string, area: ClFolderDto['area'] = 'computer'): ClFolderDto => ({
  id: `${area}:${path}`,
  area,
  path,
  updatedAt: '2026-12-04T01:00:00.000Z',
});
const optionNames = () =>
  screen
    .queryAllByRole('option')
    .map((option) => option.getAttribute('aria-label') ?? option.textContent);
const save = (dialog: Dialog) => userEvent.click(dialog.getByRole('button', { name: 'Simpan' }));
const pickFile = (dialog: Dialog, picked: File) =>
  userEvent.upload(dialog.getByTestId('file-picker-input'), picked);
const saveCalls = () => apiMock.mock.calls.filter((call) => call[0] === 'clFiles.save');

describe('ScriptDraftDialog', () => {
  test('menyimpan skrip baru dari isian', async () => {
    const dialog = await open();
    await newFolderValue(dialog, 'MIKROTIK');
    await userEvent.type(nameInput(dialog), 'a.rsc');
    await userEvent.type(editor(dialog), ':put 1');
    await save(dialog);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saveCalls()).toEqual([
      [
        'clFiles.save',
        { path: 'MIKROTIK/a.rsc', role: 'script', text: ':put 1', message: 'Skrip dibuat' },
      ],
    ]);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ path: 'MIKROTIK/a.rsc' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('folder awal terisi dengan jalur lengkapnya', async () => {
    const dialog = await open('MIKROTIK/ac');
    expect(folderInput(dialog).value).toBe('MIKROTIK/ac');
    await userEvent.type(nameInput(dialog), 'a.rsc');
    await save(dialog);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saveCalls()[0]?.[1]).toMatchObject({ path: 'MIKROTIK/ac/a.rsc' });
  });

  test('mengambil isi dan nama dari berkas, bisa disunting sebelum disimpan', async () => {
    const dialog = await open();
    await pickFile(dialog, new File([':put dari-berkas\n'], 'dari.rsc'));
    await waitFor(() => expect(editor(dialog).value).toBe(':put dari-berkas\n'));
    expect(nameInput(dialog).value).toBe('dari.rsc');
    expect(saveCalls()).toHaveLength(0);
    await userEvent.type(editor(dialog), ':put 2');
    await save(dialog);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saveCalls()[0]?.[1]).toMatchObject({
      path: 'dari.rsc',
      text: ':put dari-berkas\n:put 2',
    });
  });

  test('nama yang sudah diisi tidak ditimpa nama berkas', async () => {
    const dialog = await open();
    await userEvent.type(nameInput(dialog), 'punyaku.rsc');
    await pickFile(dialog, new File(['x'], 'dari.rsc'));
    await waitFor(() => expect(editor(dialog).value).toBe('x'));
    expect(nameInput(dialog).value).toBe('punyaku.rsc');
  });

  test('berkas yang ditolak menampilkan pesan dan tidak mengganti isi editor', async () => {
    const dialog = await open();
    await userEvent.type(editor(dialog), 'asli');
    await pickFile(dialog, new File([new Uint8Array([0x61, 0x00, 0x62])], 'biner.rsc'));
    expect(await dialog.findByText(/Berkas memuat karakter kontrol/)).toBeTruthy();
    expect(editor(dialog).value).toBe('asli');
    expect(nameInput(dialog).value).toBe('');
  });

  test('nama yang sudah dipakai: pesan server tampil di bawah Nama, dialog tetap terbuka', async () => {
    saveFails = new ApiError('CONFLICT', 'Nama berkas sudah dipakai', '-', {
      path: 'Nama berkas sudah dipakai',
    });
    const dialog = await open();
    await userEvent.type(nameInput(dialog), 'baru.rsc');
    await save(dialog);
    const message = await dialog.findByText('Nama berkas sudah dipakai');
    expect(nameInput(dialog).getAttribute('aria-invalid')).toBe('true');
    const describedBy = nameInput(dialog).getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(describedBy)?.contains(message)).toBe(true);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  test.each([
    ['garis miring', 'a/b.rsc', /tidak boleh memuat garis miring/],
    ['settings.json', 'settings.json', /halaman Pengaturan Router/],
    ['nama berkas yang sudah ada', 'ada.cfg', /Sudah ada berkas bernama "ada.cfg"/],
    ['karakter terlarang', 'a?.rsc', /tidak sah di Windows/],
  ])('nama ditolak sebelum dikirim: %s', async (_nama, value, pesan) => {
    const dialog = await open();
    await userEvent.type(nameInput(dialog), value);
    await save(dialog);
    expect(await dialog.findByText(pesan)).toBeTruthy();
    expect(saveCalls()).toHaveLength(0);
  });

  test('peringatan skrip tampil', async () => {
    const dialog = await open();
    await userEvent.type(editor(dialog), '/file print file=/temp/tak-ada.cfg ');
    await userEvent.type(editor(dialog), '/file print file=/temp/ada.cfg');
    const warnings = within(dialog.getByRole('region', { name: 'Peringatan dan rujukan skrip' }));
    expect(await warnings.findByText('Belum ada di bundel')).toBeTruthy();
    expect(warnings.getByText('/temp/tak-ada.cfg')).toBeTruthy();
    expect(warnings.getByText('Ada: ada.cfg')).toBeTruthy();
    expect(
      warnings.getByText(
        'Skrip merujuk /temp/tak-ada.cfg tetapi berkas router itu tidak ada di bundel',
      ),
    ).toBeTruthy();
    expect(warnings.queryByRole('button')).toBeNull();
    expect(warnings.queryByRole('link')).toBeNull();
    expect(dialog.queryByRole('button', { name: /^Unggah/ })).toBeNull();
  });

  test('field Folder: pilihan berbentuk pohon; pencarian tetap menampilkan induknya', async () => {
    files = [file('s1', 'MIKROTIK/ac/x.rsc'), file('r1', 'fw/os.npk', { role: 'router' })];
    folders = [folder('UBIQUITI'), folder('UBIQUITI/xm'), folder('hanya-router', 'router')];
    const dialog = await open();
    await userEvent.click(folderInput(dialog));
    await waitFor(() =>
      expect(optionNames()).toEqual([
        'Akar area',
        'MIKROTIK',
        'MIKROTIK/ac',
        'UBIQUITI',
        'UBIQUITI/xm',
      ]),
    );
    const guides = screen
      .getByRole('option', { name: 'UBIQUITI/xm' })
      .querySelectorAll('[data-slot="tree-guide"]');
    expect(guides).toHaveLength(2);
    await userEvent.type(folderInput(dialog), 'xm');
    expect(optionNames()).toEqual(['UBIQUITI', 'UBIQUITI/xm', 'Tambah Folder "xm"']);
    // Enter memilih hasil yang cocok, bukan induknya.
    await userEvent.keyboard('{Enter}');
    expect(folderInput(dialog).value).toBe('UBIQUITI/xm');
    expect(dialog.getByText('Tujuan: Komputer / UBIQUITI/xm')).toBeTruthy();
  });

  test('mengetik folder yang belum ada lalu Tambah Folder memilihnya tanpa membuat apa pun; folder dibuat saat berkas disimpan', async () => {
    const dialog = await open();
    await typeFolder(dialog, 'baru/dalam');
    // Tanpa hasil, Enter menambah folder yang diketik.
    await userEvent.keyboard('{Enter}');
    expect(folderInput(dialog).value).toBe('baru/dalam');
    expect(
      dialog.getByText('Folder "baru/dalam" belum ada dan dibuat otomatis saat disimpan.'),
    ).toBeTruthy();
    expect(apiMock.mock.calls.some((call) => call[0] === 'clFolders.create')).toBe(false);
    expect(saveCalls()).toHaveLength(0);
    await userEvent.type(nameInput(dialog), 'a.rsc');
    await save(dialog);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saveCalls()[0]?.[1]).toMatchObject({ path: 'baru/dalam/a.rsc' });
    expect(apiMock.mock.calls.some((call) => call[0] === 'clFolders.create')).toBe(false);
  });

  test('jalur folder yang bentrok dengan berkas = galat', async () => {
    files = [file('x', 'berkas.rsc')];
    const dialog = await open();
    await typeFolder(dialog, 'berkas.rsc/sub');
    expect(dialog.getByText(/"berkas.rsc" sudah berupa berkas/)).toBeTruthy();
    expect(screen.queryByRole('option', { name: /^Tambah Folder/ })).toBeNull();
    await userEvent.clear(folderInput(dialog));
    await userEvent.type(folderInput(dialog), 'a b');
    expect(dialog.getByText(/Nama hanya boleh berisi/)).toBeTruthy();
    expect(screen.queryByRole('option', { name: /^Tambah Folder/ })).toBeNull();
  });

  test('Folder kosong = akar area', async () => {
    folders = [folder('MIKROTIK')];
    const dialog = await open('MIKROTIK');
    expect(dialog.getByText('Tujuan: Komputer / MIKROTIK')).toBeTruthy();
    await userEvent.click(folderInput(dialog));
    await userEvent.click(await screen.findByRole('option', { name: 'Akar area' }));
    expect(folderInput(dialog).value).toBe('');
    expect(dialog.getByText('Tujuan: Komputer')).toBeTruthy();
    await userEvent.type(nameInput(dialog), 'a.rsc');
    await save(dialog);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saveCalls()[0]?.[1]).toMatchObject({ path: 'a.rsc' });
  });
});

describe('ScriptDraftDialog: karakter tersembunyi (spek 2026-12-04 §7.10)', () => {
  test('tidak disimpan; barisnya disebut', async () => {
    const dialog = await open();
    await userEvent.type(nameInput(dialog), 'x.rsc');
    await userEvent.type(editor(dialog), 'a{Enter}b\u200B');
    await userEvent.click(dialog.getByRole('button', { name: 'Simpan' }));
    // Disebut oleh ringkasan peringatan skrip dan oleh galat simpan.
    await waitFor(() =>
      expect(dialog.getAllByText('Baris 2 memuat karakter tersembunyi')).toHaveLength(2),
    );
    expect(apiMock.mock.calls.some((call) => call[0] === 'clFiles.save')).toBe(false);
  });
});
