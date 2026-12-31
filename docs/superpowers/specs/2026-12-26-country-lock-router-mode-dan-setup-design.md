# Country Lock desktop, fase 6 (sisa): mode router, pemeriksaan sebelum inject, setup dari pabrik

Tanggal: 2026-12-26. Turunan `2026-11-28-country-lock-sync-bundel-design.md` §5.5, §5.6, §5.7, §5.10. Potongan rotasi interface sudah dibangun (`2026-12-10-country-lock-router-fase-6-design.md`). Pemilik produk meminta sisa fase 6 diselesaikan (2026-12-26, "selesaikan ini juga"); ini sekaligus menutup K5 dokumen rotasi (ganti mode Tunggal/Multi).

Tanda: [Pemilik] = keputusan pemilik produk. [Pilihan implementer] = dapat diubah pemilik.

## 1. Mode router (Tunggal / Multi)

**Sasaran mode** dihitung proses utama dari bundel aktif, tidak pernah dari renderer:

| Mode | Bridge | Port perangkat di bridge itu | DHCP Server aktif di bridge itu |
|---|---|---|---|
| Tunggal | `modes.single.interfaceBridge` Merk | tepat satu | `mikrotik-only` bila bundel punya di bridge itu, selain itu tidak diatur |
| Multi | `modes.multi.interfaceBridge` Merk | semua port yang bisa dipakai | `all` bila bundel punya di bridge itu, selain itu tidak diatur |

- "Tidak diatur" = bundel tidak mendefinisikan server jenis itu di bridge tersebut; aplikasi tidak menyentuh dan tidak menuntut apa pun. DHCP Server di router yang tidak dikenal bundel juga tidak disentuh.
- **Keadaan dibaca dari router setiap kali**, dibandingkan dengan sasaran: `match` atau daftar perbedaan. Tabel rekonsiliasi §5.7 terpenuhi karena "sama dengan asal", "setengah jadi", dan "menyimpang" semuanya tampil sebagai "router belum dalam mode ini" dengan satu tindakan yang sama, yaitu Terapkan (di Tunggal sesudah operator memilih kandidat port). Jurnal niat di komputer hanya dipakai untuk memberi tahu bahwa perubahan sebelumnya terputus; ia tidak pernah menentukan keadaan [Pilihan implementer].
- Perbandingan hanya menghitung port di **bridge sasaran**. Port yang masih tertinggal di bridge Merk lain tidak dianggap salah, karena ganti Merk memindahkan port lewat jalurnya sendiri (K2, 2026-12-23).
- **Penerapan** (`planMode`, murni), hanya menyentuh port yang bebas atau berada di bridge milik profil bundel; port komputer tidak pernah disentuh:
  1. port sasaran yang belum ada di bridge tujuan ditambahkan (yang masih di bridge lain dilepas dulu, satu per satu, dan dikembalikan bila gagal ditambah);
  2. port perangkat lain dilepas. Tunggal: dari **semua** bridge milik profil bundel, karena mode Tunggal berarti tepat satu port aktif selain port komputer (spek induk §5.7); tanpa ini port sisa Multi tetap hidup. Multi: tidak ada, karena semua port yang bisa dipakai ikut aktif;
  3. DHCP Server lain milik bundel di bridge itu dinonaktifkan, lalu yang dimaksud diaktifkan (dua server aktif di satu bridge ditolak RouterOS);
  4. ARP dinamis dibersihkan;
  5. dibaca ulang; hasil ditentukan pembacaan ini.
