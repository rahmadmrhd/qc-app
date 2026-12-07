// Editor ruang kerja Country Lock: toolbar tipis permanen (butir 68) di atas isi, lalu Tunggal = penampil saja, Multi =
// tabel perangkat (kiri) + penampil baris terpilih (kanan), berdampingan secara horizontal. Editor tidak lagi punya
// sub-tab per perangkat (G6/butir 60): Data perangkat dan Riwayat kini di panel bawah (Tugas 7).

import { Eye, EyeOff, PanelLeftOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export interface EditorAreaProps {
  /** Mode Multi: tabel perangkat tampil berdampingan dengan penampil. Tunggal: hanya penampil. */
  multi: boolean;
  /** Panel kontrol sedang tersembunyi: tombol "Tampilkan panel kontrol" muncul di ujung kiri toolbar. */
  showPanelButton: boolean;
  onShowPanel(): void;
  /** Panel web (`showWeb`) tampil atau tersembunyi; mengendalikan judul dan `aria-pressed` tombol mata. */
  showWeb: boolean;
  /** Jalur toggle ketiga untuk `showWeb` (selain menu Layout dan palet perintah). */
  onToggleWeb(): void;
  /** Ringkasan baris perangkat yang sedang dipilih (Multi); ditampilkan di atas `web`, hanya bila ada. */
  selected?: ReactNode;
  /** Tabel perangkat Multi; hanya dirender saat `multi`. */
  deviceTable?: ReactNode;
  /** Penampil halaman perangkat (Tunggal) atau penampil baris terpilih (Multi). */
  web: ReactNode;
}

/** Tombol ikon bertooltip, nama aksesibel mengikuti `showWeb`. */
function ToggleWebButton({ showWeb, onToggleWeb }: { showWeb: boolean; onToggleWeb: () => void }) {
  const label = showWeb ? 'Sembunyikan panel web' : 'Tampilkan panel web';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant={showWeb ? 'soft' : 'ghost'}
          color="secondary"
          aria-pressed={showWeb}
          aria-label={label}
          onClick={onToggleWeb}
        >
          {showWeb ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function EditorArea(p: EditorAreaProps) {
  return (
    <div data-slot="workbench-editor-area" className="flex h-full min-h-0 min-w-0 flex-col">
      <div
        role="toolbar"
        aria-label="Editor"
        data-slot="workbench-editor-toolbar"
        className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-2 py-1"
      >
        {p.showPanelButton ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="secondary"
            onClick={p.onShowPanel}
          >
            <PanelLeftOpen aria-hidden />
            Tampilkan panel kontrol
          </Button>
        ) : null}
        <span className="flex-1" />
        <ToggleWebButton showWeb={p.showWeb} onToggleWeb={p.onToggleWeb} />
      </div>
      <div data-slot="workbench-editor-body" className="min-h-0 flex-1">
        {p.multi ? (
          <div className="flex h-full min-h-0 w-full">
            <div className="min-h-0 min-w-0 flex-[0.42] overflow-auto border-r">
              {p.deviceTable}
            </div>
            <div className="flex min-h-0 min-w-0 flex-[0.58] flex-col overflow-hidden">
              {p.selected !== undefined ? (
                <div
                  data-slot="workbench-editor-selected"
                  className="shrink-0 border-b p-2 text-xs text-muted-foreground"
                >
                  {p.selected}
                </div>
              ) : null}
              <div className="min-h-0 flex-1 overflow-auto">{p.web}</div>
            </div>
          </div>
        ) : (
          p.web
        )}
      </div>
    </div>
  );
}
