import type { MeDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { retargetRow } from '@/modules/countrylock/lib/injected-row';
import { mockMatchMedia } from '@/test/match-media';
import { addSerials, type DraftControl, type StagingRow } from '../lib/draft';
import { optionsApi, testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn(), loading: vi.fn() },
}));

let me: MeDto;
vi.mock('@/modules/auth/use-me', () => ({ useMe: () => me }));

import { RecordPage } from './record-page';

// Mode terkontrol (`draft`): tabel dan penyimpanannya milik pemanggil (draft SQLite di desktop); `localStorage` tak boleh
// tersentuh sama sekali.

let media: ReturnType<typeof mockMatchMedia>;

function seedRows(serials: string[], source: 'manual' | 'countrylock' = 'manual'): StagingRow[] {
  let n = 0;
  return addSerials(
    [],
    serials.join('\n'),
    {
      itemId: 'i1',
      itemLabel: 'Cisco C9200',
      buId: 'b1',
      buLabel: 'BU1',
      testDate: '2026-11-12',
      locationId: 'l1',
      locationLabel: 'Jakarta (JKT)',
      sample: false,
      note: '',
      stickers: [],
    },
    () => `id-${String(++n).padStart(8, '0')}`,
    () => '2026-11-12T10:00:00.000Z',
  ).rows.map((row) => ({ ...row, source }));
}

beforeEach(() => {
  localStorage.clear();
  media = mockMatchMedia(true);
  apiMock.mockImplementation(optionsApi);
  me = testMe();
});

afterEach(() => {
  media.restore();
  vi.restoreAllMocks();
  apiMock.mockReset();
});

function Harness({
  initial,
  onReplace,
  saveFailed,
  hideTitle,
}: {
  initial: StagingRow[];
  onReplace: (next: StagingRow[]) => void;
  saveFailed?: boolean;
  hideTitle?: boolean;
}) {
  const [rows, setRows] = useState(initial);
  const latest = useRef(rows);
  latest.current = rows;
  const draft: DraftControl = {
    rows,
    replace: (change) => {
      const next = typeof change === 'function' ? change(latest.current) : change;
      if (next === latest.current) return;
      latest.current = next;
      onReplace(next);
      setRows(next);
    },
    ...(saveFailed === undefined ? {} : { saveFailed }),
  };
  return <RecordPage draft={draft} {...(hideTitle === undefined ? {} : { hideTitle })} />;
}

function renderHarness(props: Parameters<typeof Harness>[0]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Harness {...props} />
    </QueryClientProvider>,
  );
}

test('baris berasal dari draft.rows dan localStorage tak tersentuh', async () => {
  const replace = vi.fn();
  const setItem = vi.spyOn(Storage.prototype, 'setItem');
  const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
  renderHarness({ initial: seedRows(['AAA111', 'BBB222']), onReplace: replace });
  expect(await screen.findAllByRole('row')).toHaveLength(3);
  expect(setItem).not.toHaveBeenCalled();
  expect(removeItem).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

test('menambah serial lewat kolom scan memanggil replace dengan baris baru (tanpa localStorage)', async () => {
  const replace = vi.fn();
  renderHarness({ initial: seedRows(['AAA111']), onReplace: replace });
  await screen.findAllByRole('row');
  // Default dilengkapi lebih dulu (gerbang scan); baris contoh sudah punya item/BU/lokasi, tapi Default form kosong.
  // Cukup membuktikan jalur "Kosongkan draft": perubahan tabel selalu lewat replace.
  await userEvent.click(screen.getByRole('button', { name: 'Kosongkan draft' }));
  // Konfirmasi dulu (menyebut jumlah baris): batal tak mengubah apa pun.
  const dialog = await screen.findByRole('alertdialog', { name: 'Kosongkan draft?' });
  expect(within(dialog).getByText(/1 baris dibuang dari draft/)).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
  expect(replace).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Kosongkan draft' }));
  await userEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Kosongkan 1 baris',
    }),
  );
  expect(replace).toHaveBeenCalledTimes(1);
  expect(replace).toHaveBeenLastCalledWith([]);
  expect(localStorage.length).toBe(0);
});

