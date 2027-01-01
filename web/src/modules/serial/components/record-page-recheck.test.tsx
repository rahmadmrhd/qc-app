import type { MeDto, SerialExistingDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { expectLinkValue, linkOptionNames, pickLink } from '@/test/link-field';
import { saveDraft, saveDraftMode } from '../lib/draft-store';
import { exportQcsn } from '../lib/qcsn';
import { makeRow, testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
const toastSuccess = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({
  toast: {
    success: toastSuccess,
    warning: toastWarning,
    error: vi.fn(),
    dismiss: vi.fn(),
    loading: vi.fn(),
  },
}));

// Pencarian serial memakai jeda (debounce): di bawah beban tes paralel waktu tunggu bawaan 1 dtk terlalu sempit.
configure({ asyncUtilTimeout: 5000 });

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { RecordPage } from './record-page';

// Mencatat serial yang sudah ada = Cek ulang (keunikan se-sistem; spek serial unik §6).

function existing(over: Partial<SerialExistingDto> = {}): SerialExistingDto {
  return {
    serial: 'OLD001',
    id: 'sn-old',
    itemId: 'i9',
    itemLabel: 'Tipe Catatan',
    buId: 'b2',
    buCode: 'BU2',
    buName: 'Business Unit 2',
    status: 'good',
    hasOpenCase: false,
    proofRequired: false,
    proofMin: 0,
    recheckBuIds: ['b1', 'b2', 'b3'],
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
  toastSuccess.mockClear();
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
      for (const row of rows) saved.push(row);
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
  const view = render(
    <QueryClientProvider client={client}>
      <RecordPage {...props} />
    </QueryClientProvider>,
  );
  // Serial yang sudah tercatat hanya diizinkan di mode Cek Ulang; selain itu bawaan Catat Baru.
  if (found.length > 0) {
    fireEvent.click(screen.getByRole('radio', { name: /^Cek Ulang/ }));
  }
  return view;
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

test('serial yang sudah ada menjadi baris Cek ulang: satu permintaan, isian mengikuti Default, perbedaan diperingatkan', async () => {
  found = [existing()];
  renderPage();
  await pickDefaults();
  await paste('OLD001\nNEW002');

  const old = await rowOf('OLD001');
  await waitFor(() => expect(within(old).getByText('Cek ulang')).toBeInTheDocument());
  // Dikumpulkan per kelompok: SATU permintaan memuat kedua serial.
  expect(lookupCalls).toEqual([['OLD001', 'NEW002']]);
  expect(within(old).getByText('Cisco C9200')).toBeInTheDocument();
  expect(within(old).getByText(/Beda dari data tersimpan: .*Tipe/)).toBeInTheDocument();
  expect(toastWarning).toHaveBeenCalledTimes(1);
  expect(toastSuccess).not.toHaveBeenCalled();
  // Baris baru tidak berubah.
  const fresh = await rowOf('NEW002');
  expect(within(fresh).queryByText('Cek ulang')).toBeNull();
});

test('Simpan mengirim baris Cek ulang dengan isian Default; hasil rechecked masuk ringkasan', async () => {
  found = [existing()];
  saveResult = 'rechecked';
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  await waitFor(() => expect(screen.getByText('Cek ulang')).toBeInTheDocument());
  await clickSaveRow(/^Simpan/);
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]).toMatchObject({
    serial: 'OLD001',
    itemId: 'i1',
    buId: 'b1',
    sample: false,
    stickers: [{ stickerId: 's1', qty: 1 }],
  });
  expect(
    await screen.findByText(/Dibuat 0, 1 dicek ulang, duplikat 0, gagal 0/),
  ).toBeInTheDocument();
});

test('semua baris tersimpan dengan cek ulang: toast menyebut jumlah dicek ulang', async () => {
  found = [existing()];
  saveResult = 'rechecked';
  const onAllSaved = vi.fn();
  renderPage({ onAllSaved });
  await pickDefaults();
  await paste('OLD001\nNEW002');
  await waitFor(() => expect(screen.getByText('Cek ulang')).toBeInTheDocument());
  await clickSaveRow(/^Simpan/);
  await waitFor(() => expect(onAllSaved).toHaveBeenCalledWith(2));
  expect(toastSuccess).toHaveBeenCalledWith(
    'Serial Number berhasil disimpan (1 dibuat, 1 dicek ulang)',
    { id: 'serial-save' },
  );
});

test('serial dengan laporan aktif atau Rusak tampil bermasalah dan tidak dikirim saat Simpan', async () => {
  found = [
    existing({ serial: 'OLD001', hasOpenCase: true }),
    // Rusak hanya menahan di BU yang sama (BU baris bawaan b1).
    existing({ serial: 'OLD002', id: 'sn2', status: 'broken', buId: 'b1', buCode: 'BU1' }),
  ];
  renderPage();
  await pickDefaults();
  await paste('OLD001\nOLD002');

  const first = await rowOf('OLD001');
  await waitFor(() =>
    expect(
      within(first).getByText(
        'Serial ini sedang ada laporan aktif; selesaikan lewat halaman laporannya.',
      ),
    ).toBeInTheDocument(),
  );
  const second = await rowOf('OLD002');
  expect(within(second).getByText('Unit ini sudah dinyatakan rusak.')).toBeInTheDocument();

  await clickSaveRow(/^Simpan/);
  expect(
    await screen.findByText(/2 baris belum lengkap atau tidak bisa dicek ulang/),
  ).toBeInTheDocument();
  expect(saved).toHaveLength(0);
});

test('dua baris untuk unit yang sama (nomor 1 dan nomor 2): ditandai dan menahan Simpan, tak ada yang terkirim', async () => {
  found = [existing({ serial: 'OLD001', serials: ['OLD001', 'OLD002'] })];
  renderPage();
  await pickDefaults();
  await paste('OLD001\nOLD002');

  const second = await rowOf('OLD002');
  await waitFor(() =>
    expect(
      within(second).getByText('Unit ini sudah ada di baris lain; hapus salah satu'),
    ).toBeInTheDocument(),
  );
  await clickSaveRow(/^Simpan/);
  expect(
    await screen.findByText(/1 baris belum lengkap atau tidak bisa dicek ulang/),
  ).toBeInTheDocument();
  expect(saved).toHaveLength(0);
});

test('Ubah baris Cek ulang: item dapat diganti, BU hanya recheckBuIds, pindah BU tampil sebagai lencana', async () => {
  found = [existing({ recheckBuIds: ['b2', 'b3'] })];
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  await waitFor(() => expect(screen.getByText('Cek ulang')).toBeInTheDocument());

  await userEvent.click(screen.getByRole('button', { name: 'Detail OLD001' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('combobox', { name: 'Tipe baris' })).toBeInTheDocument();
  expect(within(dialog).getByRole('checkbox', { name: 'Sample' })).toBeInTheDocument();
  // Hanya BU yang lolos aturan (BU1 ada di BU tulis tetapi tidak di recheckBuIds).
  expect(await linkOptionNames(within(dialog), 'Business Unit baris')).toEqual([
    'BU2 - Business Unit 2',
    'BU3 - Business Unit 3',
  ]);
  await userEvent.click(await screen.findByRole('option', { name: 'BU3 - Business Unit 3' }));
  await expectLinkValue(within(dialog), 'Business Unit baris', 'BU3 - Business Unit 3');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Terapkan' }));

  const old = await rowOf('OLD001');
  expect(within(old).getByText('Pindah dari BU BU2')).toBeInTheDocument();
  await clickSaveRow(/^Simpan/);
  await waitFor(() => expect(saved[0]).toMatchObject({ buId: 'b3' }));
});

test('draf yang dimuat disegarkan: baris tanpa penanda yang serialnya sudah ada menjadi Cek ulang', async () => {
  found = [existing()];
  const { mode: _none, ...legacy } = makeRow('OLD001', { stickers: null });
  saveDraft('a@gmail.com', [legacy]);
  // Draf lama tanpa mode per baris memakai mode draft tersimpan.
  saveDraftMode('a@gmail.com', 'recheck');
  renderPage();
  const old = await rowOf('OLD001');
  await waitFor(() => expect(within(old).getByText('Cek ulang')).toBeInTheDocument());
});

test('pencarian gagal (jaringan): Simpan berhenti dengan pesan dan tidak mengirim apa pun (stiker bawaan tak boleh memotong stok cek ulang)', async () => {
  found = [existing()];
  lookupFails = true;
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  await rowOf('OLD001');
  await clickSaveRow(/^Simpan/);
  expect(
    await screen.findByText(/Pengecekan serial yang sudah tercatat gagal/),
  ).toBeInTheDocument();
  expect(saved).toHaveLength(0);
});

test('Ubah baris dibuka sebelum pencarian selesai: setelah baris menjadi Cek ulang dialog dipasang ulang dengan item catatan', async () => {
  found = [existing()];
  // Jawaban pencarian ditahan: dialog pasti terbuka SEBELUM baris menjadi Cek ulang (tanpa bergantung waktu).
  let release: () => void = () => undefined;
  lookupGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Offline: baris langsung masuk tabel, pencariannya menyusul.
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  await userEvent.click(await screen.findByRole('button', { name: 'Detail OLD001' }));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  await waitFor(() => expect(lookupCalls).toHaveLength(1));
  release();
  await waitFor(() => expect(screen.getByText(/serial ini sudah tercatat di/)).toBeInTheDocument());
});

test('Simpan menanyakan ulang SEMUA baris: serial yang kini sudah tercatat menghentikan Simpan, lalu Simpan lagi mengirimnya', async () => {
  renderPage();
  // Serial baru tercatat SESUDAH form dibuka: alur cek ulang hanya ada di mode Cek Ulang.
  fireEvent.click(screen.getByRole('radio', { name: /^Cek Ulang/ }));
  await pickDefaults();
  await paste('NEW002');
  await rowOf('NEW002');
  await waitFor(() => expect(lookupCalls).toHaveLength(1));
  // NEW002 belum ada saat ditanyakan: baris biasa, semua stiker berlaku (Stiker A) tercentang saat dikirim.
  // Sesudahnya BU lain mencatatnya.
  found = [existing({ serial: 'NEW002', id: 'sn-new' })];
  await clickSaveRow(/^Simpan/);
  expect(await screen.findByText(/1 baris berubah/)).toBeInTheDocument();
  expect(saved).toHaveLength(0);
  const row = await rowOf('NEW002');
  expect(within(row).getByText('Cek ulang')).toBeInTheDocument();

  await clickSaveRow(/^Simpan/);
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]).toMatchObject({ serial: 'NEW002', itemId: 'i1', buId: 'b1' });
  // Pencarian ulang terjadi di tiap Simpan (bukan hanya untuk baris yang belum pernah ditanyakan).
  expect(lookupCalls.length).toBeGreaterThanOrEqual(3);
});

test('baris Cek ulang yang serialnya kini tak ada lagi kembali biasa (stiker bawaan) dan Simpan berhenti untuk ditinjau', async () => {
  found = [existing()];
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  await waitFor(() => expect(screen.getByText('Cek ulang')).toBeInTheDocument());
  found = [];
  await clickSaveRow(/^Simpan/);
  expect(await screen.findByText(/1 baris berubah/)).toBeInTheDocument();
  expect(saved).toHaveLength(0);
  expect(screen.queryByText('Cek ulang')).toBeNull();
});

test('stiker baris Cek ulang dimuat dengan serialId; baris biasa tanpa serialId (kunci cache terpisah)', async () => {
  found = [existing({ itemId: 'i1', itemLabel: 'Cisco C9200', buId: 'b1', buCode: 'BU1' })];
  renderPage();
  await pickDefaults();
  await paste('OLD001\nNEW002');
  await waitFor(() => expect(screen.getByText('Cek ulang')).toBeInTheDocument());
  await userEvent.click(screen.getByRole('button', { name: 'Detail OLD001' }));
  const dialog = await screen.findByRole('dialog');
  // Item sama dengan catatan: daftar stiker diminta lewat serialId (item boleh nonaktif); bawaan tercentang.
  expect(await within(dialog).findByRole('checkbox', { name: 'Stiker A' })).toBeChecked();
  expect(stickerCalls.some((call) => call.serialId === 'sn-old')).toBe(true);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));

  await userEvent.click(screen.getByRole('button', { name: 'Detail NEW002' }));
  const plain = await screen.findByRole('dialog');
  await within(plain).findByRole('checkbox', { name: 'Stiker A' });
  expect(stickerCalls.some((call) => call.serialId === undefined)).toBe(true);
});

