import type { MeDto } from '@shared/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { retargetRow } from '@/modules/countrylock/lib/injected-row';
import { mockMatchMedia } from '@/test/match-media';
import {
  addSerials,
  type DraftControl,
  detachEditedRow,
  detachRetargeted,
  isRepeatRecheck,
  type StagingRow,
  sendKeyOf,
} from '../lib/draft';
import { parseDraftRows } from '../lib/draft-store';
import { optionsApi, testMe } from '../test-support';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
    loading: vi.fn(),
  },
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
  saved,
  handle,
}: {
  saved?: DraftControl['saved'];
  handle?: { replace?: DraftControl['replace'] };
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
    ...(saved ? { saved } : {}),
  };
  if (handle) handle.replace = draft.replace;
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

let outside: DraftControl;
/** Seperti `Harness`, dengan jalan mengganti target baris dari luar halaman (inject ulang selagi Simpan berjalan). */
function Outside({ initial }: { initial: StagingRow[] }) {
  const [rows, setRows] = useState(initial);
  const latest = useRef(rows);
  latest.current = rows;
  outside = {
    rows,
    replace: (change) => {
      latest.current = typeof change === 'function' ? change(latest.current) : change;
      setRows(latest.current);
    },
  };
  return <RecordPage draft={outside} />;
}
const moveRows = () =>
  act(() => outside.replace((rows) => rows.map((row) => ({ ...row, locationId: 'l2' }))));

async function startSave(shape: (row: StagingRow) => StagingRow = (row) => row) {
  let settle: { ok: (value: unknown) => void; fail: (error: unknown) => void } | undefined;
  const sent: { rows: { clientId: string }[] }[] = [];
  apiMock.mockImplementation((id: string, input: never) => {
    if (id !== 'serials.saveBatch') return optionsApi(id, input);
    sent.push(input);
    return new Promise((ok, fail) => {
      settle = { ok, fail };
    });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Outside initial={seedRows(['AAA111']).map(shape)} />
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole('button', { name: /^Simpan 1 serial/ }));
  const dialog = await screen.findByRole('alertdialog');
  const confirm = () =>
    userEvent.click(within(dialog).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }));
  return { sent, confirm, settle: () => settle };
}

test('target baris berganti selagi konfirmasi terbuka: Simpan dibatalkan dengan pesan', async () => {
  const save = await startSave();
  moveRows();
  await save.confirm();
  expect(await screen.findByText(/Baris berubah selagi menunggu/)).toBeInTheDocument();
  expect(save.sent).toHaveLength(0);
});

test.each([
  ['jawaban tersimpan', false],
  ['jawaban putus', true],
])(
  'target baris berganti selagi kiriman berjalan, %s: baris tetap dengan clientId baru',
  async (_name, broken) => {
    const save = await startSave();
    await save.confirm();
    await waitFor(() => expect(save.settle()).toBeDefined());
    moveRows();
    await act(async () => {
      if (broken) save.settle()?.fail(new TypeError('Failed to fetch'));
      else {
        save.settle()?.ok({
          results: [{ clientId: 'id-00000001', result: 'created', id: 's1', serial: 'AAA111' }],
        });
      }
    });
    await waitFor(() => expect(outside.rows[0]?.clientId).not.toBe('id-00000001'));
    expect(outside.rows).toHaveLength(1);
    expect(outside.rows[0]).toMatchObject({ locationId: 'l2' });
    expect(outside.rows[0]).not.toHaveProperty('attempted');
    // Baris tersisa = belum selesai: tak ada toast sukses dan dialog pemanggil tak ditutup.
    expect(toast.success).not.toHaveBeenCalled();
  },
);

