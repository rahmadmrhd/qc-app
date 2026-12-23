import type { BundleStatus } from '@countrylock/bridge-contract';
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
    // Halaman dibuka menghormati jarak minimum; hanya tombol manual yang memaksa.
    expect(bridge.bundleSyncForced).toEqual([false, true]);
  });

  test('hasil sync() dipakai bila tak ada pengumuman sesudah panggilan (jarak minimum: tanpa pengumuman)', async () => {
    const bridge = createFakeBridge({
      bundle: {
        sync: async () => createFakeBundleStatus({ state: 'error', error: 'APP_TOO_OLD' }),
      },
    });
    const { result } = renderHook(() => useBundle(bridge));
    await waitFor(() => expect(result.current.status?.error).toBe('APP_TOO_OLD'));
  });

  test('hasil sync() yang datang sesudah pengumuman lebih baru tidak menimpanya', async () => {
    let release!: (status: BundleStatus) => void;
    const held = new Promise<BundleStatus>((resolve) => {
      release = resolve;
    });
    const bridge = createFakeBridge({ bundle: { sync: () => held } });
    const { result } = renderHook(() => useBundle(bridge));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => bridge.emitBundle({ state: 'ok' }));
    await act(async () =>
      release(createFakeBundleStatus({ state: 'error', error: 'UNAVAILABLE' })),
    );
    expect(result.current.status?.state).toBe('ok');
  });

  test('bundel bernomor sama yang dimuat ulang tidak mengganti objeknya', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useBundle(bridge));
    await waitFor(() => expect(result.current.bundle?.number).toBe(1));
    const before = result.current.bundle;
    const loads = bridge.bundleCalls.get;
    bridge.setBundle(createFakeBundle());
    act(() => bridge.emitBundle({ state: 'syncing' }));
    act(() => bridge.emitBundle({ state: 'ok' }));
    await waitFor(() => expect(bridge.bundleCalls.get).toBeGreaterThan(loads));
    await act(async () => undefined);
    expect(result.current.bundle).toBe(before);
  });

  test('penanda rusak berubah: bundel dimuat ulang', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useBundle(bridge));
    await waitFor(() => expect(result.current.bundle?.number).toBe(1));
    bridge.setBundle(null);
    act(() => bridge.emitBundle({ state: 'error', error: 'CORRUPT', damaged: true }));
    await waitFor(() => expect(result.current.bundle).toBeNull());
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
    expect(bridge.bundleCalls).toEqual({ get: 0, apply: 0, sync: 0, status: 0 });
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

test('bundel yang tetap menunggu sesudah dimuat = pendingNumber; apply memakainya', async () => {
  const bridge = createFakeBridge();
  const { result } = renderHook(() => useBundle(bridge));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.pendingNumber).toBeNull();
  act(() => bridge.emitBundle({ state: 'ok', activeNumber: 1, readyNumber: 2 }));
  await waitFor(() => expect(result.current.pendingNumber).toBe(2));
  bridge.setBundle({ ...createFakeBundle(), number: 2 });
  let applied: boolean | undefined;
  await act(async () => {
    applied = await result.current.apply();
  });
  expect(applied).toBe(true);
  expect(bridge.bundleCalls.apply).toBe(1);
  expect(result.current.bundle?.number).toBe(2);
  act(() => bridge.emitBundle({ state: 'ok', activeNumber: 2, readyNumber: null }));
  await waitFor(() => expect(result.current.pendingNumber).toBeNull());
});

test('jembatan lama (v19) tak menawarkan bundel yang menunggu', async () => {
  const bridge = createFakeBridge({ version: 19 });
  const { result } = renderHook(() => useBundle(bridge));
  await waitFor(() => expect(result.current.loading).toBe(false));
  act(() => bridge.emitBundle({ state: 'ok', activeNumber: 1, readyNumber: 2 }));
  await act(async () => undefined);
  expect(result.current.pendingNumber).toBeNull();
});

test('apply memakai bundel yang lebih baru daripada yang ditawarkan: tetap dianggap berhasil', async () => {
  const bridge = createFakeBridge({
    bundle: { apply: async () => ({ ...createFakeBundle(), number: 3 }) },
  });
  const { result } = renderHook(() => useBundle(bridge));
  await waitFor(() => expect(result.current.loading).toBe(false));
  act(() => bridge.emitBundle({ state: 'ok', activeNumber: 1, readyNumber: 2 }));
  await waitFor(() => expect(result.current.pendingNumber).toBe(2));
  let applied: boolean | undefined;
  await act(async () => {
    applied = await result.current.apply();
  });
  expect(applied).toBe(true);
});

test('apply yang belum bisa (masih sibuk) atau gagal membaca: false dan bundel lama tetap dipakai', async () => {
  for (const answer of [createFakeBundle(), null]) {
    const bridge = createFakeBridge({ bundle: { apply: async () => answer } });
    const { result, unmount } = renderHook(() => useBundle(bridge));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => bridge.emitBundle({ state: 'ok', activeNumber: 1, readyNumber: 2 }));
    await waitFor(() => expect(result.current.pendingNumber).toBe(2));
    let applied: boolean | undefined;
    await act(async () => {
      applied = await result.current.apply();
    });
    expect(applied).toBe(false);
    expect(result.current.bundle?.number).toBe(1);
    unmount();
  }
});
