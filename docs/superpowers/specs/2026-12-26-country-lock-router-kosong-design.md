# Country Lock desktop, fase 7 (potongan): menyiapkan router jump kosong (tanpa konfigurasi)

Tanggal: 2026-12-26. Turunan `2026-11-28-country-lock-sync-bundel-design.md` §5.5 butir 3 dan `2026-12-26-country-lock-router-mode-dan-setup-design.md` §4.

Tanda: [Pemilik] = keputusan pemilik produk. [Pilihan perancang] = dapat diubah pemilik. [Terbukti] = diuji di router nyata. [Belum diuji] = harus dibuktikan sebelum dibangun.

**Status: disetujui pemilik 2026-12-26, dibangun 2026-12-26; uji lewat aplikasi terkemas (win-unpacked) lulus 2026-12-27, lewat installer belum.** Rencana: `docs/superpowers/plans/2026-12-26-country-lock-router-kosong.md`.

## 1. Maksud

Router jump baru kadang tidak punya alamat IP sama sekali [Pemilik]. Aplikasi sekarang tidak bisa menyentuhnya: ia tidak terlihat (tanpa IPv4) dan setup menolak router tanpa bridge pabrik. Operator harus membuka Winbox dan menyetelnya sendiri. Sesudah perubahan ini, router kosong disiapkan dari dialog setup yang sama sampai terbaca di alamat bundel.

## 2. Tujuan, bukan tujuan, dan yang harus dihindari

**Tujuan**
- G1. Router kosong di port mana pun terdeteksi dari aplikasi.
- G2. Akses lewat REST di IPv6 link-local; bila IPv6 mati, lewat MAC-Telnet [Pemilik, 2026-12-26: "IPv6 dulu, MAC-Telnet sebagai cadangan"].
- G3. Sesudah router punya IP, alur yang ada (REST IPv4, ganti sandi paling akhir, dialog sinkron) yang melanjutkan.

**Bukan tujuan**
- MAC-Telnet untuk hal lain (selain port di `2026-12-27-country-lock-port-kredensial-inject-design.md` §3; inject, berkas, terminal untuk operator, membaca konfigurasi di luar satu baris pemeriksaan §5.3).
- Memperbaiki router yang sudah punya konfigurasi tetapi tak terjangkau: ditolak di jalur setup. **Diubah 2026-12-27 (disetujui pemilik produk)**: satu pengecualian, memasukkan satu port tanpa IP ke bridge komputer lewat MAC-Telnet sesudah konfirmasi operator (`2026-12-27-country-lock-port-kredensial-inject-design.md` §3), karena router di port itu tak bisa dijangkau lewat IPv4.
- Paralel Mikrotik multi-port (ditunda sampai OCR selesai [Pemilik, 2026-12-26]).

**Gagal walau "jalan"**: router yang sedang dipakai orang ikut ditulisi; sandi label terkirim ke perangkat yang salah lalu tersimpan atau tercatat; router tertinggal setengah jadi yang tak bisa dilanjutkan tanpa reset.

## 3. Hasil uji router (2026-12-26, RB850Gx2, RouterOS 7.22.2) [Terbukti]

| Keadaan | MNDP | REST IPv6 link-local | MAC-Telnet |
|---|---|---|---|
| Kosong (`reset-configuration no-defaults=yes`) | ya, sumber `0.0.0.0`, tanpa TLV IPv4 | ya, baca dan tulis, juga saat `admin` `expired` | ya |
| Tanpa IPv4, `disable-ipv6=yes` | ya, tanpa alamat IPv6 | tidak | ya |

- MNDP diterima soket UDP biasa; tidak perlu Npcap atau hak admin. Alat uji mengirim permintaan penemuan (4 byte nol) dan TLV 16 berisi nama port tempat komputer tersambung.
- `fetch`/`URL` Node menolak zone ID (`%15`); `node:http` dengan `host: 'fe80::…%<ifIndex>'` bekerja.
- MAC-Telnet: login EC-SRP5 benar dan salah, menyetel IP, memuat cadangan. Server mengirim `END_AUTH` **sebelum** menolak sandi salah; penolakan datang sebagai teks `Login failed` lalu paket END. Sesudah login ada pertanyaan lisensi dan permintaan ganti sandi yang harus dilewati.
- SSH menjawab di link-local.

