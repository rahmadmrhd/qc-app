# Country Lock router — mesin baca-selisih (langkah 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Membaca keadaan NYATA router jump lewat REST (bridge, IP Address, IP Pool, DHCP Server/Network, NAT) dan menghitung selisihnya terhadap `routerDesired`/`nat` (langkah 1), menghasilkan `RouterDiff` per objek — murni membaca dan menghitung, TANPA menulis ke router (langkah 3) dan TANPA UI (juga langkah 3).

**Architecture:** Fungsi murni `diffRouter` (`countrylock/src/router/reconcile.ts`, pola yang sama dengan `marker.ts`/`verdict.ts` yang sudah ada) mendefinisikan tipe `RouterInventory` dan membandingkannya dengan `routerDesired`/`nat`/`network`, menghasilkan `RouterDiff` berkategori per objek — DIKERJAKAN LEBIH DULU karena murni dan tak bergantung apa pun. Jalur REST baru (`desktop/src/main/router/inventory-client.ts`) memakai primitif HTTP yang sudah ada di `rest-client.ts` (diekspos ulang, tak diduplikasi) untuk membaca 6 jenis objek router sekali jalan (paralel), menghasilkan `RouterInventory` — mengonsumsi tipe dari task pertama. Komposer `readAndDiff` (`desktop/src/main/router/router-sync.ts`) menjalankan baca inventaris + probe (untuk marker) paralel lalu memanggil `diffRouter`.

**Tech Stack:** TypeScript murni (`countrylock/`, `bun:test`), Electron main process (`desktop/`, `vitest`).

**Spec:** `docs/superpowers/specs/2026-12-10-country-lock-router-baca-selisih-design.md` (direvisi 2026-12-11: K4 pemetaan nama pool, signature `diffRouter` menambah `network`).

## Global Constraints

- **Urutan task TERBALIK dari urutan penomoran bagian di spek** (ditemukan saat pre-flight scan rencana ini, sebelum dispatch): `diffRouter` (spek §5.2) mendefinisikan TIPE `RouterInventory` yang dipakai `readRouterInventory` (spek §5.1), jadi `RouterInventory` HARUS ada lebih dulu. Task 1 di sini = §5.2 spek (`reconcile.ts`, murni, tak bergantung apa pun). Task 2 di sini = §5.1 spek (`inventory-client.ts`, REST, mengonsumsi `RouterInventory` dari Task 1).
- `RouterInventory` (tipe, bukan I/O) WAJIB di `countrylock/src/router/types.ts`, BUKAN di `desktop/`: pola yang sama dengan `RouterFacts` (tipe di `countrylock/`, pembaca I/O-nya `probeRouter` di `desktop/src/main/router/rest-client.ts`). `countrylock/` tidak pernah mengimpor dari `desktop/`.
- `/interface/bridge/port` TIDAK dibaca di langkah ini (memutuskan pertanyaan terbuka §5.1/§9 spek): `RouterInventory` tidak punya field keanggotaan port apa pun, dan N2 spek eksplisit mengecualikan keanggotaan port AKTIF dari diff ini (domain fase 6). Jadi hanya **6** permintaan REST paralel, bukan 7.
- Jalur REST (format `/rest/<menu>`, sama dengan `PATH_RESOURCE` dkk. di `rest-client.ts`), field yang dibaca per objek (dikonfirmasi terhadap dokumentasi resmi RouterOS 7.26, `manual.mikrotik.com/docs/cli-reference/`), dan pemetaan ke `RouterInventory`:
  | Jalur | Field RouterOS dibaca | Pemetaan ke `RouterInventory` |
  |---|---|---|
  | `/rest/interface/bridge` | `name` | `bridges[].name` |
  | `/rest/ip/address` | `address` (CIDR, mis. `192.168.88.2/24`), `interface` | `addresses[].address = address`, `.bridge = interface` |
  | `/rest/ip/pool` | `name`, `ranges` | `pools[].name`, `.ranges` |
  | `/rest/ip/dhcp-server` | `name`, `interface`, `address-pool`, `lease-time` | `dhcpServers[].name`, `.bridge = interface`, `.pool = address-pool`, `.leaseTime = lease-time` |
  | `/rest/ip/dhcp-server/network` | `address` (CIDR subnet, mis. `192.168.88.0/24`), `gateway` | `dhcpNetworks[].network = address`, `.gateway = gateway` |
  | `/rest/ip/firewall/nat` | `chain` (`srcnat`\|`dstnat`), `dst-address`, `to-addresses`, `out-interface` | `nat[].kind` (`chain==='srcnat'→'src-nat'`, `'dstnat'→'dst-nat'`), `.dstAddress = dst-address`, `.toAddresses = to-addresses`, `.outInterface = out-interface` (hanya ada pada `src-nat`) |
