// Potongan malas xterm (spek terminal 2026-12-30): hanya dimuat saat terminal pertama kali dibuka.

import '@xterm/xterm/css/xterm.css';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

export function createXterm() {
  const term = new Terminal({ cursorBlink: true, fontSize: 13, scrollback: 5000 });
  const fit = new FitAddon();
  term.loadAddon(fit);
  // Ctrl+C dengan teks terpilih menyalin dan Ctrl+V menempel: `false` = xterm tak mengirimnya ke perangkat,
  // sehingga peristiwa `copy`/`paste` bawaan peramban yang bekerja (tanpa izin clipboard).
  term.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown' || !event.ctrlKey || event.altKey) return true;
    const key = event.key.toLowerCase();
    if (key === 'v') return false;
    if (key !== 'c' || !term.hasSelection()) return true;
    // Dilepas sesudah disalin, agar Ctrl+C berikutnya kembali sampai ke perangkat.
    setTimeout(() => term.clearSelection());
    return false;
  });
  return { term, fit };
}

export type Xterm = ReturnType<typeof createXterm>;
