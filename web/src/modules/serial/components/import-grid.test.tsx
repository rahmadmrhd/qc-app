import { fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { expect, test, vi } from 'vitest';
import ImportGrid from './import-grid';

// Grid asli tidak berjalan di jsdom; yang diuji hanya penanganan Enter di pembungkusnya.
vi.mock('@revolist/react-datagrid', () => ({
  RevoGrid: () => (
    <>
      <div data-testid="sel" />
      <input aria-label="editor" />
      {createElement('revogr-edit', null, <input aria-label="editor terbuka" />)}
    </>
  ),
  Template: () => () => null,
}));

test('Enter dicegah hanya di isian: di sel terfokus grid memakainya untuk membuka editor', () => {
  const noop = () => {};
  render(
    <ImportGrid
      columns={[]}
      rows={[]}
      onEdit={noop}
      onRole={noop}
      onToggleIgnore={noop}
      onAsIs={noop}
    />,
  );
  // `fireEvent` mengembalikan false bila `preventDefault` dipanggil.
  expect(fireEvent.keyDown(screen.getByTestId('sel'), { key: 'Enter' })).toBe(true);
  expect(fireEvent.keyDown(screen.getByLabelText('editor'), { key: 'Enter' })).toBe(false);
});

test('menekan di luar editor yang terbuka menyimpannya lebih dulu', () => {
  const noop = () => {};
  render(
    <ImportGrid
      columns={[]}
      rows={[]}
      onEdit={noop}
      onRole={noop}
      onToggleIgnore={noop}
      onAsIs={noop}
    />,
  );
  const keys: string[] = [];
  const input = screen.getByLabelText('editor terbuka');
  input.addEventListener('keydown', (event) => keys.push(event.key));
  fireEvent.pointerDown(input);
  expect(keys).toEqual([]);
  fireEvent.pointerDown(document.body);
  // Tab menyimpan tanpa memindahkan fokus, jadi tabel tidak meloncat sebelum klik sampai.
  expect(keys).toEqual(['Tab']);
});
