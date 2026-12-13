import type { {{dto}} } from '{{typesModule}}';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { renderInRouter } from '@/test/render-in-router';
import { {{pascal}}View } from './{{kebab}}-view';

// Sesuaikan isi dengan {{dto}} di shared/contract.ts.
const {{camel}}: {{dto}} = {
  id: 'x1',
  name: 'Contoh Satu',
@@status:   status: 'active',
  createdAt: '2026-12-03T01:00:00.000Z',
  updatedAt: '2026-12-03T01:00:00.000Z',
};

test('judul memuat nama dan aksi Ubah memanggil onEdit', async () => {
  const onEdit = vi.fn();
  await renderInRouter(
    <{{pascal}}View {{camel}}={{{camel}}} canEdit onBack={vi.fn()} onEdit={onEdit} />,
  );
  expect(screen.getByRole('heading', { level: 1, name: 'Contoh Satu' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Ubah' }));
  expect(onEdit).toHaveBeenCalled();
});

test('tanpa hak ubah: tidak ada tombol Ubah', async () => {
  await renderInRouter(<{{pascal}}View {{camel}}={{{camel}}} onBack={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Ubah' })).toBeNull();
});

test('{{label}} tidak ada: pesan tidak ditemukan dan tombol kembali', async () => {
  const onBack = vi.fn();
  await renderInRouter(<{{pascal}}View {{camel}}={undefined} onBack={onBack} />);
  expect(screen.getByRole('heading', { name: '{{Label}} tidak ditemukan' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Kembali ke daftar {{label}}' }));
  expect(onBack).toHaveBeenCalled();
});
