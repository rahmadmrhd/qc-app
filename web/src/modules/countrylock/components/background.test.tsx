// Country Lock tetap berjalan di halaman lain (keputusan pemilik 2026-12-30): runtime di root tetap terpasang, halaman
// boleh dilepas dan dipasang lagi.
import type { AuthStatus, InjectResult } from '@countrylock/bridge-contract';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resetBusyForTests } from '@/app/pwa/busy';
import { CountryLockStatusBar } from '@/app/shell/country-lock-status-bar';
import { clearSession, markAuthenticated } from '@/modules/auth/session';
import { pickSelect } from '@/test/link-field';
import { createFakeBridge, type FakeBridge, type FakeOverrides } from '../fake-bridge';
import { buildInjectedRow } from '../lib/injected-row';
import { currentCountryLock, resetCountryLockRuntimeForTests } from '../lib/runtime-store';
import { CountryLockPage } from './country-lock-page';
import CountryLockRuntime from './country-lock-runtime';

// Status bar hanya butuh alamat halaman dan tautan; router utuh tidak diperlukan di sini.
const path = vi.hoisted(() => ({ current: '/country-lock' }));
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
    select({ location: { pathname: path.current } }),
  Link: ({ to, ...props }: { to: string }) => <a href={to} {...props} />,
}));

vi.mock('../lib/terminal-xterm', () => ({
  createXterm: () => ({
    term: {
      cols: 80,
      rows: 24,
      open: () => {},
      onData: () => {},
      onResize: () => {},
      write: () => {},
      reset: () => {},
      focus: () => {},
      dispose: () => {},
    },
    fit: { fit: () => {} },
  }),
}));

beforeEach(() => {
  path.current = '/country-lock';
  localStorage.clear();
  sessionStorage.clear();
  resetBusyForTests();
  resetCountryLockRuntimeForTests();
});
afterEach(() => vi.restoreAllMocks());

const App = ({ bridge, page }: { bridge: FakeBridge; page: boolean }) => (
  <>
    <CountryLockRuntime bridge={bridge} />
    {page ? <CountryLockPage /> : <p>halaman lain</p>}
  </>
);

function deferredRun() {
  let finish: (result: InjectResult) => void = () => undefined;
  const run = vi.fn(
    () =>
      new Promise<InjectResult>((resolve) => {
        finish = resolve;
      }),
  );
  return { run, finish: (result: InjectResult) => act(async () => finish(result)) };
}

const DONE: InjectResult = {
  ok: true,
  stage: 'completed',
  message: 'Inject selesai',
  info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
};

async function startInject(overrides: FakeOverrides = {}) {
  const bridge = createFakeBridge(overrides);
  const router = bridge.routerState.router;
  if (router) bridge.emitRouter({ router: { ...router, marker: 'in-sync' } });
  const view = render(<App bridge={bridge} page />);
  await screen.findByRole('combobox', { name: 'Merk' });
  await pickSelect(screen, 'Merk', 'Mikrotik');
  await pickSelect(screen, 'Firmware', 'AC 6.x');
  const button = screen.getByRole('button', { name: 'Inject' });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  const show = (page: boolean) => view.rerender(<App bridge={bridge} page={page} />);
  return { bridge, show };
}

const rows = () => currentCountryLock()?.draft.rows ?? [];

test('pindah halaman di tengah inject, kembali, sunting draft: SN ada tepat satu kali', async () => {
  const { run, finish } = deferredRun();
  const { bridge, show } = await startInject({ inject: { run } });
  show(false);
  show(true);
  await finish(DONE);
  await waitFor(() => expect(rows()).toHaveLength(1));
  act(() =>
    currentCountryLock()?.draft.replace((current) =>
      current.map((row) => ({ ...row, note: 'disunting' })),
    ),
  );
  await waitFor(async () =>
    expect(await bridge.draft.load()).toMatchObject([{ note: 'disunting' }]),
  );
  expect((await bridge.draft.load()).map((row) => (row as { serial: string }).serial)).toEqual([
    'ABC123',
  ]);
  expect(run).toHaveBeenCalledTimes(1);
});

