// Panel kontrol ruang kerja Country Lock (Task 5, spek §5.4): bagian berlabel yang dapat dilipat (`ControlSection`,
// dipakai juga `CredentialSection`), kartu Koneksi tetap (tanpa lipatan), dan footer (Inject/Inject All + Auto Inject)
// SELALU terlihat di dasar panel, di luar area gulir. Pelipatan panel itu sendiri (`showWeb`-nya setara untuk Panel
// kontrol, dikelola Task 14/9 di tempat lain) bukan tanggung jawab komponen ini: `onHide` hanya memberi tahu pemanggil.

import { cn } from 'cn';
import { ChevronDown, PanelLeftClose } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export interface ControlSectionProps {
  id: string;
  title: string;
  open: boolean;
  onToggle(): void;
  badge?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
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
  children,
}: ControlSectionProps) {
  const panelId = `${id}-panel`;
  return (
    <Collapsible open={open} onOpenChange={() => onToggle()} className="rounded-lg border">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <CollapsibleTrigger
          id={id}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium"
        >
          <ChevronDown
            aria-hidden
            className={cn('size-4 shrink-0 transition-transform', !open && '-rotate-90')}
          />
          <span className="truncate">{title}</span>
          {badge}
        </CollapsibleTrigger>
        {action}
      </div>
      <CollapsibleContent id={panelId} className="border-t px-3 py-3">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

export interface ControlPanelProps {
  sections: {
    connection: ReactNode;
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

/** Panel kontrol: Koneksi (tetap), Perangkat target/Konfigurasi batch (dapat dilipat), Kredensial tambahan (dapat
 *  dilipat, bagian sendiri), lalu footer yang selalu terlihat. */
export function ControlPanel({ sections, footer, onHide }: ControlPanelProps) {
  const [targetOpen, setTargetOpen] = useState(true);
  return (
    <div data-slot="workbench-control-panel" className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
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
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {sections.connection}
        <ControlSection
          id="control-panel-target"
          title={sections.targetTitle}
          open={targetOpen}
          onToggle={() => setTargetOpen((prev) => !prev)}
        >
          {sections.target}
        </ControlSection>
        {sections.credentials}
      </div>
      <div className="shrink-0 border-t p-3">{footer}</div>
    </div>
  );
}
