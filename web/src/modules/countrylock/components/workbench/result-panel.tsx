// Isi tab "Hasil inject" panel bawah: MENGGANTIKAN `InjectProgressDialog` (dihapus Task 9, bukan dialog modal lagi).
// Selama `progress` terisi (inject berjalan) → stepper tak tentu tiga tahap. Setelah selesai (`progress` null) →
// ringkasan `last`. Tahap `verifying` (butir 64) berarti SN SUDAH tersimpan ke draft (Task 9, logika SN-lebih-awal);
// bila hasil akhirnya tetap `failed` dengan `info` baca-ulang terisi, itu bukan "gagal" polos — baris draft itu masih
// ada, hanya ditandai perlu dicek ulang (Review Focus 8), jadi di sini ditampilkan sebagai keterangan tambahan.

import type { InjectProgressDto } from '@countrylock/bridge-contract';
import type { MultiCounts } from '@countrylock/multi/snapshot';
import { cn } from 'cn';
import { Ban, Check, CircleCheck, CircleX, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { formatStamp } from '@/lib/format-stamp';
import { countryLabel } from '../../lib/device-records';
import type { InjectLastResult, InjectProgress } from '../../use-country-lock';
import { LogPanel } from './log-panel';
import type { LogLine } from './merge-logs';

type RunningStage = Exclude<InjectProgressDto['stage'], 'completed' | 'failed' | 'cancelled'>;

export const PROGRESS_LABELS: Record<RunningStage, string> = {
  connecting: 'Terhubung',
  sending: 'Kirim skrip',
  running: 'Kirim skrip',
  verifying: 'Simpan ke SN · Verifikasi',
};

/** Tiga langkah tampil (`sending`/`running` berbagi label, jadi berbagi langkah juga). */
const STEPS: readonly RunningStage[] = ['connecting', 'sending', 'verifying'];

function stepIndexOf(stage: RunningStage): number {
  const index = STEPS.indexOf(stage === 'running' ? 'sending' : stage);
  return index === -1 ? 0 : index;
}

function Stepper({ stage }: { stage: RunningStage }) {
  const current = stepIndexOf(stage);
  return (
    <ol aria-label="Tahap inject" className="flex flex-col gap-1.5">
      {STEPS.map((step, index) => {
        const state = index < current ? 'done' : index === current ? 'active' : 'pending';
        return (
          <li
            key={step}
            aria-current={state === 'active' ? 'step' : undefined}
            className="flex items-center gap-2 text-sm"
          >
            <span
              aria-hidden="true"
              className={cn(
                'flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5',
                state === 'active' && 'text-primary',
                state === 'done' && 'text-success-text',
                state === 'pending' && 'text-muted-foreground',
              )}
            >
              {state === 'active' ? (
                <Loader2 className="animate-spin" />
              ) : state === 'done' ? (
                <Check />
              ) : (
                <span className="size-1.5 rounded-full bg-current" />
              )}
            </span>
            <span
              className={cn(
                state === 'active' && 'font-medium text-foreground',
                state === 'pending' && 'text-muted-foreground',
              )}
            >
              {PROGRESS_LABELS[step]}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const OUTCOME_STATUS: Record<
  InjectLastResult['outcome'],
  { label: string; tone: string; icon: ReactNode }
> = {
  success: { label: 'Berhasil', tone: 'text-success-text', icon: <CircleCheck /> },
  failed: { label: 'Gagal', tone: 'text-destructive-text', icon: <CircleX /> },
  cancelled: { label: 'Dibatalkan', tone: 'text-warning-text', icon: <Ban /> },
};

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-mono text-sm break-all">{value === '' ? '—' : value}</dd>
    </div>
  );
}

const MULTI_COUNT_LABELS: readonly [keyof MultiCounts, string][] = [
  ['waiting', 'Menunggu'],
  ['queued', 'Antri'],
  ['injecting', 'Inject'],
  ['success', 'Selesai'],
  ['failed', 'Gagal'],
];

export function ResultPanel(p: {
  mode: 'single' | 'multi';
  progress: InjectProgress | null;
  last: InjectLastResult | null;
  counts?: MultiCounts;
  message?: string;
  /** Komunikasi SSH inject yang berjalan atau yang terakhir. */
  ssh: readonly LogLine[];
  onCancel: () => void;
}) {
  // `progress` TETAP terisi (bukan `null`) pada hasil akhir (lihat `use-country-lock.ts`: sukses ditahan sampai
  // auto-close 1 dtk, gagal/dibatalkan tidak pernah auto-close) — stepper hanya untuk SELAMA berjalan
  // (`progress.running`), bukan untuk sekadar `progress !== null`, kalau tidak hasil akhir tak pernah tampil.
  const running = p.progress?.running ?? false;
  const status = p.last ? OUTCOME_STATUS[p.last.outcome] : null;
  const needsRecheck = p.last !== null && p.last.outcome !== 'success' && p.last.info !== undefined;

  return (
    <section
      aria-label="Hasil inject"
      className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3"
    >
      {p.mode === 'multi' && p.counts ? (
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {MULTI_COUNT_LABELS.map(([key, label]) => (
            <div key={key} className="flex items-center gap-1.5">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium">{p.counts?.[key] ?? 0}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {p.message ? <p className="text-sm text-muted-foreground">{p.message}</p> : null}
      {running && p.progress ? (
        <div className="space-y-2">
          <Stepper stage={p.progress.stage as RunningStage} />
          <Button type="button" size="sm" variant="soft" color="destructive" onClick={p.onCancel}>
            Batalkan inject
          </Button>
        </div>
      ) : p.last && status ? (
        <div role="status" className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span
              className={cn(
                'flex items-center gap-1.5 text-sm font-medium [&_svg]:size-4',
                status.tone,
              )}
            >
              <span aria-hidden="true">{status.icon}</span>
              {status.label}
            </span>
            <span className="text-xs text-muted-foreground">
              {formatStamp(new Date(p.last.at).toISOString())}
            </span>
          </div>
          {p.last.message ? <p className="text-sm break-words">{p.last.message}</p> : null}
          {needsRecheck ? (
            <p className="text-sm text-warning-text">Serial sudah tercatat, perlu dicek ulang.</p>
          ) : null}
          {needsRecheck && p.last.outcome === 'failed' ? (
            <p className="text-sm text-muted-foreground">
              Hasil menjadi berhasil sendiri bila perangkat ini terputus lalu terbaca lagi, atau
              negaranya berubah.
            </p>
          ) : null}
          {p.last.outcome === 'success' && p.last.device ? (
            <dl className="grid grid-cols-2 gap-3 rounded-md border p-3">
              <Fact label="Model" value={p.last.info?.model || p.last.device.model} />
              <Fact label="Serial" value={p.last.device.serial} />
              <Fact
                label="Negara"
                value={countryLabel(p.last.info?.country ?? p.last.device.country)}
              />
              <Fact label="Alamat" value={p.last.device.address} />
            </dl>
          ) : null}
        </div>
      ) : p.mode === 'single' ? (
        <p className="text-sm text-muted-foreground">Belum ada inject.</p>
      ) : null}
      {p.ssh.length > 0 ? (
        <div className="min-h-32 flex-1 rounded-md border">
          <LogPanel lines={p.ssh} label="Log SSH" />
        </div>
      ) : null}
    </section>
  );
}
