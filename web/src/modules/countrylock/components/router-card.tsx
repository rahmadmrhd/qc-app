import type { MarkerState, RotationOutcome, RouterStatus } from '@countrylock/bridge-contract';
import { Router } from 'lucide-react';
import { BusyLabel } from '@/components/spinner';
import { Button } from '@/components/ui/button';
import { formatStamp } from '@/lib/format-stamp';
import type { UseRouter } from '../use-router';
import { FAILURE, PowerCycleAlert } from './router-setup-dialog';
import { StatusSection } from './status-section';

type AlertColor = 'info' | 'success' | 'warning' | 'destructive';

const COLOR_OF: Record<RouterStatus['verdict']['kind'], AlertColor> = {
  'no-bundle': 'info',
  'waiting-network': 'info',
  checking: 'info',
  searching: 'info',
  ok: 'success',
  'found-elsewhere': 'warning',
  'rest-off': 'warning',
  'not-found': 'warning',
  'auth-failed': 'warning',
  'not-v7': 'warning',
  'bad-response': 'warning',
  'device-restricted': 'warning',
  unavailable: 'warning',
};

/** Keadaan yang dapat berarti router masih dari pabrik: tak ada di alamat bundel, atau sandinya lain. */
const SETUP_KINDS: ReadonlySet<string> = new Set(['not-found', 'found-elsewhere', 'auth-failed']);

const UNKNOWN_MESSAGE =
  'Status router belum dikenali aplikasi. Tekan Periksa lagi, atau perbarui aplikasi.';

const MARKER_LABEL: Record<MarkerState, string> = {
  none: 'belum ada (router baru)',
  unreadable: 'tidak terbaca',
  'out-of-sync': 'tidak sama dengan bundel ini',
  'in-sync': 'sama dengan bundel ini',
};

/**
 * Pesan rotasi kredensial otomatis (langkah 4) -- TIGA keadaan genting butuh pesan (G5: kegagalan rotasi,
 * termasuk kasus genting §5.2 langkah 5, HARUS tampil di kartu, bukan disembunyikan diam-diam), konsisten
 * dengan urgensi berbeda `RotationOutcome` di `countrylock/src/router/types.ts`:
 * - `'rotation-failed'`: sandi cache masih terbukti bekerja, REST sekadar gagal menulis -- dicoba lagi
 *   otomatis pada pemeriksaan berikutnya, urgensi PALING rendah dari tiga pesan ini.
 * - `'unverified'`: kasus genting -- REST melapor sukses menulis TAPI verifikasi gagal, jadi sandi lama
 *   sendiri belum tentu masih berlaku. Butuh pengecekan manual.
 * - `'unknown-credentials'`: kasus PALING berbahaya -- sandi aktif DAN sandi cache SAMA-SAMA ditolak router,
 *   jadi aplikasi sama sekali tak tahu sandi mana yang benar dan rotasi TIDAK mencoba menebak sandi lain apa
 *   pun. Beda dari dua pesan lain: ini bukan "akan dicoba lagi" (tak ada sandi baru untuk dicoba) maupun
 *   "perlu verifikasi" (tak ada yang perlu diverifikasi, REST belum pernah dipanggil) -- murni butuh sandi
 *   yang benar dimasukkan manual.
 * `'rotated'`/`'unchanged'`/`undefined` adalah keadaan normal, tanpa pesan.
 */
const ROTATION_MESSAGE: Partial<Record<RotationOutcome, string>> = {
  'rotation-failed': 'Rotasi sandi gagal, akan dicoba lagi.',
  unverified: 'Rotasi sandi perlu pengecekan manual.',
  'unknown-credentials':
    'Rotasi sandi tidak dapat dicoba, kredensial tidak dikenali sama sekali -- masukkan sandi yang benar secara manual.',
};

