// Kontrol ruang kerja yang menumpang di navbar web (lewat HeaderSlot): menu Layout dan tombol palet perintah. Dirender
// di dalam <HeaderSlot>. Pilihan mode ada di form panel kontrol (`mode-switch.tsx`), bukan di sini.

import { Command, LayoutPanelLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { NamedPreset } from '../../lib/layout-prefs';
import type { WorkbenchLayout } from '../../use-workbench-layout';
import type { WorkbenchRange } from './use-workbench-range';

export interface NavControlsProps {
  layout: WorkbenchLayout;
  range: WorkbenchRange;
  onOpenPalette(): void;
  /** "Simpan susunan saat ini…": susunan sudah tersimpan tiap berubah, jadi halaman cukup memberi konfirmasi. */
  onSaveLayout(): void;
}

const PRESET_NAMES: readonly NamedPreset[] = ['Standar', 'Fokus penampil', 'Ringkas'];

/** Tombol ikon bertooltip (rentang small menyembunyikan label teks). */
function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function LayoutMenu({
  layout,
  compact,
  onSaveLayout,
}: Pick<NavControlsProps, 'layout' | 'onSaveLayout'> & { compact: boolean }) {
  const { prefs } = layout;
  const label = `Layout: ${prefs.preset}`;
  const trigger = (
    <Button
      type="button"
      size={compact ? 'icon-sm' : 'sm'}
      variant="outline"
      color="secondary"
      aria-label={label}
    >
      <LayoutPanelLeft aria-hidden />
      {compact ? null : label}
    </Button>
  );
  return (
    <DropdownMenu>
      {compact ? (
        <Tip label={label}>
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        </Tip>
      ) : (
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      )}
      <DropdownMenuContent align="start" className="min-w-60">
        <DropdownMenuRadioGroup
          value={prefs.preset}
          onValueChange={(value) => layout.applyPreset(value as NamedPreset)}
        >
          {PRESET_NAMES.map((name) => (
            <DropdownMenuRadioItem key={name} value={name}>
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        {(
          [
            ['showPanel', 'Panel kontrol', 'Ctrl+Alt+B'],
            ['showBottom', 'Panel bawah', 'Ctrl+J'],
            ['showWeb', 'Panel web', null],
            ['showStatus', 'Bilah status', null],
          ] as const
        ).map(([key, text, hint]) => (
          <DropdownMenuCheckboxItem
            key={key}
            checked={prefs[key]}
            // Tetap terbuka: beberapa bagian biasanya diubah sekaligus.
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) => layout.setFlag(key, checked === true)}
          >
            {text}
            {hint ? <DropdownMenuShortcut>{hint}</DropdownMenuShortcut> : null}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSaveLayout}>Simpan susunan saat ini…</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => layout.reset()}>Atur ulang ke bawaan</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NavControls(p: NavControlsProps) {
  // Rentang small: navbar ringkas, hanya ikon (nama tetap ada di aria-label dan tooltip).
  const compact = p.range === 'small';
  return (
    <div data-slot="workbench-nav-controls" className="flex items-center gap-1.5">
      <span aria-hidden className="mx-1 h-5 w-px bg-border" />
      <LayoutMenu layout={p.layout} compact={compact} onSaveLayout={p.onSaveLayout} />
      <Tip label="Palet perintah (Ctrl+Shift+P)">
        <Button
          type="button"
          size={compact ? 'icon-sm' : 'sm'}
          variant="outline"
          color="secondary"
          aria-label="Palet perintah"
          onClick={p.onOpenPalette}
        >
          <Command aria-hidden />
          {compact ? null : 'Palet'}
        </Button>
      </Tip>
    </div>
  );
}
