import { act, render, renderHook, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PwaDownloadChip } from '../shell/pwa-download-chip';
import { beginBusy, resetBusyForTests } from './busy';
import { raiseBuildChanged, raiseOutdatedLevel, resetOutdatedForTests } from './client-outdated';
import { resetSafeReloadForTests, setMutationSource } from './safe-reload';
import { resetUnsavedChangesForTests, useUnsavedChanges } from './unsaved-changes';
import {
  attachNavigationTrigger,
  isChunkLoadError,
  notifyChunkLoadFailure,
  notifyClientOutdated,
  notifyNavigation,
  type RegisterSW,
  resetPwaUpdateForTests,
  setDownloadHidden,
  startPwaUpdates,
  usePwaUpdate,
  usePwaUpdateSnapshotForTests,
} from './update';

type RegisterOptions = Parameters<RegisterSW>[0];

// Window palsu minimal: navigator, document (pendengar + visibilityState), dan penghitung waktu.
function fakeWindow(
  options: {
    serviceWorker?: boolean;
    onLine?: boolean;
    storage?: 'ok' | 'throws' | 'none' | 'probe-only';
    /** Nama Cache Storage yang ada; `undefined` = peramban tanpa `caches`. */
    cacheNames?: string[];
    /** `caches.delete` melempar (mis. peramban memblokir). */
    cacheDeleteThrows?: boolean;
    /** Server menjawab `/api/ping` dengan galat (mis. 502 saat deploy). */
    serverDown?: boolean;
  } = {},
) {
  const listeners = new Map<string, Set<(event?: unknown) => void>>();
  const doc = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: vi.fn((type: string, listener: (event?: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: (event?: unknown) => void) => {
      listeners.get(type)?.delete(listener);
    }),
  };
  const nav: Record<string, unknown> = { onLine: options.onLine ?? true };
  if (options.serviceWorker ?? true) {
    nav.serviceWorker = {
      addEventListener: doc.addEventListener,
      removeEventListener: doc.removeEventListener,
    };
  }
  const location = { reload: vi.fn() };
  const store = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (options.storage === 'throws') throw new Error('kuota penuh');
      // Probe lulus, penulisan sesudahnya melempar (kuota penuh di tengah sesi).
      if (options.storage === 'probe-only' && key !== 'qc-pwa-probe') {
        throw new Error('kuota penuh');
      }
      store.set(key, value);
    },
    removeItem: (key: string) => void store.delete(key),
  };
  const cacheNames = options.cacheNames ? [...options.cacheNames] : undefined;
  const cacheDelete = vi.fn(async (name: string) => {
    if (options.cacheDeleteThrows) throw new Error('diblokir');
    const index = cacheNames?.indexOf(name) ?? -1;
    if (index >= 0) cacheNames?.splice(index, 1);
    return index >= 0;
  });
  const win = {
    navigator: nav,
    fetch: async () => ({ ok: !options.serverDown }),
    ...(cacheNames ? { caches: { keys: async () => [...cacheNames], delete: cacheDelete } } : {}),
    ...(options.storage === 'none' ? {} : { sessionStorage }),
    document: doc,
    location,
    addEventListener: doc.addEventListener,
    removeEventListener: doc.removeEventListener,
    setInterval: (fn: () => void, ms: number) => globalThis.setInterval(fn, ms),
    clearInterval: (id: ReturnType<typeof setInterval>) => globalThis.clearInterval(id),
    setTimeout: (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
  } as unknown as Window;
  return {
    win,
    doc,
    nav,
    location,
    store,
    cacheNames: () => cacheNames,
    cacheDelete,
    fire: (type: string, event?: unknown) => {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
    listenerCount: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

function fakeRegister(opts: { waiting?: boolean } = {}) {
  const updateSW = vi.fn(async (_reload?: boolean) => undefined);
  const update = vi.fn().mockResolvedValue(undefined);
  const regListeners = new Set<() => void>();
  const registration = {
    update,
    waiting: opts.waiting === false ? null : {},
    addEventListener: (_type: string, listener: () => void) => regListeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => regListeners.delete(listener),
  } as unknown as ServiceWorkerRegistration;
  let options: RegisterOptions = {};
  const register: RegisterSW = (given) => {
    options = given;
    return updateSW;
  };
  return {
    register,
    updateSW,
    update,
    registration,
    registerSw: () => options.onRegisteredSW?.('/sw.js', registration),
    fireUpdateFound: () => {
      for (const listener of [...regListeners]) listener();
    },
    updateFoundListenerCount: () => regListeners.size,
    needRefresh: () => options.onNeedRefresh?.(),
    needReload: () => options.onNeedReload?.(),
    options: () => options,
  };
}

/** Pindah halaman lalu menunggu permintaannya reda (jeda sebelum SW baru diaktifkan). */
function pindahHalaman() {
  act(() => {
    notifyNavigation();
    vi.advanceTimersByTime(1_500);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  resetPwaUpdateForTests();
  resetSafeReloadForTests();
  resetBusyForTests();
  resetUnsavedChangesForTests();
  resetOutdatedForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('onNeedRefresh membuat needRefresh true', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  expect(usePwaUpdateSnapshotForTests()).toBe(false);
  reg.needRefresh();
  expect(usePwaUpdateSnapshotForTests()).toBe(true);
});

test('registration.update() dipanggil sekali saat terdaftar', () => {
  const reg = fakeRegister();
  startPwaUpdates({ register: reg.register, win: fakeWindow().win });
  expect(reg.update).not.toHaveBeenCalled();
  reg.registerSw();
  expect(reg.update).toHaveBeenCalledTimes(1);
});

test('registration.update() dipanggil saat visibilitychange ke visible', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.update.mockClear();
  view.doc.visibilityState = 'hidden';
  view.fire('visibilitychange');
  expect(reg.update).not.toHaveBeenCalled();
  view.doc.visibilityState = 'visible';
  view.fire('visibilitychange');
  expect(reg.update).toHaveBeenCalledTimes(1);
});

test('registration.update() dipanggil berkala sesuai interval', () => {
  const reg = fakeRegister();
  startPwaUpdates({ register: reg.register, win: fakeWindow().win, intervalMs: 10 * 60_000 });
  reg.registerSw();
  reg.update.mockClear();
  vi.advanceTimersByTime(10 * 60_000);
  expect(reg.update).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(20 * 60_000);
  expect(reg.update).toHaveBeenCalledTimes(3);
});

test('interval bawaan 30 menit dan tak pernah lebih dari 60 menit', () => {
  const first = fakeRegister();
  const stop = startPwaUpdates({ register: first.register, win: fakeWindow().win });
  first.registerSw();
  first.update.mockClear();
  vi.advanceTimersByTime(30 * 60_000);
  expect(first.update).toHaveBeenCalledTimes(1);
  stop();

  const second = fakeRegister();
  startPwaUpdates({
    register: second.register,
    win: fakeWindow().win,
    intervalMs: 24 * 60 * 60_000,
  });
  second.registerSw();
  second.update.mockClear();
  vi.advanceTimersByTime(60 * 60_000);
  expect(second.update).toHaveBeenCalledTimes(1);
});

test('tidak memanggil update() saat navigator.onLine false', () => {
  const reg = fakeRegister();
  const view = fakeWindow({ onLine: false });
  startPwaUpdates({ register: reg.register, win: view.win, intervalMs: 60_000 });
  reg.registerSw();
  view.fire('visibilitychange');
  vi.advanceTimersByTime(5 * 60_000);
  expect(reg.update).not.toHaveBeenCalled();
  view.nav.onLine = true;
  vi.advanceTimersByTime(60_000);
  expect(reg.update).toHaveBeenCalledTimes(1);
});

test('update() yang ditolak atau melempar tidak merusak aplikasi', async () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.update.mockRejectedValueOnce(new Error('offline'));
  expect(() => reg.registerSw()).not.toThrow();
  reg.update.mockImplementationOnce(() => {
    throw new Error('sinkron');
  });
  expect(() => view.fire('visibilitychange')).not.toThrow();
  await vi.advanceTimersByTimeAsync(0);
});

test('galat pendaftaran tidak dilempar', () => {
  const reg = fakeRegister();
  startPwaUpdates({ register: reg.register, win: fakeWindow().win });
  expect(() => reg.options().onRegisterError?.(new Error('gagal'))).not.toThrow();
});

test('tanpa serviceWorker: register tidak dipanggil dan tanpa pendengar', () => {
  const register = vi.fn<RegisterSW>();
  const view = fakeWindow({ serviceWorker: false });
  const stop = startPwaUpdates({ register, win: view.win });
  expect(register).not.toHaveBeenCalled();
  expect(view.doc.addEventListener).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  expect(() => stop()).not.toThrow();
});

test('pembersih melepas pendengar dan interval', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  const stop = startPwaUpdates({ register: reg.register, win: view.win, intervalMs: 60_000 });
  reg.registerSw();
  expect(view.listenerCount()).toBe(4);
  expect(vi.getTimerCount()).toBe(1);
  stop();
  expect(view.listenerCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  reg.update.mockClear();
  view.fire('visibilitychange');
  vi.advanceTimersByTime(5 * 60_000);
  expect(reg.update).not.toHaveBeenCalled();
});

test('reload() memanggil fungsi pembaruan dengan true dan tidak ada muat ulang sebelumnya', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  const hook = renderHook(() => usePwaUpdate());
  act(() => reg.needRefresh());
  expect(hook.result.current.needRefresh).toBe(true);
  expect(reg.updateSW).not.toHaveBeenCalled();
  hook.result.current.reload();
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
  expect(reg.updateSW).toHaveBeenCalledWith(true);
});

test('jendela kembali fokus memicu pemeriksaan; focus + visibilitychange berdekatan tidak berlipat', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.update.mockClear();
  view.fire('focus');
  expect(reg.update).toHaveBeenCalledTimes(1);
  view.fire('visibilitychange');
  view.fire('focus');
  expect(reg.update).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(5_000);
  view.fire('focus');
  expect(reg.update).toHaveBeenCalledTimes(2);
});

test('onNeedReload dari pembaruan yang tidak diminta tab ini TIDAK memuat ulang (draf tab lain aman)', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  reg.needReload();
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(usePwaUpdateSnapshotForTests()).toBe(true);
});

