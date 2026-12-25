// Mode router (jembatan v23): apakah router jump sudah dalam mode yang dipakai layar, dan penerapannya. Status dipegang
// halaman (`status`/`setStatus`), karena penahan inject di `useCountryLock` membutuhkannya sebelum hook ini dipanggil.

import { ROUTER_MODE_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type {
  QcBridge,
  RouterMode,
  RouterModeResult,
  RouterModeStatus,
} from '@countrylock/bridge-contract';
import { modeMismatchMessage } from '@countrylock/router';
import { useCallback, useEffect, useRef, useState } from 'react';

export function supportsRouterMode(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    bridge.version >= ROUTER_MODE_BRIDGE_VERSION &&
    typeof bridge.routerMode === 'object' &&
    bridge.routerMode !== null
  );
}

/** Alasan mode router menahan inject; `null` = sesuai, atau belum diketahui (proses utama tetap memeriksa sendiri). */
export function routerModeBlockerOf(status: RouterModeStatus | null): string | null {
  return status !== null && status.mismatches.length > 0
    ? modeMismatchMessage(status.mode, status.mismatches)
    : null;
}

export interface UseRouterMode {
  dialogOpen: boolean;
  setDialogOpen(open: boolean): void;
  /** Operator baru berganti mode: bila router belum sesuai, dialog dibuka sendiri begitu keadaannya terbaca. */
  offer(): void;
  apply(ports: string[]): Promise<RouterModeResult>;
}

export function useRouterMode(input: {
  bridge: QcBridge;
  brandId: string | null;
  mode: RouterMode;
  /** Router terbaca dan tidak sedang diperiksa; tiap kali kembali `true` keadaannya dibaca ulang. */
  ready: boolean;
  /** Port sedang dipindah: bacaan di tengahnya menyesatkan. */
  switching: boolean;
  /** Berubah = baca ulang (port aktif berpindah, inject ditahan proses utama). */
  refreshKey: string;
  setStatus(status: RouterModeStatus | null): void;
}): UseRouterMode {
  const { bridge, brandId, mode, ready, switching, refreshKey, setStatus } = input;
  const supported = supportsRouterMode(bridge);
  const [dialogOpen, setDialogOpen] = useState(false);
  const offerRef = useRef(false);
  /** Hanya bacaan terbaru yang boleh dipakai. */
  const turnRef = useRef(0);

  const load = useCallback(async () => {
    if (!supported || brandId === null) return;
    turnRef.current += 1;
    const turn = turnRef.current;
    const next = await bridge.routerMode.status(brandId, mode).catch(() => null);
    if (turnRef.current !== turn) return;
    setStatus(next);
    if (next === null || !offerRef.current) return;
    offerRef.current = false;
    if (next.mismatches.length > 0) setDialogOpen(true);
  }, [bridge, supported, brandId, mode, setStatus]);

  // Keadaan milik Merk atau mode lain tidak boleh menahan atau membolehkan yang sekarang.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Merk dan mode sengaja menjadi pemicu
  useEffect(() => {
    setStatus(null);
    setDialogOpen(false);
    return () => {
      turnRef.current += 1;
    };
  }, [brandId, mode, setStatus]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `refreshKey` sengaja menjadi pemicu
  useEffect(() => {
    if (ready && !switching) void load();
  }, [ready, switching, refreshKey, load]);

  const offer = useCallback(() => {
    offerRef.current = true;
  }, []);

  const apply = useCallback(
    async (ports: string[]): Promise<RouterModeResult> => {
      if (!supported || brandId === null) return { ok: false, outcome: 'unreachable' };
      const result = await bridge.routerMode
        .apply(brandId, mode, ports)
        .catch((): RouterModeResult => ({ ok: false, outcome: 'unreachable' }));
      // Gagal pun dibaca ulang: sebagian perubahan mungkin sudah masuk.
      await load();
      return result;
    },
    [bridge, supported, brandId, mode, load],
  );

  return { dialogOpen, setDialogOpen, offer, apply };
}
