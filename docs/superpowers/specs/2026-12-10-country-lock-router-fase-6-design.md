# Country Lock desktop, fase 6 (potongan): rotasi interface Mode Tunggal

Tanggal: 2026-12-10. Turunan dari `2026-11-28-country-lock-sync-bundel-design.md` §5.7 (keadaan runtime, mode, dan interface; fase 6) dan `2026-12-06-country-lock-router-fase-5a-design.md` (klien router hanya-baca yang menjadi dasarnya). Latar belakang perilaku lama: `2026-11-06-countrylock-legacy-behavior.md` §1.6 (`SwitchBridgePort`, terbukti produksi). Dokumen ini hanya mengatur **rotasi interface pada Mode Tunggal** (tombol ◀/▶ dan dropdown "Loncat ke interface" dari mockup Ruang Kerja Country Lock, R2-Tunggal2/Prototipe2). Ganti Mode Tunggal↔Multi (spek induk butir 9/§5.7 baris "Mikrotik single/Ubiquiti single/Multi") TIDAK dibahas di sini — mesin transaksi yang dirancang di bawah sengaja dibuat cukup umum agar dipakai ulang oleh fitur itu nanti, tetapi switch mode sendiri menunggu paket kerja terpisah.

## 1. Maksud

Operator mencolok beberapa perangkat fisik ke beberapa port ethernet router jump sekaligus (mis. `ether2`, `ether3`, `ether4`), tetapi Mode Tunggal hanya meng-inject satu per satu di satu alamat target yang TETAP. Operator perlu memindahkan "yang mana yang tersambung ke alamat target itu" tanpa colok-cabut kabel atau mengubah pengaturan apa pun di komputer. Fase 5a sudah membangun klien router hanya-baca; fase 6 potongan ini menambah kemampuan TULIS pertama: memindahkan keanggotaan bridge port.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan**
- G1. Desktop membaca daftar interface ethernet router lewat REST (nama, status, MAC, tipe) — bukan daftar tetap.
- G2. Operator memilih subset interface yang jadi kandidat rotasi lewat daftar centang; pilihan disimpan di komputer, dikunci menurut identitas router (MAC/serial), bukan per komputer atau di hash bundel.
- G3. Port milik komputer sendiri dideteksi otomatis dari tabel host bridge dan tidak pernah jadi kandidat maupun disentuh.
- G4. Operator memindahkan interface aktif lewat ◀/▶, dropdown loncat, atau pintasan `Ctrl+Alt+[`/`Ctrl+Alt+]`, sesuai mockup.
- G5. Pemindahan adalah transaksi berjurnal: tulis niat lokal, terapkan (tambah port tujuan dulu, baru hapus yang lain, lalu bersihkan ARP), baca ulang untuk verifikasi, baru UI berpindah dan jurnal ditutup.
- G6. Rotasi OTOMATIS setelah inject sukses (logika murni `nextBridgeIndex` yang sudah ada di `countrylock/src/inject-plan.ts`, saat ini tak terpakai karena `interfaceCount` dikirim `0`) memakai transaksi yang sama dengan G5.
- G7. Rekonsiliasi dasar: bila router ditemukan dalam keadaan "setengah jadi" (lebih dari satu port aktif) saat halaman dibuka/fokus, tampilkan port yang aktif dan minta operator memilih yang dipertahankan.

**Bukan-tujuan**
- N1. Ganti Mode Tunggal↔Multi (profil `BridgeAll`+DHCP Mikrotik vs `UBNTSingle`+NAT vs Multi) — paket kerja terpisah, memakai mesin yang sama.
- N2. Menulis penanda `qc-state` di router (lihat §5, keputusan K1) — menunggu fase 5b yang benar-benar menyinkronkan bundel.
- N3. Gerbang inject berbasis `routerHash`/pemeriksaan sebelum-inject penuh (§5.7 spek induk) — itu fase 5b/6 lanjutan.
- N4. Setup router dari pabrik, paralel Mikrotik wireless-only, jalur darurat lapis 2.
- N5. Ganti Merk sambil Mode Tunggal aktif (lihat §5, keputusan K2: diblokir, bukan transaksi pindah profil).

