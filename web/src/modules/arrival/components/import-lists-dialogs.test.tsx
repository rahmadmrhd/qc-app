import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { ImportSerialsDialog } from './import-lists-dialogs';

const rows = Array.from({ length: 120 }, (_, i) => ({
  serial: `SN${String(i).padStart(4, '0')}`,
  sku: i % 2 === 0 ? 'U-A' : 'U-B',
  cartonId: `C${i}`,
}));

describe('ImportSerialsDialog', () => {
  test('menampilkan 100 baris pertama, "Tampilkan lagi", dan pencarian serial', async () => {
    render(<ImportSerialsDialog open onOpenChange={vi.fn()} rows={rows} />);
    expect(screen.getByText('SN0000')).toBeInTheDocument();
    expect(screen.queryByText('SN0100')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Tampilkan 20 lagi/ }));
    expect(screen.getByText('SN0100')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Cari serial, SKU, atau Carton ID'), 'sn0007');
    expect(screen.getByText('SN0007')).toBeInTheDocument();
    expect(screen.queryByText('SN0000')).toBeNull();
  });
});
