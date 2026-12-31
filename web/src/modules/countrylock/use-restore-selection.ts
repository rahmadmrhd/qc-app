import { useEffect, useRef } from 'react';

const KEY = 'qc.countrylock.selection';

export interface SavedSelection {
  brandId: string;
  tipeId: string | null;
  firmwareCode: string | null;
}

function read(): SavedSelection | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (typeof value !== 'object' || value === null) return null;
    const { brandId, tipeId, firmwareCode } = value as Record<string, unknown>;
    if (typeof brandId !== 'string' || brandId === '') return null;
    return {
      brandId,
      tipeId: typeof tipeId === 'string' ? tipeId : null,
      firmwareCode: typeof firmwareCode === 'string' ? firmwareCode : null,
    };
  } catch {
    return null;
  }
}

/**
 * Pilihan panel kontrol Mode Tunggal selamat dari muat ulang tampilan (pembaruan UI dipasang sendiri). Hanya selama jendela
 * ini (`sessionStorage`): aplikasi yang dibuka ulang mulai kosong, dan Auto Inject sengaja tidak ikut dipulihkan.
 */
export function useRestoreSelection({
  ready,
  selection,
  restore,
}: {
  /** Bundel dan katalog sudah termuat. */
  ready: boolean;
  selection: { brandId: string | null; tipeId: string | null; firmwareCode: string | null };
  restore(saved: SavedSelection): void;
}): void {
  const done = useRef(false);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const { brandId, tipeId, firmwareCode } = selection;

  useEffect(() => {
    if (!done.current) {
      if (brandId === null && !ready) return;
      done.current = true;
      const saved = brandId === null ? read() : null;
      if (saved) {
        restoreRef.current(saved);
        return;
      }
    }
    // Sebelum siap, Tipe belum dipulihkan: menulis sekarang menimpa simpanan dengan `tipeId` kosong.
    if (brandId === null || !ready) return;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ brandId, tipeId, firmwareCode }));
    } catch {
      // Penyimpanan diblokir: pilihan hanya tidak dipulihkan sesudah muat ulang.
    }
  }, [ready, brandId, tipeId, firmwareCode]);
}
