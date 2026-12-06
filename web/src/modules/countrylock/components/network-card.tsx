import type {
  NetworkApplyOutcome,
  NetworkApplyRequest,
  NetworkStatus,
} from '@countrylock/bridge-contract';
import { Network } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Select } from '@/components/select';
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
import type { UseNetwork } from '../use-network';
import { StatusSection } from './status-section';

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

const STALE_MESSAGE = 'Keadaan jaringan berubah, coba lagi.';
const UNKNOWN_MESSAGE =
  'Status jaringan komputer ini belum dikenali aplikasi. Tekan Periksa lagi, atau perbarui aplikasi.';

/** Pesan hasil perbaikan terakhir (selain sukses); sukses terlihat langsung dari verdict yang menjadi sesuai. */
function applyResultMessage(result: NetworkApplyOutcome | null): string | null {
  if (result === null || result.ok) return null;
  switch (result.reason) {
    case 'cancelled':
      return 'Perbaikan dibatalkan. Tidak ada yang diubah.';
    case 'conflict':
      return 'Alamat itu ternyata dipakai perangkat lain, jadi tidak ditambahkan.';
    case 'adapter-changed':
    case 'stale':
      return STALE_MESSAGE;
    case 'dhcp-not-restored':
      return 'DHCP belum bisa dinyalakan kembali otomatis. Buka pengaturan adapter di Windows, matikan lalu nyalakan DHCP, lalu tekan Periksa lagi.';
    case 'invalid':
    case 'failed':
      return 'Perbaikan belum berhasil. Periksa lagi, atau atur alamatnya sendiri di pengaturan jaringan Windows.';
    default:
      return null;
  }
}

/** Kunci keadaan yang dikonfirmasi: fix + adapter + alamat + awalan bundel. */
function requestKey(request: NetworkApplyRequest): string {
  return `${request.fix}|${request.adapterMac}|${request.computerIp}|${request.prefixLength}`;
}

/** `null` bila tak ada perbaikan yang bisa dijalankan (tanpa fix, adapter, atau alamat bundel). */
function stateKey(status: NetworkStatus | null): string | null {
  const verdict = status?.verdict;
  if (!status || !verdict || verdict.fix === null || verdict.adapterMac === null) return null;
  if (status.expected === null) return null;
  return requestKey({
    fix: verdict.fix,
    adapterMac: verdict.adapterMac,
    computerIp: status.expected.computerIp,
    prefixLength: status.expected.prefixLength,
  });
}

const shortMac = (mac: string): string => `…${mac.slice(-8)}`;

/**
 * Kartu status jaringan komputer: adapter Ethernet QC dan IP bundel. Tidak tampil bila jembatan lama atau belum ada bundel.
 * Perbaikan hanya lewat tombol yang menjelaskan perubahannya dulu (satu UAC); pintasan hanya untuk pemeriksaan yang tak
 * dapat dijalankan.
 */
