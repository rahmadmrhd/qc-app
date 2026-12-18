import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';
import { PublicQcPage } from '@/modules/serial/components/public-qc-page';

/**
 * Halaman publik hasil Form QC: SENGAJA di luar layout `_app` (tanpa `beforeLoad` yang memanggil `auth.me` atau
 * mengalihkan ke login) dan tanpa loader. Tanpa sesi tetap tampil; yang punya sesi dan berizin dialihkan ke detail
 * Serial (`replace`, agar token tidak tersisa di riwayat peramban). `noindex` dan `no-referrer` dipasang komponennya.
 */
export const Route = createFileRoute('/hasil-qc/$token')({
  component: PublicQcRoute,
});

function PublicQcRoute() {
  const { token } = Route.useParams();
  const navigate = useNavigate();
  const open = useCallback(
    (serialId: string) =>
      void navigate({ to: '/serial/$serialId', params: { serialId }, replace: true }),
    [navigate],
  );
  return <PublicQcPage token={token} onOpenSerial={open} />;
}
