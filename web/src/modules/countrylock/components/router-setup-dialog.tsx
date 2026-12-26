// Dialog setup router (spek `2026-12-26-country-lock-router-mode-dan-setup-design.md` §4, router kosong
// `-router-kosong-design.md` §5.7). Sandi label
// hanya hidup di keadaan dialog ini dan dikirim ke proses utama per tindakan.

import {
  ROUTER_BLANK_BRIDGE_VERSION,
  ROUTER_MODE_BRIDGE_VERSION,
} from '@countrylock/bridge-channels';
import type {
  QcBridge,
  RouterSetupFailure,
  RouterSetupInspection,
} from '@countrylock/bridge-contract';
import { useEffect, useRef, useState } from 'react';
import { BusyLabel } from '@/components/spinner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Inspected = Extract<RouterSetupInspection, { ok: true }>;

export const POLL_MS = 5000;
/** Batas waktu mencabut daya menurut RouterOS; sesudahnya permintaan batal dan boleh dikirim lagi. */
export const CONFIRM_MS = 5 * 60_000;

export const FAILURE: Record<RouterSetupFailure, string> = {
  'no-bundle': 'Belum ada bundel aktif. Sinkronkan bundel dulu.',
  'unsupported-bundle':
    'Pengaturan bundel ini tidak bisa dipakai untuk menyiapkan router. Akunnya harus admin, komputer sesubnet dengan alamat router, dan bridge-nya ada di profil. Untuk router pabrik, alamatnya juga harus 192.168.88.x (selain .1).',
  busy: 'Router sedang dipakai proses lain. Coba lagi setelah selesai.',
  unreachable:
    'Router tidak menjawab. Pastikan router menyala dan kabel tersambung. Pada router pabrik, jangan pakai port ether1.',
  'auth-failed': 'Sandi ditolak router. Cek lagi sandi di label.',
  'not-v7': 'Perangkat yang menjawab bukan RouterOS 7. Perbarui RouterOS dulu.',
  'not-factory':
    'Router yang menjawab tidak dalam keadaan pabrik, jadi tidak diubah. Cabut perangkat lain, atau reset router dulu.',
  'address-in-use':
    'Ada perangkat lain yang memakai alamat router (alamat di bundel atau 192.168.88.1). Cabut perangkat itu, lalu coba lagi.',
  'already-done':
    'Router ini sudah memakai sandi bundel, jadi tidak perlu disiapkan lagi. Tutup dialog ini, lalu terapkan konfigurasi.',
  'other-router': 'Router yang menjawab sudah berganti. Periksa lagi dari awal.',
  'device-mode': 'Device-mode router belum advanced.',
  'device-mode-ready':
    'Device-mode router sudah advanced, tetapi fitur fetch dimatikan tersendiri. Nyalakan fetch di router lewat Winbox.',
  'device-mode-pending':
    'Permintaan sebelumnya masih menunggu. Cabut daya router, tunggu 3-5 detik, lalu pasang lagi.',
  'device-mode-attempts':
    'Router menolak karena sudah tiga kali diminta tanpa konfirmasi. Cabut daya router, pasang lagi setelah 3-5 detik, tunggu menyala, lalu coba lagi.',
  'write-failed': 'Terputus di tengah jalan. Tekan Siapkan router lagi untuk melanjutkan.',
  'moved-unreachable':
    'Router belum menjawab di alamat barunya. Tunggu sebentar, lalu tekan Siapkan router lagi.',
  'password-unverified':
    'Konfigurasi selesai, tetapi sandi baru belum terbukti berlaku. Tekan Siapkan router lagi.',
  'not-blank': 'Router ini sudah punya konfigurasi, jadi tidak diubah. Reset router dulu.',
  'many-blank':
    'Ada lebih dari satu router kosong. Sisakan satu, dan cabut kabel router yang lain (termasuk kabel kedua).',
  'no-adapter': 'Adapter Ethernet belum siap. Bereskan kartu Jaringan dulu.',
  'mactelnet-failed':
    'Router terlihat tetapi tidak menjawab MAC-Telnet. Cek kabel, lalu coba lagi.',
};

export function PowerCycleAlert() {
  return (
    <Alert color="info">
      <AlertTitle>Cabut daya router sekarang</AlertTitle>
      <AlertDescription>
        Pasang lagi setelah 3-5 detik. Batasnya 5 menit sejak permintaan dikirim. Aplikasi mengenali
        sendiri begitu router menyala.
      </AlertDescription>
    </Alert>
  );
}

export function supportsRouterSetup(bridge: QcBridge): boolean {
  return bridge.version >= ROUTER_MODE_BRIDGE_VERSION && typeof bridge.routerSetup === 'object';
}

