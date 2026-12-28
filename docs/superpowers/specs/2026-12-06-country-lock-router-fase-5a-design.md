# Country Lock desktop, fase 5a: klien router hanya-baca

Tanggal: 2026-12-06. Turunan dari `2026-11-28-country-lock-sync-bundel-design.md` §5.5 (komunikasi router), §5.7 (penanda), dan §7 butir 5. Hasil spike fase 4 (§5.11 spek induk) menjadi dasarnya. Dokumen ini hanya mengatur **potongan 5a**: desktop menemukan dan **membaca** router jump lalu menampilkan keadaannya. Potongan 5b (sinkron berkas, penanda ditulis, gerbang inject, dialog kredensial) dan 5c (skema dan form keadaan router di server, penerapan lewat REST) tidak dibahas.

## 1. Maksud

Operator perlu tahu, tanpa membuka Winbox, apakah router jump yang dituju bundel aktif terjangkau, berkredensial benar, ber-RouterOS v7, dan sudah pernah disinkronkan dengan bundel ini. Bundel sudah membawa `router.ip`, kredensial router, dan `routerHash`; desktop belum memakai satu pun untuk berbicara dengan router. 5a membangun jalur bicara itu dengan risiko terendah (tidak menulis apa pun ke router) supaya 5b dan 5c berdiri di atas klien yang sudah terbukti di perangkat nyata.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan**
- G1. Desktop memeriksa router di `router.ip` lewat REST (HTTP 80, Basic): versi RouterOS, board, identitas, device-mode, dan penanda keadaan.
- G2. Bila router tak terjangkau, desktop mendengar siaran MNDP (UDP 5678) dan melaporkan apakah router ditemukan di alamat lain.
- G3. Status ditampilkan di kartu "Router" pada halaman Country Lock, dengan alasan yang dapat ditindaklanjuti operator.
- G4. Bentuk penanda (`qc-state`) ditetapkan dan pembacanya selesai, supaya 5b hanya menulis.

**Bukan-tujuan**
- N1. **Tidak menulis apa pun ke router** (tidak ada `PUT`, `PATCH`, `DELETE`, SFTP, atau SSH di 5a).
- N2. **Tidak menahan inject** (butir 38). Penanda belum pernah ditulis, jadi gerbang sekarang akan mengunci semua orang.
- N3. Tidak mengubah IP komputer saat router ditemukan di segmen lain (butir 39; itu 5b).
- N4. Tidak ada dialog kredensial dua pilihan atau penggantian kredensial (butir 41; itu 5b).
- N5. Tidak mendeteksi port komputer, interface, atau mode (fase 6).

**Anti-tujuan** (gagal walau tampak jalan)
- A1. Sandi router sampai ke renderer, log, atau pesan galat.
- A2. Mengirim sandi router ke host selain `router.ip` bundel (mis. lewat pengalihan HTTP, proksi sistem, atau jalur yang disusun dari data router).
- A3. Pemeriksaan berkala yang membebani router atau menumpuk (satu per satu, batas waktu pasti).
- A4. Menampilkan "terhubung" padahal yang menjawab bukan RouterOS v7 (bentuk jawaban divalidasi, bukan dipercaya).

## 3. Keadaan nyata (dasar rancangan; spek induk §5.11)

REST `http://<ip>/rest/...` dengan Basic auth bekerja di RouterOS 7.22.2 (RB850Gx2). Jawaban `system/resource` memuat `version` bentuk `"7.22.2 (stable)"` dan `board-name`; `system/device-mode` memuat kunci fitur bernilai `"true"`/`"false"` (tidak ada kunci `ssh-exec`; ada `fetch`, `scheduler`, `container`, dan lainnya) beserta `mode` dan `flagged`; `system/identity` memuat `name`; objek `/system/script` terbaca lewat daftar (`GET /rest/system/script`) dan `source` tersimpan persis. RouterOS 6 tidak punya REST (permintaan `/rest/...` tidak menghasilkan JSON RouterOS). Siaran MNDP datang **tiap 30 detik** dari tiap interface router; satu paket memuat MAC, identity, versi, platform, uptime, board, nama interface, dan IPv4, plus tipe field yang tak dikenal. Nilai di REST berupa **string** (`"true"`, `"22000629"`), bukan boolean atau angka.

## 4. Pendekatan

