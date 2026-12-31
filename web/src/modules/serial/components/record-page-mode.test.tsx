import type { MeDto, SerialExistingDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { expectLinkValue, pickLink } from '@/test/link-field';
import type { StagingRow } from '../lib/draft';
import { saveDraft } from '../lib/draft-store';
import { exportQcsn } from '../lib/qcsn';
import { makeRow, testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({
  toast: {
    success: toastSuccess,
    warning: toastWarning,
    error: toastError,
    dismiss: vi.fn(),
    loading: vi.fn(),
  },
}));

// Pencarian serial memakai jeda (debounce): di bawah beban tes paralel waktu tunggu bawaan 1 dtk terlalu sempit.
configure({ asyncUtilTimeout: 5000 });

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { RecordPage } from './record-page';

// Mode Catat Baru (bawaan) menolak serial yang sudah tercatat; Cek Ulang mengizinkannya (keputusan pemilik 2026-12-25).

function existing(over: Partial<SerialExistingDto> = {}): SerialExistingDto {
  return {
    serial: 'OLD001',
    id: 'sn-old',
    itemId: 'i9',
    itemLabel: 'Tipe Catatan',
    buId: 'b1',
    buCode: 'BU1',
    buName: 'Business Unit 1',
    status: 'good',
    hasOpenCase: false,
    proofRequired: false,
    proofMin: 0,
    recheckBuIds: ['b1', 'b3'],
    ...over,
  };
}

let found: SerialExistingDto[] = [];
let lookupCalls: string[][] = [];
let lookupFails = false;
/** Bila diisi, jawaban `serials.lookupMany` tertahan sampai janji ini diselesaikan (tes deterministik, tanpa waktu). */
let lookupGate: Promise<void> | null = null;
let stickerCalls: { itemId: string; buId: string; serialId?: unknown }[] = [];
let saved: {
  serial: string;
  itemId: string;
  buId: string;
  sample: boolean;
  stickers: unknown[];
}[] = [];
let saveResult: 'created' | 'rechecked' = 'created';
let saveFails = 0;
let saveModes: unknown[] = [];
let rowStickerCalls: string[] = [];

beforeEach(() => {
  localStorage.clear();
  me = testMe();
  found = [];
  lookupCalls = [];
  lookupFails = false;
  lookupGate = null;
  stickerCalls = [];
  saved = [];
  saveResult = 'created';
  saveFails = 0;
  saveModes = [];
  rowStickerCalls = [];
  toastSuccess.mockClear();
  toastError.mockClear();
  toastWarning.mockClear();
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id === 'serials.locationOptions') {
      return Promise.resolve({ locations: [{ id: 'l1', code: 'JKT', name: 'Jakarta' }] });
    }
    if (id === 'serials.buOptions') {
      return Promise.resolve({
        businessUnits: [
          { id: 'b1', code: 'BU1', name: 'Business Unit 1' },
          { id: 'b2', code: 'BU2', name: 'Business Unit 2' },
          { id: 'b3', code: 'BU3', name: 'Business Unit 3' },
        ],
      });
    }
    if (id === 'serials.itemOptions') {
      const items = [
        {
          id: 'i1',
          label: 'Cisco C9200',
          buIds: ['b1'],
          buOptions: [{ id: 'b1', code: 'BU1', name: 'Business Unit 1' }],
        },
      ];
      const ids = input.itemIds as string[] | undefined;
      return Promise.resolve({
        items: ids ? items.filter((item) => ids.includes(item.id)) : items,
        nextCursor: null,
      });
    }
    if (id === 'serials.stickerOptions') {
      stickerCalls.push({
        itemId: String(input.itemId),
        buId: String(input.buId),
        serialId: input.serialId,
      });
      // Item catatan (i9) tak terlihat bagi pengguna: hanya jalur cek ulang (serialId) yang boleh memuat stikernya.
      if (input.itemId !== 'i1' && input.serialId === undefined) {
        return Promise.reject(new Error('tidak ditemukan'));
      }
      return Promise.resolve({
        stickers: [{ id: 's1', name: 'Stiker A', alias: '', typeName: 'Jenis', defaultQty: 1 }],
      });
    }
    if (id === 'serials.rowStickerOptions') {
      rowStickerCalls.push(String(input.recorder));
      return Promise.resolve({
        stickers: [{ id: 's9', name: 'Stiker Ani', alias: '', typeName: 'Jenis', defaultQty: 1 }],
      });
    }
    if (id === 'serials.lookupMany') {
      lookupCalls.push(input.serials as string[]);
      if (lookupFails) return Promise.reject(new Error('jaringan'));
      const asked = new Set(input.serials as string[]);
      const answer = () => ({ found: found.filter((entry) => asked.has(entry.serial)) });
      return lookupGate ? lookupGate.then(answer) : Promise.resolve(answer());
    }
    if (id === 'serials.saveBatch') {
      const rows = input.rows as {
        clientId: string;
        serial: string;
        itemId: string;
        buId: string;
        sample: boolean;
        stickers: unknown[];
      }[];
      saveModes.push(input.mode);
      for (const row of rows) saved.push(row);
      if (saveFails > 0) {
        saveFails--;
        // Server sudah menulis, jawabannya hilang: pencarian berikutnya menemukan serialnya.
        found = rows.map((row) => existing({ serial: row.serial, id: `sn-${row.serial}` }));
        return Promise.reject(new ApiError('UNAVAILABLE', 'Tidak ada koneksi', ''));
      }
      return Promise.resolve({
        results: rows.map((row) => ({
          clientId: row.clientId,
          result: row.serial === 'OLD001' ? saveResult : 'created',
          message: '',
        })),
      });
    }
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  apiMock.mockReset();
});

