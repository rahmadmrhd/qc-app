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

  // Keluar, sesi berakhir, atau ganti akun: unggahan foto milik sesi lama dibatalkan. Inject tidak ikut berhenti.
  const uploadsRef = useRef(core.draftProof.uploads);
  uploadsRef.current = core.draftProof.uploads;
  const ownerRef = useRef(getSession().email);
  useEffect(
    () =>
      onSessionChange(() => {
        const previous = ownerRef.current;
        ownerRef.current = getSession().email;
        if (previous !== null && previous !== ownerRef.current) uploadsRef.current.cancelAll();
      }),
    [],
  );
  return null;
}
