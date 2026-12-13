# Country Lock desktop, fase 5b (langkah 2): mesin baca-selisih router

Tanggal: 2026-12-10. Langkah 2 dari 4 (lihat `2026-12-10-country-lock-router-desired-state-design.md` §0 untuk urutan penuh). Hanya MEMBACA router dan MENGHITUNG selisih terhadap `routerDesired`/`ClProfile.nat` (langkah 1) — tanpa menulis apa pun ke router (itu langkah 3) dan tanpa dialog/UI (juga langkah 3).

## 1. Maksud

Supaya langkah 3 (dialog persetujuan) punya sesuatu untuk ditampilkan, perlu mesin yang: (a) membaca OBJEK NYATA di router (bridge, IP Address, IP Pool, DHCP Server/Network, NAT) lewat REST, dan (b) membandingkannya dengan `routerDesired`+`nat` hasil langkah 1, menghasilkan daftar selisih per objek. Fase 5a sudah punya klien REST (`rest-client.ts`) tapi HANYA 4 jalur baca tetap (resource, identity, device-mode, script) — tidak ada jalur untuk bridge/IP/DHCP/NAT.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan**
- G1. Jalur REST baru untuk membaca 5 jenis objek: `/interface/bridge`, `/interface/bridge/port`, `/ip/address`, `/ip/pool`, `/ip/dhcp-server` + `/ip/dhcp-server/network`, `/ip/firewall/nat`.
- G2. Fungsi murni `diffRouter(desired, actual): RouterDiff` di `countrylock/src/router/` (pola yang sama dengan `marker.ts`/`verdict.ts` yang sudah ada: murni, tanpa I/O, dites lewat tabel kasus).
- G3. Kategori selisih PER OBJEK (bukan per skenario holistik seperti §5.7 rotasi port — di sini banyak objek independen, masing-masing bisa drift sendiri): `missing` (ada di desired, tidak di router — perlu ditambah), `extra-discard` (ada di router, tidak di desired, DAN namanya ada di daftar "dibuang" §3 langkah 1 — `pool1`, `dhcp_pool3`, dst), `extra-unknown` (ada di router, tidak di desired, bukan di daftar dibuang — operator perlu tahu, TIDAK OTOMATIS dihapus), `matches`, `differs` (ada di kedua sisi, field beda).
- G4. Pembacaan inventaris ini TERPISAH dari siklus probe 60 detik `router-service.ts` yang sudah ada — hanya dipanggil atas permintaan (saat operator membuka dialog sinkron, langkah 3), karena 7 permintaan REST tambahan tiap siklus akan membebani router tanpa manfaat harian.

**Bukan-tujuan**
- N1. Menulis ke router (langkah 3).
- N2. Field runtime (`disabled` pada DHCP Server, keanggotaan port bridge AKTIF saat ini) ikut dibandingkan — itu wewenang mode/fase 6, bukan diff ini (konsisten dengan §5.6 "bagian runtime tidak ditimpa"). Objek-objek INI sendiri (DHCP Server ADA/TIDAK ADA) tetap di-diff; hanya flag `disabled`-nya yang diabaikan.
- N3. UI/dialog (langkah 3).

**Anti-tujuan**
- A1. Objek asing yang terdeteksi "extra-unknown" dihapus otomatis tanpa sepengetahuan operator (bisa menghapus VLAN/NAT yang sengaja ditambah manual untuk kebutuhan lain router itu).

## 3. Keadaan nyata (yang sudah ada, jadi pijakan)

- `rest-client.ts` (fase 5a): HANYA `GET`, 4 jalur tetap, pakai `getJson()` internal (timeout, `redirect:'manual'`, batas badan 256 KB, tak pernah melempar — error jadi `Outcome`). Komentar baris 1 file ini secara eksplisit menyebut "empat jalur tetap" — jadi jalur baru TIDAK ditambah di sini (lihat §5, D1).
- `countrylock/src/router/types.ts`: `RouterFacts` (version, board, identity, deviceMode, marker) dan `RouterMarker { v:1; bundle; routerHash; mode; at }` — `routerHash` di sinilah hash desired-state (`ClSettings` termasuk `routerDesired` baru) dibandingkan; `marker.ts` `markerState()` sudah ada (bandingkan `RouterMarker.routerHash` vs hash bundel aktif → `'in-sync'|'out-of-sync'|'none'|'unreadable'`). Diff langkah ini TIDAK menulis atau mengubah marker — HANYA membacanya (sudah terbaca lewat `probeRouter` yang ada) sebagai SATU sinyal tambahan di samping diff struktural (§5, D5): marker bisa bilang "in-sync" padahal field baru (`routerDesired`) belum pernah diterapkan sama sekali ke router lama, sehingga diff struktural tetap wajib dibaca, bukan cuma percaya marker.
- `router-service.ts` (fase 5a): satu pemeriksaan pada satu waktu, siklus 60 detik, kunci masukan dari hash bundel — pola ini TIDAK diperluas untuk inventaris (G4).

