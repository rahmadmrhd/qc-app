// Editor ruang kerja Country Lock: Tunggal = penampil saja, Multi = tabel perangkat (kiri) + penampil baris terpilih
// (kanan), berdampingan secara horizontal dan dapat diubah ukurannya (`prefs.sizes.multi`, Task 6). Editor tidak lagi
// punya sub-tab per perangkat (G6/butir 60): Data perangkat dan Riwayat kini di panel bawah (Tugas 7).
//
// Toolbar tipis (tombol "Tampilkan panel kontrol" dan mata panel web, butir 68) DIPINDAHKAN ke `WorkbenchFrame` sendiri
// (fix item 5, putaran perbaikan review): toolbar itu sekarang baris permanen di kolom tengah, DI LUAR region editor
// yang dapat dilipat seluruhnya (`showWeb=false` pada Tunggal), sehingga tombolnya selalu ada untuk membuka kembali
// panel yang terlipat. `EditorArea` di sini hanya merender ISI (tabel/penampil), bukan toolbar.

import type { ReactNode } from 'react';
import { useRef } from 'react';
import type { LayoutChangedMeta, PanelImperativeHandle } from 'react-resizable-panels';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { SIZE_LIMITS } from '../../lib/layout-prefs';

/** Rasio (0.4-0.8) -> persen `ResizablePanel.defaultSize` (satu desimal), fungsi murni agar diuji tanpa tata letak DOM. */
export function tablePercentOf(ratio: number): number {
  return Math.round(ratio * 1000) / 10;
}

export interface EditorAreaProps {
  /** Mode Multi: tabel perangkat tampil berdampingan dengan penampil. Tunggal: hanya penampil. */
  multi: boolean;
  /**
   * Panel web (penampil/tabel) tampil atau tersembunyi. Pada Tunggal, `EditorArea` hanya terpasang bila ini `true`
   * (`WorkbenchFrame` melipat region editor seluruhnya selain itu — lihat `workbench-frame.tsx`). Pada Multi, `false`
   * di sini membuat tabel perangkat mengisi SELURUH lebar editor (fix item 4): TANPA kotak placeholder tempat
   * penampil biasa berada (pelanggaran §5.9 yang diperbaiki), dan tanpa pembatas.
   */
  showWeb: boolean;
  /** Rasio lebar tabel perangkat (0.4-0.8) dari `prefs.sizes.multi`; dipakai hanya saat `multi && showWeb`. */
  multiRatio: number;
  /** Dipanggil saat pengguna menyeret pembatas tabel/penampil (Multi); menyimpan rasio baru ke layout. */
  onMultiRatioChange(ratio: number): void;
  /** Ringkasan baris perangkat yang sedang dipilih (Multi); ditampilkan di atas `web`, hanya bila ada. */
  selected?: ReactNode;
  /** Bar alat di atas tabel perangkat Multi (hanya selebar kolom tabel). */
  toolbar?: ReactNode;
  /** Tabel perangkat Multi; hanya dirender saat `multi`. */
  deviceTable?: ReactNode;
  /** Penampil halaman perangkat (Tunggal) atau penampil baris terpilih (Multi). */
  web: ReactNode;
}

export function EditorArea(p: EditorAreaProps) {
  const tableRef = useRef<PanelImperativeHandle | null>(null);
  const saveSplit = (_layout: unknown, meta: LayoutChangedMeta) => {
    if (meta.isUserInteraction && tableRef.current) {
      p.onMultiRatioChange(tableRef.current.getSize().asPercentage / 100);
    }
  };

  let body: ReactNode;
  if (!p.multi) {
    body = p.web;
  } else if (!p.showWeb) {
    // Fix item 4: TANPA kotak placeholder untuk `web` — tabel mengisi 100% lebar editor, tanpa pembatas.
    body = (
      <div data-slot="workbench-editor-table-full" className="flex h-full min-h-0 w-full flex-col">
        {p.toolbar}
        <div className="min-h-0 flex-1 overflow-auto">{p.deviceTable}</div>
      </div>
    );
  } else {
    const tablePct = tablePercentOf(p.multiRatio);
    const tableMinPct = SIZE_LIMITS.multi.min * 100;
    const tableMaxPct = SIZE_LIMITS.multi.max * 100;
    body = (
      <ResizablePanelGroup orientation="horizontal" onLayoutChanged={saveSplit}>
        <ResizablePanel
          id="editor-table"
          panelRef={tableRef}
          defaultSize={String(tablePct)}
          minSize={String(tableMinPct)}
          maxSize={String(tableMaxPct)}
        >
          <div className="flex h-full min-h-0 min-w-0 flex-col border-r">
            {p.toolbar}
            <div className="min-h-0 flex-1 overflow-auto">{p.deviceTable}</div>
          </div>
        </ResizablePanel>
        <ResizableHandle
          data-slot="workbench-sash"
          aria-label="Ubah lebar tabel perangkat"
          disableDoubleClick
          className="cursor-col-resize bg-border transition-colors hover:bg-primary/60 data-[separator=active]:bg-primary data-[separator=focus]:bg-primary"
        />
        <ResizablePanel
          id="editor-web"
          minSize={String(100 - tableMaxPct)}
          maxSize={String(100 - tableMinPct)}
        >
          <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 overflow-auto">{p.web}</div>
            {/* Di BAWAH penampil: di atasnya ia menggeser bar penampil dari garis bar kolom lain. */}
            {p.selected !== undefined ? (
              <div
                data-slot="workbench-editor-selected"
                className="shrink-0 border-t p-2 text-xs text-muted-foreground"
              >
                {p.selected}
              </div>
            ) : null}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    );
  }

  return (
    <div data-slot="workbench-editor-area" className="flex h-full min-h-0 min-w-0 flex-col">
      <div data-slot="workbench-editor-body" className="min-h-0 flex-1">
        {body}
      </div>
    </div>
  );
}