**Gerbang dengan kode aplikasi (2026-12-26, router sama, di-reset kosong dua kali) [Terbukti]**: baca fakta lewat MAC-Telnet lalu kirim script §5.4 lewat MAC-Telnet (`/execute`), dan diulang lewat REST IPv6 (`POST /rest/execute`): keduanya memasukkan `ether1`-`ether5` ke bridge (port komputer terakhir) dan router menjawab di `router.ip` dengan nomor seri sama. Sesudah port masuk bridge, TLV 16 menjadi `bridge/port` dan TLV IPv4 muncul.

**Alur `setup-service` utuh (2026-12-27, router sama, di-reset kosong) [Terbukti]**: dengan dependensi asli (dijalankan dari skrip, bukan aplikasi terpasang), periksa menjawab `blank` lewat IPv6 di `ether5`; siapkan selesai 66 dtk: `ether1`-`ether5` di bridge, alamat terpasang, sandi berganti; menjalankan ulang tetap sukses. Teramati: sesudah sandi berganti, REST RouterOS masih menerima sandi lama (kosong) selama beberapa menit, sedangkan MAC-Telnet sudah menolaknya; sandi salah ditolak keduanya. Sesudahnya (hari yang sama, router sama) jalur IPv6 dan MAC-Telnet (`disable-ipv6=yes`) dijalankan lewat tombol di aplikasi terkemas (win-unpacked) dengan bundel staging nomor 4: periksa dan Siapkan router lulus, `ether1`-`ether5` di bridge, alamat terpasang; Windows Firewall sudah diizinkan untuk exe itu. Sandi bundel staging kosong, jadi ganti sandi lewat aplikasi belum terbukti, dan "Terapkan konfigurasi" tidak dijalankan.

**[Belum diuji]**: model dan versi RouterOS lain; aplikasi hasil installer (aturan Windows Firewall-nya); router kosong bersandi label.

## 4. Pendekatan

| | Isi | Untung | Rugi |
|---|---|---|---|
| A | IPv6 saja | Paling kecil, tanpa kripto | Gagal bila IPv6 mati (konfigurasi asli router jump pemilik begitu) |
| **B (dipilih pemilik)** | IPv6 dulu, MAC-Telnet cadangan | Mencakup semua keadaan yang diuji | Klien MAC-Telnet dan EC-SRP5 harus dirawat |
| C | MAC-Telnet saja | Satu jalur | Mengurai teks terminal untuk semua pembacaan |

## 5. Rancangan

### 5.1 Menemukan router kosong
- Pengurai MNDP membaca TLV 15 (IPv6). Paket tanpa IPv4 (dari sumber `0.0.0.0`) diterima **di jalur setup**; paket ber-IPv4 yang berbeda dari alamat pengirimnya tetap dibuang. Kartu Router dan penilaiannya tidak berubah.
- Saat dialog setup memeriksa, aplikasi mengirim satu permintaan penemuan lewat adapter Ethernet QC dan mendengar 6 detik [Pilihan perancang; sejak 2026-12-27 pendengar fase 5a juga boleh mengirim permintaan].
- Hanya `platform` MikroTik tanpa IPv4, atau ber-IPv4 persis `router.ip` (setengah jadi, §5.3) [Pilihan perancang, 2026-12-26]. Dihitung per `softwareId`, bukan per paket atau MAC. **Lebih dari satu router kosong terdengar = berhenti** dan minta operator menyisakan satu.
- Satu `softwareId` yang membawa **dua IPv6 link-local berbeda** dihitung lebih dari satu router: berhenti tanpa mengirim sandi [Pemilik, 2026-12-27]. Alasan: `softwareId` di MNDP dapat ditiru perangkat lain di segmen yang sama, yang lalu menerima sandi label di IPv6-nya sendiri sebelum operator mengonfirmasi nomor seri. Paket tanpa IPv6 tetap digabung. Risiko yang diketahui: router asli yang mengumumkan dua interface ke segmen itu ikut ditolak; cabut kabel selain kabel komputer.
- Port komputer (dari MNDP) tidak ada, atau namanya tidak aman disisipkan ke script = ditolak sebagai tidak kosong, sebelum sandi dikirim.

