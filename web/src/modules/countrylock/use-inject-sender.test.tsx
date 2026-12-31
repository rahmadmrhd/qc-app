// Antrean hasil inject susulan dan pengirimnya (spek 2026-12-31 bagian B).
import type { SerialInject } from '@shared/serials';
import { act, renderHook, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/api-error';
import { ANONYMOUS_SESSION, initSession } from '@/modules/auth/session';
import { createFakeBridge, createFakeMultiDevice } from './fake-bridge';
import {
  INJECT_QUEUE_MAX_AGE_MS,
  noteLateInject,
  noteSavedInject,
  queuedInjects,
  waitingInject,
} from './lib/inject-queue';
import { useDraftRows } from './use-draft-rows';
import { INJECT_SEND_INTERVAL_MS, useInjectSender } from './use-inject-sender';
import { useMulti } from './use-multi';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  api: apiMock,
}));

const inject = (patch: Partial<SerialInject> = {}): SerialInject => ({
  outcome: 'success',
  at: new Date().toISOString(),
  model: 'RB941',
  country: 'Indonesia',
  firmware: 'AC',
  interface: '',
  ...patch,
});

const scanned = (serial: string) => ({
  clientId: `cid-${serial}-00000000`,
  serial,
  itemId: 'item-1',
  itemLabel: 'RB941',
  buId: 'bu-1',
  buLabel: 'BU',
  testDate: '2026-11-18',
  locationId: 'loc-1',
  locationLabel: 'QC',
  sample: false,
  note: '',
  capturedAt: new Date().toISOString(),
  source: 'manual',
  stickers: null,
  proofPhotos: [],
});

const signIn = () =>
  initSession({ ...ANONYMOUS_SESSION, authenticated: true, email: 'qc@contoh.test' });
const sent = () => apiMock.mock.calls.map(([, input]) => input as { serial: string });

beforeEach(() => {
  localStorage.clear();
  apiMock.mockReset();
  apiMock.mockResolvedValue({ recorded: true });
  signIn();
});
afterEach(() => {
  initSession(ANONYMOUS_SESSION);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => act(() => new Promise((done) => setTimeout(done, 20)));

test('antrean bertahan; tanpa sesi tak ada kiriman; masuk = terkirim sekali', async () => {
  initSession(ANONYMOUS_SESSION);
  noteSavedInject('SN1', inject(), true);
  const first = renderHook(() => useInjectSender());
  await settle();
  first.unmount();
  expect(apiMock).not.toHaveBeenCalled();
  expect(queuedInjects()).toHaveLength(1);

  renderHook(() => useInjectSender());
  act(() => signIn());
  await waitFor(() => expect(queuedInjects()).toHaveLength(0));
  expect(sent()).toEqual([{ serial: 'SN1', inject: expect.anything() }]);
});

test('terverifikasi dan pasti sudah terkirim, atau tak pernah disimpan: tak ada antrean', () => {
  noteSavedInject('SN1', inject(), false);
  noteLateInject('SN2', inject());
  expect(queuedInjects()).toEqual([]);
});

test('tersimpan saat masih verifying: hasil akhir yang belakangan tidak hilang', () => {
  noteSavedInject('SN1', undefined, false);
  noteLateInject('SN1', inject({ country: '' }));
  expect(queuedInjects()).toEqual([]);
  expect(waitingInject('SN1')?.country).toBe('');
  noteLateInject('SN1', inject());
  expect(queuedInjects()).toHaveLength(1);
  expect(waitingInject('SN1')).toBeUndefined();
});

test('NOT_FOUND tetap di antrean, entri lain terkirim; UNAVAILABLE menghentikan putaran', async () => {
  noteSavedInject('SN1', inject(), true);
  noteSavedInject('SN2', inject(), true);
  apiMock.mockRejectedValueOnce(new ApiError('NOT_FOUND', 'x', '-'));
  const view = renderHook(() => useInjectSender());
  await waitFor(() => expect(queuedInjects().map(([serial]) => serial)).toEqual(['SN1']));
  view.unmount();
  noteSavedInject('SN3', inject(), true);
  apiMock.mockClear();
  apiMock.mockRejectedValue(new ApiError('UNAVAILABLE', 'x', '-'));
  renderHook(() => useInjectSender());
  await settle();
  expect(apiMock).toHaveBeenCalledTimes(1);
  expect(queuedInjects()).toHaveLength(2);
  // Hanya penolakan server yang memulai hitungan 7 hari.
  expect(localStorage.getItem('qc.countrylock.inject-queue')?.match(/rejectedAt/g)).toHaveLength(1);
});

test.each(['UNAUTHENTICATED', 'INTERNAL'] as const)(
  '%s tidak memulai hitungan 7 hari',
  async (code) => {
    noteSavedInject('SN1', inject(), true);
    apiMock.mockRejectedValue(new ApiError(code, 'x', '-'));
    renderHook(() => useInjectSender());
    await settle();
    expect(queuedInjects()).toHaveLength(1);
    expect(localStorage.getItem('qc.countrylock.inject-queue')).not.toContain('rejectedAt');
  },
);

test('entri baru yang masuk selagi kiriman lama berjalan tidak ikut terhapus', async () => {
  const old = new Date(Date.now() - 1000).toISOString();
  noteSavedInject('SN1', inject({ at: old }), true);
  let finish: () => void = () => undefined;
  apiMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ recorded: true });
      }),
  );
  apiMock.mockRejectedValue(new ApiError('UNAVAILABLE', 'x', '-'));
  renderHook(() => useInjectSender());
  await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
  const newer = inject();
  act(() => noteSavedInject('SN1', newer, true));
  await act(async () => finish());
  await settle();
  expect(queuedInjects()).toEqual([['SN1', newer]]);
});