**Anti-tujuan**
- A1. Router pernah berada tanpa SATU PUN port aktif selama transaksi (kecuali port komputer sendiri).
- A2. Sandi router sampai ke renderer, log, atau pesan galat (aturan sama dengan fase 5a).
- A3. Rotasi berjalan dua kali bersamaan atau menimpa transaksi yang belum selesai (pola `switchingBridgePort` dari legacy: panggilan baru diabaikan diam-diam selagi satu transaksi berjalan).
- A4. Menulis marker yang mengklaim bundel tersinkron padahal tidak (lihat N2).

## 3. Keadaan nyata (dasar rancangan)

- **Legacy `SwitchBridgePort(index)` (`CL.cs:1526-1541`, §1.6 dokumen perilaku lama), terbukti produksi**: tiga perintah RouterOS berurutan lewat SSH — (1) `/interface bridge port remove [find interface!=<InterfaceComp>]`, (2) `/interface bridge port add interface=<Interfaces[index]> bridge=<Config.InterfaceBridge>`, (3) `/ip arp remove [find]`. Legacy menghapus dulu baru menambah (ada jeda tanpa port aktif); spek baru membalik urutan itu (G5) sebagai perbaikan keamanan.
- **Pemicu rotasi di legacy**: pilih manual dari combo; `GetFirmware` (pilih indeks awal saat Merk/Tipe/Firmware baru dipilih — direset ke 0); `PingRouterChanged(true)` (ping router pulih — reset ke 0; logika yang SAMA sudah ada di `countrylock/src/session-machine.ts` `ping-router` reducer, mengembalikan `bridgeIndex: 0`); dan `Cmd_Finished(success)` — rotasi **hanya** bila inject sukses (logika murni sudah ada: `nextBridgeIndex(current, interfaceCount, injectSucceeded)` di `countrylock/src/inject-plan.ts`, tak terpakai sejak `interfaceCount` dikirim `0` di `use-country-lock.ts:275`, keputusan pemilik 2026-12-03 §9 butir 20 spek induk).
- **Konfigurasi nyata router uji** (`D:\Project\qc-backup\router-jump-2026-12-04\konfigurasi\qc-sebelum-uji-20261204.rsc`, backup sebelum uji 2026-12-04): bridge `BridgeAll`, `BridgeMikrotik`, `BridgeNet` dibuat; `UBNTSingle` ada (dirujuk `/interface bridge port`) tetapi definisi `add name=UBNTSingle` tidak terlihat di potongan yang diperiksa — **perlu dikonfirmasi builder saat membaca router nyata, jangan diasumsikan**. Hanya SATU entri bridge-port per bridge terlihat (`ether5` di `BridgeAll`, `ether1` di `UBNTSingle`) — **tidak ada entri `disabled=yes` yang sudah disiapkan untuk kandidat lain**, jadi pemindahan HARUS lewat hapus+tambah entri (bukan toggle `disabled` pada entri yang sudah ada), sesuai teknik legacy. VLAN `vlan1` (vlan-id=2) ada di `ether1`, `disabled=yes` — tidak relevan untuk fase 6, jangan disentuh. `BridgeMikrotik`/`BridgeNet` masih ada di router walau spek §5.6 bilang "dibuang" — pembersihan itu tugas fase 5, BUKAN fase 6; jangan dihapus di sini.
- **Fase 5a** (`desktop/src/main/router/`) hanya `GET` ke 4 jalur tetap; tidak ada operasi tulis, tidak ada data interface/bridge sama sekali. Fase 6 menambah klien TULIS di modul yang sama (bukan menggantinya).
- **`RouterStatus`/`RouterMarker`** (`countrylock/src/router/types.ts`) sudah ada; fase 6 TIDAK menambah field ke `RouterMarker` (lihat N2/K1) tetapi MENAMBAH tipe baru untuk keadaan interface/rotasi (lihat §5.1).