### 5.2 Urutan pemeriksaan di `inspect`
1. Jalur yang ada: alamat bundel, dan `192.168.88.1` bila bundel berada di segmen pabrik. Bila menjawab, perilaku lama tidak berubah.
2. Bundel di luar segmen pabrik: sandi label **tidak pernah** dikirim ke `192.168.88.1`. Bila alamat bundel diam, alamat pabrik hanya diketuk dengan sandi kosong (baca saja); jawaban apa pun, termasuk penolakan sandi, = ditolak karena bundel tidak cocok untuk router pabrik [Pilihan pelaksana, 2026-12-26; disetujui pemilik 2026-12-27].
3. Cari router kosong (§5.1) hanya bila alamat yang diperiksa **sama-sama tidak menjawab**. Sandi ditolak, alamat dipakai perangkat lain, atau jawaban yang tidak bisa dibaca tidak membuka jalur ini.
4. Ada alamat IPv6 dan REST menjawab: pakai REST. Sandi ditolak REST = berhenti, tanpa mencoba MAC-Telnet.
5. Tanpa IPv6, atau REST tidak terjangkau: pakai MAC-Telnet.

Sandi = sandi label, atau kosong.

### 5.3 Syarat "kosong" (ketat) [Pilihan perancang; melonggarkan syarat "satu bridge pabrik", perlu persetujuan pemilik]
Dibaca dari router sebelum menulis apa pun. Semua harus benar:
- RouterOS 7 dan nomor seri terbaca (bidang teks apa pun dari router yang memuat karakter tersembunyi ditolak, karena ditampilkan dan dibandingkan apa adanya);
- tidak ada: bridge, VLAN, alamat IPv4, route statis, DHCP Server, DHCP client, DHCP network, IP pool, aturan firewall filter, NAT, PPP secret, script, scheduler;
- hanya satu user, `admin`.

Satu saja tidak terpenuhi = ditolak ("router ini sudah punya konfigurasi"). Operator mengonfirmasi model dan nomor seri seperti sekarang.

**Sisa setup sendiri diterima** (supaya setengah jadi bisa dilanjutkan tanpa reset): satu-satunya bridge bernama bridge bundel, alamat (bila ada) hanya `router.ip` di bridge itu, selain itu tetap kosong.

**Objek dinamis tidak dihitung.**

**Cara membaca lewat MAC-Telnet**: satu baris perintah yang dibentuk proses utama mencetak satu baris berawalan tetap (`QC|`), berisi nomor seri, model, versi, device-mode, dan jumlah tiap objek di atas. Hanya baris itu yang diurai; baris lain diabaikan; baris tak ada atau tak lengkap = gagal. Lewat REST, daftar tiap objek dibaca bersamaan (14 `GET`); panjang daftar mentah yang dihitung (entri ber-`.id` aneh tetap terhitung), dan satu daftar tidak terbaca = router tidak terjangkau, tanpa pindah ke MAC-Telnet.

**Device-mode** diperiksa di langkah yang sama, dan aturan lama tetap: tidak ada konfigurasi yang ditulis sebelum `advanced`. Tombol permintaan device-mode mengirim perintahnya lewat pengantar yang sama (REST `/execute` atau satu baris MAC-Telnet).

### 5.4 Memberi akses: satu script, dua pengantar [Pilihan perancang]
Isi script, dibentuk proses utama dari bundel:
1. buat bridge bernama bridge yang memuat `router.ip`;
2. pasang alamat `router.ip` di bridge itu;
3. masukkan semua port ethernet ke bridge, **port komputer paling akhir** (nama port dari MNDP).

Tiap langkah "tambah bila belum ada", jadi script aman dijalankan ulang; kegagalan satu port selain port komputer tidak menghentikan langkah berikutnya. Dijalankan sekali sebagai job di router (`POST /rest/execute`, atau `/execute` lewat MAC-Telnet) supaya selesai walau sesi pembawanya terputus. Jawaban yang hilang bukan kegagalan: buktinya adalah router menjawab di `router.ip` dengan nomor seri yang sama. Hanya penolakan yang pasti (REST menolak perintahnya, termasuk 401, atau MAC-Telnet menolak sandi) = gagal menulis. Di MAC-Telnet, perintah yang belum pernah terkirim (mis. macet sebelum prompt) bukan jawaban hilang: hasilnya "tidak menjawab MAC-Telnet", dan permintaan device-mode tidak dicatat. Sesudah router menjawab, sandi diganti **paling akhir** dan diverifikasi; bila tidak pernah menjawab, hasilnya "belum menjawab di alamat baru" dan sandi tidak diganti.