| Pilihan | Diambil | Ditolak |
|---|---|---|
| Tempat klien REST | Proses utama desktop; renderer hanya menerima status | Klien di renderer: sandi router ikut sampai ke renderer, dan peramban membatasi HTTP polos dan UDP |
| Cara memanggil HTTP | `fetch` global Node di proses utama dengan `redirect: 'manual'` (pengalihan tak pernah diikuti) | `net.fetch` Electron: memakai proksi dan cache sistem, dan pernah menggandakan cache bundel; sandi tak boleh lewat proksi |
| Mencari penanda | Baca daftar `/system/script` lalu saring di kode | Filter `?name=` di URL: tidak diuji di spike (butir 40) |
| Penemuan MNDP | Saat REST gagal terhubung; dengan adapter siap kirim permintaan penemuan dan selesai cepat, tanpa adapter dengar 65 detik (diubah 2026-12-27) | Soket MNDP permanen: memicu dialog Windows Firewall sejak aplikasi dibuka dan tak perlu bila router terjangkau |

Pola kode meniru fase 3: logika murni di `countrylock/src/router/` (tanpa I/O), pelaksana di `desktop/src/main/router/` dengan port yang dapat diganti fake, status + event ke renderer lewat jembatan.

## 5. Rancangan

### 5.1 Logika murni (`countrylock/src/router/`)

**Tipe** (`types.ts`): `RouterProbe` (hasil satu pemeriksaan, lihat 5.2), `MndpPacket`, `RouterMarker`, `RouterVerdictKind`, `RouterStatus`.

**Penanda** (`marker.ts`, butir 40): objek `/system/script` bernama `qc-state`, `source` berisi JSON `{ "v": 1, "bundle": <bilangan bulat>, "routerHash": "<64 heks>", "mode": "<teks ≤ 32>", "at": "<ISO UTC>" }`. `parseMarker(source)` ketat: JSON tak valid, `v` selain 1, bidang hilang, atau `routerHash` bukan 64 heksadesimal huruf kecil = `null` (penanda tak terbaca; **tidak melempar**). `sameState(marker, routerHash)`.

**MNDP** (`mndp.ts`): `parseMndp(bytes)` mengurai paket TLV (porting dari kode spike yang terbukti; bukan impor): MAC, identity, versi, platform, uptime (detik), `softwareId`, board, nama interface, IPv4; tipe field tak dikenal dicatat di `unknownTypes` dan tidak menggagalkan; paket terpotong = `truncated: true` bila bidang inti masih terbaca, selain itu `null`. Fixture uji memakai empat paket nyata dari router uji (heks dari spike).

**Penilai** (`verdict.ts`): `judgeRouter(input): RouterVerdict` dengan urutan (yang pertama cocok menang):
1. `no-bundle`: tidak ada bundel aktif.
2. `waiting-network`: jaringan komputer belum `ok` dan bukan `unavailable` yang dipintas (REST dari adapter yang salah tak berarti).
3. `checking`: bundel aktif, jaringan siap, pemeriksaan pertama belum selesai.
4. Dari hasil pemeriksaan (`probe.outcome`): `searching` (REST tak terjangkau, MNDP sedang mendengar); `found-elsewhere` (MNDP mendengar perangkat MikroTik tetapi tak satu pun beralamat `router.ip`; pesan mendaftar maksimal 3 perangkat beserta alamatnya dan "+N lainnya", tanpa mengklaim salah satunya router kita); `rest-off` (satu perangkat MNDP beralamat `router.ip` tetapi REST tak menjawab: layanan `www` mati atau diblokir); `not-found` (tak terjangkau dan MNDP kosong: periksa kabel, daya, dan Windows Firewall untuk UDP 5678); `auth-failed` (HTTP 401 atau 403: "Kredensial router ditolak atau tak punya izin. Lihat label pada perangkat"); `not-v7` (HTTP 404 pada `/rest/...`, atau versi utama < 7); `bad-response` (jawaban 200 yang bukan JSON RouterOS, pengalihan 3xx, atau bentuk tak dikenal; pesan menyebut "mungkin RouterOS 6 atau perangkat lain"); `device-restricted` (fitur wajib bernilai `"false"`); `unavailable` (HTTP 5xx, atau galat setelah terjangkau).
5. `ok`, dengan `marker`: `none` (router baru), `unreadable` (tak terbaca atau ditolak, mis. 403 pada `/system/script`), `out-of-sync` (`routerHash` penanda ≠ bundel), atau `in-sync`. **Kegagalan parsial**: bila `system/resource` sukses tetapi `identity`, `device-mode`, atau `script` gagal sendiri, hasilnya tetap `ok` dengan data parsial (identitas `null`; device-mode "tidak terbaca" dan dianggap tidak dibatasi; penanda `unreadable`). 5b wajib memperlakukan penanda `unreadable` sebagai tidak sinkron.

