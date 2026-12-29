// Aturan port router yang boleh dipakai (keputusan pemilik 2026-12-27), dipakai rotasi Mode Tunggal, dialog kandidat,
// mode router, dan penambahan port tanpa IP. Murni, tanpa I/O.

import type { RouterInterface } from './types';

/**
 * Nama bridge/port yang aman disisipkan ke script RouterOS (selalu di dalam kutip) dan badan REST. Spasi boleh
 * (keputusan pemilik 2026-12-28); kutip, `$`, `[`, `;`, garis miring terbalik, dan baris baru tetap ditolak.
 */
export const SAFE_INTERFACE_NAME = /^[A-Za-z0-9._ -]{1,64}$/;

/** Menu RouterOS yang menempel langsung pada interface (field `interface`), beserta sebutannya untuk operator. */
export const PORT_CONFIG_LABELS = {
  address: 'alamat IP',
  dhcpClient: 'DHCP Client',
  dhcpServer: 'DHCP Server',
  pppoeClient: 'PPPoE Client',
  pppoeServer: 'PPPoE Server',
  vlan: 'VLAN',
} as const;

export type PortConfigKind = keyof typeof PORT_CONFIG_LABELS;

/** `interface -> alasan` untuk port yang punya konfigurasi sendiri; port semacam itu tak pernah ditawarkan. */
export function portConflicts(
  used: ReadonlyArray<{ kind: PortConfigKind; interface: string }>,
): Map<string, string> {
  const found = new Map<string, Set<string>>();
  for (const entry of used) {
    const labels = found.get(entry.interface) ?? new Set<string>();
    labels.add(PORT_CONFIG_LABELS[entry.kind]);
    found.set(entry.interface, labels);
  }
  return new Map([...found].map(([name, labels]) => [name, `Punya ${[...labels].join(', ')}`]));
}

/**
 * Kandidat rotasi bila operator belum pernah menyimpan pilihan: port bebas atau sudah di bridge itu. Port anggota bridge
 * lain ditawarkan di dialog tetapi tak dicentang sendiri, karena rotasi otomatis akan memindahkannya tanpa ditanya.
 */
export function defaultCandidates(
  interfaces: readonly RouterInterface[],
  computerPort: string,
  bridgeName: string,
): string[] {
  return interfaces
    .filter(
      (item) =>
        item.name !== computerPort &&
        item.blocked === undefined &&
        (item.bridge === null || item.bridge === bridgeName),
    )
    .map((item) => item.name);
}
