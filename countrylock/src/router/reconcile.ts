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
  /**
   * `.id` RouterOS dari entri `actual` yang dirujuk `DiffItem` ini (langkah 3, K6/K7, 2026-12-11) -- DI LUAR `T`:
   * `T` tetap proyeksi nilai yang dibandingkan/dilaporkan saja, tidak pernah membawa `id`. `undefined` untuk
   * `kind: 'missing'` (tak ada entri `actual` sama sekali); terisi untuk `matches`/`differs`/`extra-discard`/
   * `extra-unknown`.
   */
  actualId?: string;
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
 * (K7, 2026-12-11; nilai diperbaiki langkah 3 K6): sisi `desired` SELALU `false` (`ClNat` tak punya konsep
 * disabled -- rule NAT desired selalu "harus aktif"; TIDAK PERNAH `null` -- lihat jebakan `null !== false` di
 * `diffNat`); boolean nyata di sisi `actual` (hasil baca RouterOS, lihat `diffNat`). Tipe field ini tetap
 * `boolean | null` (bentuk `NatDiffValue` TIDAK diubah langkah 3) walau `null` kini tak pernah diproduksi.
 */
type NatDiffValue = {
  kind: string;
  dstAddress: string;
  outInterface?: string;
  toAddresses: string;
  disabled: boolean | null;
};

