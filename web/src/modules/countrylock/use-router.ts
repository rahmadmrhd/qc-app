// Keadaan router jump di desktop (hanya-baca), lewat jembatan v15 (`ROUTER_BRIDGE_VERSION`). Status dimiliki proses utama;
// hook ini hanya menampilkannya dan meneruskan tombol "Periksa lagi". Jembatan lama tidak punya `router`: hook
// mengembalikan status kosong dan tak memanggil apa pun (kartu tak tampil). Sandi router tak pernah sampai ke sini.

import { ROUTER_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type { QcBridge, RouterSetupFailure, RouterStatus } from '@countrylock/bridge-contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CONFIRM_MS, POLL_MS, supportsRouterSetup } from './components/router-setup-dialog';

export function supportsRouter(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    bridge.version >= ROUTER_BRIDGE_VERSION &&
    typeof bridge.router === 'object' &&
    bridge.router !== null
  );
}

export interface UseRouter {
  supported: boolean;
  status: RouterStatus | null;
  /** Sejak kapan router yang tadinya terbaca berhenti menjawab (`Date.now()`); `null` = tidak terputus. */
  lostAt?: number | null;
  check(): Promise<void>;
  /** Meminta device-mode advanced dari kartu; tak ada = jembatan lama. Disimpan di sini karena kartu dilepas saat Popover menutup. */
  advanced?: {
    phase: 'idle' | 'sending' | 'waiting';
    error: RouterSetupFailure | null;
    request(): Promise<void>;
  };
}

/** Router tidak menjawab di alamatnya; verdict lain berarti ada yang menjawab atau belum selesai diperiksa. */
const LOST: ReadonlySet<string> = new Set([
  'not-found',
  'found-elsewhere',
  'unavailable',
  'waiting-network',
]);

/**
 * Memuat status, berlangganan perubahan, dan memeriksa ulang saat halaman dibuka dan saat jendela fokus. Pengumuman dari
 * proses utama lebih baru daripada `status()` awal (penghitung `fresh`), jadi yang awal tidak boleh menimpanya.
 */
export function useRouter(bridge: QcBridge): UseRouter {
  const supported = supportsRouter(bridge);
  const [status, setStatus] = useState<RouterStatus | null>(null);
  const freshRef = useRef(0);
  const aliveRef = useRef(true);

  const [lostAt, setLostAt] = useState<number | null>(null);
  const seenRef = useRef(false);
  const accept = useCallback((next: RouterStatus) => {
    freshRef.current += 1;
    if (!aliveRef.current) return;
    setStatus(next);
    if (next.verdict.kind === 'ok') {
      seenRef.current = true;
      setLostAt(null);
    } else if (seenRef.current && LOST.has(next.verdict.kind)) {
      seenRef.current = false;
      setLostAt(Date.now());
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    if (!supported) return;
    freshRef.current = 0;
    const stop = bridge.router.onChange(accept);
    bridge.router
      .status()
      .then((next) => {
        if (freshRef.current === 0) accept(next);
      })
      .catch(() => undefined);

    // S-1/I-2 (re-review putaran 2): pemasangan halaman dan fokus jendela -- SENGAJA TANPA `{ manual: true }`
    // (lihat dokumentasi di `check` yang dikembalikan hook ini, di bawah), supaya proses utama tidak melewati
    // backoff rotasi/silent-write hanya karena operator berpindah jendela.
    const checkNow = (): void => {
      const before = freshRef.current;
      bridge.router
        .check()
        .then((next) => {
          if (aliveRef.current && freshRef.current === before) accept(next);
        })
        .catch(() => undefined);
    };
    checkNow();
    window.addEventListener('focus', checkNow);
    return () => {
      aliveRef.current = false;
      window.removeEventListener('focus', checkNow);
      stop();
    };
  }, [bridge, supported, accept]);

  const check = useCallback(async () => {
    if (!supported) return;
    const before = freshRef.current;
    try {
      // S-1/I-2 (re-review putaran 2): INI (dikembalikan ke `router-card.tsx` sebagai tombol "Periksa lagi")
      // adalah SATU-SATUNYA jalur niat manual -- `checkNow` di atas (pemasangan halaman, fokus jendela) TIDAK
      // menyertakan `manual: true`, jadi proses utama (`ipc.ts`) membedakan dan hanya melewati backoff
      // rotasi/silent-write di sini.
      const next = await bridge.router.check({ manual: true });
      if (aliveRef.current && freshRef.current === before) accept(next);
    } catch {
      // Proses utama tak terjangkau: status terakhir tetap tampil.
    }
  }, [bridge, supported, accept]);

  const [phase, setPhase] = useState<'idle' | 'sending' | 'waiting'>('idle');
  const [error, setError] = useState<RouterSetupFailure | null>(null);
  const request = useCallback(async () => {
    setPhase('sending');
    setError(null);
    const result = await bridge.routerSetup
      .requestAdvanced()
      .catch(() => ({ ok: false as const, reason: 'busy' as const }));
    if (!aliveRef.current) return;
    const waiting = result.ok || result.reason === 'device-mode-pending';
    setPhase(waiting ? 'waiting' : 'idle');
    if (waiting) return;
    setError(result.reason);
    if (result.reason === 'device-mode-ready') await check();
  }, [bridge, check]);

  // Router mati sebentar lalu hidup lagi, jadi `null` dan galat selama menunggu diabaikan.
  useEffect(() => {
    if (phase !== 'waiting') return;
    const until = Date.now() + CONFIRM_MS;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const mode = await bridge.routerSetup.deviceMode().catch(() => null);
      if (stopped) return;
      if (mode === 'ready') {
        await check();
        if (!stopped) setPhase('idle');
      } else if (Date.now() >= until) setPhase('idle');
      else timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [bridge, check, phase]);

  const advanced = supportsRouterSetup(bridge) ? { phase, error, request } : undefined;
  return { supported, status, lostAt, check, advanced };
}
