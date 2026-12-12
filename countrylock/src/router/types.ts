// Tipe klien router hanya-baca (fase 5a). Hanya tipe, tanpa I/O.

/** Alasan gagal sebuah probe REST ke router. */
export type RouterProbeOutcome =
  | 'unreachable'
  | 'auth-failed'
  | 'not-v7'
  | 'bad-response'
  | 'unavailable'
  /** Dibatalkan pemanggil (pemeriksaan diganti/dihentikan): bukan keadaan router, tak pernah tampil di UI. */
  | 'cancelled';

/** Fakta yang dibaca dari router lewat REST. */
export interface RouterFacts {
  version: string;
  board: string;
  identity: string | null;
  deviceMode: Record<string, string> | null;
  /** `readable === false` = daftar skrip gagal dibaca; `readable` dengan `source === null` = objek qc-state tak ada. */
  marker: { readable: boolean; source: string | null };
}

export type RouterProbe =
  | { ok: true; facts: RouterFacts }
  | {
      ok: false;
      outcome: RouterProbeOutcome;
      /** `bad-address`: `router.ip` di bundel bukan IPv4 sah (tak ada permintaan jaringan yang dikirim). */
      detail?: 'bad-address';
    };

export type MarkerState = 'none' | 'unreadable' | 'out-of-sync' | 'in-sync';

/** Isi objek skrip `qc-state` di router. */
export interface RouterMarker {
  v: 1;
  bundle: number;
  routerHash: string;
  mode: string;
  at: string;
}

export interface MndpDevice {
  key: string;
  identity: string;
  board: string;
  version: string;
  addresses: string[];
}

export interface MndpSearch {
  listening: boolean;
  devices: MndpDevice[];
}

export type RouterVerdictKind =
  | 'no-bundle'
  | 'waiting-network'
  | 'checking'
  | 'searching'
  | 'found-elsewhere'
  | 'rest-off'
  | 'not-found'
  | 'auth-failed'
  | 'not-v7'
  | 'bad-response'
  | 'device-restricted'
  | 'unavailable'
  | 'ok';

export interface RouterStatus {
  verdict: { kind: RouterVerdictKind; message: string };
  router: {
    version: string;
    board: string;
    identity: string | null;
    marker: MarkerState;
    deviceModeKnown: boolean;
    flagged: boolean;
  } | null;
  found: { identity: string; board: string; addresses: string[] }[];
  checkedAt: number | null;
  busy: boolean;
  /** Pemeriksaan ditunda karena inject atau Multi berjalan; tombol "Periksa lagi" tak berlaku. */
  paused: boolean;
}

/**
 * Keadaan NYATA router jump hasil baca REST (langkah 2, baca-selisih): bridge, IP Address, IP Pool, DHCP
 * Server/Network, dan NAT (hanya `srcnat`/`dstnat`, lihat `diffRouter`). Tipe murni (tanpa I/O); pembacanya
 * `readRouterInventory` ada di `desktop/src/main/router/inventory-client.ts`.
 *
 * `id` (langkah 3, K6/K7, 2026-12-11): `.id` RouterOS tiap entri, dibawa HANYA untuk mengisi
 * `DiffItem.actualId` (`reconcile.ts`) -- TIDAK ikut nilai yang dibandingkan (`diffPlain`/`diffDhcpServers`/
 * `diffNat`/`diffOrphanPools` memproyeksikan nilai TANPA `id` sebelum membandingkan atau melaporkannya sebagai
 * `actual`). `disabled` hanya ada pada bridge, address, dan NAT (RouterOS tidak mendukungnya di menu pool atau
 * DHCP Network). `dynamic` hanya ada pada address (dipakai langkah berikutnya untuk mengabaikan entri dinamis).
 */
export interface RouterInventory {
  bridges: { id: string; name: string; disabled: boolean }[];
  addresses: {
    id: string;
    address: string;
    bridge: string;
    disabled: boolean;
    dynamic: boolean;
  }[];
  pools: { id: string; name: string; ranges: string }[];
  dhcpServers: { id: string; name: string; bridge: string; pool: string; leaseTime: string }[];
  dhcpNetworks: { id: string; network: string; gateway: string }[];
  nat: {
    id: string;
    kind: 'src-nat' | 'dst-nat';
    dstAddress: string;
    outInterface?: string;
    toAddresses: string;
    /** Status `disabled` RouterOS (K7, 2026-12-11): dibaca dan WAJIB dibandingkan untuk NAT (lihat `diffNat`). */
    disabled: boolean;
  }[];
}
