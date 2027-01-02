import type { MultiDeviceDto, QcBridge } from '@countrylock/bridge-contract';
import { act, renderHook } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { useMultiCredential } from './use-multi-credential';

const device = (n: number, over: Partial<MultiDeviceDto> = {}) =>
  ({
    mac: `AA:${n}`,
    ip: `10.0.0.${n}`,
    status: 'waiting',
    pingable: true,
    credentialsExhausted: true,
    ...over,
  }) as MultiDeviceDto;

function setup(ok: boolean) {
  const tryDevice = vi.fn(async () =>
    ok ? { ok: true } : { ok: false, error: 'PERMISSION_DENIED' },
  );
  const bridge = { credentials: { tryDevice } } as unknown as QcBridge;
  const hook = renderHook(
    (devices: MultiDeviceDto[]) =>
      useMultiCredential({
        bridge,
        devices,
        brand: 'ubiquiti',
        username: 'ubnt',
        canAutoOpen: true,
      }),
    { initialProps: [device(1), device(2)] },
  );
  return { tryDevice, ...hook };
}

test('satu dialog; Batal tidak memunculkan dialog perangkat lain', () => {
  const { result, rerender } = setup(true);
  expect(result.current.prompt?.key).toBe('AA:1');
  act(() => result.current.dismiss());
  rerender([device(1), device(2)]);
  expect(result.current.prompt).toBeNull();
  // Tombol kunci tetap membuka.
  act(() => result.current.open('AA:2'));
  expect(result.current.prompt?.key).toBe('AA:2');
});

test('dicoba ulang tidak menutup dialog atau melepas Batal; sandi kosong ditolak', async () => {
  const { result, rerender, tryDevice } = setup(true);
  await act(async () => result.current.submit('a', ''));
  expect(tryDevice).not.toHaveBeenCalled();
  const retried = [device(1, { credentialsExhausted: false }), device(2)];
  rerender(retried);
  expect(result.current.prompt?.key).toBe('AA:1');
  act(() => result.current.dismiss());
  rerender(retried);
  rerender([device(1), device(2)]);
  expect(result.current.prompt).toBeNull();
});

test('sandi ditolak: dialog tetap; berhasil: tertutup dan menunggu perangkat pulih', async () => {
  const denied = setup(false);
  await act(async () => denied.result.current.submit('a', 'salah'));
  expect(denied.tryDevice).toHaveBeenCalledWith({
    brand: 'ubiquiti',
    host: '10.0.0.1',
    username: 'a',
    password: 'salah',
  });
  expect(denied.result.current.prompt?.reason).toContain('Login ditolak');

  const accepted = setup(true);
  await act(async () => accepted.result.current.submit('a', 'benar'));
  expect(accepted.result.current.prompt).toBeNull();
  accepted.rerender([device(1, { status: 'ready', credentialsExhausted: false }), device(2)]);
  expect(accepted.result.current.prompt?.key).toBe('AA:2');
});

test('canAutoOpen=false (mis. OCR menyala) tidak membuka dialog sendiri, tetapi open(mac) tetap membukanya', () => {
  const bridge = { credentials: { tryDevice: vi.fn() } } as unknown as QcBridge;
  const { result } = renderHook(() =>
    useMultiCredential({
      bridge,
      devices: [device(1), device(2)],
      brand: 'ubiquiti',
      username: 'ubnt',
      canAutoOpen: false,
    }),
  );
  expect(result.current.prompt).toBeNull();
  expect(result.current.exhaustedMac).toBe('AA:1');
  act(() => result.current.open('AA:1'));
  expect(result.current.prompt?.key).toBe('AA:1');
});
