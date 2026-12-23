// Bundel Country Lock aktif di desktop (pengaturan, firmware) + status sinkron dari server, lewat jembatan v12
// (`BUNDLE_BRIDGE_VERSION`). Jembatan lama tidak punya `bundle`: hook mengembalikan bundel kosong dan tak memanggil apa pun.
// Isi skrip dan sandi router tidak pernah sampai ke renderer (`BundleDto`).

import { BUNDLE_APPLY_BRIDGE_VERSION, BUNDLE_BRIDGE_VERSION } from '@countrylock/bridge-channels';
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
  /** Menyinkronkan sekarang (tombol manual, memaksa); status akhir datang lewat `status`. */
  sync(): void;
  /** Bundel yang sudah diunduh dan menunggu pengguna menerapkannya (datang selama inject/batch); `null` bila tak ada. */
  pendingNumber: number | null;
  /** Memakai bundel `pendingNumber` sekarang; `false` = belum terpakai (proses utama masih sibuk, atau gagal dibaca). */
  apply(): Promise<boolean>;
}

/**
 * Memuat bundel aktif dan status sinkron, berlangganan perubahan status, dan memicu SATU sinkron saat dipasang. Sinkron
 * saat halaman dibuka TIDAK memaksa (jarak minimum dijaga mesin di proses utama); hanya tombol manual yang memaksa.
 * Bundel dimuat ulang tiap nomor aktif atau penanda rusak berubah dan tiap sinkron selesai: `get` di proses utama yang
 * mempromosikan bundel siap, kecuali yang datang selama inject/Multi (lihat `pendingNumber`).
 */
export function useBundle(bridge: QcBridge): UseBundle {
  const supported = supportsBundle(bridge);
  const [bundle, setBundle] = useState<BundleDto | null>(null);
  const [status, setStatus] = useState<BundleStatus | null>(null);
  const [loading, setLoading] = useState(supported);
  const [pendingNumber, setPendingNumber] = useState<number | null>(null);
  /** Pemicu sinkron manual milik pemasangan yang sedang hidup. */
  const manualRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!supported) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    let seen: BundleStatus | null = null;
    // Dinilai sesudah `get`: di sanalah proses utama memakai bundel siap bila boleh, jadi sisanya memang menunggu.
    const settlePending = (): void => {
      const ready = seen?.readyNumber ?? null;
      setPendingNumber(
        bridge.version >= BUNDLE_APPLY_BRIDGE_VERSION && ready !== seen?.activeNumber
          ? ready
          : null,
      );
    };
    const loadBundle = (): Promise<void> =>
      bridge.bundle
        .get()
        .then((next) => {
          // Bundel terbit tak pernah berubah isinya: nomor sama = objek lama dipertahankan, agar pemeriksaan berkala tak
          // memicu ulang efek halaman yang bergantung pada bundel.
          if (!cancelled) setBundle((old) => (old && next?.number === old.number ? old : next));
          if (!cancelled) settlePending();
        })
        .catch(() => {
          if (!cancelled) setBundle(null);
        });

    /** Berapa status yang lebih baru daripada status() awal sudah diterima (pengumuman atau hasil sync). */
    let fresh = 0;
    const accept = (next: BundleStatus): void => {
      const changed =
        seen?.activeNumber !== next.activeNumber ||
        (seen?.damaged === true) !== (next.damaged === true);
      seen = next;
      fresh += 1;
      setStatus(next);
      if (next.readyNumber === null) setPendingNumber(null);
      if (changed || next.state === 'ok') void loadBundle();
    };

    void Promise.all([
      loadBundle(),
      bridge.bundle
        .status()
        .then((next) => {
          // Pengumuman dari proses utama lebih baru daripada hasil status() awal: yang awal tidak boleh menimpanya.
          if (cancelled || fresh > 0) return;
          seen = next;
          setStatus(next);
          // `get` awal dapat selesai sebelum status ini: nilai ulang sesudah satu `get` lagi.
          if (next.readyNumber !== null) void loadBundle();
        })
        .catch(() => undefined),
    ]).then(() => {
      if (!cancelled) setLoading(false);
    });

    const stop = bridge.bundle.onChange(accept);
    const request = (options?: { force: boolean }): void => {
      const before = fresh;
      // Tanpa menunggu; tak pernah melempar. Hasilnya dipakai bila mesin tak mengumumkan apa pun sejak panggilan ini
      // (mis. sinkron dilewati karena jarak minimum).
      void bridge.bundle
        .sync(options)
        .then((next) => {
          if (!cancelled && fresh === before) accept(next);
        })
        .catch(() => undefined);
    };
    manualRef.current = () => request({ force: true });
    // Halaman dibuka: satu sinkron.
    request();
    return () => {
      cancelled = true;
      manualRef.current = () => undefined;
      stop();
    };
  }, [bridge, supported]);

  const sync = useCallback(() => manualRef.current(), []);

  // Tak pernah melempar. Bila tak ada bundel yang kembali, yang lama dipertahankan; galatnya datang lewat `status`.
  const apply = useCallback(
    () =>
      bridge.bundle
        .apply()
        .then((next) => {
          if (next) setBundle((old) => (old?.number === next.number ? old : next));
          return next !== null && next.number >= (pendingNumber ?? 0);
        })
        .catch(() => false),
    [bridge, pendingNumber],
  );

  return { supported, bundle, status, loading, sync, pendingNumber, apply };
}
