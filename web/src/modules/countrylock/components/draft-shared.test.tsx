// Satu draft dipakai dua tampilan sekaligus di halaman Country Lock: tab "Draft Serial" dan dialog Catat.

import type { MeDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { hasUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { makeRow, optionsApi, testMe } from '@/modules/serial/test-support';
import { mockMatchMedia } from '@/test/match-media';
import { createFakeBridge, type FakeBridge } from '../fake-bridge';
import { type DraftRows, useDraftRows } from '../use-draft-rows';

const apiMock = vi.hoisted(() => vi.fn());
const prepareImageMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('@/modules/files/image', () => ({ prepareImage: prepareImageMock }));
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
    loading: vi.fn(),
  },
}));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { useDraftProofUploads } from '@/modules/serial/lib/use-draft-proof-uploads';
import { RecordDialog } from './record-dialog';
import { DraftPanel } from './workbench/draft-panel';

type Held = { ok: () => void; fail: () => void };
let uploads: Held[] = [];
let aborted = 0;
/** Panggilan `serials.saveBatch` yang ditahan. */
let saves: { rows: { clientId: string }[]; answer: () => void }[] = [];
let failLookups: (() => void)[] = [];
let proofQueue: ReturnType<typeof useDraftProofUploads>;
/** Jawaban `serials.lookupMany`: ditahan sampai tes melepasnya. */
let lookups: { numbers: string[]; answer: (found: unknown[]) => void }[] = [];
let holdLookups = false;
let media: ReturnType<typeof mockMatchMedia>;

beforeEach(() => {
  localStorage.clear();
  uploads = [];
  lookups = [];
  saves = [];
  failLookups = [];
  holdLookups = false;
  aborted = 0;
  media = mockMatchMedia(true);
  me = testMe();
  prepareImageMock.mockResolvedValue({
    mime: 'image/webp',
    bytes: new Uint8Array(3),
    width: 10,
    height: 10,
  });
  apiMock.mockImplementation(
    (id: string, input: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
      if (id === 'serials.lookupMany') {
        const numbers = input.serials as string[];
        return new Promise((resolve, reject) => {
          failLookups.push(() => reject(new Error('putus')));
          lookups.push({ numbers, answer: (found) => resolve({ found }) });
          if (!holdLookups) resolve({ found: [] });
        });
      }
      if (id === 'serials.saveBatch') {
        const rows = input.rows as { clientId: string }[];
        return new Promise((resolve) => {
          saves.push({
            rows,
            answer: () =>
              resolve({
                results: rows.map((row) => ({
                  clientId: row.clientId,
                  result: 'created',
                  id: 'x',
                })),
              }),
          });
        });
      }
      if (id === 'arrivals.checkSerials') {
        return Promise.resolve((input.items as unknown[]).map(() => ({ ok: true })));
      }
      if (id !== 'serialProofs.upload') return optionsApi(id, input);
      return new Promise((resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          aborted += 1;
          reject(new DOMException('Dibatalkan', 'AbortError'));
        });
        uploads.push({
          ok: () =>
            resolve({
              id: `up${uploads.length}`,
              state: 'draft',
              mime: 'image/webp',
              size: 100,
              width: 10,
              height: 10,
              filename: 'bukti.webp',
              error: null,
            }),
          fail: () => reject(new Error('putus')),
        });
      });
    },
  );
});

afterEach(() => {
  media.restore();
  vi.restoreAllMocks();
  apiMock.mockReset();
});

let draft: DraftRows;
let controls: {
  setDialog(open: boolean): void;
  setPanel(shown: boolean): void;
  setActive(on: boolean): void;
};

/** Seperti halaman Country Lock: satu draft + satu antrean foto, tab (bisa dilepas) dan dialog. */
function Host({ bridge, dialog = false }: { bridge: FakeBridge; dialog?: boolean }) {
  draft = useDraftRows(bridge);
  const proof = useDraftProofUploads(draft.replace);
  proofQueue = proof;
  const [open, setDialog] = useState(dialog);
  const [panel, setPanel] = useState(true);
  const [active, setActive] = useState(true);
  controls = { setDialog, setPanel, setActive };
  if (draft.status !== 'ready') return null;
  const control = {
    rows: draft.rows,
    replace: draft.replace,
    saveFailed: draft.saveFailed,
    proof,
  };
  return (
    <>
      {panel ? (
        <DraftPanel
          draft={control}
          catalog={null}
          canRecord
          active={active && !open}
          note=""
          onRecord={() => setDialog(true)}
        />
      ) : null}
      <RecordDialog open={open} onOpenChange={setDialog} draft={control} />
    </>
  );
}

