import type { BundleStatus } from '@countrylock/bridge-contract';
import { useEffect } from 'react';
import { setBundleBackgrounded, useBundleSyncStatus } from '@/app/bundle-sync-store';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { bundlePhaseLabel, bundleProgressPercent } from '../lib/bundle-messages';

/**
 * Dialog terkunci selama bundel Country Lock disinkronkan (unduh, verifikasi, aktifkan). Tidak bisa ditutup (Esc dan klik
 * luar diabaikan, tanpa tombol batal): satu-satunya jalan keluar "Jalankan di background", yang menyembunyikan dialog dan
 * memunculkan chip di header. Tahap "Memeriksa bundel" tidak membuka dialog (biasanya hanya sekejap dan tanpa unduhan).
 */
export function BundleSyncDialog({ status }: { status: BundleStatus | null }) {
  const { backgrounded } = useBundleSyncStatus();
  // Halaman dibuka lagi saat sinkron masih berjalan: dialog muncul lagi walau sebelumnya dijalankan di background.
  useEffect(() => {
    setBundleBackgrounded(false);
  }, []);

  const open =
    status !== null && status.state === 'syncing' && status.phase !== 'manifest' && !backgrounded;
  const percent = status ? bundleProgressPercent(status) : null;

  return (
    <AlertDialog open={open} onOpenChange={() => undefined} backToClose={false}>
      <AlertDialogContent onEscapeKeyDown={(event) => event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Menyinkronkan bundel Country Lock</AlertDialogTitle>
          <AlertDialogDescription>
            {status ? bundlePhaseLabel(status) : ''}. Jangan tutup aplikasi sampai selesai.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div
          role="progressbar"
          aria-label="Progres sinkron bundel"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className={
              percent === null
                ? 'h-full w-1/3 animate-pulse rounded-full bg-primary'
                : 'h-full rounded-full bg-primary transition-all'
            }
            style={percent === null ? undefined : { width: `${percent}%` }}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogAction onClick={() => setBundleBackgrounded(true)}>
            Jalankan di background
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
