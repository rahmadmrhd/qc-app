import type { BundleStatus } from '@countrylock/bridge-contract';
import { useEffect, useState } from 'react';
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
import { bundlePhaseLabel, bundleProgressPercent, bundleSyncResult } from '../lib/bundle-messages';

/**
 * Dialog sinkron bundel Country Lock (unduh, verifikasi, aktifkan) beserta hasilnya. Selama berjalan dialog terkunci
 * (Esc dan klik luar diabaikan, tanpa tombol batal): satu-satunya jalan keluar "Jalankan di background", yang
 * menyembunyikan dialog dan memunculkan chip di header. Bila sinkron yang ditampilkan berakhir, hasilnya tetap tampil
 * sampai ditutup; sinkron di background tidak memunculkan hasil. Tahap "Memeriksa bundel" tidak membuka dialog
 * (biasanya hanya sekejap dan tanpa unduhan).
 */
export function BundleSyncDialog({ status }: { status: BundleStatus | null }) {
  const { backgrounded } = useBundleSyncStatus();
  // Halaman dibuka lagi saat sinkron masih berjalan: dialog muncul lagi walau sebelumnya dijalankan di background.
  useEffect(() => {
    setBundleBackgrounded(false);
  }, []);

  const syncing = status?.state === 'syncing';
  const progressing = syncing && status?.phase !== 'manifest';
  /** Menyala sejak dialog menampilkan progres satu sinkron sampai hasilnya ditutup. */
  const [watching, setWatching] = useState(false);
  useEffect(() => {
    if (progressing) setWatching(!backgrounded);
    // Sinkron berikutnya mulai memeriksa: hasil lama tak berlaku lagi.
    else if (syncing) setWatching(false);
  }, [progressing, syncing, backgrounded]);

  const result = watching && status ? bundleSyncResult(status) : null;
  const open = (progressing && !backgrounded) || result !== null;
  const percent = status ? bundleProgressPercent(status) : null;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && result) setWatching(false);
      }}
      backToClose={false}
    >
      <AlertDialogContent
        onEscapeKeyDown={(event) => {
          if (!result) event.preventDefault();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {result ? result.title : 'Menyinkronkan bundel Country Lock'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {result
              ? result.description
              : `${status ? bundlePhaseLabel(status) : ''}. Jangan tutup aplikasi sampai selesai.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {result ? null : (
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
        )}
        <AlertDialogFooter>
          {result ? (
            <AlertDialogAction onClick={() => setWatching(false)}>Tutup</AlertDialogAction>
          ) : (
            <AlertDialogAction onClick={() => setBundleBackgrounded(true)}>
              Jalankan di background
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