**Mengenali perangkat MNDP** (pilihan perancang (a)): paket dikelompokkan menurut `softwareId` (cadangan: `identity` + `board`); satu router mengirim satu paket per interface dengan MAC dan IPv4 berbeda, tetapi `softwareId` sama. Hanya paket ber-`platform` "MikroTik" yang dihitung. Sebuah perangkat dianggap beralamat `router.ip` bila **salah satu** paketnya berIPv4 itu. MNDP tidak membawa informasi interface penerima, jadi paket dari jaringan lain (mis. LAN kantor) ikut terdengar; itu sebabnya `found-elsewhere` hanya mendaftar, bukan memutuskan.

Fitur device-mode yang wajib (`REQUIRED_DEVICE_FEATURES`): `['fetch']` (spek induk §5.5; `ssh-exec` bukan kunci device-mode di RouterOS 7, sehingga tak dapat diperiksa). Nilai `"false"` = dibatasi; kunci tak ada = dianggap tidak dibatasi. `flagged: "true"` ditampilkan sebagai peringatan, bukan penolakan.

Penilai **tidak menahan** apa pun (N2); `RouterStatus` tidak membawa `held`.

### 5.2 Pelaksana (`desktop/src/main/router/`)

- **Klien REST** (`rest-client.ts`): `new RouterRestClient({ host, username, password, fetch? })`. Hanya `GET` pada jalur dari daftar tetap (`/rest/system/resource`, `/rest/system/identity`, `/rest/system/device-mode`, `/rest/system/script`); tak ada jalur yang disusun dari data. `host` divalidasi IPv4 (`isIpv4`) sebelum dipakai. `fetch` dengan `redirect: 'manual'` (status 3xx dibaca sebagai `bad-response`, tanpa pernah mengikuti pengalihan; kegagalan koneksi dibedakan dari pengalihan lewat status, bukan lewat teks galat), `cache: 'no-store'`, `AbortSignal.timeout(4000)`, badan dibaca dengan batas 256 KiB (lebih = `bad-response`). Pemetaan: galat jaringan atau batas waktu = tak terjangkau (memulai MNDP); 401/403 = `auth-failed`; 404 = `not-v7`; 3xx atau 200 non-JSON = `bad-response`; 5xx = `unavailable`. **Sandi kosong sah** (router uji ber-`admin` tanpa sandi): header `Basic base64("admin:")`. Nilai jawaban diperiksa bentuknya (objek atau larik objek; `version`, `board-name`, `name` bertipe string). Urutan pemeriksaan: `resource` dulu (keterjangkauan, kredensial, versi); bila lulus, `identity`, `device-mode`, `script` serentak. Hasil = `RouterProbe` (data bertipe, atau `outcome` galat); **tidak ada pesan galat mentah** (hanya kode hasil) dan sandi tak pernah masuk keluaran.
- **Pendengar MNDP** (`mndp-listener.ts`): `listenMndp({ seconds, signal, bind? })` membuka soket `udp4` (`reuseAddr`, bind `0.0.0.0:5678`), mengumpulkan paket yang terurai, dan menutup soket saat jendela habis atau `signal` dibatalkan (soket **selalu** ditutup, termasuk saat galat bind). Gagal bind = `{ ok: false }` (dianggap tak ada paket, dengan petunjuk firewall di pesan).
- **Layanan** (`service.ts`, pola `network/service.ts`): memiliki `RouterStatus`, satu pemeriksaan pada satu waktu, dan menerbitkan perubahan. **Yang membatalkan pemeriksaan berjalan (termasuk pendengar MNDP) hanya perubahan masukan**: bundel aktif berganti atau verdict jaringan berubah. Semua pemicu lain (berkala 60 detik, halaman dibuka, jendela fokus, tombol) **diabaikan selama pemeriksaan berjalan** (pilihan perancang (b); tanpa ini siklus 60 detik akan memotong jendela MNDP 65 detik dan keadaan tak pernah selesai). Pemicu: bundel aktif berganti; verdict jaringan berubah menjadi siap; `router.check()` dari renderer; dan berkala tiap 60 detik **dihitung sejak pemeriksaan sebelumnya selesai**. "Jaringan siap" = verdict jaringan `ok`, atau `unavailable` yang dipintas; semua verdict lain (termasuk `needs-fix`, `dhcp`, `conflict`, `bundle-inconsistent`, `checking`) berarti `waiting-network` tanpa memeriksa (pilihan perancang (c); pesan kartu Router merujuk kartu Jaringan di atasnya). **Pemeriksaan otomatis (berkala dan fokus) dilewati selama inject atau Multi berjalan dan selama jendela tersembunyi di tray atau diminimalkan** (pilihan perancang (d): tak membebani router saat inject, dan soket MNDP tidak memunculkan dialog Windows Firewall di jendela yang tak terlihat); tombol "Periksa lagi" tetap dapat dipakai saat jendela terlihat, kecuali selama inject atau Multi. Sandi dibaca dari bundel aktif tiap pemeriksaan dan tidak disimpan di layanan. Bila REST gagal **terhubung** (galat jaringan atau batas waktu, bukan 401/404), layanan masuk `searching` dan mendengar MNDP 65 detik lalu menentukan `found-elsewhere`, `rest-off`, atau `not-found`; pemeriksaan berkala berikutnya mencoba REST lagi lebih dulu. (Diubah 2026-12-27: dengan adapter siap, penemuan selesai cepat; `2026-12-27-country-lock-port-kredensial-inject-design.md` §1.)