test('onNeedReload sesudah tab ini menekan Muat ulang memuat ulang halaman', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  const hook = renderHook(() => usePwaUpdate());
  hook.result.current.reload();
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  expect(view.location.reload).not.toHaveBeenCalled();
  reg.needReload();
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('reload() tanpa SW yang menunggu (sudah diaktifkan tab lain) langsung memuat ulang halaman', () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  const hook = renderHook(() => usePwaUpdate());
  hook.result.current.reload();
  expect(reg.updateSW).not.toHaveBeenCalled();
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('vite:preloadError menyalakan needRefresh dan menekan muat ulang otomatis router (diganti spanduk), tanpa muat ulang sendiri', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  const event = { preventDefault: vi.fn() };
  view.fire('vite:preloadError', event);
  expect(usePwaUpdateSnapshotForTests()).toBe(true);
  expect(event.preventDefault).toHaveBeenCalledTimes(1);
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(reg.updateSW).not.toHaveBeenCalled();
});

test('pembersih juga melepas pendengar vite:preloadError', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  const stop = startPwaUpdates({ register: reg.register, win: view.win });
  stop();
  const event = { preventDefault: vi.fn() };
  view.fire('vite:preloadError', event);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(usePwaUpdateSnapshotForTests()).toBe(false);
});

test('tombol Muat ulang setelah preloadError tanpa SW menunggu dan tanpa SW terpasang tidak memuat ulang cangkang basi seketika (lihat "pemulihan:")', () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  view.fire('vite:preloadError', { preventDefault: vi.fn() });
  const hook = renderHook(() => usePwaUpdate());
  expect(hook.result.current.needRefresh).toBe(true);
  act(() => hook.result.current.reload());
  // Dulu: reload() langsung, dijawab SW lama dengan index.html lama (galat berulang sampai hard refresh).
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(hook.result.current.pending).toBe(true);
});

test('isChunkLoadError mengenali galat muat potongan dinamis; galat lain tidak', () => {
  for (const message of [
    'Failed to fetch dynamically imported module: https://x/assets/qrcode-abc.js',
    'error loading dynamically imported module',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/a.css',
  ]) {
    expect(isChunkLoadError(new TypeError(message)), message).toBe(true);
  }
  const chunk = new Error('x');
  chunk.name = 'ChunkLoadError';
  expect(isChunkLoadError(chunk)).toBe(true);
  expect(isChunkLoadError(new Error('Gagal menyimpan'))).toBe(false);
  expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false);
});

test('notifyChunkLoadFailure menyalakan needRefresh', () => {
  expect(usePwaUpdateSnapshotForTests()).toBe(false);
  notifyChunkLoadFailure();
  expect(usePwaUpdateSnapshotForTests()).toBe(true);
});

