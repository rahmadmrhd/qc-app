// Kerangka daerah ruang kerja Country Lock: panel kontrol (kiri), kolom tengah [editor | panel bawah], bilah status.
// Ukuran daerah dapat diubah (react-resizable-panels) dan diingat lewat `useWorkbenchLayout`; panel disembunyikan
// menurut bendera layout. Pada rentang lebar < 1100 px panel kontrol melayang di atas editor dengan penutup latar.
// Isi daerah disuplai halaman; kerangka tidak tahu apa pun soal inject, penampil, atau jembatan.

import { cn } from 'cn';
import { Globe, PanelLeftOpen } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import type { LayoutChangedMeta, PanelImperativeHandle } from 'react-resizable-panels';
import { Button } from '@/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { DEFAULT_LAYOUT, SIZE_LIMITS } from '../../lib/layout-prefs';
import type { useWorkbenchLayout } from '../../use-workbench-layout';
import { PANEL_BAR_CLASS } from './bar';
import { useWorkbenchRange, type WorkbenchRange } from './use-workbench-range';

/** Tinggi maksimal panel bawah pada rentang `small` (px). */
const BOTTOM_SMALL_MAX = 150;

/** Tombol ikon bertooltip, nama aksesibel mengikuti `showWeb`. Satu ikon "web" tetap (bukan ganti mata/mata-coret):
 *  keadaan tampil/sembunyi dibedakan lewat `variant`/`aria-pressed`, bukan bentuk ikon (butir revisi 2026-12-10). */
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
          <Globe aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Toolbar tipis PERMANEN kolom tengah (butir 68, fix item 5 putaran perbaikan review): dirender di luar region
 * editor yang dapat dilipat seluruhnya (Tunggal, `showWeb=false`), jadi "Tampilkan panel kontrol" dan tombol mata
 * selalu dapat diklik untuk mengembalikan panel yang terlipat, apa pun kombinasi `showWeb`/`showBottom` saat ini.
 */
function CenterToolbar(p: {
  showPanelButton: boolean;
  onShowPanel(): void;
  showWeb: boolean;
  onToggleWeb(): void;
  actions?: ReactNode;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Editor"
      data-slot="workbench-editor-toolbar"
      className={cn(PANEL_BAR_CLASS, 'bg-muted/40 px-2')}
    >
      {p.showPanelButton ? (
        <Button type="button" size="sm" variant="outline" color="secondary" onClick={p.onShowPanel}>
          <PanelLeftOpen aria-hidden />
          Tampilkan panel kontrol
        </Button>
      ) : null}
      {p.actions}
      <span className="flex-1" />
      <ToggleWebButton showWeb={p.showWeb} onToggleWeb={p.onToggleWeb} />
    </div>
  );
}

export interface WorkbenchFrameProps {
  layout: ReturnType<typeof useWorkbenchLayout>;
  /** Rentang non-`wide`: panel kontrol melayang dan hanya tampil bila `true`. */
  panelOpenMobile: boolean;
  onPanelOpenMobileChange(open: boolean): void;
  controls: ReactNode;
  /** Fungsi = Multi: bar alat diserahkan ke editor agar hanya selebar kolom tabel (kecuali rentang `small`). */
  editor: ReactNode | ((toolbar: ReactNode) => ReactNode);
  bottom: ReactNode;
  status: ReactNode;
  multi: boolean;
  /**
   * Panel web (penampil/tabel) di kolom tengah. Pada Tunggal, `false` melipat region editor sepenuhnya (bukan
   * disembunyikan lewat kelas) dan panel bawah mengisi penuh; bila panel bawah juga `false`, `editorEmpty`
   * dirender. Pada Multi, bendera ini diteruskan ke `editor` oleh halaman sendiri (lewat prop drilling) — kerangka
   * tidak menyembunyikan apa pun di Multi (dilipat di dalam editor sendiri, lihat Task 6).
   */
  showWeb: boolean;
  /** Dirender menggantikan editor+panel bawah pada Tunggal saat `showWeb` dan `showBottom` sama-sama `false`. */
  editorEmpty?: ReactNode;
  /**
   * Hanya dipakai pada rentang `small` + `multi` DAN `showWeb=true`: isi tab "Perangkat" (tabel perangkat) di
   * samping `editor` ("Penampil"). Bila `showWeb=false`, tab "Penampil" tak dirender sama sekali (fix item 4,
   * spek §5.8) dan `editorLeft` mengisi 100% sendirian, tanpa tablist. Pada rentang lain halaman memasang tabel
   * di dalam `editor` sendiri dan tidak mengirim ini.
   */
  editorLeft?: ReactNode;
  /** `true` selama pembatas diseret; halaman memakainya untuk menyembunyikan penampil (tampilan asli menelan tetikus). */
  onDraggingChange(dragging: boolean): void;
  /** Menimpa rentang hasil ukur (tes dan halaman yang sudah mengukurnya). */
  range?: WorkbenchRange;
  /**
   * Toolbar permanen kolom tengah (fix item 5, butir 68): "Tampilkan panel kontrol" muncul bila panel kontrol
   * sedang tersembunyi/terlipat (rentang wide ATAU melayang tertutup — halaman yang menghitungnya).
   */
  showPanelButton: boolean;
  onShowPanel(): void;
  /** Tombol batch Multi di sisi kiri bar alat. */
  toolbarActions?: ReactNode;
  /** Jalur toggle `showWeb` dari toolbar (selain menu Layout dan palet perintah). */
  onToggleWeb(): void;
  /** Panel Kamera OCR di area tengah, berdampingan dengan panel web dan tetap tampil walau `showWeb=false`. */
  ocr?: ReactNode;
}

