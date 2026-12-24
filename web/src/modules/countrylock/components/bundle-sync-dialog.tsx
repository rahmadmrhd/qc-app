import type { BundleStatus, NetworkStatus } from '@countrylock/bridge-contract';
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
import {
  bundleProgressDetail,
  bundleProgressPercent,
  bundleSyncResult,
} from '../lib/bundle-messages';
import { BundleActiveFiles, BundleProgressBar } from './bundle-progress';

/**
 * Dialog sinkron bundel Country Lock (unduh, verifikasi, aktifkan) beserta hasilnya. Selama berjalan dialog terkunci
 * (Esc dan klik luar diabaikan, tanpa tombol batal): satu-satunya jalan keluar "Jalankan di background", yang
 * menyembunyikan dialog dan memunculkan chip di header. Bila sinkron yang ditampilkan berakhir, hasilnya tetap tampil
 * sampai ditutup; sinkron di background tidak memunculkan hasil. Tahap "Memeriksa bundel" tidak membuka dialog
 * (biasanya hanya sekejap dan tanpa unduhan).
 */
export function BundleSyncDialog({
  status,
  network = null,
  quiet = false,
}: {
  status: BundleStatus | null;
  /** Inject atau batch berjalan: unduhan langsung di background, dialog terkunci tak boleh menghalanginya. */
  quiet?: boolean;
  /** Status jaringan komputer; bila belum sesuai, satu baris pengingatnya ikut tampil di hasil sinkron. */
  network?: NetworkStatus | null;
}) {
  const { backgrounded } = useBundleSyncStatus();
  // Halaman dibuka lagi saat sinkron masih berjalan: dialog muncul lagi walau sebelumnya dijalankan di background.
  useEffect(() => {
    setBundleBackgrounded(false);
  }, []);

  const syncing = status?.state === 'syncing';
  const progressing = syncing && status?.phase !== 'manifest';
  useEffect(() => {
    if (progressing && quiet) setBundleBackgrounded(true);
  }, [progressing, quiet]);
  /** Menyala sejak dialog menampilkan progres satu sinkron sampai hasilnya ditutup. */
  const [watching, setWatching] = useState(false);
  useEffect(() => {
    if (progressing) setWatching(!backgrounded && !quiet);
    // Sinkron berikutnya mulai memeriksa: hasil lama tak berlaku lagi.
    else if (syncing) setWatching(false);
  }, [progressing, syncing, backgrounded, quiet]);

  const result = watching && status ? bundleSyncResult(status) : null;
  const open = (progressing && !backgrounded && !quiet) || result !== null;
  const percent = status ? bundleProgressPercent(status) : null;
  // Bundel baru bisa membawa IP komputer yang berbeda: ingatkan bila jaringan belum cocok (sedang diperiksa tidak dihitung).
  const networkNote =
    result && network !== null && network.held !== null && network.verdict.kind !== 'checking'
      ? network.held
      : null;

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
              : `${status ? bundleProgressDetail(status) : ''}. Jangan tutup aplikasi sampai selesai.`}
          </AlertDialogDescription>
          {networkNote !== null ? (
            <p role="status" className="text-sm text-warning-text">
              Jaringan komputer: {networkNote}
            </p>
          ) : null}
        </AlertDialogHeader>
        {result ? null : (
          <>
            <BundleProgressBar label="Progres sinkron bundel" percent={percent} />
            <BundleActiveFiles files={status?.progress?.active ?? []} />
          </>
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