test('N1: tanpa registrasi SW terpakai (registrasi gagal/belum selesai) Muat ulang memuat ulang halaman', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  // registerSw() tidak pernah dipanggil: registrasi gagal atau belum selesai.
  view.fire('vite:preloadError', { preventDefault: vi.fn() });
  const hook = renderHook(() => usePwaUpdate());
  expect(hook.result.current.needRefresh).toBe(true);
  hook.result.current.reload();
  expect(reg.updateSW).not.toHaveBeenCalled();
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('N1: tanpa startPwaUpdates sama sekali (dev/tanpa serviceWorker) Muat ulang memuat ulang window', () => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  try {
    notifyChunkLoadFailure();
    const hook = renderHook(() => usePwaUpdate());
    expect(hook.result.current.needRefresh).toBe(true);
    hook.result.current.reload();
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('N9: pembersih mengosongkan rujukan modul sehingga reload() memakai window, bukan jendela lama', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  const stop = startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  stop();
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  try {
    notifyChunkLoadFailure();
    renderHook(() => usePwaUpdate()).result.current.reload();
    expect(view.location.reload).not.toHaveBeenCalled();
    expect(reg.updateSW).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('N5: offline, vite:preloadError tidak menyalakan spanduk dan tidak mencegah penanganan bawaan', () => {
  const reg = fakeRegister();
  const view = fakeWindow({ onLine: false });
  startPwaUpdates({ register: reg.register, win: view.win });
  const event = { preventDefault: vi.fn() };
  view.fire('vite:preloadError', event);
  expect(usePwaUpdateSnapshotForTests()).toBe(false);
  expect(event.preventDefault).not.toHaveBeenCalled();
});

test('N5: offline, notifyChunkLoadFailure tidak menyalakan spanduk (dengan atau tanpa startPwaUpdates)', () => {
  const view = fakeWindow({ onLine: false });
  const reg = fakeRegister();
  const stop = startPwaUpdates({ register: reg.register, win: view.win });
  notifyChunkLoadFailure();
  expect(usePwaUpdateSnapshotForTests()).toBe(false);
  stop();
  const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  notifyChunkLoadFailure();
  const lit = usePwaUpdateSnapshotForTests();
  offline.mockRestore();
  expect(lit).toBe(false);
});

test('N3: vite:preloadError dan notifyChunkLoadFailure memeriksa pembaruan (registration.update)', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.update.mockClear();
  view.fire('vite:preloadError', { preventDefault: vi.fn() });
  expect(reg.update).toHaveBeenCalledTimes(1);
  notifyChunkLoadFailure();
  expect(reg.update).toHaveBeenCalledTimes(2);
});

function fakeWorker(state: ServiceWorkerState = 'installing') {
  const listeners = new Set<() => void>();
  const worker = {
    state,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  return {
    worker: worker as unknown as ServiceWorker,
    setState: (next: ServiceWorkerState) => {
      worker.state = next;
      for (const listener of [...listeners]) listener();
    },
    listenerCount: () => listeners.size,
  };
}

test('N3: SW baru masih installing: Muat ulang menunggu sampai installed lalu mengaktifkannya (bukan memuat ulang cangkang lama)', () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  const installing = fakeWorker();
  Object.assign(reg.registration, { installing: installing.worker });
  notifyChunkLoadFailure();
  const hook = renderHook(() => usePwaUpdate());
  hook.result.current.reload();
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(reg.updateSW).not.toHaveBeenCalled();
  // SW baru selesai dipasang dan kini menunggu.
  Object.assign(reg.registration, { waiting: {}, installing: null });
  installing.setState('installed');
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(installing.listenerCount()).toBe(0);
});

test('N3: SW baru gagal dipasang (redundant) atau melewati batas waktu: halaman dimuat ulang; yang gagal dipasang membuang cangkang lama dulu', async () => {
  for (const mode of ['redundant', 'timeout'] as const) {
    resetPwaUpdateForTests();
    const reg = fakeRegister({ waiting: false });
    const view = fakeWindow({ cacheNames: ['workbox-precache-v2'] });
    const unregister = vi.fn().mockResolvedValue(true);
    Object.assign(reg.registration, { unregister });
    const stop = startPwaUpdates({ register: reg.register, win: view.win });
    reg.registerSw();
    const installing = fakeWorker();
    Object.assign(reg.registration, { installing: installing.worker });
    notifyChunkLoadFailure();
    renderHook(() => usePwaUpdate()).result.current.reload();
    expect(view.location.reload).not.toHaveBeenCalled();
    if (mode === 'redundant') installing.setState('redundant');
    else vi.advanceTimersByTime(20_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.location.reload, mode).toHaveBeenCalledTimes(1);
    expect(unregister, mode).toHaveBeenCalledTimes(mode === 'redundant' ? 1 : 0);
    expect(reg.updateSW).not.toHaveBeenCalled();
    stop();
  }
});

test('N3: klik berulang saat menunggu SW installing tidak menumpuk penunggu', () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  const installing = fakeWorker();
  Object.assign(reg.registration, { installing: installing.worker });
  notifyChunkLoadFailure();
  const hook = renderHook(() => usePwaUpdate());
  hook.result.current.reload();
  hook.result.current.reload();
  expect(installing.listenerCount()).toBe(1);
});

test('B1: SW baru yang ditemukan saat masih installing diumumkan begitu installed, tanpa focus kedua', async () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  const sw = fakeWorker();
  reg.update.mockImplementationOnce(async () => {
    Object.assign(reg.registration, { installing: sw.worker });
  });
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  await vi.advanceTimersByTimeAsync(0);
  expect(usePwaUpdateSnapshotForTests()).toBe(false);
  Object.assign(reg.registration, { waiting: {}, installing: null });
  act(() => sw.setState('installed'));
  expect(usePwaUpdateSnapshotForTests()).toBe(true);
  expect(sw.listenerCount()).toBe(0);
});

test('B1: pembersih melepas pendengar statechange SW yang sedang dipasang; redundant juga melepasnya', async () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  const sw = fakeWorker();
  reg.update.mockImplementation(async () => {
    Object.assign(reg.registration, { installing: sw.worker });
  });
  const stop = startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  await vi.advanceTimersByTimeAsync(0);
  expect(sw.listenerCount()).toBe(1);
  stop();
  expect(sw.listenerCount()).toBe(0);

  const redundant = fakeWorker();
  const reg2 = fakeRegister({ waiting: false });
  reg2.update.mockImplementation(async () => {
    Object.assign(reg2.registration, { installing: redundant.worker });
  });
  startPwaUpdates({ register: reg2.register, win: fakeWindow().win });
  reg2.registerSw();
  await vi.advanceTimersByTimeAsync(0);
  expect(redundant.listenerCount()).toBe(1);
  act(() => redundant.setState('redundant'));
  expect(redundant.listenerCount()).toBe(0);
  expect(usePwaUpdateSnapshotForTests()).toBe(false);
});

test('N4: Muat ulang memasang controllerchange sendiri sehingga muat ulang terjadi walau pustaka tak memanggil onNeedReload (tepat sekali)', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  renderHook(() => usePwaUpdate()).result.current.reload();
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  expect(view.location.reload).not.toHaveBeenCalled();
  view.fire('controllerchange');
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  // Pustaka juga memanggil onNeedReload untuk peristiwa yang sama: jangan memuat ulang dua kali.
  reg.needReload();
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('B4: selama menunggu pengambilalihan SW, pending menyala; controllerchange memuat ulang dan menghapus pending; klik ulang diabaikan', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  const hook = renderHook(() => usePwaUpdate());
  expect(hook.result.current.pending).toBe(false);
  act(() => hook.result.current.reload());
  expect(hook.result.current.pending).toBe(true);
  act(() => hook.result.current.reload());
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  expect(hook.result.current.pending).toBe(false);
});

test('B4: controllerchange yang tak kunjung datang: setelah batas waktu halaman dimuat ulang (tidak buntu)', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  const hook = renderHook(() => usePwaUpdate());
  act(() => hook.result.current.reload());
  vi.advanceTimersByTime(9_000);
  expect(view.location.reload).not.toHaveBeenCalled();
  act(() => {
    vi.advanceTimersByTime(2_000);
  });
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  expect(hook.result.current.pending).toBe(false);
});

test('B4: pembersih membatalkan penunggu yang berjalan (timer dan pendengar dilepas, tanpa muat ulang)', () => {
  for (const mode of ['activate', 'installing'] as const) {
    resetPwaUpdateForTests();
    const reg = fakeRegister({ waiting: mode === 'activate' });
    const view = fakeWindow();
    const stop = startPwaUpdates({ register: reg.register, win: view.win });
    reg.registerSw();
    const sw = fakeWorker();
    if (mode === 'installing') Object.assign(reg.registration, { installing: sw.worker });
    notifyChunkLoadFailure();
    renderHook(() => usePwaUpdate()).result.current.reload();
    stop();
    expect(view.listenerCount(), mode).toBe(0);
    expect(sw.listenerCount(), mode).toBe(0);
    vi.advanceTimersByTime(30_000);
    expect(view.location.reload, mode).not.toHaveBeenCalled();
  }
});

test('N4/putaran 4: pembaruan SW yang dimulai peramban sendiri (updatefound) juga dipantau tanpa menunggu pemeriksaan berikutnya; pendengar dilepas oleh pembersih', async () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  const stop = startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  await vi.advanceTimersByTimeAsync(0);
  expect(reg.updateFoundListenerCount()).toBe(1);
  const hook = renderHook(() => usePwaUpdate());
  expect(hook.result.current.needRefresh).toBe(false);
  reg.update.mockClear();
  // Peramban memulai pembaruan sendiri: SW baru installing, tanpa update() dari kita.
  const sw2 = fakeWorker();
  Object.assign(reg.registration, { installing: sw2.worker });
  act(() => reg.fireUpdateFound());
  expect(reg.update).not.toHaveBeenCalled();
  expect(sw2.listenerCount()).toBe(1);
  Object.assign(reg.registration, { waiting: { name: 'sw2' }, installing: null });
  act(() => sw2.setState('installed'));
  expect(hook.result.current.needRefresh).toBe(true);
  stop();
  expect(reg.updateFoundListenerCount()).toBe(0);
});

