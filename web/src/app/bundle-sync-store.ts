// Status sinkron bundel Country Lock di aplikasi desktop, disimpan di tingkat modul agar indikator header (semua halaman)
// dan dialog di halaman Country Lock berbagi satu sumber, dan perubahan dari proses utama tak terlewat bila komponennya
// belum terpasang. Pola `ui-update-store.ts`. `backgrounded` = pengguna memilih "Jalankan di background" untuk sinkron ini.

import type { BundleStatus, QcBridge } from '@countrylock/bridge-contract';
import { useSyncExternalStore } from 'react';
import { getBridge } from '@/lib/platform';
import { supportsBundle } from '@/modules/countrylock/use-bundle';

interface Snapshot {
  status: BundleStatus | null;
  backgrounded: boolean;
}

let snapshot: Snapshot = { status: null, backgrounded: false };
let watched: QcBridge | null = null;
let unsubscribe: (() => void) | null = null;
const listeners = new Set<() => void>();

function set(next: Snapshot): void {
  snapshot = next;
  for (const listener of [...listeners]) listener();
}

/**
 * Mulai mendengarkan status sinkron bundel (idempoten per objek jembatan). Dipanggil saat aplikasi desktop start
 * (`main.tsx`); tak berbuat apa pun di peramban atau pada jembatan yang belum punya `bundle`.
 */
export function startBundleSyncWatch(): void {
  const bridge = getBridge();
  if (!supportsBundle(bridge) || watched === bridge) return;
  unsubscribe?.();
  watched = bridge;
  unsubscribe = bridge.bundle.onChange((next) => {
    // Sinkron baru (kembali dari non-syncing ke syncing) menghapus pilihan "di background" sebelumnya.
    const restarted = snapshot.status?.state !== 'syncing' && next.state === 'syncing';
    set({ status: next, backgrounded: restarted ? false : snapshot.backgrounded });
  });
  void bridge.bundle
    .status()
    .then((next) => {
      // Pengumuman yang datang lebih dulu menang atas status awal ini.
      if (watched === bridge && snapshot.status === null) set({ ...snapshot, status: next });
    })
    .catch(() => undefined);
}

/** Menyetel penanda "di background" (dialog sinkron tidak dibuka sampai direset). */
export function setBundleBackgrounded(backgrounded: boolean): void {
  if (snapshot.backgrounded === backgrounded) return;
  set({ ...snapshot, backgrounded });
}

/** Hanya untuk tes: kembali ke keadaan awal dan berhenti berlangganan. */
export function resetBundleSyncStore(): void {
  unsubscribe?.();
  unsubscribe = null;
  watched = null;
  set({ status: null, backgrounded: false });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Status sinkron terakhir dan penanda "di background" (di peramban: `status` selalu `null`). */
export function useBundleSyncStatus(): Snapshot {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
}
