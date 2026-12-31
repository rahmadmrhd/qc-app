import type { QcBridge } from '@countrylock/bridge-contract';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { toast } from 'sonner';
import { isAutoInjectOn } from '@/app/pwa/busy';
import { getSession, onSessionChange } from '@/modules/auth/session';
import { autoInjectOffMessage, markAutoInjectOff } from '../lib/auto-inject-off';
import { publishCountryLock } from '../lib/runtime-store';
import { useCountryLockCore } from '../use-country-lock-core';
import { useInjectSender } from '../use-inject-sender';

/** Dipasang sekali di root, di samping halaman (bukan membungkusnya): hanya menjalankan hook dan menerbitkannya. */
export default function CountryLockRuntime({ bridge }: { bridge: QcBridge }) {
  const core = useCountryLockCore(bridge);
  useInjectSender();
  useLayoutEffect(() => publishCountryLock(core));
  useEffect(() => () => publishCountryLock(null), []);

  // Auto Inject Tunggal ikut mati bila tampilan dimuat ulang: ditandai di sini, diberitahukan `CountryLockActivator`
  // (runtime belum tentu hidup sesudahnya). Multi tidak: mesinnya di proses utama dan tetap jalan.
  useEffect(() => {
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
    // Jawaban `auth.status` yang datang sesudah kabar lain sudah basi.
    let heard = false;
    const leave = (next: string | null) => {
      heard = true;
      const previous = ownerRef.current;
      ownerRef.current = next;
      // Status akun yang baru selesai dimuat bukan pergantian akun.
      if (previous === null || previous.toLowerCase() === next?.toLowerCase()) return;
      const { draftProof, lock, multi } = coreRef.current;
      draftProof.uploads.cancelAll();
      const running = multi.snapshot?.running === true;
      const autoOn = lock.state.autoInject || (running && multi.snapshot?.autoInject === true);
      lock.actions.toggleAuto(false);
      multi.actions.setAutoInject(false);
      multi.actions.stopQueue();
      // Batch Multi yang berjalan ikut dijeda walau Auto Inject mati: tetap diberitahukan.
      if (!autoOn && !running) return;
      const reason = next === null ? 'signedOut' : 'account';
      const notice = autoOn ? reason : (`${reason}Queue` as const);
      // Ganti akun memuat ulang tampilan: toastnya sesudah itu.
      if (next !== null) markAutoInjectOff(notice);
      else toast.info(autoInjectOffMessage(notice), { duration: 10_000 });
    };
    const offSession = onSessionChange(() => leave(getSession().email));
    // Ganti akun lewat serah-terima peramban tidak mengubah sesi tampilan ini: hanya jembatan yang mengabarkannya.
    const offAuth = bridge.auth.onChange((status) => leave(status.email));
    // Server mati saat aplikasi dibuka = sesi tampilan kosong walau jembatan memegang akun.
    void bridge.auth
      .status()
      .then((status) => {
        if (!heard) ownerRef.current ??= status.email;
      })
      .catch(() => undefined);
    return () => {
      offSession();
      offAuth();
    };
  }, [bridge]);
  return null;
}
