# Country Lock desktop, fase 5c (langkah 1): skema "keadaan yang diinginkan" router

Tanggal: 2026-12-10. Turunan `2026-11-28-country-lock-sync-bundel-design.md` §5.6 ("Router jump: keadaan yang diinginkan", fase 5, skema dibekukan setelah spike fase 4). Langkah 1 dari 4 pada paket kerja fase 5b/5c yang disetujui pemilik 2026-12-10 (urutan: 1. skema di sini → 2. mesin baca-selisih desktop → 3. dialog persetujuan + penerapan + cadangan → 4. penanda penuh + rotasi kredensial + gerbang inject). Dokumen ini HANYA mengatur skema dan admin form; mesin pembaca/penerap router ada di langkah 2-3.

## 1. Maksud

Server menjadi sumber tunggal untuk konfigurasi router jump (spek induk §1), tetapi `ClSettings` (skema 2, fase 1) baru memuat kredensial router, nama bridge per mode/Merk, dan jaringan komputer — belum ada bagian lain yang diperlukan router dari nol (IP Pool, DHCP Server, NAT, dll). Pemilik sudah menyerahkan `RB_CL_Config.rsc` asli (dibaca dari backup `D:\Project\qc-backup\router-jump-2026-12-04\konfigurasi\qc-sebelum-uji-20261204.rsc`, router RB850Gx2, RouterOS 7.22.2, identitas "Country Lock - 03"); langkah ini membekukan bentuk field tiap bagian dari konfigurasi nyata itu.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan**
- G1. `ClSettings` bertambah bagian baru `routerDesired` (nama bisa diubah builder) memuat SEMUA bagian §5.6 yang BELUM ada di `router`/`ClProfile` saat ini: daftar bridge yang harus ada, IP Address per bridge, IP Pool (dihitung otomatis), DHCP Server dan Network per mode, NAT per profil, serta nilai tetap (DNS, connection tracking, IP/IPv6 settings, waktu/NTP).
- G2. Field yang SUDAH ada (`router.interfaceBridge`, `ClMode.interfaceBridge`, `ClMode.ip`, `ClMode.ipServer`, `ClMode.connectVia`) TIDAK diduplikasi; `routerDesired` hanya menambah yang belum ada.
- G3. IP Pool dihitung OTOMATIS dari subnet dikurangi semua alamat router dan IP komputer bundel (§5.6; builder TIDAK membuat field pool manual). **Koreksi 2026-12-11 (ditemukan saat implementasi Task 1, rencana `2026-12-10-country-lock-router-desired-state-langkah1.md`):** G3 ini HANYA berlaku untuk pool `poolLabel: 'all'`. Pool `poolLabel: 'mikrotik-only'` BUKAN hasil hitungan sama sekali — ia mengunci ke SATU alamat tetap (`ClDhcpServerDesired.lockedAddress`, field tambahan di luar sketsa §5.1 semula), sesuai spek induk §5.7 baris 157 ("terkunci"). Rumus "subnet dikurangi pengecualian" tidak berlaku untuknya. **Koreksi 2026-12-23 (lihat K5):** subnet diambil dari alamat bridge saja; DHCP Network tidak lagi menjadi syarat.
- G4. Admin form (satu bagian per form, pola halaman "Berkas"/"Firmware" Country Lock yang sudah ada) untuk menyunting `routerDesired`, dengan riwayat revisi gaya git yang sama dengan draf/bundel (`bundle-service.ts`).
- G5. Validasi menolak bagian yang dikenal "dibuang" (§3) muncul lagi di draf baru, dengan pesan jelas kenapa.

**Bukan-tujuan**
- N1. Membaca atau menerapkan apa pun ke router sungguhan (langkah 2-3).
- N2. Bagian runtime (port bridge aktif, DHCP server aktif) — itu urusan mode/fase 6, TIDAK ditimpa penerapan bundel (§5.6, dicatat ulang di sini supaya tidak terlewat saat langkah 2-3 ditulis).
- N3. Setup router dari pabrik (urutan tambah-dulu-pindah-port-dulu-hapus-belakangan ada di §5.6 spek induk, dipakai langkah 3, bukan langkah 1).

**Anti-tujuan**
- A1. Field yang nilainya dihitung (IP Pool) bisa disunting manual dan jadi tidak sinkron dengan alamat router/komputer yang sebenarnya.
- A2. Bagian yang sudah diputuskan "dibuang" (`BridgeMikrotik`, `BridgeNet`, pool `pool1`/`dhcp_pool3`, route nonaktif `192.168.11.0/24`) diam-diam bisa masuk lagi lewat form tanpa peringatan.

## 3. Keadaan nyata (sumber: `.rsc` asli, lihat §1)

Pemetaan baris `.rsc` nyata ke bagian §5.6 (nama objek APA ADANYA, builder TIDAK menebak):

