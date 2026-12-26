import type { QcFormDto } from '@shared/contract';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '@/lib/api';
import { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';
import { toQcFormSummary } from '../queries';
import { QcFormView, qcFormDeleteUsage } from './qc-form-view';

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  api: vi.fn(),
}));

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

/** Panel samping memuat log aktivitas; hanya `qcForms.*` yang diisi tiap tes. */
function mockApi(handler: (id: string) => unknown = () => undefined) {
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(
    async (id) =>
      (id === 'activity.list' ? { entries: [], nextCursor: null } : handler(id)) as never,
  );
}
beforeEach(() => mockApi());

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

test('tab Pratinjau: isian dapat dicoba tanpa memanggil server', async () => {
  media = mockMatchMedia(true);
  const user = userEvent.setup();
  await renderInRouter(<QcFormView form={form} onBack={vi.fn()} />);
  await user.click(screen.getByRole('tab', { name: 'Pratinjau' }));
  expect(screen.getByRole('combobox', { name: /Warna/ })).toBeEnabled();
  expect(screen.getByText(/tidak disimpan/)).toBeInTheDocument();
  expect(api).not.toHaveBeenCalledWith(expect.stringMatching(/^qcForms/), expect.anything());
});

test('tab Versi: membandingkan dan mengembalikan isian lama sebagai versi baru', async () => {
  media = mockMatchMedia(true);
  const user = userEvent.setup();
  const old = { id: 'v1', version: 1, createdAt: form.createdAt, createdBy: 'a@x.com' };
  const oldFields = [{ ...form.fields[1], label: 'Warna lama' }] as QcFormDto['fields'];
  mockApi((id) => {
    if (id === 'qcForms.versions') {
      return {
        versions: [
          { ...old, id: 'v2', version: 2, fields: form.fields },
          { ...old, fields: oldFields },
        ],
        nextBefore: null,
      };
    }
    return { ...form, version: 3, versionId: 'v3', fields: oldFields };
  });
  await renderInRouter(<QcFormView form={form} canEdit onBack={vi.fn()} />);
  await user.click(screen.getByRole('tab', { name: 'Versi' }));
  const diff = await screen.findByRole('list', { name: 'Perbedaan v1 ke v2' });
  expect(within(diff).getByText('Diubah')).toBeInTheDocument();
  expect(within(diff).getByText('Warna lama')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Kembalikan v1' }));
  const dialog = await screen.findByRole('alertdialog');
  await user.click(within(dialog).getByRole('button', { name: 'Kembalikan' }));
  expect(api).toHaveBeenCalledWith('qcForms.save', {
    id: 'f1',
    expectedUpdatedAt: form.updatedAt,
    name: form.name,
    description: form.description,
    fields: oldFields,
    itemIds: ['i1'],
  });
});

test('tab Versi: pembaca saja tidak melihat Kembalikan', async () => {
  media = mockMatchMedia(true);
  const user = userEvent.setup();
  const base = { fields: form.fields, createdAt: form.createdAt, createdBy: 'a@x.com' };
  mockApi(() => ({
    versions: [
      { ...base, id: 'v2', version: 2 },
      { ...base, id: 'v1', version: 1 },
    ],
    nextBefore: null,
  }));
  await renderInRouter(<QcFormView form={form} onBack={vi.fn()} />);
  await user.click(screen.getByRole('tab', { name: 'Versi' }));
  expect(await screen.findByText('Isian kedua versi ini sama.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Kembalikan/ })).toBeNull();
});
