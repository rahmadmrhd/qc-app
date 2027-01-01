import type { MeDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { pickLink } from '@/test/link-field';
import type { StagingRow } from '../lib/draft';
import { readDraftRecord, resetDraftDbForTests, writeDraftRecord } from '../lib/draft-db';
import { makeRow } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { RecordPage, type RecordPageHandle } from './record-page';

const existing = (serial: string) => ({
  serial,
  id: 's1',
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  buId: 'b1',
  buCode: 'BU1',
  status: 'good',
  hasOpenCase: false,
  recheckBuIds: ['b1'],
  proofRequired: false,
  proofMin: 0,
});

const account = (email: string) =>
  ({
    email,
    name: email,
    isSuperAdmin: false,
    permissions: { serial: 'edit', item: 'none' },
    businessUnits: [],
    locations: [],
  }) as unknown as MeDto;

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  resetDraftDbForTests();
  me = account('a@x.com');
  apiMock.mockImplementation((id: string) => {
    if (id === 'serials.locationOptions') {
      return Promise.resolve({ locations: [{ id: 'l1', code: 'JKT', name: 'Jakarta' }] });
    }
    if (id === 'serials.itemOptions') {
      return Promise.resolve({
        items: [
          { id: 'i1', label: 'Cisco C9200', buIds: ['b1'], buOptions: [{ id: 'b1', code: 'BU1' }] },
        ],
        nextCursor: null,
      });
    }
    if (id === 'serials.lookupMany') return Promise.resolve({ found: [] });
    return Promise.reject(new Error(`api tak dikenal: ${id}`));
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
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

const stored = (owner: string, serial: string) =>
  writeDraftRecord({ owner, rows: [makeRow(serial, { mode: 'new' })], mode: 'new', savedAt: '' });
const serialInput = (serial: string) => screen.queryByRole('textbox', { name: `Serial ${serial}` });
const ready = () => screen.findByLabelText('Scan atau tempel serial (satu per baris)');

test('A keluar, B masuk melihat kosong, A masuk lagi melihat drafnya', async () => {
  await stored('a@x.com', 'PUNYA-A');
  const first = renderPage();
  await ready();
  expect(serialInput('PUNYA-A')).toBeInTheDocument();
  first.unmount();
  me = account('b@x.com');
  const second = renderPage();
  await ready();
  expect(serialInput('PUNYA-A')).not.toBeInTheDocument();
  second.unmount();
  me = account('a@x.com');
  renderPage();
  await ready();
  expect(serialInput('PUNYA-A')).toBeInTheDocument();
});

test('menulis sebelum draft termuat tidak menimpa draft tersimpan', async () => {
  await stored('a@x.com', 'LAMA');
  const view = renderPage();
  expect(screen.getByRole('status')).toHaveTextContent('Memuat draft');
  window.dispatchEvent(new Event('pagehide'));
  view.unmount();
  expect(localStorage.length).toBe(0);
  expect(await readDraftRecord('a@x.com')).toMatchObject({ rows: [{ serial: 'LAMA' }] });
});

test('membuka lalu menutup tanpa menyunting tidak menulis apa pun', async () => {
  await stored('a@x.com', 'LAMA');
  const view = renderPage();
  await ready();
  view.unmount();
  expect(localStorage.length).toBe(0);
});

test('menyunting lalu pagehide sebelum jeda simpan: suntingan ada saat dimuat ulang', async () => {
  const view = renderPage();
  await ready();
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Lokasi' })).toHaveValue('Jakarta (JKT)'),
  );
  await userEvent.click(await ready());
  await userEvent.paste('BARU1');
  await userEvent.keyboard('{Enter}');
  expect(serialInput('BARU1')).toBeInTheDocument();
  window.dispatchEvent(new Event('pagehide'));
  expect(localStorage.getItem('qc.serial.draft:a@x.com')).toContain('BARU1');
  view.unmount();
  renderPage();
  await ready();
  expect(serialInput('BARU1')).toBeInTheDocument();
});

test('suntingan tersimpan sendiri ke IndexedDB sesudah jeda', async () => {
  await stored('a@x.com', 'LAMA');
  renderPage();
  await ready();
  await userEvent.type(screen.getByRole('textbox', { name: 'Serial LAMA' }), '2');
  await userEvent.tab();
  await waitFor(async () =>
    expect(await readDraftRecord('a@x.com')).toMatchObject({ rows: [{ serial: 'LAMA2' }] }),
  );
  expect(localStorage.length).toBe(0);
});

/** `saveBatch` tertahan sampai `answer` dipanggil; panggilan ke-n memakai jawaban ke-n. */
function holdSaves() {
  const held: {
    rows: { clientId: string; serial: string }[];
    resolve(): void;
    reject(error: Error): void;
  }[] = [];
  const base = apiMock.getMockImplementation() as (id: string) => Promise<unknown>;
  apiMock.mockImplementation(
    (id: string, input: { rows: { clientId: string; serial: string }[] }) => {
      if (id === 'serials.stickerOptions') return Promise.resolve({ stickers: [] });
      if (id !== 'serials.saveBatch') return base(id);
      return new Promise((resolve, reject) => {
        held.push({
          rows: input.rows,
          reject,
          resolve: () =>
            resolve({
              results: input.rows.map((row) => ({
                clientId: row.clientId,
                result: 'created',
                id: 's1',
                message: '',
                serial: '',
              })),
            }),
        });
      });
    },
  );
  return held;
}

const storedSerials = async () => {
  const record = await readDraftRecord('a@x.com');
  return ((record?.rows ?? []) as { serial: string }[]).map((row) => row.serial);
};

const saveStored = async (rows: ReturnType<typeof makeRow>[]) => {
  await writeDraftRecord({ owner: 'a@x.com', rows, mode: 'new', savedAt: '' });
};

async function saveAndLeave(held: unknown[]) {
  const view = renderPage();
  await ready();
  await userEvent.click(screen.getByRole('button', { name: /^Simpan/ }));
  const confirm = await screen.findByRole('alertdialog');
  await userEvent.click(within(confirm).getByRole('button', { name: /^Simpan/ }));
  await waitFor(() => expect(held).toHaveLength(1));
  view.unmount();
}

async function addSerial(serial: string) {
  await pickLink(screen, 'Tipe', 'Cisco C9200');
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Lokasi' })).toHaveValue('Jakarta (JKT)'),
  );
  await userEvent.click(await ready());
  await userEvent.paste(serial);
  await userEvent.keyboard('{Enter}');
}

test('ditinggalkan saat mengirim: baris baru di halaman kedua tidak hilang, yang tersimpan tidak kembali', async () => {
  await saveStored([makeRow('SATU', { mode: 'new' })]);
  const held = holdSaves();
  await saveAndLeave(held);
  renderPage();
  await ready();
  await addSerial('BARU1');
  held[0]?.resolve();
  await waitFor(() => expect(serialInput('SATU')).not.toBeInTheDocument());
  expect(serialInput('BARU1')).toBeInTheDocument();
  window.dispatchEvent(new Event('pagehide'));
  await waitFor(async () => expect(await storedSerials()).toEqual(['BARU1']));
});

test('jawaban tiba selagi halaman kedua masih memuat: baris tersimpan tidak tampil', async () => {
  await saveStored([makeRow('SATU', { mode: 'new' }), makeRow('LAIN', { mode: 'new' })]);
  const held = holdSaves();
  await saveAndLeave(held);
  renderPage();
  held[0]?.resolve();
  await ready();
  await waitFor(() => expect(serialInput('SATU')).not.toBeInTheDocument());
  await waitFor(async () => expect(await storedSerials()).toEqual([]));
});

test('ditinggalkan lalu sebagian gagal: hanya baris yang tersimpan yang dibuang', async () => {
  await saveStored([makeRow('TIGA', { mode: 'new' }), makeRow('DUA', { mode: 'recheck' })]);
  const held = holdSaves();
  await saveAndLeave(held);
  held[0]?.resolve();
  await waitFor(() => expect(held).toHaveLength(2));
  held[1]?.reject(new Error('putus'));
  await waitFor(async () => expect(await storedSerials()).toEqual(['DUA']));
});

const storedRows = async (owner = 'a@x.com') =>
  ((await readDraftRecord(owner))?.rows ?? []) as StagingRow[];

async function renameRow(from: string, to: string) {
  const input = screen.getByRole('textbox', { name: `Serial ${from}` });
  await userEvent.type(input, to, { initialSelectionStart: 0, initialSelectionEnd: from.length });
  await userEvent.tab();
}

test('ditinggalkan lalu putus: penanda kiriman tertulis ke draft tersimpan dan halaman yang terbuka', async () => {
  await saveStored([makeRow('PUTUS', { mode: 'new' })]);
  const held = holdSaves();
  await saveAndLeave(held);
  renderPage();
  await ready();
  await addSerial('BARU2');
  held[0]?.reject(new Error('putus'));
  await waitFor(async () =>
    expect(await storedRows()).toMatchObject([
      { serial: 'PUTUS', clientId: 'id-PUTUS', attempted: true, result: 'error' },
      { serial: 'BARU2' },
    ]),
  );
  expect((await storedRows())[0]?.sentKey).toContain('PUTUS');
  window.dispatchEvent(new Event('pagehide'));
  await waitFor(async () => expect((await storedRows())[0]).toMatchObject({ attempted: true }));
  expect(serialInput('BARU2')).toBeInTheDocument();
});

const SENDING = /Sedang dikirim/;
const save = () => screen.getByRole('button', { name: /^Simpan \d+ serial/ });
async function confirmSave() {
  await userEvent.click(save());
  const confirm = await screen.findByRole('alertdialog');
  await userEvent.click(within(confirm).getByRole('button', { name: /^Simpan/ }));
}

test('baris yang masih dikirim halaman lama terkunci, tak ikut dikirim lagi, baris lain tetap bisa', async () => {
  await saveStored([makeRow('EMPAT', { mode: 'new' })]);
  const held = holdSaves();
  await saveAndLeave(held);
  renderPage();
  await ready();
  expect(screen.getByText(SENDING)).toBeInTheDocument();
  for (const control of [
    serialInput('EMPAT') as HTMLElement,
    screen.getByRole('checkbox', { name: 'Pilih baris EMPAT' }),
    screen.getByRole('button', { name: 'Detail EMPAT' }),
    screen.getByRole('button', { name: 'Hapus EMPAT' }),
    screen.getByLabelText('Tanggal uji EMPAT'),
  ]) {
    expect(control).toBeDisabled();
  }
  // Dialog Detail dan tambah foto tak bisa dibuka pada baris terkunci.
  await userEvent.click(screen.getByRole('button', { name: 'Detail EMPAT' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  const row = serialInput('EMPAT')?.closest('tr') as HTMLElement;
  // Selain teks status (hanya baca), tak ada tombol baris yang aktif, termasuk tambah foto.
  for (const button of within(row).getAllByRole('button')) {
    if (button.dataset.testid !== 'clamped-text') expect(button).toBeDisabled();
  }
  expect(screen.getByRole('button', { name: /^Simpan 0 serial/ })).toBeDisabled();

  await addSerial('BARU3');
  expect(serialInput('BARU3')).toBeEnabled();
  await confirmSave();
  await waitFor(() => expect(held).toHaveLength(2));
  expect(held[1]?.rows.map((entry) => entry.serial)).toEqual(['BARU3']);
  held[1]?.resolve();
  await waitFor(() => expect(serialInput('BARU3')).not.toBeInTheDocument());
  expect(serialInput('EMPAT')).toBeDisabled();

  held[0]?.resolve();
  await waitFor(() => expect(serialInput('EMPAT')).not.toBeInTheDocument());
  await waitFor(async () => expect(await storedSerials()).toEqual([]));
});

test('kiriman lama putus: kunci lepas dan suntingan dikirim dengan clientId baru', async () => {
  await saveStored([makeRow('ENAM', { mode: 'new' })]);
  const held = holdSaves();
  await saveAndLeave(held);
  renderPage();
  await ready();
  expect(serialInput('ENAM')).toBeDisabled();
  held[0]?.reject(new Error('putus'));
  await waitFor(() => expect(serialInput('ENAM')).toBeEnabled());
  expect(screen.queryByText(SENDING)).not.toBeInTheDocument();
  await renameRow('ENAM', 'TUJUH');
  await confirmSave();
  await waitFor(() => expect(held).toHaveLength(2));
  expect(held[1]?.rows[0]).toMatchObject({ serial: 'TUJUH' });
  expect(held[1]?.rows[0]?.clientId).not.toBe('id-ENAM');
  held[1]?.resolve();
  await waitFor(() => expect(serialInput('TUJUH')).not.toBeInTheDocument());
  // Tulisan draft yang masih mengantre tidak boleh bocor ke tes berikutnya.
  await waitFor(async () => expect(await storedSerials()).toEqual([]));
});

test('gerbang Barang Masuk tidak membuang baris terkunci; dibuang sesudah kiriman gagal', async () => {
  await saveStored([makeRow('LIMA', { mode: 'new', itemId: 'i1' })]);
  const held = holdSaves();
  let reject = false;
  const base = apiMock.getMockImplementation() as (id: string, input: unknown) => Promise<unknown>;
  apiMock.mockImplementation((id: string, input: { items: object[] }) =>
    id === 'arrivals.checkSerials'
      ? Promise.resolve(
          input.items.map((item) =>
            reject ? { ...item, ok: false, message: 'Tipe tidak cocok' } : { ...item, ok: true },
          ),
        )
      : base(id, input),
  );
  await saveAndLeave(held);
  reject = true;
  apiMock.mockClear();
  const rejected = vi.spyOn(toast, 'error');
  renderPage();
  await ready();
  await waitFor(() =>
    expect(apiMock).toHaveBeenCalledWith('arrivals.checkSerials', expect.anything()),
  );
  expect(await screen.findByText(/Sedang dikirim/)).toBeInTheDocument();
  // Baris belum boleh dinyatakan ditolak selagi masih dikirim.
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(rejected).not.toHaveBeenCalled();
  expect(serialInput('LIMA')).toBeDisabled();
  held[0]?.reject(new Error('putus'));
  await waitFor(() => expect(serialInput('LIMA')).not.toBeInTheDocument());
  expect(rejected).toHaveBeenCalled();
  rejected.mockRestore();
  await waitFor(async () => expect(await storedSerials()).toEqual([]));
});

test('Simpan dari penjaga keluar saat semua baris masih dikirim memberi tahu', async () => {
  await saveStored([makeRow('DELAPAN', { mode: 'new' })]);
  const held = holdSaves();
  await saveAndLeave(held);
  const handleRef: { current: RecordPageHandle | null } = { current: null };
  const warned = vi.spyOn(toast, 'warning');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordPage handleRef={handleRef} />
    </QueryClientProvider>,
  );
  await ready();
  await expect(handleRef.current?.save()).resolves.toBe(false);
  expect(warned).toHaveBeenCalledWith(expect.stringContaining('masih dikirim'), expect.anything());
  expect(held).toHaveLength(1);
  warned.mockRestore();
  held[0]?.resolve();
  await waitFor(() => expect(serialInput('DELAPAN')).not.toBeInTheDocument());
  await waitFor(async () => expect(await storedSerials()).toEqual([]));
});

test('mencari di draft selagi baris terpilih dikirim tidak merender tanpa henti', async () => {
  await saveStored([makeRow('SATU', { mode: 'new' }), makeRow('DUA', { mode: 'new' })]);
  const held = holdSaves();
  renderPage();
  await ready();
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Pilih baris SATU' }));
  await confirmSave();
  await waitFor(() => expect(held).toHaveLength(1));
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await userEvent.type(screen.getByRole('searchbox', { name: 'Cari di draft' }), 'DUA');
  await new Promise((resolve) => setTimeout(resolve, 50));
  const depth = errors.mock.calls.filter((call) =>
    String(call[0]).includes('Maximum update depth'),
  );
  errors.mockRestore();
  expect(depth).toHaveLength(0);
  held[0]?.resolve();
  await waitFor(async () => expect(await storedSerials()).toEqual([]));
});

test('serial yang masih diperiksa ikut ditunggu saat Simpan walau semua baris lain terkunci', async () => {
  await saveStored([makeRow('SEMBILAN', { mode: 'new' })]);
  const held = holdSaves();
  await saveAndLeave(held);
  const handleRef: { current: RecordPageHandle | null } = { current: null };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordPage handleRef={handleRef} />
    </QueryClientProvider>,
  );
  await ready();
  const warned = vi.spyOn(toast, 'warning');
  const base = apiMock.getMockImplementation() as (id: string, input: unknown) => Promise<unknown>;
  // Hanya pemeriksaan pertama (saat scan) yang tertahan.
  let checked: (() => void) | undefined;
  apiMock.mockImplementation((id: string, input: unknown) =>
    id === 'serials.lookupMany' && checked === undefined
      ? new Promise((resolve) => {
          checked = () => resolve({ found: [] });
        })
      : base(id, input),
  );
  await addSerial('BARU9');
  expect(serialInput('BARU9')).not.toBeInTheDocument();
  void handleRef.current?.save();
  (checked as (() => void) | undefined)?.();
  const confirm = await screen.findByRole('alertdialog');
  expect(warned).not.toHaveBeenCalledWith(
    expect.stringContaining('masih dikirim'),
    expect.anything(),
  );
  warned.mockRestore();
  await userEvent.click(within(confirm).getByRole('button', { name: /^Simpan/ }));
  await waitFor(() => expect(held).toHaveLength(2));
  for (const request of held) request.resolve();
  await waitFor(async () => expect(await storedSerials()).toEqual([]));
});

test('serial yang diperiksa ternyata sudah tercatat: Simpan tetap memberi tahu baris lain masih dikirim', async () => {
  await saveStored([makeRow('SEPULUH', { mode: 'new' })]);
  const held = holdSaves();
  await saveAndLeave(held);
  const handleRef: { current: RecordPageHandle | null } = { current: null };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordPage handleRef={handleRef} />
    </QueryClientProvider>,
  );
  await ready();
  const base = apiMock.getMockImplementation() as (id: string, input: unknown) => Promise<unknown>;
  let answer: (() => void) | undefined;
  apiMock.mockImplementation((id: string, input: unknown) =>
    id === 'serials.lookupMany' && answer === undefined
      ? new Promise((resolve) => {
          answer = () => resolve({ found: [existing('TERCATAT')] });
        })
      : base(id, input),
  );
  await addSerial('TERCATAT');
  const warned = vi.spyOn(toast, 'warning');
  const saved = handleRef.current?.save();
  (answer as (() => void) | undefined)?.();
  await expect(saved).resolves.toBe(false);
  expect(serialInput('TERCATAT')).not.toBeInTheDocument();
  expect(warned).toHaveBeenCalledWith(expect.stringContaining('masih dikirim'), expect.anything());
  warned.mockRestore();
  held[0]?.resolve();
  await waitFor(async () => expect(await storedSerials()).toEqual([]));
});
