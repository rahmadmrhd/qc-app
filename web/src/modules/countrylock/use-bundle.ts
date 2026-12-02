// Bundel Country Lock aktif di desktop (pengaturan, firmware) + status sinkron dari server, lewat jembatan v12
// (`BUNDLE_BRIDGE_VERSION`). Jembatan lama tidak punya `bundle`: hook mengembalikan bundel kosong dan tak memanggil apa pun.
// Isi skrip dan sandi router tidak pernah sampai ke renderer (`BundleDto`).

import { BUNDLE_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type { BundleDto, BundleStatus, QcBridge } from '@countrylock/bridge-contract';
import { useCallback, useEffect, useRef, useState } from 'react';

export function supportsBundle(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    bridge.version >= BUNDLE_BRIDGE_VERSION &&
    typeof bridge.bundle === 'object' &&
    bridge.bundle !== null
  );
}

export interface UseBundle {
  supported: boolean;
  bundle: BundleDto | null;
  status: BundleStatus | null;
  /** Pemuatan pertama (bundel + status) belum selesai. */
  loading: boolean;
  /** Menyinkronkan sekarang (tombol manual); status akhir datang lewat `status`. */
  sync(): void;
}

/**
 * Memuat bundel aktif dan status sinkron, berlangganan perubahan status, dan memicu SATU sinkron saat dipasang (jarak antar
 * sinkron dijaga mesin di proses utama). Bundel dimuat ulang tiap nomor aktif berubah dan tiap sinkron selesai: `get`
 * di proses utama yang mempromosikan bundel siap saat tak ada inject/Multi berjalan.
 */
export function useBundle(bridge: QcBridge): UseBundle {
  const supported = supportsBundle(bridge);
  const [bundle, setBundle] = useState<BundleDto | null>(null);
  const [status, setStatus] = useState<BundleStatus | null>(null);
  const [loading, setLoading] = useState(supported);
  const activeRef = useRef<number | null | undefined>(undefined);

  useEffect(() => {
    if (!supported) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    const loadBundle = (): Promise<void> =>
      bridge.bundle
        .get()
        .then((next) => {
          if (!cancelled) setBundle(next);
        })
        .catch(() => {
          if (!cancelled) setBundle(null);
        });

    activeRef.current = undefined;
    // Pengumuman dari proses utama lebih baru daripada hasil status() awal: yang awal tidak boleh menimpanya.
    let announced = false;
    void Promise.all([
      loadBundle(),
      bridge.bundle
        .status()
        .then((next) => {
          if (cancelled || announced) return;
          activeRef.current = next.activeNumber;
          setStatus(next);
        })
        .catch(() => undefined),
    ]).then(() => {
      if (!cancelled) setLoading(false);
    });

    const stop = bridge.bundle.onChange((next) => {
      announced = true;
      setStatus(next);
      const changed = activeRef.current !== next.activeNumber;
      activeRef.current = next.activeNumber;
      if (changed || next.state === 'ok') void loadBundle();
    });
    // Halaman dibuka: satu sinkron (tanpa menunggu; tak pernah melempar).
    void bridge.bundle.sync().catch(() => undefined);
    return () => {
      cancelled = true;
      stop();
    };
  }, [bridge, supported]);

  const sync = useCallback(() => {
    if (!supported) return;
    void bridge.bundle.sync().catch(() => undefined);
  }, [bridge, supported]);

  return { supported, bundle, status, loading, sync };
}