export interface RouterDiff {
  /** `disabled` ikut dibandingkan sejak langkah 3 (K6, 2026-12-11): bridge yang disabled tapi sama di field lain
   *  kini `differs` (bukan `matches`), supaya langkah terapkan dapat mengaktifkannya kembali -- sama seperti NAT. */
  bridges: DiffItem<{ name: string; disabled: boolean }>[];
  /** `disabled` ikut dibandingkan sejak langkah 3 (K6, 2026-12-11), sama seperti bridges di atas. */
  addresses: DiffItem<{ address: string; bridge: string; disabled: boolean }>[];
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
 *
 * `id` (langkah 3, K6/K7, 2026-12-11): tiap `actualItems[]` membawa `.id` RouterOS TERPISAH dari `value` (yang
 * tetap proyeksi eksplisit TANPA `id`, lihat dokumentasi `DiffItem`), dipakai HANYA untuk mengisi
 * `DiffItem.actualId` -- tidak pernah ikut nilai `value` yang dibandingkan/dilaporkan.
 */
function diffPlain<T>(
  desiredItems: { key: string; value: T }[],
  actualItems: { key: string; value: T; id: string }[],
  discardNames: readonly string[],
): DiffItem<T>[] {
  const actualByKey = new Map(actualItems.map((item) => [item.key, item]));
  const seen = new Set<string>();
  const result: DiffItem<T>[] = [];
  for (const { key, value } of desiredItems) {
    seen.add(key);
    const actualItem = actualByKey.get(key);
    if (actualItem === undefined) {
      result.push({ kind: 'missing', key, desired: value, actual: null });
      continue;
    }
    const same = JSON.stringify(value) === JSON.stringify(actualItem.value);
    result.push({
      kind: same ? 'matches' : 'differs',
      key,
      desired: value,
      actual: actualItem.value,
      actualId: actualItem.id,
    });
  }
  for (const { key, value, id } of actualItems) {
    if (seen.has(key)) continue;
    result.push({
      kind: discardNames.includes(key) ? 'extra-discard' : 'extra-unknown',
      key,
      desired: null,
      actual: value,
      actualId: id,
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
    id: server.id,
  }));
  const actualByKey = new Map(actualItems.map((item) => [item.key, item]));
  const seen = new Set<string>();
  const result: DiffItem<DhcpServerDiffFields>[] = [];
  for (const { key, value } of desiredItems) {
    seen.add(key);
    const actualItem = actualByKey.get(key);
    if (actualItem === undefined) {
      result.push({ kind: 'missing', key, desired: value, actual: null });
      continue;
    }
    const same =
      value.bridge === actualItem.value.bridge &&
      value.leaseTime === actualItem.value.leaseTime &&
      value.poolRanges === actualItem.value.poolRanges;
    result.push({
      kind: same ? 'matches' : 'differs',
      key,
      desired: value,
      actual: actualItem.value,
      actualId: actualItem.id,
    });
  }
  for (const { key, value, id } of actualItems) {
    if (seen.has(key)) continue;
    result.push({ kind: 'extra-unknown', key, desired: null, actual: value, actualId: id });
  }
  return result;
}

/**
 * `nat`: tiap profil desired menyumbang entri `src-nat` (bila `srcNat !== null`, MEMBAWA `outInterface`) dan
 * `dst-nat` (bila `dstNat !== null`, TANPA `outInterface` -- `ClNat['dstNat']` tidak punya field itu sama sekali),
 * `key` = `` `${kind}@${dstAddress}` `` (WAJIB pakai `kind`: satu profil boleh punya srcNat DAN dstNat dengan
 * `dstAddress` sama). `actual.nat[]` diproyeksikan lewat `projectNatActual` (membuang `.id`, lihat dokumentasi
 * `DiffItem` -- `id` dibawa TERPISAH sebagai `actualId`) sebelum dibandingkan atau dilaporkan sebagai `actual`.
 * Perbandingan `matches`/`differs` atas `kind`/`dstAddress`/`toAddresses`/`outInterface` DAN `disabled` (K6,
 * 2026-12-11, disetujui pemilik produk; `disabled` ditambah ke perbandingan langkah 3, lihat (1b) di bawah):
 * `outInterface` WAJIB dibandingkan untuk `src-nat` -- bridge keluar trafik NAT yang salah adalah salah
 * konfigurasi router yang NYATA, bukan kosmetik, dan tanpa ini `src-nat` dengan `outInterface` SALAH terlapor
 * `matches`. Untuk `dst-nat` kedua sisi `outInterface` selalu `undefined` (field itu tak ada di
 * `ClNat['dstNat']` maupun diisi `RouterInventory.nat[].outInterface` oleh `readRouterInventory`), jadi
 * perbandingannya otomatis `undefined === undefined` tanpa kode khusus.
 *
 * BERBEDA dari `diffPlain`/`diffDhcpServers`: kunci (`${kind}@${dstAddress}`) TIDAK dijamin unik di router nyata
 * (K7, 2026-12-11, review akhir whole-branch) -- RouterOS tidak melarang dua rule NAT berkunci sama, berbeda dari
 * nama bridge/pool/DHCP Server yang memang unik di RouterOS. Pendekatan `Map` berkunci yang dipakai di tempat lain
 * SALAH untuk NAT: ia hanya menyimpan entri TERAKHIR per kunci dan rule-rule lain hilang total dari diff tanpa
 * jejak. `diffNat` karena itu memakai DUA TAHAP yang dilacak per INDEKS array (bukan per kunci):
 *
 * (1) Pencocokan (desired -> actual): untuk tiap kunci desired, kandidat "mewakili" kunci itu adalah entri actual
 *     PERTAMA (urutan array ASLI `actualNat`, bukan urutan `Map`) yang berkunci sama DAN `disabled === false`.
 *     Tanpa kandidat seperti itu, LANGKAH 3 (K6, 2026-12-11) menambah TAHAP KEDUA: kandidat actual PERTAMA
 *     berkunci sama dengan `disabled === true` (bila ada) -- bukan diabaikan seperti sebelumnya. Kandidat yang
 *     dipilih di tahap mana pun (enabled ATAU disabled) ikut DIKONSUMSI (`consumed`), jadi tak pernah muncul lagi
 *     di tahap (2) sebagai `extra-unknown`/`extra-discard` terpisah. Tanpa kandidat sama sekali (tak ada entri
 *     berkunci sama sama sekali) -> `missing`, sama seperti sebelumnya.
 * (1b) Perbandingan kandidat terpilih ke desired (`same`, lihat di bawah) kini MENYERTAKAN `disabled`. Karena
 *      `desired.disabled` SELALU `false` (lihat jebakan `null !== false` di dokumentasi `NatDiffValue` --
 *      memproduksi `null` di sini akan membuat SETIAP kandidat enabled normal ikut `differs`, bukan cuma
 *      kandidat disabled), kandidat disabled (actual `disabled: true`) otomatis `differs` dari perbandingan ini
 *      tanpa cabang khusus, sedangkan kandidat enabled yang sama di semua field lain tetap `matches` seperti
 *      sebelumnya.
 * (2) Pelaporan sisa (actual yang TAK terpilih): SETIAP entri actual yang bukan kandidat terpilih pada tahap (1)
 *     -- duplikat aktif kedua-dst DAN entri disabled lain yang tak terpilih -- dilaporkan `extra-unknown`
 *     sendiri-sendiri (NAT tak punya daftar nama discard, jadi tak pernah `extra-discard`). Dengan ini rule
 *     disabled yang kuncinya bentrok dengan desired tapi BUKAN kandidat terpilih (mis. duplikat disabled
 *     kedua-dst untuk kunci yang sudah punya kandidat lain) TETAP terlihat, bukan hilang diam-diam; dan duplikat
 *     aktif tak lagi saling menimpa.
 */
function projectNatActual(candidate: RouterInventory['nat'][number]): NatDiffValue {
  const base: NatDiffValue = {
    kind: candidate.kind,
    dstAddress: candidate.dstAddress,
    toAddresses: candidate.toAddresses,
    disabled: candidate.disabled,
  };
  return candidate.outInterface === undefined
    ? base
    : { ...base, outInterface: candidate.outInterface };
}

/**
 * Indeks entri `actualNat` PERTAMA (urutan array asli) yang belum `consumed`, berkunci `` `${kind}@${dstAddress}`
 * `` sama dengan `key`, DAN `disabled` sama dengan parameter `disabled` -- atau `-1` bila tak ada. Dipakai
 * `diffNat` dua kali per kunci desired (K6, langkah 3): sekali dengan `disabled: false` (tahap 1, kandidat
 * enabled), dan bila itu tak ketemu, sekali lagi dengan `disabled: true` (tahap 2, kandidat disabled fallback).
 * TIDAK menandai apa pun sebagai `consumed` sendiri -- pemanggil yang melakukannya setelah memilih kandidat.
 */
function findCandidateIndex(
  actualNat: RouterInventory['nat'],
  consumed: Set<number>,
  key: string,
  disabled: boolean,
): number {
  for (let i = 0; i < actualNat.length; i++) {
    if (consumed.has(i)) continue;
    const candidate = actualNat[i];
    if (candidate === undefined) continue;
    if (`${candidate.kind}@${candidate.dstAddress}` === key && candidate.disabled === disabled) {
      return i;
    }
  }
  return -1;
}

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
          disabled: false,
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
          disabled: false,
        },
      });
    }
  }

  // Indeks (bukan kunci) entri `actualNat` yang sudah "dikonsumsi" sebagai kandidat pencocokan pada tahap (1).
  const consumed = new Set<number>();
  const result: DiffItem<NatDiffValue>[] = [];
  for (const { key, value } of desiredItems) {
    // Tahap 1: kandidat ENABLED pertama (urutan array asli) berkunci sama, belum dikonsumsi.
    let matchedIndex = findCandidateIndex(actualNat, consumed, key, false);
    // Tahap 2 (K6, langkah 3): tanpa kandidat enabled -- kandidat DISABLED pertama berkunci sama (bila ada).
    if (matchedIndex === -1) {
      matchedIndex = findCandidateIndex(actualNat, consumed, key, true);
    }
    if (matchedIndex === -1) {
      result.push({ kind: 'missing', key, desired: value, actual: null });
      continue;
    }
    consumed.add(matchedIndex);
    // biome-ignore lint/style/noNonNullAssertion: matchedIndex datang dari loop di atas yang sudah memeriksa `actualNat[i]`.
    const candidate = actualNat[matchedIndex]!;
    const actualValue = projectNatActual(candidate);
    const same =
      actualValue.kind === value.kind &&
      actualValue.dstAddress === value.dstAddress &&
      actualValue.toAddresses === value.toAddresses &&
      actualValue.outInterface === value.outInterface &&
      actualValue.disabled === value.disabled;
    result.push({
      kind: same ? 'matches' : 'differs',
      key,
      desired: value,
      actual: actualValue,
      actualId: candidate.id,
    });
  }
  for (let i = 0; i < actualNat.length; i++) {
    if (consumed.has(i)) continue;
    const item = actualNat[i];
    if (item === undefined) continue;
    result.push({
      kind: 'extra-unknown',
      key: `${item.kind}@${item.dstAddress}`,
      desired: null,
      actual: projectNatActual(item),
      actualId: item.id,
    });
  }
  return result;
}

