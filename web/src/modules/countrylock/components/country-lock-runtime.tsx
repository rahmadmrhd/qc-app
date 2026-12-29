import type { QcBridge } from '@countrylock/bridge-contract';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { getSession, onSessionChange } from '@/modules/auth/session';
import { publishCountryLock } from '../lib/runtime-store';
import { useCountryLockCore } from '../use-country-lock-core';

/** Dipasang sekali di root, di samping halaman (bukan membungkusnya): hanya menjalankan hook dan menerbitkannya. */
export default function CountryLockRuntime({ bridge }: { bridge: QcBridge }) {
  const core = useCountryLockCore(bridge);
  useLayoutEffect(() => publishCountryLock(core));
  useEffect(() => () => publishCountryLock(null), []);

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