test('N5: jalur penuh installing -> installed -> klik Muat ulang -> controllerchange: muat ulang tepat sekali dan pending kembali false', () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  const sw2 = fakeWorker();
  Object.assign(reg.registration, { installing: sw2.worker });
  notifyChunkLoadFailure();
  const hook = renderHook(() => usePwaUpdate());
  act(() => hook.result.current.reload());
  expect(hook.result.current.pending).toBe(true);
  expect(reg.updateSW).not.toHaveBeenCalled();
  // SW baru selesai dipasang: pending tetap menyala (tanpa kedipan) sampai SW mengambil alih.
  Object.assign(reg.registration, { waiting: {}, installing: null });
  act(() => sw2.setState('installed'));
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  expect(hook.result.current.pending).toBe(true);
  expect(view.location.reload).not.toHaveBeenCalled();
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  expect(hook.result.current.pending).toBe(false);
  // Peristiwa ganda dari pustaka dan batas waktu tidak memuat ulang lagi.
  reg.needReload();
  vi.advanceTimersByTime(30_000);
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

// ---- Putaran 5: muat ulang otomatis bila aman (keputusan pemilik 2026-11-13)

function armed(opts: { waiting?: boolean } = {}) {
  const reg = fakeRegister(opts);
  const view = fakeWindow();
  const stop = startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  const hook = renderHook(() => usePwaUpdate());
  return { reg, view, hook, stop };
}

test('R5/M-a: aman + berpindah halaman: SW diaktifkan lalu tepat satu muat ulang (location.reload, bukan assign); spanduk tidak tampil', () => {
  const { reg, view, hook } = armed();
  expect(hook.result.current.needRefresh).toBe(true);
  expect(hook.result.current.visible).toBe(false);
  pindahHalaman();
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  expect(view.location.reload).not.toHaveBeenCalled();
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  reg.needReload();
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('R5: berpindah lagi saat muat ulang sedang berjalan tidak menumpuk penunggu', () => {
  const { reg, view } = armed();
  pindahHalaman();
  pindahHalaman();
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('R5: aman + tab kembali terlihat: muat ulang otomatis (halaman yang sama); tab tersembunyi tidak', () => {
  const { reg, view } = armed();
  view.doc.visibilityState = 'hidden';
  act(() => view.fire('visibilitychange'));
  expect(reg.updateSW).not.toHaveBeenCalled();
  view.doc.visibilityState = 'visible';
  act(() => view.fire('visibilitychange'));
  act(() => vi.advanceTimersByTime(1_500));
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('R5: formulir belum disimpan: tidak memuat ulang pada pemicu apa pun, tanpa spanduk', () => {
  const dirty = renderHook(() => useUnsavedChanges(true));
  const { reg, view, hook } = armed();
  expect(hook.result.current.visible).toBe(false);
  pindahHalaman();
  view.doc.visibilityState = 'visible';
  act(() => view.fire('visibilitychange'));
  expect(reg.updateSW).not.toHaveBeenCalled();
  expect(view.location.reload).not.toHaveBeenCalled();
  dirty.unmount();
});

test('R5: penulisan berjalan (registri sibuk atau mutasi): tidak memuat ulang, tanpa spanduk', () => {
  const end = beginBusy();
  const { reg, view, hook } = armed();
  act(() => {
    vi.advanceTimersByTime(1_100);
  });
  expect(hook.result.current.visible).toBe(false);
  pindahHalaman();
  expect(reg.updateSW).not.toHaveBeenCalled();
  end();
  // Mutasi react-query yang berjalan sama saja.
  let count = 1;
  setMutationSource({ isMutating: () => count });
  pindahHalaman();
  expect(reg.updateSW).not.toHaveBeenCalled();
  expect(view.location.reload).not.toHaveBeenCalled();
  count = 0;
});

test('R5: kotor lalu disimpan lalu berpindah halaman: muat ulang otomatis berlaku tanpa spanduk', () => {
  const dirty = renderHook(() => useUnsavedChanges(true));
  const { reg, view, hook } = armed();
  act(() => dirty.unmount());
  expect(hook.result.current.visible).toBe(false);
  expect(reg.updateSW).not.toHaveBeenCalled();
  pindahHalaman();
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('R5: galat muat potongan (rusak) tetap menampilkan spanduk walau aman', () => {
  const { hook } = armed();
  expect(hook.result.current.visible).toBe(false);
  act(() => notifyChunkLoadFailure());
  expect(hook.result.current.visible).toBe(true);
});

test('R5: satu percobaan otomatis per versi; setelah batas waktu (aman) memuat ulang sekali, tidak mengulang', () => {
  const { reg, view, hook } = armed();
  pindahHalaman();
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
  act(() => {
    vi.advanceTimersByTime(11_000);
  });
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  expect(hook.result.current.pending).toBe(false);
  pindahHalaman();
  view.doc.visibilityState = 'visible';
  act(() => view.fire('visibilitychange'));
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('I1: menjadi tidak aman selama menunggu pengambilalihan (controllerchange): tidak memuat ulang dan tanpa spanduk, lalu dicoba lagi pada pemicu aman berikutnya', async () => {
  const { reg, view, hook } = armed();
  pindahHalaman();
  expect(hook.result.current.visible).toBe(false);
  const end = beginBusy();
  // SW baru sudah aktif: tidak ada lagi SW menunggu.
  Object.assign(reg.registration, { waiting: null });
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(hook.result.current.pending).toBe(false);
  expect(hook.result.current.visible).toBe(false);
  reg.needReload();
  expect(view.location.reload).not.toHaveBeenCalled();
  end();
  // Pemeriksaan pembaruan saat terdaftar selesai.
  await vi.advanceTimersByTimeAsync(0);
  // SW baru sudah aktif: pindah halaman berikutnya langsung memuat ulang.
  pindahHalaman();
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('I1: menjadi tidak aman selama menunggu (batas waktu): tidak memuat ulang dan spanduk tampil', () => {
  const { view, hook } = armed();
  pindahHalaman();
  const form = renderHook(() => useUnsavedChanges(true));
  act(() => {
    vi.advanceTimersByTime(11_000);
  });
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(hook.result.current.visible).toBe(true);
  expect(hook.result.current.pending).toBe(false);
  form.unmount();
});

test('I1: jalur installing: menjadi tidak aman sebelum SW selesai dipasang atau gagal: tidak memuat ulang', () => {
  for (const mode of ['installed', 'redundant'] as const) {
    resetPwaUpdateForTests();
    resetBusyForTests();
    const reg = fakeRegister({ waiting: false });
    const view = fakeWindow();
    startPwaUpdates({ register: reg.register, win: view.win });
    reg.registerSw();
    const sw = fakeWorker();
    Object.assign(reg.registration, { installing: sw.worker });
    // Halaman rusak menyalakan status versi baru; pindah halaman (aman) memulai penantian pemasangan.
    notifyChunkLoadFailure();
    const hook = renderHook(() => usePwaUpdate());
    pindahHalaman();
    expect(hook.result.current.pending, mode).toBe(true);
    beginBusy();
    if (mode === 'installed') {
      Object.assign(reg.registration, { waiting: {}, installing: null });
      act(() => sw.setState('installed'));
      act(() => view.fire('controllerchange'));
    } else {
      act(() => sw.setState('redundant'));
    }
    expect(view.location.reload, mode).not.toHaveBeenCalled();
    // A1: SW baru TIDAK boleh diaktifkan (SKIP_WAITING) selagi tidak aman.
    expect(reg.updateSW, mode).not.toHaveBeenCalled();
    expect(hook.result.current.pending, mode).toBe(false);
    expect(hook.result.current.visible, mode).toBe(true);
    expect(sw.listenerCount(), mode).toBe(0);
  }
});

test('A1: jalur installing yang tetap aman: setelah installed SW diaktifkan dan halaman dimuat ulang tepat sekali', () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  const sw = fakeWorker();
  Object.assign(reg.registration, { installing: sw.worker });
  notifyChunkLoadFailure();
  const hook = renderHook(() => usePwaUpdate());
  pindahHalaman();
  Object.assign(reg.registration, { waiting: {}, installing: null });
  act(() => sw.setState('installed'));
  act(() => vi.advanceTimersByTime(1_500));
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  expect(hook.result.current.pending).toBe(false);
});

test('A1: klik Muat ulang manual pada jalur installing tidak diperiksa aman (keputusan pengguna)', () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  const sw = fakeWorker();
  Object.assign(reg.registration, { installing: sw.worker });
  notifyChunkLoadFailure();
  const hook = renderHook(() => usePwaUpdate());
  act(() => hook.result.current.reload());
  beginBusy();
  Object.assign(reg.registration, { waiting: {}, installing: null });
  act(() => sw.setState('installed'));
  expect(reg.updateSW).toHaveBeenCalledWith(true);
});

test('I1: klik Muat ulang oleh pengguna tidak diblokir oleh pemeriksaan aman (keputusan pengguna)', () => {
  const { view, hook } = armed();
  beginBusy();
  act(() => hook.result.current.reload());
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('M-b: percobaan otomatis yang berakhir di batas waktu menyimpan penanda macet tanpa kedaluwarsa; muat halaman berikutnya hanya spanduk', () => {
  const first = armed();
  pindahHalaman();
  act(() => {
    vi.advanceTimersByTime(11_000);
  });
  expect(first.view.store.get('qc-pwa-auto-stuck')).toBe('1');
  // Halaman berikutnya, jauh setelah pembatas 60 dtk, SW masih menunggu: hanya spanduk.
  vi.advanceTimersByTime(10 * 60_000);
  resetPwaUpdateForTests();
  const reg = fakeRegister();
  const view = fakeWindow();
  view.store.set('qc-pwa-auto-stuck', '1');
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  const hook = renderHook(() => usePwaUpdate());
  expect(hook.result.current.visible).toBe(true);
  pindahHalaman();
  expect(reg.updateSW).not.toHaveBeenCalled();
});

test('M-b: penanda macet dihapus saat tak ada lagi SW menunggu (halaman dimuat dengan SW baru yang aktif)', () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  view.store.set('qc-pwa-auto-stuck', '1');
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  expect(view.store.has('qc-pwa-auto-stuck')).toBe(false);
});

test('M-b: sessionStorage melempar atau tidak ada: TIDAK ada percobaan otomatis (hanya spanduk)', () => {
  for (const storage of ['throws', 'none'] as const) {
    resetPwaUpdateForTests();
    const reg = fakeRegister();
    const view = fakeWindow({ storage });
    startPwaUpdates({ register: reg.register, win: view.win });
    reg.registerSw();
    reg.needRefresh();
    const hook = renderHook(() => usePwaUpdate());
    expect(hook.result.current.visible, storage).toBe(true);
    pindahHalaman();
    view.doc.visibilityState = 'visible';
    act(() => view.fire('visibilitychange'));
    expect(reg.updateSW, storage).not.toHaveBeenCalled();
  }
});

test('R5: pembatas lintas muat ulang (sessionStorage): setelah muat ulang otomatis barusan, tidak mengulang dan spanduk tampil', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  view.store.set('qc-pwa-auto-reload', String(Date.now()));
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  const hook = renderHook(() => usePwaUpdate());
  expect(hook.result.current.visible).toBe(true);
  pindahHalaman();
  expect(reg.updateSW).not.toHaveBeenCalled();
});

test('R5: percobaan otomatis mencatat waktu di sessionStorage', () => {
  const { view } = armed();
  pindahHalaman();
  expect(Number(view.store.get('qc-pwa-auto-reload'))).toBeGreaterThan(0);
});

test('R5: tanpa registrasi dan bukan galat muat potongan, tidak ada muat ulang otomatis', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.needRefresh();
  pindahHalaman();
  expect(reg.updateSW).not.toHaveBeenCalled();
  expect(view.location.reload).not.toHaveBeenCalled();
});

test('R5: tanpa versi baru (needRefresh mati) berpindah halaman tidak memuat ulang', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  pindahHalaman();
  expect(reg.updateSW).not.toHaveBeenCalled();
});

test('R5: attachNavigationTrigger hanya meneruskan perpindahan path sungguhan (bukan muat awal atau ubah query)', () => {
  const { reg } = armed();
  let handler: (event: {
    fromLocation?: unknown;
    toLocation: { href: string };
    pathChanged: boolean;
  }) => void = () => undefined;
  const off = vi.fn();
  attachNavigationTrigger({
    subscribe: (_type, fn) => {
      handler = fn;
      return off;
    },
  });
  act(() => handler({ toLocation: { href: '/' }, pathChanged: true }));
  act(() => handler({ fromLocation: {}, toLocation: { href: '/?q=1' }, pathChanged: false }));
  expect(reg.updateSW).not.toHaveBeenCalled();
  act(() => handler({ fromLocation: {}, toLocation: { href: '/item' }, pathChanged: true }));
  act(() => vi.advanceTimersByTime(1_500));
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
});

test('A2: penanda macet TIDAK dihapus selama SW masih installing; dihapus hanya bila tak ada SW menunggu maupun dipasang', () => {
  const stuckWhileInstalling = fakeRegister({ waiting: false });
  const sw = fakeWorker();
  Object.assign(stuckWhileInstalling.registration, { installing: sw.worker });
  const first = fakeWindow();
  first.store.set('qc-pwa-auto-stuck', '1');
  startPwaUpdates({ register: stuckWhileInstalling.register, win: first.win });
  stuckWhileInstalling.registerSw();
  expect(first.store.get('qc-pwa-auto-stuck')).toBe('1');

  resetPwaUpdateForTests();
  const idle = fakeRegister({ waiting: false });
  const second = fakeWindow();
  second.store.set('qc-pwa-auto-stuck', '1');
  startPwaUpdates({ register: idle.register, win: second.win });
  idle.registerSw();
  expect(second.store.has('qc-pwa-auto-stuck')).toBe(false);
});

test('A3: penulisan pembatas melempar di tengah sesi (probe lulus): tidak ada percobaan otomatis, hanya spanduk', () => {
  const reg = fakeRegister();
  const view = fakeWindow({ storage: 'probe-only' });
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  const hook = renderHook(() => usePwaUpdate());
  // Probe lulus saat start, jadi pada awalnya percobaan dianggap boleh (tampil menunggu pemicu)...
  expect(hook.result.current.visible).toBe(false);
  pindahHalaman();
  // ...tetapi menulis pembatas gagal: batalkan, tanpa SKIP_WAITING, dan spanduk tampil.
  expect(reg.updateSW).not.toHaveBeenCalled();
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(hook.result.current.visible).toBe(true);
});

test('A4: kunci probe tidak tertinggal di sessionStorage', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  expect(view.store.has('qc-pwa-probe')).toBe(false);
});

// Pemulihan cangkang basi (2026-11-14): cangkang lama yang dilayani SW lama meminta potongan lazy yang sudah dihapus
// deploy baru; muat ulang yang dijawab SW lama dengan index.html lama dari pra-cache tidak memulihkan apa pun.
function brokenShell(
  options: { update?: (registration: ServiceWorkerRegistration) => Promise<void> } = {},
) {
  const reg = fakeRegister({ waiting: false });
  const order: string[] = [];
  const unregister = vi.fn(async () => {
    order.push('unregister');
    return true;
  });
  Object.assign(reg.registration, { unregister, installing: null });
  const customUpdate = options.update;
  if (customUpdate) reg.update.mockImplementation(() => customUpdate(reg.registration));
  const view = fakeWindow({
    cacheNames: ['workbox-precache-v2-https://qc.example/', 'qc-assets', 'cache-lain'],
  });
  view.location.reload.mockImplementation(() => order.push('reload'));
  const stop = startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  view.fire('vite:preloadError', { preventDefault: vi.fn() });
  const hook = renderHook(() => usePwaUpdate());
  return { reg, view, hook, unregister, order, stop };
}

test('pemulihan: halaman rusak dan tak ada SW menunggu/memasang: Muat ulang membuang SW + cache Workbox lalu memuat ulang', async () => {
  const { view, hook, unregister, order } = brokenShell();
  act(() => hook.result.current.reload());
  // Menunggu hasil update() dulu: belum memuat ulang cangkang basi.
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(hook.result.current.pending).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(unregister).toHaveBeenCalledTimes(1);
  expect(view.cacheNames()).toEqual(['cache-lain']);
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  expect(order).toEqual(['unregister', 'reload']);
  expect(hook.result.current.pending).toBe(false);
});

test('pemulihan: update() menemukan SW baru yang menunggu: dipakai lewat jalur aktivasi, tanpa membuang apa pun', async () => {
  const { reg, view, hook, unregister } = brokenShell({
    update: async (registration) => {
      Object.assign(registration, { waiting: {} });
    },
  });
  act(() => hook.result.current.reload());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  expect(unregister).not.toHaveBeenCalled();
  expect(view.cacheNames()).toHaveLength(3);
  expect(view.location.reload).not.toHaveBeenCalled();
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('pemulihan: update() menemukan SW baru yang masih dipasang: menunggu installed lalu mengaktifkannya', async () => {
  const sw = fakeWorker();
  const { reg, view, hook, unregister } = brokenShell({
    update: async (registration) => {
      Object.assign(registration, { installing: sw.worker });
    },
  });
  act(() => hook.result.current.reload());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(unregister).not.toHaveBeenCalled();
  expect(view.location.reload).not.toHaveBeenCalled();
  Object.assign(reg.registration, { waiting: {}, installing: null });
  act(() => sw.setState('installed'));
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  expect(unregister).not.toHaveBeenCalled();
});

test('pemulihan: update() tak kunjung selesai: setelah batas waktu cangkang basi dipulihkan', async () => {
  const { view, hook, unregister } = brokenShell({ update: () => new Promise(() => undefined) });
  act(() => hook.result.current.reload());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(7_000);
  });
  expect(unregister).not.toHaveBeenCalled();
  expect(view.location.reload).not.toHaveBeenCalled();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2_000);
  });
  expect(unregister).toHaveBeenCalledTimes(1);
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('pemulihan: update() ditolak, unregister gagal, atau caches.delete melempar: tetap memuat ulang tepat sekali', async () => {
  for (const mode of ['update', 'unregister', 'caches'] as const) {
    resetPwaUpdateForTests();
    const reg = fakeRegister({ waiting: false });
    const unregister = vi.fn(async () => {
      if (mode === 'unregister') throw new Error('gagal');
      return true;
    });
    Object.assign(reg.registration, { unregister, installing: null });
    if (mode === 'update') reg.update.mockRejectedValue(new Error('jaringan'));
    const view = fakeWindow({
      cacheNames: ['qc-assets'],
      cacheDeleteThrows: mode === 'caches',
    });
    const stop = startPwaUpdates({ register: reg.register, win: view.win });
    reg.registerSw();
    view.fire('vite:preloadError', { preventDefault: vi.fn() });
    const hook = renderHook(() => usePwaUpdate());
    act(() => hook.result.current.reload());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(view.location.reload, mode).toHaveBeenCalledTimes(1);
    stop();
  }
});

test('pemulihan: tanpa Cache Storage di peramban: tetap membuang SW dan memuat ulang', async () => {
  const reg = fakeRegister({ waiting: false });
  const unregister = vi.fn().mockResolvedValue(true);
  Object.assign(reg.registration, { unregister, installing: null });
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  view.fire('vite:preloadError', { preventDefault: vi.fn() });
  const hook = renderHook(() => usePwaUpdate());
  act(() => hook.result.current.reload());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(unregister).toHaveBeenCalledTimes(1);
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('pemulihan: klik berulang saat menunggu tidak menumpuk; pembersih membatalkan tanpa memuat ulang', async () => {
  const { view, hook, unregister, stop } = brokenShell({
    update: () => new Promise(() => undefined),
  });
  act(() => hook.result.current.reload());
  act(() => hook.result.current.reload());
  expect(hook.result.current.pending).toBe(true);
  stop();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000);
  });
  expect(unregister).not.toHaveBeenCalled();
  expect(view.location.reload).not.toHaveBeenCalled();
});

test('pemulihan: pemicu otomatis yang menjadi tidak aman (formulir belum tersimpan) tidak membuang apa pun', async () => {
  const { view, hook, unregister } = brokenShell({ update: () => new Promise(() => undefined) });
  pindahHalaman();
  // Halaman rusak yang menunggu otomatis tidak diam-diam: spanduk tetap tampil.
  expect(hook.result.current).toMatchObject({ pending: true, visible: true });
  const form = renderHook(() => useUnsavedChanges(true));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(9_000);
  });
  expect(unregister).not.toHaveBeenCalled();
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(hook.result.current.visible).toBe(true);
  form.unmount();
});

test('pemulihan: tanpa halaman rusak (bukan galat muat potongan) klik Muat ulang tetap langsung memuat ulang', () => {
  const reg = fakeRegister({ waiting: false });
  const unregister = vi.fn().mockResolvedValue(true);
  Object.assign(reg.registration, { unregister, installing: null });
  const view = fakeWindow({ cacheNames: ['qc-assets'] });
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  reg.needRefresh();
  renderHook(() => usePwaUpdate()).result.current.reload();
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  expect(unregister).not.toHaveBeenCalled();
});

// Fase 3 versi API: 426 CLIENT_OUTDATED memakai alur pembaruan yang sama dengan galat muat potongan.

test('426: tingkat outdated menyalakan needRefresh dan visible; formulir belum tersimpan menunda pemuatan ulang', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  const form = renderHook(() => useUnsavedChanges(true));
  const hook = renderHook(() => usePwaUpdate());
  act(() => raiseOutdatedLevel('outdated'));
  expect(hook.result.current.needRefresh).toBe(true);
  expect(hook.result.current.visible).toBe(true);
  expect(reg.updateSW).not.toHaveBeenCalled();
  expect(view.location.reload).not.toHaveBeenCalled();
  form.unmount();
});

test('426: bila aman, pemuatan ulang otomatis berjalan sekali (pembatas autoTried)', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  act(() => raiseOutdatedLevel('outdated'));
  act(() => vi.advanceTimersByTime(1_500));
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
  expect(reg.updateSW).toHaveBeenCalledWith(true);
  act(() => notifyClientOutdated());
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
});

test('426: tingkat deprecated saja tidak memuat ulang dan tidak menyalakan spanduk pembaruan', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  act(() => raiseOutdatedLevel('deprecated'));
  expect(usePwaUpdateSnapshotForTests()).toBe(false);
  expect(reg.updateSW).not.toHaveBeenCalled();
});

test('426 yang sudah terjadi sebelum startPwaUpdates tetap ditangani saat dimulai', () => {
  raiseOutdatedLevel('outdated');
  const reg = fakeRegister();
  const view = fakeWindow();
  const form = renderHook(() => useUnsavedChanges(true));
  startPwaUpdates({ register: reg.register, win: view.win });
  expect(usePwaUpdateSnapshotForTests()).toBe(true);
  form.unmount();
});

test('426: offline tidak melakukan apa-apa (seperti galat muat potongan)', () => {
  const reg = fakeRegister();
  const view = fakeWindow({ onLine: false });
  startPwaUpdates({ register: reg.register, win: view.win });
  act(() => raiseOutdatedLevel('outdated'));
  expect(usePwaUpdateSnapshotForTests()).toBe(false);
});

test('426: pembersih menghentikan langganan tingkat outdated', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  const stop = startPwaUpdates({ register: reg.register, win: view.win });
  stop();
  act(() => raiseOutdatedLevel('outdated'));
  expect(usePwaUpdateSnapshotForTests()).toBe(false);
});

