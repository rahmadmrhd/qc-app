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
import { toast } from 'sonner';

export const MODE_APPLIED: Record<RouterMode, string> = {
  single: 'Router sudah dalam mode Tunggal',
  multi: 'Router sudah dalam mode Multi, semua port aktif',
};

export const MODE_FAILURE: Record<Extract<RouterModeResult, { ok: false }>['outcome'], string> = {
  busy: 'Router sedang dipakai proses lain. Coba lagi setelah selesai.',
  unreachable: 'Router berhenti menjawab. Cek kabel dan daya router, lalu coba lagi.',
  'verify-failed': 'Sesudah diterapkan, keadaan router belum sesuai. Coba lagi.',
  'invalid-ports':
    'Tidak ada port yang bisa dipakai. Port komputer dan port berkonfigurasi sendiri tidak ikut.',
};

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

/**
 * Port aktif mode Tunggal (keputusan pemilik 2026-12-28): kandidat teratas yang ada perangkatnya. Belum ada perangkat di
 * kandidat mana pun = port yang sekarang aktif bila ia kandidat, selain itu kandidat teratas.
 */
export function pickActivePort(
  ports: RouterModeStatus['ports'],
  candidates: ReadonlySet<string>,
): string | null {
  const offered = ports.filter((port) => candidates.has(port.name));
  const picked =
    offered.find((port) => port.running) ?? offered.find((port) => port.active) ?? offered[0];
  return picked?.name ?? null;
}

export interface UseRouterMode {
  /** Baca status router saat ini, tanpa mengubah yang tampil. */
  read(): Promise<RouterModeStatus | null>;
  dialogOpen: boolean;
  setDialogOpen(open: boolean): void;
  /** Operator baru berganti mode: bila router belum sesuai, `start` dijalankan begitu keadaannya terbaca. */
  offer(target: RouterMode): void;
  /** Tunggal: buka dialog pilih port. Multi: langsung terapkan; ada port di bridge lain = dialog konfirmasi dulu. */
  start(): void;
  applying: boolean;
  apply(ports: string[]): Promise<RouterModeResult>;
}

export function useRouterMode(input: {
  bridge: QcBridge;
  brandId: string | null;
  mode: RouterMode;
  /** Bundel lain dapat mengubah atau meniadakan sasaran mode, jadi keadaan lama dibuang. */
  bundleNumber: number | null;
  /** Router terbaca dan tidak sedang diperiksa; tiap kali kembali `true` keadaannya dibaca ulang. */
  ready: boolean;
  /** Port sedang dipindah: bacaan di tengahnya menyesatkan. */
  switching: boolean;
  /** Berubah = baca ulang (port aktif berpindah, inject ditahan proses utama). */
  refreshKey: string;
  setStatus(status: RouterModeStatus | null): void;
  /** Port router baru saja berubah. */
  onApplied(): void;
}): UseRouterMode {
  const { bridge, brandId, mode, bundleNumber, ready, switching, refreshKey, setStatus } = input;
  const supported = supportsRouterMode(bridge);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const startRef = useRef<() => void>(() => undefined);
  const onAppliedRef = useRef(input.onApplied);
  onAppliedRef.current = input.onApplied;
  /** Mode yang dipilih operator dan masih menunggu keadaan router terbaca. */
  const offerRef = useRef<RouterMode | null>(null);
  /** Hanya bacaan terbaru yang boleh dipakai. */
  const turnRef = useRef(0);
  /** Multi: ada port di bridge lain yang pemindahannya perlu disetujui. */
  const foreignRef = useRef(false);

  const load = useCallback(async () => {
    if (!supported || brandId === null) return;
    turnRef.current += 1;
    const turn = turnRef.current;
    const next = await bridge.routerMode.status(brandId, mode).catch(() => null);
    if (turnRef.current !== turn) return;
    // Gagal dibaca: yang terakhir diketahui tetap menahan, supaya peringatan tidak hilang saat router terputus.
    if (next === null) return;
    foreignRef.current = next.ports.some((port) => port.from !== undefined);
    setStatus(next);
    if (offerRef.current === null) return;
    offerRef.current = null;
    // Multi: port di bridge lain tak menahan inject, tetapi tetap ditawarkan lewat dialog.
    if (next.mismatches.length > 0 || (mode === 'multi' && foreignRef.current)) startRef.current();
  }, [bridge, supported, brandId, mode, setStatus]);
  /** Milik Merk dan mode yang sedang tampil; penerapan yang selesai sesudah layar berpindah memakai yang ini. */
  const loadRef = useRef(load);
  loadRef.current = load;

  // Keadaan milik Merk, mode, atau bundel lain tidak boleh menahan atau membolehkan yang sekarang.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Merk, mode, dan bundel sengaja menjadi pemicu
  useEffect(() => {
    // Mode berganti sendiri (Tipe tak lagi paralel): cukup peringatan, tawaran operator dibatalkan.
    if (offerRef.current !== mode) offerRef.current = null;
    setStatus(null);
    foreignRef.current = false;
    setDialogOpen(false);
    return () => {
      turnRef.current += 1;
    };
  }, [brandId, mode, bundleNumber, setStatus]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `refreshKey` dan bundel sengaja menjadi pemicu
  useEffect(() => {
    if (ready && !switching) void load();
  }, [ready, switching, refreshKey, bundleNumber, load]);

  const offer = useCallback((target: RouterMode) => {
    offerRef.current = target;
  }, []);

  const apply = useCallback(
    async (ports: string[]): Promise<RouterModeResult> => {
      if (!supported || brandId === null) return { ok: false, outcome: 'unreachable' };
      const result = await bridge.routerMode
        .apply(brandId, mode, ports)
        .catch((): RouterModeResult => ({ ok: false, outcome: 'unreachable' }));
      // Gagal pun dibaca ulang: sebagian perubahan mungkin sudah masuk.
      await loadRef.current();
      return result;
    },
    [bridge, supported, brandId, mode],
  );

  const start = useCallback(async () => {
    if (mode === 'single' || foreignRef.current) {
      setDialogOpen(true);
      return;
    }
    setApplying(true);
    const result = await apply([]);
    setApplying(false);
    // Layar sudah berpindah Merk atau mode: hasilnya bukan untuk yang sekarang tampil.
    if (startRef.current !== start) return;
    if (result.ok) {
      toast.success(MODE_APPLIED.multi);
      onAppliedRef.current();
    } else {
      toast.error('Mode Multi belum diterapkan di router', {
        description: MODE_FAILURE[result.outcome] ?? MODE_FAILURE['verify-failed'],
      });
    }
  }, [apply, mode]);
  startRef.current = start;

  const read = useCallback(
    async () =>
      !supported || brandId === null
        ? null
        : bridge.routerMode.status(brandId, mode).catch(() => null),
    [bridge, supported, brandId, mode],
  );

  return { read, dialogOpen, setDialogOpen, offer, start, applying, apply };
}