test('pencarian gagal (jaringan): baris tetap biasa dan halaman tidak rusak', async () => {
  found = [existing()];
  lookupFails = true;
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  const old = await rowOf('OLD001');
  await waitFor(() => expect(lookupCalls.length).toBeGreaterThan(0));
  expect(within(old).queryByText('Cek ulang')).toBeNull();
});

test('impor .qcsn: serial yang sudah ada menjadi Cek ulang (item berkas tetap), yang bermasalah ditandai', async () => {
  found = [existing(), existing({ serial: 'OLD002', id: 'sn2', hasOpenCase: true })];
  const base = makeRow('OLD001', {
    clientId: 'row-imp-0001',
    itemId: 'i1',
    itemLabel: 'Cisco C9200',
  });
  const second = makeRow('OLD002', {
    clientId: 'row-imp-0002',
    itemId: 'i1',
    itemLabel: 'Cisco C9200',
  });
  const text = await exportQcsn([base, second], { name: 'qc-web', version: '1' }, new Date());
  renderPage();
  await userEvent.upload(
    screen.getByLabelText('Impor berkas .qcsn'),
    new File([text], 'serial.qcsn', { type: 'application/json' }),
  );
  const first = await rowOf('OLD001');
  await waitFor(() => expect(within(first).getByText('Cek ulang')).toBeInTheDocument());
  expect(within(first).getByText('Cisco C9200')).toBeInTheDocument();
  expect(
    await screen.findByText(
      /serial\.qcsn: 2 baris baru.*2 baris jadi Cek ulang.*1 tidak bisa dicek ulang/,
    ),
  ).toBeInTheDocument();
});

