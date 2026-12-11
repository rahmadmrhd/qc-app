// Selisih router jump (langkah 2, baca-selisih): bandingkan `routerDesired`/`nat`/`network` (langkah 1) dengan
// `RouterInventory` hasil baca REST (Task 2). Murni, tanpa I/O.

import {
  type ClDhcpServerDesired,
  type ClProfile,
  type ClRouterDesired,
  type ClSettings,
  DISCARD_NAMES,
  dhcpServerPoolRanges,
} from '../../../shared/countrylock-bundle';
import type { RouterInventory } from './types';

export type DiffItemKind = 'missing' | 'extra-discard' | 'extra-unknown' | 'matches' | 'differs';

export interface DiffItem<T> {
  kind: DiffItemKind;
  /** Nama objek atau kunci gabungan (mis. "192.168.88.2/24@BridgeAll"). */
  key: string;
  desired: T | null;
  actual: T | null;
}

/**
 * `poolLabel`: label kosmetik desired-only, TIDAK dibandingkan (tampilan "Semua"/"Khusus Mikrotik"). `poolRanges`:
 * nilai yang DIBANDINGKAN -- desired lewat `dhcpServerPoolRanges` (langkah 1), actual lewat join `dhcpServers[].pool`
 * (nama objek pool hasil baca) -> `pools[].ranges`; `null` bila tak terhitung/tak ditemukan. `poolName`: nama objek
 * `/ip pool` di router -- HANYA terisi di sisi `actual` (hasil baca `dhcpServers[].pool`); `null` di sisi `desired`
 * karena `routerDesired` tak menyimpan nama pool sama sekali.
 */
export interface DhcpServerDiffFields {
  name: string;
  bridge: string;
  leaseTime: string;
  poolLabel: string;
  poolRanges: string | null;
  poolName: string | null;
}

/**
 * `outInterface` hanya bermakna untuk `kind: 'src-nat'` (K6: WAJIB dibandingkan, lihat `diffNat`). `disabled`
 * (K7, 2026-12-11): `null` SELALU di sisi `desired` (`ClNat` tak punya konsep disabled -- rule NAT desired
 * selalu "harus aktif"); boolean nyata di sisi `actual` (hasil baca RouterOS, lihat `diffNat`).
 */
type NatDiffValue = {
  kind: string;
  dstAddress: string;
  outInterface?: string;
  toAddresses: string;
  disabled: boolean | null;
};

export interface RouterDiff {
  bridges: DiffItem<{ name: string }>[];
  addresses: DiffItem<{ address: string; bridge: string }>[];
  dhcpServers: DiffItem<DhcpServerDiffFields>[];
  dhcpNetworks: DiffItem<{ network: string; gateway: string }>[];
  nat: DiffItem<NatDiffValue>[];
  /**
   * Pool di `actual.pools` yang TIDAK dirujuk `dhcpServers[].pool` mana pun. Satu-satunya bagian `RouterDiff`
   * dengan `desired` SELALU `null` (tak ada "pool yang diinginkan" independen dari DHCP Server yang memakainya)
   * dan `kind` SELALU `extra-discard` atau `extra-unknown`, tak pernah `missing`/`matches`/`differs`.
   */
  orphanPools: DiffItem<{ name: string; ranges: string }>[];
  /** true bila SEMUA daftar di atas kosong-selisih (hanya `matches`; larik kosong dihitung "semua matches"). */
  clean: boolean;
}

/**
 * Bandingkan dua larik keyed sederhana (bridges/addresses/dhcpNetworks): `missing` (desired saja), `extra-discard`
 * (actual saja, `key` ada di `discardNames`), `extra-unknown` (actual saja, nama lain), `matches`/`differs` (ada di
 * kedua sisi, dibedakan `JSON.stringify` nilai). Pemanggil WAJIB meneruskan `value` sebagai proyeksi EKSPLISIT
 * (objek baru dengan urutan field tetap), bukan objek `ClXxxDesired`/`RouterInventory` asli diteruskan apa adanya
 * -- `JSON.stringify` membandingkan string hasil serialisasi, jadi urutan field harus dijamin oleh pemanggil, tidak
 * boleh kebetulan sama dari tipe sumbernya.
 *
 * Duplikat key TIDAK dijaga di sini -- mengandalkan keunikan dari `validateDraft` (desired) dan router nyata
 * (actual); duplikat akan diam-diam menimpa (yang terakhir menang).
 */
