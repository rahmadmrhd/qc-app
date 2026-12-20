import type { MeDto, WarehouseSerialDto, WarehouseSubmitInput } from '@shared/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mockMatchMedia } from '@/test/match-media';
import { renderInRouter } from '@/test/render-in-router';
import { makeNewRow } from '../lib/draft';
import { enableWarehouseDraftWrites, writeWarehouseDraft } from '../lib/draft-store';
import { whItem, whMe, whSerial } from '../lib/test-support';

// Serial pair di Keluar Gudang: satu baris = satu unit, nomor mana pun menemukan unitnya (keputusan pemilik 2026-12-13).

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('@/modules/markdown/wysiwyg-editor', () => ({
  WysiwygEditor: (props: { id: string; value: string; onChange: (v: string) => void }) => (
    <textarea
      id={props.id}
      aria-label="Isi catatan"
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
    loading: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  },
}));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { DispatchPage } from './dispatch-page';

let media: ReturnType<typeof mockMatchMedia>;
let lookupResult: WarehouseSerialDto[] = [];
const lookupCalls: string[][] = [];
const submitCalls: WarehouseSubmitInput[] = [];

const pairItem = () => whItem({ serialCount: 2 });

function api(id: string, input: Record<string, unknown>) {
  switch (id) {
    case 'serialWarehouse.options':
      return Promise.resolve({
        locations: [{ id: 'loc1', name: 'Gudang 1' }],
        customers: [],
        inactiveCustomerNames: [],
      });
    case 'serialWarehouse.itemOptions':
      return Promise.resolve({ items: [pairItem()], nextCursor: null });
    case 'serialWarehouse.serials':
      return Promise.resolve({ items: [], nextCursor: null });
    case 'serialWarehouse.lookup': {
      lookupCalls.push(input.serials as string[]);
      const wanted = new Set(input.serials as string[]);
      return Promise.resolve({
        found: lookupResult.filter(
          (dto) => wanted.has(dto.serial) || wanted.has(dto.serial2 ?? ''),
        ),
      });
    }
    case 'serialWarehouse.orderOptions':
      return Promise.resolve({ items: [], nextCursor: null });
    case 'serialWarehouse.handoverCandidates':
      return Promise.resolve({ linked: [], items: [], nextCursor: null });
    case 'serialWarehouse.submit': {
      const body = input as unknown as WarehouseSubmitInput;
      submitCalls.push(body);
      return Promise.resolve({
        dispatchId: 'd1',
        status: 'done',
        chunksReceived: 1,
        chunkCount: 1,
        created: 0,
        skipped: [],
        serials: body.rows.map((row) => row.serial),
        serials2: body.rows.map((row) => row.serial2 ?? ''),
        skippedTotal: [],
      });
    }
    case 'arrivals.checkSerials':
      return Promise.resolve((input.items as unknown[]).map(() => ({ ok: true })));
    default:
      return Promise.resolve(null);
  }
}

function seed(rows: ReturnType<typeof makeNewRow>[]) {
  writeWarehouseDraft('wh@x.com', {
    v: 1,
    itemId: 'item1',
    filters: { buId: 'bu1', locationId: 'loc1', testDate: '2026-12-14', hideRecorded: false },
    rows,
  });
}

const newRow = (serial: string, serial2?: string) =>
  makeNewRow({
    serial,
    ...(serial2 ? { serial2 } : {}),
    itemId: 'item1',
    buId: 'bu1',
    locationId: 'loc1',
    testDate: '2026-12-14',
  });

async function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderInRouter(<DispatchPage onCancel={vi.fn()} />, { client });
}

beforeEach(() => {
  localStorage.clear();
  enableWarehouseDraftWrites();
  submitCalls.length = 0;
  lookupCalls.length = 0;
  lookupResult = [];
  me = whMe(['bu1']);
  media = mockMatchMedia(true);
  apiMock.mockImplementation(api);
});

afterEach(() => {
  window.innerWidth = 1024;
  media.restore();
  apiMock.mockReset();
});

async function scan(text: string) {
  const input = await screen.findByRole('textbox', { name: 'Serial Number' });
  await userEvent.type(input, `${text}{Enter}`);
}

test('scan berpasangan: nomor pertama jadi baris belum lengkap, nomor kedua melengkapinya', async () => {
  seed([]);
  await renderPage();
  await scan('aaa1');
  expect(await screen.findByText('Serial ke-2 belum diisi')).toBeInTheDocument();
  // Belum lengkap menahan Simpan.
  expect(screen.getByRole('button', { name: /Simpan \(1\)/ })).toBeDisabled();
  await scan('bbb1');
  await waitFor(() => expect(screen.queryByText('Serial ke-2 belum diisi')).toBeNull());
  expect(screen.getByText('AAA1')).toBeInTheDocument();
  expect(screen.getByText('BBB1')).toBeInTheDocument();
  // Satu unit = satu baris = satu centang.
  expect(screen.getByRole('button', { name: /Simpan \(1\)/ })).toBeEnabled();
  expect(screen.getAllByRole('checkbox', { name: /^Pilih (AAA1|BBB1)/ })).toHaveLength(1);
});

