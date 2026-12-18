import type { QcFormDto } from '@shared/contract';
import { screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';
import { QcFormView } from './qc-form-view';

const form: QcFormDto = {
  id: 'f1',
  name: 'Form Router',
  description: 'Cek fisik dan fungsi',
  status: 'inactive',
  version: 2,
  versionId: 'v2',
  fields: [
    { key: 'a', type: 'section', label: 'Fisik', help: '', required: false, unit: '', options: [] },
    {
      key: 'b',
      type: 'select',
      label: 'Warna',
      help: '',
      required: true,
      unit: '',
      options: ['Merah', 'Biru'],
    },
  ],
  items: [{ id: 'i1', label: 'PBE M5-400' }],
  resultCount: 4,
  createdAt: '2026-12-18T00:00:00.000Z',
  createdBy: 'a@x.com',
  updatedAt: '2026-12-18T00:00:00.000Z',
  updatedBy: 'a@x.com',
};

let media: ReturnType<typeof mockMatchMedia> | undefined;
afterEach(() => {
  media?.restore();
  media = undefined;
});

test('menampilkan ringkasan, tabel isian, dan Tipe terhubung dengan tautan', async () => {
  media = mockMatchMedia(true);
  await renderInRouter(
    <QcFormView
      form={form}
      canEdit
      canManage
      canOpenItem
      onBack={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onToggleStatus={vi.fn()}
    />,
  );
  expect(screen.getByRole('heading', { name: 'Form Router' })).toBeInTheDocument();
  expect(screen.getByText('Cek fisik dan fungsi')).toBeInTheDocument();
  expect(screen.getByText('Merah, Biru')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'PBE M5-400' })).toHaveAttribute('href', '/item/i1');
});

test('hanya qcform: view: tidak ada Ubah, Aktifkan, atau Hapus', async () => {
  media = mockMatchMedia(true);
  await renderInRouter(<QcFormView form={form} onBack={vi.fn()} />);
  expect(screen.queryByRole('button', { name: /Ubah|Aktifkan|Hapus/ })).toBeNull();
});

test('form tidak ada: pesan tidak ditemukan', async () => {
  await renderInRouter(<QcFormView form={undefined} onBack={vi.fn()} />);
  expect(screen.getByText('Form QC tidak ditemukan')).toBeInTheDocument();
});