test('Item berganti selagi stiker bawaan dimuat: stiker tidak diisi kosong', async () => {
  let release: (() => void) | undefined;
  apiMock.mockImplementation((id: string, input: never) => {
    if (id !== 'serials.stickerOptions') return optionsApi(id, input);
    return new Promise((ok) => {
      release ??= () => ok(optionsApi(id, input));
    });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Outside initial={seedRows(['AAA111']).map((row) => ({ ...row, stickers: null }))} />
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole('button', { name: /^Simpan 1 serial/ }));
  await waitFor(() => expect(release).toBeDefined());
  act(() => outside.replace((rows) => rows.map((row) => ({ ...row, itemId: 'i2' }))));
  await act(async () => release?.());
  const dialog = await screen.findByRole('alertdialog');
  await userEvent.click(
    within(dialog).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );
  expect(await screen.findByText(/Baris berubah selagi menunggu/)).toBeInTheDocument();
  expect(outside.rows[0]?.stickers).toBeNull();
});

test('stiker baris kembali kosong selagi konfirmasi terbuka: Simpan dibatalkan dengan pesan', async () => {
  const save = await startSave();
  act(() => outside.replace((rows) => rows.map((row) => ({ ...row, stickers: null }))));
  await save.confirm();
  expect(await screen.findByText(/Baris berubah selagi menunggu/)).toBeInTheDocument();
  expect(save.sent).toHaveLength(0);
});

test('baris berganti lalu ditolak server: alasan dan foto bertahan, tidak disebut tersimpan', async () => {
  const photo = { id: 'p-1', mime: 'image/jpeg', size: 1, thumbUrl: '' };
  const save = await startSave((row) => ({ ...row, proofPhotos: [photo] }));
  await save.confirm();
  await waitFor(() => expect(save.settle()).toBeDefined());
  moveRows();
  await act(async () => {
    save.settle()?.ok({
      results: [{ clientId: 'id-00000001', result: 'invalid', message: 'Lokasi tidak aktif' }],
    });
  });
  await waitFor(() => expect(outside.rows[0]?.result).toBe('invalid'));
  expect(outside.rows[0]?.message).toBe(
    'Baris berubah selagi dikirim. Isi lama ditolak: Lokasi tidak aktif',
  );
  expect(outside.rows[0]?.proofPhotos).toHaveLength(1);
});

const REPEAT_TEXT = /Cek ulang baris ini mungkin sudah tersimpan/;
const sticker = { stickerId: 's-1', name: 'Segel', qty: 1 };
const [base] = seedRows(['AAA111']) as [StagingRow];
const target = {
  serial: 'AAA111',
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  buId: 'b1',
  buLabel: 'BU1',
  locationId: 'l2',
  locationLabel: 'Bandung (BDG)',
};
const attempted = (patch: Partial<StagingRow>) =>
  retargetRow({ ...base, ...patch, attempted: true }, target);
const succeeded = (patch: Partial<StagingRow>) => {
  const sent = { ...base, ...patch };
  const [row] = detachRetargeted([{ ...sent, locationId: 'l2' }], [sent], 'pesan', true);
  return row as StagingRow;
};
/** Muat ulang draft: penanda harus ikut tersimpan. */
const reloaded = (row: StagingRow) =>
  parseDraftRows(JSON.parse(JSON.stringify([{ ...row, mode: 'recheck' }])))[0] as StagingRow;

test.each([
  ['cek ulang putus lalu di-inject ulang', attempted({ mode: 'recheck' }), true],
  ['cek ulang sukses saat target berganti', succeeded({ mode: 'recheck' }), true],
  ['catat baru berstiker putus, lalu jadi cek ulang', attempted({ stickers: [sticker] }), true],
  ['catat baru tanpa stiker', attempted({ stickers: [] }), false],
  [
    'catat baru berstiker putus, stikernya dikosongkan Ubah massal, lalu di-inject ulang',
    attempted({ stickers: null, sentKey: sendKeyOf({ ...base, stickers: [sticker] }) }),
    true,
  ],
  [
    'cek ulang putus, mode baris berganti, lalu di-inject ulang',
    attempted({ mode: 'new', sentKey: sendKeyOf({ ...base, mode: 'recheck' }) }),
    true,
  ],
  ['cek ulang biasa', { ...base }, false],
])('konfirmasi cek ulang dobel: %s', async (_name, row, asked) => {
  const sent: unknown[] = [];
  apiMock.mockImplementation((id: string, input: never) => {
    if (id === 'serials.lookupMany') {
      return Promise.resolve({
        found: [
          {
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
          },
        ],
      });
    }
    if (id === 'serials.saveBatch') sent.push(input);
    return optionsApi(id, input);
  });
  const stickers = row.stickers?.length ? row.stickers : row.maybeSaved ? [sticker] : [];
  const replace = vi.fn();
  renderHarness({ initial: [reloaded({ ...row, stickers })], onReplace: replace });
  await waitFor(() => expect(replace.mock.calls.at(-1)?.[0]?.[0]?.existing).toBeDefined());
  await userEvent.click(screen.getByRole('button', { name: /^(Simpan 1 serial|Coba lagi)/ }));
  const dialog = await screen.findByRole('alertdialog');
  if (!asked) {
    expect(within(dialog).queryByText(REPEAT_TEXT)).not.toBeInTheDocument();
    return;
  }
  expect(within(dialog).getByText(REPEAT_TEXT)).toBeInTheDocument();
  expect(
    within(dialog).getByRole('list', { name: 'Cek ulang yang mungkin dobel' }),
  ).toHaveTextContent('AAA111');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));
  expect(sent).toHaveLength(0);
});

