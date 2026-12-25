// Dialog "Terapkan mode router": operator memilih port perangkat, lalu proses utama memindahkan port dan DHCP Server.

import type { RouterMode, RouterModeResult, RouterModeStatus } from '@countrylock/bridge-contract';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { BusyLabel } from '@/components/spinner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { routerModeBlockerOf } from '../use-router-mode';

const MODE_NAME: Record<RouterMode, string> = { single: 'Tunggal', multi: 'Multi' };

const FAILURE: Record<Extract<RouterModeResult, { ok: false }>['outcome'], string> = {
  busy: 'Router sedang dipakai proses lain. Coba lagi setelah selesai.',
  unreachable: 'Router berhenti menjawab. Cek kabel dan daya router, lalu coba lagi.',
  'verify-failed': 'Sesudah diterapkan, keadaan router belum sesuai. Coba lagi.',
  'invalid-ports': 'Port yang dipilih sudah tidak bisa dipakai. Periksa pilihannya lagi.',
};

/** Peringatan di panel kontrol selama router belum dalam mode layar. */
export function RouterModeAlert({
  status,
  disabled,
  onApply,
}: {
  status: RouterModeStatus | null;
  /** Inject atau batch sedang berjalan. */
  disabled: boolean;
  onApply(): void;
}) {
  const message = routerModeBlockerOf(status);
  if (status === null || message === null) return null;
  return (
    <Alert color="warning" icon={false} className="mb-4">
      <TriangleAlert />
      <AlertTitle>{message}</AlertTitle>
      <AlertDescription>
        {status.interrupted
          ? 'Perubahan mode sebelumnya terputus di tengah jalan. Inject ditahan sampai mode diterapkan lagi.'
          : 'Inject ditahan sampai mode diterapkan.'}
      </AlertDescription>
      <div className="col-start-2 pt-2">
        <Button type="button" size="sm" disabled={disabled} onClick={onApply}>
          Terapkan mode
        </Button>
      </div>
    </Alert>
  );
}

/** Dipasang hanya saat terbuka, jadi pilihan port selalu mulai dari usulan terbaru. */
export function RouterModeDialog({
  status,
  onApply,
  onApplied,
  onClose,
}: {
  status: RouterModeStatus;
  onApply(ports: string[]): Promise<RouterModeResult>;
  onApplied(): void;
  onClose(): void;
}) {
  const single = status.mode === 'single';
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(status.suggested));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Daftar port dapat berubah selagi dialog terbuka; yang sudah tidak ditawarkan tidak ikut dikirim.
  const ports = status.ports.map((port) => port.name).filter((name) => selected.has(name));
  const name = MODE_NAME[status.mode];

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await onApply(ports);
    setBusy(false);
    if (!result.ok) {
      setError(FAILURE[result.outcome] ?? FAILURE['verify-failed']);
      return;
    }
    toast.success(`Router sudah dalam mode ${name}`);
    onApplied();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Terapkan mode {name} di router</DialogTitle>
          <DialogDescription>
            {single
              ? 'Pilih satu port tempat perangkat terpasang. Port perangkat lain dilepas dari semua bridge milik bundel.'
              : `Centang semua port tempat perangkat terpasang. Port itu dimasukkan ke bridge ${status.bridge}.`}
          </DialogDescription>
        </DialogHeader>
        {status.ports.length === 0 ? (
          <p className="text-sm text-warning-text">
            Tidak ada port yang bisa dipakai. Port komputer dan port milik bridge di luar bundel
            tidak ditawarkan.
          </p>
        ) : (
          <fieldset className="space-y-2" disabled={busy}>
            <legend className="sr-only">Port perangkat</legend>
            {status.ports.map((port) => (
              <div key={port.name} className="flex items-center gap-2">
                <Checkbox
                  id={`router-mode-${port.name}`}
                  aria-label={port.name}
                  checked={selected.has(port.name)}
                  onCheckedChange={(checked) =>
                    setSelected((prev) => {
                      const next = new Set(single ? [] : prev);
                      if (checked === true) next.add(port.name);
                      else next.delete(port.name);
                      return next;
                    })
                  }
                />
                <Label htmlFor={`router-mode-${port.name}`}>{port.name}</Label>
                <span className="text-xs text-muted-foreground">
                  {[port.running ? 'ada perangkat' : 'kabel kosong', port.active ? 'aktif' : '']
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            ))}
          </fieldset>
        )}
        {status.dhcp !== null ? (
          <p className="text-sm">
            DHCP Server <span className="font-mono">{status.dhcp}</span> dinyalakan, dan DHCP Server
            lain milik bundel di bridge itu dimatikan.
          </p>
        ) : null}
        {error !== null ? (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" color="primary" disabled={busy} onClick={onClose}>
            Batal
          </Button>
          <Button type="button" disabled={busy || ports.length === 0} onClick={() => void submit()}>
            {busy ? <BusyLabel>Menerapkan…</BusyLabel> : 'Terapkan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