## 4. Pendekatan

| Pilihan | Diambil | Ditolak |
|---|---|---|
| Mekanisme pindah port | Hapus entri bridge-port lama (selain port komputer), tambah entri baru untuk port tujuan, bersihkan ARP — persis legacy, urutan dibalik (tambah dulu) | Toggle `disabled` pada entri yang sudah disiapkan: tidak ada entri semacam itu di router nyata (§3); akan butuh pra-provisioning manual tambahan yang tidak diminta |
| Penanda router | Tidak menulis `qc-state` di fase 6 ini | Menulis `mode` ke marker yang sama dengan fase 5a membaca `routerHash`: risiko sinyal palsu "sinkron" sebelum fase 5b benar-benar ada (N2) |
| Sumber kebenaran mode saat ini | Dibaca ulang dari router (hitung port aktif) tiap kali dibutuhkan, TIDAK disimpan sebagai state tepercaya di komputer (prinsip §5.7) | Menyimpan `currentIndex` di komputer sebagai kebenaran: menyimpang dari prinsip "router satu-satunya sumber kebenaran" yang sudah disetujui pemilik |
| Pilihan kandidat interface | Lokal (`localStorage`/SQLite proses utama, pola `draft-store.ts`), dikunci ke identitas router (MAC bridge atau `identity`+`board` sebagai cadangan, sama dengan pengenal MNDP fase 5a) | Di server/bundel: spek induk B3 eksplisit melarang ("kecuali dua pilihan lokal... §5.7 interface router yang aktif") |
| Ganti Merk saat Mode Tunggal aktif | Diblokir dengan pesan (K2) | Transaksi otomatis pindah profil: menambah kombinasi kasus gagal-sebagian yang signifikan untuk potongan pertama ini |

## 5. Rancangan

### 5.1 Logika murni (`countrylock/src/router/`)

Tambah ke modul yang sama dengan fase 5a (tanpa I/O):

- **Tipe** (`types.ts`, tambahan): `RouterInterface { name: string; running: boolean; mac: string; type: string }` (dari `/rest/interface`); `BridgePortEntry { id: string; bridge: string; interface: string }` (dari `/rest/interface/bridge/port`; `id` divalidasi bentuk `*<HEX>` sebelum dipakai di jalur URL — tak ada jalur yang disusun dari data, sama dengan aturan fase 5a); `InterfaceRotationState { candidates: string[]; computerPort: string | null; activePort: string | null; drift: 'none' | 'half' | 'diverged' }`.
- **Rencana transaksi** (`rotation-plan.ts`): `planSwitch(target: string, current: BridgePortEntry[], computerPort: string, bridgeName: string): RotationStep[]` — murni, mengembalikan langkah (`add`, `remove[]`, `clear-arp`) TANPA menjalankannya; mengurutkan `add` sebelum `remove` (A1). Port komputer (`computerPort`) tidak pernah masuk `remove`. `detectDrift(entries, intendedPort, computerPort): 'none' | 'half' | 'diverged'` untuk rekonsiliasi (G7): `none` = tepat satu port non-komputer aktif dan cocok niat; `half` = lebih dari satu port non-komputer aktif; `diverged` = tepat satu tetapi bukan yang diniatkan dan tanpa jurnal berjalan.
- **Jurnal niat** (`rotation-journal.ts`, tipe saja — penyimpanannya di pelaksana): `RotationJournal { from: string; to: string; bridge: string; startedAt: string }`.

Tes murni: `rotation-plan.test.ts` (urutan add-sebelum-remove, port komputer tak pernah masuk `remove`, berbagai bentuk `current`), `detectDrift` (empat baris tabel rekonsiliasi §5.7 yang relevan: sama tujuan, setengah jadi, menyimpang; "sama dengan asal" butuh jurnal yang hidup di pelaksana, diuji di level layanan).