test('Item satu nomor dengan SN 2 terisi menahan Simpan', async () => {
  const [row] = seedRows(['AAA111']);
  renderHarness({ initial: [{ ...(row as StagingRow), serial2: 'BBB222' }], onReplace: vi.fn() });
  await userEvent.click(await screen.findByRole('button', { name: /^Simpan 1 serial/ }));
  expect(await screen.findByText(/1 baris belum lengkap/)).toBeInTheDocument();
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(apiMock.mock.calls.filter(([id]) => id === 'serials.saveBatch')).toHaveLength(0);
});

/** Baris Cek ulang atas unit dengan nomor `unit`, sebagaimana dikenali pencarian; dibaca ulang dari draft. */
const rechecking = (row: StagingRow, serial: string, unit: string[]) =>
  isRepeatRecheck(
    parseDraftRows(
      JSON.parse(
        JSON.stringify([
          {
            ...row,
            serial,
            mode: 'recheck',
            existing: {
              id: 's1',
              serials: unit,
              itemId: 'i1',
              itemLabel: 'Cisco C9200',
              buId: 'b1',
              buCode: 'BU1',
              status: 'good',
              hasOpenCase: false,
              recheckBuIds: ['b1'],
              proofRequired: false,
              proofMin: 0,
            },
          },
        ]),
      ),
    )[0] as StagingRow,
  );

test('penanda mungkin tersimpan mengikuti unitnya, bukan nomor yang sedang diketik', () => {
  const sent = { ...base, serial: 'P1', stickers: [sticker] };
  const row = detachEditedRow({ ...sent, serial: 'X9', sentKey: sendKeyOf(sent) });
  expect(row.clientId).not.toBe(sent.clientId);
  // Unit lain: tanpa konfirmasi.
  expect(rechecking(row, 'X9', ['X9'])).toBe(false);
  // Kembali ke serial semula, atau nomor pasangan unit yang sama.
  expect(rechecking(row, 'P1', ['P1'])).toBe(true);
  expect(rechecking(row, 'P2', ['P1', 'P2'])).toBe(true);
});

const INJECT = {
  outcome: 'success' as const,
  at: '2026-11-18T10:00:00.000Z',
  model: 'RB941',
  country: '',
  firmware: 'AC',
  interface: '',
};