/**
 * Pustaka panel tidak punya callback seret. Pembatas yang sedang diseret menandai dirinya `data-separator="active"`;
 * pengamat atribut ini melaporkan mulai/selesai seret tanpa bergantung pada letak penanganan peristiwa pustaka.
 */
function useSashDragging(
  rootRef: RefObject<HTMLElement | null>,
  onDraggingChange: (dragging: boolean) => void,
): void {
  const callback = useRef(onDraggingChange);
  callback.current = onDraggingChange;
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let dragging = false;
    const sync = () => {
      const active = root.querySelector('[data-separator="active"]') !== null;
      if (active === dragging) return;
      dragging = active;
      callback.current(active);
    };
    const observer = new MutationObserver(sync);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-separator'],
      subtree: true,
      childList: true,
    });
    return () => {
      observer.disconnect();
      // Dilepas saat seret berlangsung (mis. panel dibuang): jangan biarkan penampil tersembunyi selamanya.
      if (dragging) callback.current(false);
    };
  }, [rootRef]);
}

function Sash({
  label,
  orientation,
  onReset,
}: {
  label: string;
  orientation: 'vertical' | 'horizontal';
  onReset: () => void;
}) {
  return (
    <ResizableHandle
      data-slot="workbench-sash"
      aria-label={label}
      title={label}
      disableDoubleClick
      onDoubleClick={onReset}
      className={cn(
        'bg-border transition-colors hover:bg-primary/60 data-[separator=active]:bg-primary data-[separator=focus]:bg-primary',
        orientation === 'vertical' ? 'cursor-col-resize' : 'cursor-row-resize',
      )}
    />
  );
}