### 5.3 Jembatan v15

`BRIDGE_VERSION` 15, `ROUTER_BRIDGE_VERSION` 15, `UI_MIN_BRIDGE_VERSION` tetap 12 (jembatan lama = kartu tidak tampil, tak ada gerbang). Antarmuka `bridge.router`: `status()`, `check()`, `onChange(cb)`. DTO `RouterStatus`: `verdict` (jenis, pesan), `router` (`version`, `board`, `identity`, `marker`, `flagged`, atau `null`), `found` (`ip`, `identity`, `board`, atau `null`), `checkedAt`, `busy`. Kanal baru didaftarkan di `BRIDGE_CHANNELS` dan `BRIDGE_ARGS` (argumen kosong), handler di `ipc.ts`, preload, dan `fake-bridge.ts`. Event `qc:router:changed`. **Sandi tidak ada di DTO.**

### 5.4 Antarmuka (web)

Kartu `router-card.tsx` di bawah kartu Jaringan pada `country-lock-page.tsx`, dikendalikan hook `use-router.ts` (pola `use-network.ts`). Tampil hanya bila jembatan ≥ v15 dan ada bundel. Isi: baris status berwarna menurut verdict (teks selalu ada, tidak hanya warna), rincian saat `ok` (versi, board, identitas, penanda), tombol "Periksa lagi" (dinonaktifkan saat `busy`).

```
Router jump                         [ Periksa lagi ]
● Terhubung · RouterOS 7.22.2 · RB850Gx2 · "Country Lock - 03"
Penanda sinkron: belum ada (router baru)
```
Keadaan lain memakai kalimat dari penilai: "Mencari router di jaringan…", "Perangkat MikroTik terdengar di 192.168.88.7 (Router B), tetapi tidak ada yang beralamat 192.168.88.2." (wording netral, disetujui pemilik 2026-12-06; menggantikan "Router ditemukan di ..., bukan di ..." yang menyiratkan perangkat itu router kita), "Kredensial router ditolak. Lihat label pada perangkat", "RouterOS bukan v7", "Menunggu jaringan komputer".

### 5.5 Keamanan

- Sandi router hanya ada di proses utama, di header `Authorization` satu permintaan; tak ada di log, `RouterStatus`, atau pesan galat (uji sentinel pada semua keluaran).
- Host selalu `router.ip` bundel (IPv4 tervalidasi); `redirect: 'manual'` mencegah sandi diteruskan ke host lain (A2); `fetch` global tidak memakai proksi sistem.
- HTTP polos di segmen router jump yang terisolasi: diterima (spek induk §5.11). Bila `router.ip` dipegang perangkat lain, sandi router terkirim ke perangkat itu tanpa enkripsi; risiko diterima, dicatat di §8.
- Jawaban router tidak dipercaya: batas ukuran, pemeriksaan bentuk, dan nilai ditampilkan sebagai teks (React meng-escape); versi/board/identitas dipotong 100 karakter.

