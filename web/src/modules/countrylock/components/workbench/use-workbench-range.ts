// Rentang lebar ruang kerja (lebar elemen ruang kerja, bukan viewport: sidebar aplikasi dan panel ikut memakan lebar).
// Cermin aturan `lib/layout.ts` di web: tiga rentang dengan perilaku berbeda (spek ruang kerja §5.8).

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';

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
 *
 * Efek dijalankan TIAP render (tanpa dependency array `[ref]`): identitas objek `ref` (dari `useRef` pemanggil)
 * tak pernah berubah, jadi dependency array `[ref]` hanya membuat efek ini berjalan SEKALI pada mount pertama.
 * Bila elemen target baru terpasang pada render BERIKUTNYA (mis. `country-lock-page.tsx` merender placeholder
 * "Memuat..." dulu tanpa elemen ini, lalu baru merender ruang kerja sungguhan setelah bundel siap), `ref.current`
 * masih `null` pada satu-satunya kesempatan efek itu berjalan, dan rentang macet selamanya di `wide` bawaan —
 * regresi nyata yang ditemukan lewat tes `country-lock-page.test.tsx` (rentang `small`). Menjalankan efek tiap
 * render memperbaikinya tanpa mengubah API; `observerRef` menjaga `ResizeObserver` dibuat sekali saja dan
 * `.observe()` pada elemen yang sama berulang kali aman (idempoten).
 */
export function useWorkbenchRange(ref: RefObject<HTMLElement | null>): WorkbenchRange {
  const [range, setRange] = useState<WorkbenchRange>('wide');
  const observerRef = useRef<ResizeObserver | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      if (width > 0) setRange(rangeOf(width));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    if (!observerRef.current) observerRef.current = new ResizeObserver(measure);
    observerRef.current.observe(element);
  });
  useEffect(() => () => observerRef.current?.disconnect(), []);
  return range;
}
