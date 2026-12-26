import type { RouterStatus } from '@countrylock/bridge-contract';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createFakeBridge, createFakeRouterStatus } from './fake-bridge';
import { supportsRouter, useRouter } from './use-router';

describe('supportsRouter', () => {
  test('hanya untuk jembatan v15 ke atas yang punya router', () => {
    expect(supportsRouter(null)).toBe(false);
    expect(supportsRouter(createFakeBridge())).toBe(true);
    expect(supportsRouter(createFakeBridge({ version: 14 }))).toBe(false);
  });
});

describe('useRouter', () => {
  test('jembatan lama: supported false, tanpa status dan tanpa memanggil apa pun', async () => {
    const bridge = createFakeBridge({ version: 14 });
    const { result } = renderHook(() => useRouter(bridge));
    expect(result.current.supported).toBe(false);
    expect(result.current.status).toBeNull();
    await act(async () => {
      await result.current.check();
    });
    expect(bridge.routerCalls.status).toBe(0);
    expect(bridge.routerCalls.check).toBe(0);
  });

  test('status() awal dimuat dan check dipanggil saat halaman dibuka', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useRouter(bridge));
    await waitFor(() => expect(result.current.status?.verdict.kind).toBe('ok'));
    expect(bridge.routerCalls.status).toBe(1);
    expect(bridge.routerCalls.check).toBe(1);
    expect(result.current.supported).toBe(true);
    // S-1/I-2 (re-review putaran 2): pemasangan halaman TIDAK menyertakan niat manual -- proses utama
    // (`ipc.ts`) membedakan ini dari tombol "Periksa lagi" untuk memutuskan apakah backoff dilewati.
    expect(bridge.routerCheckManual).toEqual([false]);
  });

  test('pembaruan dari onChange (emitRouter) mengganti status', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useRouter(bridge));
    await waitFor(() => expect(result.current.status).not.toBeNull());
    act(() =>
      bridge.emitRouter({ verdict: { kind: 'auth-failed', message: 'Kredensial router ditolak' } }),
    );
    expect(result.current.status?.verdict.kind).toBe('auth-failed');
  });

  test('check juga dipanggil saat jendela fokus, dan berhenti setelah dilepas', async () => {
    const bridge = createFakeBridge();
    const { result, unmount } = renderHook(() => useRouter(bridge));
    await waitFor(() => expect(result.current.status).not.toBeNull());
    const before = bridge.routerCalls.check;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(bridge.routerCalls.check).toBe(before + 1));
    unmount();
    window.dispatchEvent(new Event('focus'));
    expect(bridge.routerCalls.check).toBe(before + 1);
    // S-1/I-2 (re-review putaran 2): fokus jendela TIDAK menyertakan niat manual -- SEBELUMNYA (bug yang
    // diperbaiki putaran ini) kanal ini melewati backoff untuk SETIAP panggilan, jadi operator yang
    // berpindah-pindah jendela memicu percobaan rotasi baru tiap kali.
    expect(bridge.routerCheckManual.every((manual) => manual === false)).toBe(true);
  });

  test('pengumuman onChange lebih baru tidak ditimpa hasil status() awal yang lambat', async () => {
    let release!: (status: RouterStatus) => void;
    const slow = new Promise<RouterStatus>((resolve) => {
      release = resolve;
    });
    const bridge = createFakeBridge({
      router: { status: () => slow, check: async () => slow },
    });
    const { result } = renderHook(() => useRouter(bridge));
    act(() => bridge.emitRouter({ busy: true }));
    expect(result.current.status?.busy).toBe(true);
    await act(async () => release(createFakeRouterStatus({ busy: false })));
    expect(result.current.status?.busy).toBe(true);
  });

  test('check() manual memakai hasil jembatan dan menyertakan niat manual (S-1/I-2, re-review putaran 2)', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useRouter(bridge));
    await waitFor(() => expect(result.current.status).not.toBeNull());
    const before = bridge.routerCalls.check;
    await act(async () => {
      await result.current.check();
    });
    expect(bridge.routerCalls.check).toBe(before + 1);
    // `check()` yang dikembalikan hook ini adalah SATU-SATUNYA jalur yang dipakai tombol "Periksa lagi"
    // (`router-card.tsx`) -- harus menyertakan `manual: true` supaya proses utama melewati backoff.
    expect(bridge.routerCheckManual.at(-1)).toBe(true);
  });
});

test('lostAt: terisi saat router yang tadinya terbaca hilang, dilepas saat kembali', async () => {
  const bridge = createFakeBridge();
  const { result } = renderHook(() => useRouter(bridge));
  await waitFor(() => expect(result.current.status?.verdict.kind).toBe('ok'));
  expect(result.current.lostAt).toBeNull();
  act(() => bridge.emitRouter({ verdict: { kind: 'checking', message: '' } }));
  expect(result.current.lostAt).toBeNull();
  act(() => bridge.emitRouter({ verdict: { kind: 'not-found', message: 'x' } }));
  const since = result.current.lostAt;
  expect(since).toEqual(expect.any(Number));
  act(() => bridge.emitRouter({ verdict: { kind: 'unavailable', message: 'x' } }));
  expect(result.current.lostAt).toBe(since);
  act(() => bridge.emitRouter({ verdict: { kind: 'ok', message: '' } }));
  expect(result.current.lostAt).toBeNull();
});

describe('useRouter: meminta device-mode advanced', () => {
  afterEach(() => vi.useRealTimers());

  const start = async (setup: Partial<ReturnType<typeof createFakeBridge>['routerSetup']>) => {
    vi.useFakeTimers();
    const bridge = createFakeBridge({ routerSetup: setup });
    const { result } = renderHook(() => useRouter(bridge));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(async () => result.current.advanced?.request());
    return { bridge, result };
  };

  test('menunggu selama router mati, lalu memeriksa ulang sendiri', async () => {
    const deviceMode = vi.fn(async () => 'ready' as const).mockResolvedValueOnce(null as never);
    const { bridge, result } = await start({ deviceMode });
    expect(result.current.advanced?.phase).toBe('waiting');
    const before = bridge.routerCalls.check;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(result.current.advanced?.phase).toBe('waiting');
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(result.current.advanced?.phase).toBe('idle');
    expect(bridge.routerCalls.check).toBe(before + 1);
  });

  test('lewat 5 menit = boleh meminta lagi; masih tertunda = tetap menunggu; ditolak = alasan', async () => {
    const late = await start({
      requestAdvanced: async () => ({ ok: false, reason: 'device-mode-pending' }),
    });
    expect(late.result.current.advanced).toMatchObject({ phase: 'waiting', error: null });
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000 + 5000));
    expect(late.result.current.advanced?.phase).toBe('idle');
    const spent = await start({
      requestAdvanced: async () => ({ ok: false, reason: 'device-mode-attempts' }),
    });
    expect(spent.result.current.advanced).toMatchObject({
      phase: 'idle',
      error: 'device-mode-attempts',
    });
    const ready = await start({
      requestAdvanced: async () => ({ ok: false, reason: 'device-mode-ready' }),
    });
    expect(ready.result.current.advanced).toMatchObject({
      phase: 'idle',
      error: 'device-mode-ready',
    });
  });
});
