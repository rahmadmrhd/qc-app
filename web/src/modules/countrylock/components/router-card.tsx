import type { MarkerState, RouterStatus } from '@countrylock/bridge-contract';
import { Router } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { UseRouter } from '../use-router';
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

const UNKNOWN_MESSAGE =
  'Status router belum dikenali aplikasi. Tekan Periksa lagi, atau perbarui aplikasi.';

const MARKER_LABEL: Record<MarkerState, string> = {
  none: 'belum ada (router baru)',
  unreadable: 'tidak terbaca',
  'out-of-sync': 'tidak sama dengan bundel ini',
  'in-sync': 'sama dengan bundel ini',
};

/**
 * Kartu keadaan router jump (hanya-baca): menampilkan hasil pemeriksaan, tanpa mengubah apa pun di router. Tidak tampil bila
 * jembatan lama, status belum ada, atau belum ada bundel. Pesan datang dari penilai di proses utama; warna hanya penegas.
 */
export function RouterCard({ router }: { router: UseRouter }) {
  const { status } = router;
  if (!router.supported || status === null || status.verdict.kind === 'no-bundle') return null;

  const { verdict } = status;
  // Jenis dari aplikasi/versi lain: hanya kunci milik sendiri yang dikenal (kunci prototipe seperti "toString" bukan jenis).
  const known = Object.hasOwn(COLOR_OF, verdict.kind);
  const color = known ? COLOR_OF[verdict.kind] : 'warning';
  const message = verdict.message === '' || !known ? UNKNOWN_MESSAGE : verdict.message;
  const details = verdict.kind === 'ok' ? status.router : null;
  // Sehat tanpa catatan tambahan: satu garis ringkas. `busy` sengaja tak ikut menentukan, supaya pemeriksaan berkala tidak
  // membuat tata letak melompat tiap menit.
  const compact = details !== null && !details.flagged && details.deviceModeKnown && !status.paused;
  const meta =
    details === null
      ? ''
      : [
          `RouterOS ${details.version}`,
          details.board,
          details.identity,
          `Penanda sinkron: ${MARKER_LABEL[details.marker] ?? MARKER_LABEL.unreadable}`,
        ]
          .filter((part): part is string => part !== null && part !== '')
          .join(' · ');

  return (
    <StatusSection
      icon={<Router />}
      title="Router jump"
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
          aria-label={status.busy ? 'Memeriksa router…' : 'Periksa lagi router'}
          disabled={status.busy || status.paused}
          onClick={() => void router.check()}
        >
          {status.busy ? 'Memeriksa…' : 'Periksa lagi'}
        </Button>
      }
    >
      <div className="space-y-3">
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

        {verdict.kind === 'found-elsewhere' && status.found.length > 0 ? (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Perangkat MikroTik yang terdengar</p>
            <ul className="space-y-1 text-sm">
              {status.found.map((device) => (
                <li key={`${device.identity}|${device.addresses.join(',')}`} className="font-mono">
                  {device.identity === '' ? 'Tanpa nama' : device.identity}
                  {device.board === '' ? '' : ` · ${device.board}`}
                  {` · ${device.addresses.join(', ')}`}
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
        </div>
      </div>
    </StatusSection>
  );
}