### 5.2 Pelaksana (`desktop/src/main/router/`)

- **Klien REST TULIS** (`rest-client.ts`, perluasan — bukan berkas baru, supaya aturan "tak ada jalur disusun dari data" dan sentinel sandi tetap satu tempat): tambah `listInterfaces(options)` (`GET /rest/interface`), `listBridgePorts(options)` (`GET /rest/interface/bridge/port`), `addBridgePort(options, { bridge, interface })` (`POST /rest/interface/bridge/port`, badan `{bridge, interface}` — nilai divalidasi `SAFE_INTERFACE_NAME = /^[a-zA-Z0-9-]{1,32}$/` sebelum dikirim, sama ketatnya dengan aturan skrip Country Lock yang sudah ada di `countrylock/src/script-template.ts`), `removeBridgePort(options, id)` (`DELETE /rest/interface/bridge/port/<id>`, `id` divalidasi `/^\*[0-9A-Fa-f]+$/`), `clearArp(options)` (RouterOS REST tidak punya `[find]` gaya CLI; builder menentukan bentuk persis — baca daftar `/rest/ip/arp` lalu `DELETE` per entri, atau cari aksi bawaan REST yang setara; **[Builder]**). Semua metode tulis memakai pola galat yang sama dengan fase 5a (`Outcome`, tak pernah melempar, sandi tak pernah di luar header `Authorization`).
- **Deteksi port komputer** (G3): baca tabel host bridge (`GET /rest/interface/bridge/host`, menyaring MAC adapter Ethernet Windows yang dipakai komputer — nilai ini sudah dibaca fase 3 jaringan, `network/service.ts`). **[Spike/Builder]**: bentuk jawaban `bridge/host` persis belum diverifikasi fase 5a; builder memverifikasi di router nyata sebelum mengandalkannya (lanjutan spike §5.11 spek induk, yang sudah membuktikan deteksi ini mungkin tetapi di jalur legacy/SSH, bukan REST).
- **Layanan rotasi** (`rotation-service.ts`, pola `router/service.ts` fase 5a tetapi untuk TULIS): satu transaksi pada satu waktu (`switching` flag; panggilan baru selama transaksi berjalan DIABAIKAN diam-diam, sama persis dengan guard `switchingBridgePort` legacy — A3). Urutan: (1) tulis `RotationJournal` ke penyimpanan lokal (SQLite proses utama, tabel baru di `draft.db` atau berkas sendiri — pola `store/draft-store.ts`/`store/pending-store.ts`); (2) `addBridgePort` ke tujuan; (3) `removeBridgePort` untuk tiap entri lama yang bukan port komputer; (4) `clearArp`; (5) `listBridgePorts` ulang untuk verifikasi (tepat satu port non-komputer aktif dan itu adalah tujuan); (6) hapus jurnal, umumkan status baru. Kegagalan di langkah manapun setelah (1): jurnal TETAP ADA (bukan dihapus) sehingga pembacaan status berikutnya tahu ada transaksi yang belum tuntas dan menjalankan rekonsiliasi "sama dengan tujuan"/"sama dengan asal"/"setengah jadi" (§5.7 tabel rekonsiliasi) saat halaman dibuka lagi atau tombol dicoba lagi.
- **Rotasi otomatis pasca-inject sukses** (G6): `use-country-lock.ts` memanggil layanan rotasi (lewat jembatan) alih-alih mengirim `interfaceCount: 0` ke `reduceSession`; `nextBridgeIndex` dipakai HANYA untuk memilih index berikutnya di DAFTAR KANDIDAT lokal (bukan menyimpannya sebagai kebenaran router — layanan tetap membaca ulang router untuk tahu keadaan sesungguhnya sebelum dan sesudah transaksi).
- **Pilihan kandidat per router** (G2): disimpan di proses utama (SQLite, kunci = `mac` bridge router atau `identity|board` cadangan, pola persis "resolvedSshKey" legacy §1.7 yang memetakan menurut serial router). Router yang baru dilihat (kunci belum ada) = semua interface SELAIN port komputer, ditampilkan untuk dikonfirmasi (tidak otomatis dipakai sebelum konfirmasi, sesuai §5.7).