| Bagian §5.6 | Baris `.rsc` nyata | Catatan |
|---|---|---|
| Bridge | `BridgeAll`, `BridgeMikrotik`, `BridgeNet`, `UBNTSingle` (`port-cost-mode=short` semua) | `BridgeMikrotik`/`BridgeNet` = DIBUANG (§5.6 pemilik). `BridgeAll`/`UBNTSingle` = dipertahankan |
| IP Address | `192.168.88.2/24`@`BridgeAll` (alamat router), `192.168.1.1/24`@`UBNTSingle`, `192.168.88.50/24`@`BridgeAll` (alias NAT) | Tiga alamat, bukan satu per bridge — `BridgeAll` punya DUA alamat |
| IP Pool | `ALL` (`.1,.3-.49,.51-.254`, mengecualikan `.50`), `"MIKROTIK ONLY"` (`.1`), `pool1` (DIBUANG, `.3-.254`), `dhcp_pool3` (DIBUANG, `.99`) | `ALL` dihitung otomatis (G3); `"MIKROTIK ONLY"` adalah alamat TUNGGAL terkunci, BUKAN hasil hitungan — koreksi 2026-12-11, lihat catatan di bawah G3 |
| DHCP Server dan Network | `dhcp1` (pool `ALL`, if `BridgeAll`, lease 1m), `dhcp2` (pool `"MIKROTIK ONLY"`, if `BridgeAll`, lease 5s, **saat ini `disabled=yes`** — runtime, bukan desired state per N2); network `192.168.88.0/24` gateway `192.168.88.2` | Nama objek (`dhcp1`/`dhcp2`) dan `disabled` ada di baris nyata tetapi `disabled` TIDAK masuk skema (N2) |
| NAT | src-nat (`dst-address=192.168.1.20` out `UBNTSingle` to `192.168.1.1`), dst-nat (`dst-address=192.168.88.50` to `192.168.1.20`) | Keduanya untuk jalur Ubiquiti single; builder meninjau apakah NAT ini router-wide atau per-profil Ubiquiti (§5, K1) |
| DNS, Connection Tracking, IP/IPv6 settings, Waktu/NTP | `set servers=1.1.1.1,1.0.0.1`; `set enabled=yes udp-timeout=10s`; `set max-neighbor-entries=8192` (IP dan IPv6), `disable-ipv6=yes`; `set time-zone-name=Asia/Jakarta`; `set mode=broadcast` (NTP) | "Pengaturan tetap" (§5.6) — lihat §5, K2 soal apakah ini field admin atau konstanta kode |
| Pengguna dan Layanan | identitas `"Country Lock - 03"` (`/system identity`); layanan tak terlihat di `.rsc` (diatur `/ip service`, tidak ter-export default) | Kredensial sudah ada di `router.username`/`password`; identitas router BUKAN bagian desired state (dibaca, bukan ditulis — identik dengan `identity` di kartu Router fase 5a) |
| Dibuang | `BridgeMikrotik`, `BridgeNet`, pool `pool1`/`dhcp_pool3`, dhcp-client `BridgeNet`, firewall filter BridgeAll↔BridgeMikrotik (2 baris, `disabled=yes`), route `192.168.11.0/24` (`disabled=yes`) | Semua dikonfirmasi ada di router nyata HARI INI (belum dibersihkan); langkah 3 (penerapan) yang menghapusnya, bukan langkah ini |

Objek lain di `.rsc` (`/interface lte apn`, `/interface vlan` (`vlan1`, `disabled=yes`), `/routing bgp`/`ospf`/`bfd`, `/snmp`, `/interface ovpn-server`, `/ip hotspot`, `/ip ipsec`, `/ip smb`) TIDAK disebut di §5.6 sama sekali — kemungkinan bawaan pabrik/tidak relevan Country Lock. **[Builder]**: konfirmasi dengan pemilik apakah ini perlu masuk "dibuang" juga atau dibiarkan (diabaikan sepenuhnya oleh sinkron, tidak dibaca maupun ditulis).

## 4. Pendekatan

