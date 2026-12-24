import type { DeviceWebStatus, DeviceWebTarget } from '@countrylock/bridge-contract';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEVICE_WEB_RETRY_MS, useAutoDeviceWeb } from './use-auto-device-web';

const SINGLE: DeviceWebTarget = { kind: 'single', brandId: 'b1' };
const MULTI: DeviceWebTarget = { kind: 'multi', mac: 'AA:BB:CC:DD:EE:01' };

function setup(target: DeviceWebTarget, reachable: boolean) {
  const open = vi.fn(async () => undefined);
  const reload = vi.fn();
  const onOpen = vi.fn();
  const initial = {
    target: target as DeviceWebTarget | null,
    reachable,
    blocked: false,
    epoch: 1,
    status: null as DeviceWebStatus | null,
  };
  const hook = renderHook(
    ({ status, ...rest }: typeof initial) =>
      useAutoDeviceWeb({ ...rest, onOpen, device: { supported: true, status, open, reload } }),
    { initialProps: initial },
  );
  let current = initial;
  const update = (patch: Partial<typeof initial>) => {
    current = { ...current, ...patch };
    hook.rerender(current);
  };
  return { open, reload, onOpen, update };
}

describe('useAutoDeviceWeb', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('tunggal: terbuka saat ping hijau, sekali saja, dan lagi sesudah merah lalu hijau', () => {
    const { open, onOpen, update } = setup(SINGLE, false);
    expect(open).not.toHaveBeenCalled();
    update({ reachable: true });
    update({ reachable: true });
    expect(open.mock.calls).toEqual([[SINGLE]]);
    expect(onOpen).toHaveBeenCalledWith(SINGLE);
    update({ reachable: false });
    update({ reachable: true });
    expect(open).toHaveBeenCalledTimes(2);
  });

  test('multi: tidak terbuka sendiri, tetapi dibuka ulang sesudah merah lalu hijau', () => {
    const { open, update } = setup(MULTI, true);
    expect(open).not.toHaveBeenCalled();
    update({ reachable: false });
    update({ reachable: true });
    expect(open.mock.calls).toEqual([[MULTI]]);
  });

  test('multi: IP perangkat yang sama berubah tanpa sempat merah = dibuka ulang; ganti baris tidak', () => {
    const { open, update } = setup(MULTI, true);
    update({ epoch: 2 });
    expect(open.mock.calls).toEqual([[MULTI]]);
    update({ target: { kind: 'multi', mac: 'AA:BB:CC:DD:EE:02' }, epoch: 3 });
    expect(open).toHaveBeenCalledTimes(1);
  });

  test('hijau lagi selagi inject: ditunda sampai inject selesai', () => {
    const { open, update } = setup(SINGLE, false);
    update({ reachable: true, blocked: true });
    expect(open).not.toHaveBeenCalled();
    update({ blocked: false });
    expect(open).toHaveBeenCalledTimes(1);
  });

  test('tunggal: bundel baru membuka ulang; sasaran dilepas tidak membuka apa pun', () => {
    const { open, update } = setup(SINGLE, true);
    update({ epoch: 2 });
    expect(open).toHaveBeenCalledTimes(2);
    update({ target: null, reachable: false });
    update({ reachable: true });
    expect(open).toHaveBeenCalledTimes(2);
  });

  test('halaman gagal dimuat dicoba lagi selama ping hijau; pembukaan yang ditolak tidak', () => {
    const failed = { state: 'failed', host: '192.168.88.1', visible: false, error: 'x' } as const;
    const { reload, update } = setup(SINGLE, true);
    update({ status: { ...failed, host: null } });
    act(() => vi.advanceTimersByTime(DEVICE_WEB_RETRY_MS));
    expect(reload).not.toHaveBeenCalled();
    update({ status: failed });
    act(() => vi.advanceTimersByTime(DEVICE_WEB_RETRY_MS));
    expect(reload).toHaveBeenCalledTimes(1);
    update({ status: { ...failed, state: 'loading' } });
    update({ status: failed });
    update({ reachable: false });
    act(() => vi.advanceTimersByTime(DEVICE_WEB_RETRY_MS));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