// Unduhan versi baru (keputusan pemilik 2026-12-24): server sudah berganti build, SW baru belum selesai diunduh.
const SCRIPT = 'https://qc.test/sw.js';
function downloadSetup() {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  const cached: string[] = [];
  const names = Array.from({ length: 4 }, (_, i) => `https://qc.test/assets/${i}.js`);
  Object.assign(view.win, {
    fetch: async () => ({
      ok: true,
      text: async () => names.map((_, i) => `{url:"assets/${i}.js",revision:null}`).join(','),
    }),
    caches: {
      keys: async () => ['workbox-precache-v2'],
      open: async () => ({ keys: async () => cached.map((url) => ({ url })) }),
    },
  });
  const sw = fakeWorker();
  Object.assign(sw.worker, { scriptURL: SCRIPT });
  return {
    reg,
    view,
    sw,
    cacheNext: () => cached.push(names[cached.length] as string),
    install: () => Object.assign(reg.registration, { installing: sw.worker }),
    finish: () => {
      Object.assign(reg.registration, { installing: null, waiting: {} });
      act(() => sw.setState('installed'));
    },
    hook: () => renderHook(() => usePwaUpdate()),
    tick: (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms)),
  };
}

test('ikon header: lingkaran terisi menurut persen berkas yang tersimpan', async () => {
  const s = downloadSetup();
  startPwaUpdates({ register: s.reg.register, win: s.view.win });
  s.install();
  s.reg.registerSw();
  act(() => notifyChunkLoadFailure());
  await s.tick(0);
  const { container } = render(createElement(PwaDownloadChip));
  expect(container).toBeEmptyDOMElement();
  act(() => setDownloadHidden(true));
  s.cacheNext();
  await s.tick(1_000);
  expect(screen.getByRole('button', { name: /^Mengunduh versi baru 25%/ })).toBeInTheDocument();
  expect(container.querySelector('circle[stroke-dasharray]')).toHaveAttribute(
    'stroke-dasharray',
    '25 100',
  );
});