- **Multi selalu memakai semua port** (keputusan pemilik 2026-12-26: operator tidak perlu memilih interface): semua port ethernet selain port komputer; port di bridge luar bundel ikut hanya sesudah operator menyetujui di dialog konfirmasi (keputusan pemilik 2026-12-28, `2026-12-27-country-lock-port-kredensial-inject-design.md` §2). Daftarnya ditentukan proses utama, bukan renderer. Router yang baru sebagian portnya aktif dianggap belum dalam mode Multi (`missing-ports`), kecuali port yang tertinggal ada di bridge luar bundel: port itu tidak menahan inject, dan dialog konfirmasi tetap muncul saat operator berpindah ke mode Multi (boleh dibatalkan; keputusan pemilik 2026-12-28). Kandidat rotasi mode Tunggal tidak ikut diubah. `ether1` diperlakukan sama dengan port lain, di Tunggal maupun Multi (keputusan pemilik 2026-12-26: setup sudah menghapus firewall pabrik di port itu, jadi ia port perangkat biasa). Port berkonfigurasi sendiri (IP, DHCP, PPPoE, VLAN) juga tidak dipakai (2026-12-27, `2026-12-27-country-lock-port-kredensial-inject-design.md` §2).
- **UI**: mode layar SELALU langsung berpindah (panel kontrol adalah acuan, keputusan pemilik 2026-12-23), lalu keadaan router dibaca. Tidak cocok: di Tunggal dialog kandidat port terbuka sendiri; di Multi mode langsung diterapkan tanpa dialog (keputusan pemilik 2026-12-26). Dibatalkan atau gagal = mode layar tetap yang baru, peringatan "Terapkan mode" menetap di panel kontrol, dan inject tertahan sampai diterapkan; tidak diulang sendiri. Selama router tidak terbaca, peringatan terakhir tetap tampil. Penerapan yang selesai sesudah operator berpindah mode atau Merk tidak mengubah layar yang baru. Router tidak terbaca = tanpa dialog, dan inject tertahan pemeriksaan §2.
- **Dialog mode Tunggal memilih kandidat rotasi, bukan satu port aktif** (keputusan pemilik 2026-12-28): boleh banyak, awalnya kandidat tersimpan, disimpan lewat rotasi hanya sesudah mode berhasil diterapkan (Batal atau gagal = kandidat lama). Port aktifnya dipilih aplikasi: kandidat teratas (urutan daftar router) yang ada perangkatnya, dibaca ulang saat Terapkan; tanpa perangkat di kandidat mana pun = port yang sekarang aktif bila ia kandidat, selain itu kandidat teratas [Pilihan implementer].
- Pemeriksaan "interface belum konsisten" milik rotasi hanya menahan inject di Tunggal; di Multi banyak port aktif memang keadaan yang benar (ditemukan saat uji router 2026-12-26).
- Penulisan memakai gerbang sibuk yang sama dengan rotasi dan sinkron (`canWriteRouter()`).

## 2. Pemeriksaan sebelum inject

Dijalankan proses utama tepat sebelum skrip dikirim (Tunggal: tiap inject; Multi: saat Mulai dan tiap inject), satu putaran baca REST:

| Pemeriksaan | Tunggal | Multi |
|---|---|---|
| Router terbaca | wajib | wajib |
| Keadaan sesuai sasaran mode (§1) | tepat satu port, DHCP sesuai | minimal satu port, DHCP sesuai (kelengkapan port diperiksa layar) |
| MAC alamat target | bila alamat target milik perangkat sendiri, bukan alamat router yang diteruskan lewat NAT (`isDirectTarget`, dihitung dari `routerDesired.addresses` dan NAT, bukan dari `connectVia`): MAC di tabel ARP Windows untuk alamat target tidak boleh terlihat router di port selain port aktif | tidak dipakai |
| Alamat ganda | tidak perlu (satu port) | dua MAC berbeda ber-alamat target sama di **port berbeda** pada `/ip/neighbor` = berhenti (satu perangkat dapat muncul beberapa kali di portnya sendiri lewat CDP, LLDP, dan MNDP) |

- Gagal = inject tidak dimulai, pesan menyebut sebabnya. MAC atau tabel yang tidak terbaca tidak menggagalkan; hanya bukti salah yang menahan [Pilihan implementer], karena perangkat diam dapat hilang dari tabel host. Port komputer yang tidak dikenal juga tidak menahan (mis. pemeriksaan jaringan dipintas operator).
- Penanda dan berkas router sudah ditahan gerbang §5.8 (`routerSyncState`).
- Auto Inject mode Tunggal: inject yang ditahan pemeriksaan tidak menghabiskan percobaan serial itu; dicoba lagi sesudah 10 detik. Di Multi, perangkat yang tertahan karena router tidak terbaca di tengah batch menunggu Retry operator.
- Kartu Router: bila router yang tadinya terbaca menjadi tidak terjangkau, tampil "Terputus sejak" beserta tanggal dan jam.

## 3. Mikrotik di Multi (kelas wireless-only)

