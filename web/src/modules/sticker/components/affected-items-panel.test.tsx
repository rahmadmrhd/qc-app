import type { ItemFilter } from '@shared/item-match';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { AffectedItemsPanel } from './affected-items-panel';

afterEach(() => {
  cleanup();
});

function renderPanel(filter: ItemFilter) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AffectedItemsPanel filter={filter} />
    </QueryClientProvider>,
  );
}

test('filter tanpa baris menulis "Tanpa batasan tipe"', () => {
  renderPanel({ include: [], exclude: [] });
  expect(screen.getByTestId('affected-empty')).toHaveTextContent('Tanpa batasan tipe');
  expect(screen.queryByTestId('affected-incomplete')).toBeNull();
});

test('baris dengan pola belum sah meminta pola dilengkapi, bukan "Tanpa batasan tipe"', () => {
  renderPanel({ include: [{ field: 'model', pattern: '' }], exclude: [] });
  expect(screen.getByTestId('affected-incomplete')).toHaveTextContent('Lengkapi pola');
  expect(screen.queryByTestId('affected-empty')).toBeNull();
  cleanup();
  renderPanel({ include: [], exclude: [{ field: 'model', pattern: '***' }] });
  expect(screen.getByTestId('affected-incomplete')).toBeInTheDocument();
});
