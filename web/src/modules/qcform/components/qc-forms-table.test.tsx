import type { QcFormSummaryDto } from '@shared/contract';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { renderInRouter } from '@/test/render-in-router';
import { QcFormsTable, type QcFormsTableProps } from './qc-forms-table';

const summary = (over: Partial<QcFormSummaryDto> = {}): QcFormSummaryDto => ({
  id: 'f1',
  name: 'Form Router',
  status: 'inactive',
  version: 3,
  fieldCount: 5,
  itemCount: 2,
  resultCount: 17,
  updatedAt: '2026-12-18T03:00:00.000Z',
  ...over,
});

async function renderTable(forms: QcFormSummaryDto[], props: Partial<QcFormsTableProps> = {}) {
  const fns = { onEdit: vi.fn(), onDelete: vi.fn(), onRestore: vi.fn() };
  await renderInRouter(<QcFormsTable forms={forms} canEdit canManage {...fns} {...props} />);
  return fns;
}

test('kolom: nama menaut ke View, tipe terhubung, versi, isian, hasil, status', async () => {
  await renderTable([summary()]);
  expect(screen.getByRole('link', { name: 'Form Router' })).toHaveAttribute('href', '/qcform/f1');
  const row = screen.getAllByRole('row')[1] as HTMLElement;
  expect(row).toHaveTextContent('v3');
  expect(row).toHaveTextContent('17');
  expect(row).toHaveTextContent('Nonaktif');
});

test('aksi baris: Ubah dan Hapus (hanya form nonaktif)', async () => {
  const data = summary();
  const { onEdit, onDelete } = await renderTable([data]);
  await userEvent.click(screen.getByRole('button', { name: 'Ubah Form Router' }));
  await userEvent.click(screen.getByRole('button', { name: 'Hapus Form Router' }));
  expect(onEdit).toHaveBeenCalledWith(data);
  expect(onDelete).toHaveBeenCalledWith(data);
});

test('form aktif tak punya aksi Hapus; tanpa hak edit tak ada aksi baris', async () => {
  await renderTable([summary({ status: 'active' })]);
  expect(screen.queryByRole('button', { name: /^Hapus/ })).toBeNull();
  expect(screen.getByRole('button', { name: /^Ubah/ })).toBeInTheDocument();
});

test('tanpa hak: tak ada aksi', async () => {
  await renderTable([summary()], { canEdit: false, canManage: false });
  expect(screen.queryByRole('button', { name: /^(Ubah|Hapus)/ })).toBeNull();
});

test('tampilan Terhapus: hanya Pulihkan', async () => {
  const data = summary({
    deleted: { deletedAt: '2026-12-18T01:00:00.000Z', deletedBy: 'a@x.com' },
  });
  const { onRestore } = await renderTable([data], { deletedView: true });
  expect(screen.queryByRole('button', { name: /^Ubah/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Pulihkan Form Router' }));
  expect(onRestore).toHaveBeenCalledWith(data);
});
