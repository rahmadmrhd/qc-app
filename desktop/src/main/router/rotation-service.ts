// Layanan rotasi interface Mode Tunggal (fase 6 potongan): transaksi berjurnal (tulis `RotationJournal` SEBELUM
// mengubah apa pun di router, hapus SETELAH verifikasi) di atas gerbang sibuk GABUNGAN milik pemanggil
// (`tryAcquire`/`release`, dibangun task 6 di atas `routerSyncBusy()` yang SUDAH ADA -- bukan predikat baru).
// Pola "layanan disuntik dependensi, tak pernah melempar" sama dengan `credential-rotation.ts` di modul ini.
//
// `options`/`routerKey` adalah parameter PER PANGGILAN (bukan konstruksi) -- kredensial router dapat berubah
// antar panggilan (rotasi kredensial dapat mengganti sandi kapan saja), jadi pemanggil (task 6) meresolusinya
// FRESH tiap panggilan, sama seperti `routerSync*` yang sudah ada di `ipc.ts`.
//
// `bridgeName` JUGA parameter per panggilan, BUKAN dependensi: bridge Mode Tunggal bergantung Merk aktif
// (`ClProfile.modes.single.interfaceBridge`), dan proses utama hanya tahu Merk lewat `brandId` yang dikirim
// renderer per panggilan -- jadi kunci store (candidate/journal) adalah STRING OPAK `storeKey(routerKey,
// bridgeName)`, bukan `routerKey` saja, supaya dua Merk dengan bridge Mode Tunggal berbeda pada router yang
// SAMA tidak saling menimpa kandidat atau jurnal satu sama lain. `rotation-store.ts` sendiri tak tahu/tak
// peduli bentuk kuncinya (lihat komentar di sana) -- hanya cara layanan ini MEMANGGILNYA yang berubah.

import {
  type BridgePortEntry,
  defaultCandidates,
  detectDrift,
  planSwitch,
  type RotationResult,
  type RotationStatus,
  type RouterInterface,
} from '@countrylock/router';
import {
  type addBridgePort,
  type clearArp,
  type listBridgeHosts,
  type listBridgePorts,
  type listInterfaces,
  type listPortConflicts,
  type ProbeRouterOptions,
  type removeBridgePort,
  SAFE_INTERFACE_NAME,
} from './rest-client';
import type { RotationStore } from './rotation-store';

export interface RotationServiceDeps {
  rest: {
    listInterfaces: typeof listInterfaces;
    listBridgePorts: typeof listBridgePorts;
    addBridgePort: typeof addBridgePort;
    removeBridgePort: typeof removeBridgePort;
    clearArp: typeof clearArp;
    listBridgeHosts: typeof listBridgeHosts;
    listPortConflicts: typeof listPortConflicts;
  };
  store: RotationStore;
  tryAcquire(): boolean;
  release(): void;
  computerPort(options: ProbeRouterOptions): Promise<string | null>;
}

export interface RotationService {
  interfaces(options: ProbeRouterOptions): Promise<RouterInterface[]>;
  switchTo(
    options: ProbeRouterOptions,
    routerKey: string,
    bridgeName: string,
    target: string,
  ): Promise<RotationResult>;
  /** Ganti Merk beda bridge: pindahkan `port` dari `fromBridge` ke `toBridge` (keputusan pemilik 2026-12-23). */
  moveBridge(
    options: ProbeRouterOptions,
    routerKey: string,
    fromBridge: string,
    toBridge: string,
    port: string,
  ): Promise<RotationResult>;
  status(
    options: ProbeRouterOptions,
    routerKey: string,
    bridgeName: string,
  ): Promise<RotationStatus>;
  candidates(
    options: ProbeRouterOptions,
    routerKey: string,
    bridgeName: string,
  ): Promise<{ computerPort: string | null; selected: string[] }>;
  setCandidates(routerKey: string, bridgeName: string, selected: string[]): void;
}

/** Kunci GABUNGAN store (Catatan task 4 butir 4) -- string opak, bukan kontrak `RotationStore`. Separator
 *  `\u001f` (unit separator), BUKAN `:` (Minor, review akhir): `routerKey` adalah `sn:<serial>` (keputusan
 *  pemilik 2026-12-14, `desktop/src/main/index.ts` `resolveRouterKey`) atau cadangan `ib:<identity>::<board>`
 *  untuk router tanpa serial -- cadangan itu MASIH memuat `:`, jadi `:` sebagai pemisah bisa membuat DUA
 *  pasangan (routerKey, bridgeName) berbeda menghasilkan string gabungan sama persis (mis. `'ib:a:b'`+`'c'` vs
 *  `'ib:a'`+`'b:c'`), saling menimpa kandidat/jurnal satu sama lain. `\u001f` tak mungkin muncul di identity
 *  RouterOS, serial number, atau nama bridge biasa; pola yang sama dipakai kursor gabungan `key`+`id` di server
 *  (lihat CLAUDE.md "kursor daftar item"). */