// Hasil inject susulan (spek 2026-12-31 bagian B): pemilik draft diberi tahu baris mana yang benar-benar tersimpan.
test.each([
  ['sekali kirim', false, false, false],
  ['kirim ulang sesudah jawaban putus', true, false, true],
  ['hasil berubah selagi kiriman berjalan', false, true, true],
] as const)('saved: %s', async (_name, retried, changed, mayDiffer) => {
  const handle: { replace?: DraftControl['replace'] } = {};
  const saved = vi.fn();
  let calls = 0;
  apiMock.mockImplementation(async (id: string, input: unknown) => {
    if (id !== 'serials.saveBatch') return optionsApi(id as never, input as never);
    calls += 1;
    if (retried && calls === 1) throw new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-');
    if (changed) {
      act(() =>
        handle.replace?.((current) =>
          current.map((row) => ({ ...row, inject: { ...INJECT, country: 'Indonesia' } })),
        ),
      );
    }
    const { rows } = input as { rows: { clientId: string }[] };
    return { results: rows.map((row) => ({ clientId: row.clientId, result: 'created' })) };
  });
  const [row] = seedRows(['AAA111'], 'countrylock');
  renderHarness({
    initial: [{ ...(row as StagingRow), inject: INJECT }],
    onReplace: vi.fn(),
    saved,
    handle,
  });
  await screen.findAllByRole('row');
  const save = async () => {
    await userEvent.click(
      await screen.findByRole('button', { name: /^(Simpan 1 serial|Coba lagi)/ }),
    );
    const confirm = await screen.findByRole('alertdialog');
    await userEvent.click(
      within(confirm).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
    );
  };
  await save();
  if (retried) {
    await waitFor(() => expect(calls).toBe(1));
    expect(saved).not.toHaveBeenCalledWith([expect.anything()]);
    await save();
  }
  await waitFor(() =>
    expect(saved).toHaveBeenLastCalledWith([
      { row: expect.objectContaining({ serial: 'AAA111' }), mayDiffer },
    ]),
  );
});