/** Warna teks per `ROTATION_MESSAGE` (Minor #9, perbaikan final putaran whole-branch, review akhir) --
 *  SEBELUMNYA ketiganya `text-warning-text`, menyamakan tampilan "akan dicoba lagi otomatis" (`rotation-failed`,
 *  urgensi rendah) dengan dua keadaan yang BUTUH tindakan manual (`unverified`/`unknown-credentials`, lihat
 *  dokumentasi `ROTATION_MESSAGE` di atas). Kini keduanya `text-destructive-text`; `rotation-failed` tetap
 *  `text-warning-text`. */
const ROTATION_COLOR: Partial<Record<RotationOutcome, string>> = {
  'rotation-failed': 'text-warning-text',
  unverified: 'text-destructive-text',
  'unknown-credentials': 'text-destructive-text',
};

/**
 * Kartu keadaan router jump (hanya-baca): menampilkan hasil pemeriksaan, tanpa mengubah apa pun di router. Tidak tampil bila
 * jembatan lama, status belum ada, atau belum ada bundel. Pesan datang dari penilai di proses utama; warna hanya penegas.
 *
 * `onApply` (langkah 3, terapkan selisih router jump): tombol "Terapkan konfigurasi…" HANYA tampil bila prop ini
 * ADA (pemanggil menentukan dukungan jembatan `routerSync`, lihat `supportsRouterSync`), verdict `ok` (router
 * terhubung, RouterOS v7, tak dibatasi), dan TIDAK `paused` (K12: `routerSync*` dan inject saling mengecualikan,
 * jadi menampilkan tombol yang pasti ditolak proses utama saat inject berjalan hanya membingungkan). Dialog yang
 * dibuka tombol ini SENGAJA TIDAK dirender di sini: `RouterCard` hanya tampil di dalam Popover bilah status
 * (`status-bar.tsx`), dan Radix Popover menutup dirinya sendiri begitu fokus pindah ke overlay lain (Dialog) --
 * bila dialog itu ikut jadi anak Popover, ia (dan keadaan Berjalan/Selesai di dalamnya) akan ikut lenyap saat
 * Popover menutup, padahal proses utama tetap menulis ke router di baliknya. Pemanggil memiliki `open`/`onOpenChange`
 * dan merender `RouterSyncDialog` sebagai SAUDARA (bukan anak) Popover.
 */