/** Dipasang hanya saat terbuka, supaya sandi hilang begitu dialog ditutup. */
export function RouterSetupDialog({
  bridge,
  onClose,
  onContinue,
}: {
  bridge: QcBridge;
  onClose(): void;
  /** Router sudah siap: lanjut ke sinkron konfigurasi. */
  onContinue(): void;
}) {
  const [password, setPassword] = useState('');
  const [found, setFound] = useState<Inspected | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<RouterSetupFailure | null>(null);
  const [waitingUntil, setWaitingUntil] = useState<number | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  async function act<T extends { ok: true }>(
    work: () => Promise<T | { ok: false; reason: RouterSetupFailure }>,
    onOk: (result: T) => void,
  ) {
    setBusy(true);
    setError(null);
    const result = await work().catch(() => ({ ok: false as const, reason: 'busy' as const }));
    if (!aliveRef.current) return;
    setBusy(false);
    if (result.ok) onOk(result as T);
    else {
      setError(result.reason);
      if (result.reason === 'other-router') setFound(null);
    }
  }

  const serial = found?.serial;
  // Menunggu daya dicabut: router mati sebentar lalu hidup lagi, jadi galat selama menunggu diabaikan.
  useEffect(() => {
    if (waitingUntil === null || serial === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const poll = async () => {
      const next = await bridge.routerSetup.inspect(password).catch(() => null);
      if (stopped) return;
      if (next?.ok && next.serial === serial && next.deviceMode === 'ready') {
        setFound(next);
        setWaitingUntil(null);
      } else if (Date.now() >= waitingUntil) setWaitingUntil(null);
      else timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [bridge, password, serial, waitingUntil]);

  const waiting = waitingUntil !== null;
  const blankAware = bridge.version >= ROUTER_BLANK_BRIDGE_VERSION;
  const inspect = () =>
    act(
      () => bridge.routerSetup.inspect(password),
      (result) => setFound(result),
    );

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Siapkan router baru</DialogTitle>
          <DialogDescription>
            Untuk router MikroTik baru atau yang baru di-reset. Aplikasi tidak pernah me-reset
            router.
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <Alert color="success">
            <AlertTitle>Router siap</AlertTitle>
            <AlertDescription>
              Lanjutkan dengan Terapkan konfigurasi supaya berkas dan pengaturan bundel terkirim.
            </AlertDescription>
          </Alert>
        ) : found === null ? (
          <form
            id="router-setup"
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void inspect();
            }}
          >
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>
                Pasang kabel komputer di port router selain{' '}
                <span className="font-mono">ether1</span>; port itu ditutup firewall pabrik.
                {blankAware ? ' Router tanpa konfigurasi boleh di port mana pun.' : null}
              </li>
              <li>Cabut semua perangkat lain dari router.</li>
              <li>Tunggu sampai router selesai menyala.</li>
            </ol>
            <div className="space-y-2">
              <Label htmlFor="router-setup-password">Sandi admin di label router</Label>
              <Input
                id="router-setup-password"
                value={password}
                maxLength={128}
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                onChange={(event) => setPassword(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Kosongkan bila label tidak memuat sandi.
              </p>
            </div>
          </form>
        ) : (
          <div className="space-y-4 text-sm">
            <p>Cocokkan dengan label. Pastikan ini memang router jump-nya.</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-muted-foreground">Nomor seri</dt>
              <dd className="font-mono">{found.serial}</dd>
              <dt className="text-muted-foreground">Board</dt>
              <dd className="font-mono">{found.board}</dd>
              <dt className="text-muted-foreground">RouterOS</dt>
              <dd className="font-mono">{found.version}</dd>
              <dt className="text-muted-foreground">Device-mode</dt>
              <dd>
                {found.deviceMode === 'ready'
                  ? 'advanced'
                  : found.deviceMode === 'unknown'
                    ? 'tidak terbaca'
                    : 'belum advanced'}
              </dd>
              {found.kind === 'blank' ? (
                <>
                  <dt className="text-muted-foreground">Jalur</dt>
                  <dd>{found.via === 'mactelnet' ? 'MAC-Telnet' : 'IPv6'}</dd>
                  <dt className="text-muted-foreground">Port komputer</dt>
                  <dd className="font-mono">{found.port}</dd>
                </>
              ) : null}
            </dl>
            {found.deviceMode === 'ready' ? (
              <p>
                {found.kind === 'blank'
                  ? 'Router diberi bridge dan alamat bundel, lalu sandi admin diganti dengan sandi bundel.'
                  : 'Konfigurasi bawaan pabrik dibuang, alamat router dipindah ke alamat bundel, dan sandi admin diganti dengan sandi bundel.'}{' '}
                Prosesnya bisa sampai dua menit.
              </p>
            ) : waiting ? (
              <PowerCycleAlert />
            ) : (
              <p>
                Country Lock butuh device-mode advanced. Sesudah permintaan dikirim, daya router
                harus dicabut lalu dipasang lagi dalam 5 menit, jadi pastikan kamu berada di dekat
                router.
              </p>
            )}
          </div>
        )}

        {error !== null ? (
          <p role="alert" className="text-sm text-destructive-text">
            {FAILURE[error] ?? FAILURE.unreachable}
          </p>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" color="primary" disabled={busy} onClick={onClose}>
            {done ? 'Tutup' : 'Batal'}
          </Button>
          {done ? (
            <Button type="button" onClick={onContinue}>
              Terapkan konfigurasi…
            </Button>
          ) : found === null ? (
            <Button type="submit" form="router-setup" disabled={busy}>
              {busy ? <BusyLabel>Memeriksa…</BusyLabel> : 'Periksa router'}
            </Button>
          ) : found.deviceMode === 'ready' ? (
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                void act(
                  () => bridge.routerSetup.run(password, found.serial),
                  () => setDone(true),
                )
              }
            >
              {busy ? <BusyLabel>Menyiapkan…</BusyLabel> : 'Siapkan router'}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={busy || waiting}
              onClick={() =>
                void act(
                  () => bridge.routerSetup.enableAdvanced(password, found.serial),
                  () => setWaitingUntil(Date.now() + CONFIRM_MS),
                )
              }
            >
              {busy || waiting ? (
                <BusyLabel>{waiting ? 'Menunggu router…' : 'Mengirim…'}</BusyLabel>
              ) : (
                'Minta device-mode advanced'
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
