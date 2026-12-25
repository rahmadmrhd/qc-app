# Country Lock desktop, fase 6 (sisa): mode router, pemeriksaan sebelum inject, setup dari pabrik

Tanggal: 2026-12-26. Turunan `2026-11-28-country-lock-sync-bundel-design.md` §5.5, §5.6, §5.7, §5.10. Potongan rotasi interface sudah dibangun (`2026-12-10-country-lock-router-fase-6-design.md`). Pemilik produk meminta sisa fase 6 diselesaikan (2026-12-26, "selesaikan ini juga"); ini sekaligus menutup K5 dokumen rotasi (ganti mode Tunggal/Multi).

Tanda: [Pemilik] = keputusan pemilik produk. [Pilihan implementer] = dapat diubah pemilik.

## 1. Mode router (Tunggal / Multi)

**Sasaran mode** dihitung proses utama dari bundel aktif, tidak pernah dari renderer:

| Mode | Bridge | Port perangkat di bridge itu | DHCP Server aktif di bridge itu |
|---|---|---|---|
| Tunggal | `modes.single.interfaceBridge` Merk | tepat satu | `mikrotik-only` bila bundel punya di bridge itu, selain itu tidak diatur |
| Multi | `modes.multi.interfaceBridge` Merk | semua port yang dicentang | `all` bila bundel punya di bridge itu, selain itu tidak diatur |

- "Tidak diatur" = bundel tidak mendefinisikan server jenis itu di bridge tersebut; aplikasi tidak menyentuh dan tidak menuntut apa pun. DHCP Server di router yang tidak dikenal bundel juga tidak disentuh.
- **Keadaan dibaca dari router setiap kali**, dibandingkan dengan sasaran: `match` atau daftar perbedaan. Tidak ada jurnal di komputer untuk ganti mode [Pilihan implementer]: tabel rekonsiliasi §5.7 terpenuhi karena "sama dengan asal", "setengah jadi", dan "menyimpang" semuanya tampil sebagai "router belum dalam mode ini" dengan satu tindakan yang sama, yaitu Terapkan sesudah operator memilih port.
- **Penerapan** (`planMode`, murni), hanya menyentuh port yang bebas atau berada di bridge milik profil bundel; port komputer tidak pernah disentuh:
  1. port sasaran yang belum ada di bridge tujuan ditambahkan (yang masih di bridge lain dilepas dulu, satu per satu, dan dikembalikan bila gagal ditambah);
  2. port perangkat lain di bridge tujuan dilepas (hanya mode Tunggal, atau port yang tidak dicentang di Multi);
  3. DHCP Server lain milik bundel di bridge itu dinonaktifkan, lalu yang dimaksud diaktifkan (dua server aktif di satu bridge ditolak RouterOS);
  4. ARP dinamis dibersihkan;
  5. dibaca ulang; hasil ditentukan pembacaan ini.
- Pilihan port Multi disimpan per router dan bridge di tempat yang sama dengan kandidat rotasi. Router yang belum punya pilihan: semua port ethernet yang bebas atau di bridge profil, selain port komputer; ditampilkan sebagai centang di dialog dan dikonfirmasi operator.
- **UI**: pindah mode membaca keadaan router. Cocok = langsung pindah. Tidak cocok = satu dialog (port, perubahan DHCP), "Terapkan" lalu mode berpindah; "Batal" = tetap di mode lama. Router tidak terbaca = mode layar tetap berpindah (panel kontrol adalah acuan, keputusan pemilik 2026-12-23), dan inject tertahan pemeriksaan §2.
- Penulisan memakai gerbang sibuk yang sama dengan rotasi dan sinkron (`canWriteRouter()`).

## 2. Pemeriksaan sebelum inject

Dijalankan proses utama tepat sebelum skrip dikirim (Tunggal: tiap inject; Multi: saat Mulai dan tiap inject), satu putaran baca REST:

| Pemeriksaan | Tunggal | Multi |
|---|---|---|
| Router terbaca | wajib | wajib |
| Keadaan sesuai sasaran mode (§1) | tepat satu port, DHCP sesuai | minimal satu port, DHCP sesuai |
| MAC alamat target | bila `connectVia: Server` (perangkat dijangkau langsung): MAC di tabel ARP Windows untuk alamat target tidak boleh terlihat router di port selain port aktif | tidak dipakai |
| Alamat ganda | tidak perlu (satu port) | dua MAC berbeda ber-alamat target sama di `/ip/neighbor` = berhenti |