## 6. Pengujian

- Murni: penilai (setiap verdict dan prioritasnya), `parseMarker` (valid, JSON rusak, `v` salah, hash salah, bidang ekstra), `parseMndp` (empat paket nyata, terpotong, tipe tak dikenal), perbandingan versi RouterOS.
- Pelaksana: klien REST terhadap server HTTP palsu di `desktop/test-support/` (200, 401, 404, jawaban bukan JSON, jawaban melebihi batas, pengalihan 302 ditolak, tidak terjangkau, batas waktu, versi 6); pendengar MNDP dengan soket UDP nyata di loopback (paket terkirim, jendela habis, dibatalkan, bind gagal); layanan dengan klien dan pendengar palsu (pemicu, satu per satu, pembatalan, `searching` ke `found-elsewhere`/`rest-off`/`not-found`, periodik hanya saat jaringan siap).
- Sentinel sandi: sandi acak dari bundel tidak muncul di status, di log, atau di galat pada semua skenario gagal.
- Kontrak jembatan dan web: `bridge-contract.test.ts`, kartu `router-card.test.tsx` per verdict, `fake-bridge`.
- Perangkat nyata: bagian N baru di `docs/e2e-checklist-desktop.md` (router uji RB850Gx2: terhubung, sandi salah, kabel dicabut, `www` dimatikan, router di IP lain, MNDP di Electron yang dikemas dan dialog Windows Firewall).

## 7. Dampak pada dokumen lain

Spek induk: §9 butir 38-41 (keputusan di bawah), §7 butir 5 (dipecah 5a-5c), §5.5 (butir 2 dan "Kredensial gagal" ditandai 5b untuk bagian yang mengubah sesuatu). CLAUDE.md: satu butir "Klien router Country Lock (fase 5a)". Fragmen changelog desktop dan server (perubahan `web/` dan `shared/` dihitung keduanya). Kit spike `desktop/scripts/spike/` dan catatan spek §5.11 ikut di PR yang sama.

## 8. Risiko dan hal yang harus dibuktikan di perangkat nyata

- **[Spike] Windows Firewall dan MNDP di Electron yang dikemas.** Spike memakai `bun.exe`; aplikasi kemas bisa memicu dialog Windows Firewall pada bind pertama, dan profil jaringan Public memblokir UDP masuk diam-diam (hasil: `not-found` palsu). Pesan `not-found` menyebut firewall. Aturan firewall dari installer (NSIS) tidak dibangun di 5a.
- **[Spike] `flagged` dan device-mode pada router lain** (hanya satu router uji, mode `advanced`). Nilai selain `advanced` belum pernah terlihat.
- Sandi router terkirim polos ke pemegang `router.ip` (lihat 5.5); diterima untuk segmen terisolasi.
- **Node `fetch` dan proksi lingkungan.** Pada Node 24, `fetch` menghormati `HTTP_PROXY`/`HTTPS_PROXY` bila `NODE_USE_ENV_PROXY` diset, sehingga kredensial Basic router terkirim ke proksi itu. Tidak dimitigasi di 5a; operator tidak boleh mengaktifkan `NODE_USE_ENV_PROXY` di komputer yang menjalankan aplikasi.
- **Winbox (atau program lain) dapat memegang UDP 5678.** Bind pendengar MNDP gagal, hasilnya `not-found` dengan petunjuk "port UDP 5678 mungkin dipakai program lain"; operator menutup program itu lalu menekan "Periksa lagi".
- **Filter sumber MNDP (keputusan pemilik 2026-12-06).** Paket yang alamat pengirim UDP-nya berbeda dari IPv4 di TLV-nya dibuang (router asli selalu cocok; terukur 192.168.88.2). Paket tanpa IPv4 juga dibuang.
- Router berjalan RouterOS 7 tetapi `www` bukan di port 80 (diubah): terbaca sebagai `rest-off` atau `unavailable`; port tidak dapat diatur di 5a.