- **Jebakan RouterOS, WAJIB ditangani (Review Focus):** `address-pool` pada `/ip/dhcp-server` bernilai literal `"static-only"` bila DHCP Server itu TIDAK memakai pool dinamis sama sekali (bukan nama pool asli). `dhcpServers[].pool` tetap diisi apa adanya (string `"static-only"` termasuk), tapi `diffRouter` (Task 1) TIDAK BOLEH mencoba mencocokkannya ke daftar `pools[]` secara khusus (tak akan ketemu, `poolName` jadi `null` secara alami lewat join yang gagal — tidak perlu penanganan khusus selama join-nya memang `find` biasa yang mengembalikan `undefined`/`null` saat tak ketemu).
- **NAT yang bukan `srcnat`/`dstnat`** (chain lain, mis. firewall rule tak berhubungan Country Lock di router produksi nyata) DIKECUALIKAN SELURUHNYA dari `RouterInventory.nat[]` — tidak dibaca sebagai objek, tidak pernah muncul sebagai `extra-unknown`. Alasan: `chain` lain bukan domain NAT Country Lock sama sekali (hanya src-nat Ubiquiti dan dst-nat yang relevan, spek induk §5.6), dan melaporkan firewall rule tak berhubungan sebagai "asing" hanya membingungkan operator (beda dengan bridge/pool/dhcpServer/dhcpNetwork yang semuanya SATU namespace milik Country Lock).
- `DISCARD_NAMES` dan `dhcpServerPoolRanges` diimpor dari `../../shared/countrylock-bundle` (relatif, pola yang sama dengan `countrylock/src/bundle-types.ts`/`inject-plan.ts`) — SATU sumber, tidak disalin ke `countrylock/src/router/`.
- `DiffItem.key` per jenis objek (menjawab §9 "format `key` gabungan" spek): bridges = `name`; addresses = `` `${address}@${bridge}` `` (format persis dari contoh spek, mis. `"192.168.88.2/24@BridgeAll"`); dhcpServers = `name`; dhcpNetworks = `network`; nat = `` `${kind}@${dstAddress}` `` (WAJIB pakai `kind`, bukan `dstAddress` saja — satu profil boleh punya srcNat DAN dstNat dengan `dstAddress` sama, `NAT_DST_ADDRESS_DUPLICATE` langkah 1 hanya menolak itu ANTAR profil, bukan dalam satu profil); orphanPools = `name`.
- **`RouterDiff.orphanPools` (K5 spek, ditambahkan 2026-12-11 setelah temuan pre-dispatch: `pool1`/`dhcp_pool3` adalah pool YATIM MURNI, tak dirujuk DHCP Server apa pun, jadi tanpa bagian ini `clean` bisa `true` padahal keduanya masih ada di router)**: pool di `actual.pools` yang NAMANYA tidak muncul di `actual.dhcpServers[].pool` MANA PUN. `desired` SELALU `null` (tak ada konsep "pool yang diinginkan" independen dari DHCP Server pemakainya, konsisten K3). `kind` HANYA `extra-discard` (nama ada di `DISCARD_NAMES`) atau `extra-unknown` (nama lain) — TIDAK PERNAH `missing`/`matches`/`differs` (tak ada sisi desired untuk dibandingkan). `clean` ikut memeriksa `orphanPools` (6 larik, bukan 5): larik ini TIDAK PERNAH "semua matches" bila berisi SATU PUN entri (konstruksinya sendiri hanya menghasilkan extra-discard/extra-unknown), jadi ADA pool yatim = `clean: false`, selalu.
- Cek silang `router.ip` terhadap `routerDesired.addresses` (disebut "[Builder]" di §5.2/§9 spek) SUDAH ADA sejak langkah 1 Task 2 (`ROUTER_IP_NOT_IN_ADDRESSES`, `shared/countrylock-bundle.ts`) — JANGAN menambahkannya lagi di langkah ini, item itu sudah tertutup.
- `readAndDiff` (Task 3) menerima SATU objek flat (pola sama dengan `ProbeRouterOptions`, bukan dua parameter terpisah): bila `readRouterInventory` DAN `probeRouter` keduanya gagal, surfacing `outcome` dari `readRouterInventory` (tie-break; inventaris adalah kebutuhan utama operasi ini).

## Review Focus

- **`dhcpServerPoolRanges` mengembalikan `null` di sisi desired** (bridge/dhcpNetwork yang cocok belum ada, atau draf belum lengkap) SEDANGKAN sisi actual punya rentang pool nyata — `differs` tetap harus terdeteksi (null vs string bukan `matches`), bukan dianggap "tak terbandingkan" dan diam-diam dilewati. Task 1.
- **DHCP Server `poolLabel: 'mikrotik-only'` (bukan `'all'`)** — `dhcpServerPoolRanges` mengambil cabang `lockedAddress` (alamat IPv4 terkunci TUNGGAL, bukan hasil `computeIpPool`); `DhcpServerDiffFields.poolRanges` sisi desired HARUS tetap terhitung benar untuk cabang ini (tanpa `ClDhcpServerDesired.lockedAddress` yang hilang dari `server` yang diteruskan ke `dhcpServerPoolRanges`, bukan sekadar field yang disebutkan di prosa task). Task 1.
- **Pool yatim (`orphanPools`, K5) yang DISCARD DAN yang bukan** — pool tak dirujuk DHCP Server apa pun bernama `pool1`/`dhcp_pool3` (di `DISCARD_NAMES`) harus `extra-discard`, pool tak dirujuk bernama lain harus `extra-unknown`; `clean` harus `false` selama `orphanPools` tak kosong meski 5 bagian lain `matches`. Task 1.
- **NAT src-nat dengan `outInterface` beda (K6)** — salah bridge keluar trafik NAT adalah salah konfigurasi nyata; harus `differs`, bukan `matches` yang mengabaikan field itu. Task 1.
- **Profil dengan srcNat DAN dstNat berbagi `dstAddress` yang sama** (kasus sah sejak langkah 1, `NAT_DST_ADDRESS_DUPLICATE` tak menolaknya) — `diffRouter` harus menghasilkan DUA `DiffItem` NAT terpisah (key `src-nat@<alamat>` dan `dst-nat@<alamat>`), tidak boleh collide/menimpa satu sama lain. Task 1.
- **`address-pool` bernilai `"static-only"`** pada DHCP Server MIKROTIK ONLY yang sungguhan (lihat jebakan RouterOS di atas) — `poolName` di sisi actual harus `null` (tak ketemu di `pools[]`), BUKAN string `"static-only"` yang nyasar jadi nama pool palsu. Task 1 (perilaku `diffRouter`) dan Task 2 (pastikan `inventory-client.ts` membaca nilainya apa adanya, tak mencoba "membersihkannya").
- **Satu dari 6 permintaan REST gagal** (mis. router sibuk menjawab `/ip/firewall/nat` lambat): `readRouterInventory` WAJIB mengembalikan `ok:false` SELURUHNYA (G1 spek: "satu gagal = seluruh hasil ok:false"), tanpa diff parsial. Task 2.
- **NAT rule dengan `chain` selain `srcnat`/`dstnat`** di router produksi nyata (lihat Global Constraints) — tidak boleh muncul SAMA SEKALI di `RouterDiff.nat`, bukan sebagai `extra-unknown`. Task 2.

---

## Task 1: Fungsi murni `diffRouter` (`countrylock/src/router/reconcile.ts`)

**Files:**
- Modify: `countrylock/src/router/types.ts` (tambah `RouterInventory`)
- Create: `countrylock/src/router/reconcile.ts`
- Modify: `countrylock/src/router/index.ts` (ekspor simbol baru)
- Test: `countrylock/src/router/reconcile.test.ts` (baru)

