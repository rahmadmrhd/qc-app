// Bilah status ruang kerja Country Lock: ringkasan jaringan, router, mode, layout, Multi, dan sinkron Data
// Item/bundel — satu-satunya tempat sinkron itu tampil (butir 61; bukan "Katalog"). Komponen tampilan murni:
// semua label, warna, dan isi popover disiapkan halaman yang menanamkannya (Task 9), berkas ini tidak membaca
// jembatan, layout, atau hook apa pun (Popover hanya status buka/tutup UI, bukan logika bisnis).
//
// Revisi 2026-12-10 (laporan uji perangkat nyata, disetujui pemilik produk): label jaringan/router dulunya memuat
// PESAN VERDICT PENUH (bisa berupa satu paragraf, mis. "Kabel Ethernet di adapter Ethernet tidak tersambung...") —
// dipangkas jadi label pendek tetap ("Jaringan"/"Router jump" + info ringkas saat sehat) dengan titik warna; pesan
// lengkap dan aksi (Periksa lagi, dll.) pindah ke `detail` yang muncul lewat klik (Popover), sesuai mockup final
// (Prototipe2, catatan "REVISI 2": "status ada di bilah status: klik = rincian + Periksa ulang").

import type { MultiCounts } from '@countrylock/multi/snapshot';
import type { ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export type StatusTone = 'info' | 'success' | 'warning' | 'destructive';

export interface StatusItem {
  tone: StatusTone;
  label: string;
  /** Isi rincian yang muncul saat segmen diklik (Popover); `undefined` = segmen tak dapat diklik untuk rincian. */
  detail?: ReactNode;
}

export interface StatusBarProps {
  network: StatusItem;
  router: StatusItem;
  modeLabel: string;
  layoutLabel: string;
  /** Hanya diisi pada mode Multi; tidak tampil bila `undefined`. */
  multiCounts?: MultiCounts;
  dataItemLabel: string;
  bundleLabel?: string;
  /** Sinkron bundel sedang berjalan: segmennya nonaktif dan hanya menampilkan progres. */
  bundleBusy?: boolean;
  onSyncBundle(): void;
  onSyncDataItem(): void;
  /** Dipanggil dengan id segmen (`'mode' | 'layout' | 'multi'`) saat segmen tanpa rincian itu diklik. */
  onItem(id: string): void;
}

const TONE_TEXT_CLASS: Record<StatusTone, string> = {
  info: 'text-info-text',
  success: 'text-success-text',
  warning: 'text-warning-text',
  destructive: 'text-destructive-text',
};

const TONE_DOT_CLASS: Record<StatusTone, string> = {
  info: 'bg-info-text',
  success: 'bg-success-text',
  warning: 'bg-warning-text',
  destructive: 'bg-destructive-text',
};

function Dot({ tone }: { tone: StatusTone }) {
  return (
    <span
      aria-hidden="true"
      className={cn('size-1.5 shrink-0 rounded-full', TONE_DOT_CLASS[tone])}
    />
  );
}

const SEGMENT_CLASS =
  'flex shrink-0 items-center gap-1.5 truncate rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted';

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
      className={cn(SEGMENT_CLASS, tone && TONE_TEXT_CLASS[tone])}
    >
      {children}
    </button>
  );
}

/** Segmen dengan rincian: titik warna + label pendek, klik membuka Popover berisi `detail`. */
function DetailSegment({ id, item }: { id: string; item: StatusItem }) {
  if (item.detail === undefined) {
    return (
      <span data-slot={`status-${id}`} className={cn(SEGMENT_CLASS, TONE_TEXT_CLASS[item.tone])}>
        <Dot tone={item.tone} />
        {item.label}
      </span>
    );
  }
  return (
    <Popover>
      <PopoverTrigger
        data-slot={`status-${id}`}
        className={cn(SEGMENT_CLASS, TONE_TEXT_CLASS[item.tone])}
      >
        <Dot tone={item.tone} />
        {item.label}
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-96 max-w-[calc(100vw-1rem)]">
        {item.detail}
      </PopoverContent>
    </Popover>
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
      <DetailSegment id="network" item={p.network} />
      <DetailSegment id="router" item={p.router} />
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
        <button
          type="button"
          data-slot="status-bundle"
          title="Periksa bundel terbaru"
          disabled={p.bundleBusy}
          onClick={p.onSyncBundle}
          className="shrink-0 truncate rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted"
        >
          {p.bundleLabel}
        </button>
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
