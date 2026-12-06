import type { NetworkApplyOutcome, NetworkStatus } from '@countrylock/bridge-contract';
import { Network } from 'lucide-react';
import { useState } from 'react';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { UseNetwork } from '../use-network';

type AlertColor = 'info' | 'success' | 'warning' | 'destructive';

const COLOR_OF: Record<NetworkStatus['verdict']['kind'], AlertColor> = {
  'no-bundle': 'info',
  checking: 'info',
  ok: 'success',
  'needs-fix': 'warning',
  'choose-adapter': 'warning',
  'no-adapter': 'warning',
  cable: 'warning',
  'adapter-off': 'warning',
  unavailable: 'warning',
  conflict: 'destructive',
  dhcp: 'warning',
  'bundle-inconsistent': 'destructive',
};

/** Pesan hasil perbaikan terakhir (selain sukses); sukses terlihat langsung dari verdict yang menjadi sesuai. */
function applyResultMessage(result: NetworkApplyOutcome | null): string | null {
  if (result === null || result.ok) return null;
  switch (result.reason) {
    case 'cancelled':
      return 'Perbaikan dibatalkan. Tidak ada yang diubah.';
    case 'conflict':
      return 'Alamat itu ternyata dipakai perangkat lain, jadi tidak ditambahkan.';
    case 'adapter-changed':
      return 'Adapter berubah saat diperbaiki. Periksa lagi, lalu coba sekali lagi.';
    case 'invalid':
    case 'failed':
      return 'Perbaikan belum berhasil. Periksa lagi, atau atur alamatnya sendiri di pengaturan jaringan Windows.';
    default:
      return null;
  }
}

const shortMac = (mac: string): string => `…${mac.slice(-8)}`;

/**
 * Kartu status jaringan komputer: adapter Ethernet QC dan IP bundel. Tidak tampil bila jembatan lama atau belum ada bundel.
 * Perbaikan hanya lewat tombol yang menjelaskan perubahannya dulu (satu UAC); pintasan hanya untuk pemeriksaan yang tak
 * dapat dijalankan.
 */
export function NetworkCard({ network }: { network: UseNetwork }) {
  const [confirmFix, setConfirmFix] = useState(false);
  const [confirmBypass, setConfirmBypass] = useState(false);
  const { status } = network;
  if (!network.supported || status === null || status.verdict.kind === 'no-bundle') return null;

  const { verdict } = status;
  const canFix = verdict.fix !== null;
  // Mematikan DHCP punya tombol dan dialog sendiri (keputusan 34): akibatnya lebih besar daripada menambah alamat.
  const dhcpFix = verdict.fix === 'disable-dhcp';
  const adapterLabel = verdict.adapterName
    ? `${verdict.adapterName}${verdict.adapterMac ? ` (${shortMac(verdict.adapterMac)})` : ''}`
    : null;
  const resultMessage = canFix ? applyResultMessage(network.applyResult) : null;
  const anyInternet = verdict.choices.some((choice) => choice.carriesInternet);

  return (
    <Card className="w-full max-w-4xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Network className="size-4" aria-hidden="true" />
          Jaringan komputer
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Alert color={COLOR_OF[verdict.kind]}>
          <AlertDescription>{verdict.message}</AlertDescription>
        </Alert>

        {adapterLabel !== null || status.expected !== null ? (
          <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
            {adapterLabel !== null ? (
              <div>
                <dt className="text-xs text-muted-foreground">Adapter</dt>
                <dd className="font-mono">{adapterLabel}</dd>
              </div>
            ) : null}
            {status.expected !== null ? (
              <div>
                <dt className="text-xs text-muted-foreground">IP komputer (dari bundel)</dt>
                <dd className="font-mono">
                  {status.expected.computerIp}/{status.expected.prefixLength}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}

        {verdict.kind === 'choose-adapter' || verdict.choices.length > 1 ? (
          <div className="max-w-sm space-y-1.5">
            <Select
              id="network-adapter"
              label="Adapter Ethernet"
              placeholder="Pilih adapter"
              value={verdict.adapterMac ?? ''}
              options={verdict.choices.map((choice) => ({
                value: choice.mac,
                label: choice.carriesInternet
                  ? `${choice.name} (dipakai untuk internet)`
                  : choice.name,
              }))}
              onValueChange={(mac) => void network.setAdapter(mac === '' ? null : mac)}
              disabled={status.busy}
            />
            {anyInternet ? (
              <p className="text-xs text-muted-foreground">
                Adapter bertanda "dipakai untuk internet" juga membawa internet komputer ini. Tidak
                apa-apa dipilih: aplikasi hanya menambah alamat dan tidak mengubah yang sudah ada.
              </p>
            ) : null}
          </div>
        ) : null}

        {resultMessage !== null ? (
          <p role="status" className="text-sm text-warning-text">
            {resultMessage}
          </p>
        ) : null}
        {status.bypassed ? (
          <p role="status" className="text-sm text-warning-text">
            Pemeriksaan jaringan dilewati sampai aplikasi ditutup. Inject bisa gagal bila IP
            komputer belum sesuai.
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          {canFix || status.busy ? (
            <Button type="button" disabled={status.busy} onClick={() => setConfirmFix(true)}>
              {status.busy
                ? 'Memperbaiki...'
                : dhcpFix
                  ? 'Matikan DHCP dan perbaiki'
                  : 'Perbaiki jaringan'}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            color="primary"
            disabled={status.busy}
            onClick={() => void network.check()}
          >
            Periksa lagi
          </Button>
          {verdict.kind === 'unavailable' && !status.bypassed ? (
            <Button
              type="button"
              variant="ghost"
              color="primary"
              onClick={() => setConfirmBypass(true)}
            >
              Lanjut tanpa pemeriksaan
            </Button>
          ) : null}
        </div>
      </CardContent>

      <AlertDialog open={confirmFix} onOpenChange={setConfirmFix}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {dhcpFix ? 'Matikan DHCP di adapter ini?' : 'Perbaiki jaringan komputer?'}
            </AlertDialogTitle>
            <AlertDialogDescription>{status.planText ?? verdict.message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => void network.apply()}>
              {dhcpFix ? 'Matikan DHCP dan perbaiki' : 'Jalankan'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmBypass} onOpenChange={setConfirmBypass}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Lanjut tanpa pemeriksaan?</AlertDialogTitle>
            <AlertDialogDescription>
              Jaringan komputer tidak dapat diperiksa. Inject bisa gagal bila IP komputer belum
              sesuai. Lanjut?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => network.bypass()}>Lanjut</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
