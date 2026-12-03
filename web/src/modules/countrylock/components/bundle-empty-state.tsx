import type { BundleStatus, QcBridge } from '@countrylock/bridge-contract';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { bundleErrorMessage } from '../lib/bundle-messages';
import { UpdateAppButton } from './update-app-button';

/**
 * Keadaan tanpa bundel yang dapat dipakai di halaman Country Lock (belum ada, atau berkas lokalnya rusak): satu pesan
 * menurut galat sinkron terakhir, tombol sinkron, dan (bila aplikasinya terlalu lama) tombol perbarui aplikasi.
 */
export function BundleEmptyState({
  bridge,
  status,
  onSync,
}: {
  bridge: QcBridge;
  status: BundleStatus | null;
  onSync: () => void;
}) {
  const syncing = status?.state === 'syncing';
  const disabled = status?.state === 'disabled';
  const message = status ? bundleErrorMessage(status) : null;
  const tooOld = status?.error === 'APP_TOO_OLD';
  // Bundel ada di komputer ini tetapi tak satu pun lolos pemeriksaan: jangan disebut "belum ada".
  const damaged = status?.damaged === true;

  return (
    <Card className="w-full max-w-4xl">
      <CardHeader>
        <CardTitle>
          {damaged ? 'Bundel Country Lock rusak' : 'Belum ada bundel Country Lock'}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Skrip, firmware, dan pengaturan Country Lock diambil dari server.{' '}
          {damaged
            ? 'Berkas bundel di komputer ini tidak lolos pemeriksaan sehingga tidak dipakai; sinkronkan ulang.'
            : 'Aplikasi ini belum punya bundel yang aktif.'}
        </p>
        {message ? (
          <Alert color={disabled ? 'info' : 'destructive'} icon={false}>
            <TriangleAlert />
            <AlertTitle>{disabled ? 'Sinkron nonaktif' : 'Sinkron belum berhasil'}</AlertTitle>
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        ) : null}
        {disabled ? null : (
          <div className="flex flex-wrap gap-2">
            {tooOld && bridge.app ? <UpdateAppButton bridge={bridge} /> : null}
            <Button
              type="button"
              variant={tooOld ? 'outline' : 'solid'}
              color="primary"
              onClick={onSync}
              disabled={syncing}
            >
              <RefreshCw className={syncing ? 'animate-spin' : undefined} />
              {syncing ? 'Menyinkronkan...' : 'Sinkronkan sekarang'}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