function diffPlain<T>(
  desiredItems: { key: string; value: T }[],
  actualItems: { key: string; value: T }[],
  discardNames: readonly string[],
): DiffItem<T>[] {
  const actualByKey = new Map(actualItems.map((item) => [item.key, item.value]));
  const seen = new Set<string>();
  const result: DiffItem<T>[] = [];
  for (const { key, value } of desiredItems) {
    seen.add(key);
    const actualValue = actualByKey.get(key);
    if (actualValue === undefined) {
      result.push({ kind: 'missing', key, desired: value, actual: null });
      continue;
    }
    const same = JSON.stringify(value) === JSON.stringify(actualValue);
    result.push({ kind: same ? 'matches' : 'differs', key, desired: value, actual: actualValue });
  }
  for (const { key, value } of actualItems) {
    if (seen.has(key)) continue;
    result.push({
      kind: discardNames.includes(key) ? 'extra-discard' : 'extra-unknown',
      key,
      desired: null,
      actual: value,
    });
  }
  return result;
}

/** Sisi desired dari `DhcpServerDiffFields`: `poolRanges` dihitung lewat `dhcpServerPoolRanges`, `poolName` selalu `null`. */
function desiredDhcpServerFields(
  routerDesired: ClRouterDesired,
  network: ClSettings['network'],
  server: ClDhcpServerDesired,
): DhcpServerDiffFields {
  return {
    name: server.name,
    bridge: server.bridge,
    leaseTime: server.leaseTime,
    poolLabel: server.poolLabel,
    poolRanges: dhcpServerPoolRanges({ routerDesired, network }, server),
    poolName: null,
  };
}

/**
 * Sisi actual: `poolLabel` kosong (actual tak punya label kosmetik), `poolRanges`/`poolName` lewat join
 * `server.pool` -> `pools[]` (`find` biasa; `"static-only"` atau nama pool yang sudah dihapus tak ketemu, jadi
 * otomatis `null` tanpa penanganan khusus).
 */
function actualDhcpServerFields(
  pools: RouterInventory['pools'],
  server: RouterInventory['dhcpServers'][number],
): DhcpServerDiffFields {
  const pool = pools.find((item) => item.name === server.pool);
  return {
    name: server.name,
    bridge: server.bridge,
    leaseTime: server.leaseTime,
    poolLabel: '',
    poolRanges: pool?.ranges ?? null,
    poolName: pool === undefined ? null : server.pool,
  };
}

/**
 * `matches`/`differs` DHCP Server: HANYA `bridge`, `leaseTime`, dan `poolRanges` dibandingkan.
 *
 * Duplikat key (nama DHCP Server) TIDAK dijaga di sini -- mengandalkan keunikan dari `validateDraft` (desired) dan
 * router nyata (actual); duplikat akan diam-diam menimpa (yang terakhir menang).
 */
function diffDhcpServers(
  desired: { routerDesired: ClRouterDesired; network: ClSettings['network'] },
  actual: RouterInventory,
): DiffItem<DhcpServerDiffFields>[] {
  const desiredItems = desired.routerDesired.dhcpServers.map((server) => ({
    key: server.name,
    value: desiredDhcpServerFields(desired.routerDesired, desired.network, server),
  }));
  const actualItems = actual.dhcpServers.map((server) => ({
    key: server.name,
    value: actualDhcpServerFields(actual.pools, server),
  }));
  const actualByKey = new Map(actualItems.map((item) => [item.key, item.value]));
  const seen = new Set<string>();
  const result: DiffItem<DhcpServerDiffFields>[] = [];
  for (const { key, value } of desiredItems) {
    seen.add(key);
    const actualValue = actualByKey.get(key);
    if (actualValue === undefined) {
      result.push({ kind: 'missing', key, desired: value, actual: null });
      continue;
    }
    const same =
      value.bridge === actualValue.bridge &&
      value.leaseTime === actualValue.leaseTime &&
      value.poolRanges === actualValue.poolRanges;
    result.push({ kind: same ? 'matches' : 'differs', key, desired: value, actual: actualValue });
  }
  for (const { key, value } of actualItems) {
    if (seen.has(key)) continue;
    result.push({ kind: 'extra-unknown', key, desired: null, actual: value });
  }
  return result;
}

