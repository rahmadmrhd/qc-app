import type { QcFormDto } from '@shared/contract';
import { screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';
import { toQcFormSummary } from '../queries';
import { QcFormView, qcFormDeleteUsage } from './qc-form-view';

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

test('isian di bawah section diberi indentasi, section sendiri tidak', async () => {
  media = mockMatchMedia(true);
  await renderInRouter(<QcFormView form={form} onBack={vi.fn()} />);
  const indented = screen.getByText('Warna').closest('div');
  const section = screen.getByText('Fisik').closest('div');
  expect(indented?.className).toContain('ml-5');
  expect(section?.className ?? '').not.toContain('ml-5');
});

test('hanya qcform: view: tidak ada Ubah, Aktifkan, atau Hapus', async () => {
  media = mockMatchMedia(true);
  await renderInRouter(<QcFormView form={form} onBack={vi.fn()} />);
  expect(screen.queryByRole('button', { name: /Ubah|Aktifkan|Hapus/ })).toBeNull();
});

test('form tidak ada: pesan tidak ditemukan', async () => {
  await renderInRouter(<QcFormView form={undefined} onBack={vi.fn()} />);
  expect(screen.getByText('Template Form QC tidak ditemukan')).toBeInTheDocument();
});

test('G14(f): teks konfirmasi hapus dan ringkasan memakai form.itemCount (semua Tipe hidup), bukan hanya form.items.length', () => {
  // Pembaca hanya melihat 1 Tipe di BU-nya, tetapi total Tipe hidup tertaut = 4.
  const partialVisible: QcFormDto = { ...form, itemCount: 4 };
  expect(qcFormDeleteUsage(partialVisible)).toBe(
    'Dipakai 4 Tipe; Tipe itu akan dilepas dari form ini',
  );
  expect(toQcFormSummary(partialVisible).itemCount).toBe(4);
  // Item di luar BU semua (items kosong) tetapi itemCount > 0 tetap memperingatkan.
  expect(qcFormDeleteUsage({ ...form, items: [], itemCount: 2 })).toBe(
    'Dipakai 2 Tipe; Tipe itu akan dilepas dari form ini',
  );
  // Tanpa itemCount (server lama): jatuh ke items.length.
  expect(qcFormDeleteUsage({ ...form, itemCount: undefined })).toBe(
    'Dipakai 1 Tipe; Tipe itu akan dilepas dari form ini',
  );
  expect(qcFormDeleteUsage({ ...form, items: [], itemCount: 0 })).toBeUndefined();
});
