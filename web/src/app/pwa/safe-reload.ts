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

// `closed` = sedang menutup dengan animasi (mis. menu ponsel sesaat sebelum pindah halaman).
const OPEN_DIALOG =
  '[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"])';

/**
 * Aman memuat ulang halaman bila TIDAK ada formulir belum tersimpan, TIDAK ada dialog terbuka (isian di dalamnya
 * hilang), DAN tidak ada penulisan yang sedang berjalan (mutasi react-query, centang checklist yang antre, atau
 * permintaan tulis API apa pun). Satu-satunya
 * definisi "aman" untuk muat ulang otomatis (diperiksa seketika, tanpa jeda) (keputusan pemilik 2026-11-13).
 */
export function isSafeToReload(): boolean {
  return (
    !hasUnsavedChanges() &&
    !isBusy() &&
    (mutationSource?.isMutating() ?? 0) === 0 &&
    !document.querySelector(OPEN_DIALOG)
  );
}

export function resetSafeReloadForTests(): void {
  mutationSource = undefined;
}
