// Mode router (Tunggal/Multi): sasaran dari bundel, perbandingan dengan keadaan nyata, dan rencana perubahannya. Murni.
// Spek `2026-12-26-country-lock-router-mode-dan-setup-design.md` §1.

import type { ClSettings } from '../../../shared/countrylock-bundle';
import type { BridgePortEntry } from './types';

export type RouterMode = 'single' | 'multi';

export interface DhcpServerEntry {
  id: string;
  name: string;
  bridge: string;
  disabled: boolean;
}

/** Keadaan router yang dituntut sebuah mode. */
export interface ModeGoal {
  mode: RouterMode;
  bridge: string;
  /** DHCP Server bundel di bridge itu yang harus aktif; `null` = bundel tak mengaturnya untuk mode ini. */
  dhcp: string | null;
  /** Semua DHCP Server bundel di bridge itu; server lain di router tak pernah disentuh. */
  managedDhcp: string[];
  /** Bridge milik profil mana pun di bundel: hanya port di sini (atau port bebas) yang boleh dipindah. */
  profileBridges: string[];
}

export interface ModeSnapshot {
  ports: BridgePortEntry[];
  dhcp: DhcpServerEntry[];
  computerPort: string;
}

export type ModeStep =
  | { op: 'add-port'; interface: string; bridge: string }
  | { op: 'move-port'; interface: string; id: string; from: string; bridge: string }
  | { op: 'remove-port'; interface: string; id: string; bridge: string }
  | { op: 'dhcp'; id: string; name: string; disabled: boolean }
  | { op: 'clear-arp' };

export type ModeMismatch = 'no-port' | 'many-ports' | 'missing-ports' | 'dhcp';

export function modeGoalOf(
  settings: Pick<ClSettings, 'profiles' | 'routerDesired'>,
  brandId: string,
  mode: RouterMode,
): ModeGoal | null {
  const profile = settings.profiles.find((entry) => entry.brandId === brandId);
  if (!profile) return null;
  const bridge = profile.modes[mode].interfaceBridge;
  if (bridge === '') return null;
  const servers = settings.routerDesired.dhcpServers.filter((server) => server.bridge === bridge);
  // Mengunci alamat hanya berarti untuk Mikrotik mode Tunggal; Ubiquiti Tunggal memakai alamat tetap lewat NAT.
  const label = mode === 'multi' ? 'all' : profile.driver === 'mikrotik' ? 'mikrotik-only' : null;
  return {
    mode,
    bridge,
    dhcp: servers.find((server) => server.poolLabel === label)?.name ?? null,
    managedDhcp: servers.map((server) => server.name),
    profileBridges: [
      ...new Set(
        settings.profiles.flatMap((entry) => [
          entry.modes.single.interfaceBridge,
          entry.modes.multi.interfaceBridge,
        ]),
      ),
    ].filter((name) => name !== ''),
  };
}

/** Port perangkat (bukan port komputer) yang sedang ada di bridge sasaran. */
export function devicePortsOf(goal: ModeGoal, snapshot: ModeSnapshot): string[] {
  return snapshot.ports
    .filter((port) => port.bridge === goal.bridge && port.interface !== snapshot.computerPort)
    .map((port) => port.interface);
}

function dhcpSteps(goal: ModeGoal, snapshot: ModeSnapshot): ModeStep[] {
  const servers = snapshot.dhcp.filter(
    (server) => server.bridge === goal.bridge && goal.managedDhcp.includes(server.name),
  );
  const wanted = servers.find((server) => server.name === goal.dhcp);
  // Belum ada di router = urusan sinkron konfigurasi, bukan mode: menuntutnya di sini akan jadi jalan buntu.
  if (!wanted) return [];
  // Yang lain dimatikan dulu: RouterOS menolak dua server aktif di satu bridge.
  const steps: ModeStep[] = servers
    .filter((server) => server !== wanted && !server.disabled)
    .map(({ id, name }) => ({ op: 'dhcp', id, name, disabled: true }));
  if (wanted.disabled) {
    steps.push({ op: 'dhcp', id: wanted.id, name: wanted.name, disabled: false });
  }
  return steps;
}

/**
 * Apa yang belum sesuai sasaran; kosong = router sudah dalam mode itu. `usable` = semua port yang bisa dipakai: Multi
 * menuntut semuanya aktif. Tanpa itu (pemeriksaan sebelum inject) satu port sudah cukup.
 */