### 5.3 Jembatan v18

`BRIDGE_VERSION` 18, `ROUTER_ROTATION_BRIDGE_VERSION` 18 baru (terpisah dari `ROUTER_BRIDGE_VERSION` 15 yang hanya-baca; jembatan v15-v17 = fitur ini tersembunyi, bukan gerbang). `UI_MIN_BRIDGE_VERSION` **tidak naik** (rotasi interface bukan syarat fitur Country Lock dasar; halaman tetap jalan di jembatan lama tanpa baris Interface). Antarmuka `bridge.routerRotation`:
- `interfaces(): Promise<RouterInterfaceDto[]>` — daftar mentah dari router (nama, status, MAC, tipe), TANPA menyaring kandidat (penyaringan port komputer dan pilihan tersimpan ada di renderer, supaya UI checklist §5.2 G2 bisa menampilkan semuanya).
- `candidates(): Promise<{ computerPort: string | null; selected: string[]; available: string[] }>` — pilihan tersimpan untuk router SAAT INI.
- `setCandidates(selected: string[]): Promise<void>`.
- `switchTo(interfaceName: string): Promise<RotationResult>` — menjalankan transaksi §5.2; `RotationResult = { ok: true; active: string } | { ok: false; outcome: 'busy' | 'unreachable' | 'verify-failed' | 'blocked-merk-change' }`.
- `rotationStatus(): Promise<RotationStatusDto>` dan `onChange(cb)` — `activePort`, `switching` (boolean, menonaktifkan tombol selama transaksi), `drift` (G7), `journal` (bila ada transaksi belum tuntas, untuk UI rekonsiliasi).

Kanal baru didaftarkan di `BRIDGE_CHANNELS`/`BRIDGE_ARGS`, handler `ipc.ts`, preload, `fake-bridge.ts`. **Sandi tidak ada di DTO manapun** (sama dengan fase 5a).

### 5.4 Antarmuka (web)

Persis mockup `Prototipe2.dc.html` (lihat §1 dokumen ini): baris "Interface (port router)" HANYA tampil di Mode Tunggal (`only-single`), di bawah baris Merk/Tipe/Firmware pada `single-device-form.tsx`. Tombol ◀ (`Interface sebelumnya`, `Ctrl+Alt+[`) dan ▶ (`Interface berikutnya`, `Ctrl+Alt+]`); label tengah = interface aktif (dari `rotationStatus().activePort`), klik membuka dropdown "Loncat ke interface" berisi `candidates()`. Baris kedua: "Target `{ip}` (tetap) · {model} · {status}" — IP target **tidak pernah berubah tampilannya** saat interface berpindah (ini yang membedakan dari ganti target biasa). Dua entri command palette: "Interface: sebelumnya"/"berikutnya". Tombol Inject menampilkan pesan legacy bila port aktif sudah pernah sukses inject: "Perangkat di interface ini sudah selesai diinject. Ganti interface di atas untuk lanjut ke perangkat lain." (state ini LOKAL per sesi, bukan dari router). Saat `switching: true`: tombol ◀/▶/dropdown/Inject dinonaktifkan. Saat `drift !== 'none'`: banner kecil di atas baris Interface, sesuai tabel rekonsiliasi §5.7 (teks persis **[Builder]**, nada "santai" sesuai CLAUDE.md). Halaman menampilkan checklist kandidat interface (G2; TIDAK ADA di mockup — mockup mengasumsikan kandidat sudah dipilih; builder menaruhnya di dialog terpisah yang dibuka dari baris Interface, mis. ikon kecil di sebelah dropdown) untuk router yang belum pernah dilihat atau saat operator ingin mengubah pilihan.