/** Klik Simpan pada baris/halaman, lalu konfirmasi ringkasan (dialog `alertdialog`) bila tampil. */
async function clickSaveRow(namePattern: RegExp) {
  await userEvent.click(await screen.findByRole('button', { name: namePattern }));
  const dialog = screen.queryByRole('alertdialog');
  if (dialog) {
    await userEvent.click(
      within(dialog).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
    );
  }
}

test('unit satu nomor ke Item pair: baris tertahan sampai SN 2 diisi di dialog, lalu ikut dikirim', async () => {
  found = [existing()];
  const base = apiMock.getMockImplementation();
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    const result = await base?.(id, input);
    if (id !== 'serials.itemOptions') return result;
    const data = result as { items: object[] };
    return { ...data, items: data.items.map((item) => ({ ...item, serialCount: 2 })) };
  });
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  await waitFor(() => expect(screen.getByText('SN ke-2 belum diisi')).toBeInTheDocument());

  await userEvent.click(screen.getByRole('button', { name: 'Detail OLD001' }));
  const dialog = await screen.findByRole('dialog');
  await userEvent.type(within(dialog).getByLabelText('Serial ke-2'), 'NEW002');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Terapkan' }));
  await waitFor(() => expect(screen.queryByText('SN ke-2 belum diisi')).toBeNull());

  await clickSaveRow(/^Simpan/);
  await waitFor(() =>
    expect(saved[0]).toMatchObject({ serial: 'OLD001', serial2: 'NEW002', itemId: 'i1' }),
  );
});

