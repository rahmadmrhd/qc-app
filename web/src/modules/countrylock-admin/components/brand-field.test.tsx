import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

import { BrandField } from './brand-field';

const ROWS = [
  { id: 'b1', name: 'Mikrotik', status: 'active' },
  { id: 'b2', name: 'Ubiquiti', status: 'active' },
  { id: 'b3', name: 'Merk Lain', status: 'active' },
];

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: { query?: string; ids?: string[] }) => {
    if (id !== 'clBrands.options') throw new Error(`api tak terduga: ${id}`);
    const query = (input.query ?? '').toLowerCase();
    const items = ROWS.filter((row) =>
      input.ids ? input.ids.includes(row.id) : row.name.toLowerCase().includes(query),
    );
    return { items, next: null };
  });
});

function Harness({
  initial = null,
  exclude,
  onChange,
}: {
  initial?: string | null;
  exclude?: ReadonlySet<string>;
  onChange?: (id: string | null) => void;
}) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <BrandField
      id="brand"
      label="Merk"
      value={value}
      exclude={exclude as ReadonlySet<string>}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

function renderField(props: Parameters<typeof Harness>[0] = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Harness {...props} />
    </QueryClientProvider>,
  );
}

describe('BrandField', () => {
  test('pilihan Merk datang dari server dan memilih mengembalikan id Merk', async () => {
    const onChange = vi.fn();
    renderField({ onChange });
    await userEvent.click(screen.getByRole('combobox', { name: 'Merk' }));
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Mikrotik',
      'Ubiquiti',
      'Merk Lain',
    ]);
    await userEvent.click(screen.getByRole('option', { name: 'Ubiquiti' }));
    expect(onChange).toHaveBeenLastCalledWith('b2');
    expect(screen.getByRole('combobox', { name: 'Merk' })).toHaveValue('Ubiquiti');
  });

  test('mengetik mencari di server (parameter query), bukan menyaring lokal', async () => {
    renderField();
    await userEvent.type(screen.getByRole('combobox', { name: 'Merk' }), 'lain');
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('clBrands.options', { query: 'lain' }),
    );
    expect(await screen.findByRole('option', { name: /Merk Lain/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Mikrotik' })).toBeNull();
  });

  test('exclude menyembunyikan Merk lain tetapi nilai terpilih tetap tampil', async () => {
    renderField({ initial: 'b1', exclude: new Set(['b1', 'b2']) });
    await userEvent.click(screen.getByRole('combobox', { name: 'Merk' }));
    const names = (await screen.findAllByRole('option')).map((option) => option.textContent);
    expect(names).toContain('Mikrotik');
    expect(names).not.toContain('Ubiquiti');
    expect(names).toContain('Merk Lain');
  });

  test('nama nilai terpilih diresolusi lewat ids walau tak ada di hasil pencarian', async () => {
    renderField({ initial: 'b3' });
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Merk' })).toHaveValue('Merk Lain'),
    );
    expect(apiMock).toHaveBeenCalledWith('clBrands.options', { ids: ['b3'] });
  });
});
