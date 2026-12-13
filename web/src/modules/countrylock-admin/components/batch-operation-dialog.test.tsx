import type { ClFileDto, ClFolderDto } from '@shared/contract';
import type { ClBatchOperation, ClBatchPreviewDto } from '@shared/countrylock-operations';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { renderInRouter } from '@/test/render-in-router';
import type { SelectedSubject } from '../lib/file-selection';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));

import { BatchOperationDialog } from './batch-operation-dialog';

function file(id: string, path: string, overrides: Partial<ClFileDto> = {}): ClFileDto {
  return {
    id,
    path,
    role: 'router',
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

function preview(overrides: Partial<ClBatchPreviewDto> = {}): ClBatchPreviewDto {
  return {
    token: TOKEN,
    moves: [],
    removed: [],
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
    ...overrides,
  };
}

const fileSubject: SelectedSubject = {
  target: { kind: 'file', id: 'x' },
  area: 'router',
  path: 'lepas.npk',
};
const folderSubject: SelectedSubject = {
  target: { kind: 'folder', area: 'router', path: 'x/m' },
  area: 'router',
  path: 'x/m',
};

let files: ClFileDto[];
let folders: ClFolderDto[];
let previewOf: (operation: ClBatchOperation) => ClBatchPreviewDto;
let applyError: ApiError | null;
const onOpenChange = vi.fn();
const onDone = vi.fn();

beforeEach(() => {
  installIntersectionObserver();
  onOpenChange.mockReset();
  onDone.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  files = [file('x', 'lepas.npk', { kind: 'binary' }), file('a', 'x/m/a.cfg')];
  folders = [folder('router', 'x'), folder('router', 'x/m'), folder('router', 'z')];
  previewOf = () => preview();
  applyError = null;
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: unknown) => {
    if (id === 'clFiles.list') return files;
    if (id === 'clFolders.list') return folders;
    if (id === 'clOps.previewBatch') return previewOf(input as ClBatchOperation);
    if (id === 'clOps.applyBatch') {
      if (applyError !== null) throw applyError;
      return { moved: 2, removed: 2, rewritten: 0 };
    }
    throw new Error(`api tak terduga: ${id}`);
  });
});

const open = (type: 'move' | 'delete', subjects = [fileSubject, folderSubject]) =>
  renderInRouter(
    <BatchOperationDialog
      intent={{ type, subjects }}
      onOpenChange={onOpenChange}
      onDone={onDone}
    />,
  );

const callsOf = (id: string) => apiMock.mock.calls.filter((call) => call[0] === id);
const lastPreview = () => callsOf('clOps.previewBatch').at(-1)?.[1] as ClBatchOperation;
const button = (scope: HTMLElement, name: string | RegExp) =>
  within(scope).getByRole('button', { name }) as HTMLButtonElement;
const tree = (area: 'Komputer' | 'Router jump') =>
  screen.getByRole('list', { name: `Folder di ${area}` });

async function previewMoveTo(dialog: HTMLElement, name: string) {
  await screen.findByRole('list', { name: 'Folder di Router jump' });
  await userEvent.click(button(tree('Router jump'), name));
  await userEvent.click(button(dialog, 'Lihat pratinjau'));
}