Nama bridge dan port harus lolos `SAFE_INTERFACE_NAME`, dan `router.ip` harus IPv4, sebelum masuk script.

**Syarat bundel per jalur**: `setupGoalOf` sekarang menolak bundel di luar `192.168.88.0/24` sebelum router mana pun dihubungi. Pemeriksaannya dipecah: segmen pabrik hanya untuk jalur pabrik; jalur kosong cukup komputer sesubnet dengan `router.ip`.

**Putus di tengah**: "Siapkan" dijalankan lagi. Router yang menjawab di `router.ip` dikenali jalur yang ada. Yang belum terjangkau masuk jalur kosong lagi lewat "sisa setup sendiri" (§5.3). `run` dan `enableAdvanced` sekarang mencari router hanya di dua alamat IPv4, jadi keduanya harus mengenal jalur ini.

### 5.5 Transport REST link-local
`rest-client.ts` tetap satu-satunya klien REST. Untuk alamat link-local disuntikkan `fetchImpl` berbasis `node:http` (tanpa mengikuti pengalihan, batas badan dan waktu yang sama). Validasi host menerima, selain IPv4, hanya `fe80::/10` ber-zone angka, dan alamat itu hanya berasal dari MNDP di proses utama. `ifIndex` dari adapter Ethernet yang dipakai modul jaringan.

### 5.6 Klien MAC-Telnet (minimum)
Hanya: sambung, login EC-SRP5, lewati lisensi dan ganti sandi, kirim satu baris, baca baris `QC|` bila diminta, tutup. Logika paket dan kripto murni di `countrylock/src/router/mactelnet/`; soket di `desktop/src/main/router/`. Tanpa dependensi baru. Semua tunggu berbatas waktu; soket selalu ditutup.

Format kawat (fakta protokol):
- UDP port 20561, siaran `255.255.255.255`, soket terikat ke alamat adapter.
- Header 22 byte: versi `1`, jenis (`0` mulai sesi, `1` data, `2` ACK, `255` selesai), MAC sumber, MAC tujuan, lalu pada arah klien: kunci sesi (2 byte) di offset 14 dan jenis klien `00 15` di offset 16 (arah server terbalik), lalu penghitung byte (4 byte BE).
- Paket kontrol: `56 34 12 ff`, jenis 1 byte, panjang 4 byte BE, isi. Jenis: 0 mulai auth, 1 salt, 2 sandi, 3 user, 4 jenis terminal, 5 lebar, 6 tinggi, 9 auth selesai. Selain itu = teks terminal.
- Klien mengirim user dan kunci publik (33 byte); server membalas 49 byte (kunci publik 33 + salt 16); klien mengirim bukti 32 byte.
- Data dikirim ulang sampai di-ACK; data masuk di-ACK dan yang berulang dibuang. Paket yang MAC atau kunci sesinya tidak cocok diabaikan.
- Akhiran user `+cte4098w512h` mematikan warna dan deteksi terminal.