export function WorkbenchFrame(p: WorkbenchFrameProps) {
  const { layout, onPanelOpenMobileChange } = p;
  const { prefs } = layout;
  const rootRef = useRef<HTMLDivElement>(null);
  const measured = useWorkbenchRange(rootRef);
  const range = p.range ?? measured;
  const wide = range === 'wide';
  const small = range === 'small';
  useSashDragging(rootRef, p.onDraggingChange);

  const [smallTab, setSmallTab] = useState<'perangkat' | 'penampil'>('perangkat');
  const showFloating = !wide && p.panelOpenMobile;
  useEffect(() => {
    if (!showFloating) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onPanelOpenMobileChange(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showFloating, onPanelOpenMobileChange]);

  // Ukuran dari seretan/keyboard pengguna disimpan setelah dilepas (isUserInteraction), dalam piksel.
  const panelRef = useRef<PanelImperativeHandle | null>(null);
  const bottomRef = useRef<PanelImperativeHandle | null>(null);
  const savePanel = (_layout: unknown, meta: LayoutChangedMeta) => {
    if (meta.isUserInteraction && panelRef.current) {
      layout.setSizes({ panel: panelRef.current.getSize().inPixels });
    }
  };
  const bottomMax = small ? BOTTOM_SMALL_MAX : SIZE_LIMITS.bottom.max;
  const saveBottom = (_layout: unknown, meta: LayoutChangedMeta) => {
    if (meta.isUserInteraction && bottomRef.current) {
      layout.setSizes({ bottom: bottomRef.current.getSize().inPixels });
    }
  };
  // Klik dua kali pembatas = ukuran bawaan (pustaka mengembalikan ke ukuran awal sesi; yang dimaksud bawaan layout).
  const resetPanel = () => {
    panelRef.current?.resize(DEFAULT_LAYOUT.sizes.panel);
    layout.setSizes({ panel: DEFAULT_LAYOUT.sizes.panel });
  };
  const ocrRef = useRef<PanelImperativeHandle | null>(null);
  const resetOcr = () => ocrRef.current?.resize('34%');
  const resetBottom = () => {
    bottomRef.current?.resize(Math.min(DEFAULT_LAYOUT.sizes.bottom, bottomMax));
    layout.setSizes({ bottom: DEFAULT_LAYOUT.sizes.bottom });
  };

  const toolbar = (
    <CenterToolbar
      actions={p.toolbarActions}
      showPanelButton={p.showPanelButton}
      onShowPanel={p.onShowPanel}
      showWeb={p.showWeb}
      onToggleWeb={p.onToggleWeb}
    />
  );
  const toolbarInEditor = p.multi && !small && typeof p.editor === 'function';
  const editorNode =
    typeof p.editor === 'function' ? p.editor(toolbarInEditor ? toolbar : null) : p.editor;

  // Rentang small + Multi: tabel perangkat dan penampil bergantian sebagai tab; keduanya tetap terpasang. Fix item 4
  // (spek §5.8): bila panel web disembunyikan (`showWeb=false`), tab "Penampil" tak dirender sama sekali — tanpa
  // tablist, `editorLeft` (tabel) mengisi 100% sendirian, sama dengan Multi di rentang lebih luas.
  const editorArea =
    small && p.multi && p.editorLeft !== undefined ? (
      p.showWeb ? (
        <div className="flex h-full min-h-0 flex-col">
          <div
            role="tablist"
            aria-label="Isi editor"
            className="flex shrink-0 border-b bg-muted/40 text-sm"
          >
            {(
              [
                ['perangkat', 'Perangkat'],
                ['penampil', 'Penampil'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={smallTab === id}
                onClick={() => setSmallTab(id)}
                className={cn(
                  'border-b-2 px-3 py-1.5',
                  smallTab === id
                    ? 'border-primary font-medium text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className={cn('min-h-0 flex-1 overflow-auto', smallTab !== 'perangkat' && 'hidden')}>
            {p.editorLeft}
          </div>
          <div className={cn('min-h-0 flex-1', smallTab !== 'penampil' && 'hidden')}>
            {editorNode}
          </div>
        </div>
      ) : (
        <div className="h-full min-h-0 flex-1 overflow-auto">{p.editorLeft}</div>
      )
    ) : (
      editorNode
    );

  // Pada Tunggal, `showWeb=false` melipat region editor sepenuhnya (kecuali bila panel Kamera OCR menyala).
  // Pada Multi, region editor selalu ada di kerangka ini (dilipat di dalam editor sendiri, Task 6).
  const showMainEditor = p.multi || p.showWeb;
  const showEditorRegion = showMainEditor || p.ocr !== undefined;
  const bothHidden = !showEditorRegion && !prefs.showBottom;

  // Panel OCR tetap di posisi pohon yang sama saat panel web dibuka/ditutup, agar kamera dan model tak dimuat ulang.
  const editorWithOcr =
    p.ocr === undefined ? (
      editorArea
    ) : (
      <ResizablePanelGroup orientation="horizontal">
        {showMainEditor ? (
          <ResizablePanel id="wb-editor-main" minSize="30">
            <div className="h-full min-h-0 min-w-0 overflow-hidden">{editorArea}</div>
          </ResizablePanel>
        ) : null}
        {showMainEditor ? (
          <Sash label="Ubah lebar panel kamera OCR" orientation="vertical" onReset={resetOcr} />
        ) : null}
        <ResizablePanel
          id="wb-editor-ocr"
          panelRef={ocrRef}
          defaultSize="34"
          minSize="22"
          maxSize={showMainEditor ? '60' : '100'}
        >
          <div
            data-slot="workbench-ocr"
            className={cn('h-full min-h-0 min-w-0 overflow-hidden', showMainEditor && 'border-l')}
          >
            {p.ocr}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    );

  let center: ReactNode;
  if (bothHidden) {
    center = p.editorEmpty;
  } else if (!showEditorRegion) {
    // Editor terlipat, panel bawah tersisa sendirian: tanpa pembatas, mengisi 100% secara alami (satu-satunya
    // region dalam grup, bukan ukuran tetap yang disembunyikan di baliknya).
    center = (
      <ResizablePanelGroup orientation="vertical">
        <ResizablePanel id="wb-bottom" minSize={0}>
          <div data-slot="workbench-bottom" className="h-full min-h-0 min-w-0 overflow-hidden">
            {p.bottom}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    );
  } else {
    center = (
      <ResizablePanelGroup orientation="vertical" onLayoutChanged={saveBottom}>
        <ResizablePanel id="wb-editor" minSize={0}>
          <div data-slot="workbench-editor" className="h-full min-h-0 min-w-0 overflow-hidden">
            {editorWithOcr}
          </div>
        </ResizablePanel>
        {prefs.showBottom ? (
          <>
            <Sash label="Ubah tinggi panel bawah" orientation="horizontal" onReset={resetBottom} />
            <ResizablePanel
              id="wb-bottom"
              panelRef={bottomRef}
              defaultSize={Math.min(prefs.sizes.bottom, bottomMax)}
              minSize={SIZE_LIMITS.bottom.min}
              maxSize={bottomMax}
              groupResizeBehavior="preserve-pixel-size"
            >
              <div data-slot="workbench-bottom" className="h-full min-h-0 min-w-0 overflow-hidden">
                {p.bottom}
              </div>
            </ResizablePanel>
          </>
        ) : null}
      </ResizablePanelGroup>
    );
  }

  return (
    <div
      ref={rootRef}
      data-slot="workbench"
      data-range={range}
      className="relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background text-foreground"
    >
      <div className="relative min-h-0 flex-1">
        {/* Grup horizontal selalu ada (hanya panel kontrol yang keluar-masuk) supaya editor tak terpasang ulang
            saat rentang berganti. */}
        <ResizablePanelGroup orientation="horizontal" onLayoutChanged={savePanel}>
          {wide && prefs.showPanel ? (
            <>
              <ResizablePanel
                id="wb-panel"
                panelRef={panelRef}
                defaultSize={prefs.sizes.panel}
                minSize={SIZE_LIMITS.panel.min}
                maxSize={SIZE_LIMITS.panel.max}
                groupResizeBehavior="preserve-pixel-size"
              >
                <div
                  data-slot="workbench-panel"
                  className="h-full min-h-0 min-w-0 overflow-hidden border-r bg-card"
                >
                  {p.controls}
                </div>
              </ResizablePanel>
              <Sash label="Ubah lebar panel kontrol" orientation="vertical" onReset={resetPanel} />
            </>
          ) : null}
          <ResizablePanel id="wb-center" minSize={0}>
            <div
              data-slot="workbench-center"
              className="relative flex h-full min-h-0 min-w-0 flex-col"
            >
              {/* Baris permanen (fix item 5, butir 68): DI LUAR `center` (yang dapat melipat seluruhnya saat
                  Tunggal + `showWeb=false`), jadi tombolnya selalu ada untuk mengembalikan panel yang terlipat. */}
              {toolbarInEditor ? null : toolbar}
              <div className="relative min-h-0 flex-1">{center}</div>
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
        {showFloating ? (
          <>
            <button
              type="button"
              data-slot="workbench-scrim"
              aria-label="Tutup panel kontrol"
              tabIndex={-1}
              onClick={() => onPanelOpenMobileChange(false)}
              className="absolute inset-0 z-20 cursor-default bg-background/60"
            />
            <div
              data-slot="workbench-panel"
              data-floating=""
              style={{ width: prefs.sizes.panel }}
              className="absolute inset-y-0 left-0 z-30 max-w-[90%] overflow-hidden border-r bg-card shadow-xl"
            >
              {p.controls}
            </div>
          </>
        ) : null}
      </div>
      {prefs.showStatus ? (
        <div data-slot="workbench-status" className="shrink-0 border-t bg-muted/40">
          {p.status}
        </div>
      ) : null}
    </div>
  );
}
