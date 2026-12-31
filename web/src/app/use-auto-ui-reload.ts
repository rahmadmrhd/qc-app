// Bundel UI baru di aplikasi desktop dipasang sendiri begitu siap (keputusan pemilik 2026-12-24), tidak menunggu aplikasi
// ditutup atau tombol ditekan. Yang ditunggu hanya pekerjaan yang akan hilang: formulir atau dialog terbuka, penulisan yang
// berjalan, ketikan terakhir, dan Auto Inject yang sedang menyala (keputusan pemilik 2026-12-30). Inject dan penerapan router dijaga proses utama (`ui.reload` tidak berbuat apa-apa).

import { useEffect, useRef } from 'react';
import { isAutoInjectOn } from './pwa/busy';
import { isSafeToReload } from './pwa/safe-reload';

const CHECK_MS = 1_000;
/** Jeda sejak ketikan atau klik terakhir; juga cukup bagi simpan otomatis draft (500 ms). */
const QUIET_MS = 2_000;
/** Versi yang sudah dicoba di jendela ini: UI yang gagal berganti tidak boleh membuat muat ulang tanpa akhir. */
const TRIED_KEY = 'qc.ui.autoReload';
/** `pagehide` dalam jeda ini sejak hook memanggil muat ulang = muat ulang milik hook, bukan klik notifikasi atau login. */
const OWN_RELOAD_MS = 10_000;

function readTried(): string | null {
  try {
    return sessionStorage.getItem(TRIED_KEY);
  } catch {
    return null;
  }
}

function markTried(version: string): void {
  try {
    sessionStorage.setItem(TRIED_KEY, version);
  } catch {
    // Penyimpanan diblokir: penjaga di proses utama (dua kali gagal muat = kembali ke UI sebelumnya) tetap berlaku.
  }
}

/** `true` = versi ini akan dipasang sendiri; `false` = hanya lewat tombol. */
export function useAutoUiReload(
  version: string | null,
  reload: () => Promise<boolean | 'deferred'>,
): boolean {
  const auto = version !== null && readTried() !== version;
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    if (!auto || version === null) return;
    let lastInput = Date.now();
    let running = false;
    let stopped = false;
    const touched = () => {
      lastInput = Date.now();
    };
    let reloadedAt = Number.NEGATIVE_INFINITY;
    const leaving = () => {
      if (Date.now() - reloadedAt < OWN_RELOAD_MS) markTried(version);
    };
    const inputs = ['keydown', 'pointerdown', 'input'] as const;
    for (const type of inputs) window.addEventListener(type, touched, true);
    window.addEventListener('pagehide', leaving);
    const timer = setInterval(() => {
      if (running || stopped || Date.now() - lastInput < QUIET_MS || !isSafeToReload()) return;
      // Muat ulang mematikan Auto Inject Tunggal: ditunda sampai dimatikan operator.
      if (isAutoInjectOn()) return;
      running = true;
      reloadedAt = Date.now();
      void reloadRef.current().then((ok) => {
        running = false;
        // Ditunda atau galat: jendela tidak dimuat ulang, jadi `pagehide` berikutnya milik orang lain.
        if (ok !== true) reloadedAt = Number.NEGATIVE_INFINITY;
        // Galat: berhenti mencoba sendiri, spanduk menampilkan pesannya.
        if (!ok) stopped = true;
      });
    }, CHECK_MS);
    return () => {
      clearInterval(timer);
      for (const type of inputs) window.removeEventListener(type, touched, true);
      window.removeEventListener('pagehide', leaving);
    };
  }, [auto, version]);

  return auto;
}