test('inject selesai di halaman lain: toast sekali dan draft tersimpan', async () => {
  const success = vi.spyOn(toast, 'success');
  const { run, finish } = deferredRun();
  const { bridge, show } = await startInject({ inject: { run } });
  show(false);
  bridge.singleEvents.push({ ...finished, eventId: bridge.injectRequests[0]?.id ?? '' });
  await finish(DONE);
  await waitFor(async () => expect(await bridge.draft.load()).toHaveLength(1));
  // Sudah tercatat: peristiwa proses utama di-ack, tidak dicatat dua kali sesudah dimuat ulang.
  await waitFor(() => expect(bridge.singleEvents).toHaveLength(0));
  expect(
    success.mock.calls.filter(([text]) => String(text).includes('Country berhasil')),
  ).toHaveLength(1);
  expect(success.mock.calls.filter(([text]) => String(text).includes('tercatat'))).toHaveLength(1);
});

test('muat ulang: perangkat Tunggal baru disentuh sesudah keadaan awal Multi selesai dibaca atau gagal', async () => {
  let fail: (cause: Error) => void = () => undefined;
  const readInfo = vi.fn(async () => ({
    ok: true as const,
    info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
  }));
  const bridge = createFakeBridge({
    device: { readInfo },
    multi: {
      snapshot: () => new Promise((_, reject) => (fail = reject)),
      // Galat lain bukan bukti bahwa tidak ada batch yang berjalan.
      setRegistered: async () => {
        throw new Error('gagal');
      },
    },
  });
  render(<App bridge={bridge} page />);
  await screen.findByRole('combobox', { name: 'Merk' });
  await pickSelect(screen, 'Merk', 'Mikrotik');
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  expect(readInfo).not.toHaveBeenCalled();
  await act(async () => fail(new Error('gagal dibaca')));
  await waitFor(() => expect(readInfo).toHaveBeenCalled());
});

const record = {
  itemId: 'item-1',
  itemLabel: 'RB941',
  serialCount: 1 as const,
  buId: 'bu-1',
  buLabel: 'Retail',
  locationId: 'loc-1',
  locationLabel: 'Gudang',
  firmware: 'AC 6.x',
  interface: 'ether2',
};
const active = {
  ...record,
  id: 'inj-lama-1',
  brandId: '',
  firmwareCode: 'AC',
  address: '192.168.88.1',
  serial: 'ABC123',
  model: 'RB941',
};
const finished = {
  ...record,
  eventId: active.id,
  brandId: '',
  outcome: 'success' as const,
  at: '2026-12-30T01:00:00.000Z',
  serial: 'ABC123',
  model: 'RB941',
  country: 'indonesia',
  address: '192.168.88.1',
  message: 'Inject selesai',
};

// Tampilan dimuat ulang: runtime baru di atas proses utama yang masih menjalankan inject.
test.each([
  ['sebelum baris tercatat', false],
  ['sesudah baris tercatat saat verifikasi', true],
])('dimuat ulang di tengah inject (%s): hasil tercatat tepat satu kali', async (_name, saved) => {
  const success = vi.spyOn(toast, 'success');
  const bridge = createFakeBridge();
  if (saved) {
    await bridge.draft.save([
      buildInjectedRow(
        { ...record, serial: 'ABC123' },
        { clientId: 'row-lama-1', now: new Date('2026-12-30T00:59:00.000Z') },
      ),
    ]);
  }
  bridge.emitActive(active);
  // Hasil sementara di proses utama selama inject berjalan tidak boleh dicatat.
  bridge.singleEvents.push({ ...finished, outcome: 'failed', country: '' });
  render(<App bridge={bridge} page={false} />);
  await waitFor(() => expect(currentCountryLock()?.lock.state.injecting).toBe(true));
  expect(currentCountryLock()?.lock.injectBlocker).toBe('Inject masih berjalan');
  // Status batch Multi terbaca sesudahnya (pemeriksaan Tunggal dimulai): progres inject tetap.
  await act(() => new Promise((done) => setTimeout(done, 50)));
  expect(currentCountryLock()?.lock.progress?.running).toBe(true);
  expect(bridge.singleEvents).toHaveLength(1);
  expect(await bridge.draft.load()).toHaveLength(saved ? 1 : 0);

  act(() => {
    bridge.singleEvents.splice(0, 1, finished);
    bridge.emitActive(null);
  });
  await waitFor(() => expect(bridge.singleEvents).toHaveLength(0));
  expect(await bridge.draft.load()).toMatchObject([
    { serial: 'ABC123', inject: { outcome: 'success', country: 'Indonesia' } },
  ]);
  expect(currentCountryLock()?.lock.state.injecting).toBe(false);
  expect(
    success.mock.calls.filter(([text]) => String(text).includes('Country berhasil')),
  ).toHaveLength(1);
});

