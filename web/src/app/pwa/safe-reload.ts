import { isBusy } from './busy';
import { hasUnsavedChanges } from './unsaved-changes';

/** Sumber hitungan mutasi (QueryClient); disuntik dari main.tsx agar modul ini murni dan mudah dites. */
export interface MutationSource {
  isMutating: () => number;
}

let mutationSource: MutationSource | undefined;

export function setMutationSource(source: MutationSource | undefined): void {
  mutationSource = source;
}

/**
 * Aman memuat ulang halaman bila TIDAK ada formulir belum tersimpan DAN tidak ada penulisan yang sedang
 * berjalan (mutasi react-query, centang checklist yang antre, atau permintaan tulis API apa pun). Satu-satunya
 * definisi "aman" untuk muat ulang otomatis (diperiksa seketika, tanpa jeda) (keputusan pemilik 2026-11-13).
 */
export function isSafeToReload(): boolean {
  return !hasUnsavedChanges() && !isBusy() && (mutationSource?.isMutating() ?? 0) === 0;
}

export function resetSafeReloadForTests(): void {
  mutationSource = undefined;
}
