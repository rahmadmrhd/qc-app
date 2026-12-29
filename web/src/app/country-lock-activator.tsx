// Menghidupkan runtime Country Lock (dimuat malas) hanya di aplikasi desktop: sesudah halamannya pertama dibuka, atau saat
// aplikasi/tampilan dibuka lagi selagi masih ada Multi berjalan atau hasil yang belum tercatat.
import { MULTI_BRIDGE_VERSION, SINGLE_EVENT_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import { lazy, Suspense, useEffect } from 'react';
import { getBridge } from '@/lib/platform';
import { useCountryLockWanted, wantCountryLock } from '@/modules/countrylock/lib/runtime-store';

const Runtime = lazy(() => import('@/modules/countrylock/components/country-lock-runtime'));

export function CountryLockActivator() {
  const bridge = getBridge();
  const wanted = useCountryLockWanted();
  useEffect(() => {
    if (!bridge || bridge.version < MULTI_BRIDGE_VERSION || !bridge.multi) return;
    void Promise.all([bridge.multi.snapshot(), bridge.multi.pendingEvents()])
      .then(([snapshot, events]) => {
        if (snapshot.running || events.length > 0) wantCountryLock();
      })
      .catch(() => undefined);
    // Jembatan v31: inject Tunggal yang berjalan atau belum tercatat juga menghidupkan runtime.
    if (bridge.version < SINGLE_EVENT_BRIDGE_VERSION) return;
    void Promise.all([bridge.inject.active?.(), bridge.inject.pending?.()])
      .then(([active, events]) => {
        if (active || (events?.length ?? 0) > 0) wantCountryLock();
      })
      .catch(() => undefined);
  }, [bridge]);
  if (!bridge || !wanted) return null;
  return (
    <Suspense fallback={null}>
      <Runtime bridge={bridge} />
    </Suspense>
  );
}