describe('BatchOperationDialog: pindah', () => {
  test('judul menghitung pilihan; tujuan terlarang terkunci; mengirim targets', async () => {
    await open('move');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Pindahkan 2 pilihan' })).toBeTruthy();
    await screen.findByRole('list', { name: 'Folder di Router jump' });
    expect(button(tree('Router jump'), 'x/m (folder yang dipindah)').disabled).toBe(true);
    // Sasarannya tidak berada di satu tempat yang sama, jadi tak ada "lokasi sekarang".
    expect(button(tree('Router jump'), 'x').disabled).toBe(false);
    expect(button(tree('Router jump'), 'Router jump (/)').disabled).toBe(false);
    // Satu berkas biner mengunci area Komputer.
    expect(button(tree('Komputer'), 'Komputer (Komputer hanya berisi teks)').disabled).toBe(true);

    await previewMoveTo(dialog, 'z');

    await waitFor(() => expect(callsOf('clOps.previewBatch')).toHaveLength(1));
    expect(lastPreview()).toEqual({
      type: 'move',
      targets: [fileSubject.target, folderSubject.target],
      toArea: 'router',
      toFolder: 'z',
    });
  });

  test('semua sasaran di satu folder: folder itu tertulis lokasi sekarang', async () => {
    await open('move', [fileSubject]);
    await screen.findByRole('list', { name: 'Folder di Router jump' });
    expect(button(tree('Router jump'), 'Router jump (lokasi sekarang)').disabled).toBe(true);
  });

  test('pilihan bentrok folder dikirim per kunci sasaran; sukses melapor jumlah berkas', async () => {
    previewOf = (operation) => {
      const chosen = operation.type === 'move' ? operation.onFolderClash : undefined;
      return preview({
        folderClashes: [
          {
            key: 'folder:router:x/m',
            from: 'x/m',
            path: 'z/m',
            canMerge: true,
            choice: chosen === undefined ? null : 'merge',
            renamedTo: null,
          },
        ],
        unresolved: chosen === undefined ? 1 : 0,
        moves:
          chosen === undefined
            ? []
            : [
                {
                  fileId: 'a',
                  from: 'x/m/a.cfg',
                  fromArea: 'router',
                  to: 'z/m/a.cfg',
                  toArea: 'router',
                },
              ],
      });
    };
    await open('move');
    const dialog = await screen.findByRole('dialog');
    await previewMoveTo(dialog, 'z');
    const clash = await within(dialog).findByRole('group', { name: 'Tujuan "z/m" sudah ada' });
    expect(within(clash).getByText('Folder x/m')).toBeTruthy();
    expect(button(dialog, 'Pindahkan').disabled).toBe(true);

    await userEvent.click(button(clash, 'Gabungkan'));

    expect(await within(dialog).findByText('x/m/a.cfg → z/m/a.cfg')).toBeTruthy();
    expect(lastPreview()).toMatchObject({ onFolderClash: { 'folder:router:x/m': 'merge' } });
    await waitFor(() => expect(button(dialog, 'Pindahkan').disabled).toBe(false));
    await userEvent.click(button(dialog, 'Pindahkan'));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toastMock.success).toHaveBeenCalledWith('2 berkas dipindahkan');
    expect(callsOf('clOps.applyBatch')[0]?.[1]).toEqual({
      operation: lastPreview(),
      token: TOKEN,
    });
  });

  test('sasaran yang dilewati disebut; semuanya dilewati = tombol terapkan mati', async () => {
    previewOf = () =>
      preview({
        skipped: [
          { area: 'router', path: 'lepas.npk' },
          { area: 'router', path: 'x/m' },
        ],
      });
    await open('move');
    const dialog = await screen.findByRole('dialog');
    await previewMoveTo(dialog, 'z');
    const skipped = await within(dialog).findByRole('region', {
      name: 'Dilewati (sudah di tujuan)',
    });
    expect(within(skipped).getByText('lepas.npk')).toBeTruthy();
    expect(within(skipped).getByText('x/m')).toBeTruthy();
    expect(button(dialog, 'Pindahkan').disabled).toBe(true);
  });

  test('folder kosong yang dipindah tetap tertulis', async () => {
    files = [file('x', 'lepas.npk')];
    previewOf = () => preview();
    await open('move', [folderSubject]);
    const dialog = await screen.findByRole('dialog');
    await previewMoveTo(dialog, 'z');
    expect(await within(dialog).findByText('x/m → z/m (folder kosong)')).toBeTruthy();
  });
});

describe('BatchOperationDialog: hapus', () => {
  test('langsung pratinjau dan menerapkan dengan targets', async () => {
    previewOf = () => preview({ removed: [{ fileId: 'x', path: 'lepas.npk', area: 'router' }] });
    await open('delete');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Hapus 2 pilihan' })).toBeTruthy();
    expect(await within(dialog).findByText('lepas.npk')).toBeTruthy();
    expect(lastPreview()).toEqual({
      type: 'delete',
      targets: [fileSubject.target, folderSubject.target],
    });
    await userEvent.click(button(dialog, 'Hapus'));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(toastMock.success).toHaveBeenCalledWith('2 berkas dihapus');
  });

  test('data usang: pesan tampil, pratinjau dihitung ulang, pilihan tidak hilang', async () => {
    applyError = new ApiError('CONFLICT', 'Data berubah sejak pratinjau.', 'r1');
    await open('delete');
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(button(dialog, 'Hapus').disabled).toBe(false));
    await userEvent.click(button(dialog, 'Hapus'));
    expect(await within(dialog).findByText('Data berubah sejak pratinjau.')).toBeTruthy();
    await waitFor(() => expect(callsOf('clOps.previewBatch')).toHaveLength(2));
    expect(onDone).not.toHaveBeenCalled();
  });
});
