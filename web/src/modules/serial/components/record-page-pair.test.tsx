import type { MeDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { expectLinkValue, pickLink } from '@/test/link-field';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { RecordPage } from './record-page';

const ITEMS = [
  {
    id: 'i1',
    label: 'Cisco C9200',
    buIds: ['b1'],
    buOptions: [{ id: 'b1', code: 'BU1' }],
    proofRequired: false,
    proofMin: 0,
  },
  {
    id: 'i4',
    label: 'Router Pair',
    serialCount: 2,
    buIds: ['b1'],
    buOptions: [{ id: 'b1', code: 'BU1' }],
    proofRequired: false,
    proofMin: 0,
  },
];

let saved: { rows: { serial: string; serial2?: string }[] }[] = [];
let found: { serials: string[] }[] = [];
let lookups: string[][] = [];

beforeEach(() => {
  localStorage.clear();
  saved = [];
  found = [];
  lookups = [];
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.locationOptions') {
      return Promise.resolve({ locations: [{ id: 'l1', code: 'JKT', name: 'Jakarta' }] });
    }
    if (id === 'serials.itemOptions') {
      const ids = input.itemIds as string[] | undefined;
      return Promise.resolve({
        items: ids ? ITEMS.filter((item) => ids.includes(item.id)) : ITEMS,
        nextCursor: null,
      });
    }
    if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
    if (id === 'serials.saveBatch') {
      const rows = input.rows as { clientId: string; serial: string; serial2?: string }[];
      saved.push({ rows });
      return Promise.resolve({
        results: rows.map((row) => ({ clientId: row.clientId, result: 'created', message: '' })),
      });
    }
    if (id === 'serials.lookupMany') {
      lookups.push(input.serials as string[]);
      return Promise.resolve({ found });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
  me = {
    email: 'a@gmail.com',
    name: 'Budi',
    isSuperAdmin: false,
    sharedAccount: false,
    canManageSerialSettings: false,
    permissions: {
      access: 'none',
      item: 'none',
      qrcode: 'none',
      handover: 'none',
      qc: 'none',
      stock: 'none',
      sticker: 'none',
      stickerstock: 'none',
      serial: 'edit',
      serialservice: 'none',
      serialwh: 'none',
      countrylock: 'none',
      dashboard: 'none',
    },
    businessUnits: [],
    locations: [],
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  apiMock.mockReset();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RecordPage />
    </QueryClientProvider>,
  );
}

const scanField = () => screen.getByLabelText('Scan atau tempel serial (satu per baris)');

async function pickDefaults(item: string) {
  await pickLink(screen, 'Item', item);
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  await waitFor(() => expect(scanField()).toBeEnabled());
}

async function scan(text: string) {
  await userEvent.click(scanField());
  await userEvent.paste(text);
  if (!text.includes('\n')) await userEvent.keyboard('{Enter}');
}

test('pilihan cara scan serial pair hanya muncul untuk item berpasangan', async () => {
  renderPage();
  await pickDefaults('Cisco C9200');
  expect(screen.queryByText('Cara scan serial pair')).toBeNull();
  await pickLink(screen, 'Item', 'Router Pair');
  expect(await screen.findByText('Berikutnya: baris baru, SN 1')).toBeInTheDocument();
});

test('item berpasangan: scan berurutan mengisi SN 1 lalu SN 2; unit tak lengkap menahan Simpan; kirim serial2', async () => {
  renderPage();
  await pickDefaults('Router Pair');
  await scan('a1');
  expect(await screen.findByLabelText('SN 1 baris 1')).toHaveValue('A1');
  expect(screen.getByLabelText('SN 2 baris 1')).toHaveValue('');
  expect(screen.getByText('Berikutnya: baris 1, SN 2 · 1 unit belum lengkap')).toBeInTheDocument();
  const save = screen.getByRole('button', { name: /^Simpan 1 serial/ });
  expect(save).toBeDisabled();
  await scan('b1');
  await waitFor(() => expect(screen.getByLabelText('SN 2 baris 1')).toHaveValue('B1'));
  await waitFor(() => expect(save).toBeEnabled());
  await userEvent.click(save);
  const dialog = await screen.findByRole('alertdialog');
  await userEvent.click(
    within(dialog).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.rows[0]).toMatchObject({ serial: 'A1', serial2: 'B1' });
});

test('pencarian serial yang sudah tercatat membawa kedua nomor unit ke server', async () => {
  renderPage();
  await pickDefaults('Router Pair');
  await scan('a1');
  await scan('b1');
  await waitFor(() => expect(lookups.flat()).toEqual(expect.arrayContaining(['A1', 'B1'])));
});

test('nomor yang sudah dipakai di slot lain ditolak sebagai duplikat', async () => {
  renderPage();
  await pickDefaults('Router Pair');
  await scan('a1');
  await scan('b1');
  await scan('b1');
  expect(await screen.findByText(/duplikat dilewati/)).toBeInTheDocument();
  expect(screen.queryByLabelText('SN 1 baris 2')).toBeNull();
});
