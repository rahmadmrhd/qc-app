import type { QcBridge, UpdateCheckResult } from '@countrylock/bridge-contract';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { hasUpdateDownload, startAppUpdateWatch, useAppUpdateState } from '@/app/app-update-store';
import { isBusy, isWriting } from '@/app/pwa/busy';
import { hasUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { AppUpdateProgress } from '@/app/shell/app-update-progress';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

type Available = Extract<UpdateCheckResult, { status: 'available' }>;

const FAILED = 'Pembaruan aplikasi gagal. Coba lagi nanti.';
const CHECK_FAILED = 'Gagal memeriksa pembaruan';
const RESTART_WAIT_MS = 15_000;

/**
 * Cek versi, lalu konfirmasi beserta catatan rilis. Jembatan v30: hanya mengunduh (dialog boleh ditutup), pemasangan
 * lewat "Pasang sekarang" atau saat jendela ditutup. Jembatan lama: unduh, pasang, dan mulai ulang sekaligus.
 */
export function CheckUpdate({
  bridge,
  onLockChange,
}: {
  bridge: QcBridge;
  /** `true` selama mengunduh: dialog induk tak boleh ditutup, supaya tak ada isian baru yang hilang. */
  onLockChange: (locked: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  // `found` tetap diisi saat dialog menutup agar judulnya tak sempat kosong.
  const [found, setFound] = useState<Available | null>(null);
  const [open, setOpen] = useState(false);
  const downloadable = hasUpdateDownload(bridge);
  const update = useAppUpdateState();
  useEffect(() => {
    startAppUpdateWatch();
  }, []);

  function show(next: Available) {
    setFound(next);
    setOpen(true);
  }

  async function check() {
    setBusy(true);
    setMessage('');
    try {
      const result = await bridge.app.check();
      if (result.status !== 'available') setMessage(result.message);
      else if (update.status === 'ready' && update.version === result.version) {
        setMessage('Versi ini sudah diunduh.');
      } else show(result);
    } catch {
      setMessage(CHECK_FAILED);
    }
    setBusy(false);
  }

  async function download() {
    setOpen(false);
    setMessage('');
    try {
      const result = await bridge.app.download?.(found?.version);
      if (result && result.status !== 'ready') setMessage(result.message);
    } catch {
      setMessage(FAILED);
    }
  }

  async function installNow() {
    setMessage('');
    // Kegiatan lain ditolak proses utama dengan alasannya sendiri.
    if (hasUnsavedChanges() || isWriting()) {
      setMessage('Simpan isian dulu sebelum memperbarui.');
      return;
    }
    try {
      const result = await bridge.app.install?.();
      if (result) setMessage(result.message);
    } catch {
      setMessage(FAILED);
    }
  }

  async function install() {
    const confirmed = found?.version;
    setOpen(false);
    // Aplikasi mulai ulang sendiri setelah terunduh: isian yang belum tersimpan akan hilang.
    if (hasUnsavedChanges() || isBusy()) {
      setMessage('Simpan isian dulu sebelum memperbarui.');
      return;
    }
    setBusy(true);
    onLockChange(true);
    setMessage('Mengunduh pembaruan, paling lama 30 menit...');
    let restarting = false;
    try {
      const result = await bridge.app.update(confirmed);
      setMessage(result.message);
      restarting = result.status === 'restarting';
    } catch {
      setMessage(FAILED);
    }
    setBusy(restarting);
    onLockChange(restarting);
    if (restarting) {
      // `quitAndInstall` bisa gagal diam-diam: kalau aplikasi masih hidup, jangan kunci selamanya.
      setTimeout(() => {
        setBusy(false);
        onLockChange(false);
        setMessage(
          'Aplikasi belum mulai ulang. Keluar lewat ikon tray, lalu buka lagi. Bila versinya belum berubah, coba lagi.',
        );
      }, RESTART_WAIT_MS);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        disabled={busy || (downloadable && update.status === 'downloading')}
        onClick={() => void check()}
      >
        <RefreshCw />
        Periksa pembaruan
      </Button>
      {downloadable && update.status === 'ready' ? (
        <>
          <Button type="button" size="sm" onClick={() => void installNow()}>
            Pasang sekarang
          </Button>
          <p role="status" className="w-full text-sm">
            Versi {update.version} siap dipasang. Bisa juga terpasang saat jendela ditutup.
          </p>
        </>
      ) : null}
      {downloadable && update.status === 'downloading' ? (
        <AppUpdateProgress state={update} />
      ) : null}
      {downloadable && !message && update.status === 'idle' && update.error ? (
        <p role="alert" className="w-full text-sm text-destructive-text">
          {update.error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      ) : null}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent data-close-safe="">
          <AlertDialogHeader>
            <AlertDialogTitle>Versi {found?.version} tersedia</AlertDialogTitle>
            <AlertDialogDescription>
              {downloadable
                ? 'Unduhan berjalan di latar dan dialog ini boleh ditutup. Sesudah selesai, pasang sekarang atau saat jendela ditutup.'
                : 'Setelah diunduh, aplikasi langsung mulai ulang untuk memasangnya.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="text-sm break-words whitespace-pre-wrap">{found?.notes}</p>
          <AlertDialogFooter>
            <AlertDialogCancel>Nanti</AlertDialogCancel>
            <AlertDialogAction onClick={() => void (downloadable ? download() : install())}>
              {downloadable ? 'Unduh' : 'Unduh dan pasang'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
