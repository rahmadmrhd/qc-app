import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as baseRender, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { ArrivalsFilters } from './arrivals-filters';

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: vi.fn(async () => ({ items: [], nextCursor: null })),
}));

const render = (ui: React.ReactElement) =>
  baseRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

describe('ArrivalsFilters', () => {
  test('placeholder pencarian menyebut nomor entry, No PO, atau nama Brand (bukan serial)', () => {
    render(
      <ArrivalsFilters
        search={{}}
        onChange={vi.fn()}
        businessUnits={[{ id: 'bu-a', code: 'UNF', name: 'Ubiquiti' }]}
        canEdit={false}
      />,
    );

    const input = screen.getByLabelText('Cari Barang Masuk');
    expect(input).toHaveAttribute('placeholder', 'Cari nomor entry, No PO, atau nama Brand');
  });

  test('switch tampilan Per Serial / Per Kode Barang Masuk terlihat dan memanggil onChange', async () => {
    const onChange = vi.fn();
    render(
      <ArrivalsFilters
        search={{}}
        onChange={onChange}
        businessUnits={[{ id: 'bu-a', code: 'UNF', name: 'Ubiquiti' }]}
        canEdit={false}
      />,
    );
    expect(screen.getByRole('tab', { name: 'Per Kode Barang Masuk' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Per Serial' }));
    expect(onChange).toHaveBeenCalledWith({ view: 'serial', status: undefined });
  });

  test('tampilan Per Serial menampilkan pengaturan urutan grup bersarang', async () => {
    const onChange = vi.fn();
    render(
      <ArrivalsFilters
        search={{ view: 'serial' }}
        onChange={onChange}
        businessUnits={[]}
        canEdit={false}
      />,
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Tipe → Kode BM' }));
    expect(onChange).toHaveBeenCalledWith({ groupBy: 'item-entry' });
  });
});