async function renderHost(serials: string[], props: { dialog?: boolean } = {}) {
  const bridge = createFakeBridge();
  bridge.draftRows.push(...serials.map((serial) => makeRow(serial)));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Host bridge={bridge} {...props} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(draft.status).toBe('ready'));
  return bridge;
}

const existing = (serial: string) => ({
  serial,
  id: `s-${serial}`,
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  buId: 'b1',
  buCode: 'BU1',
  status: 'good',
  hasOpenCase: false,
  proofRequired: false,
  proofMin: 0,
  recheckBuIds: ['b1'],
});

const serialsIn = (bridge: FakeBridge) =>
  bridge.draftRows.map((row) => (row as { serial: string }).serial);

const inject = (serial: string) =>
  draft.addInjected({
    serial,
    itemId: 'i1',
    itemLabel: 'Cisco C9200',
    buId: 'b1',
    buLabel: 'BU1',
    locationId: 'l1',
    locationLabel: 'Jakarta (JKT)',
  } as Parameters<DraftRows['addInjected']>[0]);

test('jawaban lookup yang tiba sesudah inject (sebelum render ulang) tak menghapus baris hasil inject', async () => {
  holdLookups = true;
  const bridge = await renderHost(['AAA111'], { dialog: true });
  await waitFor(() => expect(lookups.length).toBeGreaterThan(0));

  await act(async () => {
    void inject('INJ999');
    for (const lookup of lookups) lookup.answer([existing('AAA111')]);
    await new Promise((done) => setTimeout(done, 0));
  });

  expect(draft.rows.map((row) => row.serial)).toEqual(['AAA111', 'INJ999']);
  expect(draft.rows[0]?.existing?.id).toBe('s-AAA111');
  await waitFor(() => expect(serialsIn(bridge)).toEqual(['AAA111', 'INJ999']));
});

test('dialog sudah ditutup saat jawabannya tiba: baris yang di-inject sesudahnya tetap ada', async () => {
  holdLookups = true;
  const bridge = await renderHost(['AAA111'], { dialog: true });
  await waitFor(() => expect(lookups.length).toBeGreaterThan(0));
  act(() => controls.setPanel(false));
  act(() => controls.setDialog(false));
  await act(async () => {
    await inject('INJ999');
  });
  await act(async () => {
    for (const lookup of lookups) lookup.answer([existing('AAA111')]);
    await new Promise((done) => setTimeout(done, 0));
  });

  expect(draft.rows.map((row) => row.serial)).toEqual(['AAA111', 'INJ999']);
  await waitFor(() => expect(serialsIn(bridge)).toEqual(['AAA111', 'INJ999']));
});

/** Membuka dialog foto baris AAA111 di tab, memilih satu berkas, dan menekan Tambahkan. */
async function addPhotoInTab() {
  await userEvent.click(await screen.findByRole('button', { name: /^Foto \(\d+\), AAA111$/ }));
  const picker = await screen.findByRole('alertdialog', { name: 'Foto bukti' });
  const input = picker.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File([new Uint8Array(4)], 'f.jpg', { type: 'image/jpeg' })] },
  });
  await userEvent.click(await screen.findByRole('button', { name: /^Tambahkan \(1\)/ }));
  await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Foto bukti' })).toBeNull());
  await waitFor(() => expect(uploads).toHaveLength(1));
}

const recordDialog = () => screen.getByRole('dialog', { name: 'Catat Serial Number' });
const saveButton = () => within(recordDialog()).getByRole('button', { name: /^Simpan 1 serial/ });

test('unggahan dari tab menahan Simpan di dialog, juga sesudah gagal', async () => {
  await renderHost(['AAA111']);
  await addPhotoInTab();
  act(() => controls.setDialog(true));
  await waitFor(() => expect(saveButton()).toBeDisabled());
  expect(hasUnsavedChanges()).toBe(false); // berjalan = penulisan, bukan isian belum disimpan

  act(() => uploads[0]?.fail());
  await waitFor(() => expect(hasUnsavedChanges()).toBe(true));
  expect(saveButton()).toBeDisabled();
});

test('menyembunyikan panel tak membatalkan unggahan; fotonya masuk ke baris', async () => {
  await renderHost(['AAA111']);
  await addPhotoInTab();
  act(() => controls.setPanel(false));
  expect(aborted).toBe(0);
  await act(async () => uploads[0]?.ok());
  await waitFor(() => expect(draft.rows[0]?.proofPhotos).toHaveLength(1));
});