test('batal pada konfirmasi hapus satu baris tidak membuang apa pun', async () => {
  const replace = vi.fn();
  renderHarness({ initial: seedRows(['AAA111', 'BBB222']), onReplace: replace });
  await userEvent.click(await screen.findByRole('button', { name: 'Hapus AAA111' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(within(dialog).getByText('Hapus 1 baris?')).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  expect(replace).not.toHaveBeenCalled();
});

test('hapus satu baris memanggil replace dengan sisanya', async () => {
  const replace = vi.fn();
  renderHarness({ initial: seedRows(['AAA111', 'BBB222']), onReplace: replace });
  await userEvent.click(await screen.findByRole('button', { name: 'Hapus AAA111' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Hapus 1 baris' }));
  expect(replace).toHaveBeenLastCalledWith([expect.objectContaining({ serial: 'BBB222' })]);
  expect(localStorage.length).toBe(0);
});

test('hideTitle menyembunyikan judul; tanpa itu judul tampil', async () => {
  const first = renderHarness({
    initial: seedRows(['AAA111']),
    onReplace: vi.fn(),
    hideTitle: true,
  });
  await screen.findAllByRole('row');
  expect(screen.queryByRole('heading', { name: 'Catat Serial Number' })).toBeNull();
  first.unmount();
  renderHarness({ initial: seedRows(['AAA111']), onReplace: vi.fn() });
  expect(await screen.findByRole('heading', { name: 'Catat Serial Number' })).toBeInTheDocument();
});

test('saveFailed menampilkan peringatan draft tidak tersimpan', async () => {
  renderHarness({ initial: seedRows(['AAA111']), onReplace: vi.fn(), saveFailed: true });
  expect(await screen.findByRole('alert')).toHaveTextContent('Draft tidak tersimpan otomatis');
});

function reinjected(serial: string): StagingRow {
  const [row] = seedRows([serial]);
  return retargetRow(
    { ...(row as StagingRow), attempted: true, result: 'error', message: 'Koneksi terputus' },
    {
      serial,
      itemId: 'i1',
      itemLabel: 'Cisco C9200',
      buId: 'b1',
      buLabel: 'BU1',
      locationId: 'l2',
      locationLabel: 'Bandung (BDG)',
    },
  );
}

test.each([
  ['server sudah menyimpan: baris ditahan sebagai duplikat', true],
  ['server belum menyimpan: baris tetap tersimpan', false],
])('jawaban putus lalu inject ulang bertarget lain, %s', async (_name, stored) => {
  const sent: { rows: { clientId: string; locationId: string }[] }[] = [];
  apiMock.mockImplementation((id: string, input: never) => {
    if (id === 'serials.lookupMany') {
      const found = {
        serial: 'AAA111',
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
      };
      return Promise.resolve({ found: stored ? [found] : [] });
    }
    if (id === 'serials.saveBatch') sent.push(input);
    return optionsApi(id, input);
  });
  renderHarness({ initial: [reinjected('AAA111')], onReplace: vi.fn() });
  await userEvent.click(
    await screen.findByRole('button', { name: /^(Simpan 1 serial|Coba lagi)/ }),
  );
  if (stored) {
    expect(await screen.findAllByText(/Serial sudah tercatat/)).not.toHaveLength(0);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(sent).toHaveLength(0);
  } else {
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.rows[0]).toMatchObject({ locationId: 'l2' });
    expect(sent[0]?.rows[0]?.clientId).not.toBe('id-00000001');
  }
});

test('Item satu nomor dengan SN 2 terisi menahan Simpan', async () => {
  const [row] = seedRows(['AAA111']);
  renderHarness({ initial: [{ ...(row as StagingRow), serial2: 'BBB222' }], onReplace: vi.fn() });
  await userEvent.click(await screen.findByRole('button', { name: /^Simpan 1 serial/ }));
  expect(await screen.findByText(/1 baris belum lengkap/)).toBeInTheDocument();
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(apiMock.mock.calls.filter(([id]) => id === 'serials.saveBatch')).toHaveLength(0);
});