**Interfaces:**
- Consumes: `DISCARD_NAMES`, `dhcpServerPoolRanges`, `ClRouterDesired`, `ClDhcpServerDesired`, `ClProfile`, `ClSettings` dari `../../shared/countrylock-bundle` (langkah 1, sudah ada, tidak berubah).
- Produces: `RouterInventory` (TIPE di `types.ts`, dipakai Task 2); `DiffItemKind`, `DiffItem<T>`, `DhcpServerDiffFields`, `RouterDiff`, `diffRouter(desired, actual): RouterDiff` — signature PERSIS dari spek §5.2 (sudah direvisi menambah `network`):
  ```ts
  export function diffRouter(
    desired: { routerDesired: ClRouterDesired; nat: ClProfile['nat'][]; network: ClSettings['network'] },
    actual: RouterInventory,
  ): RouterDiff;
  ```

- [ ] **Step 1: Tambah `RouterInventory` ke `countrylock/src/router/types.ts`**

Tipe PERSIS dari §5.1 spek (lihat tabel Global Constraints paket ini untuk field mentah yang dipetakan ke sana):
```ts
export interface RouterInventory {
  bridges: { name: string }[];
  addresses: { address: string; bridge: string }[];
  pools: { name: string; ranges: string }[];
  dhcpServers: { name: string; bridge: string; pool: string; leaseTime: string }[];
  dhcpNetworks: { network: string; gateway: string }[];
  nat: { kind: 'src-nat' | 'dst-nat'; dstAddress: string; outInterface?: string; toAddresses: string }[];
}
```

- [ ] **Step 2: Tulis tabel kasus tes untuk tiap kategori `DiffItemKind`, per jenis objek (bridges dulu, yang paling sederhana)**

```ts
import { describe, expect, test } from 'bun:test';
import { diffRouter } from './reconcile';

const EMPTY_DESIRED = { routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] }, nat: [], network: { computerIp: '10.0.0.5', prefixLength: 24 } };
const EMPTY_ACTUAL = { bridges: [], addresses: [], pools: [], dhcpServers: [], dhcpNetworks: [], nat: [] };

test('bridges: missing (desired saja)', () => {
  const diff = diffRouter({ ...EMPTY_DESIRED, routerDesired: { ...EMPTY_DESIRED.routerDesired, bridges: [{ name: 'bridge1' }] } }, EMPTY_ACTUAL);
  expect(diff.bridges).toEqual([{ kind: 'missing', key: 'bridge1', desired: { name: 'bridge1' }, actual: null }]);
  expect(diff.clean).toBe(false);
});

test('bridges: extra-discard (actual saja, nama di DISCARD_NAMES)', () => {
  const diff = diffRouter(EMPTY_DESIRED, { ...EMPTY_ACTUAL, bridges: [{ name: 'BridgeMikrotik' }] });
  expect(diff.bridges).toEqual([{ kind: 'extra-discard', key: 'BridgeMikrotik', desired: null, actual: { name: 'BridgeMikrotik' } }]);
});

test('bridges: extra-unknown (actual saja, nama BUKAN di DISCARD_NAMES)', () => {
  const diff = diffRouter(EMPTY_DESIRED, { ...EMPTY_ACTUAL, bridges: [{ name: 'VLAN-lain' }] });
  expect(diff.bridges).toEqual([{ kind: 'extra-unknown', key: 'VLAN-lain', desired: null, actual: { name: 'VLAN-lain' } }]);
});

test('bridges: matches (sama di kedua sisi)', () => {
  const desired = { ...EMPTY_DESIRED, routerDesired: { ...EMPTY_DESIRED.routerDesired, bridges: [{ name: 'bridge1' }] } };
  const diff = diffRouter(desired, { ...EMPTY_ACTUAL, bridges: [{ name: 'bridge1' }] });
  expect(diff.bridges).toEqual([{ kind: 'matches', key: 'bridge1', desired: { name: 'bridge1' }, actual: { name: 'bridge1' } }]);
  expect(diff.clean).toBe(true);
});
```

Catatan untuk `addresses`: `kind: 'differs'` muncul ketika `key` (`${address}@${bridge}`) TIDAK cocok di kedua sisi tetapi secara logis "objek yang sama" diharapkan sinkron -- karena `addresses` KEYED langsung oleh gabungan address+bridge, `differs` di sini sebetulnya TIDAK PERNAH terjadi secara alami (dua entri dengan key sama otomatis identik isinya); jadi untuk `addresses` hanya `missing`/`extra-discard`/`extra-unknown`/`matches` yang realistis muncul -- JANGAN menulis tes `differs` untuk `addresses` yang memaksakan skenario tak masuk akal.

- [ ] **Step 3: Jalankan tes Step 2, pastikan gagal**

Run: `bun run --cwd countrylock test -- reconcile`
Expected: FAIL (modul `reconcile.ts` belum ada)

- [ ] **Step 4: Implementasikan `diffRouter` untuk `bridges`/`addresses`/`dhcpNetworks` (pola generik per-objek)**

Tulis satu fungsi generik dipakai ulang untuk bridges/addresses/dhcpNetworks (ketiganya: `missing`/`extra-discard`/`extra-unknown`/`matches` biasa, TANPA logika pool):
```ts
function diffPlain<T>(
  desiredItems: { key: string; value: T }[],
  actualItems: { key: string; value: T }[],
  discardNames: readonly string[],
): DiffItem<T>[]
```
`extra-discard` hanya untuk bridges (key = name, dicocokkan ke `DISCARD_NAMES`); `addresses`/`dhcpNetworks` TIDAK memakai daftar dibuang (spek §3 langkah 1: hanya bridge dan pool yang didaftar dibuang, bukan address/dhcpNetwork) -- `discardNames` kosong `[]` untuk keduanya. `matches`/`differs` dibedakan `JSON.stringify` nilai kedua sisi (urutan key objek literal tetap karena `T` selalu dibangun dengan urutan field yang sama).

- [ ] **Step 5: Jalankan tes Step 2, pastikan lolos**

Run: `bun run --cwd countrylock test -- reconcile`
Expected: PASS untuk tes bridges

- [ ] **Step 6: Tulis tes untuk `dhcpServers` (termasuk pool, `poolName`, dan Review Focus "static-only" + "poolRanges null di desired")**

