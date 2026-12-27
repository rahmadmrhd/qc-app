import type { PhotoRotation } from '@shared/contract';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Expand,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Shrink,
  X,
} from 'lucide-react';
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import {
  angleDelta,
  rotatedDimensions,
  rotatedImageStyle,
  snapRotation,
  swipeStep,
  turn,
} from './rotation';
import { useZoomPan } from './use-zoom-pan';

/** Gambar siap tampil. `url: null` = belum ada (memuat) atau tak tersedia. */
export interface ViewerImage {
  url: string | null;
  isLoading: boolean;
  mime?: string;
}

/** Asal gambar: URL langsung (cookie/bertoken) ATAU pemuat async (blob) milik modul pemanggil. */
export interface ViewerSource {
  src?: string;
  load?: (render: (image: ViewerImage) => ReactNode) => ReactNode;
}

export interface ViewerItem extends ViewerSource {
  key: string;
  title: string;
  alt?: string;
  /** Berkas asli untuk "Unduh"; bawaan = `src`/URL hasil muat; `null` = tanpa unduh (pratinjau hasil gambar sendiri). */
  downloadUrl?: string | null;
  filename?: string;
  referrerPolicy?: 'no-referrer';
  /** 100% = selebar wadah (bergulir ke bawah), bukan seluruh gambar pas layar; untuk lembar panjang. */
  fit?: 'width';
  width?: number;
  height?: number;
  /** Rotasi tersimpan; `overlay` berkoordinat pada bingkai SESUDAH rotasi ini. */
  rotation?: PhotoRotation;
  overlay?: ReactNode;
  badges?: ReactNode;
  /** Kontrol tambahan di bawah judul (mis. versi foto). */
  extra?: ReactNode;
  aside?: ReactNode;
}

export interface ImageViewerProps {
  items: readonly ViewerItem[];
  /** `null` atau kunci yang tak ada di `items` = tertutup. */
  activeKey: string | null;
  onActiveKeyChange: (key: string | null) => void;
  description?: string;
  layoutTestId?: string;
  viewportTestId?: string;
}

