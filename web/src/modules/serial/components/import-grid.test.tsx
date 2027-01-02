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
  const leaked: string[] = [];
  const outside = (event: KeyboardEvent) => leaked.push(event.key);
  document.addEventListener('keydown', outside);
  fireEvent.pointerDown(input);
  expect(keys).toEqual([]);
  fireEvent.pointerDown(document.body);
  expect(keys).toEqual(['Tab']);
  // Pendengar RevoGrid di document memindahkan fokus pada Tab, jadi tabel meloncat sebelum klik sampai.
  expect(leaked).toEqual([]);
  document.removeEventListener('keydown', outside);
});
