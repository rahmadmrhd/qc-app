// Tempat runtime Country Lock (dimuat malas, hanya desktop) menerbitkan keadaannya. Tipe saja yang diimpor agar pembaca
// di bundel utama (sidebar, cangkang) tidak ikut menarik kodenya.
import { useSyncExternalStore } from 'react';
import type { CountryLockCore } from '../use-country-lock-core';

let core: CountryLockCore | null = null;
let wanted = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishCountryLock(next: CountryLockCore | null): void {
  core = next;
  emit();
}

/** Runtime harus hidup (halaman dibuka, atau ada kegiatan tertunda). Sekali diminta, tetap. */
export function wantCountryLock(): void {
  if (wanted) return;
  wanted = true;
  emit();
}

export const currentCountryLock = (): CountryLockCore | null => core;

export function useCountryLockRuntime(): CountryLockCore | null {
  return useSyncExternalStore(subscribe, currentCountryLock);
}

export function useCountryLockWanted(): boolean {
  return useSyncExternalStore(subscribe, () => wanted);
}

/** Ada perangkat yang sedang di-inject (selector sempit: sidebar tak dirender ulang tiap ping). */
export function useCountryLockInjecting(): boolean {
  return useSyncExternalStore(
    subscribe,
    () =>
      core !== null &&
      (core.lock.state.injecting || (core.multi.snapshot?.counts.injecting ?? 0) > 0),
  );
}

export function resetCountryLockRuntimeForTests(): void {
  core = null;
  wanted = false;
  emit();
}
