// Pilihan tampilan ruang kerja Country Lock yang diingat per komputer: penampil perangkat terbuka atau dilipat.
// Penyimpanan bisa tidak tersedia atau berisi data rusak: semuanya dibungkus try/catch.

export const WORKBENCH_PREFS_KEY = 'qc.countrylock.workbench';

export interface WorkbenchPrefs {
  viewerOpen: boolean;
}

export function loadWorkbenchPrefs(): WorkbenchPrefs {
  const prefs: WorkbenchPrefs = { viewerOpen: true };
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(WORKBENCH_PREFS_KEY) ?? 'null');
    if (typeof parsed === 'object' && parsed !== null) {
      const { viewerOpen } = parsed as Record<string, unknown>;
      if (typeof viewerOpen === 'boolean') prefs.viewerOpen = viewerOpen;
    }
  } catch {
    // Penyimpanan tak tersedia atau isinya rusak: pakai bawaan.
  }
  return prefs;
}

export function saveWorkbenchPrefs(prefs: WorkbenchPrefs): void {
  try {
    localStorage.setItem(WORKBENCH_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Penyimpanan penuh atau diblokir: pilihan tidak diingat.
  }
}