function renderPage(props: { onAllSaved?: (created: number) => void } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RecordPage {...props} />
    </QueryClientProvider>,
  );
}

async function pickDefaults() {
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await expectLinkValue(screen, 'Lokasi', 'Jakarta (JKT)');
  await expectLinkValue(screen, 'Business Unit', 'BU1 - Business Unit 1');
}

async function paste(text: string) {
  await userEvent.click(screen.getByLabelText('Scan atau tempel serial (satu per baris)'));
  await userEvent.paste(text);
  if (!text.includes('\n')) await userEvent.keyboard('{Enter}');
}

const rowOf = async (serial: string) =>
  (await screen.findByLabelText(`Pilih baris ${serial}`)).closest('tr') as HTMLElement;

const newMode = () => screen.getByRole('radio', { name: /^Catat Baru/ });
const recheckMode = () => screen.getByRole('radio', { name: /^Cek Ulang/ });
// Setelah gagal, label tombol berubah menjadi "Coba lagi".
const SAVE_NAME = /^(Simpan( \d+ serial)?|Coba lagi)$/;
const saveButton = () => screen.getByRole('button', { name: SAVE_NAME });

async function save() {
  await userEvent.click(await screen.findByRole('button', { name: SAVE_NAME }));
  const dialog = screen.queryByRole('alertdialog');
  if (dialog) {
    await userEvent.click(
      within(dialog).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
    );
  }
}

test('bawaan Catat Baru: serial yang sudah tercatat tidak masuk draft dan alasannya di-toast', async () => {
  found = [existing()];
  renderPage();
  expect(newMode()).toBeChecked();
  await pickDefaults();
  await paste('OLD001\nNEW002');
  await waitFor(() => expect(screen.queryByLabelText('Pilih baris OLD001')).toBeNull());
  expect(screen.getByLabelText('Pilih baris NEW002')).toBeInTheDocument();
  // Satu toast gabungan: tanpa toast "ditambahkan" terpisah.
  expect(toastWarning).toHaveBeenCalledTimes(1);
  expect(toastWarning).toHaveBeenCalledWith(expect.stringContaining('OLD001'), expect.anything());
  expect(toastSuccess).not.toHaveBeenCalled();
});

