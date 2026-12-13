import type { SerialPairMode } from '@shared/serials';
import { useCallback, useState } from 'react';

const PREFIX = 'qc.serial.pairmode:';

function readMode(ownerKey: string): SerialPairMode {
  try {
    return localStorage.getItem(`${PREFIX}${ownerKey}`) === 'columns' ? 'columns' : 'pairwise';
  } catch {
    return 'pairwise';
  }
}

/**
 * Cara scan mengisi slot serial pair (hanya berlaku untuk item pair): `pairwise` = A1, B1, A2, B2; `columns` = semua
 * SN 1 lalu semua SN 2. Mode disimpan per pengguna di perangkat; fase kolom (1 = SN 1, 2 = SN 2) hanya di memori dan
 * kembali ke 1 saat mode diganti atau halaman dibuka lagi.
 */
export function usePairMode(ownerKey: string): {
  mode: SerialPairMode;
  setMode(next: SerialPairMode): void;
  columnPhase: 1 | 2;
  startColumn2(): void;
} {
  const [mode, setModeState] = useState<SerialPairMode>(() => readMode(ownerKey));
  const [columnPhase, setPhase] = useState<1 | 2>(1);
  const setMode = useCallback(
    (next: SerialPairMode) => {
      setModeState(next);
      setPhase(1);
      try {
        localStorage.setItem(`${PREFIX}${ownerKey}`, next);
      } catch {
        // Storage diblokir: mode hanya berlaku selama halaman terbuka.
      }
    },
    [ownerKey],
  );
  const startColumn2 = useCallback(() => setPhase(2), []);
  return { mode, setMode, columnPhase, startColumn2 };
}
