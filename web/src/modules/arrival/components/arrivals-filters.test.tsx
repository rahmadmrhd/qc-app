import { render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { ArrivalsFilters } from './arrivals-filters';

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
});