/** Satu penampil gambar untuk semua pratinjau foto: zoom, putar, geser antar gambar, layar penuh, unduh. */
export function ImageViewer(props: ImageViewerProps) {
  const index = props.items.findIndex((item) => item.key === props.activeKey);
  const item = props.items[index];
  if (!item) return null;
  return <Viewer {...props} item={item} index={index} />;
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function downloadName(item: ViewerItem, mime: string | undefined, index: number): string {
  // URL bertoken tanpa MIME: nama netral, ekstensinya ditambahkan peramban dari Content-Type.
  const name = item.filename ?? (mime ? item.title : `foto-${index + 1}`);
  if (name === '' || /\.\w{2,4}$/.test(name)) return name;
  return `${name}${EXTENSIONS[mime ?? ''] ?? ''}`;
}

function withImage(source: ViewerSource, render: (image: ViewerImage) => ReactNode): ReactNode {
  return source.load ? source.load(render) : render({ url: source.src ?? null, isLoading: false });
}

function Viewer({
  items,
  item,
  index,
  onActiveKeyChange,
  description = 'Penampil gambar: perbesar, putar, geser antar gambar, dan unduh.',
  layoutTestId,
  viewportTestId,
}: ImageViewerProps & { item: ViewerItem; index: number }) {
  // Ganti gambar atau versi = zoom, putaran, dan dimensi kembali ke awal.
  const resetKey = `${item.key}|${item.src ?? ''}`;
  const [turned, setTurned] = useState<{ key: string; value: PhotoRotation }>({
    key: resetKey,
    value: 0,
  });
  const rotation = turned.key === resetKey ? turned.value : 0;
  const rotate = (delta: number) => setTurned({ key: resetKey, value: turn(rotation, delta) });

  const [natural, setNatural] = useState<{ key: string; width: number; height: number } | null>(
    null,
  );
  const size =
    natural?.key === resetKey
      ? natural
      : item.width && item.height
        ? { width: item.width, height: item.height }
        : null;
  const saved = item.rotation ?? 0;
  // Bingkai = gambar sesudah rotasi tersimpan (tempat penanda); putaran pengguna memutar bingkai itu utuh.
  const base = size ?? { width: 4, height: 3 };
  const frame = rotatedDimensions(base.width, base.height, saved);
  const shown = rotatedDimensions(frame.width, frame.height, rotation);

  const zoomPan = useZoomPan({
    aspectRatio: item.fit === 'width' ? Number.POSITIVE_INFINITY : shown.width / shown.height,
    resetKey,
    doubleClickZoom: true,
  });

  const go = (step: number) => {
    const next = step === 0 ? undefined : items[index + step];
    if (next) onActiveKeyChange(next.key);
  };
  const reset = () => {
    zoomPan.resetZoom();
    setTurned({ key: resetKey, value: 0 });
  };

  const swipe = useRef<{ id: number; x: number; y: number } | null>(null);
  const viewportProps = {
    ...zoomPan.viewportProps,
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      zoomPan.viewportProps.onPointerDown(event);
      // Hanya satu penunjuk, hanya pada zoom pas (saat diperbesar, tarikan = menggeser gambar).
      const secondary = event.pointerType === 'mouse' && event.button !== 0;
      swipe.current =
        !secondary &&
        zoomPan.isFit &&
        !swipe.current &&
        !(event.target as HTMLElement).closest('[data-marker]')
          ? { id: event.pointerId, x: event.clientX, y: event.clientY }
          : null;
    },
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
      zoomPan.viewportProps.onPointerUp(event);
      const start = swipe.current;
      swipe.current = null;
      if (start?.id !== event.pointerId) return;
      go(swipeStep(event.clientX - start.x, event.clientY - start.y));
    },
    onPointerCancel: (event: PointerEvent<HTMLDivElement>) => {
      zoomPan.viewportProps.onPointerCancel(event);
      swipe.current = null;
    },
  };

  // Putar dua jari: dibulatkan ke 90° saat jari diangkat.
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const rotateRef = useRef(rotate);
  rotateRef.current = rotate;
  useEffect(() => {
    if (!viewport) return;
    let start: number | null = null;
    let delta = 0;
    const angle = (touches: TouchList) => {
      const [a, b] = [touches[0], touches[1]];
      if (touches.length !== 2 || !a || !b) return null;
      return (Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) * 180) / Math.PI;
    };
    const onStart = (event: TouchEvent) => {
      start = angle(event.touches);
      delta = 0;
      if (start !== null) swipe.current = null;
    };
    const onMove = (event: TouchEvent) => {
      const now = angle(event.touches);
      if (start !== null && now !== null) delta = angleDelta(start, now);
    };
    const onEnd = (event: TouchEvent) => {
      if (start === null || event.touches.length >= 2) return;
      start = null;
      const snapped = event.type === 'touchcancel' ? 0 : snapRotation(delta);
      if (snapped !== 0) rotateRef.current(snapped);
    };
    viewport.addEventListener('touchstart', onStart, { passive: true });
    viewport.addEventListener('touchmove', onMove, { passive: true });
    viewport.addEventListener('touchend', onEnd);
    viewport.addEventListener('touchcancel', onEnd);
    return () => {
      viewport.removeEventListener('touchstart', onStart);
      viewport.removeEventListener('touchmove', onMove);
      viewport.removeEventListener('touchend', onEnd);
      viewport.removeEventListener('touchcancel', onEnd);
    };
  }, [viewport]);
  const zoomRef = zoomPan.viewportRef;
  const setViewportRef = useRef((node: HTMLDivElement | null) => {
    zoomRef(node);
    setViewport(node);
  }).current;

  // Layar penuh sungguhan hanya bila peramban mendukung (iPhone tidak); dialognya sendiri sudah selayar.
  const [fullscreen, setFullscreen] = useState(false);
  const entered = useRef(false);
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement !== null);
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      if (entered.current && document.fullscreenElement)
        void document.exitFullscreen().catch(() => {});
    };
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    entered.current = true;
    void document.documentElement.requestFullscreen().catch(() => {});
  };

  // Tombol yang menjadi nonaktif kehilangan fokus; kembalikan ke penampil agar pintasan papan ketik tetap jalan.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement && active.disabled && rootRef.current?.contains(active))
      rootRef.current.focus({ preventScroll: true });
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as HTMLElement).closest('input, textarea, select, [role=combobox]')) return;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => go(-1),
      ArrowRight: () => go(1),
      '+': zoomPan.zoomIn,
      '=': zoomPan.zoomIn,
      '-': zoomPan.zoomOut,
      '0': reset,
      r: () => rotate(90),
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  };

  const tool = (label: string, icon: ReactNode, onClick: () => void, disabled = false) => (
    <Button
      type="button"
      variant="outline"
      color="primary"
      size="icon"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </Button>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onActiveKeyChange(null)}>
      <DialogContent size="full" showCloseButton={false} onKeyDown={onKeyDown}>
        <div ref={rootRef} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
          <div className="flex items-start gap-2 px-3 pt-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 self-center">
              <DialogTitle className="min-w-0 truncate">{item.title}</DialogTitle>
              {item.badges}
              {items.length > 1 ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {index + 1} / {items.length}
                </span>
              ) : null}
            </div>
            <DialogClose asChild>
              <Button type="button" variant="ghost" color="primary" size="icon" aria-label="Tutup">
                <X aria-hidden />
              </Button>
            </DialogClose>
          </div>
          <DialogDescription className="sr-only">{description}</DialogDescription>
          {item.extra ? <div className="px-3 pt-1">{item.extra}</div> : null}
          <div className="flex flex-wrap items-center gap-1.5 px-3 py-2">
            {tool('Perkecil zoom', <Minus aria-hidden />, zoomPan.zoomOut, !zoomPan.canZoomOut)}
            <span className="min-w-12 text-center text-sm tabular-nums" aria-live="polite">
              {Math.round(zoomPan.zoom * 100)}%
            </span>
            {tool('Perbesar zoom', <Plus aria-hidden />, zoomPan.zoomIn, !zoomPan.canZoomIn)}
            {tool('Pas lebar', <Maximize2 aria-hidden />, reset, zoomPan.isFit && rotation === 0)}
            {tool('Putar kiri', <RotateCcw aria-hidden />, () => rotate(-90))}
            {tool('Putar kanan', <RotateCw aria-hidden />, () => rotate(90))}
            {document.fullscreenEnabled
              ? tool(
                  fullscreen ? 'Keluar layar penuh' : 'Layar penuh',
                  fullscreen ? <Shrink aria-hidden /> : <Expand aria-hidden />,
                  toggleFullscreen,
                )
              : null}
            {withImage(item, ({ url, mime }) =>
              url && item.downloadUrl !== null ? (
                <Button asChild variant="outline" color="primary" size="icon">
                  <a
                    href={item.downloadUrl ?? url}
                    download={downloadName(item, mime, index)}
                    referrerPolicy={item.referrerPolicy}
                    aria-label="Unduh"
                    title="Unduh"
                  >
                    <Download aria-hidden />
                  </a>
                </Button>
              ) : null,
            )}
          </div>

          <div
            data-testid={layoutTestId}
            className={cn(
              'flex min-h-0 flex-1 flex-col gap-3 px-3 pb-3',
              item.aside && 'md:grid md:grid-cols-[minmax(0,1fr)_20rem] md:gap-4',
            )}
          >
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div
                ref={setViewportRef}
                data-testid={viewportTestId}
                style={{
                  contain: 'inline-size',
                  touchAction: zoomPan.isFit && item.fit !== 'width' ? 'none' : 'pan-x pan-y',
                }}
                className={cn(
                  'flex min-h-0 w-full min-w-0 flex-1 select-none overflow-auto rounded-lg border bg-muted/30 p-2',
                  zoomPan.zoom > 1 && 'cursor-grab active:cursor-grabbing',
                )}
                {...viewportProps}
              >
                <div
                  ref={zoomPan.contentRef}
                  className="m-auto shrink-0"
                  style={zoomPan.contentStyle}
                >
                  {withImage(item, ({ url, isLoading }) =>
                    url ? (
                      <div
                        className="relative w-full"
                        style={{ aspectRatio: `${shown.width} / ${shown.height}` }}
                      >
                        <div
                          data-rotation={saved}
                          data-turn={rotation}
                          className="absolute inset-0"
                          style={{
                            aspectRatio: `${frame.width} / ${frame.height}`,
                            ...rotatedImageStyle(rotation, frame.width, frame.height),
                          }}
                        >
                          <img
                            key={resetKey}
                            src={url}
                            alt={item.alt ?? item.title}
                            draggable={false}
                            referrerPolicy={item.referrerPolicy}
                            className="pointer-events-none absolute inset-0 size-full object-contain"
                            style={rotatedImageStyle(saved, size?.width, size?.height)}
                            onLoad={(event) => {
                              const { naturalWidth: width, naturalHeight: height } =
                                event.currentTarget;
                              if (width > 0 && height > 0)
                                setNatural({ key: resetKey, width, height });
                            }}
                          />
                          {item.overlay}
                        </div>
                      </div>
                    ) : (
                      <p className="py-10 text-center text-sm text-muted-foreground">
                        {isLoading ? 'Memuat foto…' : 'Foto tidak tersedia.'}
                      </p>
                    ),
                  )}
                </div>
              </div>
              {items.length > 1 ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    color="primary"
                    size="icon"
                    aria-label="Foto sebelumnya"
                    disabled={index === 0}
                    onClick={() => go(-1)}
                    className="absolute top-1/2 left-2 size-11 -translate-y-1/2 bg-popover"
                  >
                    <ChevronLeft aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    color="primary"
                    size="icon"
                    aria-label="Foto berikutnya"
                    disabled={index === items.length - 1}
                    onClick={() => go(1)}
                    className="absolute top-1/2 right-2 size-11 -translate-y-1/2 bg-popover"
                  >
                    <ChevronRight aria-hidden />
                  </Button>
                </>
              ) : null}
            </div>
            {item.aside}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