test('lewat 7 hari: antrean dibuang dengan toast, yang menunggu dibuang diam-diam', async () => {
  vi.useFakeTimers();
  const warning = vi.spyOn(toast, 'warning');
  noteSavedInject('SN1', inject(), true);
  noteSavedInject('SN2', inject({ country: '' }), false);
  apiMock.mockRejectedValue(new ApiError('FORBIDDEN', 'x', '-'));
  renderHook(() => useInjectSender());
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(queuedInjects()).toHaveLength(1);
  vi.setSystemTime(Date.now() + INJECT_QUEUE_MAX_AGE_MS + 1000);
  await act(() => vi.advanceTimersByTimeAsync(INJECT_SEND_INTERVAL_MS));
  expect(queuedInjects()).toEqual([]);
  expect(waitingInject('SN2')).toBeUndefined();
  expect(warning.mock.calls).toEqual([
    [expect.any(String), expect.objectContaining({ description: 'SN SN1' })],
  ]);
});

test('komputer mati lebih dari 7 hari: hasilnya tetap dikirim, bukan dibuang', async () => {
  const at = new Date(Date.now() - INJECT_QUEUE_MAX_AGE_MS - 1000).toISOString();
  noteSavedInject('SN1', inject({ at }), true);
  const warning = vi.spyOn(toast, 'warning');
  apiMock.mockRejectedValueOnce(new ApiError('UNAVAILABLE', 'x', '-'));
  const view = renderHook(() => useInjectSender());
  await settle();
  expect(queuedInjects()).toHaveLength(1);
  view.unmount();
  renderHook(() => useInjectSender());
  await waitFor(() => expect(queuedInjects()).toEqual([]));
  expect(apiMock).toHaveBeenCalledTimes(2);
  expect(warning).not.toHaveBeenCalled();
});

