// Mode router (Tunggal/Multi) dan pemeriksaan sebelum inject (spek `2026-12-26-country-lock-router-mode-dan-setup-design.md`
// §1-§2). Keadaan selalu dibaca segar dari router; yang disimpan di komputer hanya pilihan port dan niat ganti mode.

import { macKey } from '@countrylock/network';
import {
  type BridgePortEntry,
  type DhcpServerEntry,
  devicePortsOf,
  type ModeGoal,
  type ModeSnapshot,
  modeMismatches,
  modeMismatchMessage,
  planMode,
  type RouterInterface,
  type RouterModeResult,
  type RouterModeStatus,
} from '@countrylock/router';
import {
  addBridgePort,
  clearArp,
  listBridgeHosts,
  listBridgePorts,
  listInterfaces,
  listObjects,
  listPortConflicts,
  PATH_DHCP_SERVERS,
  PATH_NEIGHBORS,
  type ProbeRouterOptions,
  removeBridgePort,
  routerRequest,
  SAFE_INTERFACE_NAME,
} from './rest-client';
import { storeKey } from './rotation-service';
import type { RotationStore } from './rotation-store';

export interface ModeServiceDeps {
  store: RotationStore;
  tryAcquire(): boolean;
  release(): void;
  computerPort(options: ProbeRouterOptions): Promise<string | null>;
  /** MAC untuk satu alamat di tabel ARP Windows; `null` = tak terbaca. */
  computerArp(ip: string): Promise<string | null>;
}

export interface PreflightTarget {
  ip: string;
  /** Alamat itu milik perangkatnya sendiri, bukan alamat router yang diteruskan lewat NAT. */
  direct: boolean;
}

export interface ModeService {
  /** `null` = router atau port komputer tak terbaca. */
  status(
    options: ProbeRouterOptions,
    routerKey: string,
    goal: ModeGoal,
  ): Promise<RouterModeStatus | null>;
  apply(
    options: ProbeRouterOptions,
    routerKey: string,
    goal: ModeGoal,
    ports: readonly string[],
  ): Promise<RouterModeResult>;
  /** Alasan inject tidak boleh jalan, atau `null`. */
  preflight(
    options: ProbeRouterOptions,
    goal: ModeGoal,
    target: PreflightTarget | null,
  ): Promise<string | null>;
}

/** Kunci niat ganti mode; `:` tak sah di nama bridge, jadi tak pernah bertabrakan dengan jurnal rotasi. */
const MODE_KEY = 'mode:';

export const PREFLIGHT_UNREADABLE =
  'Router jump tidak terbaca, jadi inject ditahan. Cek kabel dan daya router, lalu coba lagi.';
export const PREFLIGHT_APPLY_HINT = 'Tekan "Terapkan mode" dulu.';
export const PREFLIGHT_WRONG_PORT =
  'Alamat perangkat dijawab dari port router yang lain. Cabut perangkat lain yang beralamat sama, lalu coba lagi.';
export const PREFLIGHT_DUPLICATE =
  'Ada dua perangkat beralamat sama di router. Pakai mode Tunggal untuk perangkat ini.';

/** Pembacaan router dipakai bersama inject Multi yang mulai hampir bersamaan. */
const SHARED_READ_MS = 2000;