## 4. Pendekatan

| Pilihan | Diambil | Ditolak |
|---|---|---|
| Lokasi jalur REST baru | File baru `desktop/src/main/router/inventory-client.ts`, memakai primitif `fetchJsonArray` yang diekspor `rest-client.ts` | Menambah jalur ke `rest-client.ts` langsung: merusak invarian "empat jalur tetap" yang dijaga komentar dan kemungkinan tes yang sudah ada di berkas itu |
| Jadwal baca inventaris | Manual, hanya saat dipanggil (G4) | Ikut siklus 60 detik: 7 permintaan tambahan/menit ke router produksi tanpa manfaat — router jump bukan perangkat berdaya besar |
| Model diff | Itemized per objek (G3) | Skenario holistik seperti rotasi port §5.7: cocok untuk SATU objek (keanggotaan bridge-port), tidak cocok untuk BANYAK objek independen di sini |
| Objek "extra" tak dikenal | Dilaporkan, tak dihapus (A1) | Hapus otomatis: berisiko menghapus konfigurasi manual operator yang tak berhubungan dengan Country Lock |

## 5. Rancangan

### 5.1 Jalur REST baru (`desktop/src/main/router/inventory-client.ts`)

```ts
export interface RouterInventory {
  bridges: { name: string }[];
  addresses: { address: string; bridge: string }[]; // "network" dari CIDR diturunkan, tak dibaca langsung
  pools: { name: string; ranges: string }[];
  dhcpServers: { name: string; bridge: string; pool: string; leaseTime: string }[];
  dhcpNetworks: { network: string; gateway: string }[];
  nat: { kind: 'src-nat' | 'dst-nat'; dstAddress: string; outInterface?: string; toAddresses: string; disabled: boolean }[];
}

export async function readRouterInventory(options: ProbeRouterOptions): Promise<
  { ok: true; inventory: RouterInventory } | { ok: false; outcome: Outcome }
>;
```

