import { createFileRoute, redirect } from '@tanstack/react-router';
import { AppLayout } from '@/app/shell/app-layout';
import { ApiError } from '@/lib/api/api-error';
import { meQueryOptions } from '@/modules/auth/queries';
import { clearSession, isAuthenticated } from '@/modules/auth/session';
import { keepOcrCode, takeOcrCode } from '@/modules/countrylock/lib/ocr-return';

export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context, location }) => {
    // Kode QR sambungan ponsel bertahan melewati login (server selalu kembali ke `/`).
    const toLogin = () => {
      keepOcrCode(location.pathname, location.search);
      return redirect({ to: '/login' });
    };
    if (!isAuthenticated()) throw toLogin();
    try {
      await context.queryClient.ensureQueryData(meQueryOptions());
    } catch (error) {
      if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') {
        clearSession();
        context.queryClient.clear();
        throw toLogin();
      }
      throw error;
    }
    const code = takeOcrCode(location.pathname);
    if (code) throw redirect({ to: '/ocr-scan', search: { code }, replace: true });
  },
  component: AppLayout,
});