test('unduhan: persen mengikuti berkas yang tersimpan, lalu selesai saat SW menunggu', async () => {
  const s = downloadSetup();
  startPwaUpdates({ register: s.reg.register, win: s.view.win });
  s.install();
  s.reg.registerSw();
  raiseBuildChanged();
  const hook = s.hook();
  await s.tick(0);
  expect(hook.result.current).toMatchObject({ downloading: true, percent: 0 });
  s.cacheNext();
  await s.tick(1_000);
  expect(hook.result.current.percent).toBe(25);
  s.finish();
  expect(hook.result.current).toMatchObject({ downloading: false, percent: undefined });
});

test('unduhan gagal (redundant): keadaan mengunduh berakhir', async () => {
  const s = downloadSetup();
  startPwaUpdates({ register: s.reg.register, win: s.view.win });
  s.install();
  s.reg.registerSw();
  raiseBuildChanged();
  const hook = s.hook();
  await s.tick(0);
  // Urutan spesifikasi: `redundant` diumumkan selagi `installing` belum dikosongkan.
  act(() => s.sw.setState('redundant'));
  expect(hook.result.current.downloading).toBe(false);
});

test('unduhan: pindah halaman saat memeriksa atau mengunduh tidak memuat ulang dan tidak menghabiskan percobaan otomatis', async () => {
  const s = downloadSetup();
  startPwaUpdates({ register: s.reg.register, win: s.view.win });
  s.reg.registerSw();
  raiseBuildChanged();
  notifyNavigation();
  s.install();
  await s.tick(0);
  notifyNavigation();
  await s.tick(20_000);
  expect(s.view.location.reload).not.toHaveBeenCalled();
  s.finish();
  pindahHalaman();
  expect(s.reg.updateSW).toHaveBeenCalledWith(true);
});