test('menutup dialog Catat tak membatalkan unggahan dan tak perlu konfirmasi', async () => {
  await renderHost(['AAA111']);
  await addPhotoInTab();
  act(() => controls.setDialog(true));
  await screen.findByRole('dialog', { name: 'Catat Serial Number' });
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(aborted).toBe(0);
});

const many = Array.from({ length: 150 }, (_, i) => `SN${String(i).padStart(4, '0')}`);
const selectedCount = () => draft.rows.filter((row) => row.selected).length;

test('150 baris: Pilih semua di dialog memilih semuanya, juga saat tab punya teks cari', async () => {
  await renderHost(many);
  await userEvent.type(
    within(screen.getByRole('region', { name: 'Draft Serial' })).getByRole('searchbox', {
      name: 'Cari di draft',
    }),
    'SN0001',
  );
  act(() => controls.setDialog(true));
  await screen.findByRole('dialog', { name: 'Catat Serial Number' });
  await userEvent.click(
    within(recordDialog()).getByRole('checkbox', { name: 'Pilih semua baris' }),
  );
  await waitFor(() => expect(selectedCount()).toBe(150));
  // Tab yang tak aktif tak boleh melepas pilihan sesudah render berikutnya.
  await act(async () => new Promise((done) => setTimeout(done, 0)));
  expect(selectedCount()).toBe(150);
}, 30_000);

test('tab tak aktif selagi dialog terbuka: serial hanya dicek sekali', async () => {
  await renderHost(['AAA111'], { dialog: true });
  await waitFor(() => expect(lookups.length).toBeGreaterThan(0));
  await act(async () => new Promise((done) => setTimeout(done, 600)));
  expect(lookups).toHaveLength(1);
});

async function confirmSave() {
  const confirm = await screen.findByRole('alertdialog', { name: 'Simpan catatan ini?' });
  await userEvent.click(within(confirm).getByRole('button', { name: 'Simpan' }));
}

test('menutup dialog selagi pengecekan sebelum konfirmasi tak meninggalkan draft terkunci', async () => {
  await renderHost(['AAA111'], { dialog: true });
  await waitFor(() => expect(saveButton()).toBeEnabled());
  holdLookups = true;
  const before = lookups.length;
  await userEvent.click(saveButton());
  await waitFor(() => expect(lookups.length).toBeGreaterThan(before));
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await act(async () => {
    for (const lookup of lookups) lookup.answer([]);
  });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Foto \(\d+\), AAA111$/ })).toBeEnabled(),
  );
  expect(saves).toHaveLength(0);
});

test('menutup dialog selagi menyimpan: tab dan dialog baru terkunci, tanpa kiriman kedua atau unggahan yatim', async () => {
  await renderHost(['AAA111'], { dialog: true });
  await waitFor(() => expect(saveButton()).toBeEnabled());
  await userEvent.click(saveButton());
  await confirmSave();
  await waitFor(() => expect(saves).toHaveLength(1));
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('button', { name: /^Foto \(\d+\), AAA111$/ })).toBeDisabled();

  act(() => controls.setDialog(true));
  await screen.findByRole('dialog', { name: 'Catat Serial Number' });
  expect(
    within(recordDialog()).getByRole('button', { name: /^(Simpan|Menyimpan)/ }),
  ).toBeDisabled();
  expect(saves).toHaveLength(1);

  // Unggahan yang tetap lolos ke baris itu dibatalkan bersama barisnya.
  const owner = saves[0]?.rows[0]?.clientId ?? '';
  act(() =>
    proofQueue.uploads
      .forOwner(owner)
      .add([{ key: 'k1', file: new File(['x'], 'f.jpg', { type: 'image/jpeg' }), name: 'f.jpg' }]),
  );
  await act(async () => saves[0]?.answer());
  await waitFor(() => expect(draft.rows).toHaveLength(0));
  await waitFor(() => expect(proofQueue.uploads.entries).toHaveLength(0));
});

test('pencarian yang gagal sesudah tab nonaktif tak menjadwalkan ulang', async () => {
  holdLookups = true;
  await renderHost(['AAA111']);
  await waitFor(() => expect(lookups).toHaveLength(1));
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    act(() => controls.setActive(false));
    const before = lookups.length;
    await act(async () => failLookups[0]?.());
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(lookups.length).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});
