// Keadaan unduhan pembaruan aplikasi desktop (jembatan v30), disimpan di tingkat modul: dialog "Tentang aplikasi" boleh
// ditutup selama mengunduh, dan indikator header serta layar "Perlu pembaruan" membaca sumber yang sama.
import { APP_DOWNLOAD_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type { AppUpdateState, QcBridge } from '@countrylock/bridge-contract';
import { useSyncExternalStore } from 'react';
import { getBridge } from '@/lib/platform';

export function hasUpdateDownload(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    bridge.version >= APP_DOWNLOAD_BRIDGE_VERSION &&
    typeof bridge.app?.onState === 'function'
  );
}

const IDLE: AppUpdateState = { status: 'idle' };
let state: AppUpdateState = IDLE;
let watched: QcBridge | null = null;
let unsubscribe: (() => void) | undefined;
const listeners = new Set<() => void>();

function set(next: AppUpdateState): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

/** Idempoten per objek jembatan; tak berbuat apa pun di peramban atau jembatan lama. */
export function startAppUpdateWatch(): void {
  const bridge = getBridge();
  if (!hasUpdateDownload(bridge) || watched === bridge) return;
  unsubscribe?.();
  watched = bridge;
  let heard = false;
  unsubscribe = bridge.app.onState?.((next) => {
    heard = true;
    set(next);
  });
  // Keadaan yang sudah ada sebelum halaman dimuat (peristiwa yang lebih baru menang).
  bridge.app
    .state?.()
    .then((current) => {
      if (!heard) set(current);
    })
    .catch(() => undefined);
}

export function resetAppUpdateStore(): void {
  unsubscribe?.();
  unsubscribe = undefined;
  watched = null;
  set(IDLE);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAppUpdateState(): AppUpdateState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => IDLE,
  );
}