## 6. Pengujian

- Murni: `planSwitch` (urutan add-sebelum-remove, port komputer dikecualikan dari `remove`, kandidat kosong/satu/banyak), `detectDrift` (tabel rekonsiliasi §5.7: sama tujuan, setengah jadi, menyimpang; "sama dengan asal" di level layanan), `nextBridgeIndex` (sudah ada, tinggal dipakai).
- Pelaksana: perluas server HTTP palsu fase 5a (`desktop/test-support/`) untuk menerima `POST`/`DELETE` di jalur bridge-port dan `GET` interface/bridge-host; layanan rotasi dengan klien palsu (transaksi sukses, gagal di tiap langkah dan jurnal tersisa, panggilan ganda diabaikan selagi `switching`, rekonsiliasi saat halaman dibuka dengan jurnal basi).
- Sentinel sandi: sama dengan fase 5a, diperluas ke metode tulis baru.
- Kontrak jembatan dan web: `bridge-contract.test.ts`, komponen baris Interface per keadaan (`switching`, `drift`, kandidat kosong/banyak), `fake-bridge`.
- **Perangkat nyata (gerbang sebelum fitur ini dianggap selesai, bagian baru di `docs/e2e-checklist-desktop.md`)**: urutan tambah-dulu-hapus-belakangan benar-benar tidak memutus akses sesaat pun di router RB850Gx2 nyata; bentuk jawaban `/rest/interface/bridge/host` untuk deteksi port komputer; `clearArp` berfungsi lewat REST (teknik persisnya, lihat §5.2 [Builder]); rotasi otomatis pasca-inject sukses di perangkat Ubiquiti nyata.

## 7. Dampak pada dokumen lain

Spek induk `2026-11-28-country-lock-sync-bundel-design.md` §5.7: tambahkan catatan bahwa potongan rotasi interface Mode Tunggal dikerjakan 2026-12-10 mendahului fase 5b (lihat §8 di sini untuk alasan dan persetujuan pemilik), dan bahwa penanda `qc-state` SENGAJA belum ditulis oleh potongan ini (K1). CLAUDE.md: satu butir baru "Rotasi interface Mode Tunggal (fase 6, potongan)". Fragmen changelog desktop (dan web/shared bila tersentuh). `docs/e2e-checklist-desktop.md` bagian baru untuk gerbang §6.

**Dikerjakan 2026-12-13** (rencana `docs/superpowers/plans/2026-12-13-country-lock-router-rotasi-interface-tunggal.md`). Koreksi atas §5.3 di atas: jembatan jadi **v19** (`ROUTER_ROTATION_BRIDGE_VERSION`), bukan v18 -- v18 (`ROUTER_SYNC_BRIDGE_VERSION`) sudah lebih dulu dipakai langkah 3 desired-state saat urutan fase diluruskan pemilik (lihat catatan di spek induk §5.7). Gerbang sibuk §6 ("panggilan ganda diabaikan selagi `switching`") diperluas menjadi mutex bersama `canWriteRouter()` (`routerSyncBusy()`, yang SUDAH mencakup `isInjectBusy()` sebagai salah satu term di dalamnya -- bukan dua pemeriksaan terpisah), bukan flag lokal §5.3 yang diusulkan draf ini -- sinkron desired-state dan inject yang sedang berjalan kini sama-sama memblokir rotasi, bukan hanya rotasi memblokir dirinya sendiri. Rotasi otomatis pasca-inject sukses (G6, §4 dan §6) dibangun di RENDERER (`use-country-lock.ts`), bukan proses utama, dan di-*await* sebelum status `injecting` kembali `false`.

## 8. Keputusan

