// Rotasi interface Mode Tunggal (jembatan v19, `ROUTER_ROTATION_BRIDGE_VERSION`, fase 6 potongan): pindah port
// aktif router jump tanpa colok-cabut kabel. BEDA dari `useRouter`/pola `onChange` lain: `routerRotation` TIDAK
// punya `onChange` (task 5) -- status hanya dimuat saat `brandId` berubah, atau diperbarui OPTIMISTIK setelah
// `switchTo` sukses (lihat di bawah), tanpa polling latar (operator memicu sendiri lewat tombol/dropdown).

import {
  ROUTER_BRAND_MOVE_BRIDGE_VERSION,
  ROUTER_ROTATION_BRIDGE_VERSION,
} from '@countrylock/bridge-channels';
import type {
  QcBridge,
  RotationResult,
  RotationStatus,
  RouterInterface,
} from '@countrylock/bridge-contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

export function supportsRouterRotation(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    bridge.version >= ROUTER_ROTATION_BRIDGE_VERSION &&
    typeof bridge.routerRotation === 'object' &&
    bridge.routerRotation !== null
  );
}

/** Jembatan bisa memindahkan port ke bridge Merk lain (v21); tanpa itu Merk beda bridge tetap dikunci. */
export function supportsBrandMove(bridge: QcBridge | null): bridge is QcBridge {
  return supportsRouterRotation(bridge) && bridge.version >= ROUTER_BRAND_MOVE_BRIDGE_VERSION;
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
  /** Port tujuan `switchTo` terakhir yang sukses: membedakan "port dipindah" dari "port akhirnya terbaca". */
  movedTo: string | null;
  /** Baca ulang status, kandidat, dan daftar interface. */
  reload(): void;
  /** Pindahkan `port` dari bridge Merk `fromBrandId` ke bridge Merk `toBrandId`. */
  moveTo(
    fromBrandId: string,
    toBrandId: string,
    port: string,
    routerKey: string,
  ): Promise<RotationResult>;
  /** `false` = gagal disimpan di proses utama; tidak pernah menolak. */
  setCandidates(selected: string[]): Promise<boolean>;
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
  const [movedTo, setMovedTo] = useState<string | null>(null);
  const aliveRef = useRef(true);
  // I-3 (review akhir): `switching` STATE React tidak sinkron -- dua klik sangat cepat (sebelum React sempat
  // me-render ulang closure `switchTo` setelah `setSwitching(true)` yang pertama) berdua membaca closure LAMA
  // yang sama dengan `switching === false`, lolos gerbang A3 di sisi klien. `switchingRef` dibaca DAN diset
  // LANGSUNG (bukan lewat setState), jadi benar seketika pada klik kedua walau belum ada render.
  const switchingRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadInterfaces = useCallback(() => {
    if (!supported) return;
    bridge.routerRotation
      .interfaces()
      .then((next) => {
        // Router tak terbaca juga menghasilkan daftar kosong; jangan menimpa daftar yang sudah baik.
        if (aliveRef.current && next.length > 0) setInterfaces(next);
      })
      .catch(() => undefined);
  }, [bridge, supported]);

  useEffect(loadInterfaces, [loadInterfaces]);

  const loadStatusAndCandidates = useCallback(() => {
    if (!supported || !brandId) return;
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

  useEffect(() => {
    if (!supported || !brandId) {
      setStatus(null);
      setCandidatesState([]);
      setComputerPort(null);
      return;
    }
    loadStatusAndCandidates();
  }, [supported, brandId, loadStatusAndCandidates]);

  const reload = useCallback(() => {
    loadStatusAndCandidates();
    loadInterfaces();
  }, [loadStatusAndCandidates, loadInterfaces]);

  useEffect(() => {
    // I-4a (review akhir): operator bisa berpindah tab/aplikasi lama (mis. WinBox) dan mengubah router di luar
    // sepengetahuan aplikasi ini; tanpa ini status/candidates bisa tampil basi sampai `brandId` berganti.
    if (!supported || !brandId) return;
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [supported, brandId, reload]);

  const switchTo = useCallback(
    async (target: string): Promise<RotationResult> => {
      // Minor (review akhir): transaksi sedang berjalan -> 'busy' (tepat, bukan menyesatkan seolah router tak
      // terjangkau); tak didukung/tanpa Merk aktif -> 'unreachable' (rotasi memang tak berlaku sama sekali).
      if (switchingRef.current) return { ok: false, outcome: 'busy' };
      if (!supported || !brandId) return { ok: false, outcome: 'unreachable' };
      switchingRef.current = true;
      setSwitching(true);
      try {
        // I-2 (review akhir): panggilan IPC yang reject (bukan mengembalikan `{ok:false}`) TIDAK boleh melempar
        // ke pemanggil -- G6 (`runInject` di `use-country-lock.ts`) memanggil `switchTo` tanpa try/catch, jadi
        // exception yang lolos di sini membuat `injecting` macet `true` selamanya. Kontrak hasil layanan
        // (`RotationResult`) sudah "never throw"; hook ini menegakkan kontrak yang sama di batas IPC.
        const result = await bridge.routerRotation
          .switchTo(brandId, target)
          .catch((): RotationResult => ({ ok: false, outcome: 'unreachable' }));
        // Pembaruan optimistik (temuan review plan, putaran advisor() keempat): `active` sudah LULUS verifikasi
        // `detectDrift === 'none'` di layanan (task 4), bukan tebakan -- tanpa ini `status.activePort` tetap
        // menunjuk posisi LAMA sampai dipanggil ulang, dan task 8 (G6) akan menargetkan ULANG interface yang
        // sama tiap kali inject sukses alih-alih maju ke kandidat berikutnya.
        if (result.ok) {
          toast.success(`Interface aktif: ${result.active}`);
          if (aliveRef.current) setMovedTo(result.active);
          if (aliveRef.current)
            setStatus((prev) => (prev ? { ...prev, activePort: result.active } : prev));
          // Port dapat berpindah bridge: daftar port dibaca ulang.
          loadInterfaces();
        } else {
          toast.error(`Interface belum pindah ke ${target}`, {
            description:
              result.outcome === 'busy'
                ? 'Router sedang dipakai proses lain. Coba lagi setelah selesai.'
                : 'Cek koneksi router dan interface aktif.',
          });
          // I-4a (review akhir): transaksi gagal bisa menyisakan drift NYATA di router (mis. 'half' -- port
          // lama dan baru sama-sama aktif, lihat `switchTo` layanan task 4) yang tidak bisa ditebak dari hasil
          // `{ok:false}` saja. Baca ulang `status()` dari router, bukan membiarkan state lama (yang sudah basi)
          // tetap tampil seolah tak terjadi apa-apa.
          reload();
        }
        return result;
      } finally {
        switchingRef.current = false;
        if (aliveRef.current) setSwitching(false);
      }
    },
    [bridge, supported, brandId, reload, loadInterfaces],
  );

  const moveTo = useCallback(
    async (
      fromBrandId: string,
      toBrandId: string,
      port: string,
      routerKey: string,
    ): Promise<RotationResult> => {
      if (switchingRef.current) return { ok: false, outcome: 'busy' };
      if (!supportsBrandMove(bridge)) return { ok: false, outcome: 'unreachable' };
      switchingRef.current = true;
      setSwitching(true);
      try {
        const result = await bridge.routerRotation
          .moveTo(fromBrandId, toBrandId, port, routerKey)
          .catch((): RotationResult => ({ ok: false, outcome: 'unreachable' }));
        // Gagal bisa menyisakan port di luar bridge: baca ulang keadaan nyata untuk Merk yang tetap dipilih.
        if (!result.ok) loadStatusAndCandidates();
        // Keanggotaan bridge berubah: tanpa ini dialog kandidat menganggap port masih milik bridge lama.
        loadInterfaces();
        return result;
      } finally {
        switchingRef.current = false;
        if (aliveRef.current) setSwitching(false);
      }
    },
    [bridge, loadStatusAndCandidates, loadInterfaces],
  );

  const setCandidates = useCallback(
    async (selected: string[]) => {
      setCandidatesState(selected);
      // I-2 (review akhir): `.catch` menangkap REJECT dari panggilan fire-and-forget ini -- tanpa ini, IPC yang
      // reject jadi unhandled promise rejection (bukan exception sinkron, karena fungsi `setCandidates` ini
      // sendiri sync dan tak pernah `await`, tapi promise-nya tetap mengotori proses/konsol bila tak ditangani).
      if (!supported || !brandId) return true;
      return bridge.routerRotation.setCandidates(brandId, selected).then(
        () => true,
        () => false,
      );
    },
    [bridge, supported, brandId],
  );

  return {
    status,
    interfaces,
    candidates,
    computerPort,
    switchTo,
    moveTo,
    movedTo,
    reload,
    setCandidates,
    switching,
  };
}
