// Penampil web perangkat di desktop (jembatan v16, `DEVICE_WEB_BRIDGE_VERSION`). Status dimiliki proses utama; hook ini
// menampilkannya dan meneruskan perintah. Renderer hanya menyebut sasaran (merk atau MAC) dan kotak letak: tak pernah URL
// atau IP. Jembatan lama tak punya `deviceWeb`: hook mengembalikan `supported: false` dan tak memanggil apa pun.

import {
  DEVICE_WEB_BRIDGE_VERSION,
  DEVICE_WEB_EXTERNAL_BRIDGE_VERSION,
} from '@countrylock/bridge-channels';
import type {
  DeviceWebStatus,
  DeviceWebTarget,
  QcBridge,
  Rect,
} from '@countrylock/bridge-contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

export function supportsDeviceWeb(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    bridge.version >= DEVICE_WEB_BRIDGE_VERSION &&
    typeof bridge.deviceWeb === 'object' &&
    bridge.deviceWeb !== null
  );
}

export interface UseDeviceWeb {
  supported: boolean;
  status: DeviceWebStatus | null;
  /**
   * Bertambah tiap `open` (tampilan baru di proses utama tak punya kotak letak): panel mengirim ulang kotaknya walau
   * tak berubah dari yang terakhir dikirim.
   */
  openSeq: number;
  open(target: DeviceWebTarget): Promise<void>;
  /** Tiada di jembatan tanpa fungsi ini (< v28). */
  openExternal?: () => void;
  reload(): void;
  close(): void;
  /** `true` bila proses utama menerima kotak; `false` bila ditolak atau gagal (pemanggil mencoba lagi nanti). */
  setBounds(rect: Rect): Promise<boolean>;
  setVisible(visible: boolean): void;
}

const OPEN_FAILED: DeviceWebStatus = {
  state: 'failed',
  host: null,
  visible: false,
  error: 'Perangkat tidak dapat dibuka',
};

/**
 * Memuat status awal dan berlangganan perubahan (pengumuman proses utama lebih baru daripada `status()` awal). Penampil
 * ditutup saat hook dilepas: pindah rute di dalam aplikasi bukan navigasi bingkai utama, jadi proses utama tak
 * menutupnya sendiri.
 */
export function useDeviceWeb(bridge: QcBridge): UseDeviceWeb {
  const supported = supportsDeviceWeb(bridge);
  const [status, setStatus] = useState<DeviceWebStatus | null>(null);
  const [openSeq, setOpenSeq] = useState(0);
  /** Nomor permintaan open/close terbaru: balasan permintaan yang lebih lama dibuang. */
  const requestRef = useRef(0);
  const freshRef = useRef(0);
  const aliveRef = useRef(true);

  const accept = useCallback((next: DeviceWebStatus) => {
    freshRef.current += 1;
    if (aliveRef.current) setStatus(next);
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    if (!supported) return;
    freshRef.current = 0;
    const stop = bridge.deviceWeb.onChange(accept);
    bridge.deviceWeb
      .status()
      .then((next) => {
        if (aliveRef.current && freshRef.current === 0) setStatus(next);
      })
      .catch(() => undefined);
    return () => {
      aliveRef.current = false;
      stop();
      bridge.deviceWeb.close().catch(() => undefined);
    };
  }, [bridge, supported, accept]);

  const open = useCallback(
    async (target: DeviceWebTarget) => {
      if (!supported) return;
      setOpenSeq((value) => value + 1);
      requestRef.current += 1;
      const mine = requestRef.current;
      try {
        const reply = await bridge.deviceWeb.open(target);
        if (mine === requestRef.current) accept(reply);
      } catch {
        if (mine === requestRef.current) accept(OPEN_FAILED);
      }
    },
    [bridge, supported, accept],
  );

  const reload = useCallback(() => {
    if (!supported) return;
    bridge.deviceWeb
      .reload()
      .then(accept)
      .catch(() => undefined);
  }, [bridge, supported, accept]);

  const close = useCallback(() => {
    if (!supported) return;
    // Menutup membatalkan balasan open yang masih tertunda (tak boleh menghidupkan status lama).
    requestRef.current += 1;
    bridge.deviceWeb
      .close()
      .then(accept)
      .catch(() => undefined);
  }, [bridge, supported, accept]);

  const setBounds = useCallback(
    async (rect: Rect): Promise<boolean> => {
      if (!supported) return false;
      try {
        await bridge.deviceWeb.setBounds(rect);
        return true;
      } catch {
        // Tak ditelan diam-diam: pemanggil tahu kotak belum diterima dan tidak menganggapnya terkirim.
        return false;
      }
    },
    [bridge, supported],
  );

  const setVisible = useCallback(
    (visible: boolean) => {
      if (supported) bridge.deviceWeb.setVisible(visible).catch(() => undefined);
    },
    [bridge, supported],
  );

  const canOpenExternal =
    supported &&
    bridge.version >= DEVICE_WEB_EXTERNAL_BRIDGE_VERSION &&
    typeof bridge.deviceWeb.openExternal === 'function';
  const openExternal = useCallback(() => {
    bridge.deviceWeb.openExternal?.().catch(() => toast.error('Peramban tidak dapat dibuka.'));
  }, [bridge]);

  return {
    supported,
    status,
    openSeq,
    open,
    reload,
    close,
    setBounds,
    setVisible,
    ...(canOpenExternal ? { openExternal } : {}),
  };
}