test('unduhan: Muat ulang ditekan sebelum pemeriksaan selesai tidak membuka versi lama', async () => {
  const s = downloadSetup();
  startPwaUpdates({ register: s.reg.register, win: s.view.win });
  s.reg.registerSw();
  raiseBuildChanged();
  const hook = s.hook();
  act(() => hook.result.current.reload());
  expect(hook.result.current.pending).toBe(true);
  s.install();
  await s.tick(0);
  expect(hook.result.current).toMatchObject({ pending: false, downloading: true, visible: true });
  expect(s.view.location.reload).not.toHaveBeenCalled();
});

test('unduhan: percobaan otomatis yang baru menemukan SW baru dikembalikan dan dipakai setelah unduhan selesai', async () => {
  const s = downloadSetup();
  startPwaUpdates({ register: s.reg.register, win: s.view.win });
  s.reg.registerSw();
  raiseBuildChanged();
  await s.tick(0);
  pindahHalaman();
  s.install();
  await s.tick(0);
  expect(s.view.store.has('qc-pwa-auto-reload')).toBe(false);
  const postMessage = vi.fn();
  Object.assign(s.reg.registration, { installing: null, waiting: { postMessage } });
  act(() => s.sw.setState('installed'));
  pindahHalaman();
  expect(s.reg.updateSW).toHaveBeenCalledWith(true);
  expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
});

test('build berganti tanpa SW baru: Muat ulang memuat ulang tanpa membuang cache', async () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow({ cacheNames: ['workbox-precache-v2'] });
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  raiseBuildChanged();
  const hook = renderHook(() => usePwaUpdate());
  act(() => hook.result.current.reload());
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  expect(view.cacheDelete).not.toHaveBeenCalled();
});

test('halaman dimuat ulang di tengah unduhan: register belum selesai, unduhan tetap terlihat', async () => {
  const s = downloadSetup();
  s.install();
  Object.assign(s.reg.registration, { active: {} });
  Object.assign(s.view.nav.serviceWorker as object, {
    getRegistration: async () => s.reg.registration,
  });
  startPwaUpdates({ register: s.reg.register, win: s.view.win });
  raiseBuildChanged();
  const hook = s.hook();
  await s.tick(0);
  expect(hook.result.current.downloading).toBe(true);
  s.reg.registerSw();
  expect(s.reg.updateFoundListenerCount()).toBe(1);
});

test('unduhan lama yang masih maju tidak menyerah setelah 15 detik; isian baru membatalkan muat ulang', async () => {
  for (const dirty of [false, true]) {
    resetPwaUpdateForTests();
    resetBusyForTests();
    const s = downloadSetup();
    startPwaUpdates({ register: s.reg.register, win: s.view.win });
    s.install();
    s.reg.registerSw();
    notifyChunkLoadFailure();
    const hook = s.hook();
    await s.tick(0);
    act(() => hook.result.current.reload());
    s.cacheNext();
    await s.tick(16_000);
    expect(s.view.location.reload).not.toHaveBeenCalled();
    expect(hook.result.current.pending).toBe(true);
    if (dirty) beginBusy();
    s.finish();
    expect(s.reg.updateSW).toHaveBeenCalledTimes(dirty ? 0 : 1);
  }
});

test('unduhan: Muat ulang dari spanduk lain saat SW sedang dipasang memunculkan spanduk kemajuan', async () => {
  const s = downloadSetup();
  startPwaUpdates({ register: s.reg.register, win: s.view.win });
  s.install();
  s.reg.registerSw();
  raiseBuildChanged();
  const hook = s.hook();
  await s.tick(0);
  expect(hook.result.current.visible).toBe(false);
  act(() => hook.result.current.reload());
  expect(hook.result.current).toMatchObject({ pending: true, downloading: true, visible: true });
});

test('SW baru yang selalu gagal dipasang: spanduk tampil, dan Muat ulang memulihkan cangkang (kecuali server tak menjawab)', async () => {
  for (const serverDown of [false, true]) {
    resetPwaUpdateForTests();
    const reg = fakeRegister({ waiting: false });
    const view = fakeWindow({ cacheNames: ['workbox-precache-v2'], serverDown });
    const unregister = vi.fn().mockResolvedValue(true);
    Object.assign(reg.registration, { unregister });
    let sw = fakeWorker();
    reg.update.mockImplementation(async () => {
      sw = fakeWorker();
      Object.assign(reg.registration, { installing: sw.worker });
    });
    const fail = () => {
      act(() => sw.setState('redundant'));
      Object.assign(reg.registration, { installing: null });
    };
    const tick = () => act(() => vi.advanceTimersByTimeAsync(0));
    startPwaUpdates({ register: reg.register, win: view.win });
    reg.registerSw();
    raiseBuildChanged();
    const hook = renderHook(() => usePwaUpdate());
    await tick();
    fail();
    pindahHalaman();
    await tick();
    fail();
    expect(hook.result.current.visible).toBe(true);
    expect(view.location.reload).not.toHaveBeenCalled();
    act(() => hook.result.current.reload());
    await tick();
    fail();
    await tick();
    expect(unregister).toHaveBeenCalledTimes(serverDown ? 0 : 1);
    expect(view.location.reload).toHaveBeenCalledTimes(1);
  }
});

test('muat ulang yang dibatalkan lewat dialog peramban: tombol Muat ulang tetap berfungsi', () => {
  const { reg, view, hook } = armed();
  Object.assign(reg.registration, { waiting: null });
  act(() => hook.result.current.reload());
  act(() => hook.result.current.reload());
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  act(() => {
    vi.advanceTimersByTime(5_000);
  });
  act(() => hook.result.current.reload());
  expect(view.location.reload).toHaveBeenCalledTimes(2);
});

test('isian yang sudah ada sebelum Muat ulang ditekan tidak membatalkan penantian panjang', async () => {
  const s = downloadSetup();
  startPwaUpdates({ register: s.reg.register, win: s.view.win });
  s.install();
  s.reg.registerSw();
  notifyChunkLoadFailure();
  const hook = s.hook();
  await s.tick(0);
  const form = renderHook(() => useUnsavedChanges(true));
  act(() => hook.result.current.reload());
  s.cacheNext();
  await s.tick(16_000);
  s.finish();
  expect(s.reg.updateSW).toHaveBeenCalledTimes(1);
  form.unmount();
});