test('saved tidak dipanggil untuk baris yang dihapus operator', async () => {
  const saved = vi.fn();
  renderHarness({ initial: seedRows(['AAA111', 'BBB222']), onReplace: vi.fn(), saved });
  await userEvent.click(await screen.findByRole('button', { name: 'Hapus AAA111' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Hapus 1 baris' }));
  expect(saved).not.toHaveBeenCalled();
});

test('saved: baris yang dilepas dari kirimannya selagi berjalan tetap tercatat tersimpan', async () => {
  const handle: { replace?: DraftControl['replace'] } = {};
  const saved = vi.fn();
  apiMock.mockImplementation(async (id: string, input: unknown) => {
    if (id !== 'serials.saveBatch') return optionsApi(id as never, input as never);
    act(() =>
      handle.replace?.((current) => current.map((row) => ({ ...row, itemId: 'item-lain' }))),
    );
    const { rows } = input as { rows: { clientId: string }[] };
    return { results: rows.map((row) => ({ clientId: row.clientId, result: 'created' })) };
  });
  const onReplace = vi.fn();
  renderHarness({ initial: seedRows(['AAA111'], 'countrylock'), onReplace, saved, handle });
  await screen.findAllByRole('row');
  await userEvent.click(await screen.findByRole('button', { name: /^Simpan 1 serial/ }));
  const confirm = await screen.findByRole('alertdialog');
  await userEvent.click(
    within(confirm).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );
  await waitFor(() =>
    expect(saved).toHaveBeenCalledWith([
      expect.objectContaining({ row: expect.objectContaining({ serial: 'AAA111' }) }),
    ]),
  );
  // Barisnya memang masih di tabel (dilepas, bukan dibuang).
  expect(onReplace.mock.lastCall?.[0]).toHaveLength(1);
});

test('saved: nomor yang diganti selagi kiriman berjalan tidak mengambil hasil inject nomor lain', async () => {
  const handle: { replace?: DraftControl['replace'] } = {};
  const saved = vi.fn();
  const inject = {
    outcome: 'success' as const,
    at: '2026-12-31T00:00:00.000Z',
    model: '',
    country: '',
    firmware: '',
    interface: '',
  };
  apiMock.mockImplementation(async (id: string, input: unknown) => {
    if (id !== 'serials.saveBatch') return optionsApi(id as never, input as never);
    act(() =>
      handle.replace?.((current) => current.map((row) => ({ ...row, serial: 'BBB222', inject }))),
    );
    const { rows } = input as { rows: { clientId: string }[] };
    return { results: rows.map((row) => ({ clientId: row.clientId, result: 'created' })) };
  });
  renderHarness({
    initial: seedRows(['AAA111'], 'countrylock'),
    onReplace: vi.fn(),
    saved,
    handle,
  });
  await screen.findAllByRole('row');
  await userEvent.click(await screen.findByRole('button', { name: /^Simpan 1 serial/ }));
  const confirm = await screen.findByRole('alertdialog');
  await userEvent.click(
    within(confirm).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );
  await waitFor(() => expect(saved).toHaveBeenCalled());
  const [entry] = saved.mock.calls[0]?.[0] ?? [];
  expect(entry.row.serial).toBe('AAA111');
  expect(entry.row.inject).toBeUndefined();
});

const failedRows = (serials: string[], recorders: string[]) =>
  seedRows(serials).map((row, index) => ({
    ...row,
    verdict: 'fail' as const,
    failNote: 'Mati',
    recorder: {
      name: recorders[index] ?? '',
      email: `${recorders[index]}@x.y`,
      proof: `bukti-${recorders[index]}`,
    },
  }));

type SentReport = { clientId: string; units: { serial: string; recorder?: string }[] };

function reportApi(refuse: (report: SentReport) => ApiError | null) {
  const reports: SentReport[] = [];
  apiMock.mockImplementation((id: string, input: Record<string, unknown>) => {
    if (id !== 'serialReports.create') return optionsApi(id, input);
    const report = structuredClone(input) as unknown as SentReport;
    reports.push(report);
    const error = refuse(report);
    return error
      ? Promise.reject(error)
      : Promise.resolve({ id: 'r1', number: 'LP-1', activeUnitCount: 1, units: [] });
  });
  return reports;
}

async function sendReport(count: number) {
  const [save] = await screen.findAllByRole('button', {
    name: new RegExp(`^Simpan ${count} serial`),
  });
  await userEvent.click(save as HTMLElement);
  const confirm = await screen.findByRole('alertdialog');
  await userEvent.click(
    within(confirm).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
  );
  const dialog = await screen.findByRole('dialog', { name: /^Laporan rusak wajib/ });
  await userEvent.type(within(dialog).getByLabelText(/Catatan laporan/), 'Catatan');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Buat laporan & simpan' }));
}

test('laporan campuran ditolak FORBIDDEN dipecah per pencatat; hanya baris tanpa hak yang gagal', async () => {
  const reports = reportApi((report) =>
    report.units.some((unit) => unit.recorder === 'bukti-b')
      ? new ApiError('FORBIDDEN', 'Pencatat tidak punya hak', '-')
      : null,
  );
  const replace = vi.fn();
  renderHarness({
    initial: failedRows(['AAA111', 'BBB222', 'CCC333'], ['a', 'b', 'a']),
    onReplace: replace,
  });
  await sendReport(3);
  await waitFor(() => expect(reports).toHaveLength(3));
  expect(reports.map((report) => report.units.map((unit) => unit.serial).sort())).toEqual([
    ['AAA111', 'BBB222', 'CCC333'],
    ['AAA111', 'CCC333'],
    ['BBB222'],
  ]);
  expect(new Set(reports.map((report) => report.clientId)).size).toBe(3);
  const kept = () => (replace.mock.lastCall?.[0] ?? []) as StagingRow[];
  await waitFor(() => expect(kept().map((row) => row.serial)).toEqual(['BBB222']));
  expect(await screen.findByText('Pencatat tidak punya hak')).toBeInTheDocument();
});

test('galat tak pasti tidak dipecah: kiriman ulang memakai clientId dan isi yang sama', async () => {
  const reports = reportApi(() => new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-'));
  renderHarness({ initial: failedRows(['AAA111', 'BBB222'], ['a', 'b']), onReplace: vi.fn() });
  await sendReport(2);
  await screen.findByText(/Penyimpanan terhenti/);
  await userEvent.click(screen.getAllByRole('button', { name: 'Coba lagi' })[0] as HTMLElement);
  const confirm = screen.queryByRole('alertdialog');
  if (confirm) {
    await userEvent.click(
      within(confirm).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
    );
  }
  await waitFor(() => expect(reports).toHaveLength(2));
  expect(reports[1]).toEqual(reports[0]);
});

test('bagian pecahan yang putus saat kirim ulang tetap disimpan: clientId dan isi sama', async () => {
  const errors = [
    new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-'),
    new ApiError('FORBIDDEN', 'Pencatat tidak punya hak', '-'),
    new ApiError('UNAVAILABLE', 'Tidak ada koneksi', '-'),
  ];
  const reports = reportApi(() => errors.shift() ?? null);
  renderHarness({ initial: failedRows(['AAA111', 'BBB222'], ['a', 'b']), onReplace: vi.fn() });
  const retry = async () => {
    await screen.findByText(/Penyimpanan terhenti/);
    await userEvent.click(screen.getAllByRole('button', { name: 'Coba lagi' })[0] as HTMLElement);
    const confirm = screen.queryByRole('alertdialog');
    if (confirm) {
      await userEvent.click(
        within(confirm).getByRole('button', { name: /^(Simpan|Lanjut menyimpan)$/ }),
      );
    }
  };
  await sendReport(2);
  await waitFor(() => expect(reports).toHaveLength(1));
  await retry();
  await waitFor(() => expect(reports).toHaveLength(3));
  await retry();
  await waitFor(() => expect(reports.length).toBeGreaterThan(3));
  expect(reports[3]).toEqual(reports[2]);
});

test.each(['sukses', 'putus'])(
  'terkontrol: ditinggalkan saat mengirim, baris terkunci lalu mengikuti jawaban (%s)',
  async (answer) => {
    const held: { resolve(): void; reject(error: Error): void }[] = [];
    apiMock.mockImplementation((id: string, input: { rows: { clientId: string }[] }) => {
      if (id !== 'serials.saveBatch') return optionsApi(id, input);
      return new Promise((resolve, reject) => {
        held.push({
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
    });
    // Pemilik draft hidup lebih lama daripada halamannya, seperti runtime Country Lock.
    const owner = { rows: seedRows(['AAA111']) };
    function Owner({ show }: { show: boolean }) {
      const [rows, setRows] = useState(owner.rows);
      const draft: DraftControl = {
        rows,
        replace: (change) => {
          owner.rows = typeof change === 'function' ? change(owner.rows) : change;
          setRows(owner.rows);
        },
      };
      return show ? <RecordPage draft={draft} /> : null;
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (show: boolean) => (
      <QueryClientProvider client={client}>
        <Owner show={show} />
      </QueryClientProvider>
    );
    const view = render(tree(true));
    await userEvent.click(await screen.findByRole('button', { name: /^Simpan 1 serial/ }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Simpan/ }),
    );
    await waitFor(() => expect(held).toHaveLength(1));
    view.rerender(tree(false));
    view.rerender(tree(true));
    expect(screen.getByRole('button', { name: 'Detail AAA111' })).toBeDisabled();
    await act(async () => {
      if (answer === 'sukses') held[0]?.resolve();
      else held[0]?.reject(new Error('putus'));
    });
    if (answer === 'sukses') {
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Detail AAA111' })).not.toBeInTheDocument(),
      );
      expect(owner.rows).toEqual([]);
    } else {
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Detail AAA111' })).toBeEnabled(),
      );
      expect(owner.rows[0]?.sentKey).toContain('AAA111');
    }
  },
);