```ts
test('dhcpServers: differs karena poolRanges beda (actual pool ditemukan di pools[])', () => {
  const desired = {
    routerDesired: {
      bridges: [{ name: 'bridge1' }],
      addresses: [{ address: '10.0.0.1/24', bridge: 'bridge1' }],
      dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' }],
      dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.1' }],
    },
    nat: [],
    network: { computerIp: '10.0.0.5', prefixLength: 24 },
  };
  const actual = {
    ...EMPTY_ACTUAL,
    pools: [{ name: 'pool-lama', ranges: '10.0.0.2-10.0.0.254' }], // beda dari hitungan desired (pengecualian computerIp)
    dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', pool: 'pool-lama', leaseTime: '1m' }],
  };
  const diff = diffRouter(desired, actual);
  expect(diff.dhcpServers[0]?.kind).toBe('differs');
  expect(diff.dhcpServers[0]?.actual?.poolName).toBe('pool-lama'); // nama asli TERBAWA, bukan dibuang
});

test('dhcpServers: pool actual "static-only" -> poolName null (tak ketemu di pools[])', () => {
  const actual = {
    ...EMPTY_ACTUAL,
    dhcpServers: [{ name: 'dhcp-mikrotik-only', bridge: 'bridge1', pool: 'static-only', leaseTime: '1m' }],
  };
  const diff = diffRouter(EMPTY_DESIRED, actual);
  expect(diff.dhcpServers[0]?.actual?.poolName).toBeNull();
});

// Review Focus: desired.poolRanges null (bridge BELUM punya address yang cocok, draf belum lengkap) SEDANGKAN
// actual punya rentang pool nyata -- harus tetap 'differs' (null !== string), bukan diam-diam dilewati/matches.
test('dhcpServers: desired poolRanges null (bridge tak punya address) vs actual punya rentang nyata -> differs', () => {
  const desired = {
    routerDesired: {
      bridges: [{ name: 'bridge1' }],
      addresses: [], // kosong -> dhcpServerPoolRanges tak menemukan address untuk bridge1 -> null
      dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' }],
      dhcpNetworks: [],
    },
    nat: [],
    network: { computerIp: '10.0.0.5', prefixLength: 24 },
  };
  const actual = {
    ...EMPTY_ACTUAL,
    pools: [{ name: 'pool-nyata', ranges: '10.0.0.2-10.0.0.254' }],
    dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', pool: 'pool-nyata', leaseTime: '1m' }],
  };
  const diff = diffRouter(desired, actual);
  expect(diff.dhcpServers[0]?.desired?.poolRanges).toBeNull();
  expect(diff.dhcpServers[0]?.kind).toBe('differs');
});

// Review Focus: poolLabel 'mikrotik-only' mengambil cabang BERBEDA dhcpServerPoolRanges (lockedAddress,
// BUKAN computeIpPool) -- tanpa meneruskan `lockedAddress` apa adanya ke dhcpServerPoolRanges, cabang ini
// akan selalu null walau lockedAddress terisi sah.
test('dhcpServers: poolLabel mikrotik-only -> poolRanges desired = lockedAddress apa adanya', () => {
  const desired = {
    ...EMPTY_DESIRED,
    routerDesired: {
      ...EMPTY_DESIRED.routerDesired,
      dhcpServers: [{ name: 'dhcp2', bridge: 'bridge1', poolLabel: 'mikrotik-only' as const, leaseTime: '5s', lockedAddress: '192.168.88.1' }],
    },
  };
  const actual = { ...EMPTY_ACTUAL, pools: [{ name: 'mikrotik-pool', ranges: '192.168.88.1' }], dhcpServers: [{ name: 'dhcp2', bridge: 'bridge1', pool: 'mikrotik-pool', leaseTime: '5s' }] };
  const diff = diffRouter(desired, actual);
  expect(diff.dhcpServers[0]?.desired?.poolRanges).toBe('192.168.88.1');
  expect(diff.dhcpServers[0]?.kind).toBe('matches');
});
```

- [ ] **Step 7: Jalankan tes Step 6, pastikan gagal, lalu implementasikan `dhcpServers`**

Run: `bun run --cwd countrylock test -- reconcile` (Expected: FAIL)

Bangun `DhcpServerDiffFields` untuk SISI DESIRED: `{name, bridge, leaseTime, poolLabel, poolRanges: dhcpServerPoolRanges({routerDesired: desired.routerDesired, network: desired.network}, server), poolName: null}` -- `server` diteruskan APA ADANYA (objek `ClDhcpServerDesired` utuh TERMASUK `lockedAddress`-nya bila ada), bukan destrukturisasi sebagian, karena `dhcpServerPoolRanges` membaca `server.lockedAddress` sendiri untuk cabang `poolLabel: 'mikrotik-only'`. Untuk SISI ACTUAL: `{name, bridge, leaseTime, poolLabel: '' (kosong, actual tak punya label kosmetik), poolRanges: actual.pools.find(p => p.name === server.pool)?.ranges ?? null, poolName: actual.pools.some(p => p.name === server.pool) ? server.pool : null}` (JOIN BENAR: `poolName` HANYA diisi bila nama itu SUNGGUH ketemu di `pools[]` -- `"static-only"` atau nama pool yang sudah dihapus tak akan ketemu, otomatis jadi `null` tanpa penanganan khusus). Perbandingan `matches`/`differs`: HANYA `bridge`, `leaseTime`, dan `poolRanges` yang dibandingkan (BUKAN `poolLabel` -- kosmetik, BUKAN `poolName` -- actual-only, tak ada lawannya di desired).

- [ ] **Step 8: Jalankan tes Step 6, pastikan lolos**

Run: `bun run --cwd countrylock test -- reconcile`
Expected: PASS

- [ ] **Step 9: Tulis dan implementasikan tes `nat` (termasuk Review Focus: srcNat+dstNat satu profil berbagi `dstAddress`)**

```ts
test('nat: satu profil srcNat+dstNat berbagi dstAddress -> dua DiffItem terpisah (key beda kind)', () => {
  const desired = {
    ...EMPTY_DESIRED,
    nat: [{
      srcNat: { dstAddress: '192.168.88.50', outInterface: 'bridge1', toAddresses: '10.0.0.5' },
      dstNat: { dstAddress: '192.168.88.50', toAddresses: '192.168.1.20' },
    }],
  };
  const diff = diffRouter(desired, EMPTY_ACTUAL);
  expect(diff.nat).toHaveLength(2);
  expect(diff.nat.map((d) => d.key).sort()).toEqual(['dst-nat@192.168.88.50', 'src-nat@192.168.88.50']);
});

// K6 (2026-12-11, ditemukan implementer saat menulis kode, dibawa ke pemilik produk sebelum task review):
// outInterface WAJIB ikut dibandingkan untuk src-nat -- salah bridge keluar adalah salah konfigurasi nyata,
// bukan kosmetik. Tanpa ini, src-nat dengan outInterface SALAH akan terlapor 'matches'.
test('nat: src-nat beda outInterface -> differs (outInterface IKUT dibandingkan)', () => {
  const desired = {
    ...EMPTY_DESIRED,
    nat: [{ srcNat: { dstAddress: '192.168.88.50', outInterface: 'bridge1', toAddresses: '10.0.0.5' }, dstNat: null }],
  };
  const actual = { ...EMPTY_ACTUAL, nat: [{ kind: 'src-nat' as const, dstAddress: '192.168.88.50', outInterface: 'bridge2', toAddresses: '10.0.0.5' }] };
  const diff = diffRouter(desired, actual);
  expect(diff.nat[0]?.kind).toBe('differs');
});
```