/**
 * `nat`: tiap profil desired menyumbang entri `src-nat` (bila `srcNat !== null`, MEMBAWA `outInterface`) dan
 * `dst-nat` (bila `dstNat !== null`, TANPA `outInterface` -- `ClNat['dstNat']` tidak punya field itu sama sekali),
 * `key` = `` `${kind}@${dstAddress}` `` (WAJIB pakai `kind`: satu profil boleh punya srcNat DAN dstNat dengan
 * `dstAddress` sama). `actual.nat[]` dipakai apa adanya (sudah tersaring ke src-nat/dst-nat saja oleh
 * `readRouterInventory`, Task 2 -- `diffRouter` tidak menyaring ulang). Perbandingan `matches`/`differs` atas
 * `kind`/`dstAddress`/`toAddresses` DAN `outInterface` (K6, 2026-12-11, disetujui pemilik produk): `outInterface`
 * WAJIB dibandingkan untuk `src-nat` -- bridge keluar trafik NAT yang salah adalah salah konfigurasi router yang
 * NYATA, bukan kosmetik, dan tanpa ini `src-nat` dengan `outInterface` SALAH terlapor `matches`. Untuk `dst-nat`
 * kedua sisi `outInterface` selalu `undefined` (field itu tak ada di `ClNat['dstNat']` maupun diisi
 * `RouterInventory.nat[].outInterface` oleh `readRouterInventory`), jadi perbandingannya otomatis
 * `undefined === undefined` tanpa kode khusus. `disabled` TIDAK ikut perbandingan `matches`/`differs` (hanya
 * dipakai pada tahap pencocokan di bawah, lihat K7).
 *
 * BERBEDA dari `diffPlain`/`diffDhcpServers`: kunci (`${kind}@${dstAddress}`) TIDAK dijamin unik di router nyata
 * (K7, 2026-12-11, review akhir whole-branch) -- RouterOS tidak melarang dua rule NAT berkunci sama, berbeda dari
 * nama bridge/pool/DHCP Server yang memang unik di RouterOS. Pendekatan `Map` berkunci yang dipakai di tempat lain
 * SALAH untuk NAT: ia hanya menyimpan entri TERAKHIR per kunci dan rule-rule lain hilang total dari diff tanpa
 * jejak. `diffNat` karena itu memakai DUA TAHAP yang dilacak per INDEKS array (bukan per kunci):
 *
 * (1) Pencocokan (desired -> actual): untuk tiap kunci desired, kandidat "mewakili" kunci itu adalah entri actual
 *     PERTAMA (urutan array ASLI `actualNat`, bukan urutan `Map`) yang berkunci sama DAN `disabled === false`.
 *     Tanpa kandidat seperti itu (tak ada entri berkunci sama sama sekali, ATAU semua entri berkunci sama
 *     disabled) -> `missing`, sama seperti sebelumnya. Kandidat yang ditemukan selalu `disabled === false` (oleh
 *     konstruksi), dibandingkan ke desired seperti biasa untuk `matches`/`differs`.
 * (2) Pelaporan sisa (actual yang TAK terpilih): SETIAP entri actual yang bukan kandidat terpilih pada tahap (1)
 *     -- duplikat aktif kedua-dst DAN entri disabled apa pun, termasuk yang berkunci sama dengan satu entri
 *     desired -- dilaporkan `extra-unknown` sendiri-sendiri (NAT tak punya daftar nama discard, jadi tak pernah
 *     `extra-discard`). Dengan ini rule disabled yang kuncinya bentrok dengan desired TETAP terlihat (menandai
 *     "ada rule disabled yang mestinya bentrok bila diaktifkan"), bukan hilang diam-diam; dan duplikat aktif
 *     tak lagi saling menimpa.
 */