test('Multi: baris tersimpan belum terverifikasi, lalu Indonesia terbaca = satu kiriman ber-at baru', async () => {
  const before = new Date(Date.now() - 60_000).toISOString();
  const now = Date.now();
  noteSavedInject('ABC123', inject({ at: before, country: '' }), false);
  const bridge = createFakeBridge();
  renderHook(() => {
    useInjectSender();
    const draft = useDraftRows(bridge);
    return useMulti(bridge, draft, null);
  });
  const read = (message: string) =>
    createFakeMultiDevice({ status: 'success', serial: 'ABC123', country: 'indonesia', message });
  await settle();
  expect(apiMock).not.toHaveBeenCalled();
  act(() => bridge.emitMulti({ devices: [read('a')] }));
  await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
  act(() => bridge.emitMulti({ devices: [read('b')] }));
  await settle();
  expect(apiMock).toHaveBeenCalledTimes(1);
  const [id, input] = apiMock.mock.calls[0] as [string, { inject: SerialInject }];
  expect(id).toBe('serials.updateInject');
  expect(input.inject.country).toBe('Indonesia');
  expect(Date.parse(input.inject.at)).toBeGreaterThanOrEqual(now);
});

test.each(['INTERNAL', 'CONFLICT'] as const)(
  '%s pada entri lewat 7 hari: tetap di antrean, entri berikut tetap dicoba',
  async (code) => {
    const old = new Date(Date.now() - INJECT_QUEUE_MAX_AGE_MS - 1000).toISOString();
    noteSavedInject('SN1', inject({ at: old }), true);
    noteSavedInject('SN2', inject({ at: old }), true);
    apiMock.mockRejectedValue(new ApiError(code, 'x', '-'));
    renderHook(() => useInjectSender());
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(2));
    await settle();
    expect(queuedInjects()).toHaveLength(2);
  },
);

test('Multi: SN di-scan lagi tanpa hasil, lalu Indonesia terbaca dan baris dihapus = tetap satu kiriman', async () => {
  noteSavedInject('ABC123', inject({ country: '' }), false);
  const bridge = createFakeBridge();
  bridge.draftRows.push(scanned('ABC123'));
  const { result } = renderHook(() => {
    useInjectSender();
    const draft = useDraftRows(bridge);
    useMulti(bridge, draft, null);
    return draft;
  });
  await waitFor(() => expect(result.current.rows).toHaveLength(1));
  act(() =>
    bridge.emitMulti({
      devices: [
        createFakeMultiDevice({ status: 'success', serial: 'ABC123', country: 'indonesia' }),
      ],
    }),
  );
  await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
  act(() => result.current.replace([]));
  await settle();
  expect(apiMock).toHaveBeenCalledTimes(1);
  expect(queuedInjects()).toEqual([]);
});

test('Multi: waktu verifikasi tetap sesudah waktu lama walau jam PC mundur', async () => {
  const ahead = new Date(Date.now() + 3_600_000).toISOString();
  noteSavedInject('ABC123', inject({ at: ahead, country: '' }), false);
  const bridge = createFakeBridge();
  renderHook(() => {
    useInjectSender();
    useMulti(bridge, useDraftRows(bridge), null);
  });
  await settle();
  act(() =>
    bridge.emitMulti({
      devices: [
        createFakeMultiDevice({ status: 'success', serial: 'ABC123', country: 'indonesia' }),
      ],
    }),
  );
  await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
  const [, input] = apiMock.mock.calls[0] as [string, { inject: SerialInject }];
  expect(Date.parse(input.inject.at)).toBe(Date.parse(ahead) + 1);
});

/** Draft termuat tanpa sesi kirim, agar antrean bisa diperiksa. */
async function loadedDraft(rows: unknown[] = []) {
  const bridge = createFakeBridge();
  bridge.draftRows.push(...(rows as never[]));
  const view = renderHook(() => useDraftRows(bridge));
  await waitFor(() => expect(view.result.current.status).toBe('ready'));
  return view.result;
}

const unverified = () => inject({ at: new Date(Date.now() - 60_000).toISOString(), country: '' });

const injectedInput = (patch: object) => ({
  clientId: 'multi-evt-00000000',
  serial: 'ABC123',
  itemId: 'item-1',
  itemLabel: 'RB941',
  buId: 'bu-1',
  buLabel: 'BU',
  locationId: 'loc-1',
  locationLabel: 'QC',
  inject: inject(),
  ...patch,
});

