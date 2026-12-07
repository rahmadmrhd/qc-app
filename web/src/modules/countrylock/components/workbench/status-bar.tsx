// Bilah status ruang kerja Country Lock: ringkasan jaringan, router, mode, layout, Multi, dan sinkron Data
// Item/bundel — satu-satunya tempat sinkron itu tampil (butir 61; bukan "Katalog"). Komponen tampilan murni:
// semua label dan warna disiapkan halaman yang menanamkannya (Task 9), berkas ini tidak membaca jembatan,
// layout, atau hook apa pun.

import type { MultiCounts } from '@countrylock/multi/snapshot';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type StatusTone = 'info' | 'success' | 'warning' | 'destructive';

export interface StatusBarProps {
  network: { tone: StatusTone; label: string };
  router: { tone: StatusTone; label: string };
  modeLabel: string;
  layoutLabel: string;
  /** Hanya diisi pada mode Multi; tidak tampil bila `undefined`. */
  multiCounts?: MultiCounts;
  dataItemLabel: string;
  bundleLabel?: string;
  onSyncDataItem(): void;
  /** Dipanggil dengan id segmen (`'network' | 'router' | 'mode' | 'layout' | 'multi'`) saat segmen itu diklik. */
  onItem(id: string): void;
}

const TONE_CLASS: Record<StatusTone, string> = {
  info: 'text-info-text',
  success: 'text-success-text',
  warning: 'text-warning-text',
  destructive: 'text-destructive-text',
};

function Segment({
  id,
  tone,
  onItem,
  children,
}: {
  id: string;
  tone?: StatusTone;
  onItem(id: string): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-slot={`status-${id}`}
      onClick={() => onItem(id)}
      className={cn(
        'shrink-0 truncate rounded px-1.5 py-0.5 hover:bg-muted',
        tone ? TONE_CLASS[tone] : 'text-muted-foreground',
      )}
    >
      {children}
    </button>
  );
}

/** "N perangkat (M aktif)": N = seluruh perangkat yang terhitung, M = yang tidak `disconnected`. */
function multiLabel(counts: MultiCounts): string {
  const total = counts.waiting + counts.queued + counts.injecting + counts.success + counts.failed;
  return `${total} perangkat (${counts.active} aktif)`;
}

export function StatusBar(p: StatusBarProps) {
  return (
    <div
      data-slot="workbench-status-bar"
      className="flex min-w-0 items-center gap-1 overflow-x-auto px-2 py-1 text-xs"
    >
      <Segment id="network" tone={p.network.tone} onItem={p.onItem}>
        {p.network.label}
      </Segment>
      <Segment id="router" tone={p.router.tone} onItem={p.onItem}>
        {p.router.label}
      </Segment>
      <span aria-hidden="true" className="mx-1 h-3 w-px shrink-0 bg-border" />
      <Segment id="mode" onItem={p.onItem}>
        {p.modeLabel}
      </Segment>
      <Segment id="layout" onItem={p.onItem}>
        {p.layoutLabel}
      </Segment>
      {p.multiCounts ? (
        <Segment id="multi" onItem={p.onItem}>
          {multiLabel(p.multiCounts)}
        </Segment>
      ) : null}
      <span aria-hidden="true" className="min-w-2 flex-1" />
      {p.bundleLabel ? (
        <span data-slot="status-bundle" className="shrink-0 truncate text-muted-foreground">
          {p.bundleLabel}
        </span>
      ) : null}
      <button
        type="button"
        data-slot="status-data-item"
        onClick={p.onSyncDataItem}
        className="shrink-0 truncate rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted"
      >
        {p.dataItemLabel}
      </button>
    </div>
  );
}