function diffNat(
  desiredNat: ClProfile['nat'][],
  actualNat: RouterInventory['nat'],
): DiffItem<NatDiffValue>[] {
  const desiredItems: { key: string; value: NatDiffValue }[] = [];
  for (const profile of desiredNat) {
    if (profile.srcNat !== null) {
      desiredItems.push({
        key: `src-nat@${profile.srcNat.dstAddress}`,
        value: {
          kind: 'src-nat',
          dstAddress: profile.srcNat.dstAddress,
          outInterface: profile.srcNat.outInterface,
          toAddresses: profile.srcNat.toAddresses,
          disabled: null,
        },
      });
    }
    if (profile.dstNat !== null) {
      desiredItems.push({
        key: `dst-nat@${profile.dstNat.dstAddress}`,
        value: {
          kind: 'dst-nat',
          dstAddress: profile.dstNat.dstAddress,
          toAddresses: profile.dstNat.toAddresses,
          disabled: null,
        },
      });
    }
  }

  // Indeks (bukan kunci) entri `actualNat` yang sudah "dikonsumsi" sebagai kandidat pencocokan pada tahap (1).
  const consumed = new Set<number>();
  const result: DiffItem<NatDiffValue>[] = [];
  for (const { key, value } of desiredItems) {
    let matchedIndex = -1;
    for (let i = 0; i < actualNat.length; i++) {
      if (consumed.has(i)) continue;
      const candidate = actualNat[i];
      if (candidate === undefined) continue;
      if (`${candidate.kind}@${candidate.dstAddress}` === key && candidate.disabled === false) {
        matchedIndex = i;
        break;
      }
    }
    if (matchedIndex === -1) {
      result.push({ kind: 'missing', key, desired: value, actual: null });
      continue;
    }
    consumed.add(matchedIndex);
    // biome-ignore lint/style/noNonNullAssertion: matchedIndex datang dari loop di atas yang sudah memeriksa `actualNat[i]`.
    const actualItem = actualNat[matchedIndex]!;
    const same =
      actualItem.kind === value.kind &&
      actualItem.dstAddress === value.dstAddress &&
      actualItem.toAddresses === value.toAddresses &&
      actualItem.outInterface === value.outInterface;
    result.push({ kind: same ? 'matches' : 'differs', key, desired: value, actual: actualItem });
  }
  for (let i = 0; i < actualNat.length; i++) {
    if (consumed.has(i)) continue;
    const item = actualNat[i];
    if (item === undefined) continue;
    result.push({
      kind: 'extra-unknown',
      key: `${item.kind}@${item.dstAddress}`,
      desired: null,
      actual: item,
    });
  }
  return result;
}

/**
 * Pool di `actual.pools` yang NAMANYA tidak muncul di `actual.dhcpServers[].pool` MANA PUN (K5). `desired` selalu
 * `null`; `kind` selalu `extra-discard` (nama di `DISCARD_NAMES`) atau `extra-unknown` (nama lain) -- tak pernah
 * `missing`/`matches`/`differs`.
 */
function diffOrphanPools(actual: RouterInventory): DiffItem<{ name: string; ranges: string }>[] {
  const referenced = new Set(actual.dhcpServers.map((server) => server.pool));
  return actual.pools
    .filter((pool) => !referenced.has(pool.name))
    .map((pool) => ({
      kind: DISCARD_NAMES.includes(pool.name)
        ? ('extra-discard' as const)
        : ('extra-unknown' as const),
      key: pool.name,
      desired: null,
      actual: pool,
    }));
}

export function diffRouter(
  desired: {
    routerDesired: ClRouterDesired;
    nat: ClProfile['nat'][];
    network: ClSettings['network'];
  },
  actual: RouterInventory,
): RouterDiff {
  const bridges = diffPlain(
    desired.routerDesired.bridges.map((bridge) => ({
      key: bridge.name,
      value: { name: bridge.name },
    })),
    actual.bridges.map((bridge) => ({ key: bridge.name, value: { name: bridge.name } })),
    DISCARD_NAMES,
  );
  const addresses = diffPlain(
    desired.routerDesired.addresses.map((address) => ({
      key: `${address.address}@${address.bridge}`,
      value: { address: address.address, bridge: address.bridge },
    })),
    actual.addresses.map((address) => ({
      key: `${address.address}@${address.bridge}`,
      value: { address: address.address, bridge: address.bridge },
    })),
    [],
  );
  const dhcpNetworks = diffPlain(
    desired.routerDesired.dhcpNetworks.map((network) => ({
      key: network.network,
      value: { network: network.network, gateway: network.gateway },
    })),
    actual.dhcpNetworks.map((network) => ({
      key: network.network,
      value: { network: network.network, gateway: network.gateway },
    })),
    [],
  );
  const dhcpServers = diffDhcpServers(
    { routerDesired: desired.routerDesired, network: desired.network },
    actual,
  );
  const nat = diffNat(desired.nat, actual.nat);
  const orphanPools = diffOrphanPools(actual);

  const clean =
    bridges.every((item) => item.kind === 'matches') &&
    addresses.every((item) => item.kind === 'matches') &&
    dhcpServers.every((item) => item.kind === 'matches') &&
    dhcpNetworks.every((item) => item.kind === 'matches') &&
    nat.every((item) => item.kind === 'matches') &&
    orphanPools.every((item) => item.kind === 'matches');

  return { bridges, addresses, dhcpServers, dhcpNetworks, nat, orphanPools, clean };
}