export function storeKey(routerKey: string, bridgeName: string): string {
  return `${routerKey}\u001f${bridgeName}`;
}

/** Port non-komputer SAAT INI di `bridgeName`, urutan apa adanya dari `ports` -- dipakai mengisi `from` jurnal
 *  (Step 4 butir 5). Kosong (belum ada port non-komputer sama sekali) -> `''` (router belum pernah
 *  dikonfigurasi di bridge ini; informasi diagnostik, bukan sesuatu yang dibaca ulang logika rotasi). */
function currentNonComputerPort(
  ports: BridgePortEntry[],
  computerPort: string,
  bridgeName: string,
): string {
  const found = ports.find((p) => p.bridge === bridgeName && p.interface !== computerPort);
  return found?.interface ?? '';
}

export function createRotationService(deps: RotationServiceDeps): RotationService {
  // Minor (review akhir): `RotationStatus.switching` dilaporkan `status()` -- tanpa ini field itu selalu
  // `false` (dead field) walau ada transaksi `switchTo` sungguhan berjalan untuk (routerKey, bridgeName) itu.
  // Keyed per `storeKey`, bukan satu flag global, supaya transaksi di router/bridge LAIN tidak ikut dilaporkan.
  const inFlightKeys = new Set<string>();

  async function switchTo(
    options: ProbeRouterOptions,
    routerKey: string,
    bridgeName: string,
    target: string,
  ): Promise<RotationResult> {
    if (!deps.tryAcquire()) return { ok: false, outcome: 'busy' };
    const key = storeKey(routerKey, bridgeName);
    inFlightKeys.add(key);
    try {
      const computerPort = await deps.computerPort(options);
      if (computerPort === null) return { ok: false, outcome: 'unreachable' };
      // C-1 (review akhir): target === port komputer ditolak EKSPLISIT di sini, SEBELUM membaca/menulis apa pun
      // ke router. `planSwitch` sendiri sudah menjaga ini (kembali `[]`), tetapi `[]` juga berarti "target sudah
      // aktif" yang di sini akan disalahartikan sebagai sukses seketika (baris di bawah) -- padahal target itu
      // sendiri tidak valid sebagai port perangkat. Renderer tidak tepercaya (plan), jadi gerbang ini tak boleh
      // hanya mengandalkan UI menyaring pilihan.
      if (target === computerPort) return { ok: false, outcome: 'verify-failed' };

      // Review PR 217-221: renderer tak tepercaya, jadi target harus port ethernet FISIK yang ada di router; nama
      // lain yang lolos format (uplink/WAN, bridge, VLAN) tidak boleh ikut dimasukkan ke bridge Mode Tunggal.
      const known = await deps.rest.listInterfaces(options);
      if (!known.ok) return { ok: false, outcome: 'unreachable' };
      if (!known.interfaces.some((iface) => iface.name === target && iface.type === 'ether')) {
        return { ok: false, outcome: 'verify-failed' };
      }
      const conflicts = await deps.rest.listPortConflicts(options);
      if (!conflicts.ok) return { ok: false, outcome: 'unreachable' };
      if (conflicts.blocked.has(target)) return { ok: false, outcome: 'verify-failed' };

      const before = await deps.rest.listBridgePorts(options);
      if (!before.ok) return { ok: false, outcome: 'unreachable' };

      const plan = planSwitch(target, before.ports, computerPort, bridgeName);
      if (plan.length === 0) {
        // Target sudah aktif: jurnal basi dari rotasi gagal sebelumnya (mis. dipulihkan manual) tak boleh membuat
        // `status()` melaporkan `diverged` terus (review PR 217-221).
        deps.store.journal.clear(key);
        return { ok: true, active: target };
      }

      deps.store.journal.set(key, {
        from: currentNonComputerPort(before.ports, computerPort, bridgeName),
        to: target,
        bridge: bridgeName,
        startedAt: new Date().toISOString(),
      });

      for (const step of plan) {
        if (step.op === 'add') {
          const result = await deps.rest.addBridgePort(options, {
            bridge: step.bridge,
            interface: step.interface,
          });
          if (!result.ok) {
            // Target sudah dilepas dari bridge asalnya: kembalikan, jangan tinggalkan port di luar bridge.
            const from = plan.find((s) => s.op === 'remove' && s.interface === step.interface);
            if (from?.op === 'remove') {
              await deps.rest.addBridgePort(options, {
                bridge: from.bridge,
                interface: from.interface,
              });
            }
            return { ok: false, outcome: 'unreachable' };
          }
        } else if (step.op === 'remove') {
          const result = await deps.rest.removeBridgePort(options, step.id);
          if (!result.ok) return { ok: false, outcome: 'unreachable' };
        } else {
          // I-6 (review akhir): clear-arp hanya membersihkan CACHE ARP router, bukan langkah struktural port --
          // bila gagal, port sudah terlanjur berpindah (add/remove sebelumnya sukses). Melaporkan rotasi gagal di
          // sini padahal port sudah pindah menyesatkan operator ("tetap di posisi semula" itu salah) dan tidak
          // memperbarui `activePort`. Best-effort: lanjut ke verifikasi di bawah, yang benar-benar menentukan
          // hasil (`detectDrift`).
          await deps.rest.clearArp(options);
        }
      }

      const after = await deps.rest.listBridgePorts(options);
      if (!after.ok) return { ok: false, outcome: 'unreachable' };
      if (detectDrift(after.ports, target, computerPort, bridgeName) !== 'none') {
        return { ok: false, outcome: 'verify-failed' };
      }

      deps.store.journal.clear(key);
      return { ok: true, active: target };
    } finally {
      inFlightKeys.delete(key);
      deps.release();
    }
  }

  /**
   * Berbeda dari `switchTo`, urutannya hapus dulu baru tambah: RouterOS hanya mengizinkan satu interface menjadi port
   * satu bridge. Karena itu kegagalan menambah dikembalikan ke `fromBridge`. Hasil ditentukan pembacaan ulang router,
   * bukan jawaban tiap perintah (jawaban dapat hilang walau router sudah berubah). Jurnal ada di kunci `fromBridge`
   * karena Merk tetap yang lama bila gagal: baris Interface-nya yang memperlihatkan sisa kegagalan.
   */
  async function moveBridge(
    options: ProbeRouterOptions,
    routerKey: string,
    fromBridge: string,
    toBridge: string,
    port: string,
  ): Promise<RotationResult> {
    if (!deps.tryAcquire()) return { ok: false, outcome: 'busy' };
    const key = storeKey(routerKey, fromBridge);
    inFlightKeys.add(key);
    try {
      const computerPort = await deps.computerPort(options);
      if (computerPort === null) return { ok: false, outcome: 'unreachable' };
      // Nama yang ditolak klien REST harus ketahuan di sini: sesudah port dihapus, penambahan dan pengembaliannya
      // sama-sama akan ditolak dan port tertinggal di luar bridge.
      const writable = [fromBridge, toBridge, port].every((name) => SAFE_INTERFACE_NAME.test(name));
      if (!writable || port === computerPort || fromBridge === toBridge) {
        return { ok: false, outcome: 'verify-failed' };
      }
      const known = await deps.rest.listInterfaces(options);
      const before = await deps.rest.listBridgePorts(options);
      if (!known.ok || !before.ok) return { ok: false, outcome: 'unreachable' };

      // Renderer tak tepercaya: hanya satu-satunya port perangkat fisik di bridge lama yang boleh pindah, dan hanya ke
      // bridge yang belum punya port perangkat (dua port aktif = drift 'half').
      const devicePorts = (bridge: string) =>
        before.ports.filter((p) => p.bridge === bridge && p.interface !== computerPort);
      const sources = devicePorts(fromBridge);
      const source = sources[0];
      if (
        source === undefined ||
        sources.length > 1 ||
        source.interface !== port ||
        devicePorts(toBridge).length > 0 ||
        !known.interfaces.some((iface) => iface.name === port && iface.type === 'ether')
      ) {
        return { ok: false, outcome: 'verify-failed' };
      }

      deps.store.journal.set(key, {
        from: port,
        to: port,
        bridge: fromBridge,
        startedAt: new Date().toISOString(),
      });

      const removed = await deps.rest.removeBridgePort(options, source.id);
      const added = removed.ok
        ? await deps.rest.addBridgePort(options, { bridge: toBridge, interface: port })
        : null;

      let after = await deps.rest.listBridgePorts(options);
      if (!after.ok) after = await deps.rest.listBridgePorts(options);
      if (!after.ok) {
        // Buta, tetapi aman: bila port ternyata sudah masuk bridge baru, RouterOS menolak penambahan kedua ini.
        // Hapus yang "gagal" ikut dikembalikan: jawabannya bisa hilang walau router sudah menghapus.
        if (!added?.ok) {
          await deps.rest.addBridgePort(options, { bridge: fromBridge, interface: port });
        }
        return { ok: false, outcome: 'unreachable' };
      }
      let bridge = after.ports.find((p) => p.interface === port)?.bridge ?? null;
      if (bridge === toBridge) {
        await deps.rest.clearArp(options);
        deps.store.journal.clear(key);
        // Jurnal lama di bridge tujuan sudah tak berlaku; bila tersisa, `status()` melaporkan drift palsu.
        deps.store.journal.clear(storeKey(routerKey, toBridge));
        return { ok: true, active: port };
      }
      if (bridge === null) {
        const restored = await deps.rest.addBridgePort(options, {
          bridge: fromBridge,
          interface: port,
        });
        if (restored.ok) bridge = fromBridge;
      }
      if (bridge === fromBridge) deps.store.journal.clear(key);
      return { ok: false, outcome: 'verify-failed' };
    } finally {
      inFlightKeys.delete(key);
      deps.release();
    }
  }

  async function status(
    options: ProbeRouterOptions,
    routerKey: string,
    bridgeName: string,
  ): Promise<RotationStatus> {
    const key = storeKey(routerKey, bridgeName);
    const journal = deps.store.journal.get(key);
    const ports = await deps.rest.listBridgePorts(options);
    if (!ports.ok) {
      // I-5 (review akhir): router tak terjangkau = status TIDAK DIKETAHUI, bukan "menyimpang" -- melaporkan
      // 'diverged' di sini memunculkan banner drift palsu tiap kali koneksi putus sesaat. Jurnal TETAP apa
      // adanya (tak dibuang): kita belum tahu apakah transaksi sebelumnya benar-benar selesai atau tidak.
      return { activePort: null, switching: inFlightKeys.has(key), drift: 'none', journal };
    }
    const computerPort = await deps.computerPort(options);
    if (computerPort === null) {
      // I-5 (review akhir): tanpa tahu port komputer, `detectDrift` akan menghitungnya sebagai port
      // PERANGKAT dan melaporkan 'half'/'diverged' palsu (lihat tes). Status tidak diketahui, bukan drift nyata.
      return { activePort: null, switching: inFlightKeys.has(key), drift: 'none', journal };
    }
    const activePort = currentNonComputerPort(ports.ports, computerPort, bridgeName) || null;
    const drift = detectDrift(ports.ports, journal?.to ?? null, computerPort, bridgeName);
    if (drift === 'none' && journal !== null) {
      // Temuan review plan (Catatan butir 3): router SUDAH sampai di tujuan jurnal -- jurnal basi, bukan drift
      // nyata (mis. verifikasi langkah terakhir switchTo gagal karena jaringan terputus SESAAT SETELAH router
      // benar-benar berpindah). Bersihkan, jangan sekadar sembunyikan dari hasil.
      deps.store.journal.clear(key);
      return { activePort, switching: inFlightKeys.has(key), drift: 'none', journal: null };
    }
    return { activePort, switching: inFlightKeys.has(key), drift, journal };
  }

  async function interfaces(options: ProbeRouterOptions): Promise<RouterInterface[]> {
    const [list, ports, conflicts] = await Promise.all([
      deps.rest.listInterfaces(options),
      deps.rest.listBridgePorts(options),
      deps.rest.listPortConflicts(options),
    ]);
    if (!list.ok || !ports.ok || !conflicts.ok) return [];
    const bridgeByInterface = new Map<string, string>();
    for (const port of ports.ports) bridgeByInterface.set(port.interface, port.bridge);
    return list.interfaces.map((iface) => {
      const blocked = conflicts.blocked.get(iface.name);
      return {
        ...iface,
        bridge: bridgeByInterface.get(iface.name) ?? null,
        ...(blocked === undefined ? {} : { blocked }),
      };
    });
  }

  async function candidates(
    options: ProbeRouterOptions,
    routerKey: string,
    bridgeName: string,
  ): Promise<{ computerPort: string | null; selected: string[] }> {
    const computerPort = await deps.computerPort(options);
    const stored = deps.store.candidates.get(storeKey(routerKey, bridgeName)) ?? [];
    // C-1 (review akhir): buang port komputer SAAT INI dari hasil, walau tersimpan sebagai kandidat (mis.
    // operator memindah kabel PC ke port yang dulu dicentang) -- renderer memakai daftar ini apa adanya untuk
    // menampilkan dan untuk G6, jadi penyaringan di sini mencegah port komputer pernah jadi target rotasi
    // lewat jalur ini, selain gerbang di `switchTo` sendiri.
    if (computerPort === null) return { computerPort, selected: stored };
    const saved = stored.filter((name) => name !== computerPort);
    // Belum pernah disimpan: pakai usulan yang sama dengan yang dicentang dialog, supaya panah dan rotasi otomatis
    // langsung bekerja tanpa harus membuka dialog. Usulan tidak disimpan.
    const selected =
      saved.length > 0
        ? saved
        : defaultCandidates(await interfaces(options), computerPort, bridgeName);
    return { computerPort, selected };
  }

  function setCandidates(routerKey: string, bridgeName: string, selected: string[]): void {
    deps.store.candidates.set(storeKey(routerKey, bridgeName), selected);
  }

  return { interfaces, switchTo, moveBridge, status, candidates, setCandidates };
}