export function NetworkCard({ network }: { network: UseNetwork }) {
  // Dialog konfirmasi membekukan fix, adapter, alamat bundel, dan teks rencananya saat dibuka: yang dikirim ke proses utama
  // tepat yang dibaca operator (keputusan 36).
  const [confirm, setConfirm] = useState<{ request: NetworkApplyRequest; plan: string } | null>(
    null,
  );
  // Pesan "keadaan berubah" hanya berlaku selama keadaan (fix + adapter + alamat) sama dengan saat pesan itu muncul.
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmBypass, setConfirmBypass] = useState(false);
  const { status } = network;
  const currentKey = stateKey(status);
  // Keadaan berubah selagi dialog terbuka (fix, adapter, atau alamat berbeda, atau hilang): tutup dan beri tahu, jangan
  // menjalankan apa pun.
  useEffect(() => {
    if (confirm !== null && currentKey !== requestKey(confirm.request)) {
      setConfirm(null);
      // Tak ada fix lagi = tak ada yang bisa diulang, jadi tanpa pesan.
      setNotice(currentKey);
    }
  }, [confirm, currentKey]);
  // Keadaan berikutnya (lain, atau hilang) menghapus pesan lama: pesan tak boleh menempel.
  useEffect(() => {
    if (notice !== null && currentKey !== notice) setNotice(null);
  }, [notice, currentKey]);
  if (!network.supported || status === null || status.verdict.kind === 'no-bundle') return null;

  const { verdict } = status;
  const canFix = verdict.fix !== null;
  // Mematikan DHCP punya tombol dan dialog sendiri (keputusan 34): akibatnya lebih besar daripada menambah alamat.
  const dhcpFix = verdict.fix === 'disable-dhcp';
  const adapterLabel = verdict.adapterName
    ? `${verdict.adapterName}${verdict.adapterMac ? ` (${shortMac(verdict.adapterMac)})` : ''}`
    : null;
  const rawResult = applyResultMessage(network.applyResult);
  const reason = network.applyResult?.ok === false ? network.applyResult.reason : null;
  // Hasil gagal tetap terlihat walau tombol perbaikan sudah hilang bila isinya menyangkut keadaan atau DHCP.
  // `stale`/`adapter-changed` hanya relevan selama masih ada tombol yang bisa dicoba lagi; kegagalan memulihkan DHCP selalu
  // terlihat karena operator harus bertindak sendiri.
  const changed = notice !== null && currentKey === notice;
  const resultMessage = changed
    ? STALE_MESSAGE
    : canFix || reason === 'dhcp-not-restored'
      ? rawResult
      : null;
  const color = COLOR_OF[verdict.kind] ?? 'warning';
  const message = verdict.message === '' ? UNKNOWN_MESSAGE : verdict.message;
  const anyInternet = verdict.choices.some((choice) => choice.carriesInternet);

  // Sehat dan tak ada yang perlu dipilih atau dibaca: cukup satu garis ringkas (tidak memenuhi layar dengan kartu besar).
  const compact =
    verdict.kind === 'ok' &&
    resultMessage === null &&
    !status.bypassed &&
    verdict.choices.length <= 1;
  const checkAgain = (): void => {
    setNotice(null);
    void network.check();
  };
  const meta = [
    adapterLabel !== null ? `Adapter ${adapterLabel}` : null,
    status.expected !== null
      ? `IP komputer ${status.expected.computerIp}/${status.expected.prefixLength}`
      : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');

  return (
    <>
      <StatusSection
        icon={<Network />}
        title="Jaringan komputer"
        tone={color}
        compact={compact}
        summary={message}
        meta={meta}
        action={
          <Button
            type="button"
            size="sm"
            variant="ghost"
            color="primary"
            disabled={status.busy}
            onClick={checkAgain}
          >
            Periksa lagi
          </Button>
        }
      >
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
            <Button
              type="button"
              disabled={status.busy}
              onClick={() => {
                if (
                  verdict.fix === null ||
                  verdict.adapterMac === null ||
                  status.expected === null
                ) {
                  return;
                }
                setNotice(null);
                setConfirm({
                  request: {
                    fix: verdict.fix,
                    adapterMac: verdict.adapterMac,
                    computerIp: status.expected.computerIp,
                    prefixLength: status.expected.prefixLength,
                  },
                  plan: status.planText ?? verdict.message,
                });
              }}
            >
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
            onClick={checkAgain}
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
      </StatusSection>

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.request.fix === 'disable-dhcp'
                ? 'Matikan DHCP di adapter ini?'
                : 'Perbaiki jaringan komputer?'}
            </AlertDialogTitle>
            <AlertDialogDescription>{confirm?.plan}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm !== null) void network.apply(confirm.request);
              }}
            >
              {confirm?.request.fix === 'disable-dhcp' ? 'Matikan DHCP dan perbaiki' : 'Jalankan'}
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
    </>
  );
}