export function createModeService(deps: ModeServiceDeps): ModeService {
  async function readPortsAndDhcp(
    options: ProbeRouterOptions,
  ): Promise<{ ports: BridgePortEntry[]; dhcp: DhcpServerEntry[] } | null> {
    const [ports, servers] = await Promise.all([
      listBridgePorts(options),
      listObjects(options, PATH_DHCP_SERVERS),
    ]);
    if (!ports.ok || servers === null) return null;
    const dhcp = servers.map(({ id, fields }) => ({
      id,
      name: String(fields.name ?? ''),
      bridge: String(fields.interface ?? ''),
      disabled: fields.disabled === true || fields.disabled === 'true',
    }));
    return { ports: ports.ports, dhcp };
  }

  async function readSnapshot(options: ProbeRouterOptions): Promise<ModeSnapshot | null> {
    const [state, computerPort] = await Promise.all([
      readPortsAndDhcp(options),
      deps.computerPort(options),
    ]);
    return state === null || computerPort === null ? null : { ...state, computerPort };
  }

  /** Port berkonfigurasi sendiri (IP, DHCP, PPPoE, VLAN) tak ditawarkan, sama dengan daftar rotasi (2026-12-27). */
  function selectable(
    snapshot: ModeSnapshot,
    interfaces: RouterInterface[],
    blocked: ReadonlyMap<string, string>,
  ) {
    return interfaces.filter((iface) => {
      return (
        iface.name !== snapshot.computerPort &&
        !blocked.has(iface.name) &&
        SAFE_INTERFACE_NAME.test(iface.name)
      );
    });
  }

  /** Bridge di luar bundel tempat port itu sekarang; memindahkannya butuh persetujuan operator. */
  function foreignBridge(goal: ModeGoal, snapshot: ModeSnapshot, name: string) {
    const bridge = snapshot.ports.find((port) => port.interface === name)?.bridge;
    return bridge === undefined || goal.profileBridges.includes(bridge) ? undefined : bridge;
  }

  async function status(
    options: ProbeRouterOptions,
    routerKey: string,
    goal: ModeGoal,
  ): Promise<RouterModeStatus | null> {
    const [snapshot, interfaces, conflicts] = await Promise.all([
      readSnapshot(options),
      listInterfaces(options),
      listPortConflicts(options),
    ]);
    if (snapshot === null || !interfaces.ok || !conflicts.ok) return null;
    const active = devicePortsOf(goal, snapshot);
    const ports = selectable(snapshot, interfaces.interfaces, conflicts.blocked);
    const names = ports.map((port) => port.name);
    // Port di bridge lain tak wajib aktif, jadi tak ikut menahan inject (keputusan pemilik 2026-12-28).
    const required = names.filter((name) => !foreignBridge(goal, snapshot, name));
    const mismatches = modeMismatches(goal, snapshot, required);
    const live = ports.filter((port) => port.running).map((port) => port.name);
    const suggested =
      goal.mode === 'multi'
        ? names
        : // Tunggal: port yang sudah aktif, lalu satu-satunya yang berkabel; selain itu operator yang memilih.
          active.length === 1
          ? active
          : live.length === 1
            ? live
            : [];
    const key = storeKey(routerKey, MODE_KEY);
    const intent = deps.store.journal.get(key);
    const mine = intent !== null && intent.to === goal.mode && intent.bridge === goal.bridge;
    if (mine && mismatches.length === 0) deps.store.journal.clear(key);
    return {
      mode: goal.mode,
      bridge: goal.bridge,
      mismatches,
      ports: ports.map(({ name, running }) => {
        const from = foreignBridge(goal, snapshot, name);
        return { name, running, active: active.includes(name), ...(from ? { from } : {}) };
      }),
      suggested,
      dhcp: mismatches.includes('dhcp') ? goal.dhcp : null,
      interrupted: mine && mismatches.length > 0,
    };
  }

  /** Lepas dari bridge lama lalu masuk bridge baru; gagal masuk = dikembalikan. */
  async function movePort(
    options: ProbeRouterOptions,
    step: { interface: string; id: string; from: string; bridge: string },
  ): Promise<boolean> {
    const removed = await removeBridgePort(options, step.id);
    if (
      removed.ok &&
      (await addBridgePort(options, { bridge: step.bridge, interface: step.interface })).ok
    ) {
      return true;
    }
    // Jawaban bisa hilang walau router sudah berubah. Bila port ternyata sudah jadi anggota, RouterOS menolak ini.
    await addBridgePort(options, { bridge: step.from, interface: step.interface });
    return false;
  }

  async function apply(
    options: ProbeRouterOptions,
    routerKey: string,
    goal: ModeGoal,
    selected: readonly string[],
  ): Promise<RouterModeResult> {
    if (!deps.tryAcquire()) return { ok: false, outcome: 'busy' };
    shared = null;
    try {
      const [snapshot, interfaces, conflicts] = await Promise.all([
        readSnapshot(options),
        listInterfaces(options),
        listPortConflicts(options),
      ]);
      if (snapshot === null || !interfaces.ok || !conflicts.ok) {
        return { ok: false, outcome: 'unreachable' };
      }
      const names = selectable(snapshot, interfaces.interfaces, conflicts.blocked).map(
        (port) => port.name,
      );
      // Multi selalu memakai semua port (keputusan pemilik 2026-12-26); port di bridge luar bundel hanya ikut bila
      // disebut renderer, yaitu sesudah operator menyetujuinya.
      const targets =
        goal.mode === 'multi'
          ? names.filter((name) => !foreignBridge(goal, snapshot, name) || selected.includes(name))
          : selected;
      const plan = targets.every((name) => names.includes(name))
        ? planMode(goal, snapshot, targets)
        : null;
      // Nama yang ditolak klien REST harus ketahuan sebelum ada port yang dilepas.
      const bridges = [goal.bridge, ...(plan ?? []).flatMap((s) => ('from' in s ? [s.from] : []))];
      if (plan === null || !bridges.every((name) => SAFE_INTERFACE_NAME.test(name))) {
        return { ok: false, outcome: 'invalid-ports' };
      }

      const intentKey = storeKey(routerKey, MODE_KEY);
      if (plan.length > 0) {
        deps.store.journal.set(intentKey, {
          from: '',
          to: goal.mode,
          bridge: goal.bridge,
          startedAt: new Date().toISOString(),
        });
      }
      for (const step of plan) {
        const done =
          step.op === 'add-port'
            ? (await addBridgePort(options, step)).ok
            : step.op === 'move-port'
              ? await movePort(options, step)
              : step.op === 'remove-port'
                ? (await removeBridgePort(options, step.id)).ok
                : step.op === 'dhcp'
                  ? (
                      await routerRequest(options, `${PATH_DHCP_SERVERS}/${step.id}`, 'PATCH', {
                        disabled: step.disabled ? 'true' : 'false',
                      })
                    ).ok
                  : // Hanya cache: gagal pun tak apa, pembacaan ulang di bawah yang menentukan hasil.
                    await clearArp(options).then(() => true);
        if (!done) return { ok: false, outcome: 'unreachable' };
      }

      const after = await readSnapshot(options);
      if (after === null) return { ok: false, outcome: 'unreachable' };
      const active = devicePortsOf(goal, after);
      if (
        modeMismatches(goal, after).length > 0 ||
        !targets.every((name) => active.includes(name))
      ) {
        return { ok: false, outcome: 'verify-failed' };
      }
      deps.store.journal.clear(intentKey);
      // Jurnal rotasi lama menunjuk keadaan sebelum mode ini; bila tersisa, rotasi melaporkan drift palsu.
      for (const bridge of goal.profileBridges) {
        deps.store.journal.clear(storeKey(routerKey, bridge));
      }
      return { ok: true };
    } finally {
      deps.release();
    }
  }

  const readForPreflight = (options: ProbeRouterOptions, mode: ModeGoal['mode']) =>
    Promise.all([
      readPortsAndDhcp(options),
      deps.computerPort(options),
      mode === 'multi' ? listObjects(options, PATH_NEIGHBORS) : null,
    ]);
  let shared: { host: string; at: number; read: ReturnType<typeof readForPreflight> } | null = null;

  async function preflight(
    options: ProbeRouterOptions,
    goal: ModeGoal,
    target: PreflightTarget | null,
  ): Promise<string | null> {
    let read: ReturnType<typeof readForPreflight>;
    if (goal.mode === 'single') read = readForPreflight(options, 'single');
    else if (shared?.host === options.host && Date.now() - shared.at < SHARED_READ_MS) {
      read = shared.read;
    } else {
      read = readForPreflight(options, 'multi');
      shared = { host: options.host, at: Date.now(), read };
    }
    const [state, computerPort, neighbors] = await read;
    if (state === null) return PREFLIGHT_UNREADABLE;
    // Port komputer tak dikenal (mis. pemeriksaan jaringan dipintas operator): port tak dapat dihitung, jadi tak ada
    // bukti salah yang boleh menahan inject.
    if (computerPort === null) return null;
    const snapshot = { ...state, computerPort };
    const mismatches = modeMismatches(goal, snapshot);
    if (mismatches.length > 0)
      return `${modeMismatchMessage(goal.mode, mismatches)} ${PREFLIGHT_APPLY_HINT}`;
    if (target === null) return null;

    if (goal.mode === 'multi') {
      const seen = new Map<string, string>();
      for (const { fields } of neighbors ?? []) {
        if (fields.address !== target.ip || typeof fields['mac-address'] !== 'string') continue;
        // Satu perangkat dapat muncul beberapa kali (cdp, lldp, mndp); yang dihitung MAC beda di port beda.
        seen.set(String(fields.interface ?? '').split(',')[0] ?? '', macKey(fields['mac-address']));
      }
      return new Set(seen.values()).size > 1 ? PREFLIGHT_DUPLICATE : null;
    }

    if (!target.direct) return null;
    const [mac, hosts] = await Promise.all([deps.computerArp(target.ip), listBridgeHosts(options)]);
    if (mac === null || !hosts.ok) return null;
    const at = hosts.hosts.find((host) => macKey(host.mac) === macKey(mac))?.interface;
    const active = devicePortsOf(goal, snapshot)[0];
    return at !== undefined && at !== active ? PREFLIGHT_WRONG_PORT : null;
  }

  return { status, apply, preflight };
}
