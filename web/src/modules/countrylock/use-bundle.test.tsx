import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { createFakeBridge, createFakeBundle, createFakeBundleStatus } from './fake-bridge';
import { supportsBundle, useBundle } from './use-bundle';

describe('supportsBundle', () => {
  test('hanya untuk jembatan v12 ke atas yang punya bundle', () => {
    expect(supportsBundle(null)).toBe(false);
    expect(supportsBundle(createFakeBridge())).toBe(true);
    expect(supportsBundle(createFakeBridge({ version: 11 }))).toBe(false);
  });
});

describe('useBundle', () => {
  test('memuat bundel dan status, memicu sinkron SEKALI saat dipasang', async () => {
    const bridge = createFakeBridge();
    const { result, rerender } = renderHook(() => useBundle(bridge));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.bundle?.number).toBe(1);
    expect(result.current.status?.state).toBe('idle');
    rerender();
    expect(bridge.bundleCalls.sync).toBe(1);
    act(() => result.current.sync());
    expect(bridge.bundleCalls.sync).toBe(2);
  });

  test('status berubah lewat onChange; bundel dimuat ulang saat nomor aktif berubah dan saat sinkron selesai', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useBundle(bridge));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const loads = bridge.bundleCalls.get;

    act(() =>
      bridge.emitBundle({ state: 'syncing', phase: 'download', progress: { done: 1, total: 3 } }),
    );
    expect(result.current.status?.phase).toBe('download');
    expect(bridge.bundleCalls.get).toBe(loads); // sedang berjalan, nomor sama: tidak dimuat ulang

    bridge.setBundle(createFakeBundle({ number: 2 }));
    act(() => bridge.emitBundle({ state: 'ok', phase: null, progress: null, activeNumber: 2 }));
    await waitFor(() => expect(result.current.bundle?.number).toBe(2));
    expect(bridge.bundleCalls.get).toBeGreaterThan(loads);

    // Nomor aktif berubah tanpa state ok (mis. dipromosikan saat idle) juga memuat ulang.
    const before = bridge.bundleCalls.get;
    bridge.setBundle(createFakeBundle({ number: 3 }));
    act(() => bridge.emitBundle({ state: 'idle', activeNumber: 3 }));
    await waitFor(() => expect(result.current.bundle?.number).toBe(3));
    expect(bridge.bundleCalls.get).toBeGreaterThan(before);
  });

  test('jembatan di bawah v12: tanpa bundel, tanpa panggilan', async () => {
    const bridge = createFakeBridge({ version: 11 });
    const { result } = renderHook(() => useBundle(bridge));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.supported).toBe(false);
    expect(result.current.bundle).toBeNull();
    act(() => result.current.sync());
    expect(bridge.bundleCalls).toEqual({ get: 0, sync: 0, status: 0 });
  });

  test('status awal galat dibawa apa adanya', async () => {
    const bridge = createFakeBridge({
      bundle: {
        status: async () => createFakeBundleStatus({ state: 'error', error: 'NO_BUNDLE' }),
      },
    });
    const { result } = renderHook(() => useBundle(bridge));
    await waitFor(() => expect(result.current.status?.error).toBe('NO_BUNDLE'));
  });
});