- Boleh hanya bila Tipe dicentang "Boleh inject paralel" (§9 butir 13, 17 spek induk); proses utama menolak selain itu. Mikrotik multi-port pabrik (alamat statis `192.168.88.1`) tetap hanya mode Tunggal.
- Mesin Multi memakai cara inject dari profil Merk batch (`driver`), bukan lagi selalu Ubiquiti. Mode Multi dapat dipilih hanya bila Tipe terpilih boleh paralel, dan untuk Merk bercara Mikrotik hanya di desktop berjembatan v23 (diubah pemilik 2026-12-31, `2026-12-31-country-lock-mode-form-dan-hasil-susulan-design.md` bagian A; Merk dan Tipe dipilih lebih dulu, mode sesudahnya).

## 4. Setup router dari pabrik

Dibuka dari kartu Router saat router bundel tidak ditemukan, terdengar di alamat lain, atau menolak sandi ("Siapkan router baru…"). Sejak 2026-12-26 dialog yang sama juga menyiapkan router **tanpa konfigurasi** (spek `2026-12-26-country-lock-router-kosong-design.md`); butir di bawah mengatur jalur pabrik.

1. **Panduan**: kabel komputer di port selain `ether1` (port itu ditutup firewall pabrik; router tanpa konfigurasi boleh di port mana pun) [Pemilik]; cabut semua perangkat target, karena Mikrotik target juga beralamat `192.168.88.1`; isian sandi label, kosong bila label tidak memuatnya [Pemilik].
2. **Periksa** (hanya baca) `192.168.88.1` sebagai `admin` + sandi itu. Diterima hanya bila RouterOS 7, melaporkan nomor seri, dan memuat ciri pabrik: **satu-satunya** bridge bernama `bridge` ber-comment `defconf`, dengan alamat `192.168.88.1/24` di bridge itu. Router yang sudah punya bridge lain ditolak, supaya router kantor yang masih memakai sebagian setelan pabrik tidak ikut dibersihkan. `router.ip` diperiksa bersamaan: bila salah satu dari dua alamat itu dijawab perangkat lain, setup berhenti. Komputer harus sesubnet dengan kedua alamat itu. Tampil model, nomor seri, versi; operator mengonfirmasi inilah router jump-nya.
3. **Device-mode** wajib `advanced` (`enterprise` untuk versi sebelum 7.17) [Pemilik]. Bila belum: aplikasi mengirim permintaan SEKALI atas persetujuan operator, memandu mencabut daya router lalu memasangnya lagi setelah 3-5 detik, dalam batas 5 menit, lalu memeriksa berkala sampai router hidup lagi dengan mode itu. Tidak pernah diulang sendiri: RouterOS hanya menerima tiga permintaan tanpa konfirmasi, dan permintaan kedua selagi yang pertama menunggu justru membatalkannya, jadi aplikasi menolak mengirim lagi selama 5 menit. Dikirim sebagai job lewat `POST /rest/execute`, karena perintahnya menunggu lebih lama dari batas 60 detik REST; jawaban yang hilang dihitung terkirim. Terbukti di router nyata 2026-12-26 (§6).
4. **Terapkan** menurut urutan yang terbukti (§5.11 induk): bridge `bridge` diganti nama menjadi bridge yang memuat `router.ip` di bundel; alamat `router.ip` ditambah; sambung ke sana dengan percobaan berkala dan nomor seri harus sama; aturan firewall, NAT, DHCP client/server/network, dan pool bawaan pabrik dihapus; `192.168.88.1` dihapus; sandi diganti ke sandi bundel **paling akhir** dan diverifikasi.
   - Pesan hanya menyuruh cabut-pasang daya; tombol reset/mode di router tidak disebut (keputusan pemilik 2026-12-26: satu cara sudah cukup, dan tombol yang ditahan saat router dinyalakan me-reset konfigurasi).
   - **Router yang sudah terpakai** (keputusan pemilik 2026-12-26: harus dapat dilakukan dari aplikasi, bukan terminal): saat kartu Router melaporkan device-mode membatasi fitur, kartu menampilkan tombol "Minta device-mode advanced". Permintaan memakai akun router yang sedang berlaku di proses utama, dengan aturan sekali kirim yang sama, lalu aplikasi memeriksa tiap 5 detik dan menyegarkan kartu begitu mode-nya `advanced`.
5. Router lalu terbaca di alamat bundel, dan dialog sinkron biasa (§5.8) mengirim berkas, konfigurasi, dan penanda. Setup tidak menulis penanda sendiri.

