// Pintasan keyboard ruang kerja Country Lock: satu listener `keydown` di `window` yang memetakan kombinasi tombol
// ke aksi (`ShortcutId`), lalu memanggil handler yang didaftarkan halaman. `Ctrl+B`/`Cmd+B` sengaja tidak pernah
// cocok di sini: kombinasi itu milik sidebar aplikasi web (lihat `components/ui/sidebar.tsx`), bukan ruang kerja
// ini. TIDAK ADA kombinasi untuk "Panel web" (toggle itu hanya lewat menu Layout dan palet perintah).

import { useEffect, useRef } from 'react';

export type ShortcutId =
  | 'palette'
  | 'bottom'
  | 'bottomMax'
  | 'panel'
  | 'focusViewer'
  | 'mode'
  | 'inject'
  | 'interfacePrev'
  | 'interfaceNext';

/** Bagian `KeyboardEvent` yang dibutuhkan untuk menentukan aksi; cocok dengan event asli maupun tiruan di tes. */
export interface ShortcutLikeEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  getModifierState(key: string): boolean;
}

/**
 * Menentukan aksi ruang kerja dari kombinasi tombol, atau `null` bila bukan pintasan ruang kerja: termasuk
 * `Ctrl+B`/`Cmd+B` (milik sidebar), AltGr fisik pada keyboard non-US (memicu `ctrlKey`+`altKey` palsu pada
 * kombinasi Ctrl+Alt kita), dan tombol polos tanpa modifier.
 */
export function shortcutAction(e: ShortcutLikeEvent): ShortcutId | null {
  // AltGr pada beberapa tata letak keyboard (mis. Jerman, Prancis) memicu ctrlKey dan altKey sekaligus: jangan
  // dianggap kombinasi Ctrl+Alt milik ruang kerja ini.
  if (e.getModifierState('AltGraph')) return null;
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return null;
  const key = e.key.toLowerCase();

  if (e.altKey) {
    if (e.shiftKey) return null;
    switch (key) {
      case 'b':
        return 'panel';
      case 'v':
        return 'focusViewer';
      case 'm':
        return 'mode';
      case '[':
        return 'interfacePrev';
      case ']':
        return 'interfaceNext';
      default:
        return null;
    }
  }

  if (e.shiftKey) {
    switch (key) {
      case 'p':
        return 'palette';
      case 'j':
        return 'bottomMax';
      default:
        return null;
    }
  }

  switch (key) {
    case 'j':
      return 'bottom';
    case 'enter':
      return 'inject';
    default:
      return null;
  }
}

/**
 * Memasang SATU listener `keydown` di `window` yang memanggil handler terdaftar menurut `shortcutAction`.
 * `enabled=false` melepas listener (dipakai halaman saat dialog lain menelan keyboard, mis. palet terbuka).
 * Peristiwa yang cocok dan punya handler di-`preventDefault` agar tidak bentrok perilaku bawaan peramban.
 */
export function useWorkbenchShortcuts(
  handlers: Partial<Record<ShortcutId, () => void>>,
  enabled: boolean,
): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const action = shortcutAction(event);
      if (!action) return;
      const handler = handlersRef.current[action];
      if (!handler) return;
      event.preventDefault();
      handler();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
