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

  async function toReview(
    sent: unknown[],
    stored: unknown[] = [],
    mode: 'new' | 'recheck' = 'new',
    csv = 'Serial Number,Tipe\nABC1,X1\nABC2,X1\n',
  ) {
    vi.mocked(api).mockImplementation((async (id: string, input: unknown) => {
      if (id === 'serials.saveBatch') {
        sent.push(structuredClone(input));
        if (sent.length === 1) throw new Error('Tidak ada koneksi');
        const { rows } = input as { rows: { clientId: string }[] };
        return { results: rows.map((row) => ({ clientId: row.clientId, result: 'created' })) };
      }
      if (id === 'serials.lookupMany') return { found: stored };
      if (id === 'arrivals.checkSerials') {
        return (input as { items: unknown[] }).items.map(() => ({ ok: true }));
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
    await user.upload(input, new File([csv], 'sn.csv'));
    const next = () => screen.getAllByRole('button', { name: 'Lanjut' })[0] as HTMLElement;
    await vi.waitFor(() => expect(next()).toBeEnabled(), { timeout: 20_000 });
    await user.click(next());
    if (mode === 'recheck') await pickLink(screen, /^Mode/, /Cek Ulang/);
    await pickLink(screen, /Business Unit/, /BU/);
    await pickLink(screen, /Lokasi/, /Gudang/);
    return user;
  }

  const save = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
    const button = () => screen.getAllByRole('button', { name })[0] as HTMLElement;
    await vi.waitFor(() => expect(button()).toBeEnabled(), { timeout: 10_000 });
    await user.click(button());
  };

  test('kirim ulang setelah gagal memakai isi dan clientId yang sama', async () => {
    const sent: unknown[] = [];
    const user = await toReview(sent);
    await save(user, /^Simpan 2 baris/);
    await save(user, /^Coba lagi/);
    await vi.waitFor(() => expect(screen.getAllByText('Tersimpan')).toHaveLength(2));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  }, 60_000);

  const STORED = [
    {
      serial: 'ABC1',
      itemId: 'i1',
      buId: 'b0',
      unitLocationId: 'l0',
      status: 'good',
      hasOpenCase: false,
      recheckBuIds: ['b0', 'b1'],
    },
  ];

  test('Cek Ulang: perbedaan tampil dan Simpan menunggu konfirmasi', async () => {
    const sent: unknown[] = [];
    const user = await toReview(sent, STORED, 'recheck');
    await vi.waitFor(() =>
      expect(screen.getByText('Akan menimpa: Business Unit, Lokasi')).toBeInTheDocument(),
    );
    await save(user, /^Simpan 2 baris/);
    expect(screen.getByText('1 unit akan ditimpa, 1 pindah BU.')).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  }, 60_000);

  test('Catat Baru: serial yang sudah tercatat ditandai dan tidak dikirim', async () => {
    const user = await toReview([], STORED);
    await vi.waitFor(() =>
      expect(screen.getByText('Ditolak: Sudah tercatat; dilewati')).toBeInTheDocument(),
    );
    expect(user).toBeDefined();
    expect(screen.getAllByRole('button', { name: /^Simpan 1 baris/ })[0]).toBeInTheDocument();
  }, 60_000);

  test('hanya 100 baris dirender; baris bermasalah didahulukan', async () => {
    const lines = Array.from({ length: 101 }, (_, i) => (i === 100 ? 'ABC1,X1' : `N${i},X1`));
    const user = await toReview([], STORED, 'new', `Serial Number,Tipe\n${lines.join('\n')}\n`);
    await vi.waitFor(() =>
      expect(screen.getByText('Ditolak: Sudah tercatat; dilewati')).toBeInTheDocument(),
    );
    expect(screen.getByText('100 dari 101 baris ditampilkan')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Muat lebih banyak' }));
    expect(screen.queryByText(/baris ditampilkan/)).not.toBeInTheDocument();
  }, 60_000);

  test('berkas lebih dari 10.000 baris ditolak di langkah 1', async () => {
    const lines = Array.from({ length: 10_001 }, (_, i) => `N${i},X1`);
    await expect(
      toReview([], [], 'new', `Serial Number,Tipe\n${lines.join('\n')}\n`),
    ).rejects.toThrow();
    expect(screen.getByText(/maksimal 10000 per impor/)).toBeInTheDocument();
  }, 60_000);
});