- Tiap langkah aman diulang: bila terputus, "Siapkan" dijalankan lagi dan langkah yang sudah jadi dilewati (router dikenali di `192.168.88.1` atau di `router.ip`). Router di `router.ip` yang menerima sandi label dan hanya punya bridge bundel dianggap setup yang tinggal mengganti sandi.
- Yang dihapus hanya daftar terbukti di RB850Gx2: aturan firewall filter dan NAT, DHCP client, dan DHCP network ber-comment `defconf`; DHCP Server bernama `defconf` dan pool `default-dhcp` (keduanya tanpa comment); alamat `192.168.88.1/24`. Sisa bawaan lain (interface list, DNS statis) dibiarkan.
- **Keanggotaan port tidak diubah**: port pabrik tetap di bridge yang sudah berganti nama, dan dirapikan dialog mode (§1) yang menjaga port komputer.
- Setup menolak bila akun router di bundel bukan `admin`; `router.ip` tidak ada di daftar alamat bundel; prefix-nya berbeda dari `network.prefixLength` atau tidak mencakup alamat komputer (komputer akan terputus begitu alamat pabrik dibuang); atau bridge-nya tidak dipakai profil mana pun (portnya tak dapat dirapikan dialog mode).
- Bila sandi ternyata sudah berganti tetapi jawabannya hilang, "Siapkan router" yang diulang mengenali router dengan nomor seri yang sama di alamat bundel sebagai selesai. Dialog yang dibuka ulang sesudah setup selesai menjelaskan bahwa router sudah memakai sandi bundel, bukan bahwa sandinya salah.
- **Batas jalur pabrik**: alamat komputer di bundel harus satu segmen dengan `192.168.88.1`; selain itu router pabrik ditolak dengan penjelasan dan sandi label tidak pernah dikirim ke alamat pabrik (router tanpa konfigurasi tetap bisa disiapkan). Pindah segmen sementara (§5.10 butir 2) belum dibangun karena segmen bundel memang `192.168.88.0/24` [Pilihan implementer].
- Reset ke pabrik tidak pernah dilakukan aplikasi.
- Sandi label dikirim renderer ke proses utama sekali per tindakan; tidak disimpan, tidak masuk log, dan tidak pernah dikembalikan.

## 5. Jembatan

v23 (`ROUTER_MODE_BRIDGE_VERSION`): `bridge.routerMode.status|apply` dan `bridge.routerSetup.inspect|enableAdvanced|run|deviceMode|requestAdvanced` (dua terakhir untuk kartu Router, tanpa argumen). `UI_MIN_BRIDGE_VERSION` tetap 12; jembatan lama = tanpa dialog mode dan tanpa tombol setup. v24 (`ROUTER_BLANK_BRIDGE_VERSION`, 2026-12-26): `routerSetup.inspect` juga mengenali router tanpa konfigurasi.

## 6. Pengujian

Murni: `planMode`, perbandingan sasaran, pengenal ciri pabrik. Pelaksana: router REST palsu (gagal di tiap langkah, setup diulang di tengah, sandi tidak bocor). Perangkat nyata (RB850Gx2, RouterOS 7.22.2, 2026-12-26, lewat aplikasi; rinci di `docs/e2e-checklist-desktop.md` bagian V):

- **Terbukti**: pindah mode Tunggal/Multi beserta DHCP Server; port yang diubah dari luar aplikasi terdeteksi; setup dari pabrik sampai konfigurasi diterapkan; setup yang aplikasinya mati di tengah dilanjutkan tanpa reset; router terpakai ditolak; device-mode `home` terdeteksi di kartu dan menahan setup, lalu permintaan `advanced` dari dialog berlaku sesudah daya dicabut dan dikenali aplikasi 4 detik setelah router menjawab; tombol yang sama di kartu Router juga terbukti, termasuk saat kartunya ditutup lalu dibuka lagi.
- **Fakta router**: reset konfigurasi tidak mengubah device-mode; penghitung permintaan kembali ke 0 sesudah daya dicabut; permintaan tanpa konfirmasi kedaluwarsa tanpa mengubah mode.
- **Belum**: sandi label sungguhan (yang dipakai sandi tiruan); kabel dicabut di tengah ganti mode atau setup; alamat ganda; Mikrotik wireless-only di Multi.
- **Diamati**: sandi label lama masih diterima REST berpuluh menit sesudah sandi diganti (sandi acak ditolak), dan baru ditolak sesudah router dinyalakan ulang.