test('draft berisi serial tercatat tidak dibuang: ditandai, dilewati saat Simpan, baris lain tetap tersimpan', async () => {
  found = [existing()];
  const base = { itemId: 'i1', itemLabel: 'Cisco C9200' };
  saveDraft('a@gmail.com', [makeRow('OLD001', base), makeRow('NEW002', base)]);
  renderPage();
  const old = await rowOf('OLD001');
  await waitFor(() =>
    expect(within(old).getByText(/dilewati saat Simpan \(duplikat\)/)).toBeInTheDocument(),
  );
  // Mengganti mode layar tidak mengubah baris yang sudah ada.
  await userEvent.click(recheckMode());
  expect(within(old).getByText(/dilewati saat Simpan \(duplikat\)/)).toBeInTheDocument();
  await save();
  await waitFor(() => expect(saved.map((row) => row.serial)).toEqual(['NEW002']));
  await waitFor(() =>
    expect(toastError).toHaveBeenCalledWith(
      expect.stringContaining('1 serial duplikat'),
      expect.anything(),
    ),
  );
  expect(screen.getByLabelText('Pilih baris OLD001')).toBeInTheDocument();
});

test('mode tersimpan per baris: Simpan mengirim satu permintaan per mode', async () => {
  found = [existing({ recheckBuIds: ['b1'] })];
  saveResult = 'rechecked';
  renderPage();
  await pickDefaults();
  await paste('NEW002');
  await rowOf('NEW002');
  await userEvent.click(recheckMode());
  await paste('OLD001');
  await rowOf('OLD001');
  await userEvent.click(newMode());
  await save();
  await waitFor(() => expect(saveModes).toEqual(['new', 'recheck']));
  expect(saved.map((row) => row.serial)).toEqual(['NEW002', 'OLD001']);
});

test('offline: baris langsung ditambahkan, lalu diperiksa saat online kembali', async () => {
  found = [existing()];
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  lookupFails = true;
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  expect(screen.getByLabelText('Pilih baris OLD001')).toBeInTheDocument();
  await waitFor(() => expect(lookupCalls.length).toBeGreaterThan(0));
  lookupFails = false;
  online.mockReturnValue(true);
  window.dispatchEvent(new Event('online'));
  const row = await rowOf('OLD001');
  await waitFor(() =>
    expect(within(row).getByText(/dilewati saat Simpan \(duplikat\)/)).toBeInTheDocument(),
  );
});

test('serial yang sama dipindai lagi selagi diperiksa: tetap satu baris, satu toast', async () => {
  let release: () => void = () => undefined;
  lookupGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  renderPage();
  await pickDefaults();
  await paste('NEW002');
  await paste('NEW002');
  expect(screen.queryByLabelText('Pilih baris NEW002')).toBeNull();
  release();
  await rowOf('NEW002');
  expect(screen.getAllByLabelText('Pilih baris NEW002')).toHaveLength(1);
  // Satu pengumuman gabungan (ada duplikat, jadi inline).
  expect(await screen.findByText('1 serial ditambahkan; 1 duplikat dilewati')).toBeInTheDocument();
  expect(toastSuccess).not.toHaveBeenCalled();
});

test('Catat Baru: kirim ulang setelah jawaban hilang tetap terkirim (server yang mengenali replay)', async () => {
  saveFails = 1;
  renderPage();
  await pickDefaults();
  await paste('NEW002');
  await save();
  await waitFor(() => expect(saved).toHaveLength(1));
  await waitFor(() => expect(saveButton()).toBeEnabled());
  await save();
  await waitFor(() => expect(saved).toHaveLength(2));
  expect(saved[1]?.serial).toBe('NEW002');
  expect(saveModes).toEqual(['new', 'new']);
});