/**
 * Pool di `actual.pools` yang NAMANYA tidak muncul di `actual.dhcpServers[].pool` MANA PUN (K5). `desired` selalu
 * `null`; `kind` selalu `extra-discard` (nama di `DISCARD_NAMES`) atau `extra-unknown` (nama lain) -- tak pernah
 * `missing`/`matches`/`differs`. `actual` diproyeksikan ke `{name, ranges}` (TANPA `id`, lihat dokumentasi
 * `DiffItem`); `id` dibawa terpisah sebagai `actualId` (langkah 3, K6/K7, 2026-12-11).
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
      actual: { name: pool.name, ranges: pool.ranges },
      actualId: pool.id,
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
    // K6: sisi desired SELALU `disabled: false` ("harus aktif") -- bridge desired tak punya konsep nonaktif,
    // sama seperti NAT (lihat dokumentasi `NatDiffValue`).
    desired.routerDesired.bridges.map((bridge) => ({
      key: bridge.name,
      value: { name: bridge.name, disabled: false },
    })),
    actual.bridges.map((bridge) => ({
      key: bridge.name,
      value: { name: bridge.name, disabled: bridge.disabled },
      id: bridge.id,
    })),
    DISCARD_NAMES,
  );
  const addresses = diffPlain(
    // K6: sisi desired SELALU `disabled: false`, sama seperti bridges di atas.
    desired.routerDesired.addresses.map((address) => ({
      key: `${address.address}@${address.bridge}`,
      value: { address: address.address, bridge: address.bridge, disabled: false },
    })),
    actual.addresses.map((address) => ({
      key: `${address.address}@${address.bridge}`,
      value: { address: address.address, bridge: address.bridge, disabled: address.disabled },
      id: address.id,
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
      id: network.id,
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