- Gagal = inject tidak dimulai, pesan menyebut sebabnya. MAC atau tabel yang tidak terbaca tidak menggagalkan; hanya bukti salah yang menahan [Pilihan implementer], karena perangkat diam dapat hilang dari tabel host.
- Penanda dan berkas router sudah ditahan gerbang §5.8 (`routerSyncState`).
- Auto Inject: kegagalan pemeriksaan tidak menghabiskan percobaan serial itu selamanya; dicoba lagi saat router terbaca sesuai.
- Kartu Router: bila router yang tadinya terbaca menjadi tidak terjangkau, tampil "Terputus sejak HH:MM".

## 3. Mikrotik di Multi (kelas wireless-only)

- Boleh hanya bila Tipe dicentang "Boleh inject paralel" (§9 butir 13, 17 spek induk); proses utama menolak selain itu. Mikrotik multi-port pabrik (alamat statis `192.168.88.1`) tetap hanya mode Tunggal.
- Mesin Multi memakai cara inject dari profil Merk batch (`driver`), bukan lagi selalu Ubiquiti.

## 4. Setup router dari pabrik

Dibuka dari kartu Router saat router bundel tidak ditemukan atau menolak sandi ("Siapkan router dari pabrik").

1. **Panduan**: kabel komputer di port selain `ether1` (port itu ditutup firewall pabrik) [Pemilik]; cabut semua perangkat target, karena Mikrotik target juga beralamat `192.168.88.1`; isian sandi label, kosong bila label tidak memuatnya [Pemilik].
2. **Periksa** (hanya baca) `192.168.88.1` sebagai `admin` + sandi itu. Diterima hanya bila RouterOS 7 dan memuat ciri pabrik: bridge `bridge` ber-comment `defconf` dan alamat `192.168.88.1/24` di bridge itu. Tampil model, nomor seri, versi; operator mengonfirmasi inilah router jump-nya.
3. **Device-mode** wajib `advanced` (`enterprise` untuk versi sebelum 7.17) [Pemilik]. Bila belum: aplikasi mengirim permintaan SEKALI atas persetujuan operator, memandu menekan tombol reset/mode sebentar atau mencabut-pasang daya dalam 5 menit, lalu memeriksa berkala sampai router hidup lagi dengan mode itu. Tidak pernah diulang sendiri (RouterOS hanya menerima tiga permintaan tanpa konfirmasi).
4. **Terapkan** menurut urutan yang terbukti (§5.11 induk): bridge `bridge` diganti nama menjadi bridge yang memuat `router.ip` di bundel; alamat `router.ip` ditambah; sambung ke sana dengan percobaan berkala dan nomor seri harus sama; aturan firewall, NAT, DHCP client/server/network, dan pool bawaan pabrik dihapus; `192.168.88.1` dihapus; sandi diganti ke sandi bundel **paling akhir** dan diverifikasi.
5. Router lalu terbaca di alamat bundel, dan dialog sinkron biasa (§5.8) mengirim berkas, konfigurasi, dan penanda. Setup tidak menulis penanda sendiri.

- Tiap langkah aman diulang: bila terputus, "Siapkan" dijalankan lagi dan langkah yang sudah jadi dilewati (router dikenali di `192.168.88.1` atau di `router.ip` dengan sisa ciri pabrik).
- Hanya objek ber-comment `defconf` (dan pool `default-dhcp`) yang dihapus.
- **Batas**: alamat komputer di bundel harus satu segmen dengan `192.168.88.1`; selain itu setup menolak dengan penjelasan. Pindah segmen sementara (§5.10 butir 2) belum dibangun karena segmen bundel memang `192.168.88.0/24` [Pilihan implementer].
- Reset ke pabrik tidak pernah dilakukan aplikasi.
- Sandi label dikirim renderer ke proses utama sekali per tindakan; tidak disimpan, tidak masuk log, dan tidak pernah dikembalikan.

## 5. Jembatan

v23 (`ROUTER_MODE_BRIDGE_VERSION`): `bridge.routerMode.status|apply` dan `bridge.routerSetup.inspect|enableAdvanced|run`. `UI_MIN_BRIDGE_VERSION` tetap 12; jembatan lama = tanpa dialog mode dan tanpa tombol setup.

## 6. Pengujian

Murni: `planMode`, perbandingan sasaran, pengenal ciri pabrik. Pelaksana: router REST palsu (gagal di tiap langkah, setup diulang di tengah, sandi tidak bocor). Perangkat nyata: pindah mode di RB850Gx2; setup dari pabrik lewat aplikasi (butuh izin reset lagi); device-mode selain `advanced` (butuh router lain); Mikrotik wireless-only di Multi.