| Pilihan | Diambil | Ditolak |
|---|---|---|
| Tempat skema baru | Tambah field `routerDesired` di `ClSettings` yang sudah ada (skema 2 → 3), bukan tabel/dokumen terpisah | Dokumen terpisah: bagian sudah ada (`router`, `ClProfile.modes`) akan terpecah dari bagian baru, menyulitkan hash/draft/publish yang sudah berjalan di `bundle-service.ts` |
| IP Pool | Dihitung di server saat validasi/baca, TIDAK disimpan sebagai field tersunting | Field manual: operator bisa membuat pool yang tidak sinkron dengan alamat nyata (A1); juga menyalahi G3 yang sudah diputuskan pemilik di spek induk |
| NAT Ubiquiti | Di bawah `ClProfile` (per Merk), bukan `routerDesired` router-wide | Router-wide: NAT di `.rsc` nyata spesifik untuk alamat Ubiquiti (`192.168.1.20`/`.1.1`), bukan sesuatu yang berlaku untuk semua Merk — lihat §5 K1 untuk alasan penuh |
| DNS/NTP/dll ("pengaturan tetap") | Konstanta di kode server (BUKAN field admin) untuk langkah 1 ini | Field admin: §5.6 sendiri menyebutnya "pengaturan tetap" (fixed), menambah form untuk nilai yang tidak pernah berubah hanya menambah permukaan kesalahan tanpa manfaat — lihat §5 K2 (pemilik dapat mengubah) |

## 5. Rancangan

### 5.1 Perluasan `ClSettings` (`shared/countrylock-bundle.ts`)

```ts
export interface ClBridgeDesired {
  /** Nama bridge APA ADANYA di router (mis. "BridgeAll", "UBNTSingle"). */
  name: string;
}

export interface ClIpAddressDesired {
  address: string; // "192.168.88.2/24"
  bridge: string; // nama bridge, harus ada di daftar ClBridgeDesired
}

export interface ClDhcpServerDesired {
  name: string; // "dhcp1"
  bridge: string;
  /** Pool dihitung server (G3); ini HANYA label untuk ditampilkan, bukan input. */
  poolLabel: 'all' | 'mikrotik-only';
  leaseTime: string; // "1m", "5s" — format RouterOS apa adanya
}

export interface ClDhcpNetworkDesired {
  network: string; // "192.168.88.0/24"
  gateway: string;
}

export interface ClRouterDesired {
  bridges: ClBridgeDesired[];
  addresses: ClIpAddressDesired[];
  dhcpServers: ClDhcpServerDesired[];
  dhcpNetworks: ClDhcpNetworkDesired[];
}

export interface ClProfile {
  // ...field yang sudah ada tidak berubah...
  /** NAT src/dst-nat untuk Merk ini (kosong = tidak ada NAT, mis. Mikrotik). */
  nat: { srcNat: { dstAddress: string; outInterface: string; toAddresses: string } | null;
         dstNat: { dstAddress: string; toAddresses: string } | null };
}

export interface ClSettings {
  schema: 3; // naik dari 2
  router: { ip: string; username: string; password: string; interfaceBridge: string };
  routerDesired: ClRouterDesired; // BARU
  network: { computerIp: string; prefixLength: number };
  profiles: ClProfile[]; // ClProfile.nat BARU
}
```

- `parseSettings`/`parseRouterNetwork` (fungsi murni yang sudah ada) diperluas untuk membaca skema 3; skema 2 lama (tanpa `routerDesired`/`nat`) tetap TERBACA (bukan file baru, field opsional atau default kosong saat memuat skema 2 ke editor — "Tanpa masa peralihan" di §5.10 spek induk BERLAKU untuk skrip lama, bukan untuk field `ClSettings` baru; builder memutuskan pola upgrade persis, pola `settings-upgrade.ts` yang sudah ada untuk kenaikan skema sebelumnya).
- **Validasi IP Pool** (fungsi murni baru, `computeIpPool(subnet, exclude: string[]): string` — G3): menghitung rentang `ranges=` RouterOS dari subnet dikurangi SEMUA alamat di `routerDesired.addresses` dan `network.computerIp`. Dibandingkan terhadap dua pool nyata (`ALL`, `"MIKROTIK ONLY"`) sebagai tes paritas (§3 tabel).
- **Validasi "dibuang"** (G5): daftar tetap nama terlarang (`BridgeMikrotik`, `BridgeNet`, `pool1`, `dhcp_pool3`) — `validateDraft` (fungsi yang sudah ada, `shared/countrylock-bundle.ts`) menolak draf yang memuat nama itu di `routerDesired.bridges`/dsb, pesan menyebut alasan ("bagian ini sudah diputuskan dibuang, lihat spek §5.6").

### 5.2 Admin web (`web/src/modules/countrylock-admin/`)

Bagian baru di halaman Pengaturan Country Lock yang sudah ada (bukan halaman terpisah; pola Bridge/IP/DHCP/NAT sebagai sub-bagian berurutan persis tabel §5.6), memakai `LinkField` untuk rujukan antar bagian (pilih bridge dari daftar `routerDesired.bridges` saat mengisi IP Address/DHCP Server, bukan teks bebas — aturan field relasi CLAUDE.md berlaku walau ini bukan rujukan ke tabel basis data, karena nilainya harus konsisten dengan daftar bridge yang sama). IP Pool ditampilkan READ-ONLY (dihitung, ikon info menjelaskan G3). NAT muncul sebagai sub-bagian di form Profil (per Merk), bukan di bagian router-wide.