export function modeMismatches(
  goal: ModeGoal,
  snapshot: ModeSnapshot,
  usable: readonly string[] = [],
): ModeMismatch[] {
  const ports = devicePortsOf(goal, snapshot);
  const found: ModeMismatch[] = [];
  if (ports.length === 0) found.push('no-port');
  if (goal.mode === 'single' && ports.length > 1) found.push('many-ports');
  if (goal.mode === 'multi' && ports.length > 0 && usable.some((name) => !ports.includes(name))) {
    found.push('missing-ports');
  }
  if (dhcpSteps(goal, snapshot).length > 0) found.push('dhcp');
  return found;
}

const MISMATCH_TEXT: Record<ModeMismatch, string> = {
  'no-port': 'belum ada port perangkat yang aktif',
  'many-ports': 'lebih dari satu port perangkat aktif',
  'missing-ports': 'belum semua port aktif',
  dhcp: 'DHCP Server yang aktif tidak sesuai',
};

/** Satu teks untuk penahan inject di proses utama dan peringatan di layar. */
export function modeMismatchMessage(mode: RouterMode, mismatches: readonly ModeMismatch[]): string {
  const why = mismatches.map((key) => MISMATCH_TEXT[key]).join(', ');
  return `Router belum dalam mode ${mode === 'multi' ? 'Multi' : 'Tunggal'}: ${why}.`;
}

/**
 * Alamat itu milik perangkatnya sendiri: bukan alamat router dan bukan alamat yang diteruskan NAT router (di sana ARP
 * dijawab router, jadi MAC-nya tak membuktikan port mana pun).
 */
export function isDirectTarget(
  settings: Pick<ClSettings, 'router' | 'routerDesired' | 'profiles'>,
  ip: string,
): boolean {
  return (
    ip !== settings.router.ip &&
    settings.routerDesired.addresses.every((entry) => entry.address.split('/')[0] !== ip) &&
    settings.profiles.every((profile) => profile.nat.dstNat?.dstAddress.split('/')[0] !== ip)
  );
}

/**
 * Langkah membawa router ke `goal` dengan `selected` sebagai port perangkatnya. `null` = pilihan port tidak sah
 * (kosong, lebih dari satu di mode Tunggal, port komputer, atau port milik bridge di luar bundel).
 */
export function planMode(
  goal: ModeGoal,
  snapshot: ModeSnapshot,
  selected: readonly string[],
): ModeStep[] | null {
  const targets = [...new Set(selected)];
  const memberOf = (name: string) => snapshot.ports.find((port) => port.interface === name);
  const allowed = targets.every((name) => {
    const bridge = memberOf(name)?.bridge;
    return (
      name !== snapshot.computerPort &&
      (bridge === undefined || goal.profileBridges.includes(bridge))
    );
  });
  if (!allowed || targets.length === 0 || (goal.mode === 'single' && targets.length > 1)) {
    return null;
  }

  const steps: ModeStep[] = [];
  // Tambah dulu, baru lepas yang lain: router tak pernah tanpa port perangkat selama ganti mode.
  for (const name of targets) {
    const member = memberOf(name);
    if (!member) steps.push({ op: 'add-port', interface: name, bridge: goal.bridge });
    else if (member.bridge !== goal.bridge) {
      steps.push({
        op: 'move-port',
        interface: name,
        id: member.id,
        from: member.bridge,
        bridge: goal.bridge,
      });
    }
  }
  // Tunggal: satu port perangkat di seluruh bridge bundel (spek induk §5.7), supaya sisa port Multi tak ikut hidup.
  // Multi: cukup merapikan bridge-nya sendiri.
  const cleared = goal.mode === 'single' ? goal.profileBridges : [goal.bridge];
  for (const port of snapshot.ports) {
    if (
      port.interface !== snapshot.computerPort &&
      !targets.includes(port.interface) &&
      cleared.includes(port.bridge)
    ) {
      steps.push({
        op: 'remove-port',
        interface: port.interface,
        id: port.id,
        bridge: port.bridge,
      });
    }
  }
  steps.push(...dhcpSteps(goal, snapshot));
  if (steps.length > 0) steps.push({ op: 'clear-arp' });
  return steps;
}
