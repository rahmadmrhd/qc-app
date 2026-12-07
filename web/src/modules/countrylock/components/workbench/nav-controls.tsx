// Kontrol ruang kerja yang menumpang di navbar web (lewat HeaderSlot): tombol ganda mode Tunggal | Multi, menu Layout,
// dan tombol palet perintah. Dirender di dalam <HeaderSlot>. Menu Layout tidak pernah mengganti mode (butir 52).

import { Command, Cpu, Layers, LayoutPanelLeft } from 'lucide-react';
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
  mode: 'single' | 'multi';
  onModeChange(mode: 'single' | 'multi'): void;
  /** Inject sedang berjalan: mode tidak boleh diganti. */
  modeLocked: boolean;
  lockedMessage: string;
  layout: WorkbenchLayout;
  range: WorkbenchRange;
  onOpenPalette(): void;
  /** "Simpan susunan saat ini…": susunan sudah tersimpan tiap berubah, jadi halaman cukup memberi konfirmasi. */
  onSaveLayout(): void;
  notify(message: string): void;
  /**
   * Mode Multi tersedia di jembatan ini (Task 9: `bridge.version >= MULTI_BRIDGE_VERSION`, sama dengan
   * `useMulti().supported`). Bawaan `true` supaya pemanggil lama/tes yang tidak mengisinya tidak berubah perilaku.
   * `false` menyembunyikan tombol "Multi" dari saklar mode sama sekali (bukan menampilkannya nonaktif) — jembatan
   * lama memang tak punya mesin Multi untuk dijalankan.
   */
  multiAvailable?: boolean;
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

function ModeSwitch({
  mode,
  onModeChange,
  modeLocked,
  lockedMessage,
  notify,
  compact,
  multiAvailable,
}: Pick<NavControlsProps, 'mode' | 'onModeChange' | 'modeLocked' | 'lockedMessage' | 'notify'> & {
  compact: boolean;
  multiAvailable: boolean;
}) {
  const options = (
    [
      { id: 'single', label: 'Tunggal', icon: <Cpu aria-hidden /> },
      { id: 'multi', label: 'Multi', icon: <Layers aria-hidden /> },
    ] as const
  ).filter((option) => multiAvailable || option.id !== 'multi');
  return (
    <fieldset
      aria-label="Mode inject"
      data-slot="workbench-mode-switch"
      className="m-0 inline-flex min-w-0 items-center rounded-lg border p-0.5"
    >
      {options.map((option) => {
        const pressed = mode === option.id;
        const button = (
          <Button
            key={option.id}
            type="button"
            size={compact ? 'icon-sm' : 'sm'}
            variant={pressed ? 'soft' : 'ghost'}
            color={pressed ? 'primary' : 'secondary'}
            aria-pressed={pressed}
            aria-label={option.label}
            onClick={() => {
              if (pressed) return;
              if (modeLocked) {
                notify(lockedMessage);
                return;
              }
              onModeChange(option.id);
            }}
          >
            {option.icon}
            {compact ? null : option.label}
          </Button>
        );
        return compact ? (
          <Tip key={option.id} label={option.label}>
            {button}
          </Tip>
        ) : (
          button
        );
      })}
    </fieldset>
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
      <ModeSwitch
        mode={p.mode}
        onModeChange={p.onModeChange}
        modeLocked={p.modeLocked}
        lockedMessage={p.lockedMessage}
        notify={p.notify}
        compact={compact}
        multiAvailable={p.multiAvailable ?? true}
      />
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
