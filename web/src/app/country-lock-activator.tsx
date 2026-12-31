// Menghidupkan runtime Country Lock (dimuat malas) hanya di aplikasi desktop: sesudah halamannya pertama dibuka, atau saat
// aplikasi/tampilan dibuka lagi selagi masih ada Multi berjalan atau hasil yang belum tercatat.
import { MULTI_BRIDGE_VERSION, SINGLE_EVENT_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import { lazy, Suspense, useEffect } from 'react';
import { toast } from 'sonner';
import { getBridge } from '@/lib/platform';
import { autoInjectOffMessage, takeAutoInjectOff } from '@/modules/countrylock/lib/auto-inject-off';
import { queuedInjects } from '@/modules/countrylock/lib/inject-queue';
import { useCountryLockWanted, wantCountryLock } from '@/modules/countrylock/lib/runtime-store';
import { SilentBoundary } from '@/modules/guide/components/tour/silent-boundary';

const Runtime = lazy(() => import('@/modules/countrylock/components/country-lock-runtime'));

const reportRuntimeFailure = () =>
  toast.error('Country Lock gagal dimuat', {
    description: 'Muat ulang aplikasi untuk mencoba lagi.',
    duration: Number.POSITIVE_INFINITY,
  });

export function CountryLockActivator() {
  const bridge = getBridge();
  const wanted = useCountryLockWanted();
  useEffect(() => {
    const reason = takeAutoInjectOff();
    // Ditunda satu tik: `Toaster` (sesudah komponen ini) belum berlangganan saat efek ini jalan.
    if (reason !== null) {
      setTimeout(() => toast.info(autoInjectOffMessage(reason), { duration: 10_000 }));
    }
  }, []);
  // Hasil inject susulan yang belum terkirim juga menghidupkan runtime (pengirimnya di sana).
  useEffect(() => {
    if (bridge && queuedInjects().length > 0) wantCountryLock();
  }, [bridge]);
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
    // Runtime hidup di samping semua halaman: galatnya tak boleh menjatuhkan halaman yang sedang dibuka.
    <SilentBoundary onError={reportRuntimeFailure}>
      <Suspense fallback={null}>
        <Runtime bridge={bridge} />
      </Suspense>
    </SilentBoundary>
  );
}