K1. **Fase 6 potongan ini TIDAK menulis penanda `qc-state` di router.** Diusulkan perancang 2026-12-10, disetujui pemilik produk 2026-12-10 (pemilik: "ikuti urutan sesuai spek saja" — dibaca sebagai: jalankan urutan transaksi §5.7 apa adanya; marker tetap menunggu fase 5b karena spek sendiri menjadikan `routerHash` bagian dari proses SINKRON, bukan rotasi). Alasan: tanpa sinkron penuh, menulis `routerHash` ke marker akan membuat kartu Router (fase 5a) salah melaporkan "sinkron". Ditinjau ulang saat fase 5b dibangun.

K2. **Ganti Merk sambil Mode Tunggal aktif diblokir**, bukan transaksi otomatis pindah profil bridge/DHCP. Pilihan perancang 2026-12-10 (pemilik dapat mengubah) — §5.7 tidak membahas skenario ini secara eksplisit; diambil pilihan yang paling sederhana dan paling kecil risikonya untuk potongan pertama.

**Keputusan pemilik 2026-12-13 (menutup pertanyaan terbuka di atas, ditemukan saat review rencana implementasi): kapan tepatnya blokir berlaku.** K2 di atas tidak menjelaskan KAPAN blokir berlaku — apakah begitu rotasi pertama terjadi (mengunci Merk permanen sepanjang sesi), sepanjang form berada di Mode Tunggal (terlepas dari bridge/rotasi), atau hanya bila bridge benar-benar beda. Pemilik produk memilih: **blokir Merk HANYA bila Merk kandidat punya `modes.single.interfaceBridge` yang BERBEDA dari bridge Merk yang sedang dipilih, DAN `status.activePort` router ini sudah terisi** (belum pernah rotasi = tak ada bridge yang sedang dipakai untuk dilindungi, Merk bebas diganti; Merk kandidat SE-BRIDGE dengan Merk saat ini tetap dapat dipilih kapan saja). Alasan: mencegah port menjadi yatim di bridge lain (bahaya nyata yang dimaksud K2) tanpa mengunci operator dari workflow normal "ganti Merk untuk device berikutnya" ketika Merk-Merk itu kebetulan berbagi bridge yang sama. Diimplementasikan sebagai gerbang UI per-opsi pada field Merk (opsi beda-bridge dinonaktifkan dengan keterangan), bukan penolakan di layanan rotasi.

K3. **Urutan transaksi (tambah dulu, baru hapus) diambil persis dari §5.7**, membalik urutan legacy `SwitchBridgePort` (hapus dulu). Disetujui pemilik produk 2026-12-10 ("ikuti urutan sesuai spek saja").

K4. **Mekanisme REST: hapus+tambah entri bridge-port**, bukan toggle `disabled` pada entri yang sudah disiapkan — karena konfigurasi router nyata (§3) tidak memiliki entri cadangan semacam itu. Pilihan perancang 2026-12-10 (pemilik dapat mengubah bila ternyata operator memang berniat menyiapkan entri cadangan manual).

K5. **Ganti Mode Tunggal↔Multi (item request lama operator) TIDAK masuk potongan ini**; mesin transaksi dirancang cukup umum (§4, §5.2) untuk dipakai ulang, tetapi dieksekusi di paket kerja terpisah. Pilihan perancang 2026-12-10, menunggu konfirmasi pemilik sebelum paket itu dimulai.

## 9. Diserahkan ke builder

Nama berkas dan fungsi persis di dalam folder yang disebut; bentuk jawaban `/rest/ip/arp` dan cara menghapusnya secara massal lewat REST (§5.2, `clearArp`); bentuk jawaban `/rest/interface/bridge/host` dan validasinya di router nyata; teks pesan rekonsiliasi dan checklist kandidat interface (nada "santai", konsisten dengan baris lain halaman Country Lock); skema penyimpanan lokal pilihan kandidat per router (SQLite proses utama, pola `draft-store.ts`); letak tepat dialog checklist kandidat di UI (ikon di sebelah dropdown Interface, per §5.4).