- `rest-client.ts` diekspos ulang primitif rendah (nama persis diserahkan builder, mis. `fetchRouterArray(fetchImpl, base, path, auth, timeoutMs, signal)`) supaya `inventory-client.ts` TIDAK menyalin ulang logika timeout/`redirect:'manual'`/batas badan — dipakai bersama, bukan diduplikasi.
- 7 permintaan paralel (`Promise.all`, pola sama dengan `probeRouter`'s `[identity, deviceMode, script]`); satu gagal = seluruh hasil `ok:false` dengan `outcome` pertama yang gagal (tidak ada diff parsial — ambigu, lebih aman menolak seluruhnya dan minta operator coba lagi).
- Field RouterOS asli yang TIDAK dibaca (sengaja, N2): `disabled` pada DHCP Server; keanggotaan bridge-port AKTIF (baca `/interface/bridge/port` di sini HANYA untuk tujuan LAIN — lihat catatan di §6 soal apakah langkah ini perlu membaca bridge-port sama sekali, karena diff router-wide ini tidak menilai port; **[Builder]**: kemungkinan `/interface/bridge/port` TIDAK perlu dibaca di langkah ini sama sekali — itu sepenuhnya domain fase 6. Pangkas dari daftar G1 bila builder mengonfirmasi tak dipakai diff manapun di langkah ini).

### 5.2 Fungsi murni `diffRouter` (`countrylock/src/router/reconcile.ts`, baru)

```ts
export type DiffItemKind = 'missing' | 'extra-discard' | 'extra-unknown' | 'matches' | 'differs';

export interface DiffItem<T> {
  kind: DiffItemKind;
  key: string; // nama objek atau kunci gabungan (mis. "192.168.88.2/24@BridgeAll")
  desired: T | null;
  actual: T | null;
}

/**
 * `poolLabel`: label kosmetik desired-only, TIDAK dibandingkan (tampilan "Semua"/"Khusus Mikrotik" di dialog
 * langkah 3). `poolRanges`: nilai yang DIBANDINGKAN -- desired lewat `dhcpServerPoolRanges` (langkah 1), actual
 * lewat join `dhcpServers[].pool` (nama objek pool hasil baca) -> `pools[].ranges`; `null` bila tak terhitung/tak
 * ditemukan. `poolName`: nama objek `/ip pool` di router -- HANYA terisi di sisi `actual` (hasil baca
 * `dhcpServers[].pool`); `null` di sisi `desired` karena `routerDesired` tak menyimpan nama pool sama sekali (G3
 * langkah 1). Langkah 3 memakai `actual.poolName` untuk PATCH pool yang SUDAH ADA tanpa mengganti namanya, dan
 * menyintesis nama baru hanya saat `desired` ada tapi `actual` tidak (`missing`) -- lihat K4
 * `2026-12-10-country-lock-router-terapkan-design.md`, ditambahkan 2026-12-11 setelah ditemukan bahwa tanpa field
 * ini `buildApplyPlan` (langkah 3) tak punya cara menuliskan perubahan rentang pool ke router sama sekali.
 */
export interface DhcpServerDiffFields {
  name: string;
  bridge: string;
  leaseTime: string;
  poolLabel: string;
  poolRanges: string | null;
  poolName: string | null;
}

export interface RouterDiff {
  bridges: DiffItem<{ name: string }>[];
  addresses: DiffItem<{ address: string; bridge: string }>[];
  dhcpServers: DiffItem<DhcpServerDiffFields>[];
  dhcpNetworks: DiffItem<{ network: string; gateway: string }>[];
  nat: DiffItem<{ kind: string; dstAddress: string; toAddresses: string; outInterface?: string; disabled: boolean | null }>[];
  /**
   * Pool di `actual.pools` yang TIDAK dirujuk `dhcpServers[].pool` mana pun (lihat K5) — satu-satunya bagian
   * `RouterDiff` dengan `desired` SELALU `null` (tak ada "pool yang diinginkan" independen dari DHCP Server yang
   * memakainya) dan `kind` SELALU `extra-discard` atau `extra-unknown`, tak pernah `missing`/`matches`/`differs`.
   */
  orphanPools: DiffItem<{ name: string; ranges: string }>[];
  /** true bila SEMUA daftar di atas kosong-selisih (hanya `matches`; `orphanPools` kosong larik dihitung "semua matches" juga) — jalan pintas UI langkah 3. */
  clean: boolean;
}

export function diffRouter(
  desired: { routerDesired: ClRouterDesired; nat: ClProfile['nat'][]; network: ClSettings['network'] },
  actual: RouterInventory,
): RouterDiff;
```

**Catatan 2026-12-11 (ditemukan saat brainstorming langkah 3, bersamaan dengan K4):** `desired.network` DITAMBAHKAN ke signature di atas, tidak ada di draf awal dokumen ini. `dhcpServerPoolRanges` (langkah 1) butuh `Pick<ClSettings, 'routerDesired' | 'network'>` -- TANPA `network.computerIp`, `diffRouter` tak dapat menghitung `desired.poolRanges` sama sekali untuk pool `poolLabel: 'all'` (lihat spek induk §5.6 baris 83, "mengganti IP komputer mengubah hash" -- nilai turunan ini juga wajib dihitung ulang di SISI DESIRED diff, bukan cuma di `routerHash` langkah 1).

- Nama "dibuang" (§3 langkah 1: `pool1`, `dhcp_pool3`, route `192.168.11.0/24`, `BridgeMikrotik`, `BridgeNet`) adalah daftar tetap yang SAMA dengan yang dipakai `validateDraft` di langkah 1 (`shared/countrylock-bundle.ts`) — diekspor dari sana, dipakai lagi di sini, satu sumber (bukan disalin ke `countrylock/src/router/`).
- IP Pool yang DIPAKAI DHCP Server TIDAK masuk `RouterDiff` sebagai kategori tersendiri (berbeda dari tabel §3 langkah 1 yang mendaftar pool sebagai objek): karena pool dihitung OTOMATIS (G3 langkah 1), diff pool dilakukan dengan MEMBANDINGKAN rentang terhitung terhadap `pools` hasil baca, dilaporkan sebagai bagian `dhcpServers` (tiap DHCP Server merujuk SATU pool; selisih pool muncul sebagai `differs` pada DHCP Server yang memakainya) — **[Pilihan perancang, bisa diubah]**: alternatif adalah bagian `pools` terpisah; disatukan ke `dhcpServers` di sini karena pool yang TIDAK dipakai DHCP Server mana pun DULU dikira tidak relevan (lihat koreksi K5 di bawah — premis ini SALAH untuk `pool1`/`dhcp_pool3`). **Catatan 2026-12-11 (ditemukan saat brainstorming langkah 3, lihat §8 K4):** melipat pool ke dalam diff DHCP Server tidak berarti nama objek pool boleh dibuang dari `DiffItem` — `diffRouter` WAJIB membawa nama pool asli (hasil join `dhcpServers[].pool` -> `pools[]`) ke `actual.poolName` (lihat `DhcpServerDiffFields` di atas), karena langkah 3 butuh nama itu untuk menuliskan perubahan rentang tanpa membuat objek pool baru yang menduplikasi/menyisakan yatim objek lama di router produksi.
- **Koreksi 2026-12-11 (K5, ditemukan saat menulis rencana implementasi langkah 2, SEBELUM ada kode ditulis):** premis K3 bahwa "pool yang tidak dipakai DHCP Server mana pun tidak relevan" TERBUKTI SALAH — `pool1` dan `dhcp_pool3` (§3 langkah 1, baris "Dibuang") justru pool YATIM MURNI: tidak dirujuk `dhcp1`/`dhcp2` (yang dipertahankan) MAUPUN DHCP Server lain apa pun di `.rsc` nyata. Tanpa penanganan khusus, pool ini terbaca ke `RouterInventory.pools` tapi TIDAK PERNAH masuk `RouterDiff` (hanya dijangkau lewat join `dhcpServers[].pool`) — `clean` bisa `true` padahal pool yatim ini masih ada di router. Lihat `orphanPools` di `RouterDiff` dan K5 di §8.
- Cek silang `router.ip` (sudah ada, langkah 1) terhadap `routerDesired.addresses`: tepat SATU entri harus memuat alamat itu (tanpa prefix), selain itu diff menolak jalan dengan galat konfigurasi (bukan `DiffItem` — ini kesalahan draf/bundel, bukan drift router) — **[Builder]**: tambahkan validasi ini ke `validateDraft` langkah 1 juga, supaya galat ketahuan saat admin menyimpan draf, bukan baru saat operator membuka dialog sinkron.

### 5.3 Pemanggilan dari desktop (`desktop/src/main/router/`)

- Fungsi tunggal `readAndDiff(bundle): Promise<{ok:true; diff: RouterDiff; marker: MarkerState} | {ok:false; outcome}>` di file baru `router-sync.ts`: memanggil `readRouterInventory` + `probeRouter` (untuk marker) secara PARALEL, lalu `diffRouter`. TIDAK ada bridge channel renderer di langkah ini (G4/N3 — dialognya langkah 3; menyambungkannya ke UI adalah bagian langkah 3, bukan langkah 2, meski secara mekanis sepele, supaya langkah tetap terpisah untuk ditinjau satu-satu sesuai permintaan pemilik).

## 6. Pengujian

- Murni (`reconcile.test.ts`): tabel kasus per kategori (hilang, dibuang-dikenal, asing-tak-dikenal, cocok, beda-field) untuk tiap jenis objek; kasus `clean: true` saat semua `matches`; kasus pool mismatch terbawa ke `dhcpServers`; kasus `orphanPools` (K5): pool yang dirujuk DHCP Server tidak masuk `orphanPools`, pool tak dirujuk apa pun dan namanya di `DISCARD_NAMES` masuk sebagai `extra-discard`, pool tak dirujuk dan nama lain masuk sebagai `extra-unknown`, `clean` tetap `false` bila `orphanPools` tak kosong meski 5 bagian lain `matches`.
- `inventory-client.test.ts`: `fetchImpl` palsu (pola sama persis dengan `rest-client.test.ts` yang sudah ada) — satu jalur gagal → seluruh hasil `ok:false`; badan > batas → `bad-response`.
- `router-sync.test.ts`: urutan panggilan paralel, pemetaan hasil gagal dari `readRouterInventory`/`probeRouter`.

## 7. Dampak pada dokumen lain

CLAUDE.md: tambahkan ringkasan `router-sync.ts`/`reconcile.ts` setelah langkah ini diimplementasikan (belum sekarang — ringkasan CLAUDE.md ditulis setelah kode nyata ada, bukan dari desain). Fragmen changelog desktop (perubahan `countrylock/` dihitung server DAN desktop karena dipakai keduanya — tapi `reconcile.ts`/`inventory-client.ts` TIDAK dipakai server, jadi cukup fragmen desktop; builder konfirmasi ulang saat implementasi bila ternyata ada pemakaian server).

## 8. Keputusan

K1. **Pembacaan inventaris manual, bukan ikut siklus 60 detik.** Disetujui pemilik produk (bagian dari pola "baca ringan tiap saat, baca berat atas permintaan" — alasan G4).

K2. **Objek "extra-unknown" dilaporkan, tak pernah dihapus otomatis.** Disetujui pemilik produk — keamanan konfigurasi router yang mungkin dipakai untuk hal lain di luar Country Lock (A1).

K3. **IP Pool didiff lewat DHCP Server pemakainya, bukan bagian terpisah.** Pilihan perancang 2026-12-10 (dapat diubah) — kedua pool nyata di `.rsc` sama-sama dipakai DHCP Server; memisahkannya menambah satu bagian `RouterDiff` tanpa kasus yang jelas butuh ditampilkan sendiri.

K4. **`DiffItem` DHCP Server membawa nama pool asli (`poolName`, actual-only) dan nilai rentang yang dibandingkan (`poolRanges`, kedua sisi), bukan cuma `poolLabel` kosmetik.** Disetujui pemilik produk 2026-12-11 (ditemukan sebelum ada kode langkah 2/3 ditulis, saat brainstorming poin pemetaan nama pool RouterOS pasca-review langkah 1). Alasan: K3 (pool dilipat ke diff DHCP Server) + `ApplyObjectType` langkah 3 yang tak punya varian `'pool'` bersama-sama berarti rencana terapkan BISA menyetujui perubahan rentang pool tapi TIDAK PUNYA cara menuliskannya ke router — karena payload DHCP Server tak membawa isi rentang pool, dan tanpa nama pool asli, langkah 3 hanya bisa membuat objek pool BARU (bukan memperbarui yang sudah ada), menyisakan objek pool lama di router produksi sebagai yatim tiap kali diterapkan. Lihat K4 `2026-12-10-country-lock-router-terapkan-design.md` untuk sisi penerapannya.

K5. **`RouterDiff` dapat bagian baru `orphanPools` untuk pool di `/ip/pool` yang TIDAK dirujuk DHCP Server mana pun.** Disetujui pemilik produk 2026-12-11 (ditemukan saat menulis rencana implementasi langkah 2, SEBELUM ada kode ditulis; mengoreksi premis K3). Alasan: premis K3 ("pool tak dipakai DHCP Server tidak relevan") salah secara faktual — `pool1`/`dhcp_pool3` di `.rsc` nyata (§3 langkah 1, baris "Dibuang") justru pool YATIM MURNI, tanpa DHCP Server apa pun (lama maupun baru) yang merujuknya; tanpa `orphanPools`, pool ini tak pernah masuk `RouterDiff`, sehingga langkah 3 (terapkan) tak punya cara mengetahui bahwa pool ini masih harus dibersihkan dari router — bertentangan dengan A1/A2 langkah 1 yang eksplisit menyebut `pool1`/`dhcp_pool3` sebagai bagian "dibuang" yang harus dibersihkan. `orphanPools: DiffItem<{name, ranges}>[]` (lihat §5.2): `desired` SELALU `null` (tak ada "pool yang diinginkan" independen dari DHCP Server pemakainya — konsisten K3), `kind` HANYA `extra-discard` (nama ada di `DISCARD_NAMES`) atau `extra-unknown` (nama lain, operator perlu tahu, TIDAK OTOMATIS dihapus — konsisten K2), tak pernah `missing`/`matches`/`differs`. Langkah 3 (belum dibangun) yang nanti menghapusnya ke router, dengan persetujuan operator seperti objek lain.

K6. **`RouterDiff.nat` ikut membandingkan `outInterface` (opsional, hanya ada di sisi src-nat), bukan hanya `kind`/`dstAddress`/`toAddresses`.** Disetujui pemilik produk 2026-12-11 (ditemukan implementer Task 1 langkah 2 saat menulis kode, sebelum task review). Alasan: draf tipe `RouterDiff.nat` di §5.2 (sebelum revisi ini) sengaja TANPA `outInterface` — tapi `outInterface` pada `ClNat.srcNat` adalah field WAJIB yang menentukan bridge keluar trafik NAT, bukan kosmetik; mengecualikannya dari perbandingan `matches`/`differs` berarti salah konfigurasi nyata di field itu (NAT keluar lewat bridge yang salah) akan terlewat sebagai `matches`, bertentangan dengan tujuan G3 (mendeteksi drift). Tak ada alasan tertulis di mana pun untuk pengecualian itu — kemungkinan oversight saat menyatukan tipe nilai src-nat dan dst-nat (dst-nat memang tak punya `outInterface` sama sekali) jadi satu tipe bersama memakai irisan field terkecil. `outInterface?: string` ditambahkan ke tipe nilai `nat` (opsional karena dst-nat tak memilikinya) dan ikut dibandingkan HANYA saat ADA di kedua sisi yang dibandingkan sebagai src-nat (dst-nat tak pernah membawanya, jadi perbandingannya otomatis `undefined === undefined` untuk dst-nat).

K7. **`diffNat` memperbaiki dua kekurangan nyata ditemukan review akhir whole-branch 2026-12-11: (a) rule NAT duplikat (kunci `${kind}@${dstAddress}` sama) di router nyata hilang diam-diam -- hanya satu dibandingkan, sisanya tak pernah terlapor; (b) status `disabled` RouterOS tak pernah dibaca/dibandingkan, jadi rule NAT yang DIMATIKAN terlapor seolah aktif.** Disetujui pemilik produk 2026-12-11 ("Baca dan bandingkan semua konfigurasi, agar tidak terjadi bentrok" -- lebih ketat dari sekadar mengabaikan `disabled`, pemilik ingin SEMUA konfigurasi dibandingkan agar tak ada bentrok yang terlewat). Alasan (a): komentar kode sebelumnya KELIRU mengasumsikan keunikan NAT dijamin "router nyata", padahal RouterOS TIDAK melarang dua rule NAT berkunci sama (berbeda dari nama bridge/pool/DHCP Server yang memang unik di RouterOS) -- `Map` berkunci menyimpan hanya entri TERAKHIR, dan rule-rule lain hilang total, bertentangan G3 ("setiap objek di router harus terkategori"). Alasan (b): spek N2 hanya menyebut `disabled` DHCP Server diabaikan; TIDAK menyebut NAT sama sekali, dan pemilik secara eksplisit memilih NAT disabled HARUS dibaca dan dibandingkan (bertolak belakang keputusan N2 untuk DHCP Server -- sengaja berbeda per jenis objek, bukan kesalahan).

**Rancangan perbaikan**: `RouterInventory.nat[]` dapat field baru `disabled: boolean` (dibaca dari RouterOS `disabled` -- string `"true"`/`"false"` apa adanya, pola sama dengan `facts.deviceMode?.flagged === 'true'` di `desktop/src/main/router/service.ts`; bawaan `false` bila field tak ada/bukan string pada entri tertentu). `NatDiffValue`/tipe nilai `RouterDiff.nat` dapat `disabled: boolean | null` (`null` di sisi desired -- `ClNat` tak punya konsep disabled, rule NAT desired selalu dianggap "harus aktif"; boolean nyata di sisi actual). `diffNat` dipisah jadi DUA tahap: (1) PENCOCOKAN desired<->actual: untuk tiap kunci desired, kandidat actual yang DIANGGAP "mewakili" kunci itu adalah entri actual PERTAMA (urutan array asli, bukan urutan Map) yang berkunci sama DAN `disabled === false`; bila tak ada kandidat seperti itu (semua entri berkunci sama disabled, atau tak ada entri sama sekali), hasilnya `missing`. (2) PELAPORAN sisa: SETIAP entri actual yang TIDAK terpilih sebagai kandidat pada tahap (1) -- dilacak per INDEKS array, bukan per kunci, karena banyak entri bisa berkunci sama -- dilaporkan `extra-discard`/`extra-unknown` sendiri-sendiri (termasuk duplikat aktif kedua-dst, dan rule disabled apa pun walau berkunci sama dengan satu entri desired). Dengan ini rule NAT disabled yang kuncinya cocok dengan desired TETAP terlapor (sebagai `extra-unknown`, menandai "ada rule disabled yang mestinya bentrok"), bukan hilang diam-diam.

## 9. Diserahkan ke builder

Konfirmasi apakah `/interface/bridge/port` perlu dibaca di langkah ini sama sekali (dicurigai tidak — catatan §5.1); nama persis fungsi primitif REST yang diekspos ulang dari `rest-client.ts`; tambahkan validasi cek-silang `router.ip` ke `validateDraft` langkah 1 (§5.2); format `key` gabungan per jenis objek di `DiffItem`.
