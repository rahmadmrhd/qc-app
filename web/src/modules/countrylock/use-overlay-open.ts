// Ada lapisan di atas halaman (dialog, menu, daftar pilihan, popover)? Penampil web perangkat adalah tampilan asli di atas
// HTML, jadi ia harus disembunyikan selama lapisan terbuka. Dua sinyal digabung: kunci gulir Radix pada `body` (semua modal)
// dan peran ARIA lapisan non-modal.

import { useEffect, useState } from 'react';

const LAYER_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="listbox"]',
  '[role="menu"]',
  '[data-radix-popper-content-wrapper]',
].join(',');

function isShown(element: Element): boolean {
  if (element.closest('[hidden]') !== null) return false;
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

/** Ada lapisan terbuka sekarang? Dipakai juga oleh tes. */
export function isOverlayOpen(): boolean {
  if (document.body.hasAttribute('data-scroll-locked')) return true;
  for (const element of document.querySelectorAll(LAYER_SELECTOR)) {
    if (isShown(element)) return true;
  }
  return false;
}

export function useOverlayOpen(): boolean {
  const [open, setOpen] = useState<boolean>(() => isOverlayOpen());

  useEffect(() => {
    const update = (): void => setOpen(isOverlayOpen());
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-scroll-locked', 'role', 'hidden', 'style', 'class', 'data-state'],
    });
    return () => observer.disconnect();
  }, []);

  return open;
}