test('impor .qcsn di Catat Baru: serial tercatat ditolak', async () => {
  found = [existing()];
  const text = await exportQcsn(
    [
      makeRow('OLD001', { itemId: 'i1', itemLabel: 'Cisco C9200' }),
      makeRow('NEW002', { itemId: 'i1', itemLabel: 'Cisco C9200' }),
    ],
    { name: 'qc-web', version: '1' },
    new Date(),
  );
  renderPage();
  await userEvent.upload(
    screen.getByLabelText('Impor berkas .qcsn'),
    new File([text], 'serial.qcsn', { type: 'application/json' }),
  );
  expect(await screen.findByText(/1 ditolak karena sudah tercatat/)).toBeInTheDocument();
  expect(screen.queryByLabelText('Pilih baris OLD001')).toBeNull();
  expect(screen.getByLabelText('Pilih baris NEW002')).toBeInTheDocument();
});

test('Catat Baru: serial yang baru tercatat saat Simpan ditandai duplikat dan tidak dikirim', async () => {
  renderPage();
  await pickDefaults();
  await paste('NEW002');
  await rowOf('NEW002');
  found = [existing({ serial: 'NEW002', id: 'sn-new' })];
  await save();
  const row = await rowOf('NEW002');
  await waitFor(() =>
    expect(within(row).getByText(/dilewati saat Simpan \(duplikat\)/)).toBeInTheDocument(),
  );
  await waitFor(() => expect(toastError).toHaveBeenCalled());
  expect(saved).toHaveLength(0);
});

test.each([
  ['baik', {}],
  ['rusak', { status: 'broken' as const }],
])('Catat Baru: serial %s di BU lain dipindahkan, berlencana dan terkirim', async (_name, over) => {
  found = [existing({ buId: 'b2', buCode: 'BU2', ...over })];
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  const row = await rowOf('OLD001');
  expect(await within(row).findByText('Pindah dari BU BU2')).toBeInTheDocument();
  await userEvent.click(await screen.findByRole('button', { name: SAVE_NAME }));
  const confirm = await screen.findByRole('alertdialog');
  expect(confirm).toHaveTextContent('Pindah dari BU BU2');
  await userEvent.click(
    within(confirm).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );
  await waitFor(() => expect(saved).toEqual([expect.objectContaining({ buId: 'b1' })]));
  expect(saveModes).toEqual(['new']);
});

test('Catat Baru: serial di BU lain yang berlaporan aktif tetap ditahan', async () => {
  found = [existing({ buId: 'b2', buCode: 'BU2', hasOpenCase: true })];
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  const row = await rowOf('OLD001');
  expect(await within(row).findByText(/sedang ada laporan aktif/)).toBeInTheDocument();
  await save();
  await waitFor(() => expect(screen.getByText(/1 baris belum lengkap/)).toBeInTheDocument());
  expect(saved).toHaveLength(0);
});

test('baris pencatat lain: stiker lewat rowStickerOptions, bukti terkirim tetapi tidak di kunci query', async () => {
  const recorder = { name: 'Ani', email: 'ani@x.id', proof: 'bukti-ani' };
  const initial = [makeRow('NEW002', { itemId: 'i1', recorder, stickers: null })];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Harness() {
    const [rows, setRows] = useState<StagingRow[]>(initial);
    return (
      <RecordPage
        draft={{
          rows,
          replace: (next) => setRows((now) => (typeof next === 'function' ? next(now) : next)),
        }}
      />
    );
  }
  render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
  const row = await rowOf('NEW002');
  expect(within(row).getByText('Dicatat Ani')).toBeInTheDocument();
  expect(await within(row).findByText(/Stiker Ani/)).toBeInTheDocument();
  await save();
  await waitFor(() => expect(saved).toEqual([expect.objectContaining({ recorder: 'bukti-ani' })]));
  expect(rowStickerCalls).toContain('bukti-ani');
  const keys = client
    .getQueryCache()
    .findAll()
    .map((query) => query.queryKey);
  expect(JSON.stringify(keys)).not.toContain('bukti-ani');
});
