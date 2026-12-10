import type { RouterStatus } from '@countrylock/bridge-contract';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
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

  test('check() manual memakai hasil jembatan', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useRouter(bridge));
    await waitFor(() => expect(result.current.status).not.toBeNull());
    const before = bridge.routerCalls.check;
    await act(async () => {
      await result.current.check();
    });
    expect(bridge.routerCalls.check).toBe(before + 1);
  });
});
