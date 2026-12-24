import type { MeDto, QcFormSummaryDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { makeMe } from '@/test/make-me';
import { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('sonner', () => ({ toast: toastMock }));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { QcFormsPage } from './qc-forms-page';

let media: ReturnType<typeof mockMatchMedia>;

const formSummary = (over: Partial<QcFormSummaryDto>): QcFormSummaryDto => ({
  id: 'f1',
  name: 'Form Satu',
  status: 'inactive',
  version: 1,
  fieldCount: 3,
  itemCount: 2,
  resultCount: 0,
  updatedAt: '2026-12-18T03:00:00.000Z',
  ...over,
});

beforeEach(() => {
  media = mockMatchMedia(true);
  apiMock.mockReset();
  toastMock.success.mockReset();
  toastMock.warning.mockReset();
  toastMock.error.mockReset();
  me = makeMe({ permissions: { qcform: 'manage' } });
});

afterEach(() => {
  media.restore();
  vi.restoreAllMocks();
});

async function renderPage(status: 'all' | 'active' | 'inactive' | 'deleted' = 'all') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await renderInRouter(
    <QueryClientProvider client={client}>
      <QcFormsPage
        query=""
        status={status}
        onQueryChange={vi.fn()}
        onStatusChange={vi.fn()}
        onClearFilters={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

test('G14(b): hapus massal form Nonaktif lewat BulkBar + ConfirmDeleteDialog memanggil qcForms.remove berurutan per id', async () => {
  const forms = [
    formSummary({ id: 'f1', name: 'Form Nonaktif 1', status: 'inactive', itemCount: 2 }),
    formSummary({ id: 'f2', name: 'Form Nonaktif 2', status: 'inactive', itemCount: 3 }),
    formSummary({ id: 'f3', name: 'Form Aktif', status: 'active', itemCount: 1 }),
  ];
  const removed: string[] = [];
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'qcForms.list') return Promise.resolve({ items: forms, nextCursor: null });
    if (id === 'qcForms.remove') {
      removed.push(String(input.id));
      return Promise.resolve({ id: String(input.id) });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  await renderPage('all');
  await screen.findByText('Form Nonaktif 1');
  // Form Aktif tidak bisa dihapus massal; form Nonaktif bisa dicentang.
  expect(screen.queryByRole('checkbox', { name: 'Pilih Form Aktif' })).toBeNull();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih Form Nonaktif 1' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih Form Nonaktif 2' }));

  const bar = await screen.findByRole('region', { name: 'Aksi massal' });
  await userEvent.click(within(bar).getByRole('button', { name: 'Hapus' }));

  const dialog = await screen.findByRole('alertdialog');
  expect(dialog).toHaveTextContent('Hapus 2 Template Form QC');
  expect(dialog).toHaveTextContent('Dipakai 5 Tipe');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Hapus' }));

  await waitFor(() => expect(removed).toEqual(['f1', 'f2']));
  expect(toastMock.success).toHaveBeenCalledWith('2 Template Form QC dihapus', expect.anything());
});

test('G14(b): hapus massal gagal sebagian melaporkan batchSummary sebagian dan memuat ulang', async () => {
  const forms = [
    formSummary({ id: 'f1', name: 'Form 1', status: 'inactive', itemCount: 0 }),
    formSummary({ id: 'f2', name: 'Form 2', status: 'inactive', itemCount: 0 }),
  ];
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'qcForms.list') return Promise.resolve({ items: forms, nextCursor: null });
    if (id === 'qcForms.remove') {
      if (input.id === 'f1') return Promise.resolve({ id: 'f1' });
      return Promise.reject(new Error('Gagal jaringan'));
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  await renderPage('all');
  await screen.findByText('Form 1');
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih Form 1' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih Form 2' }));
  const bar = await screen.findByRole('region', { name: 'Aksi massal' });
  await userEvent.click(within(bar).getByRole('button', { name: 'Hapus' }));
  const dialog = await screen.findByRole('alertdialog');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Hapus' }));

  await waitFor(() => expect(toastMock.warning).toHaveBeenCalled());
  expect(toastMock.warning.mock.calls[0]?.[0]).toContain('1 dari 2 berhasil');
});

test('G14(b): tampilan Terhapus memulihkan massal lewat BulkBar dan qcForms.restore per id', async () => {
  const deletedForms = [
    formSummary({
      id: 'f1',
      name: 'Form Lama 1',
      deleted: { deletedAt: '2026-12-18T01:00:00.000Z', deletedBy: 'a@x.com' },
    }),
    formSummary({
      id: 'f2',
      name: 'Form Lama 2',
      deleted: { deletedAt: '2026-12-18T01:00:00.000Z', deletedBy: 'a@x.com' },
    }),
  ];
  const restored: string[] = [];
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'qcForms.list') return Promise.resolve({ items: deletedForms, nextCursor: null });
    if (id === 'qcForms.restore') {
      restored.push(String(input.id));
      return Promise.resolve({
        id: String(input.id),
        name: 'Form',
        description: '',
        status: 'inactive',
        version: 1,
        versionId: 'v1',
        fields: [],
        items: [],
        resultCount: 0,
        createdAt: '',
        createdBy: '',
        updatedAt: '',
        updatedBy: '',
      });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  await renderPage('deleted');
  await screen.findByText('Form Lama 1');
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih Form Lama 1' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih Form Lama 2' }));
  const bar = await screen.findByRole('region', { name: 'Aksi massal' });
  expect(within(bar).queryByRole('button', { name: 'Hapus' })).toBeNull();
  await userEvent.click(within(bar).getByRole('button', { name: 'Pulihkan' }));

  await waitFor(() => expect(restored).toEqual(['f1', 'f2']));
  expect(toastMock.success).toHaveBeenCalledWith('2 Template Form QC dipulihkan');
});

test('G14(b): pengguna qcform: edit tanpa manage tidak melihat checkbox atau BulkBar', async () => {
  me = makeMe({ permissions: { qcform: 'edit' } });
  apiMock.mockImplementation((id: string) => {
    if (id === 'qcForms.list') {
      return Promise.resolve({
        items: [formSummary({ id: 'f1', name: 'Form Nonaktif', status: 'inactive' })],
        nextCursor: null,
      });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  await renderPage('all');
  await screen.findByText('Form Nonaktif');
  expect(screen.queryByRole('checkbox', { name: /Pilih Form Nonaktif/ })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Aksi massal' })).toBeNull();
});
