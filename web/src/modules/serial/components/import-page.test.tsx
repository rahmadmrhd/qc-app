import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { api } from '@/lib/api';
import { meQueryKey } from '@/modules/auth/queries';
import { pickLink } from '@/test/link-field';
import { SerialImportPage } from './import-page';

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: vi.fn(async () => ({ businessUnits: [] })),
}));
vi.mock('@tanstack/react-router', async () => ({
  ...(await vi.importActual<object>('@tanstack/react-router')),
  useBlocker: vi.fn(),
}));
vi.mock('@/hooks/use-stack-navigation', () => ({
  useStackNavigation: () => ({ push: vi.fn(), replace: vi.fn(), pop: vi.fn() }),
}));

describe('SerialImportPage', () => {
  test('langkah 1: sumber Excel dan Google Spreadsheet saja, Lanjut tertahan sebelum ada berkas', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SerialImportPage />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: /Pilih file/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Atau tautan Google Spreadsheet')).toBeInTheDocument();
    expect(screen.queryByText(/qcsn/i)).not.toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: 'Lanjut' })) {
      expect(button).toBeDisabled();
    }
  });

  test('kirim ulang setelah gagal memakai isi dan clientId yang sama', async () => {
    const sent: unknown[] = [];
    vi.mocked(api).mockImplementation((async (id: string, input: unknown) => {
      if (id === 'serials.saveBatch') {
        sent.push(structuredClone(input));
        if (sent.length === 1) throw new Error('Tidak ada koneksi');
        const { rows } = input as { rows: { clientId: string }[] };
        return { results: rows.map((row) => ({ clientId: row.clientId, result: 'created' })) };
      }
      if (id === 'serials.itemOptions') {
        return { items: [{ id: 'i1', label: 'X1', model: 'X1', proofRequired: false }] };
      }
      return {
        businessUnits: [{ id: 'b1', code: 'BU', name: 'Satu' }],
        locations: [{ id: 'l1', code: 'L1', name: 'Gudang' }],
      };
    }) as typeof api);
    const user = userEvent.setup();
    const client = new QueryClient();
    client.setQueryData(meQueryKey, {
      email: 'a@b.c',
      permissions: { serial: 'edit' },
      locations: [],
      businessUnits: [],
    });
    const { container } = render(
      <QueryClientProvider client={client}>
        <SerialImportPage />
      </QueryClientProvider>,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(['Serial Number,Tipe\nABC1,X1\nABC2,X1\n'], 'sn.csv'));
    const next = () => screen.getAllByRole('button', { name: 'Lanjut' })[0] as HTMLElement;
    await vi.waitFor(() => expect(next()).toBeEnabled(), { timeout: 20_000 });
    await user.click(next());
    await pickLink(screen, /Business Unit/, /BU/);
    await pickLink(screen, /Lokasi/, /Gudang/);
    const save = async (name: RegExp) => {
      const button = () => screen.getAllByRole('button', { name })[0] as HTMLElement;
      await vi.waitFor(() => expect(button()).toBeEnabled(), { timeout: 10_000 });
      await user.click(button());
    };
    await save(/^Simpan 2 baris/);
    await save(/^Coba lagi/);
    await vi.waitFor(() => expect(screen.getAllByText('Tersimpan')).toHaveLength(2));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  }, 60_000);
});