test('baris ber-hasil sendiri: hasil baru SN yang ditunggu tetap diantrekan; SN tak ditunggu tidak', async () => {
  noteSavedInject('ABC123', unverified(), false);
  const draft = await loadedDraft([
    { ...scanned('ABC123'), inject: unverified() },
    { ...scanned('XYZ999'), inject: unverified() },
  ]);
  await act(async () => {
    await draft.current.recordInject('ABC123', inject());
    await draft.current.recordInject('XYZ999', inject());
  });
  act(() => draft.current.replace([]));
  expect(queuedInjects().map(([serial]) => serial)).toEqual(['ABC123']);
});

test('inject ulang sebagai baris baru lalu dihapus: hasil SN yang ditunggu tetap diantrekan', async () => {
  noteSavedInject('ABC123', unverified(), false);
  const draft = await loadedDraft();
  await act(async () => {
    await draft.current.addInjected(injectedInput({}));
    await draft.current.addInjected(
      injectedInput({ clientId: 'multi-lain-000000', serial: 'XYZ999' }),
    );
  });
  act(() => draft.current.replace([]));
  expect(queuedInjects().map(([serial]) => serial)).toEqual(['ABC123']);
});

test('tersimpan: baris manual ber-hasil ikut dicatat; baris manual tanpa hasil tidak', async () => {
  const draft = await loadedDraft();
  act(() =>
    draft.current.saved([
      { row: { ...scanned('AAA111'), inject: unverified() } as never, mayDiffer: false },
      { row: scanned('BBB222') as never, mayDiffer: false },
    ]),
  );
  expect(waitingInject('AAA111')).toBeDefined();
  act(() => noteLateInject('BBB222', inject()));
  expect(queuedInjects()).toEqual([]);
});

test('bukti pencatat ikut dikirim, juga untuk hasil yang menyusul sesudah baris tersimpan', async () => {
  noteSavedInject('SN1', undefined, false, 'bukti-a');
  noteLateInject('SN1', inject());
  renderHook(() => useInjectSender());
  await waitFor(() => expect(queuedInjects()).toEqual([]));
  expect(sent()).toEqual([{ serial: 'SN1', inject: expect.anything(), recorder: 'bukti-a' }]);
});

test('7 hari dihitung dari penolakan pertama; hasil yang lebih baru mengulang hitungan', async () => {
  vi.useFakeTimers();
  const start = Date.now();
  noteSavedInject('SN1', inject({ at: new Date(start - 10 * 86_400_000).toISOString() }), true);
  apiMock.mockRejectedValue(new ApiError('NOT_FOUND', 'x', '-'));
  renderHook(() => useInjectSender());
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(queuedInjects()).toHaveLength(1);
  vi.setSystemTime(start + 6 * 86_400_000);
  await act(() => vi.advanceTimersByTimeAsync(INJECT_SEND_INTERVAL_MS));
  expect(queuedInjects()).toHaveLength(1);
  act(() => noteSavedInject('SN1', inject(), true));
  await act(() => vi.advanceTimersByTimeAsync(0));
  vi.setSystemTime(start + 12 * 86_400_000);
  await act(() => vi.advanceTimersByTimeAsync(INJECT_SEND_INTERVAL_MS));
  expect(queuedInjects()).toHaveLength(1);
  vi.setSystemTime(start + 14 * 86_400_000);
  await act(() => vi.advanceTimersByTimeAsync(INJECT_SEND_INTERVAL_MS));
  expect(queuedInjects()).toEqual([]);
});

test('antrean bentuk lama (hasil langsung) tetap terbaca', () => {
  const old = inject();
  localStorage.setItem(
    'qc.countrylock.inject-queue',
    JSON.stringify({ waiting: [], queue: [['SN1', old]] }),
  );
  expect(queuedInjects()).toEqual([['SN1', old]]);
});
