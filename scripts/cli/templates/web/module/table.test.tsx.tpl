import type { {{dto}} } from '{{typesModule}}';
@@status: import { screen, within } from '@testing-library/react';
@@nostatus: import { screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';
import { {{pascal}}Table } from './{{kebab}}-table';

// Sesuaikan isi dengan {{dto}} di shared/contract.ts.
const row = (patch: Partial<{{dto}}> = {}): {{dto}} => ({
  id: 'x1',
  name: 'Contoh Satu',
@@status:   status: 'active',
  createdAt: '2026-12-03T01:00:00.000Z',
  updatedAt: '2026-12-03T01:00:00.000Z',
  ...patch,
});

let media: ReturnType<typeof mockMatchMedia>;
beforeEach(() => {
  media = mockMatchMedia(true);
});
afterEach(() => media.restore());

@@status: test('nama menaut ke View dan status tampil', async () => {
@@status:   await renderInRouter(
@@status:     <{{pascal}}Table rows={[row(), row({ id: 'x2', name: 'Contoh Dua', status: 'inactive' })]} />,
@@status:   );
@@nostatus: test('nama menaut ke View', async () => {
@@nostatus:   await renderInRouter(<{{pascal}}Table rows={[row()]} />);
  expect(screen.getByRole('link', { name: 'Contoh Satu' })).toHaveAttribute(
    'href',
    '/{{kebab}}/x1',
  );
@@status:   expect(
@@status:     within(screen.getByRole('row', { name: /Contoh Satu/ })).getByText('Aktif'),
@@status:   ).toBeInTheDocument();
@@status:   expect(
@@status:     within(screen.getByRole('row', { name: /Contoh Dua/ })).getByText('Nonaktif'),
@@status:   ).toBeInTheDocument();
});

test('daftar kosong menampilkan keterangan kosong', async () => {
  await renderInRouter(<{{pascal}}Table rows={[]} />);
  expect(screen.getByText('Belum ada {{label}}.')).toBeInTheDocument();
});
