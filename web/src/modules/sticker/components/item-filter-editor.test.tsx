import type { ItemFilter } from '@shared/item-match';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, expect, test } from 'vitest';
import { EMPTY_ITEM_FILTER, filterIssues } from '../lib/item-filter';
import { ItemFilterEditor } from './item-filter-editor';

afterEach(() => {
  cleanup();
});

let latest: ItemFilter = EMPTY_ITEM_FILTER;

function Harness({ initial = EMPTY_ITEM_FILTER }: { initial?: ItemFilter }) {
  const [value, setValue] = useState(initial);
  latest = value;
  return <ItemFilterEditor value={value} onChange={setValue} issues={filterIssues(value)} />;
}

test('menambah kondisi sertakan dan kecualikan, mengisi pola, lalu menghapusnya', async () => {
  render(<Harness />);
  const [addInclude, addExclude] = screen.getAllByRole('button', { name: /Tambah kondisi/ });
  await userEvent.click(addInclude as HTMLElement);
  await userEvent.click(addExclude as HTMLElement);
  await userEvent.type(screen.getByLabelText('Pola kondisi Hanya tipe berikut 1'), 'U-POE*');
  await userEvent.type(screen.getByLabelText('Pola kondisi Kecualikan tipe berikut 1'), 'U-POE+');
  expect(latest).toEqual({
    include: [{ field: 'model', pattern: 'U-POE*' }],
    exclude: [{ field: 'model', pattern: 'U-POE+' }],
  });
  await userEvent.click(screen.getByRole('button', { name: 'Hapus kondisi Hanya tipe berikut 1' }));
  expect(latest.include).toEqual([]);
  expect(latest.exclude).toHaveLength(1);
});

test('pola tanpa huruf atau angka menampilkan galat pada barisnya', () => {
  render(<Harness initial={{ include: [{ field: 'model', pattern: '***' }], exclude: [] }} />);
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(screen.getByLabelText('Pola kondisi Hanya tipe berikut 1')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
});
