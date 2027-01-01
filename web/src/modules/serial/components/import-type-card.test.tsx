import type { SerialTypeCheckDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { meQueryKey } from '@/modules/auth/queries';
import { ImportTypeCard, type TypeRow } from './import-type-card';

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: vi.fn(async () => ({ items: [] })),
}));

const item = (
  id: string,
  label: string,
  canRename = true,
): SerialTypeCheckDto['items'][number] => ({
  itemId: id,
  label,
  model: label,
  serialCount: 1,
  canRename,
});

const row = (patch: Partial<TypeRow> & { key: string }): TypeRow => ({
  text: patch.key,
  count: 1,
  status: 'match',
  item: null,
  suggestions: [],
  canRename: false,
  ignored: false,
  ...patch,
});

function draw(rows: TypeRow[]) {
  const handlers = { onPick: vi.fn(), onIgnore: vi.fn(), onChanged: vi.fn() };
  const client = new QueryClient();
  client.setQueryData(meQueryKey, { permissions: {}, locations: [], businessUnits: [] });
  render(
    <QueryClientProvider client={client}>
      <ImportTypeCard rows={rows} disabled={false} {...handlers} />
    </QueryClientProvider>,
  );
  return handlers;
}

const button = (name: string | RegExp) => screen.queryByRole('button', { name });

describe('ImportTypeCard', () => {
  test('tiap status tampil dengan aksinya', () => {
    draw([
      row({ key: 'A', item: { itemId: 'a', itemLabel: 'Merk A' } }),
      row({
        key: 'B',
        status: 'warn',
        item: { itemId: 'b', itemLabel: 'Merk B' },
        canRename: true,
      }),
      row({ key: 'C', status: 'mapped', item: { itemId: 'c', itemLabel: 'Merk C' } }),
      row({ key: 'D', status: 'missing', suggestions: [item('d', 'Merk D')] }),
      row({ key: 'E', status: 'multi', suggestions: [item('e1', 'Satu E'), item('e2', 'Dua E')] }),
    ]);
    for (const text of [
      'Cocok',
      'Beda penulisan',
      'Dipetakan',
      'Belum ada',
      'Ada di beberapa merk',
    ]) {
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('Merk A')).toBeInTheDocument();
    expect(button('Samakan nama B')).toBeEnabled();
    expect(button('Lepas C')).toBeInTheDocument();
    expect(button('Merk D')).toBeInTheDocument();
    expect(button('Abaikan D')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Tipe untuk "D"' })).toBeInTheDocument();
    expect(button('Satu E')).toBeInTheDocument();
    expect(button('Dua E')).toBeInTheDocument();
    // Baris cocok tidak punya aksi.
    expect(button(/ A$/)).not.toBeInTheDocument();
  });

  test('saran, Lepas, Abaikan, dan batalnya memanggil pemanggil', async () => {
    const user = userEvent.setup();
    const handlers = draw([
      row({ key: 'C', status: 'mapped', item: { itemId: 'c', itemLabel: 'Merk C' } }),
      row({ key: 'D', status: 'missing', suggestions: [item('d', 'Merk D')] }),
      row({ key: 'E', status: 'missing', ignored: true }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Merk D' }));
    expect(handlers.onPick).toHaveBeenLastCalledWith('D', { itemId: 'd', itemLabel: 'Merk D' });
    await user.click(screen.getByRole('button', { name: 'Lepas C' }));
    expect(handlers.onPick).toHaveBeenLastCalledWith('C', null);
    await user.click(screen.getByRole('button', { name: 'Abaikan D' }));
    expect(handlers.onIgnore).toHaveBeenLastCalledWith('D', true);
    await user.click(screen.getByRole('button', { name: 'Batal abaikan E' }));
    expect(handlers.onIgnore).toHaveBeenLastCalledWith('E', false);
    expect(screen.getByText('Diabaikan')).toBeInTheDocument();
  });

  test('Samakan nama nonaktif beralasan bila tidak berhak', () => {
    draw([row({ key: 'B', status: 'warn', item: { itemId: 'b', itemLabel: 'Merk B' } })]);
    expect(button('Samakan nama B')).toBeDisabled();
    expect(screen.getByText('Anda tidak berhak mengubah tipe ini')).toBeInTheDocument();
  });
});
