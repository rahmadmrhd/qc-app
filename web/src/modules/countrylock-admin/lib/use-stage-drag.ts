import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { isUnder } from './upload-stage';

export interface StageDrag {
  kind: 'file' | 'folder';
  /** Id berkas atau jalur folder. */
  key: string;
  /** Nama untuk keterangan seret. */
  label: string;
  /** Folder tempatnya sekarang. */
  from: string;
  /** Folder di bawah penunjuk; `null` = bukan tujuan. */
  target: string | null;
}

/** Alasan `folder` tak dapat menjadi tujuan seretan, atau `''`. */
export function dragReason(drag: StageDrag, folder: string): string {
  if (drag.kind === 'folder' && folder !== '' && isUnder(folder, drag.key)) {
    return 'folder tidak bisa masuk ke dirinya sendiri';
  }
  return folder === drag.from ? 'sudah ada di folder itu' : '';
}

/** Jarak gerak sebelum tekanan dianggap seretan (bukan ketukan). */
const THRESHOLD = 6;
const EDGE = 56;
const SCROLL_STEP = 14;

/**
 * Seret pegangan baris dengan pointer event, sehingga berlaku untuk mouse dan sentuh. Tujuan = elemen `[data-drop]`
 * (`f:<folder>`) di bawah penunjuk; penggulir dialog ikut bergulir di dekat tepinya. `wasDragged` menandai klik yang
 * hanya ekor seretan.
 */
export function useStageDrag(onDrop: (drag: StageDrag, folder: string) => void) {
  const [drag, setDrag] = useState<StageDrag | null>(null);
  const release = useRef<((commit: boolean) => void) | null>(null);
  const dragged = useRef(false);
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;

  useEffect(() => () => release.current?.(false), []);

  const grab = useCallback(
    (source: Omit<StageDrag, 'target'>) => (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button > 0) return;
      event.preventDefault();
      release.current?.(false);
      const scroller = event.currentTarget.closest('[data-slot="alert-dialog-scroll"]');
      const start = { x: event.clientX, y: event.clientY };
      let current: StageDrag | null = null;

      const move = (moved: PointerEvent) => {
        if (
          current === null &&
          Math.abs(moved.clientX - start.x) + Math.abs(moved.clientY - start.y) < THRESHOLD
        ) {
          return;
        }
        if (scroller) {
          const box = scroller.getBoundingClientRect();
          if (moved.clientY < box.top + EDGE) scroller.scrollTop -= SCROLL_STEP;
          else if (moved.clientY > box.bottom - EDGE) scroller.scrollTop += SCROLL_STEP;
        }
        const zone = document
          .elementFromPoint(moved.clientX, moved.clientY)
          ?.closest('[data-drop]');
        current = { ...source, target: zone?.getAttribute('data-drop')?.slice(2) ?? null };
        setDrag(current);
      };
      const end = (commit: boolean) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        release.current = null;
        if (current === null) return;
        dragged.current = true;
        setTimeout(() => {
          dragged.current = false;
        }, 0);
        setDrag(null);
        const { target } = current;
        if (commit && target !== null && dragReason(current, target) === '') {
          dropRef.current(current, target);
        }
      };
      const up = () => end(true);
      const cancel = () => end(false);
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      release.current = end;
    },
    [],
  );

  return {
    drag,
    grab,
    wasDragged: () => dragged.current,
    cancel: () => release.current?.(false),
  };
}
