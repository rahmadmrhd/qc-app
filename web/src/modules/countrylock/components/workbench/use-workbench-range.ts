// Rentang lebar ruang kerja (lebar elemen ruang kerja, bukan viewport: sidebar aplikasi dan panel ikut memakan lebar).
// Cermin aturan `lib/layout.ts` di web: tiga rentang dengan perilaku berbeda (spek ruang kerja §5.8).

import { type RefObject, useLayoutEffect, useState } from 'react';

export type WorkbenchRange = 'wide' | 'mid' | 'small';

/** Batas bawah rentang `wide` dan `mid` (px). */
export const WORKBENCH_WIDE_MIN = 1100;
export const WORKBENCH_MID_MIN = 900;

export function rangeOf(width: number): WorkbenchRange {
  if (width >= WORKBENCH_WIDE_MIN) return 'wide';
  if (width >= WORKBENCH_MID_MIN) return 'mid';
  return 'small';
}

/**
 * Rentang dari lebar elemen. Lebar 0 (belum ditata, mis. jsdom atau elemen tersembunyi) tidak mengubah rentang:
 * bermula di `wide`.
 */
export function useWorkbenchRange(ref: RefObject<HTMLElement | null>): WorkbenchRange {
  const [range, setRange] = useState<WorkbenchRange>('wide');
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      if (width > 0) setRange(rangeOf(width));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return range;
}
