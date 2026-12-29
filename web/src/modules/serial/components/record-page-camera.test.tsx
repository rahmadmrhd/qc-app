import type { MeDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { expectLinkValue, pickLink } from '@/test/link-field';
import type { CameraScanButtonProps } from './camera-scan-button';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), dismiss: vi.fn(), loading: vi.fn() },
}));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

// Tombol kamera diganti penangkap properti: yang diuji di sini hanya sambungannya ke halaman Catat Serial
// (isKnown = isi draft, onScan = jalur penambahan yang sama dengan tempel).
const captured = vi.hoisted(() => ({ props: null as CameraScanButtonProps | null }));
vi.mock('./camera-scan-button', () => ({
  CameraScanButton: (props: CameraScanButtonProps) => {
    captured.props = props;
    return null;
  },
}));

import { RecordPage } from './record-page';

const ITEMS = [
  {
    id: 'i1',
    label: 'Cisco C9200',
    buIds: ['b1'],
    buOptions: [{ id: 'b1', code: 'BU1' }],
    proofRequired: false,
    proofMin: 1,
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

beforeEach(() => {
  localStorage.clear();
  captured.props = null;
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
    if (id === 'serials.stickerOptions') {
      return Promise.resolve({ stickers: [] });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
  me = {
    email: 'a@gmail.com',
    name: 'A',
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

test('isKnown pemindai kamera mengikuti isi draft (bentuk ternormalisasi, termasuk MAC); onScan menambah baris draft', async () => {
  renderPage();
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)'); // satu lokasi: terkunci dan terisi otomatis
  expect(captured.props?.isKnown).toBeTypeOf('function');
  expect(captured.props?.isKnown?.('AAA1')).toBe(false);

  await userEvent.click(screen.getByLabelText('Scan atau tempel serial (satu per baris)'));
  await userEvent.paste('aaa1\naabbccddeeff');
  expect(captured.props?.isKnown?.('AAA1')).toBe(true);
  expect(captured.props?.isKnown?.('AABBCCDDEEFF')).toBe(true);
  expect(captured.props?.isKnown?.('ZZZ9')).toBe(false);

  // Hasil Simpan dari dialog masuk lewat jalur yang sama: baris baru di draft dan serial itu jadi "dikenal".
  let feedback: unknown;
  act(() => {
    feedback = captured.props?.onScan('BBB2');
  });
  expect(feedback).toBe('added');
  expect(await screen.findByDisplayValue('BBB2')).toBeInTheDocument();
  expect(captured.props?.isKnown?.('BBB2')).toBe(true);
  act(() => {
    feedback = captured.props?.onScan('BBB2');
  });
  expect(feedback).toBe('duplicate');
});

test('setelah Simpan dialog, notice halaman meringkas SEMUA baris (bukan hanya yang terakhir)', async () => {
  renderPage();
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)'); // satu lokasi: terkunci dan terisi otomatis
  const onSaved = captured.props?.onSaved;
  expect(onSaved).toBeTypeOf('function');
  await userEvent.click(screen.getByLabelText('Scan atau tempel serial (satu per baris)'));
  await userEvent.paste('dup1\ndup2');
  await screen.findByLabelText('Pilih baris DUP1');
  // Meniru Simpan: onScan per baris, lalu onSaved dengan hasil semuanya.
  const serials = ['NEW1', 'NEW2', 'DUP1', 'NEW3'];
  const results: { serial: string; feedback: 'added' | 'duplicate' | 'rejected' }[] = [];
  act(() => {
    for (const serial of serials) {
      const feedback = captured.props?.onScan(serial);
      if (feedback) results.push({ serial, feedback });
    }
    captured.props?.onSaved?.(results);
  });
  expect(await screen.findByText('3 serial ditambahkan; 1 duplikat dilewati')).toBeInTheDocument();
});

test('ringkasan Simpan dialog kamera yang murni sukses memakai toast yang sama (id tetap), tanpa kotak inline', async () => {
  const { toast } = await import('sonner');
  vi.mocked(toast.success).mockClear();
  renderPage();
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)'); // satu lokasi: terkunci dan terisi otomatis
  act(() => {
    captured.props?.onScan('OK1');
    captured.props?.onScan('OK2');
    captured.props?.onSaved?.([
      { serial: 'OK1', feedback: 'added' },
      { serial: 'OK2', feedback: 'added' },
    ]);
  });
  const calls = vi.mocked(toast.success).mock.calls;
  await waitFor(() => expect(calls.at(-1)?.[0]).toBe('2 serial ditambahkan'));
  for (const call of calls) expect(call[1]).toMatchObject({ id: 'serial-add' });
  expect(screen.queryByText('2 serial ditambahkan')).toBeNull();
});

test('Lapor Rusak: pemindai kamera mendukung banyak unit sesuai kuota LP (tanpa mode satu-serial)', async () => {
  const { ReportPage } = await import('./report-page');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReportPage onOpenSerial={() => undefined} onCancel={() => undefined} />
    </QueryClientProvider>,
  );
  expect(captured.props?.single).toBeUndefined();
  expect(captured.props?.draftCapacity?.()).toBe(100);
});

test('kapasitas draft diberikan ke pemindai kamera (sisa baris) dan Simpan yang terbentur batas diringkas jujur', async () => {
  renderPage();
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)'); // satu lokasi: terkunci dan terisi otomatis
  expect(captured.props?.draftCapacity?.()).toBe(1000);
  await userEvent.click(screen.getByLabelText('Scan atau tempel serial (satu per baris)'));
  await userEvent.paste('cap1\ncap2');
  expect(captured.props?.draftCapacity?.()).toBe(998);
  act(() => {
    captured.props?.onSaved?.([
      { serial: 'N1', feedback: 'added' },
      { serial: 'N2', feedback: 'rejected' },
    ]);
  });
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent('1 serial ditambahkan');
  expect(status).toHaveTextContent('batas 1000 baris draft tercapai');
  expect(status).not.toHaveTextContent('N2');
});

test('item pair: dialog kamera memakai tabel dua field dan Simpan memasukkan unit lengkap lewat satu onScan', async () => {
  renderPage();
  await pickLink(screen, 'Tipe', 'Router Pair');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  expect(captured.props?.pair).toMatchObject({ mode: 'pairwise', itemLabel: 'Router Pair' });
  // Item bukan pair tidak membawa konfigurasi pair.
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  expect(captured.props?.pair).toBeUndefined();
  await pickLink(screen, 'Tipe', 'Router Pair');

  let feedback: unknown;
  act(() => {
    feedback = captured.props?.onScan('A1\tA2\nB1\tB2');
  });
  expect(feedback).toBe('added');
  expect(await screen.findByLabelText('SN 1 baris 1')).toHaveValue('A1');
  expect(screen.getByLabelText('SN 2 baris 1')).toHaveValue('A2');
  expect(screen.getByLabelText('SN 1 baris 2')).toHaveValue('B1');
  expect(screen.getByLabelText('SN 2 baris 2')).toHaveValue('B2');
  expect(captured.props?.isKnown?.('A2')).toBe(true);
});

test('rentetan scan diperiksa sekaligus: sedikit permintaan dan semua baris masuk', async () => {
  renderPage();
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  apiMock.mockClear();
  act(() => {
    for (let index = 0; index < 30; index++) captured.props?.onScan(`BURST${index}`);
  });
  await screen.findByDisplayValue('BURST29');
  expect(screen.getByDisplayValue('BURST0')).toBeInTheDocument();
  const lookups = apiMock.mock.calls.filter(([id]) => id === 'serials.lookupMany');
  expect(lookups.length).toBeLessThanOrEqual(3);
});

test('pencarian yang menggantung: semua scan tetap masuk sesudah satu kali batas waktu', async () => {
  renderPage();
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation((id: string, input: unknown) =>
    id === 'serials.lookupMany' ? new Promise(() => undefined) : base?.(id, input),
  );
  act(() => {
    captured.props?.onScan('HANG1');
  });
  await act(async () => {
    await Promise.resolve();
  });
  act(() => {
    captured.props?.onScan('HANG2');
    captured.props?.onScan('HANG3');
  });
  expect(screen.queryByDisplayValue('HANG1')).toBeNull();
  await screen.findByDisplayValue('HANG3', {}, { timeout: 10_000 });
  expect(screen.getByDisplayValue('HANG1')).toBeInTheDocument();
}, 30_000);

test('pencarian latar yang gagal dicoba lagi sendiri tanpa event online', async () => {
  renderPage();
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  const base = apiMock.getMockImplementation();
  let calls = 0;
  apiMock.mockImplementation((id: string, input: unknown) => {
    if (id !== 'serials.lookupMany') return base?.(id, input);
    calls += 1;
    // Cek sebelum tambah dan pencarian latar pertama gagal.
    return calls <= 2 ? Promise.reject(new Error('mati')) : base?.(id, input);
  });
  act(() => {
    captured.props?.onScan('RETRY1');
  });
  await screen.findByDisplayValue('RETRY1');
  await waitFor(() => expect(calls).toBeGreaterThanOrEqual(3), { timeout: 40_000 });
}, 60_000);
