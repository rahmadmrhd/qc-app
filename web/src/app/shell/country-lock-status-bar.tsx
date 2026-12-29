// Pintu status bar Country Lock: isinya dimuat malas agar bundel peramban tak membawa kode Country Lock. Di peramban
// runtime tak pernah ada, jadi tak pernah tampil.
import { useRouterState } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { useCountryLockRuntime } from '@/modules/countrylock/lib/runtime-store';
import { SilentBoundary } from '@/modules/guide/components/tour/silent-boundary';

const StatusBar = lazy(() => import('./country-lock-status-view'));

export function CountryLockStatusBar({ className }: { className?: string }) {
  const core = useCountryLockRuntime();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // Halaman Country Lock sudah menampilkannya sendiri.
  if (!core || pathname === '/country-lock') return null;
  return (
    <SilentBoundary>
      <Suspense fallback={null}>
        <StatusBar core={core} className={className} />
      </Suspense>
    </SilentBoundary>
  );
}