test('pemasangan yang gagal sesaat lalu berhasil: versi baru kembali dipakai diam-diam', async () => {
  const s = downloadSetup();
  startPwaUpdates({ register: s.reg.register, win: s.view.win });
  s.install();
  s.reg.registerSw();
  raiseBuildChanged();
  const hook = s.hook();
  await s.tick(0);
  act(() => s.sw.setState('redundant'));
  Object.assign(s.reg.registration, { installing: null });
  const retry = fakeWorker();
  s.reg.update.mockImplementationOnce(async () => {
    Object.assign(s.reg.registration, { installing: retry.worker });
  });
  pindahHalaman();
  await s.tick(0);
  act(() => s.reg.fireUpdateFound());
  expect(hook.result.current.visible).toBe(true);
  Object.assign(s.reg.registration, { installing: null, waiting: {} });
  act(() => retry.setState('installed'));
  expect(hook.result.current.visible).toBe(false);
  pindahHalaman();
  expect(s.reg.updateSW).toHaveBeenCalledWith(true);
});

test('halaman rusak: isian yang dibuat selama menunggu jawaban server membatalkan pemulihan otomatis tanpa membuang cache', async () => {
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow({ cacheNames: ['workbox-precache-v2'] });
  const unregister = vi.fn().mockResolvedValue(true);
  Object.assign(reg.registration, { unregister });
  let answer: (value: { ok: boolean }) => void = () => undefined;
  const ping = vi.fn(() => new Promise((resolve) => (answer = resolve)));
  Object.assign(view.win, { fetch: ping });
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  notifyChunkLoadFailure();
  const hook = renderHook(() => usePwaUpdate());
  pindahHalaman();
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(ping).toHaveBeenCalledTimes(1);
  const form = renderHook(() => useUnsavedChanges(true));
  answer({ ok: true });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(unregister).not.toHaveBeenCalled();
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(hook.result.current).toMatchObject({ pending: false, visible: true });
  form.unmount();
});

// ---- SW lama tertahan oleh permintaan di sela SKIP_WAITING (2026-12-25)

test('muat ulang otomatis menunggu permintaan halaman tujuan reda; menjadi tidak aman selama jeda: batal dan dicoba lagi', () => {
  const { reg, view, hook } = armed();
  act(() => notifyNavigation());
  act(() => vi.advanceTimersByTime(1_400));
  expect(reg.updateSW).not.toHaveBeenCalled();
  const end = beginBusy();
  act(() => vi.advanceTimersByTime(200));
  expect(reg.updateSW).not.toHaveBeenCalled();
  expect(hook.result.current.pending).toBe(false);
  expect(hook.result.current.visible).toBe(false);
  end();
  pindahHalaman();
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
  act(() => view.fire('controllerchange'));
  expect(view.location.reload).toHaveBeenCalledTimes(1);
});

test('klik Muat ulang tidak menunggu jeda', () => {
  const { reg, hook } = armed();
  act(() => hook.result.current.reload());
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
});

test('SW baru tertahan sampai batas waktu: halaman berikutnya yang masih versi lama memuat ulang tepat sekali lagi', async () => {
  vi.stubGlobal('__QC_BUILD_ID__', 'lama');
  const first = armed();
  act(() => first.hook.result.current.reload());
  act(() => vi.advanceTimersByTime(10_000));
  expect(first.view.location.reload).toHaveBeenCalledTimes(1);
  expect(first.view.store.get('qc-pwa-held-build')).toBe('lama');
  // Pengambilalihan yang datang sebelum halaman lama pergi tidak menghabiskan catatannya.
  act(() => first.view.fire('controllerchange'));
  expect(first.view.store.get('qc-pwa-held-build')).toBe('lama');

  for (const [build, waiting, busy, expected] of [
    ['lama', false, false, 1],
    ['lama', true, false, 1],
    ['baru', false, false, 0],
    ['lama', false, true, 0],
  ] as const) {
    const label = `${build} waiting=${waiting} busy=${busy}`;
    resetPwaUpdateForTests();
    vi.stubGlobal('__QC_BUILD_ID__', build);
    const end = busy ? beginBusy() : undefined;
    const reg = fakeRegister({ waiting });
    const view = fakeWindow();
    view.store.set('qc-pwa-held-build', 'lama');
    startPwaUpdates({ register: reg.register, win: view.win });
    reg.registerSw();
    if (waiting) {
      expect(view.location.reload, label).not.toHaveBeenCalled();
      view.fire('controllerchange');
    }
    expect(view.location.reload, label).toHaveBeenCalledTimes(expected);
    expect(view.store.has('qc-pwa-held-build'), label).toBe(false);
    vi.advanceTimersByTime(6_000);
    view.fire('controllerchange');
    expect(view.location.reload, label).toHaveBeenCalledTimes(expected);
    // Tidak aman saat itu: pemicu aman berikutnya yang memakai versi baru.
    end?.();
    if (busy) {
      await vi.advanceTimersByTimeAsync(0);
      pindahHalaman();
      expect(view.location.reload, label).toHaveBeenCalledTimes(1);
    }
  }
});

test('SW tertahan pada jalur otomatis: catatan ditulis, dan halaman berikutnya tetap selesai walau ada penanda macet dan pembatas', () => {
  vi.stubGlobal('__QC_BUILD_ID__', 'lama');
  const first = armed();
  pindahHalaman();
  act(() => vi.advanceTimersByTime(10_000));
  expect(first.view.location.reload).toHaveBeenCalledTimes(1);
  const stored = new Map(first.view.store);
  expect([...stored.keys()].sort()).toEqual([
    'qc-pwa-auto-reload',
    'qc-pwa-auto-stuck',
    'qc-pwa-held-build',
  ]);
  resetPwaUpdateForTests();
  const reg = fakeRegister({ waiting: false });
  const view = fakeWindow();
  for (const [key, value] of stored) view.store.set(key, value);
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  expect(view.location.reload).toHaveBeenCalledTimes(1);
  expect(view.store.has('qc-pwa-auto-stuck')).toBe(false);
});

test('muat ulang yang batal (tidak aman, atau ditolak di dialog peramban) tidak meninggalkan catatan: pergantian SW sesudahnya tidak memuat ulang sendiri', () => {
  for (const mode of ['tidak aman', 'ditolak'] as const) {
    resetPwaUpdateForTests();
    const { view, hook } = armed();
    if (mode === 'ditolak') act(() => hook.result.current.reload());
    else pindahHalaman();
    const end = mode === 'tidak aman' ? beginBusy() : undefined;
    act(() => vi.advanceTimersByTime(10_000));
    act(() => vi.advanceTimersByTime(5_000));
    end?.();
    const before = view.location.reload.mock.calls.length;
    expect(before, mode).toBe(mode === 'ditolak' ? 1 : 0);
    expect(view.store.has('qc-pwa-held-build'), mode).toBe(false);
    act(() => view.fire('controllerchange'));
    expect(view.location.reload, mode).toHaveBeenCalledTimes(before);
  }
});

test('pergantian SW yang baru datang lama sesudah halaman dibuka tidak memuat ulang sendiri, menunggu pemicu', () => {
  const reg = fakeRegister();
  const view = fakeWindow();
  vi.stubGlobal('__QC_BUILD_ID__', 'lama');
  view.store.set('qc-pwa-held-build', 'lama');
  startPwaUpdates({ register: reg.register, win: view.win });
  reg.registerSw();
  vi.advanceTimersByTime(16_000);
  view.fire('controllerchange');
  expect(view.location.reload).not.toHaveBeenCalled();
  expect(usePwaUpdateSnapshotForTests()).toBe(true);
});

test('pindah halaman lagi selama jeda memulai jeda dari awal', () => {
  const { reg } = armed();
  act(() => notifyNavigation());
  act(() => vi.advanceTimersByTime(1_400));
  act(() => notifyNavigation());
  act(() => vi.advanceTimersByTime(1_400));
  expect(reg.updateSW).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(100));
  expect(reg.updateSW).toHaveBeenCalledTimes(1);
});
