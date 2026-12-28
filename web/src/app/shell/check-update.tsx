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

/** Cek versi, lalu konfirmasi beserta catatan rilis sebelum mengunduh, memasang, dan memulai ulang. */
export function CheckUpdate({ bridge }: { bridge: QcBridge }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [found, setFound] = useState<Available | null>(null);

  async function check() {
    setBusy(true);
    setMessage('');
    try {
      const result = await bridge.app.check();
      if (result.status === 'available') setFound(result);
      else setMessage(result.message);
    } catch {
      setMessage(FAILED);
    }
    setBusy(false);
  }

  async function install() {
    setFound(null);
    // Aplikasi mulai ulang sendiri setelah terunduh: isian yang belum tersimpan akan hilang.
    if (hasUnsavedChanges() || isBusy()) {
      setMessage('Simpan isian dulu sebelum memperbarui.');
      return;
    }
    setBusy(true);
    setMessage('Mengunduh pembaruan...');
    try {
      const result = await bridge.app.update();
      setMessage(result.message);
      setBusy(result.status === 'restarting');
    } catch {
      setMessage(FAILED);
      setBusy(false);
    }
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
      <AlertDialog open={found !== null} onOpenChange={(open) => !open && setFound(null)}>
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
