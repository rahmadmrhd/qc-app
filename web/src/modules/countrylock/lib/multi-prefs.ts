// Konfigurasi Multi terakhir (Concurrent) diingat per komputer (spek Multi-Device §5). IP yang dikecualikan tidak lagi
// diingat atau diisi operator: ia berasal dari IP komputer di bundel (fase 3). Penyimpanan bisa tidak tersedia atau berisi
// data rusak: semuanya dibungkus try/catch.

export const MULTI_PREFS_KEY = 'qc.countrylock.multi';
export const MULTI_CONCURRENCY_DEFAULT = 4;
export const MULTI_CONCURRENCY_MIN = 1;
export const MULTI_CONCURRENCY_MAX = 32;

export interface MultiPrefs {
  concurrency: number;
}

/** Bilangan bulat 1 sampai 32 dari isian teks, atau `null` bila tak sah. */
export function parseConcurrency(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const n = Number(text);
  return n >= MULTI_CONCURRENCY_MIN && n <= MULTI_CONCURRENCY_MAX ? n : null;
}

export function loadMultiPrefs(): MultiPrefs {
  const prefs: MultiPrefs = { concurrency: MULTI_CONCURRENCY_DEFAULT };
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(MULTI_PREFS_KEY) ?? 'null');
    if (typeof parsed === 'object' && parsed !== null) {
      // Simpanan lama dapat memuat `excludeIp`: dibaca tanpa galat dan dibuang saat disimpan ulang.
      const { concurrency } = parsed as Record<string, unknown>;
      if (typeof concurrency === 'number' && parseConcurrency(String(concurrency)) !== null) {
        prefs.concurrency = concurrency;
      }
    }
  } catch {
    // Penyimpanan tak tersedia atau isinya rusak: pakai bawaan.
  }
  return prefs;
}

export function saveMultiPrefs(prefs: MultiPrefs): void {
  try {
    localStorage.setItem(MULTI_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Penyimpanan penuh atau diblokir: nilai hanya berlaku selama jendela ini terbuka.
  }
}
