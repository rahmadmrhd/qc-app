// `fake-bridge.ts` TIDAK memakai spy `vi.fn()` untuk grup bridge mana pun (lihat `router`/`routerSync`: plain
// function + penghitung manual seperti `routerCalls`/`routerCheckManual`, dikonfirmasi `use-router.test.tsx`
// baris 73-75 yang menimpa `overrides.router` dengan fungsi biasa, bukan mock). Tes di sini mengikuti pola yang
// SAMA untuk `routerRotation` (menimpa lewat `overrides.routerRotation` dengan fungsi biasa + penghitung lokal
// per tes), BUKAN `bridge.routerRotation.status.mockResolvedValue(...)` seperti ditulis literal di brief plan
// -- lihat Ruling Task 7 di ledger.

import type { RotationResult, RotationStatus } from '@countrylock/bridge-contract';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { createFakeBridge } from './fake-bridge';
import { useRouterRotation } from './use-router-rotation';

describe('useRouterRotation', () => {
  test('jembatan lama (< v19): status null, tanpa panggilan kanal rotasi apa pun', async () => {
    let interfacesCalls = 0;
    const bridge = createFakeBridge({
      version: 15,
      routerRotation: {
        interfaces: async () => {
          interfacesCalls++;
          return [];
        },
      },
    });
    const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
    expect(result.current.status).toBeNull();
    expect(interfacesCalls).toBe(0);
  });

  test('tanpa brandId: status/candidates kosong, tanpa panggilan kanal selain interfaces', async () => {
    let statusCalls = 0;
    const bridge = createFakeBridge({
      version: 19,
      routerRotation: {
        status: async () => {
          statusCalls++;
          return { activePort: null, switching: false, drift: 'none' as const, journal: null };
        },
      },
    });
    const { result } = renderHook(() => useRouterRotation(bridge, null));
    expect(result.current.status).toBeNull();
    expect(result.current.candidates).toEqual([]);
    expect(statusCalls).toBe(0);
  });

  test('setelah switchTo sukses, status.activePort diperbarui SEKETIKA tanpa menunggu panggilan ulang status', async () => {
    const bridge = createFakeBridge({
      version: 19,
      routerRotation: {
        status: async (): Promise<RotationStatus> => ({
          activePort: 'ether2',
          switching: false,
          drift: 'none',
          journal: null,
        }),
        switchTo: async (): Promise<RotationResult> => ({ ok: true, active: 'ether3' }),
      },
    });
    const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
    await act(async () => {
      await result.current.switchTo('ether3');
    });
    // Status awal (dimuat saat mount) adalah 'ether2'; tanpa pembaruan optimistik hasil ini masih 'ether2'
    // (status tidak pernah dipanggil ulang oleh switchTo), jadi gagal di sini membuktikan optimistic-update
    // belum ada.
    expect(result.current.status?.activePort).toBe('ether3');
  });

  test('switchTo: panggilan kedua selagi switching diabaikan di sisi klien (cermin sisi klien dari A3)', async () => {
    const calls: Array<[string, string]> = [];
    let release!: (result: RotationResult) => void;
    const pending = new Promise<RotationResult>((resolve) => {
      release = resolve;
    });
    const bridge = createFakeBridge({
      version: 19,
      routerRotation: {
        switchTo: async (brandId: string, target: string) => {
          calls.push([brandId, target]);
          return pending;
        },
      },
    });
    const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
    act(() => {
      void result.current.switchTo('ether3');
    });
    act(() => {
      void result.current.switchTo('ether4'); // diabaikan, switching sudah true
    });
    expect(calls).toEqual([['merk-1', 'ether3']]);
    await act(async () => {
      release({ ok: true, active: 'ether3' });
      await pending;
    });
  });

  test('computerPort diteruskan dari routerRotation.candidates() (dibutuhkan dialog kandidat, Task 7 Ruling)', async () => {
    const bridge = createFakeBridge({
      version: 19,
      routerRotation: {
        candidates: async () => ({ computerPort: 'ether5', selected: ['ether2', 'ether3'] }),
      },
    });
    const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
    await waitFor(() => expect(result.current.computerPort).toBe('ether5'));
    expect(result.current.candidates).toEqual(['ether2', 'ether3']);
  });
});
