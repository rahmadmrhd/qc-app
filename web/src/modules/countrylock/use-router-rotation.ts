// Rotasi interface Mode Tunggal (jembatan v19, `ROUTER_ROTATION_BRIDGE_VERSION`, fase 6 potongan): pindah port
// aktif router jump tanpa colok-cabut kabel. BEDA dari `useRouter`/pola `onChange` lain: `routerRotation` TIDAK
// punya `onChange` (task 5) -- status hanya dimuat saat `brandId` berubah, atau diperbarui OPTIMISTIK setelah
// `switchTo` sukses (lihat di bawah), tanpa polling latar (operator memicu sendiri lewat tombol/dropdown).

import { ROUTER_ROTATION_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type {
  QcBridge,
  RotationResult,
  RotationStatus,
  RouterInterface,
} from '@countrylock/bridge-contract';
import { useCallback, useEffect, useRef, useState } from 'react';

export function supportsRouterRotation(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    bridge.version >= ROUTER_ROTATION_BRIDGE_VERSION &&
    typeof bridge.routerRotation === 'object' &&
    bridge.routerRotation !== null
  );
}

export interface UseRouterRotation {
  status: RotationStatus | null;
  interfaces: RouterInterface[];
  candidates: string[];
  /**
   * Port komputer SENDIRI di router ini (dari `routerRotation.candidates()`, task 6 `computerPort` G3) -- aditif
   * di luar signature Produces brief Task 7 (lihat Ruling: dibutuhkan `RotationCandidatesDialog` untuk menandai
   * port komputer tak dapat dicentang, sama seperti interface milik bridge lain).
   */
  computerPort: string | null;
  switchTo(target: string): Promise<RotationResult>;
  setCandidates(selected: string[]): void;
  switching: boolean;
}

/**
 * `brandId` (Merk yang sedang dipilih di form perangkat tunggal) diteruskan ke SEMUA kanal kecuali `interfaces`
 * (daftar interface fisik router, tak bergantung profil Merk -- task 6 Catatan butir 2). `brandId` kosong =
 * `status`/`candidates` tetap `null`/`[]` dan `switchTo` jadi no-op (`{ ok: false, outcome: 'unreachable' }`),
 * TANPA memanggil kanal `status`/`candidates`/`switchTo` sama sekali.
 */
export function useRouterRotation(bridge: QcBridge, brandId: string | null): UseRouterRotation {
  const supported = supportsRouterRotation(bridge);
  const [status, setStatus] = useState<RotationStatus | null>(null);
  const [interfaces, setInterfaces] = useState<RouterInterface[]>([]);
  const [candidates, setCandidatesState] = useState<string[]>([]);
  const [computerPort, setComputerPort] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!supported) return;
    bridge.routerRotation
      .interfaces()
      .then((next) => {
        if (aliveRef.current) setInterfaces(next);
      })
      .catch(() => undefined);
  }, [bridge, supported]);

  useEffect(() => {
    if (!supported || !brandId) {
      setStatus(null);
      setCandidatesState([]);
      setComputerPort(null);
      return;
    }
    bridge.routerRotation
      .status(brandId)
      .then((next) => {
        if (aliveRef.current) setStatus(next);
      })
      .catch(() => undefined);
    bridge.routerRotation
      .candidates(brandId)
      .then((next) => {
        if (aliveRef.current) {
          setCandidatesState(next.selected);
          setComputerPort(next.computerPort);
        }
      })
      .catch(() => undefined);
  }, [bridge, supported, brandId]);

  const switchTo = useCallback(
    async (target: string): Promise<RotationResult> => {
      if (!supported || !brandId || switching) {
        return { ok: false, outcome: 'unreachable' };
      }
      setSwitching(true);
      try {
        const result = await bridge.routerRotation.switchTo(brandId, target);
        // Pembaruan optimistik (temuan review plan, putaran advisor() keempat): `active` sudah LULUS verifikasi
        // `detectDrift === 'none'` di layanan (task 4), bukan tebakan -- tanpa ini `status.activePort` tetap
        // menunjuk posisi LAMA sampai dipanggil ulang, dan task 8 (G6) akan menargetkan ULANG interface yang
        // sama tiap kali inject sukses alih-alih maju ke kandidat berikutnya.
        if (result.ok && aliveRef.current) {
          setStatus((prev) => (prev ? { ...prev, activePort: result.active } : prev));
        }
        return result;
      } finally {
        if (aliveRef.current) setSwitching(false);
      }
    },
    [bridge, supported, brandId, switching],
  );

  const setCandidates = useCallback(
    (selected: string[]) => {
      setCandidatesState(selected);
      if (supported && brandId) bridge.routerRotation.setCandidates(brandId, selected);
    },
    [bridge, supported, brandId],
  );

  return { status, interfaces, candidates, computerPort, switchTo, setCandidates, switching };
}