export function RouterCard({
  router,
  onApply,
  onSetup,
  onAddPort,
  onTerminal,
}: {
  router: UseRouter;
  onApply?: () => void;
  /** Membuka setup dari pabrik; dialognya milik pemanggil, sama dengan `onApply`. */
  onSetup?: () => void;
  /** Membuka konfirmasi memasukkan port tanpa IP ke bridge komputer. */
  onAddPort?: () => void;
  /** Membuka terminal router jump (jembatan v29); tidak ditahan oleh inject. */
  onTerminal?: () => void;
}) {
  const { status } = router;
  if (!router.supported || status === null || status.verdict.kind === 'no-bundle') return null;

  const { verdict } = status;
  const { advanced } = router;
  // Jenis dari aplikasi/versi lain: hanya kunci milik sendiri yang dikenal (kunci prototipe seperti "toString" bukan jenis).
  const known = Object.hasOwn(COLOR_OF, verdict.kind);
  const color = known ? COLOR_OF[verdict.kind] : 'warning';
  const message = verdict.message === '' || !known ? UNKNOWN_MESSAGE : verdict.message;
  // Sama dengan label bilah status: tampil apa pun verdict-nya, selama router terbaca.
  const idleDhcpBridges = status.router?.idleDhcpBridges;
  const details = verdict.kind === 'ok' ? status.router : null;

  return (
    <StatusSection icon={<Router />} title="Router jump" tone={color} summary={message}>
      <div className="space-y-3">
        {typeof router.lostAt === 'number' ? (
          <p role="status" className="text-sm text-warning-text">
            Terputus sejak {formatStamp(new Date(router.lostAt).toISOString())}
          </p>
        ) : null}
        {details !== null ? (
          <>
            <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Versi RouterOS</dt>
                <dd className="font-mono">{details.version}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Board</dt>
                <dd className="font-mono">{details.board}</dd>
              </div>
              {details.identity !== null ? (
                <div>
                  <dt className="text-xs text-muted-foreground">Nama router</dt>
                  <dd className="font-mono">{details.identity}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-xs text-muted-foreground">Penanda sinkron</dt>
                <dd>{MARKER_LABEL[details.marker] ?? MARKER_LABEL.unreadable}</dd>
              </div>
            </dl>
            {details.flagged ? (
              <p role="status" className="text-sm text-warning-text">
                Peringatan: device-mode router bertanda "flagged". Periksa pengaturan device-mode di
                router.
              </p>
            ) : null}
            {!details.deviceModeKnown ? (
              <p role="status" className="text-sm text-muted-foreground">
                Device-mode router tidak terbaca, jadi batasan fitur belum bisa dipastikan.
              </p>
            ) : null}
          </>
        ) : null}

        {idleDhcpBridges?.length ? (
          <p role="status" className="text-sm text-warning-text">
            Semua DHCP Server di {idleDhcpBridges.join(', ')} nonaktif, jadi perangkat di sana tidak
            mendapat IP. Aktifkan salah satunya di router.
          </p>
        ) : null}

        {verdict.kind === 'found-elsewhere' && status.found.length > 0 ? (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Perangkat MikroTik yang terdengar</p>
            <ul className="space-y-1 text-sm">
              {status.found.map((device) => (
                <li key={`${device.identity}|${device.addresses.join(',')}`} className="font-mono">
                  {device.identity === '' ? 'Tanpa nama' : device.identity}
                  {device.board === '' ? '' : ` · ${device.board}`}
                  {` · ${device.addresses.join(', ') || 'tanpa alamat IP'}`}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {status.paused ? (
          <p role="status" className="text-sm text-muted-foreground">
            Pemeriksaan ditunda selama inject berjalan.
          </p>
        ) : null}

        {status.rotation !== undefined && ROTATION_MESSAGE[status.rotation] !== undefined ? (
          <p
            role="status"
            className={`text-sm ${ROTATION_COLOR[status.rotation] ?? 'text-warning-text'}`}
          >
            {ROTATION_MESSAGE[status.rotation]}
          </p>
        ) : null}

        {advanced?.phase === 'waiting' ? <PowerCycleAlert /> : null}
        {advanced?.error && verdict.kind === 'device-restricted' ? (
          <p role="alert" className="text-sm text-destructive-text">
            {FAILURE[advanced.error] ?? FAILURE.unreachable}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            color="primary"
            aria-label={status.busy ? 'Memeriksa router…' : 'Periksa lagi router'}
            disabled={status.busy || status.paused}
            onClick={() => void router.check()}
          >
            {status.busy ? 'Memeriksa…' : 'Periksa lagi'}
          </Button>
          {onTerminal ? (
            <Button type="button" variant="outline" color="primary" onClick={onTerminal}>
              Terminal
            </Button>
          ) : null}
          {onSetup && SETUP_KINDS.has(verdict.kind) && !status.paused ? (
            <Button type="button" variant="outline" color="primary" onClick={onSetup}>
              Siapkan router baru…
            </Button>
          ) : null}
          {onApply && verdict.kind === 'ok' && !status.paused ? (
            <Button type="button" onClick={onApply}>
              Terapkan konfigurasi…
            </Button>
          ) : null}
          {advanced && verdict.kind === 'device-restricted' && !status.paused ? (
            <Button
              type="button"
              disabled={advanced.phase !== 'idle'}
              onClick={() => void advanced.request()}
            >
              {advanced.phase === 'idle' ? (
                'Minta device-mode advanced'
              ) : (
                <BusyLabel>
                  {advanced.phase === 'waiting' ? 'Menunggu router…' : 'Mengirim…'}
                </BusyLabel>
              )}
            </Button>
          ) : null}
          {onAddPort &&
          verdict.kind === 'found-elsewhere' &&
          status.found.some((device) => device.addresses.length === 0) &&
          !status.paused ? (
            <Button type="button" onClick={onAddPort}>
              Masukkan port ke bridge komputer…
            </Button>
          ) : null}
        </div>
      </div>
    </StatusSection>
  );
}