Bangun daftar desired NAT dengan `flatMap` atas `nat: ClProfile['nat'][]`: tiap profil menyumbang ENTRI `src-nat` (bila `srcNat !== null`, MEMBAWA `outInterface`) dan ENTRI `dst-nat` (bila `dstNat !== null`, TANPA `outInterface` -- `dstNat` tidak punya field itu sama sekali), key `` `${kind}@${dstAddress}` ``. Sisi actual dari `RouterInventory.nat[]` langsung (key sama, `outInterface` sudah ada di tipe `RouterInventory.nat[].outInterface?`). Perbandingan `matches`/`differs`: `kind`, `dstAddress`, `toAddresses`, DAN `outInterface` (K6) -- untuk dst-nat, kedua sisi `outInterface` selalu `undefined`, jadi perbandingan otomatis `undefined === undefined` tanpa kode khusus.

- [ ] **Step 10: Jalankan tes, pastikan lolos, lalu tes bahwa `diffRouter` TIDAK menyaring ulang chain NAT (bukti negatif: penyaringan itu tugas Task 2, bukan di sini)**

```ts
test('actual.nat berisi entri src-nat/dst-nat apa adanya -> diperlakukan langsung, tanpa penyaringan ganda', () => {
  const diff = diffRouter(EMPTY_DESIRED, { ...EMPTY_ACTUAL, nat: [{ kind: 'dst-nat', dstAddress: '192.168.88.50', toAddresses: '192.168.1.20' }] });
  expect(diff.nat).toEqual([{ kind: 'extra-unknown', key: 'dst-nat@192.168.88.50', desired: null, actual: { kind: 'dst-nat', dstAddress: '192.168.88.50', toAddresses: '192.168.1.20' } }]);
});
```

(`RouterInventory.nat` per TIPE-nya hanya bisa berisi `kind: 'src-nat' | 'dst-nat'` -- penyaringan chain lain yang mencegah entri bukan-srcnat/dstnat MASUK ke larik ini adalah tugas `readRouterInventory`, Task 2, bukan tugas `diffRouter`. Tes di sini hanya memastikan `diffRouter` memperlakukan entri yang SUDAH masuk larik ini apa adanya.)

Run: `bun run --cwd countrylock test -- reconcile`
Expected: PASS

- [ ] **Step 11: Tulis tes `orphanPools` (K5 spek, Review Focus): pool dirujuk DHCP Server TIDAK masuk; pool tak dirujuk DAN di `DISCARD_NAMES` -> `extra-discard`; pool tak dirujuk DAN nama lain -> `extra-unknown`; `clean` tetap `false` walau 5 bagian lain `matches`**

```ts
test('orphanPools: pool dirujuk dhcpServers TIDAK masuk orphanPools', () => {
  const desired = {
    ...EMPTY_DESIRED,
    routerDesired: { ...EMPTY_DESIRED.routerDesired, dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' }] },
  };
  const actual = { ...EMPTY_ACTUAL, pools: [{ name: 'pool-dipakai', ranges: '10.0.0.2-10.0.0.254' }], dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', pool: 'pool-dipakai', leaseTime: '1m' }] };
  const diff = diffRouter(desired, actual);
  expect(diff.orphanPools).toEqual([]);
});

test('orphanPools: pool1 (DISCARD_NAMES) tak dirujuk dhcpServers mana pun -> extra-discard', () => {
  const diff = diffRouter(EMPTY_DESIRED, { ...EMPTY_ACTUAL, pools: [{ name: 'pool1', ranges: '192.168.88.3-192.168.88.254' }] });
  expect(diff.orphanPools).toEqual([{ kind: 'extra-discard', key: 'pool1', desired: null, actual: { name: 'pool1', ranges: '192.168.88.3-192.168.88.254' } }]);
  expect(diff.clean).toBe(false);
});

test('orphanPools: pool tak dirujuk dan BUKAN di DISCARD_NAMES -> extra-unknown', () => {
  const diff = diffRouter(EMPTY_DESIRED, { ...EMPTY_ACTUAL, pools: [{ name: 'pool-asing', ranges: '10.0.0.2-10.0.0.254' }] });
  expect(diff.orphanPools).toEqual([{ kind: 'extra-unknown', key: 'pool-asing', desired: null, actual: { name: 'pool-asing', ranges: '10.0.0.2-10.0.0.254' } }]);
});
```

- [ ] **Step 12: Jalankan tes Step 11, pastikan gagal, lalu implementasikan `orphanPools`**

Run: `bun run --cwd countrylock test -- reconcile` (Expected: FAIL, `orphanPools` belum ada di hasil)

Setelah `dhcpServers` dihitung (Step 7), kumpulkan himpunan nama pool yang DIRUJUK (`new Set(actual.dhcpServers.map(s => s.pool))`); filter `actual.pools` yang NAMANYA TIDAK ada di himpunan itu; map tiap sisa ke `DiffItem<{name, ranges}>` dengan `desired: null`, `kind: DISCARD_NAMES.includes(pool.name) ? 'extra-discard' : 'extra-unknown'`, `key: pool.name`.

- [ ] **Step 13: Jalankan tes Step 11, pastikan lolos**

Run: `bun run --cwd countrylock test -- reconcile`
Expected: PASS

- [ ] **Step 14: Rakit `clean` dan `RouterDiff` lengkap, jalankan SEMUA tes `reconcile.test.ts`**

`clean = SEMUA DiffItem di SEMUA 6 larik (bridges, addresses, dhcpServers, dhcpNetworks, nat, orphanPools) berkind 'matches'` (larik kosong dihitung "semua matches" -- vacuous true; `orphanPools` TAK PERNAH berisi `'matches'` secara konstruksi -- lihat Step 12 -- jadi SATU PUN entri di sana membuat `clean: false`, konsisten tes Step 11).

