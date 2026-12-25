import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;
export const FIT_ZOOM_INDEX = ZOOM_STEPS.indexOf(1);
const DOUBLE_CLICK_ZOOM_INDEX = ZOOM_STEPS.indexOf(2);
const VIEWPORT_PADDING_PX = 16;
const DRAG_THRESHOLD_PX = 5;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 24;

/** Langkah zoom terdekat (skala logaritmik) dengan besar zoom hasil cubitan. */
function nearestZoomIndex(target: number): number {
  let best = 0;
  ZOOM_STEPS.forEach((step, index) => {
    const distance = Math.abs(Math.log(step / target));
    if (distance < Math.abs(Math.log((ZOOM_STEPS[best] ?? 1) / target))) best = index;
  });
  return best;
}

interface AnchorPoint {
  relX: number;
  relY: number;
  fracX: number;
  fracY: number;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  scrollLeft: number;
  scrollTop: number;
  moved: boolean;
}

/**
 * Kontrol zoom (terjangkar di posisi kursor atau tengah viewport) dan geser/swipe foto saat diperbesar.
 * Dipakai bersama oleh dialog pratinjau foto instruksi dan editor kanvas form item.
 */
export function useZoomPan({
  aspectRatio,
  resetKey,
  fallbackMaxWidth,
  doubleClickZoom = false,
  onDoubleClickZoom,
}: {
  aspectRatio: number;
  resetKey?: unknown;
  fallbackMaxWidth?: string;
  doubleClickZoom?: boolean;
  onDoubleClickZoom?: () => void;
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number } | null>(null);
  const [zoomIndex, setZoomIndex] = useState(FIT_ZOOM_INDEX);
  const zoom = ZOOM_STEPS[zoomIndex] ?? 1;

  const pendingAnchor = useRef<AnchorPoint | null>(null);
  const drag = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const suppressDblClickUntil = useRef(0);
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);

  // Reset ke 100% (pas wadah) saat foto/dialog dibuka ulang.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resetKey memang pemicu reset zoom
  useEffect(() => {
    pendingAnchor.current = null;
    setZoomIndex(FIT_ZOOM_INDEX);
  }, [resetKey]);

  // Ukur area dalam viewport agar ukuran dasar (100%) selalu pas tanpa meluap secara vertikal maupun horizontal.
  useEffect(() => {
    if (!viewport) return;
    const measure = () => {
      const width = Math.max(0, viewport.clientWidth - VIEWPORT_PADDING_PX);
      const height = Math.max(0, viewport.clientHeight - VIEWPORT_PADDING_PX);
      setViewportSize((prev) =>
        prev && prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewport]);

  const setZoomAt = useCallback(
    (nextIndex: number, pointer?: { clientX: number; clientY: number }) => {
      setZoomIndex((current) => {
        const next = Math.min(ZOOM_STEPS.length - 1, Math.max(0, nextIndex));
        if (next === current) return current;
        const content = contentRef.current;
        if (viewport && content) {
          const vpRect = viewport.getBoundingClientRect();
          const cRect = content.getBoundingClientRect();
          const clientX = pointer?.clientX ?? vpRect.left + vpRect.width / 2;
          const clientY = pointer?.clientY ?? vpRect.top + vpRect.height / 2;
          pendingAnchor.current = {
            relX: clientX - vpRect.left,
            relY: clientY - vpRect.top,
            fracX: cRect.width > 0 ? (clientX - cRect.left) / cRect.width : 0.5,
            fracY: cRect.height > 0 ? (clientY - cRect.top) / cRect.height : 0.5,
          };
        }
        return next;
      });
    },
    [viewport],
  );

  const applyZoom = useCallback(
    (delta: number, pointer?: { clientX: number; clientY: number }) => {
      setZoomAt(zoomIndex + delta, pointer);
    },
    [setZoomAt, zoomIndex],
  );

  // Ctrl + roda mouse / pinch trackpad = zoom di titik kursor.
  useEffect(() => {
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      applyZoom(event.deltaY < 0 ? 1 : -1, { clientX: event.clientX, clientY: event.clientY });
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [viewport, applyZoom]);

  // Cubit dua jari = zoom foto, bukan zoom halaman. Memakai touch event non-pasif: `preventDefault` di sini yang menahan
  // zoom bawaan Safari iOS (yang mengabaikan `touch-action`), dan jarak dua jari langsung tersedia.
  const zoomIndexRef = useRef(zoomIndex);
  zoomIndexRef.current = zoomIndex;
  useEffect(() => {
    if (!viewport) return;
    let start: { distance: number; zoom: number } | null = null;
    const pinchOf = (touches: TouchList) => {
      const [a, b] = [touches[0], touches[1]];
      if (touches.length !== 2 || !a || !b) return null;
      return {
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        clientX: (a.clientX + b.clientX) / 2,
        clientY: (a.clientY + b.clientY) / 2,
      };
    };
    const onStart = (event: TouchEvent) => {
      const pinch = pinchOf(event.touches);
      if (!pinch) return;
      event.preventDefault();
      start = {
        distance: Math.max(1, pinch.distance),
        zoom: ZOOM_STEPS[zoomIndexRef.current] ?? 1,
      };
      // Dua jari bukan geser, ketuk ganda, ataupun ketukan yang menambah penanda.
      drag.current = null;
      lastTap.current = null;
      suppressClick.current = true;
    };
    const onMove = (event: TouchEvent) => {
      const pinch = pinchOf(event.touches);
      if (!start || !pinch) return;
      event.preventDefault();
      setZoomAt(nearestZoomIndex((start.zoom * pinch.distance) / start.distance), pinch);
    };
    const onEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) start = null;
    };
    viewport.addEventListener('touchstart', onStart, { passive: false });
    viewport.addEventListener('touchmove', onMove, { passive: false });
    viewport.addEventListener('touchend', onEnd);
    viewport.addEventListener('touchcancel', onEnd);
    return () => {
      viewport.removeEventListener('touchstart', onStart);
      viewport.removeEventListener('touchmove', onMove);
      viewport.removeEventListener('touchend', onEnd);
      viewport.removeEventListener('touchcancel', onEnd);
    };
  }, [viewport, setZoomAt]);

  // Pertahankan titik jangkar setelah ukuran konten berubah.
  // biome-ignore lint/correctness/useExhaustiveDependencies: harus berjalan tepat setelah zoomIndex mengubah DOM
  useLayoutEffect(() => {
    const anchor = pendingAnchor.current;
    const content = contentRef.current;
    if (!anchor || !viewport || !content) return;
    pendingAnchor.current = null;
    const vpRect = viewport.getBoundingClientRect();
    const cRect = content.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) return;
    const contentScrollLeft = viewport.scrollLeft + (cRect.left - vpRect.left);
    const contentScrollTop = viewport.scrollTop + (cRect.top - vpRect.top);
    const nextLeft = contentScrollLeft + anchor.fracX * cRect.width - anchor.relX;
    const nextTop = contentScrollTop + anchor.fracY * cRect.height - anchor.relY;
    viewport.scrollLeft = Math.max(0, nextLeft);
    viewport.scrollTop = Math.max(0, nextTop);
  }, [zoomIndex, viewport]);

  const baseWidth =
    viewportSize && viewportSize.width > 0 && viewportSize.height > 0 && aspectRatio > 0
      ? Math.max(80, Math.min(viewportSize.width, viewportSize.height * aspectRatio))
      : null;

  const contentStyle: CSSProperties =
    baseWidth !== null
      ? { width: `${Math.round(baseWidth * zoom)}px` }
      : {
          width: `${zoom * 100}%`,
          ...(zoom === 1 && fallbackMaxWidth ? { maxWidth: fallbackMaxWidth } : {}),
        };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!viewport) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if ((event.target as HTMLElement).closest('[data-marker]')) return;
    suppressClick.current = false;
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: viewport.scrollLeft,
      scrollTop: viewport.scrollTop,
      moved: false,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!viewport || !state || state.pointerId !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      state.moved = true;
      viewport.setPointerCapture?.(event.pointerId);
    }
    if (state.moved) {
      viewport.scrollLeft = state.scrollLeft - dx;
      viewport.scrollTop = state.scrollTop - dy;
    }
  };

  const toggleDoubleZoom = useCallback(
    (pointer: { clientX: number; clientY: number }) => {
      const nextIndex = zoomIndex > FIT_ZOOM_INDEX ? FIT_ZOOM_INDEX : DOUBLE_CLICK_ZOOM_INDEX;
      setZoomAt(nextIndex, pointer);
      onDoubleClickZoom?.();
    },
    [zoomIndex, setZoomAt, onDoubleClickZoom],
  );

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    drag.current = null;
    if (viewport?.hasPointerCapture?.(event.pointerId)) {
      viewport.releasePointerCapture?.(event.pointerId);
    }
    if (state.moved) {
      suppressClick.current = true;
      lastTap.current = null;
      return;
    }
    // Mobile/sentuh sering tidak memicu `dblclick`: deteksi ketuk ganda di `pointerup`.
    if (doubleClickZoom && event.pointerType !== 'mouse') {
      const now = Date.now();
      const prev = lastTap.current;
      if (
        prev &&
        now - prev.time <= DOUBLE_TAP_MS &&
        Math.hypot(event.clientX - prev.x, event.clientY - prev.y) <= DOUBLE_TAP_PX
      ) {
        lastTap.current = null;
        suppressClick.current = true;
        suppressDblClickUntil.current = now + 400;
        toggleDoubleZoom({ clientX: event.clientX, clientY: event.clientY });
        return;
      }
      lastTap.current = { time: now, x: event.clientX, y: event.clientY };
    }
  };

  const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.stopPropagation();
    event.preventDefault();
  };

  const onDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!doubleClickZoom) return;
    if (Date.now() < suppressDblClickUntil.current) return;
    if ((event.target as HTMLElement).closest('[data-marker]')) return;
    toggleDoubleZoom({ clientX: event.clientX, clientY: event.clientY });
  };

  return {
    viewportRef: setViewport,
    contentRef,
    zoomIndex,
    zoom,
    canZoomOut: zoomIndex > 0,
    canZoomIn: zoomIndex < ZOOM_STEPS.length - 1,
    isFit: zoomIndex === FIT_ZOOM_INDEX,
    zoomOut: () => applyZoom(-1),
    zoomIn: () => applyZoom(1),
    resetZoom: () => {
      pendingAnchor.current = null;
      setZoomIndex(FIT_ZOOM_INDEX);
    },
    contentStyle,
    viewportProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onClickCapture,
      onDoubleClick,
    },
  };
}
