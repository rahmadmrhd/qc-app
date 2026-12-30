import type { QcBridge } from '@countrylock/bridge-contract';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { toast } from 'sonner';
import { isAutoInjectOn } from '@/app/pwa/busy';
import { getSession, onSessionChange } from '@/modules/auth/session';
import { autoInjectOffMessage, markAutoInjectOff, takeAutoInjectOff } from '../lib/auto-inject-off';
import { publishCountryLock } from '../lib/runtime-store';
import { useCountryLockCore } from '../use-country-lock-core';

/** Dipasang sekali di root, di samping halaman (bukan membungkusnya): hanya menjalankan hook dan menerbitkannya. */
export default function CountryLockRuntime({ bridge }: { bridge: QcBridge }) {
  const core = useCountryLockCore(bridge);
  useLayoutEffect(() => publishCountryLock(core));
  useEffect(() => () => publishCountryLock(null), []);

  // Auto Inject Tunggal yang ikut mati karena muat ulang (klik notifikasi, login, F5): diberitahukan sekali sesudahnya.
  // Multi tidak: mesinnya di proses utama dan tetap jalan.
  useEffect(() => {
    const reason = takeAutoInjectOff();
    if (reason !== null) toast.info(autoInjectOffMessage(reason), { duration: 10_000 });
    const leaving = () => {
      if (isAutoInjectOn()) markAutoInjectOff('reload');
    };
    window.addEventListener('pagehide', leaving);
    return () => window.removeEventListener('pagehide', leaving);
  }, []);

  // Keluar, sesi berakhir, atau ganti akun (keputusan pemilik 2026-12-30): unggahan foto milik sesi lama dibatalkan,
  // Auto Inject dimatikan, dan antrean yang membawa target akun lama tidak dimulai. Inject berjalan diselesaikan.
  const coreRef = useRef(core);
  coreRef.current = core;
  const ownerRef = useRef(getSession().email);
  useEffect(() => {
    const leave = (next: string | null) => {
      const previous = ownerRef.current;
      ownerRef.current = next;
      // Status akun yang baru selesai dimuat bukan pergantian akun.
      if (previous === null || previous.toLowerCase() === next?.toLowerCase()) return;
      const { draftProof, lock, multi } = coreRef.current;
      draftProof.uploads.cancelAll();
      const wasOn =
        lock.state.autoInject ||
        (multi.snapshot?.running === true && multi.snapshot.autoInject === true);
      lock.actions.toggleAuto(false);
      multi.actions.setAutoInject(false);
      multi.actions.stopQueue();
      if (!wasOn) return;
      // Ganti akun memuat ulang tampilan: toastnya sesudah itu.
      if (next !== null) markAutoInjectOff('account');
      else toast.info(autoInjectOffMessage('signedOut'), { duration: 10_000 });
    };
    const offSession = onSessionChange(() => leave(getSession().email));
    // Ganti akun lewat serah-terima peramban tidak mengubah sesi tampilan ini: hanya jembatan yang mengabarkannya.
    const offAuth = bridge.auth.onChange((status) => leave(status.email));
    return () => {
      offSession();
      offAuth();
    };
  }, [bridge]);
  return null;
}