**Lisensi (wajib)**: implementasi EC-SRP5 ditulis dari [MarginResearch/mikrotik_authentication](https://github.com/MarginResearch/mikrotik_authentication) (Apache-2.0) dengan atribusi. Dilarang menyalin dari `haakonnessjoen/MAC-Telnet` (GPL) atau dari skrip uji 2026-12-26 (ditulis sesudah membaca kode GPL itu).

### 5.7 Jembatan dan layar
- `routerSetup.inspect` menambah jenis hasil (`factory` atau `blank`), jalur yang dipakai (`ipv6` atau `mactelnet`), dan port komputer. `BRIDGE_VERSION` 24 (`ROUTER_BLANK_BRIDGE_VERSION`); `UI_MIN_BRIDGE_VERSION` tidak naik, di jembatan lama panduan dialog tidak berubah.
- Judul dialog "Siapkan router baru" dan tombol pembukanya di kartu Router "Siapkan router baru…", di semua versi jembatan. Di jembatan 24 panduannya menyebut router tanpa konfigurasi boleh di port mana pun.
- Alasan gagal baru: router tidak kosong; lebih dari satu router kosong; adapter Ethernet belum siap; router terlihat tetapi tidak menjawab MAC-Telnet. Soket penemuan yang tak dapat dibuka memakai alasan "adapter Ethernet belum siap", bukan "tidak menjawab".

### 5.8 Batasan
- Adapter yang hanya beralamat cadangan (mis. `169.254.x`): pemeriksaan dan script tetap jalan, tetapi `router.ip` tidak terjangkau sehingga setup berakhir "belum menjawab di alamat baru". Sesudah jaringan komputer dibereskan, "Siapkan" dijalankan lagi dan dilanjutkan.
- Soket penemuan (adapter, port 5678) bisa hidup bersamaan dengan pendengar MNDP kartu Router (port 5678 di semua alamat). Pembagian paketnya di Windows **[Belum diuji]**.
- Di bundel luar segmen pabrik, perangkat lain di `192.168.88.1` (mis. terjangkau lewat Wi-Fi) ikut menahan jalur kosong.
- Baca lewat REST (14 `GET` bersamaan, batas 4 detik tiap permintaan) **[Belum diuji]** di router nyata lewat aplikasi. Terjawab 2026-12-27: lulus (jalur IPv6, RB850Gx2 7.22.2).

## 6. Keamanan
- MNDP tanpa otentikasi dan bisa dipalsukan. EC-SRP5 tidak mengirim sandi; REST lewat link-local mengirim sandi label dalam HTTP Basic, sama seperti jalur sekarang di IPv4. Penahannya: hanya satu router kosong, satu segmen kabel, dan konfirmasi nomor seri sebelum menulis. Sandi bundel baru dikirim sesudah router dikenali di `router.ip`.
- Sesi MAC-Telnet sesudah login **tidak terenkripsi**: pihak di segmen yang sama dapat menyisipkan baris fakta palsu. Server palsu yang menerima login juga dapat menebak sandi label secara offline dari bukti EC-SRP5. Keduanya diterima sebagai risiko satu segmen kabel.
- Peniruan `softwareId` ditahan dengan menolak dua IPv6 berbeda (§5.1) [Pemilik, 2026-12-27]. Yang tidak tertutup: bila router asli tidak mengumumkan IPv6, peniru yang menambahkan IPv6-nya tetap tergabung dan dapat menerima sandi label; sama halnya peniru yang hanya terdengar sendirian. Celah ini diterima sebagai risiko [Pemilik, 2026-12-27].
- Sandi label tetap tidak disimpan, dicatat, atau dikembalikan.
- Teks dari router yang memuat karakter tersembunyi ditolak (§5.3); teks MNDP dibersihkan sebelum ditampilkan.
- Perhitungan `BigInt` tidak berwaktu tetap; diterima karena hanya di jaringan lokal [Pilihan perancang].

## 7. Pengujian
**Urutan kerja** [Pilihan perancang]:
1. Klien MAC-Telnet (§5.6, ditulis dari sumber Apache-2.0) dan pembentuk script §5.4, dengan tes murni.
2. **Uji di router nyata sebelum lanjut**: di router yang di-reset kosong, buktikan script selesai lewat kedua pengantar dan router menjawab di `router.ip`. Butuh persetujuan eksplisit pemilik untuk reset; cadangkan dulu. Rekaman percakapan (tanpa sandi, MAC, nomor seri) menjadi bahan server palsu.
3. Sisanya.

Bila uji butir 2 gagal pada salah satu pengantar, berhenti dan tanyakan pemilik apakah jalur yang lolos tetap dibangun sendirian.

- Murni: pengurai MNDP (TLV 15, tanpa IPv4), format paket, EC-SRP5 dengan vektor dari implementasi rujukan, syarat kosong, pembentuk script.
- Pelaksana: router REST palsu dan server MAC-Telnet palsu (sandi salah sesudah `END_AUTH`, paket hilang, putus di tengah, sandi tidak bocor).
- Perangkat nyata: kedua baris tabel §3 lewat aplikasi terpasang, masuk `docs/e2e-checklist-desktop.md` bagian W. Jalur IPv6 dan MAC-Telnet dilakukan 2026-12-27 dengan aplikasi terkemas; installer belum.

## 8. Diserahkan ke pelaksana
Nama berkas dan fungsi, teks layar, angka batas waktu, dan bentuk server palsu.

## 9. Dokumen yang diubah saat dibangun
Spek mode-dan-setup §4 (syarat diterima, panduan kabel, jembatan), spek induk §5.5 butir 3 dan §7 butir 7, `CLAUDE.md`, checklist, fragmen changelog desktop.
