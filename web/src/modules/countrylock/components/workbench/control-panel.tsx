// Panel kontrol ruang kerja Country Lock (Task 5, spek §5.4): bagian berlabel yang dapat dilipat (`ControlSection`,
// dipakai juga `CredentialSection`), dan footer (Inject/Inject All + Auto Inject) SELALU terlihat di dasar panel, di
// luar area gulir. Pelipatan panel itu sendiri (`showWeb`-nya setara untuk Panel kontrol, dikelola Task 14/9 di
// tempat lain) bukan tanggung jawab komponen ini: `onHide` hanya memberi tahu pemanggil.
// Revisi 2026-12-10 (disetujui pemilik produk): kartu "Koneksi" (Jaringan komputer/Router jump) DIHAPUS dari panel
// ini — statusnya kini di bilah status (lihat `status-bar.tsx`, `country-lock-page.tsx`), sesuai mockup final
// (Prototipe2, catatan "REVISI 2": "Panel Koneksi dihapus; status ada di bilah status"). `ControlSection` juga
// tidak lagi dibungkus kotak bulat (`rounded-lg border`): rata seperti mockup, hanya garis pembatas di atas tiap
// bagian (`.sec{border-top:1px solid var(--ln)}`).

import { cn } from 'cn';
import { ChevronDown, PanelLeftClose } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PANEL_BAR_CLASS } from './bar';

export interface ControlSectionProps {
  id: string;
  title: string;
  open: boolean;
  onToggle(): void;
  badge?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  /** Isi tetap terpasang (hanya disembunyikan) saat dilipat. */
  keepMounted?: boolean;
}

/** Bagian berlabel yang dapat dilipat: tombol judul (Radix `Collapsible`, `aria-expanded` otomatis) + badge opsional
 *  di dalamnya, `action` opsional di luar tombol (mis. "Tambah") agar tak bersarang dua elemen interaktif. */
export function ControlSection({
  id,
  title,
  open,
  onToggle,
  badge,
  action,
  keepMounted,
  children,
}: ControlSectionProps) {
  const panelId = `${id}-panel`;
  return (
    <Collapsible
      open={open}
      onOpenChange={() => onToggle()}
      className="border-t pt-3 first:border-t-0 first:pt-0"
    >
      <div className="flex items-center justify-between gap-2">
        <CollapsibleTrigger
          id={id}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronDown
            aria-hidden
            className={cn('size-4 shrink-0 transition-transform', !open && '-rotate-90')}
          />
          {/* Uppercase/tracking hanya pada judul (mockup `.sec>.st`), bukan `badge` di sampingnya: badge berupa
              angka ("3 antrean") tak perlu—dan tak enak dibaca—dalam huruf besar semua. */}
          <span className="min-w-0 truncate text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {title}
          </span>
          {badge}
        </CollapsibleTrigger>
        {action}
      </div>
      <CollapsibleContent
        id={panelId}
        className="pt-3 data-[state=closed]:hidden"
        {...(keepMounted ? { forceMount: true } : {})}
      >
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

export interface ControlPanelProps {
  sections: {
    /** Perangkat target (Tunggal) atau Konfigurasi batch (Multi); dibungkus `ControlSection` di sini lewat `targetTitle`. */
    target: ReactNode;
    targetTitle: string;
    /** Sudah berupa bagian lengkap (biasanya `<CredentialSection open onToggle .../>`, yang membawa `open`/`onToggle`-nya
     *  sendiri): dirender apa adanya, tanpa dibungkus `ControlSection` kedua kalinya. */
    credentials: ReactNode;
  };
  /** Tombol utama Inject/Inject All + Cancel All, dan kotak centang Auto Inject; selalu terlihat, di luar area gulir. */
  footer: ReactNode;
  onHide(): void;
}

/** Panel kontrol: Perangkat target/Konfigurasi batch (dapat dilipat), Kredensial (dapat dilipat, bagian
 *  sendiri), lalu footer yang selalu terlihat. */
export function ControlPanel({ sections, footer, onHide }: ControlPanelProps) {
  const [targetOpen, setTargetOpen] = useState(true);
  return (
    <div data-slot="workbench-control-panel" className="flex h-full min-h-0 flex-col">
      <div data-slot="workbench-bar" className={cn(PANEL_BAR_CLASS, 'justify-between')}>
        <span className="text-sm font-medium">Panel kontrol</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              color="secondary"
              aria-label="Sembunyikan panel kontrol"
              onClick={onHide}
            >
              <PanelLeftClose aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Sembunyikan panel kontrol</TooltipContent>
        </Tooltip>
      </div>
      <div data-scroll-top="" className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <ControlSection
          id="control-panel-target"
          title={sections.targetTitle}
          open={targetOpen}
          onToggle={() => setTargetOpen((prev) => !prev)}
          // Form Multi menaruh Auto Inject dan Mulai di footer: melipat bagian ini tak boleh melepasnya.
          keepMounted
        >
          {sections.target}
        </ControlSection>
        {sections.credentials}
      </div>
      <div className="shrink-0 border-t p-3">{footer}</div>
    </div>
  );
}
