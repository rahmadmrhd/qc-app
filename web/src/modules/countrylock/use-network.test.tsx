import type { NetworkStatus } from '@countrylock/bridge-contract';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { createFakeBridge, createFakeNetworkStatus } from './fake-bridge';
import { supportsNetwork, useNetwork } from './use-network';

const confirm = (
  fix: 'add' | 'fix-prefix' | 'disable-dhcp',
): { fix: typeof fix; adapterMac: string; computerIp: string; prefixLength: number } => ({
  fix,
  adapterMac: 'AA-BB-CC-00-00-01',
  computerIp: '192.168.1.20',
  prefixLength: 24,
});

describe('supportsNetwork', () => {
  test('hanya untuk jembatan v14 ke atas yang punya network', () => {
    expect(supportsNetwork(null)).toBe(false);
    expect(supportsNetwork(createFakeBridge())).toBe(true);
    expect(supportsNetwork(createFakeBridge({ version: 13 }))).toBe(false);
  });
});

describe('useNetwork', () => {
  test('jembatan lama: supported false, tanpa status dan tanpa memanggil apa pun', async () => {
    const bridge = createFakeBridge({ version: 13 });
    const { result } = renderHook(() => useNetwork(bridge));
    expect(result.current.supported).toBe(false);
    expect(result.current.status).toBeNull();
    await act(async () => {
      await result.current.check();
    });
    expect(bridge.networkCalls.status).toBe(0);
    expect(bridge.networkCalls.check).toBe(0);
  });

  test('status() awal dimuat dan check dipanggil saat halaman dibuka', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useNetwork(bridge));
    await waitFor(() => expect(result.current.status?.verdict.kind).toBe('ok'));
    expect(bridge.networkCalls.status).toBe(1);
    expect(bridge.networkCalls.check).toBe(1);
    expect(result.current.supported).toBe(true);
  });

  test('check juga dipanggil saat jendela fokus, dan berhenti setelah dilepas', async () => {
    const bridge = createFakeBridge();
    const { result, unmount } = renderHook(() => useNetwork(bridge));
    await waitFor(() => expect(result.current.status).not.toBeNull());
    const before = bridge.networkCalls.check;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(bridge.networkCalls.check).toBe(before + 1));
    unmount();
    window.dispatchEvent(new Event('focus'));
    expect(bridge.networkCalls.check).toBe(before + 1);
  });

  test('pengumuman onChange lebih baru tidak ditimpa hasil status() awal yang lambat', async () => {
    let release!: (status: NetworkStatus) => void;
    const slow = new Promise<NetworkStatus>((resolve) => {
      release = resolve;
    });
    const bridge = createFakeBridge({
      network: { status: () => slow, check: async () => slow },
    });
    const { result } = renderHook(() => useNetwork(bridge));
    act(() => bridge.emitNetwork({ held: 'Kabel Ethernet tidak tersambung' }));
    expect(result.current.status?.held).toBe('Kabel Ethernet tidak tersambung');
    await act(async () => release(createFakeNetworkStatus({ held: null })));
    expect(result.current.status?.held).toBe('Kabel Ethernet tidak tersambung');
  });

  test('apply memanggil jembatan dan memakai status dari responsnya; hasilnya dicatat', async () => {
    const bridge = createFakeBridge();
    bridge.setNetworkApplyResult({ ok: false, reason: 'cancelled' });
    const { result } = renderHook(() => useNetwork(bridge));
    await waitFor(() => expect(result.current.status).not.toBeNull());
    await act(async () => {
      await result.current.apply(confirm('fix-prefix'));
    });
    expect(bridge.networkCalls.apply).toBe(1);
    // Yang dikonfirmasi (fix, adapter, alamat) ikut terkirim ke jembatan.
    expect(bridge.networkCalls.applied).toEqual([confirm('fix-prefix')]);
    expect(result.current.applyResult).toEqual({ ok: false, reason: 'cancelled' });
    // Pemeriksaan berikutnya menghapus hasil lama.
    await act(async () => {
      await result.current.check();
    });
    expect(result.current.applyResult).toBeNull();
  });

  test('setAdapter dan bypass diteruskan ke jembatan', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useNetwork(bridge));
    await waitFor(() => expect(result.current.status).not.toBeNull());
    await act(async () => {
      await result.current.setAdapter('AA-BB-CC-00-00-01');
      await result.current.setAdapter(null);
    });
    expect(bridge.networkCalls.setAdapter).toEqual(['AA-BB-CC-00-00-01', null]);
    act(() => result.current.bypass());
    await waitFor(() => expect(bridge.networkCalls.bypass).toBe(1));
  });

  test('galat dari jembatan tidak melempar ke komponen', async () => {
    const bridge = createFakeBridge({
      network: {
        apply: async () => {
          throw new Error('boom');
        },
      },
    });
    const { result } = renderHook(() => useNetwork(bridge));
    await waitFor(() => expect(result.current.status).not.toBeNull());
    await act(async () => {
      await result.current.apply(confirm('add'));
    });
    expect(result.current.applyResult).toEqual({ ok: false, reason: 'failed' });
  });
});