Run: `bun run --cwd countrylock test -- reconcile`
Expected: PASS semuanya

- [ ] **Step 15: Ekspor simbol baru dari `countrylock/src/router/index.ts`**

Tambah: `export type { DiffItem, DiffItemKind, DhcpServerDiffFields, RouterDiff } from './reconcile'; export { diffRouter } from './reconcile';` dan pastikan `export type * from './types'` (sudah ada) otomatis membawa `RouterInventory`.

- [ ] **Step 16: `bun run --cwd countrylock typecheck && bun run --cwd countrylock test`**

Run: `bun run --cwd countrylock typecheck && bun run --cwd countrylock test`
Expected: PASS semuanya (532+ tes lama tetap hijau)

- [ ] **Step 17: Commit**

```bash
git add countrylock/src/router/types.ts countrylock/src/router/reconcile.ts countrylock/src/router/reconcile.test.ts countrylock/src/router/index.ts
git commit -m "feat(countrylock): diffRouter murni -- selisih router per objek (missing/extra-discard/extra-unknown/matches/differs)"
```

## Task 2: Jalur REST baru untuk membaca inventaris router (`inventory-client.ts`)

**Files:**
- Modify: `desktop/src/main/router/rest-client.ts` (ekspor ulang primitif GET generik + `Outcome`)
- Create: `desktop/src/main/router/inventory-client.ts`
- Modify: `desktop/test-support/fake-router-rest.ts` (tambah payload 6 jalur baru)
- Test: `desktop/src/main/router/inventory-client.test.ts` (baru)

**Interfaces:**
- Consumes: `RouterInventory` (Task 1, `@countrylock/router`).
- Produces: `fetchRouterJson(fetchImpl, base, path, authorization, timeoutMs, signal): Promise<{ok:true; json:unknown} | {ok:false; outcome: Outcome}>` (ekspor dari `rest-client.ts`, GANTI NAMA fungsi privat `getJson` yang sudah ada menjadi ini dan ekspor; semua pemanggil internal `probeRouter` ikut berganti nama, perilaku TIDAK berubah); `export type Outcome` (alias yang sudah ada, tambah `export`); `readRouterInventory(options: ProbeRouterOptions): Promise<{ok:true; inventory: RouterInventory} | {ok:false; outcome: Outcome}>`.

- [ ] **Step 1: Tulis tes yang gagal untuk `readRouterInventory` (kasus dasar: semua 6 jalur sukses)**

Di `inventory-client.test.ts`, tiru pola `rest-client.test.ts` (server HTTP palsu `startFakeRouterRest`, BUKAN `fetchImpl` palsu buatan sendiri). Tambahkan dulu data uji ke `FakeRouterData` (Step 2) lalu:

```ts
import { startFakeRouterRest } from '../../../test-support/fake-router-rest';
import { readRouterInventory } from './inventory-client';

test('membaca 6 jenis objek dan memetakannya ke RouterInventory', async () => {
  const server = await startFakeRouterRest(() => undefined, {
    bridges: [{ name: 'bridge1' }],
    addresses: [{ address: '192.168.88.2/24', interface: 'bridge1' }],
    pools: [{ name: 'pool-all', ranges: '192.168.88.10-192.168.88.254' }],
    dhcpServers: [
      { name: 'dhcp1', interface: 'bridge1', 'address-pool': 'pool-all', 'lease-time': '1m' },
    ],
    dhcpNetworks: [{ address: '192.168.88.0/24', gateway: '192.168.88.2' }],
    nat: [
      { chain: 'dstnat', 'dst-address': '192.168.88.50', 'to-addresses': '192.168.1.20' },
      { chain: 'forward', 'dst-address': '0.0.0.0/0', 'to-addresses': '' },
    ],
  });
  servers.push(server);

  const result = await readRouterInventory({
    host: '127.0.0.1',
    port: server.port,
    username: 'admin',
    password: 'x',
    timeoutMs: 2000,
  });

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.inventory).toEqual({
    bridges: [{ name: 'bridge1' }],
    addresses: [{ address: '192.168.88.2/24', bridge: 'bridge1' }],
    pools: [{ name: 'pool-all', ranges: '192.168.88.10-192.168.88.254' }],
    dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', pool: 'pool-all', leaseTime: '1m' }],
    dhcpNetworks: [{ network: '192.168.88.0/24', gateway: '192.168.88.2' }],
    // chain 'forward' DIBUANG (bukan srcnat/dstnat): hanya 1 entri, bukan 2.
    nat: [{ kind: 'dst-nat', dstAddress: '192.168.88.50', toAddresses: '192.168.1.20' }],
  });
});
```

- [ ] **Step 2: Perluas `FakeRouterData`/`payloads` di `fake-router-rest.ts` dengan 6 field baru**

Tambah field opsional `bridges?: unknown`, `addresses?: unknown`, `pools?: unknown`, `dhcpServers?: unknown`, `dhcpNetworks?: unknown`, `nat?: unknown` ke `FakeRouterData` (bawaan `[]` tiap-tiap, sama dengan `scripts`), dan tambah 6 entri ke `payloads` map memakai jalur persis dari tabel Global Constraints (`/rest/interface/bridge`, `/rest/ip/address`, `/rest/ip/pool`, `/rest/ip/dhcp-server`, `/rest/ip/dhcp-server/network`, `/rest/ip/firewall/nat`).

- [ ] **Step 3: Jalankan tes Step 1, pastikan gagal** (fungsi belum ada)

Run: `bun run --cwd desktop test -- inventory-client`
Expected: FAIL (`readRouterInventory` tak ditemukan / modul tak ada)

- [ ] **Step 4: Ekspor primitif generik dari `rest-client.ts`**

Ganti nama fungsi privat `getJson` menjadi `fetchRouterJson` dan tambahkan `export` (perilaku fungsi TIDAK berubah sama sekali); tambahkan `export` pada deklarasi `type Outcome`; perbarui SEMUA pemanggilan di `probeRouter` (variabel `get = (path) => fetchRouterJson(...)`) mengikuti nama baru. Jangan mengubah `DEFAULT_TIMEOUT_MS`, `BODY_LIMIT_BYTES`, atau logika timeout/redirect/body-limit sama sekali.

- [ ] **Step 5: Implementasikan `readRouterInventory` di `inventory-client.ts`**

