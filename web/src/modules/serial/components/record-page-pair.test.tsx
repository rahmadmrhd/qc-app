import type { MeDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildInjectedRow } from '@/modules/countrylock/lib/injected-row';
import { expectLinkValue, pickLink } from '@/test/link-field';
import { saveDraft } from '../lib/draft-store';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn(), loading: vi.fn() },
}));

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
      arrival: 'none',
      countrylock: 'none',
      dashboard: 'none',
      qcform: 'none',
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
  await pickLink(screen, 'Tipe', item);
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
  await pickLink(screen, 'Tipe', 'Router Pair');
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

function seedCountryLockPair(serial: string) {
  const row = buildInjectedRow(
    {
      serial,
      itemId: 'i4',
      itemLabel: 'Router Pair',
      buId: 'b1',
      buLabel: 'BU1',
      locationId: 'l1',
      locationLabel: 'Jakarta',
      serialCount: 2,
    },
    { clientId: 'cl-row-1', now: new Date('2026-12-14T03:00:00.000Z') },
  );
  saveDraft('a@gmail.com', [row]);
}

test('baris pair hasil Country Lock: scan hanya mengisi SN 2; SN 1 tetap terkunci dan tak tertimpa', async () => {
  seedCountryLockPair('cl1');
  renderPage();
  await pickDefaults('Router Pair');
  // SN 1 terkunci: tampil sebagai teks (bukan kolom isian), SN 2 kosong dan dapat diisi.
  expect(await screen.findByText('CL1')).toBeInTheDocument();
  expect(screen.queryByLabelText('SN 1 baris 1')).toBeNull();
  expect(screen.getByLabelText('SN 2 baris 1')).toHaveValue('');
  await scan('z9');
  await waitFor(() => expect(screen.getByLabelText('SN 2 baris 1')).toHaveValue('Z9'));
  expect(screen.getByText('CL1')).toBeInTheDocument();
  // Scan berikutnya membuka baris baru (SN 1), bukan menimpa baris Country Lock.
  await scan('y8');
  await waitFor(() => expect(screen.getByLabelText('SN 1 baris 2')).toHaveValue('Y8'));
  expect(screen.getByText('CL1')).toBeInTheDocument();
});

test('baris pair hasil Country Lock: per kolom fase 1 tak mengisi SN 1 baris itu', async () => {
  seedCountryLockPair('cl2');
  localStorage.setItem('qc.serial.pairmode:a@gmail.com', 'columns');
  renderPage();
  await pickDefaults('Router Pair');
  await screen.findByText('CL2');
  await scan('q1');
  await waitFor(() => expect(screen.getByLabelText('SN 1 baris 2')).toHaveValue('Q1'));
  expect(screen.getByText('CL2')).toBeInTheDocument();
  expect(screen.getByLabelText('SN 2 baris 1')).toHaveValue('');
});

test('G5: potongan lookupMany yang gagal tidak menandai unit pair terbelah sebagai tercakup', async () => {
  // 199 baris tunggal + 1 unit pair (total 201 nomor): nomor 1 pair di chunk 1, nomor 2 pair di chunk 2.
  const rows = [
    ...Array.from({ length: 199 }, (_, index) => ({
      clientId: `cid-s-${index}`,
      serial: `S-${String(index).padStart(3, '0')}`,
      itemId: 'i1',
      itemLabel: 'Cisco C9200',
      buId: 'b1',
      buLabel: 'BU1',
      testDate: '2026-12-18',
      locationId: 'l1',
      locationLabel: 'Jakarta',
      sample: false,
      note: '',
      capturedAt: '2026-12-18T00:00:00.000Z',
      source: 'manual' as const,
      stickers: [],
      proofPhotos: [],
      selected: false,
    })),
    {
      clientId: 'cid-pair',
      serial: 'PAIR-A',
      serial2: 'PAIR-B',
      serialCount: 2 as const,
      itemId: 'i4',
      itemLabel: 'Router Pair',
      buId: 'b1',
      buLabel: 'BU1',
      testDate: '2026-12-18',
      locationId: 'l1',
      locationLabel: 'Jakarta',
      sample: false,
      note: '',
      capturedAt: '2026-12-18T00:00:00.000Z',
      source: 'manual' as const,
      stickers: [],
      proofPhotos: [],
      selected: false,
    },
  ];
  saveDraft('a@gmail.com', rows);

  // Chunk 1 ditahan sebentar agar Simpan dipanggil saat `askingRef` mencakup semua 201 nomor, lalu chunk 2 gagal.
  const chunk1: { release: (() => void) | null } = { release: null };
  let chunkCalls = 0;
  const baseImpl = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.lookupMany') {
      const serials = input.serials as string[];
      lookups.push(serials);
      chunkCalls += 1;
      if (chunkCalls === 1) {
        return new Promise((resolve) => {
          chunk1.release = () => resolve({ found: [] });
        });
      }
      if (chunkCalls === 2) {
        return Promise.reject(new Error('Koneksi terputus di chunk 2'));
      }
      return Promise.resolve({ found: [] });
    }
    return baseImpl ? baseImpl(id, input) : Promise.reject(new Error(`api tak dikenal: ${id}`));
  });

  renderPage();
  // Tunggu pencarian latar memulai chunk 1 (`askingRef` sekarang memegang PAIR-A dan PAIR-B).
  await waitFor(() => expect(chunk1.release).not.toBeNull());
  const saveBtn = screen.getByRole('button', { name: /^Simpan 200 serial/ });
  // Tekan Simpan secara sinkron selagi pencarian latar berjalan: `covered` mengambil snapshot `askingRef`.
  fireEvent.click(saveBtn);
  // Lepaskan chunk 1 (sukses), lalu chunk 2 gagal.
  chunk1.release?.();

  // Pencarian ulang milik Simpan TIDAK boleh melewati unit pair yang chunk 2-nya gagal; 199 baris tunggal tercakup.
  await waitFor(() => expect(lookups).toHaveLength(3));
  expect(lookups[2]).toEqual(['PAIR-A', 'PAIR-B']);
}, 40_000);
