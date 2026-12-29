import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Outlet, useLocation } from '@tanstack/react-router';
import { CountryLockActivator } from '@/app/country-lock-activator';
import { ErrorView } from '@/app/shell/error-view';
import { StatusMessage } from '@/app/shell/status-message';
import { ScrollToTop } from '@/components/page/scroll-to-top';
import { Toaster } from '@/components/ui/sonner';

export interface RouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: Root,
  errorComponent: ErrorView,
  notFoundComponent: () => (
    <StatusMessage
      code="404"
      title="Halaman tidak ditemukan"
      description="Alamat yang Anda buka tidak tersedia."
    />
  ),
});

function Root() {
  // `key` = alamat: pindah halaman membuang penggulir lama (yang tak mengirim peristiwa gulir lagi).
  const href = useLocation({ select: (location) => location.href });
  return (
    <>
      <Outlet />
      <CountryLockActivator />
      <ScrollToTop key={href} />
      <Toaster richColors position="top-center" />
    </>
  );
}