Bangun `authorization` dari `username`/`password` (pola 1-baris SAMA dengan `probeRouter`, Basic base64, tidak diekstrak jadi helper bersama). Validasi `host`/`port` seperti `probeRouter` (`isIpv4`, port 1-65535) — gagal = `{ok:false, outcome:'unavailable'}` (tanpa permintaan jaringan, konsisten `detail` TIDAK dipakai di sini karena `RouterInventory`'s return type tak punya field `detail`, cukup `outcome`). Kirim 6 `fetchRouterJson` PARALEL (`Promise.all`) ke 6 jalur dari tabel. Satu pun `ok:false` → kembalikan `{ok:false, outcome}` dari kegagalan PERTAMA dalam urutan array `Promise.all` (indeks array, bukan urutan selesai). Semua sukses → map tiap jalur ke bentuk `RouterInventory` persis sesuai pemetaan tabel (NAT: filter `chain === 'srcnat' || chain === 'dstnat'` SEBELUM memetakan, buang sisanya; `outInterface` HANYA diisi untuk entri `chain === 'srcnat'` DAN field `out-interface` ada sebagai string pada rule itu -- CHAIN-CONDITIONED, bukan sekadar keberadaan field: entri `dstnat` TIDAK PERNAH membawa `outInterface`, apa pun nilai `out-interface` di respons RouterOS untuk entri itu, karena `reconcile.ts` (Task 1) mengandalkan invarian "dst-nat selalu `undefined` di kedua sisi"; RouterOS kadang mengembalikan `out-interface` berisi string kosong pada rule yang bukan src-nat, jadi pemeriksaan field-presence saja TIDAK CUKUP). Validasi longgar tipe-per-field (tiap entri array hasil RouterOS adalah objek; field yang bukan string pada entri tertentu = entri itu DILEWATI dari hasil, bukan melempar/menggagalkan seluruh pembacaan — RouterOS TIDAK tepercaya bentuknya, pola yang sama dengan `readDeviceMode`/`readMarker` di `rest-client.ts`). **Catatan 2026-12-11 (review akhir, isu Minor #3, keputusan implementer -- bukan keputusan produk karena tak mengubah perilaku yang diamati): rule NAT TANPA `dst-address` atau `to-addresses` (mis. rule `action=masquerade` khas RouterOS yang tak punya kedua field itu) SENGAJA DILEWATI dari `RouterInventory.nat` -- bukan domain Country Lock (`ClNat` hanya memodelkan NAT redirect berbasis `dstAddress`, bukan masquerade), dan `dst-address`/`to-addresses` adalah field WAJIB bagi NAT yang relevan Country Lock (spek induk §5.6: hanya satu src-nat dan satu dst-nat Ubiquiti). Jangan memetakannya dengan string kosong -- itu akan membuat rule tak relevan muncul sebagai `extra-unknown` palsu.**

- [ ] **Step 6: Jalankan tes Step 1, pastikan lolos**

Run: `bun run --cwd desktop test -- inventory-client`
Expected: PASS

- [ ] **Step 7: Tambah tes Review Focus (satu jalur gagal; `address-pool` "static-only" dibaca apa adanya)**

```ts
test('satu dari 6 jalur gagal (dhcp-server 500) -> seluruh hasil ok:false', async () => {
  const server = await startFakeRouterRest((path) =>
    path === '/rest/ip/dhcp-server' ? 'error' : undefined,
  );
  servers.push(server);
  const result = await readRouterInventory({ host: '127.0.0.1', port: server.port, username: 'admin', password: 'x', timeoutMs: 2000 });
  expect(result.ok).toBe(false);
});

test('address-pool static-only dibaca apa adanya (bukan nama pool)', async () => {
  const server = await startFakeRouterRest(() => undefined, {
    dhcpServers: [{ name: 'dhcp-mikrotik-only', interface: 'bridge1', 'address-pool': 'static-only', 'lease-time': '1m' }],
  });
  servers.push(server);
  const result = await readRouterInventory({ host: '127.0.0.1', port: server.port, username: 'admin', password: 'x', timeoutMs: 2000 });
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.inventory.dhcpServers[0]?.pool).toBe('static-only');
});
```

Run: `bun run --cwd desktop test -- inventory-client`
Expected: PASS (semua tes berkas ini)

- [ ] **Step 8: `bun run --cwd desktop typecheck` dan `bun run --cwd desktop test` (seluruh berkas, memastikan rename `getJson`→`fetchRouterJson` tak merusak `rest-client.test.ts`)**

Run: `bun run --cwd desktop typecheck && bun run --cwd desktop test`
Expected: PASS semuanya

- [ ] **Step 9: Commit**

```bash
git add desktop/src/main/router/rest-client.ts desktop/src/main/router/inventory-client.ts desktop/src/main/router/inventory-client.test.ts desktop/test-support/fake-router-rest.ts
git commit -m "feat(countrylock): jalur REST baca inventaris router (bridge/IP/pool/DHCP/NAT)"
```

## Task 3: Komposer `readAndDiff` (`desktop/src/main/router/router-sync.ts`)

**Files:**
- Create: `desktop/src/main/router/router-sync.ts`
- Test: `desktop/src/main/router/router-sync.test.ts` (baru)

**Interfaces:**
- Consumes: `readRouterInventory` (Task 2), `diffRouter`+`RouterDiff` (Task 1), `probeRouter`+`markerState` (fase 5a, sudah ada), `ClRouterDesired`/`ClProfile`/`ClSettings` dari `@shared/countrylock-bundle` (alias tsconfig/vitest yang SUDAH ADA di `desktop/`, BUKAN relative path -- pola yang sama dengan `desktop/src/main/bundle/bundle-store.ts`).
- Produces:
  ```ts
  export interface RouterSyncOptions extends ProbeRouterOptions {
    routerHash: string;
    routerDesired: ClRouterDesired;
    nat: ClProfile['nat'][];
    network: ClSettings['network'];
  }

  export async function readAndDiff(
    options: RouterSyncOptions,
  ): Promise<
    | { ok: true; diff: RouterDiff; marker: MarkerState }
    | { ok: false; outcome: RouterProbeOutcome }
  >;
  ```

- [ ] **Step 1: Tulis tes dasar (sukses: inventaris + probe keduanya ok, marker dihitung dari hasil probe)**

Pola sama dengan Task 2 (server HTTP palsu `startFakeRouterRest`, bukan mock fungsi):
```ts
import { startFakeRouterRest } from '../../../test-support/fake-router-rest';
import { readAndDiff } from './router-sync';

test('inventaris + probe sukses -> diff terhitung, marker dari hasil probe', async () => {
  const server = await startFakeRouterRest(() => undefined, {
    bridges: [{ name: 'bridge1' }],
    scripts: [{ name: 'qc-state', source: JSON.stringify({ v: 1, bundle: 3, routerHash: 'a'.repeat(64), mode: 'single', at: '2026-12-11T00:00:00.000Z' }) }],
  });
  servers.push(server);
  const result = await readAndDiff({
    host: '127.0.0.1', port: server.port, username: 'admin', password: 'x', timeoutMs: 2000,
    routerHash: 'a'.repeat(64),
    routerDesired: { bridges: [{ name: 'bridge1' }], addresses: [], dhcpServers: [], dhcpNetworks: [] },
    nat: [], network: { computerIp: '10.0.0.5', prefixLength: 24 },
  });
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.marker).toBe('in-sync');
    expect(result.diff.bridges).toEqual([{ kind: 'matches', key: 'bridge1', desired: { name: 'bridge1' }, actual: { name: 'bridge1' } }]);
  }
});
```

- [ ] **Step 2: Jalankan tes Step 1, pastikan gagal**

Run: `bun run --cwd desktop test -- router-sync`
Expected: FAIL (modul belum ada)

- [ ] **Step 3: Implementasikan `readAndDiff`**

`Promise.all([readRouterInventory(options), probeRouter(options)])` (options sama persis untuk keduanya, structural typing `RouterSyncOptions` sudah superset `ProbeRouterOptions`). Inventaris gagal → kembalikan `{ok:false, outcome: inventory.outcome}` TANPA menunggu/memeriksa hasil probe lebih lanjut (walau `Promise.all` tetap menunggu keduanya selesai secara teknis, keputusan "siapa menang" diambil SETELAH keduanya resolve, sesuai Global Constraints: inventaris menang tie-break). Probe gagal (inventaris sukses) → kembalikan `{ok:false, outcome: probe.outcome}`. Keduanya sukses → `marker = markerState(probe.facts.marker, options.routerHash)`, `diff = diffRouter({routerDesired: options.routerDesired, nat: options.nat, network: options.network}, inventory.inventory)`, kembalikan `{ok:true, diff, marker}`.

- [ ] **Step 4: Jalankan tes Step 1, pastikan lolos**

Run: `bun run --cwd desktop test -- router-sync`
Expected: PASS

- [ ] **Step 5: Tes kegagalan (inventaris gagal, probe tetap jalan tapi diabaikan; probe gagal, inventaris sukses tapi diabaikan)**

```ts
test('inventaris gagal (dhcp-server 500), probe sukses -> ok:false dari inventaris', async () => {
  const server = await startFakeRouterRest((path) => (path === '/rest/ip/dhcp-server' ? 'error' : undefined));
  servers.push(server);
  const result = await readAndDiff({ host: '127.0.0.1', port: server.port, username: 'admin', password: 'x', timeoutMs: 2000, routerHash: 'a'.repeat(64), routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] }, nat: [], network: { computerIp: '10.0.0.5', prefixLength: 24 } });
  expect(result.ok).toBe(false);
});

test('inventaris sukses, probe gagal (resource 500) -> ok:false dari probe', async () => {
  const server = await startFakeRouterRest((path) => (path === '/rest/system/resource' ? 'error' : undefined));
  servers.push(server);
  const result = await readAndDiff({ host: '127.0.0.1', port: server.port, username: 'admin', password: 'x', timeoutMs: 2000, routerHash: 'a'.repeat(64), routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] }, nat: [], network: { computerIp: '10.0.0.5', prefixLength: 24 } });
  expect(result.ok).toBe(false);
});
```

Run: `bun run --cwd desktop test -- router-sync`
Expected: PASS

- [ ] **Step 6: `bun run --cwd desktop typecheck && bun run --cwd desktop test`**

Run: `bun run --cwd desktop typecheck && bun run --cwd desktop test`
Expected: PASS semuanya

- [ ] **Step 7: Commit**

```bash
git add desktop/src/main/router/router-sync.ts desktop/src/main/router/router-sync.test.ts
git commit -m "feat(countrylock): readAndDiff -- komposer baca inventaris + probe + diff router"
```

## Task 4: Dokumentasi (CLAUDE.md, changelog)

**Files:**
- Modify: `CLAUDE.md` (bullet Country Lock, ringkasan `reconcile.ts`/`inventory-client.ts`/`router-sync.ts`)
- Create: `desktop/changelog.d/20261211-router-baca-selisih-langkah2.md`

**Interfaces:**
- Consumes: Task 1-3 (kode nyata harus ada dulu, sesuai §7 spek: "ringkasan CLAUDE.md ditulis setelah kode nyata ada, bukan dari desain").
- Produces: tidak ada (dokumentasi).

- [ ] **Step 1: Tambah satu kalimat ke bullet "Country Lock" / "Bundel Country Lock" di `CLAUDE.md`**

Sisipkan setelah kalimat yang menyebut skema 3 (ditambahkan langkah 1): sebutkan `diffRouter`/`readAndDiff` membaca keadaan nyata router lewat REST (`inventory-client.ts`) dan membandingkannya dengan `routerDesired`/`nat` (`reconcile.ts`), HANYA baca (langkah 3 yang menulis). Satu kalimat, konsisten gaya bullet yang sudah ada (bukan paragraf baru).

- [ ] **Step 2: Fragmen changelog desktop SAJA**

`desktop/changelog.d/20261211-router-baca-selisih-langkah2.md`:
```
feat(countrylock): baca inventaris router dan hitung selisih terhadap keadaan yang diinginkan
```
(Server TIDAK dapat fragmen: `reconcile.ts`/`inventory-client.ts`/`router-sync.ts` semuanya hanya dipakai desktop main process, tidak diimpor server mana pun -- konsisten §7 spek. Konfirmasikan ulang di Task 1-3: bila ternyata ADA impor dari `server/`, tambahkan fragmen server juga.)

- [ ] **Step 3: `bun run changelog validate desktop`**

Run: `bun run changelog validate desktop`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md desktop/changelog.d/20261211-router-baca-selisih-langkah2.md
git commit -m "docs(countrylock): ringkasan diffRouter/readAndDiff di CLAUDE.md + fragmen changelog"
```
