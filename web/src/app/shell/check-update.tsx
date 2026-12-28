import type { QcBridge, UpdateCheckResult } from '@countrylock/bridge-contract';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { isBusy } from '@/app/pwa/busy';
import { hasUnsavedChanges } from '@/app/pwa/unsaved-changes';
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

/** Cek versi, lalu konfirmasi beserta catatan rilis sebelum mengunduh, memasang, dan memulai ulang. */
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

  function show(next: Available) {
    setFound(next);
    setOpen(true);
  }

  async function check() {
    setBusy(true);
    setMessage('');
    try {
      const result = await bridge.app.check();
      if (result.status === 'available') show(result);
      else setMessage(result.message);
    } catch {
      setMessage(CHECK_FAILED);
    }
    setBusy(false);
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
    setMessage('Mengunduh pembaruan...');
    let restarting = false;
    try {
      // Rilis baru bisa terbit selagi dialog terbuka: catatan yang dikonfirmasi harus milik versi yang dipasang.
      const latest = await bridge.app.check();
      if (latest.status !== 'available') {
        setMessage(latest.message);
      } else if (latest.version !== confirmed) {
        setMessage('');
        show(latest);
      } else {
        const result = await bridge.app.update();
        setMessage(result.message);
        restarting = result.status === 'restarting';
      }
    } catch {
      setMessage(FAILED);
    }
    setBusy(restarting);
    onLockChange(restarting);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" disabled={busy} onClick={() => void check()}>
        <RefreshCw />
        Periksa pembaruan
      </Button>
      {message ? (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      ) : null}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Versi {found?.version} tersedia</AlertDialogTitle>
            <AlertDialogDescription>
              Setelah diunduh, aplikasi langsung mulai ulang untuk memasangnya.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="text-sm break-words whitespace-pre-wrap">{found?.notes}</p>
          <AlertDialogFooter>
            <AlertDialogCancel>Nanti</AlertDialogCancel>
            <AlertDialogAction onClick={() => void install()}>Unduh dan pasang</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
