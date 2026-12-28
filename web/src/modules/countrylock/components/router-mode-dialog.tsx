// Dialog "Terapkan mode": Tunggal memilih kandidat rotasi (port aktifnya dipilih sendiri, `pickActivePort`); Multi
// memakai semua port, jadi dialognya hanya muncul untuk menyetujui pemindahan port dari bridge lain (`useRouterMode`).

import type { RouterModeResult, RouterModeStatus } from '@countrylock/bridge-contract';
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
import {
  MODE_APPLIED,
  MODE_FAILURE,
  pickActivePort,
  routerModeBlockerOf,
} from '../use-router-mode';

/** Peringatan di panel kontrol selama router belum dalam mode layar. */
export function RouterModeAlert({
  status,
  disabled,
  applying = false,
  onApply,
}: {
  status: RouterModeStatus | null;
  applying?: boolean;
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
        <Button type="button" size="sm" disabled={disabled || applying} onClick={onApply}>
          {applying ? <BusyLabel>Menerapkan…</BusyLabel> : 'Terapkan mode'}
        </Button>
      </div>
    </Alert>
  );
}

/** Dipasang hanya saat terbuka, jadi pilihan port selalu mulai dari usulan terbaru. */
export function RouterModeDialog({
  status,
  candidates = [],
  read,
  onSaveCandidates,
  onApply,
  onApplied,
  onClose,
}: {
  status: RouterModeStatus;
  /** Kandidat rotasi tersimpan (Tunggal). */
  candidates?: readonly string[];
  /** Status segar: perangkat bisa dicolok selagi dialog terbuka. */
  read?(): Promise<RouterModeStatus | null>;
  onSaveCandidates?(selected: string[]): void | Promise<boolean>;
  onApply(ports: string[]): Promise<RouterModeResult>;
  onApplied(): void;
  onClose(): void;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => {
    const saved = candidates.filter((name) => status.ports.some((port) => port.name === name));
    return new Set(saved.length > 0 ? saved : status.suggested);
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Daftar port dapat berubah selagi dialog terbuka; yang sudah tidak ditawarkan tidak ikut dikirim.
  const multi = status.mode === 'multi';
  const ports = status.ports // Multi: yang dikirim hanya persetujuan atas port yang tampil berlabel bridge asal.
    .filter((port) => (multi ? port.from !== undefined : selected.has(port.name)))
    .map((port) => port.name);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const fresh = multi ? status : ((await read?.()) ?? status);
      const active = multi ? null : pickActivePort(fresh.ports, selected);
      const result = await onApply(multi ? ports : active === null ? [] : [active]);
      if (!result.ok) {
        setError(MODE_FAILURE[result.outcome] ?? MODE_FAILURE['verify-failed']);
        return;
      }
      // Kandidat disimpan hanya bila mode berhasil diterapkan, dan hanya port yang masih ada.
      if (!multi) {
        const saved = await onSaveCandidates?.(
          fresh.ports.filter((port) => selected.has(port.name)).map((port) => port.name),
        );
        if (saved === false) toast.warning('Kandidat rotasi belum tersimpan.');
      }
      toast.success(MODE_APPLIED[status.mode]);
      onApplied();
      onClose();
    } catch {
      setError(MODE_FAILURE['verify-failed']);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Terapkan mode {multi ? 'Multi' : 'Tunggal'} di router</DialogTitle>
          <DialogDescription>
            {multi
              ? 'Semua port berikut masuk ke bridge perangkat, termasuk yang sekarang ada di bridge lain.'
              : 'Pilih port kandidat rotasi. Port aktifnya dipilih sendiri: kandidat teratas yang ada perangkatnya.'}
          </DialogDescription>
        </DialogHeader>
        {status.ports.length === 0 ? (
          <p className="text-sm text-warning-text">
            Tidak ada port yang bisa dipakai. Port komputer dan port berkonfigurasi sendiri tidak
            ditawarkan.
          </p>
        ) : (
          <fieldset className="space-y-2" disabled={busy}>
            <legend className="sr-only">Port perangkat</legend>
            {status.ports.map((port) => (
              <div key={port.name} className="flex flex-wrap items-center gap-2">
                <Checkbox
                  id={`router-mode-${port.name}`}
                  aria-label={port.name}
                  checked={multi || selected.has(port.name)}
                  disabled={multi}
                  onCheckedChange={(checked) =>
                    setSelected((previous) => {
                      const next = new Set(previous);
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
                {port.from !== undefined ? (
                  <span className="text-xs text-warning-text">
                    Di bridge {port.from}, {multi ? 'akan dipindahkan' : 'dipindahkan saat dipakai'}
                  </span>
                ) : null}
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
          <Button
            type="button"
            disabled={busy || (multi ? status.ports.length === 0 : ports.length === 0)}
            onClick={() => void submit()}
          >
            {busy ? <BusyLabel>Menerapkan…</BusyLabel> : 'Terapkan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
