// Jaringan komputer di desktop (adapter Ethernet QC dan IP bundel), lewat jembatan v14 (`NETWORK_BRIDGE_VERSION`). Status
// dimiliki proses utama; hook ini hanya menampilkannya dan meneruskan tombol. Jembatan lama tidak punya `network`: hook
// mengembalikan status kosong dan tak memanggil apa pun (kartu tak tampil dan tak ada gerbang).

import { NETWORK_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type {
  NetworkApplyOutcome,
  NetworkApplyRequest,
  NetworkStatus,
  QcBridge,
} from '@countrylock/bridge-contract';
import { useCallback, useEffect, useRef, useState } from 'react';

export function supportsNetwork(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    bridge.version >= NETWORK_BRIDGE_VERSION &&
    typeof bridge.network === 'object' &&
    bridge.network !== null
  );
}

export interface UseNetwork {
  supported: boolean;
  status: NetworkStatus | null;
  /** Hasil perbaikan terakhir (`null` sebelum ada atau sesudah pemeriksaan ulang). */
  applyResult: NetworkApplyOutcome | null;
  check(): Promise<void>;
  /**
   * Menjalankan perbaikan (satu UAC); hanya dipanggil dari tombol yang sudah dikonfirmasi operator, dengan fix, adapter,
   * dan alamat yang dikonfirmasi itu (proses utama menolak bila keadaan sudah berubah).
   */
  apply(request: NetworkApplyRequest): Promise<void>;
  setAdapter(mac: string | null): Promise<void>;
  /** "Lanjut tanpa pemeriksaan": hanya berlaku di proses utama saat verdict `unavailable`. */
  bypass(): void;
}

/**
 * Memuat status, berlangganan perubahan, dan memeriksa ulang saat halaman dibuka dan saat jendela fokus. Pengumuman dari
 * proses utama lebih baru daripada `status()` awal (penghitung `fresh`), jadi yang awal tidak boleh menimpanya.
 */
export function useNetwork(bridge: QcBridge): UseNetwork {
  const supported = supportsNetwork(bridge);
  const [status, setStatus] = useState<NetworkStatus | null>(null);
  const [applyResult, setApplyResult] = useState<NetworkApplyOutcome | null>(null);
  const freshRef = useRef(0);
  const aliveRef = useRef(true);

  const accept = useCallback((next: NetworkStatus) => {
    freshRef.current += 1;
    if (aliveRef.current) setStatus(next);
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    if (!supported) return;
    freshRef.current = 0;
    const stop = bridge.network.onChange(accept);
    bridge.network
      .status()
      .then((next) => {
        if (aliveRef.current && freshRef.current === 0) setStatus(next);
      })
      .catch(() => undefined);

    const checkNow = (): void => {
      const before = freshRef.current;
      bridge.network
        .check()
        .then((next) => {
          if (aliveRef.current && freshRef.current === before) accept(next);
        })
        .catch(() => undefined);
    };
    checkNow();
    window.addEventListener('focus', checkNow);
    return () => {
      aliveRef.current = false;
      window.removeEventListener('focus', checkNow);
      stop();
    };
  }, [bridge, supported, accept]);

  const check = useCallback(async () => {
    if (!supported) return;
    setApplyResult(null);
    const before = freshRef.current;
    try {
      const next = await bridge.network.check();
      if (aliveRef.current && freshRef.current === before) accept(next);
    } catch {
      // Proses utama tak terjangkau: status terakhir tetap tampil.
    }
  }, [bridge, supported, accept]);

  const apply = useCallback(
    async (request: NetworkApplyRequest) => {
      if (!supported) return;
      setApplyResult(null);
      try {
        const response = await bridge.network.apply(request);
        if (!aliveRef.current) return;
        setApplyResult(response.result);
        accept(response.status);
      } catch {
        if (aliveRef.current) setApplyResult({ ok: false, reason: 'failed' });
      }
    },
    [bridge, supported, accept],
  );

  const setAdapter = useCallback(
    async (mac: string | null) => {
      if (!supported) return;
      setApplyResult(null);
      try {
        accept(await bridge.network.setAdapter(mac));
      } catch {
        // Pilihan gagal disimpan: status terakhir tetap tampil.
      }
    },
    [bridge, supported, accept],
  );

  const bypass = useCallback(() => {
    if (!supported) return;
    bridge.network
      .bypass()
      .then(accept)
      .catch(() => undefined);
  }, [bridge, supported, accept]);

  return { supported, status, applyResult, check, apply, setAdapter, bypass };
}
