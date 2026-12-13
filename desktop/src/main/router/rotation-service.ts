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
  detectDrift,
  planSwitch,
  type BridgePortEntry,
  type RotationJournal,
  type RotationResult,
  type RotationStatus,
  type RouterInterface,
} from '@countrylock/router';
import type {
  addBridgePort,
  clearArp,
  listBridgeHosts,
  listBridgePorts,
  listInterfaces,
  ProbeRouterOptions,
  removeBridgePort,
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
  };
  store: RotationStore;
  tryAcquire(): boolean;
  release(): void;
  computerPort(options: ProbeRouterOptions): Promise<string | null>;
}

export interface RotationService {
  interfaces(options: ProbeRouterOptions): Promise<RouterInterface[]>;
  switchTo(options: ProbeRouterOptions, routerKey: string, bridgeName: string, target: string): Promise<RotationResult>;
  status(options: ProbeRouterOptions, routerKey: string, bridgeName: string): Promise<RotationStatus>;
  candidates(
    options: ProbeRouterOptions,
    routerKey: string,
    bridgeName: string,
  ): Promise<{ computerPort: string | null; selected: string[] }>;
  setCandidates(routerKey: string, bridgeName: string, selected: string[]): void;
}

/** Kunci GABUNGAN store (Catatan task 4 butir 4) -- string opak, bukan kontrak `RotationStore`. */
function storeKey(routerKey: string, bridgeName: string): string {
  return `${routerKey}:${bridgeName}`;
}

/** Port non-komputer SAAT INI di `bridgeName`, urutan apa adanya dari `ports` -- dipakai mengisi `from` jurnal
 *  (Step 4 butir 5). Kosong (belum ada port non-komputer sama sekali) -> `''` (router belum pernah
 *  dikonfigurasi di bridge ini; informasi diagnostik, bukan sesuatu yang dibaca ulang logika rotasi). */
function currentNonComputerPort(ports: BridgePortEntry[], computerPort: string, bridgeName: string): string {
  const found = ports.find((p) => p.bridge === bridgeName && p.interface !== computerPort);
  return found?.interface ?? '';
}

export function createRotationService(deps: RotationServiceDeps): RotationService {
  async function switchTo(
    options: ProbeRouterOptions,
    routerKey: string,
    bridgeName: string,
    target: string,
  ): Promise<RotationResult> {
    if (!deps.tryAcquire()) return { ok: false, outcome: 'busy' };
    try {
      const computerPort = await deps.computerPort(options);
      if (computerPort === null) return { ok: false, outcome: 'unreachable' };

      const before = await deps.rest.listBridgePorts(options);
      if (!before.ok) return { ok: false, outcome: 'unreachable' };

      const plan = planSwitch(target, before.ports, computerPort, bridgeName);
      if (plan.length === 0) return { ok: true, active: target };

      const key = storeKey(routerKey, bridgeName);
      deps.store.journal.set(key, {
        from: currentNonComputerPort(before.ports, computerPort, bridgeName),
        to: target,
        bridge: bridgeName,
        startedAt: new Date().toISOString(),
      });

      for (const step of plan) {
        if (step.op === 'add') {
          const result = await deps.rest.addBridgePort(options, { bridge: step.bridge, interface: step.interface });
          if (!result.ok) return { ok: false, outcome: 'unreachable' };
        } else if (step.op === 'remove') {
          const result = await deps.rest.removeBridgePort(options, step.id);
          if (!result.ok) return { ok: false, outcome: 'unreachable' };
        } else {
          const result = await deps.rest.clearArp(options);
          if (!result.ok) return { ok: false, outcome: 'unreachable' };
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
      deps.release();
    }
  }

  async function status(options: ProbeRouterOptions, routerKey: string, bridgeName: string): Promise<RotationStatus> {
    const key = storeKey(routerKey, bridgeName);
    const journal = deps.store.journal.get(key);
    const ports = await deps.rest.listBridgePorts(options);
    if (!ports.ok) {
      return { activePort: null, switching: false, drift: 'diverged', journal };
    }
    const computerPort = await deps.computerPort(options);
    const activePort = computerPort === null ? null : currentNonComputerPort(ports.ports, computerPort, bridgeName) || null;
    const drift = detectDrift(ports.ports, journal?.to ?? null, computerPort ?? '', bridgeName);
    if (drift === 'none' && journal !== null) {
      // Temuan review plan (Catatan butir 3): router SUDAH sampai di tujuan jurnal -- jurnal basi, bukan drift
      // nyata (mis. verifikasi langkah terakhir switchTo gagal karena jaringan terputus SESAAT SETELAH router
      // benar-benar berpindah). Bersihkan, jangan sekadar sembunyikan dari hasil.
      deps.store.journal.clear(key);
      return { activePort, switching: false, drift: 'none', journal: null };
    }
    return { activePort, switching: false, drift, journal };
  }

  async function interfaces(options: ProbeRouterOptions): Promise<RouterInterface[]> {
    const [list, ports] = await Promise.all([deps.rest.listInterfaces(options), deps.rest.listBridgePorts(options)]);
    if (!list.ok || !ports.ok) return [];
    const bridgeByInterface = new Map<string, string>();
    for (const port of ports.ports) bridgeByInterface.set(port.interface, port.bridge);
    return list.interfaces.map((iface) => ({ ...iface, bridge: bridgeByInterface.get(iface.name) ?? null }));
  }

  async function candidates(
    options: ProbeRouterOptions,
    routerKey: string,
    bridgeName: string,
  ): Promise<{ computerPort: string | null; selected: string[] }> {
    const computerPort = await deps.computerPort(options);
    const selected = deps.store.candidates.get(storeKey(routerKey, bridgeName)) ?? [];
    return { computerPort, selected };
  }

  function setCandidates(routerKey: string, bridgeName: string, selected: string[]): void {
    deps.store.candidates.set(storeKey(routerKey, bridgeName), selected);
  }

  return { interfaces, switchTo, status, candidates, setCandidates };
}