test('tempel dua kolom dari Excel (dipisah TAB) menjadi satu unit lengkap', async () => {
  seed([]);
  await renderPage();
  const input = await screen.findByRole('textbox', { name: 'Serial Number' });
  await userEvent.click(input);
  await userEvent.paste('AAA2\tBBB2');
  expect(await screen.findByText('AAA2')).toBeInTheDocument();
  expect(screen.getByText('BBB2')).toBeInTheDocument();
  expect(screen.queryByText('Serial ke-2 belum diisi')).toBeNull();
  expect(screen.getByRole('button', { name: /Simpan \(1\)/ })).toBeEnabled();
});

test('scan SN 2 dari unit yang sudah ada memilih unit itu, bukan baris baru', async () => {
  seed([]);
  lookupResult = [whSerial({ id: 'u1', serial: 'EX-A', serial2: 'EX-B' })];
  await renderPage();
  await scan('ex-b');
  expect(await screen.findByText('EX-A')).toBeInTheDocument();
  expect(screen.getByText('EX-B')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Simpan \(1\)/ })).toBeEnabled();
  // Memindai nomor lain unit yang sama = duplikat, bukan baris kedua.
  await scan('ex-a');
  await waitFor(() => expect(screen.getByText(/sudah ada di pilihan/)).toBeInTheDocument());
  expect(screen.getByRole('button', { name: /Simpan \(1\)/ })).toBeEnabled();
});

test('dua nomor satu baris yang milik unit berbeda ditolak', async () => {
  seed([]);
  lookupResult = [
    whSerial({ id: 'u1', serial: 'P-A', serial2: 'P-B' }),
    whSerial({ id: 'u2', serial: 'Q-A', serial2: 'Q-B' }),
  ];
  await renderPage();
  const input = await screen.findByRole('textbox', { name: 'Serial Number' });
  await userEvent.click(input);
  await userEvent.paste('P-A\tQ-A');
  expect(await screen.findByText(/bukan satu unit/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Simpan \(0\)/ })).toBeDisabled();
});

test('kiriman membawa serial2 per unit; hitungan Simpan menghitung unit', async () => {
  seed([newRow('AAA3', 'BBB3'), newRow('AAA4', 'BBB4')]);
  await renderPage();
  await userEvent.click(await screen.findByRole('button', { name: /Simpan \(2\)/ }));
  await userEvent.click(await screen.findByRole('button', { name: 'Simpan & salin' }));
  const confirm = screen.queryByRole('button', { name: 'Simpan' });
  if (confirm) await userEvent.click(confirm);
  await waitFor(() => expect(submitCalls).toHaveLength(1));
  expect(submitCalls[0]?.header.total).toBe(2);
  expect(submitCalls[0]?.rows).toMatchObject([
    { kind: 'new', serial: 'AAA3', serial2: 'BBB3' },
    { kind: 'new', serial: 'AAA4', serial2: 'BBB4' },
  ]);
});

test('mode Per kolom: semua SN 1 dulu (baris belum lengkap menahan Simpan), lalu "Mulai kolom SN 2" mengisi SN 2 berurutan', async () => {
  localStorage.setItem(`qc.serial.pairmode:${me.email}`, 'columns');
  seed([]);
  await renderPage();
  expect(await screen.findByText('Berikutnya: baris baru, SN 1')).toBeInTheDocument();
  await scan('col1');
  await scan('col2');
  // Fase 1: nomor kedua tetap baris baru, bukan SN 2 baris pertama.
  await waitFor(() => expect(screen.getAllByText('Serial ke-2 belum diisi')).toHaveLength(2));
  expect(screen.getByRole('button', { name: /Simpan \(2\)/ })).toBeDisabled();

  await userEvent.click(screen.getByRole('button', { name: 'Mulai kolom SN 2' }));
  expect(await screen.findByText('Berikutnya: baris 1, SN 2')).toBeInTheDocument();
  await scan('col1b');
  expect(await screen.findByText('Berikutnya: baris 2, SN 2')).toBeInTheDocument();
  // Satu unit masih belum lengkap: Simpan tetap tertahan.
  expect(screen.getByRole('button', { name: /Simpan \(2\)/ })).toBeDisabled();
  await scan('col2b');
  await waitFor(() => expect(screen.queryByText('Serial ke-2 belum diisi')).toBeNull());
  expect(screen.getByRole('button', { name: /Simpan \(2\)/ })).toBeEnabled();
  expect(screen.getByText('Semua SN 2 sudah terisi')).toBeInTheDocument();
  // Semua slot terisi: scan tambahan pada fase SN 2 ditolak, tak jadi baris baru.
  await scan('extra');
  expect(await screen.findByText('Semua baris sudah terisi nomor ke-2')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Simpan \(2\)/ })).toBeEnabled();
});

test('mode Berpasangan (bawaan): petunjuk menunjuk slot berikutnya dan tak ada tombol kolom', async () => {
  seed([]);
  await renderPage();
  expect(await screen.findByText('Berikutnya: baris baru, SN 1')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Mulai kolom SN 2' })).toBeNull();
  await scan('pw1');
  expect(await screen.findByText('Berikutnya: baris 1, SN 2')).toBeInTheDocument();
});
