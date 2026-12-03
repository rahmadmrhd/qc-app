import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { createFakeBridge, createFakeBundleStatus } from '@/modules/countrylock/fake-bridge';
import {
  resetBundleSyncStore,
  setBundleBackgrounded,
  startBundleSyncWatch,
  useBundleSyncStatus,
} from './bundle-sync-store';

function install(bridge: unknown) {
  (window as unknown as { qcBridge?: unknown }).qcBridge = bridge;
}

afterEach(() => {
  resetBundleSyncStore();
  delete (window as unknown as { qcBridge?: unknown }).qcBridge;
});

describe('bundle-sync-store', () => {
  test('tanpa jembatan atau jembatan lama: status tetap null dan tak ada panggilan', () => {
    startBundleSyncWatch();
    const old = createFakeBridge({ version: 11 });
    install(old);
    startBundleSyncWatch();
    const { result } = renderHook(() => useBundleSyncStatus());
    expect(result.current.status).toBeNull();
    expect(old.bundleCalls.status).toBe(0);
  });

  test('memuat status awal sekali per jembatan dan mengikuti pengumuman', async () => {
    const bridge = createFakeBridge();
    install(bridge);
    startBundleSyncWatch();
    startBundleSyncWatch();
    const { result } = renderHook(() => useBundleSyncStatus());
    await waitFor(() => expect(result.current.status?.state).toBe('idle'));
    expect(bridge.bundleCalls.status).toBe(1);
    act(() => bridge.emitBundle({ state: 'ok' }));
    expect(result.current.status?.state).toBe('ok');
  });

  test('pengumuman yang datang lebih dulu tidak ditimpa status awal', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const bridge = createFakeBridge({
      bundle: {
        status: async () => {
          await held;
          return createFakeBundleStatus({ state: 'idle' });
        },
      },
    });
    install(bridge);
    startBundleSyncWatch();
    const { result } = renderHook(() => useBundleSyncStatus());
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'download' }));
    await act(async () => release());
    expect(result.current.status?.state).toBe('syncing');
  });

  test('"di background" bertahan selama sinkron yang sama dan hilang pada sinkron berikutnya', () => {
    const bridge = createFakeBridge();
    install(bridge);
    startBundleSyncWatch();
    const { result } = renderHook(() => useBundleSyncStatus());
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'download' }));
    act(() => setBundleBackgrounded(true));
    act(() => bridge.emitBundle({ phase: 'verify' }));
    expect(result.current.backgrounded).toBe(true);
    act(() => bridge.emitBundle({ state: 'ok', phase: null }));
    expect(result.current.backgrounded).toBe(true);
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'manifest' }));
    expect(result.current.backgrounded).toBe(false);
  });

  test('reset berhenti berlangganan', () => {
    const bridge = createFakeBridge();
    install(bridge);
    startBundleSyncWatch();
    const { result } = renderHook(() => useBundleSyncStatus());
    act(() => resetBundleSyncStore());
    act(() => bridge.emitBundle({ state: 'syncing', phase: 'download' }));
    expect(result.current.status).toBeNull();
  });
});