## 9. Keputusan (dicatat juga di spek induk §9 butir 38-41)

38. **5a hanya membaca dan menampilkan; tidak menahan inject.** Disetujui pemilik produk 2026-12-06. Alasan: penanda belum pernah ditulis (5b), jadi gerbang sekarang akan mengunci semua orang.
39. **MNDP hanya melapor.** Disetujui pemilik produk 2026-12-06. Bila router tak terjangkau di `router.ip`, desktop mendengar ±65 dtk dan menampilkan alamat yang ditemukan; menyesuaikan IP komputer otomatis menunggu 5b.
40. **Penanda `qc-state` ditetapkan sekarang.** Disetujui pemilik produk 2026-12-06 (nama dan bentuk usulan perancang). Objek `/system/script` bernama `qc-state`, `source` JSON `{v, bundle, routerHash, mode, at}`; dibaca lewat daftar dan disaring di kode (filter URL tak diuji).
41. **Kredensial ditolak (401) hanya melapor.** Disetujui pemilik produk 2026-12-06. Dialog dua pilihan (§5.5 spek induk) masuk 5b.

### Pilihan perancang hasil peninjauan pembangun (pemilik dapat mengubah)
(a) Perangkat MNDP dikelompokkan menurut `softwareId`; `found-elsewhere` hanya mendaftar (§5.1). (b) Hanya perubahan masukan yang membatalkan pemeriksaan berjalan; pemicu lain diabaikan saat sibuk (§5.2). (c) Probing hanya saat verdict jaringan `ok` (atau `unavailable` dipintas). (d) Pemeriksaan otomatis dilewati saat inject/Multi berjalan dan saat jendela tersembunyi. (e) Kegagalan parsial setelah `resource` sukses tetap `ok` dengan data parsial; penanda tak terbaca = `unreadable`. (f) 401 dan 403 sama-sama `auth-failed`; pengalihan dan 200 non-JSON = `bad-response`; 404 = `not-v7`. (g) Sandi router kosong sah.

42. **Sandi router lewat HTTP polos diterima untuk 5a.** Disetujui pemilik produk 2026-12-06 (alasan dan syarat tinjau ulang: spek induk §9 butir 42). Mengubah risiko di 5.5 dari "diterima perancang" menjadi keputusan pemilik; mengubah usulan tinjauan keamanan (HTTPS atau pengguna khusus-baca) menjadi tidak diambil.
43. **Paket MNDP dengan alamat pengirim UDP berbeda dari IPv4 di dalam paket dibuang** (pendengar membandingkan `rinfo.address` dengan TLV `ipv4`). Disetujui pemilik produk 2026-12-06 (spek induk §9 butir 43).
44. **Bunyi `found-elsewhere` netral** (spek induk §9 butir 44; contoh di 5.4 sudah diganti).
45. **Tanpa jeda minimum antar pemeriksaan manual** (spek induk §9 butir 45).

Perbaikan dari review akhir (2026-12-06), semuanya sesuai bagian 5: hasil pemeriksaan terikat ke bundel yang memulainya, pemeriksaan dapat dibatalkan lewat `AbortSignal`, pemicu perubahan masukan menghormati jendela tersembunyi dan inject/Multi (Multi berarti `isRunning()`), kegagalan membaca badan setelah 200 = `unavailable`, teks MNDP dipotong 100 karakter tanpa karakter kontrol, status `paused` menonaktifkan tombol selama inject/Multi, dan alamat router bundel yang tak sah punya pesan sendiri.

## 10. Diserahkan ke builder

Nama berkas dan fungsi di dalam folder yang disebut; angka batas waktu dan ukuran di atas bila ada alasan teknis berbeda (catat di rencana); bentuk teks pesan selama menjaga makna dan nada "santai" UI; susunan fixture uji; cara tes UDP loopback menghindari bentrok port (port acak untuk `bind`, port 5678 hanya di perangkat nyata).

## Catatan 2026-12-27: port router tanpa alamat IP

Laporan pemilik produk: komputer dicolok ke port router di luar bridge, kartu menulis "Router tidak ditemukan" padahal "Siapkan router baru" menemukannya. Pendengar MNDP kartu kini menerima paket tanpa IPv4, dan kartu (verdict `found-elsewhere`) menyebut port itu beserta langkahnya.