test('pindah halaman menutup terminal dan penampil web, inject tetap jalan', async () => {
  const { run, finish } = deferredRun();
  const { bridge, show } = await startInject({ inject: { run } });
  const close = vi.spyOn(bridge.deviceWeb, 'close');
  await userEvent.click(await screen.findByRole('button', { name: /^Router/ }));
  const terminals = await screen.findAllByRole('button', { name: 'Terminal' });
  const enabled = terminals.find((button) => !(button as HTMLButtonElement).disabled);
  await userEvent.click(enabled as HTMLElement);
  await waitFor(() => expect(bridge.terminalCalls.some((c) => c.name === 'open')).toBe(true));
  show(false);
  expect(close).toHaveBeenCalled();
  expect(bridge.terminalCalls.some((c) => c.name === 'close')).toBe(true);
  expect(currentCountryLock()?.lock.state.injecting).toBe(true);
  await finish(DONE);
  await waitFor(async () => expect(await bridge.draft.load()).toHaveLength(1));
});

test('status bar di halaman lain: tampil saat inject, panel detail lewat klik, hilang di halaman Country Lock', async () => {
  const { run, finish } = deferredRun();
  const { show, bridge } = await startInject({ inject: { run } });
  render(<CountryLockStatusBar />);
  expect(screen.queryByRole('region', { name: 'Status Country Lock' })).not.toBeInTheDocument();

  show(false);
  path.current = '/item';
  act(() => bridge.emitProgress({ stage: 'running', message: 'baris 1' }));
  const bar = await screen.findByRole('region', { name: 'Status Country Lock' });
  await userEvent.click(within(bar).getByRole('button', { name: /Progres/ }));
  const panel = await screen.findByRole('dialog');
  expect(panel).toHaveAttribute('data-close-safe');
  expect(within(panel).getByRole('link', { name: 'Buka Country Lock' })).toBeInTheDocument();
  await finish(DONE);
});

test('simpan hasil akhir gagal: peristiwa tidak di-ack sampai hasilnya benar-benar tersimpan', async () => {
  let stored: unknown[] = [];
  let broken = false;
  const { run, finish } = deferredRun();
  const { bridge, show } = await startInject({
    inject: { run },
    draft: {
      load: async () => structuredClone(stored),
      save: async (next) => {
        if (broken) throw new Error('disk');
        stored = structuredClone([...next]);
      },
    },
  });
  show(false);
  const id = bridge.injectRequests[0]?.id ?? '';
  act(() =>
    bridge.emitProgress({
      stage: 'verifying',
      message: 'x',
      info: { model: 'RB941', serial: 'ABC123', country: 'united states' },
    }),
  );
  await waitFor(() => expect(stored).toHaveLength(1));
  broken = true;
  bridge.singleEvents.push({ ...finished, eventId: id });
  await finish(DONE);
  await waitFor(() => expect(currentCountryLock()?.draft.saveFailed).toBe(true));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(bridge.singleEvents).toHaveLength(1);

  broken = false;
  act(() => currentCountryLock()?.draft.replace((current) => [...current]));
  await waitFor(() => expect(bridge.singleEvents).toHaveLength(0));
  expect(stored).toMatchObject([{ clientId: `inj-evt-${id}`, inject: { outcome: 'success' } }]);
});

