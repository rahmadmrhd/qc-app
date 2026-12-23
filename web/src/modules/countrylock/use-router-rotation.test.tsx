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

  test('switchTo dipanggil selagi transaksi sebelumnya masih berjalan -> outcome "busy", BUKAN "unreachable" (Minor, review akhir: pesan "unreachable" menyiratkan router tak terjangkau padahal sebenarnya sedang sibuk)', async () => {
    let release!: (result: RotationResult) => void;
    const pending = new Promise<RotationResult>((resolve) => {
      release = resolve;
    });
    const bridge = createFakeBridge({
      version: 19,
      routerRotation: { switchTo: async () => pending },
    });
    const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
    act(() => {
      void result.current.switchTo('ether3');
    });
    await waitFor(() => expect(result.current.switching).toBe(true));
    const second = await result.current.switchTo('ether4');
    expect(second).toEqual({ ok: false, outcome: 'busy' });
    await act(async () => {
      release({ ok: true, active: 'ether3' });
      await pending;
    });
  });

  test('dua klik SANGAT cepat (dalam satu tick, sebelum React sempat re-render) -- panggilan kedua TETAP diabaikan (I-3, review akhir: state `switching` React belum ter-flush di antara dua panggilan sinkron, closure lama berdua membaca switching=false; perlu ref sinkron yang diset LANGSUNG, bukan hanya state)', async () => {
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
      // Dua panggilan dalam SATU act() -- tanpa boundary act() di antaranya, React belum sempat memproses
      // `setSwitching(true)` dari panggilan pertama sebelum panggilan kedua membaca closure `switching`.
      void result.current.switchTo('ether3');
      void result.current.switchTo('ether4');
    });
    expect(calls).toEqual([['merk-1', 'ether3']]); // BUKAN kedua-duanya terkirim ke router
    await act(async () => {
      release({ ok: true, active: 'ether3' });
      await pending;
    });
  });

  test('switchTo GAGAL -> status dibaca ULANG dari router (bukan hanya dibiarkan basi), agar drift setengah jadi nyata ikut terdeteksi (I-4a, review akhir)', async () => {
    let statusCalls = 0;
    const bridge = createFakeBridge({
      version: 19,
      routerRotation: {
        status: async () => {
          statusCalls++;
          // Panggilan kedua (setelah switchTo gagal) mengembalikan drift 'half' yang sebenarnya terjadi di router.
          return statusCalls === 1
            ? { activePort: 'ether2', switching: false, drift: 'none' as const, journal: null }
            : { activePort: 'ether2', switching: false, drift: 'half' as const, journal: null };
        },
        switchTo: async () => ({ ok: false as const, outcome: 'unreachable' as const }),
      },
    });
    const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
    await waitFor(() => expect(result.current.status?.activePort).toBe('ether2'));
    expect(statusCalls).toBe(1); // dimuat sekali saat mount
    await act(async () => {
      await result.current.switchTo('ether3');
    });
    await waitFor(() => expect(statusCalls).toBe(2)); // dibaca ULANG setelah switchTo gagal
    expect(result.current.status?.drift).toBe('half');
  });

  test('window kembali fokus -> status dan candidates dibaca ULANG (I-4a, review akhir: operator bisa berpindah tab lama, router mungkin berubah di luar aplikasi mis. lewat WinBox)', async () => {
    let statusCalls = 0;
    let candidatesCalls = 0;
    const bridge = createFakeBridge({
      version: 19,
      routerRotation: {
        status: async () => {
          statusCalls++;
          return { activePort: 'ether2', switching: false, drift: 'none' as const, journal: null };
        },
        candidates: async () => {
          candidatesCalls++;
          return { computerPort: 'ether5', selected: ['ether2', 'ether3'] };
        },
      },
    });
    renderHook(() => useRouterRotation(bridge, 'merk-1'));
    await waitFor(() => expect(statusCalls).toBe(1));
    expect(candidatesCalls).toBe(1);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(statusCalls).toBe(2));
    expect(candidatesCalls).toBe(2);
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

  test('bridge.routerRotation.switchTo MENOLAK (reject, bukan {ok:false}) -> hook tetap RESOLVE dengan outcome unreachable, tidak melempar ke pemanggil (I-2, review akhir: pemanggil G6 di runInject tidak membungkus try/catch, jadi exception yang lolos di sini membuat injecting macet true selamanya)', async () => {
    const bridge = createFakeBridge({
      version: 19,
      routerRotation: {
        switchTo: async () => {
          throw new Error('IPC terputus');
        },
      },
    });
    const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
    let outcome: RotationResult | undefined;
    await act(async () => {
      outcome = await result.current.switchTo('ether3');
    });
    expect(outcome).toEqual({ ok: false, outcome: 'unreachable' });
    expect(result.current.switching).toBe(false);
  });

  test('bridge.routerRotation.setCandidates MENOLAK (reject) -> tidak melempar ke pemanggil (I-2, review akhir)', async () => {
    const bridge = createFakeBridge({
      version: 19,
      routerRotation: {
        setCandidates: async () => {
          throw new Error('IPC terputus');
        },
      },
    });
    const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
    expect(() => {
      result.current.setCandidates(['ether2']);
    }).not.toThrow();
  });
});

test.each([true, false])('moveTo (ok: %s) memuat ulang daftar interface', async (ok) => {
  let loads = 0;
  const bridge = createFakeBridge({
    routerRotation: {
      interfaces: async () => {
        loads += 1;
        return [];
      },
      moveTo: async (_from, _to, port) =>
        ok ? { ok: true, active: port } : { ok: false, outcome: 'verify-failed' },
    },
  });
  const { result } = renderHook(() => useRouterRotation(bridge, 'u'));
  await waitFor(() => expect(loads).toBe(1));
  await act(async () => {
    await result.current.moveTo('u', 'm', 'ether3', 'sn:A');
  });
  expect(loads).toBe(2);
});

test('daftar interface kosong (router putus) tidak menimpa yang sudah ada; fokus jendela memuat ulang', async () => {
  const port = (name: string) => ({ name, running: true, mac: '', type: 'ether', bridge: null });
  let next = [port('ether3')];
  const bridge = createFakeBridge({ routerRotation: { interfaces: async () => next } });
  const { result } = renderHook(() => useRouterRotation(bridge, 'u'));
  await waitFor(() => expect(result.current.interfaces).toHaveLength(1));
  next = [];
  await act(async () => {
    await result.current.moveTo('u', 'm', 'ether3', 'sn:A');
  });
  expect(result.current.interfaces).toHaveLength(1);
  next = [port('ether3'), port('ether4')];
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  await waitFor(() => expect(result.current.interfaces).toHaveLength(2));
  next = [port('ether3')];
  act(() => result.current.reload());
  await waitFor(() => expect(result.current.interfaces).toHaveLength(1));
});
