import type { QcFormDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { STALE_SAVE_MESSAGE } from '@/modules/sticker/lib/stale';
import { pickLink, pickSelect } from '@/test/link-field';
import { qcFormKeys } from '../keys';
import { QcFormPage } from './qc-form-page';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const saved: QcFormDto = {
  id: 'f-new',
  name: 'Form Router',
  description: '',
  status: 'active',
  version: 1,
  versionId: 'v1',
  fields: [],
  items: [{ id: 'i1', label: 'PBE M5-400' }],
  resultCount: 0,
  createdAt: '2026-12-18T00:00:00.000Z',
  createdBy: 'a@x.com',
  updatedAt: '2026-12-18T00:00:00.000Z',
  updatedBy: 'a@x.com',
};

let client: QueryClient;

function mount(form?: QcFormDto) {
  const props = { onDone: vi.fn(), onCancel: vi.fn() };
  render(
    <QueryClientProvider client={client}>
      <QcFormPage form={form} {...props} />
    </QueryClientProvider>,
  );
  return props;
}

function respond(saveResult: () => Promise<unknown> = () => Promise.resolve(saved)) {
  apiMock.mockImplementation((id: string) => {
    if (id === 'qcForms.itemOptions')
      return Promise.resolve({
        items: [
          { id: 'i1', label: 'PBE M5-400', qcFormId: '', qcFormName: '' },
          { id: 'i2', label: 'PBE M6-500', qcFormId: 'other', qcFormName: 'Form Lama' },
        ],
        nextCursor: null,
      });
    if (id === 'qcForms.save') return saveResult();
    return Promise.reject(new Error(`tak terduga: ${id}`));
  });
}

beforeEach(() => {
  apiMock.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

test('tambah isian pilihan tunggal + opsi, pilih Tipe, simpan mengirim fields berurut dan itemIds', async () => {
  respond();
  const props = mount();
  await userEvent.type(screen.getByLabelText('Nama form'), 'Form Router');
  await userEvent.click(screen.getByRole('tab', { name: 'Isian' }));
  await pickSelect(screen, 'Jenis isian baru', 'Pilihan tunggal');
  await userEvent.click(screen.getByRole('button', { name: 'Tambah isian' }));
  await userEvent.type(screen.getByLabelText('Label'), 'Warna');
  await userEvent.click(screen.getByRole('button', { name: 'Tambah pilihan' }));
  // Isian kedua: teks, lalu dinaikkan ke atas lewat tombol keyboard.
  await pickSelect(screen, 'Jenis isian baru', 'Teks pendek');
  await userEvent.click(screen.getByRole('button', { name: 'Tambah isian' }));
  await userEvent.type(screen.getByLabelText('Label'), 'Seri');
  await userEvent.click(screen.getByRole('button', { name: 'Naikkan Seri' }));
  await userEvent.click(screen.getByRole('tab', { name: 'Tipe' }));
  await pickLink(screen, 'Tipe yang memakai form ini', /PBE M5-400/);
  await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
  await waitFor(() => expect(props.onDone).toHaveBeenCalledWith('f-new'));
  const call = apiMock.mock.calls.find(([id]) => id === 'qcForms.save');
  const input = call?.[1];
  expect(input.name).toBe('Form Router');
  expect(input.itemIds).toEqual(['i1']);
  expect(input.fields.map((f: { label: string }) => f.label)).toEqual(['Seri', 'Warna']);
  expect(input.fields[1]).toMatchObject({ type: 'select', options: ['Pilihan 1', 'Pilihan 2'] });
  expect(input).not.toHaveProperty('id');
  expect(client.getQueryData(qcFormKeys.one('f-new'))).toEqual(saved);
});

test('Tipe milik form lain menampilkan peringatan pemindahan', async () => {
  respond();
  mount();
  await userEvent.click(screen.getByRole('tab', { name: 'Tipe' }));
  await pickLink(screen, 'Tipe yang memakai form ini', /PBE M6-500/);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Form Lama');
  expect(alert).toHaveTextContent('akan dipindahkan ke form ini');
});

test('validasi gagal menahan simpan dan menandai tab Isian', async () => {
  respond();
  mount();
  await userEvent.type(screen.getByLabelText('Nama form'), 'Form');
  await userEvent.click(screen.getByRole('tab', { name: 'Isian' }));
  await userEvent.click(screen.getByRole('button', { name: 'Tambah isian' }));
  // Label isian kosong: validateQcFields gagal.
  await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
  expect(apiMock).not.toHaveBeenCalledWith('qcForms.save', expect.anything());
  const tab = screen.getByRole('tab', { name: /Isian/ });
  expect(within(tab).getByText('', { selector: '[data-slot="tab-error-dot"]' })).toBeTruthy();
  expect(await screen.findByText(/label wajib diisi/)).toBeInTheDocument();
});

test('nama kosong menahan simpan dan menandai tab Umum', async () => {
  respond();
  mount();
  await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
  expect(apiMock).not.toHaveBeenCalledWith('qcForms.save', expect.anything());
  expect(await screen.findByText('Nama form wajib diisi')).toBeInTheDocument();
});

test('ubah form: kirim id + expectedUpdatedAt; 412 menampilkan pesan versi usang', async () => {
  respond(() =>
    Promise.reject(new ApiError('CONFLICT', 'Data usang', 'r', undefined, { status: 412 })),
  );
  const props = mount(saved);
  await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
  expect(await screen.findByText(STALE_SAVE_MESSAGE)).toBeInTheDocument();
  expect(props.onDone).not.toHaveBeenCalled();
  expect(apiMock).toHaveBeenCalledWith(
    'qcForms.save',
    expect.objectContaining({ id: 'f-new', expectedUpdatedAt: saved.updatedAt, itemIds: ['i1'] }),
  );
});

test('pratinjau memuat isian hanya-lihat', async () => {
  respond();
  mount({
    ...saved,
    fields: [
      {
        key: 'a',
        type: 'text',
        label: 'Catatan visual',
        help: '',
        required: false,
        unit: '',
        options: [],
      },
    ],
  });
  await userEvent.click(screen.getByRole('tab', { name: 'Pratinjau' }));
  expect(screen.getByLabelText('Catatan visual')).toBeDisabled();
});