// Pulihan lalu perangkat yang sama terbaca bernegara Indonesia: hanya skrip yang terbukti selesai yang naik.
test.each([
  ['skrip tidak selesai', false, 'failed'],
  ['aplikasi mati saat verifikasi', true, 'success'],
] as const)('pulihan lalu terbaca Indonesia: %s', async (_name, scriptDone, outcome) => {
  const bridge = createFakeBridge({
    device: {
      readInfo: async () => ({
        ok: true,
        info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
      }),
    },
  });
  bridge.singleEvents.push({
    ...finished,
    outcome: 'failed',
    country: '',
    message: 'Hasil inject tidak diketahui',
    ...(scriptDone ? { scriptDone: true } : {}),
  });
  render(<App bridge={bridge} page />);
  await waitFor(() => expect(bridge.singleEvents).toHaveLength(0));
  await pickSelect(screen, 'Merk', 'Mikrotik');
  await waitFor(() => expect(currentCountryLock()?.lock.info?.serial).toBe('ABC123'), {
    timeout: 5000,
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await waitFor(() => expect(rows()).toMatchObject([{ serial: 'ABC123', inject: { outcome } }]));
});

const autoToasts = (info: { mock: { calls: unknown[][] } }) =>
  info.mock.calls.filter(([text]) => String(text).startsWith('Auto Inject dimatikan'));

const autoBox = () => screen.getByRole('checkbox', { name: 'Auto Inject' });

async function enableAuto() {
  await userEvent.click(autoBox());
  await userEvent.click(await screen.findByRole('button', { name: /lanjut/i }));
  await waitFor(() => expect(currentCountryLock()?.lock.state.autoInject).toBe(true));
}

test('muat ulang saat Auto Inject menyala menandainya untuk diberitahukan sesudahnya', async () => {
  render(<App bridge={createFakeBridge()} page />);
  await screen.findByRole('combobox', { name: 'Merk' });
  await enableAuto();
  act(() => void window.dispatchEvent(new Event('pagehide')));
  expect(sessionStorage.getItem('qc.countrylock.autoOff')).toBe('reload');
});

test.each([
  ['keluar', null],
  ['ganti akun', 'b@qc.test'],
])(
  '%s saat inject berjalan: Auto Inject mati, inject selesai, tanpa toast ganda',
  async (_name, next) => {
    const info = vi.spyOn(toast, 'info');
    markAuthenticated('a@qc.test');
    const listeners = new Set<(status: AuthStatus) => void>();
    const { run, finish } = deferredRun();
    const bridge = createFakeBridge({
      inject: { run },
      auth: {
        onChange: (cb) => {
          listeners.add(cb);
          return () => void listeners.delete(cb);
        },
      },
    });
    const router = bridge.routerState.router;
    if (router) bridge.emitRouter({ router: { ...router, marker: 'in-sync' } });
    render(<App bridge={bridge} page />);
    await screen.findByRole('combobox', { name: 'Merk' });
    await pickSelect(screen, 'Merk', 'Mikrotik');
    await pickSelect(screen, 'Firmware', 'AC 6.x');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Inject' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Inject' }));
    act(() => currentCountryLock()?.lock.actions.toggleAuto(true));

    act(() => {
      for (const cb of listeners) cb({ signedIn: next !== null, email: next, serverUrl: 'x' });
      if (next === null) clearSession();
    });
    await waitFor(() => expect(currentCountryLock()?.lock.state.autoInject).toBe(false));
    expect(bridge.multiCalls.map((call) => call.name)).toEqual(
      expect.arrayContaining(['setAutoInject', 'stopQueue']),
    );
    await finish(DONE);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(run).toHaveBeenCalledTimes(1);
    if (next === null) {
      expect(autoToasts(info)).toHaveLength(1);
      expect(sessionStorage.getItem('qc.countrylock.autoOff')).toBeNull();
    } else {
      expect(autoToasts(info)).toHaveLength(0);
      expect(sessionStorage.getItem('qc.countrylock.autoOff')).toBe('account');
    }
  },
);

test('sesi yang baru selesai dimuat bukan pergantian akun: Auto Inject tetap menyala', async () => {
  clearSession();
  const bridge = createFakeBridge();
  render(<App bridge={bridge} page />);
  await screen.findByRole('combobox', { name: 'Merk' });
  await enableAuto();
  act(() => markAuthenticated('a@qc.test'));
  expect(currentCountryLock()?.lock.state.autoInject).toBe(true);
});

