// Kerangka panel bawah ruang kerja (butir 60): semua tab tetap TERPASANG (hidden, bukan dilepas) agar keadaan tiap
// tab (gulir log, dst.) tidak hilang saat berpindah tab. Toolbar kanan: perbesar/kembalikan ukuran dan tutup.

import { cn } from 'cn';
import { Maximize2, Minimize2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { BottomTab } from '../../lib/layout-prefs';

/** Sama dengan `BottomTab` (`lib/layout-prefs.ts`, susunan yang diingat per akun): satu sumber bentuk, bukan duplikat. */
export type BottomPanelTab = BottomTab;

const TABS: readonly { id: BottomPanelTab; label: string }[] = [
  { id: 'hasil', label: 'Hasil inject' },
  { id: 'log', label: 'Log' },
  { id: 'draft', label: 'Draft Serial' },
];

const TERMINAL_TAB = { id: 'terminal', label: 'Terminal' } as const;

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function BottomPanel(p: {
  tab: BottomPanelTab;
  onTab(tab: BottomPanelTab): void;
  counts: { log: number; draft: number };
  maximized: boolean;
  onToggleMax(): void;
  onClose(): void;
  /** Asal data tab Hasil inject dan Log (`DeviceStamp`). */
  stamp?: ReactNode;
  /** Tahap dan hasil inject; di kolom kiri, di atas data perangkat. */
  result: ReactNode;
  /** Log SSH: satu-satunya isi kolom kanan. */
  ssh: ReactNode;
  log: ReactNode;
  draft: ReactNode;
  data: ReactNode;
  /** Tab Terminal; tanpa isi (jembatan lama) tabnya tidak ada. */
  terminal?: ReactNode;
}) {
  const maxLabel = p.maximized ? 'Kembalikan ukuran panel bawah' : 'Perbesar panel bawah';
  return (
    <div
      data-slot="workbench-bottom-panel"
      data-maximized={p.maximized ? 'true' : 'false'}
      className="flex h-full min-h-0 flex-col"
    >
      <div
        role="tablist"
        aria-label="Panel bawah"
        className="flex shrink-0 items-center justify-between gap-2 border-b bg-muted/40 pr-1 text-sm"
      >
        <div className="flex min-w-0 overflow-x-auto">
          {(p.terminal ? [...TABS, TERMINAL_TAB] : TABS).map(({ id, label }) => {
            const active = p.tab === id;
            const count = id === 'log' ? p.counts.log : id === 'draft' ? p.counts.draft : null;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => p.onTab(id)}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-1.5',
                  active
                    ? 'border-primary font-medium text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
                {count !== null ? (
                  <Badge variant="soft" color="secondary">
                    {count}
                  </Badge>
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Tip label={maxLabel}>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              color="secondary"
              aria-label={maxLabel}
              onClick={p.onToggleMax}
            >
              {p.maximized ? <Minimize2 /> : <Maximize2 />}
            </Button>
          </Tip>
          <Tip label="Tutup panel bawah">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              color="secondary"
              aria-label="Tutup panel bawah"
              onClick={p.onClose}
            >
              <X />
            </Button>
          </Tip>
        </div>
      </div>
      {p.tab === 'draft' || p.tab === 'terminal' ? null : p.stamp}
      <div className="min-h-0 flex-1 overflow-hidden">
        <div
          role="tabpanel"
          aria-label="Hasil inject"
          hidden={p.tab !== 'hasil'}
          className="@container h-full min-h-0"
        >
          {/* Sempit = ditumpuk dan digulir bersama; lebar = dua kolom yang menggulir sendiri-sendiri. */}
          <div className="flex h-full min-h-0 flex-col overflow-auto @2xl:flex-row @2xl:overflow-hidden">
            <section
              aria-label="Data perangkat"
              className="shrink-0 @2xl:min-h-0 @2xl:w-1/2 @2xl:overflow-auto @2xl:border-r"
            >
              {p.result}
              {p.data}
            </section>
            <section
              aria-label="Log SSH inject"
              className="h-48 shrink-0 border-t @2xl:h-auto @2xl:min-h-0 @2xl:flex-1 @2xl:border-t-0"
            >
              {p.ssh}
            </section>
          </div>
        </div>
        <div role="tabpanel" aria-label="Log" hidden={p.tab !== 'log'} className="h-full min-h-0">
          {p.log}
        </div>
        <div
          role="tabpanel"
          aria-label="Draft Serial"
          hidden={p.tab !== 'draft'}
          className="h-full min-h-0"
        >
          {p.draft}
        </div>
        {p.terminal ? (
          <div
            role="tabpanel"
            aria-label="Terminal"
            hidden={p.tab !== 'terminal'}
            className="h-full min-h-0"
          >
            {p.terminal}
          </div>
        ) : null}
      </div>
    </div>
  );
}
