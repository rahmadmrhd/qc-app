import type { DeviceWebStatus } from '@countrylock/bridge-contract';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { createFakeBridge } from './fake-bridge';
import { supportsDeviceWeb, useDeviceWeb } from './use-device-web';

describe('useDeviceWeb', () => {
  test('jembatan lama (v15): tidak didukung dan tak memanggil apa pun', async () => {
    const bridge = createFakeBridge({ version: 15 });
    expect(supportsDeviceWeb(bridge)).toBe(false);
    const { result, unmount } = renderHook(() => useDeviceWeb(bridge));
    expect(result.current.supported).toBe(false);
    expect(result.current.status).toBeNull();
    await act(async () => {
      await result.current.open({ kind: 'single', brandId: 'b' });
      result.current.reload();
      result.current.close();
      result.current.setBounds({ x: 0, y: 0, width: 400, height: 300 });
      result.current.setVisible(true);
    });
    unmount();
    expect(bridge.deviceWebCalls).toEqual([]);
    expect(result.current.status).toBeNull();
  });

  test('jembatan tanpa objek deviceWeb tidak didukung', () => {
    const bridge = createFakeBridge();
    (bridge as unknown as { deviceWeb?: unknown }).deviceWeb = undefined;
    expect(supportsDeviceWeb(bridge)).toBe(false);
  });

  test('status awal dimuat dan pembaruan dari proses utama diikuti', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useDeviceWeb(bridge));
    expect(result.current.supported).toBe(true);
    await waitFor(() => expect(result.current.status?.state).toBe('idle'));
    act(() => bridge.emitDeviceWeb({ state: 'loading', host: '192.168.88.5' }));
    expect(result.current.status).toMatchObject({ state: 'loading', host: '192.168.88.5' });
  });

  test('open mengirim sasaran apa adanya (tanpa URL/IP) dan memakai status jawabannya', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useDeviceWeb(bridge));
    await act(async () => {
      await result.current.open({ kind: 'multi', mac: 'AA:BB:CC:DD:EE:01' });
    });
    expect(bridge.deviceWebCalls).toEqual([
      { name: 'open', target: { kind: 'multi', mac: 'AA:BB:CC:DD:EE:01' } },
    ]);
    expect(result.current.status?.state).toBe('loaded');
  });

  test('open yang melempar menjadi status gagal generik', async () => {
    const bridge = createFakeBridge({
      deviceWeb: {
        open: async () => {
          throw new Error('Error invoking remote method: rahasia');
        },
      },
    });
    const { result } = renderHook(() => useDeviceWeb(bridge));
    await act(async () => {
      await result.current.open({ kind: 'single', brandId: 'b' });
    });
    expect(result.current.status).toEqual({
      state: 'failed',
      host: null,
      visible: false,
      error: 'Perangkat tidak dapat dibuka',
    });
  });

  test('reload, close, setBounds, setVisible diteruskan', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useDeviceWeb(bridge));
    await act(async () => {
      result.current.reload();
      result.current.setBounds({ x: 1, y: 2, width: 400, height: 300 });
      result.current.setVisible(false);
      result.current.close();
    });
    expect(bridge.deviceWebCalls).toEqual([
      { name: 'reload' },
      { name: 'setBounds', rect: { x: 1, y: 2, width: 400, height: 300 } },
      { name: 'setVisible', visible: false },
      { name: 'close' },
    ]);
  });

  test('dilepas: menutup penampil dan berhenti mendengarkan', async () => {
    const bridge = createFakeBridge();
    const { result, unmount } = renderHook(() => useDeviceWeb(bridge));
    await waitFor(() => expect(result.current.status).not.toBeNull());
    unmount();
    expect(bridge.deviceWebCalls).toContainEqual({ name: 'close' });
    bridge.emitDeviceWeb({ state: 'failed', error: 'x' });
    expect(result.current.status?.state).not.toBe('failed');
  });
});

describe('useDeviceWeb: setBounds mengembalikan hasil', () => {
  test('true bila diterima, false bila proses utama gagal, false bila tak didukung', async () => {
    const ok = createFakeBridge();
    const hookOk = renderHook(() => useDeviceWeb(ok));
    let accepted: boolean | undefined;
    await act(async () => {
      accepted = await hookOk.result.current.setBounds({ x: 1, y: 2, width: 400, height: 300 });
    });
    expect(accepted).toBe(true);

    const bad = createFakeBridge({
      deviceWeb: {
        setBounds: async () => {
          throw new Error('galat');
        },
      },
    });
    const hookBad = renderHook(() => useDeviceWeb(bad));
    await act(async () => {
      accepted = await hookBad.result.current.setBounds({ x: 1, y: 2, width: 400, height: 300 });
    });
    expect(accepted).toBe(false);

    const old = createFakeBridge({ version: 15 });
    const hookOld = renderHook(() => useDeviceWeb(old));
    await act(async () => {
      accepted = await hookOld.result.current.setBounds({ x: 1, y: 2, width: 400, height: 300 });
    });
    expect(accepted).toBe(false);
  });
});

describe('useDeviceWeb: balasan open yang tertinggal (N6)', () => {
  test('balasan open A yang datang terlambat tidak menimpa keadaan open B', async () => {
    const replies: Array<(status: DeviceWebStatus) => void> = [];
    const bridge = createFakeBridge({
      deviceWeb: {
        open: () =>
          new Promise<DeviceWebStatus>((resolve) => {
            replies.push(resolve);
          }),
      },
    });
    const { result } = renderHook(() => useDeviceWeb(bridge));
    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.open({ kind: 'single', brandId: 'a' });
      second = result.current.open({ kind: 'single', brandId: 'b' });
    });
    await act(async () => {
      replies[1]?.({ state: 'loading', host: '192.168.88.2', visible: false, error: null });
      await second;
    });
    expect(result.current.status?.host).toBe('192.168.88.2');
    await act(async () => {
      replies[0]?.({
        state: 'failed',
        host: null,
        visible: false,
        error: 'Perangkat tidak dapat dibuka',
      });
      await first;
    });
    expect(result.current.status).toMatchObject({ state: 'loading', host: '192.168.88.2' });
  });

  test('open yang ditolak terlambat juga tak menimpa; close membatalkan balasan open yang tertunda', async () => {
    const rejects: Array<(error: Error) => void> = [];
    const bridge = createFakeBridge({
      deviceWeb: {
        open: () =>
          new Promise<DeviceWebStatus>((_resolve, reject) => {
            rejects.push(reject);
          }),
      },
    });
    const { result } = renderHook(() => useDeviceWeb(bridge));
    await waitFor(() => expect(result.current.status?.state).toBe('idle'));
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.open({ kind: 'single', brandId: 'a' });
    });
    act(() => result.current.close());
    await act(async () => {
      rejects[0]?.(new Error('lambat'));
      await pending;
    });
    expect(result.current.status?.state).not.toBe('failed');
  });
});
