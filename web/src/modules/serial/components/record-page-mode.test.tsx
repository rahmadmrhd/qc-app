import type { MeDto, SerialExistingDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { expectLinkValue, pickLink } from '@/test/link-field';
import { clearAllDrafts, resumeDraftWrites, saveDraft } from '../lib/draft-store';
import { exportQcsn } from '../lib/qcsn';
import { makeRow, testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({
  toast: { success: toastSuccess, error: toastError, dismiss: vi.fn(), loading: vi.fn() },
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
    itemLabel: 'Item Catatan',
    buId: 'b2',
    buCode: 'BU2',
    buName: 'Business Unit 2',
    status: 'good',
    hasOpenCase: false,
    proofRequired: false,
    proofMin: 0,
    recheckBuIds: ['b2', 'b3'],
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
  toastSuccess.mockClear();
  toastError.mockClear();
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
  clearAllDrafts();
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
  await pickLink(screen, 'Item', 'Cisco C9200');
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
  expect(toastError).toHaveBeenCalledWith(expect.stringContaining('OLD001'), expect.anything());
});

test('draft lama berisi serial tercatat tidak dibuang: ditandai dan menahan Simpan sampai ganti mode', async () => {
  found = [existing()];
  resumeDraftWrites();
  saveDraft('a@gmail.com', [makeRow('OLD001', { itemId: 'i1', itemLabel: 'Cisco C9200' })]);
  renderPage();
  const old = await rowOf('OLD001');
  await waitFor(() =>
    expect(
      within(old).getByText(/Ganti ke mode Cek Ulang atau hapus baris ini/),
    ).toBeInTheDocument(),
  );
  expect(saveButton()).toBeDisabled();
  await userEvent.click(recheckMode());
  await waitFor(() => expect(saveButton()).toBeEnabled());
  await userEvent.click(newMode());
  await waitFor(() => expect(saveButton()).toBeDisabled());
  expect(screen.getByLabelText('Pilih baris OLD001')).toBeInTheDocument();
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

test('baris yang berbeda dari isian Default diberi badge peringatan', async () => {
  renderPage();
  await pickDefaults();
  await paste('NEW002');
  const row = await rowOf('NEW002');
  expect(within(row).queryByText(/Beda dari default/)).toBeNull();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Sample' }));
  expect(within(row).getByText('Beda dari default: Sample')).toBeInTheDocument();
});

test('Catat Baru: serial yang baru tercatat saat Simpan ditandai dan tidak dikirim', async () => {
  renderPage();
  await pickDefaults();
  await paste('NEW002');
  await rowOf('NEW002');
  found = [existing({ serial: 'NEW002', id: 'sn-new' })];
  await save();
  const row = await rowOf('NEW002');
  await waitFor(() => expect(within(row).getByText(/Ganti ke mode Cek Ulang/)).toBeInTheDocument());
  expect(saveButton()).toBeDisabled();
  expect(saved).toHaveLength(0);
});