## 6. Pengujian

- Murni: `computeIpPool` (paritas dengan `ALL` nyata; `"MIKROTIK ONLY"` BUKAN kasus `computeIpPool` — ditangani `dhcpServerPoolRanges`/`lockedAddress`, lihat koreksi G3 di atas), `validateDraft` perluasan (menolak nama "dibuang", menerima `BridgeAll`/`UBNTSingle`), `parseSettings` skema 3 (baca skema 2 lama dengan `routerDesired` kosong/default, baca skema 3 penuh, tolak bentuk tak dikenal).
- Server: `bundle-service.test.ts` perluasan (draf dengan `routerDesired`+`nat` tersimpan dan terbaca lewat siklus draft→publish→activate yang sudah ada, hash berubah saat bagian baru berubah).
- Web: form bagian baru (render, validasi, `LinkField` bridge, IP Pool read-only).

## 7. Dampak pada dokumen lain

Spek induk §5.6: tambahkan catatan bahwa skema dibekukan dari `.rsc` nyata 2026-12-04 (bukan dari spike fase 4 generik) dan field yang masuk `ClProfile`/`ClMode` vs `routerDesired` sudah diputuskan (§5 di sini). CLAUDE.md: perbarui ringkasan `shared/countrylock-bundle.ts` menyebut skema 3. Fragmen changelog server+desktop (perubahan `shared/` dihitung keduanya).

## 8. Keputusan

K1. **NAT per profil (Merk), bukan router-wide.** Disetujui pemilik produk 2026-12-10 (bagian dari paket kerja langkah 1-4). Alasan: NAT di `.rsc` nyata spesifik alamat Ubiquiti; Mikrotik tidak butuh NAT ini.

K2. **DNS/Connection Tracking/IP settings/NTP sebagai konstanta kode, bukan field admin, untuk langkah 1 ini.** Pilihan perancang 2026-12-10 (pemilik dapat mengubah) — §5.6 sendiri menyebutnya "pengaturan tetap"; ditinjau ulang bila pemilik ingin menyunting nilai ini per router kelak.

K3. **Objek di `.rsc` yang tak disebut §5.6** (VLAN, routing BGP/OSPF/BFD, SNMP, OVPN, hotspot, IPsec, SMB) **diabaikan sepenuhnya oleh sinkron** — tidak dibaca, tidak ditulis, tidak dilaporkan sebagai "dibuang". Pilihan perancang 2026-12-10 (pemilik dapat mengubah): ini bawaan pabrik/di luar lingkup Country Lock, dan melaporkannya sebagai "perubahan" di langkah 3 nanti hanya akan membingungkan operator.

K4. **Tidak menaikkan `minApp`/`minClient` (`shared/api-versions.ts`) untuk kenaikan skema 2 → 3, dan tidak perlu catatan khusus pembatas rollback di `docs/ci-cd.md` untuk paket kerja ini.** Disetujui pemilik produk 2026-12-11 (review akhir rencana `2026-12-10-country-lock-router-desired-state-langkah1.md`). Alasan: di production belum ada data terkait bundel Country Lock sama sekali, jadi risiko downgrade image server ke versi sebelum paket ini (yang akan menolak `settings.json` skema 3) tidak nyata — tidak ada admin yang sudah menyimpan draf skema 3 yang bisa "hilang" saat rollback. Keputusan ini khusus untuk kondisi belum-ada-data production saat ini; bila kelak admin sudah menyimpan draf skema 3 di production sebelum rilis desktop baru terbit, pertimbangan ini perlu ditinjau ulang.

K5. **IP Pool tidak lagi mensyaratkan DHCP Network.** Berasal dari laporan pemilik produk 2026-12-23 ("saat pembuatan DHCP ip pool selalu kosong"); cara memperbaikinya pilihan perancang (dapat diubah). Sebelumnya DHCP Network yang belum diisi membuat pool kosong tanpa penjelasan, lalu penerapan ke router gagal. Kini pemeriksaan draf melaporkan `DHCP_POOL_EMPTY` (error: pool tak terhitung, mis. alamat bridge tanpa prefix) dan `DHCP_NETWORK_MISSING` (peringatan: perangkat tidak menerima gateway). Pool ikut `routerHash`, jadi hash bundel yang diterbitkan sesudah ini dapat berubah walau pengaturannya sama.

## 9. Diserahkan ke builder

Nama persis field/fungsi; pola migrasi skema 2 → 3 di `parseSettings` (ikuti `settings-upgrade.ts` yang sudah ada); tempat form NAT di halaman Profil; teks label dan bantuan form (nada "santai"); verifikasi `computeIpPool` terhadap SEMUA baris `.rsc` nyata (bukan cuma dua pool yang dicek di dokumen ini).