test('keluar saat inject ditahan: tidak dicoba lagi sesudah jeda 10 dtk', async () => {
  markAuthenticated('a@qc.test');
  const run = vi.fn(
    async (): Promise<InjectResult> => ({
      ok: false,
      stage: 'failed',
      message: 'Router tidak terbaca',
      held: true,
    }),
  );
  const bridge = createFakeBridge({ inject: { run } });
  const router = bridge.routerState.router;
  if (router) bridge.emitRouter({ router: { ...router, marker: 'in-sync' } });
  render(<App bridge={bridge} page />);
  await screen.findByRole('combobox', { name: 'Merk' });
  await pickSelect(screen, 'Merk', 'Mikrotik');
  await pickSelect(screen, 'Firmware', 'AC 6.x');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Inject' })).toBeEnabled());
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    act(() => currentCountryLock()?.lock.actions.toggleAuto(true));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    act(() => clearSession());
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(run).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test('ganti akun saat Multi berjalan dengan Auto Inject: penanda toast ditulis', async () => {
  markAuthenticated('a@qc.test');
  const listeners = new Set<(status: AuthStatus) => void>();
  const bridge = createFakeBridge({
    auth: {
      onChange: (cb) => {
        listeners.add(cb);
        return () => void listeners.delete(cb);
      },
    },
  });
  render(<App bridge={bridge} page />);
  await screen.findByRole('combobox', { name: 'Merk' });
  act(() => bridge.emitMulti({ running: true, autoInject: true }));
  await waitFor(() => expect(currentCountryLock()?.multi.snapshot?.autoInject).toBe(true));
  act(() => {
    for (const cb of listeners) cb({ signedIn: true, email: 'b@qc.test', serverUrl: 'x' });
  });
  expect(sessionStorage.getItem('qc.countrylock.autoOff')).toBe('account');
});

test('inject gagal dengan catatan di proses utama: satu baris draft perlu dicek ulang', async () => {
  const warning = vi.spyOn(toast, 'warning');
  const { run, finish } = deferredRun();
  const { bridge } = await startInject({ inject: { run } });
  bridge.singleEvents.push({
    ...finished,
    eventId: bridge.injectRequests[0]?.id ?? '',
    outcome: 'failed',
    country: '',
    message: 'Sambungan terputus',
  });
  await finish({ ok: false, stage: 'failed', message: 'Sambungan terputus' });
  await waitFor(() => expect(bridge.singleEvents).toHaveLength(0));
  expect(await bridge.draft.load()).toMatchObject([
    { serial: 'ABC123', inject: { outcome: 'failed' } },
  ]);
  expect(await bridge.draft.load()).toHaveLength(1);
  expect(warning).toHaveBeenCalledWith(
    expect.stringContaining('Sambungan terputus'),
    expect.anything(),
  );
});

// Server mati saat aplikasi dibuka: sesi tampilan kosong, akun hanya diketahui jembatan.
test.each([
  ['logout dari jembatan', 'auth'],
  ['401 (sesi dibuang)', 'session'],
])('pemilik dari bridge.auth.status: %s mematikan Auto Inject', async (_name, via) => {
  clearSession();
  const listeners = new Set<(status: AuthStatus) => void>();
  const bridge = createFakeBridge({
    auth: {
      status: async () => ({ signedIn: true, email: 'a@qc.test', serverUrl: 'x' }),
      onChange: (cb) => {
        listeners.add(cb);
        return () => void listeners.delete(cb);
      },
    },
  });
  render(<App bridge={bridge} page />);
  await screen.findByRole('combobox', { name: 'Merk' });
  await enableAuto();
  act(() => {
    if (via === 'session') clearSession();
    else for (const cb of listeners) cb({ signedIn: false, email: null, serverUrl: 'x' });
  });
  await waitFor(() => expect(currentCountryLock()?.lock.state.autoInject).toBe(false));
});

test('jawaban auth.status yang terlambat tidak menimpa onChange', async () => {
  clearSession();
  const info = vi.spyOn(toast, 'info');
  let answer: (status: AuthStatus) => void = () => undefined;
  const listeners = new Set<(status: AuthStatus) => void>();
  const bridge = createFakeBridge({
    auth: {
      status: () =>
        new Promise<AuthStatus>((resolve) => {
          answer = resolve;
        }),
      onChange: (cb) => {
        listeners.add(cb);
        return () => void listeners.delete(cb);
      },
    },
  });
  render(<App bridge={bridge} page />);
  await screen.findByRole('combobox', { name: 'Merk' });
  await enableAuto();
  const emit = (email: string | null) =>
    act(() => {
      for (const cb of listeners) cb({ signedIn: email !== null, email, serverUrl: 'x' });
    });
  emit(null);
  await act(async () => answer({ signedIn: true, email: 'a@qc.test', serverUrl: 'x' }));
  emit(null);
  expect(currentCountryLock()?.lock.state.autoInject).toBe(true);
  expect(autoToasts(info)).toHaveLength(0);
});

test('keluar saat Multi berjalan tanpa Auto Inject: satu toast antrean dijeda', async () => {
  markAuthenticated('a@qc.test');
  const info = vi.spyOn(toast, 'info');
  const bridge = createFakeBridge();
  render(<App bridge={bridge} page />);
  await screen.findByRole('combobox', { name: 'Merk' });
  act(() => bridge.emitMulti({ running: true, autoInject: false }));
  await waitFor(() => expect(currentCountryLock()?.multi.snapshot?.running).toBe(true));
  act(() => clearSession());
  expect(
    info.mock.calls.filter(([text]) => String(text).includes('Antrean Multi dijeda')),
  ).toHaveLength(1);
});
