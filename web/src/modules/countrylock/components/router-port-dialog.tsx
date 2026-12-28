import { ROUTER_PORT_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type {
  QcBridge,
  RouterPortInspectDto,
  RouterPortReason,
} from '@countrylock/bridge-contract';
import { PORT_CONFIG_LABELS } from '@countrylock/router/port-usage';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

export const supportsRouterPort = (bridge: QcBridge): boolean =>
  bridge.version >= ROUTER_PORT_BRIDGE_VERSION;

const REASON: Record<RouterPortReason, string> = {
  'no-bundle': 'Belum ada bundel aktif.',
  'no-adapter': 'Kabel jaringan komputer belum siap.',
  'not-found': 'Port router tanpa alamat IP tidak terdengar lagi. Tunggu sebentar lalu coba lagi.',
  many: 'Lebih dari satu router terdengar. Sisakan hanya router jump yang tersambung.',
  'auth-failed': 'Router menolak username atau password dari bundel.',
  'mactelnet-failed': 'Router tidak bisa dihubungi lewat MAC-Telnet.',
  'not-router': 'Router ini tidak memegang alamat router dari bundel, jadi tidak diubah.',
  'port-configured': 'Port itu punya konfigurasi sendiri, jadi tidak diubah.',
  busy: 'Router sedang dipakai proses lain. Coba lagi setelah selesai.',
  changed: 'Keadaan router berubah sejak ditampilkan. Buka lagi dialog ini.',
  'write-failed': 'Perintah tidak terkirim ke router.',
  unverified:
    'Perintah terkirim, tetapi hasilnya belum bisa dipastikan. Tekan Periksa lagi, lalu cek port di router.',
};

type State =
  | { step: 'reading' }
  | { step: 'result'; found: RouterPortInspectDto }
  | { step: 'writing'; found: Extract<RouterPortInspectDto, { ok: true }> }
  | { step: 'failed'; message: string };

function describe(found: RouterPortInspectDto): string {
  if (!found.ok) {
    const attached = (found.conflicts ?? []).map((kind) => PORT_CONFIG_LABELS[kind]).join(', ');
    return attached === ''
      ? REASON[found.reason]
      : `${REASON[found.reason]} ${found.port} punya ${attached}.`;
  }
  const { port, toBridge, fromBridge } = found;
  if (fromBridge === toBridge) {
    return `${port} sudah anggota bridge ${toBridge}. Tidak ada yang perlu diubah.`;
  }
  return `${port} akan dimasukkan ke bridge ${toBridge}.`;
}

/** Konfirmasi sebelum port router diubah (keputusan pemilik 2026-12-27): tidak pernah berjalan tanpa tombol ini. */
export function RouterPortDialog({ bridge, onClose }: { bridge: QcBridge; onClose(): void }) {
  const [state, setState] = useState<State>({ step: 'reading' });

  useEffect(() => {
    let alive = true;
    bridge.routerPort.inspect().then(
      (found) => alive && setState({ step: 'result', found }),
      () => alive && setState({ step: 'failed', message: REASON['mactelnet-failed'] }),
    );
    return () => {
      alive = false;
    };
  }, [bridge]);

  async function apply(found: Extract<RouterPortInspectDto, { ok: true }>) {
    setState({ step: 'writing', found });
    const { serial, port, toBridge, fromBridge } = found;
    const result = await bridge.routerPort
      .add({ serial, port, toBridge, fromBridge })
      .catch(() => ({ ok: false as const, reason: 'write-failed' as const }));
    if (result.ok) {
      // Port komputer lama tetap di bridge: Mode Tunggal bisa menahan inject sampai satu interface dipilih.
      toast.success(`${port} masuk bridge ${toBridge}`, {
        description: 'Bila inject tertahan, pilih interface di panel kontrol.',
      });
      onClose();
    } else setState({ step: 'failed', message: REASON[result.reason] });
  }

  const found = state.step === 'result' || state.step === 'writing' ? state.found : null;
  const change = found?.ok && found.fromBridge !== found.toBridge ? found : null;
  const writing = state.step === 'writing';

  return (
    <AlertDialog open onOpenChange={(open) => !open && !writing && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Masukkan port ke bridge komputer</AlertDialogTitle>
          <AlertDialogDescription>
            {state.step === 'reading'
              ? 'Membaca router…'
              : state.step === 'failed'
                ? state.message
                : describe(state.found)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {change ? (
          <p className="text-sm text-warning-text">
            {change.fromBridge === null
              ? 'Bila port ini sengaja dipisahkan, sesudah ini ia bergabung ke jaringan komputer.'
              : `Port ini sekarang anggota bridge ${change.fromBridge} dan akan dipindahkan ke ${change.toBridge}.`}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={writing}>{change ? 'Batal' : 'Tutup'}</AlertDialogCancel>
          {change ? (
            <Button type="button" disabled={writing} onClick={() => void apply(change)}>
              {writing ? 'Memasukkan…' : `Masukkan ${change.port}`}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
