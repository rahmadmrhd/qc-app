// Ada lapisan di atas halaman (dialog, menu, daftar pilihan, popover, sidebar yang melayang)? Penampil web perangkat
// adalah tampilan asli di atas HTML, jadi ia harus disembunyikan selama lapisan terbuka. Sinyal digabung:
//  - kunci gulir Radix pada `body` dan penanda struktural Radix (`data-aria-hidden` pada saudara portal, atau `inert`)
//    yang menutup semua modal tanpa mendaftar peran satu per satu;
//  - peran ARIA lapisan non-modal (daftar pilihan, menu, popper);
//  - sidebar yang terbuka di rentang overlay (768-959 px): ia melayang di atas isi.
// Tooltip sengaja tidak dihitung: ia sekejap, tanpa fokus, dan tak boleh menyembunyikan penampil.

import { useEffect, useState } from 'react';
import { sidebarRange } from '@/lib/layout';

const LAYER_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="listbox"]',
  '[role="menu"]',
  '[data-radix-popper-content-wrapper]',
].join(',');

/** Modal Radix menandai saudara portal di `body` (paket aria-hidden) atau memberinya `inert`. */
const STRUCTURAL_SELECTOR = 'body > [data-aria-hidden="true"], body > [inert]';

function isShown(element: Element): boolean {
  if (element.closest('[hidden]') !== null) return false;
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

/** Pembungkus popper milik tooltip (isinya `role="tooltip"`): bukan lapisan. */
function isTooltip(element: Element): boolean {
  return element.matches('[role="tooltip"]') || element.querySelector('[role="tooltip"]') !== null;
}

/** Sidebar overlay terbuka (rentang 768-959 px): melayang di atas isi halaman. */
function isOverlaySidebarOpen(): boolean {
  if (sidebarRange() !== 'overlay') return false;
  return document.querySelector('[data-slot="sidebar"][data-state="expanded"]') !== null;
}

/** Ada lapisan terbuka sekarang? Dipakai juga oleh tes. */
export function isOverlayOpen(): boolean {
  if (document.body.hasAttribute('data-scroll-locked')) return true;
  if (document.querySelector(STRUCTURAL_SELECTOR) !== null) return true;
  if (isOverlaySidebarOpen()) return true;
  for (const element of document.querySelectorAll(LAYER_SELECTOR)) {
    if (isTooltip(element)) continue;
    if (isShown(element)) return true;
  }
  return false;
}

export function useOverlayOpen(): boolean {
  const [open, setOpen] = useState<boolean>(() => isOverlayOpen());

  useEffect(() => {
    const update = (): void => setOpen(isOverlayOpen());
    update();
    // Rentetan mutasi (satu render React dapat memicu puluhan) digabung: paling banyak satu penilaian per bingkai.
    let frame = 0;
    const schedule = (): void => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        'data-scroll-locked',
        'data-aria-hidden',
        'inert',
        'role',
        'hidden',
        'style',
        'class',
        'data-state',
      ],
    });
    // Ukuran jendela menentukan rentang sidebar (overlay atau tersemat).
    window.addEventListener('resize', schedule);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, []);

  return open;
}