test('gerbang menolak Item pair saat Terapkan: serial, SN 2, dan Item baris tidak berubah', async () => {
  found = [existing()];
  const base = apiMock.getMockImplementation();
  let gateCalls = 0;
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'arrivals.checkSerials') {
      const items = input.items as { serial: string; itemId: string }[];
      if (!items.some((item) => item.itemId === 'i2')) return items.map(() => ({ ok: true }));
      // Cek di dalam dialog gagal jaringan (tak memblokir); cek saat Terapkan menolak.
      gateCalls += 1;
      if (gateCalls === 1) throw new Error('jaringan');
      return items.map(() => ({ ok: false, message: 'Tipe salah' }));
    }
    const result = await base?.(id, input);
    if (id !== 'serials.itemOptions') return result;
    const data = result as { items: object[] };
    const pair = {
      id: 'i2',
      label: 'Cisco Pair',
      buIds: ['b1'],
      buOptions: [{ id: 'b1', code: 'BU1', name: 'Business Unit 1' }],
      serialCount: 2,
    };
    const ids = input.itemIds as string[] | undefined;
    const all = [...data.items, pair];
    return {
      ...data,
      items: ids ? all.filter((item) => ids.includes((item as { id: string }).id)) : all,
    };
  });
  renderPage();
  await pickDefaults();
  await paste('OLD001');
  await waitFor(() => expect(screen.getByText('Cek ulang')).toBeInTheDocument());

  await userEvent.click(screen.getByRole('button', { name: 'Detail OLD001' }));
  const dialog = await screen.findByRole('dialog');
  await pickLink(within(dialog), 'Tipe baris', 'Cisco Pair');
  await userEvent.type(within(dialog).getByLabelText('Serial ke-2'), 'NEW002');
  await waitFor(() => expect(gateCalls).toBe(1));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Terapkan' }));
  await waitFor(() => expect(gateCalls).toBe(2));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));

  await clickSaveRow(/^Simpan/);
  await waitFor(() => expect(saved[0]).toMatchObject({ serial: 'OLD001' }));
  expect(saved[0]?.itemId).not.toBe('i2');
  expect(saved[0]).not.toHaveProperty('serial2');
});
