# Izin pencatat pada draft dan mencatat ulang serial

Disetujui seluruhnya oleh pemilik produk 2027-01-01, termasuk rincian yang semula diusulkan penyusun.

## Tujuan

- Draft Country Lock milik satu komputer dapat dipakai bergantian. Baris yang dicatat A tidak boleh gagal hanya karena B yang menekan Simpan.
- Serial yang pernah dihapus tetap satu catatan dengan satu riwayat, bukan dua catatan terpisah.
- Pengguna BU tujuan tidak perlu tahu bahwa serial pernah tercatat di BU lain.

Bukan tujuan: mengubah hak Hapus/Pulihkan, mengubah cara Keluar Gudang mencatat serial, atau memberi izin pencatat pada aksi lain.

## Pendekatan yang ditimbang untuk izin pencatat

1. **Bukti bertanda tangan dari server (dipilih).** Server memberi bukti singkat kepada akun yang masuk, dan baris draft menyimpannya.
2. Menyimpan email pencatat saja. Ditolak: siapa pun dapat menulis email orang lain untuk meminjam izinnya.
3. Menyimpan sesi login pencatat. Ditolak: sesi membuka seluruh hak akun, bukan hanya mencatat serial.

## 1. Izin pencatat

1. Setiap baris draft desktop menyimpan akun yang masuk saat baris itu dibuat (inject, ketik, scan, atau impor): nama dan bukti pencatat. Mengubah baris tidak mengganti pencatatnya. Baris yang dibuat tanpa akun masuk tidak punya pencatat.
2. Bukti berasal dari `auth.me`, berlaku sampai 30 hari (dihitung dari awal hari UTC saat diterbitkan), dan hanya diterima untuk: menyimpan baris Catat (Lolos maupun Tidak lolos), pilihan stiker baris itu, dan mengirim hasil inject susulannya. Bukti bukan sesi dan tidak membuka data lain: bukti hanya menentukan hak tulis dan nama pelaku, sedangkan yang boleh dibaca selalu mengikuti hak penyimpan.
3. Saat menyimpan, server memuat izin pencatat **yang berlaku saat itu**, bukan izin saat baris dibuat.
4. Izin penyimpan dipakai bila baris tidak punya pencatat, buktinya tidak sah atau kedaluwarsa, akun pencatat sudah tidak aktif, pencatat tidak lagi berhak di BU itu, atau Item baris hanya dapat dipakai penyimpan. Pada keadaan terakhir penyimpan juga menjadi pelakunya, kecuali Cek Ulang yang tidak mengganti Item dan BU: itu tetap atas nama pencatat. Jadi aturan baru tidak pernah lebih ketat daripada sekarang.
5. Penyimpan tetap harus masuk dan punya hak mencatat (`serial: edit`) di minimal satu BU.
6. Riwayat menulis pencatat sebagai pelaku. Bila penyimpannya berbeda, ditambah "Disimpan oleh Y". Nama penyimpan tidak tampil di halaman publik. Halaman publik laporan juga tidak memuat isi catatan lama (catatan, Item, lokasi, tanggal uji, sample) saat serial Tidak lolos pindah BU atau dihidupkan; yang tampil hanya perubahan status dan stiker.
7. Foto bukti pada baris boleh milik pencatat atau milik penyimpan.
8. Bukti tidak ikut berkas `.qcsn`, log, atau pesan galat. Draft di peramban tidak menyimpannya karena sudah terpisah per akun.

**Batas yang perlu diketahui:** bukti menyatakan "akun X pernah masuk di komputer ini", bukan "X mengetik baris ini". Orang yang dapat membuka berkas draft di komputer itu bisa memakai bukti X untuk mencatat serial di BU milik X sampai 30 hari. Ia tetap harus masuk dengan akunnya sendiri, dan namanya tercatat sebagai penyimpan. Menonaktifkan akun X langsung mematikan buktinya.

## 2. Serial terhapus yang dicatat lagi

1. Catat Baru maupun Cek Ulang atas nomor yang hanya ada pada catatan terhapus menghidupkan catatan itu. Riwayat, laporan, foto, dan hasil QC lama tetap ada. Kejadian baru menulis kapan catatan itu dihapus.
2. Hak yang dibutuhkan hanya hak mencatat di BU baris. Hak Pulihkan tidak diperlukan.
3. Isi baris berlaku seperti Cek Ulang: Item, BU, lokasi, tanggal uji, sample, dan stiker mengikuti baris. Catatan kosong tidak menghapus catatan lama.
4. Statusnya kembali Lolos dengan posisi di QC walau sebelum dihapus berstatus Rusak atau Dilaporkan. Disetujui pemilik produk 2027-01-01. Laporan lama yang masih terbuka menolak penyimpanan.
5. Bila ada beberapa catatan terhapus bernomor sama, yang terakhir dihapus yang dihidupkan.
6. Untuk unit dua nomor, catatan lama dihidupkan hanya bila nomor-nomornya cocok dengan baris dan tidak dipakai unit lain. Selain itu dibuat catatan baru seperti sekarang, supaya pencatatan tidak buntu.
7. Kiriman ulang baris yang sama sesudah serialnya dihapus tetap ditolak seperti sekarang. Tanpa ini, jawaban jaringan yang terlambat dapat menghidupkan serial yang sengaja dihapus.

## 3. Serial yang ada di BU lain

1. **Catat Baru** menerima serial yang BU saat ininya berbeda dari BU baris. Serial pindah ke BU baris dan riwayatnya menulis perpindahan itu. Serial yang sudah ada di BU baris tetap ditolak "sudah tercatat".
2. **Cek Ulang** boleh memilih BU yang dulu pernah ditinggalkan. Ini juga berlaku untuk Cek Ulang di halaman detail serial.
3. Serial berlaporan aktif tetap ditolak di kedua mode. Serial Rusak yang laporannya sudah ditutup diterima **bila pindah BU**, dan statusnya mengikuti hasil pencatatan baru; riwayat Rusak-nya tetap ada (disetujui pemilik produk 2027-01-01). Di BU yang sama, serial Rusak tetap ditolak.
4. Laporan selalu dibuka di BU serial saat ini. Bila baris Catat sendiri berhasil Tidak lolos, serial pindah ke BU baris lebih dulu, lalu laporannya dibuka di BU itu. Contoh: serial Lolos di BU A dicatat di BU B dengan hasil Tidak lolos; serial menjadi milik BU B dan laporannya bernomor BU B.
   Bila serial yang tadinya Rusak dikeluarkan lagi dari laporan itu (salah input), statusnya kembali **Rusak**, bukan Lolos, karena tidak ada yang memeriksanya. Serial tetap di BU barunya dan dapat dicatat lagi di BU lamanya. Serial yang dihidupkan dari catatan terhapus tetap kembali Lolos (bagian 2 butir 4). Disetujui pemilik produk 2027-01-01.
5. Form menandai baris seperti ini "Pindah dari BU <kode>" sebelum disimpan.
6. BU lama tetap dapat membaca riwayat serial, seperti sekarang.

## 4. Impor Excel atau Google Spreadsheet

Arahan pemilik produk 2027-01-01: impor juga memindahkan BU, tetapi yang menentukan BU saat ini adalah tanggal catat di berkas yang paling baru, bukan urutan impornya. Riwayat pernah dicatat di BU mana saja tidak boleh hilang.

Satu impor tetap untuk satu BU, jadi serial yang ada di beberapa BU datang dari beberapa berkas dengan urutan impor sembarang.

1. Tanggal baris dibandingkan dengan tanggal kejadian terakhir serial itu di server.
   - **Lebih baru:** serial pindah ke BU impor, dan isi baris menimpa data tersimpan seperti Catat Baru lintas BU.
   - **Lebih lama:** baris hanya masuk riwayat dengan tanggal dan BU-nya, dan BU itu tercatat "Pernah di". BU saat ini, Item, lokasi, dan status tidak berubah.
2. Contoh: berkas BU A bertanggal 5 Januari, BU B 10 Maret, BU C 2 Februari. Apa pun urutan impornya, BU saat ini adalah B dan riwayatnya memuat A, C, lalu B.
3. Tanggal yang sama tetapi BU berbeda: halaman impor meminta pengguna memilih BU mana yang menjadi BU saat ini (tetap di BU sekarang, atau pindah ke BU impor), untuk semua serial seperti itu sekaligus dan dapat diubah per serial. Impor tidak dapat dimulai sebelum dipilih. BU yang tidak dipilih tetap masuk riwayat.
4. Serial, BU, dan tanggal yang sudah ada di riwayat dilewati "sudah tercatat", sehingga mengimpor berkas yang sama dua kali tidak menggandakan apa pun.
5. Aturan 1 juga berlaku untuk BU yang sama dengan tanggal berbeda, dan untuk serial yang muncul beberapa kali dalam satu berkas.
6. Baris yang hanya masuk riwayat tidak menempel stiker dan tidak memotong stok. Baris itu juga diterima untuk serial berlaporan aktif atau Rusak karena tidak mengubah keadaannya.
7. Riwayat serial diurutkan menurut tanggal kejadian, lalu urutan pencatatan, supaya berkas lama yang diimpor belakangan tidak tampil sebagai kejadian terbaru. Akibatnya cek ulang bertanggal mundur pada serial lama dapat pindah ke bawah kejadian yang dicatat lebih dulu; diterima pemilik produk 2027-01-01.
8. Sebelum mulai, halaman impor menampilkan jumlah serial baru, pindah BU, hanya masuk riwayat, dan dilewati.
9. Serial yang sudah dihapus lalu ada di berkas impor dihidupkan dengan data dari berkas, walau tanggalnya lebih lama daripada riwayat sebelum dihapus, karena dianggap tidak pernah ada. Riwayat sebelum dihapus tetap tersimpan, tetapi tidak dipakai saat membandingkan tanggal. Disetujui pemilik produk 2027-01-01.
10. Tanggal uji yang dikoreksi lewat Ubah data ikut dipakai saat membandingkan tanggal. Contoh: serial dicatat di BU A 10 November, lalu dikoreksi menjadi 1 November; berkas BU B bertanggal 5 November memindahkannya ke BU B. Mengimpor ulang berkas BU A yang lama tetap dilewati, supaya koreksinya tidak tertimpa. Yang dipindahkan hanya pencatatan yang dikoreksi: bila ada kejadian lain sesudahnya pada 10 November (misalnya Cek Ulang atau Tempel stiker), tanggal kejadian terakhir tetap 10 November (butir 1). Disetujui pemilik produk 2027-01-01.
11. Tipe wajib foto bukti dan Tipe ber-Form QC tidak menghalangi impor; serialnya tersimpan tanpa foto dan tanpa hasil Form QC. Tipe dua nomor wajib punya pasangannya: bila SN 2 tidak ada di berkas, pengguna mengisinya di halaman impor sebelum menyimpan. Baris yang sudah tercatat di BU dan tanggal yang sama tetap dilewati tanpa perlu SN 2. Diputuskan pemilik produk 2027-01-01. SN 1 dan SN 2 biasanya ditulis di baris yang sama (kolom Serial Number dan Serial Number 2). Baris bermasalah dapat diabaikan (tidak disimpan) dan Simpan ditahan sampai tiap masalah diperbaiki atau diabaikan (diubah 2027-01-01, disetujui pemilik produk; alasan: mencegah Simpan tanpa memeriksa hasil; menggantikan "halaman impor tanpa tombol buang baris"; spek `2027-01-01-serial-impor-form-design.md`).

## 5. Hasil inject susulan

1. Dikirim dengan izin pencatat barisnya, dengan aturan cadangan yang sama (bagian 1 butir 4).
2. Hanya menambah riwayat: tidak memindahkan BU dan tidak menghidupkan serial terhapus.
3. Batas 7 hari dihitung sejak server **pertama kali menolak** hasil itu, bukan sejak waktu inject. Dengan aturan sekarang, hasil yang berumur lebih dari 7 hari langsung dibuang pada penolakan pertamanya.

## 6. Tempat penyimpanan draft Catat Serial

Permintaan pemilik produk 2027-01-01: draft halaman Catat Serial dan draft Country Lock disatukan di aplikasi desktop; di web draft pindah ke IndexedDB, tidak dihapus saat keluar, dan hanya tampil bagi akun yang mencatatnya.

1. **Aplikasi desktop:** halaman Catat Serial (`/serial/new`), tab Draft Serial, dan dialog Catat di Country Lock memakai satu draft yang sama milik komputer itu. Semua akun di komputer itu melihat baris yang sama, dengan nama pencatat pada baris milik akun lain. Pemiliknya tetap satu (`useDraftRows`).
2. **Peramban:** draft tersimpan di IndexedDB per akun. Keluar tidak menghapusnya. Akun lain yang masuk di peramban yang sama tidak melihatnya; begitu akun pencatatnya masuk lagi, draftnya tampil kembali.
3. Draft lama di `localStorage` dipindahkan sekali saat halaman dibuka oleh akun pemiliknya: di peramban ke IndexedDB, di aplikasi desktop ditambahkan ke draft bersama dengan akun itu sebagai pencatat (serial yang sudah ada tidak digandakan). Data lama baru dihapus sesudah pemindahan tersimpan.
4. Bila IndexedDB tidak tersedia, `localStorage` dipakai seperti semula. Suntingan terakhir tidak boleh hilang saat tab ditutup atau dimuat ulang.
5. Draft yang tertinggal berarti data serialnya tetap tersimpan di peramban itu sesudah keluar. Penyembunyian per akun hanya di tampilan, bukan pengaman terhadap orang yang membuka data peramban di komputer yang sama. Draft tidak memuat bukti pencatat maupun sesi.
6. Foto bukti yang belum disimpan tetap dibuang server sesudah 7 hari, jadi draft yang lebih lama meminta fotonya diunggah lagi, seperti sekarang.
7. Draft Catat Riwayat Gudang tidak berubah.

## Data dan kompatibilitas

- Tanpa migrasi basis data. Rute lama menerima satu isian opsional baru; klien lama tetap berjalan.
- Draft desktop lama tanpa pencatat memakai izin penyimpan.
- Server harus dirilis lebih dulu daripada tampilan desktop.

## Rincian yang diputuskan saat pengerjaan (2027-01-01)

1. Antrean hasil inject susulan di desktop menyimpan bukti pencatat di `localStorage` komputer itu. Diterima karena hanya jalur desktop yang menulisnya dan tingkat kepercayaannya sama dengan draft SQLite di komputer yang sama.
2. Saat offline, pencatat hanya dikenali sampai 12 jam sejak terakhir tersambung (masa simpan data akun). Sesudah itu baris baru tidak punya pencatat.
3. Membuka `/serial/new` di aplikasi desktop menyalakan runtime Country Lock, karena pemilik draft bersama ada di sana.
4. SN 2 yang dipakai unit hidup tetap ditolak walau SN 1 milik catatan terhapus.
5. Serial yang berulang dalam satu berkas impor dengan tanggal berbeda dibawa semua (terbaru dulu): kemunculan berikutnya hanya masuk riwayat. Tanggal sama = ditahan di halaman impor sampai diperbaiki atau diabaikan (diubah 2027-01-01, disetujui pemilik produk, alasan dan rincian di spek `2027-01-01-serial-impor-form-design.md`).
6. Rute lama `serials.reportNew` tidak dipakai tampilan dan tidak ikut aturan baru.
7. Urutan tanggal kejadian lalu urutan pencatatan berlaku di riwayat serial (`serials.history`, `serials.get`, log aktivitas serial). Halaman publik, linimasa laporan, durasi, dan hasil QC terbaru tetap menurut urutan pencatatan. "Terakhir dicatat" pada pencarian serial mengabaikan baris yang hanya masuk riwayat.
8. Pratinjau impor hanya menilai nasib baris (baru, pindah, riwayat, dilewati, pilih BU). Aturan Item dan Barang Masuk baru dinilai server saat simpan dan tampil di hasil per baris. Serial yang berulang dihitung tepat hanya di dalam satu kiriman 200 baris; keputusan saat simpan tetap benar.
9. Baris yang hanya masuk riwayat menolak foto bukti dan Form QC, dan BU-nya mendapat hak baca serta ikut dihitung untuk izin hapus, sama seperti BU lain di "Pernah di".
10. Laporan Tidak lolos berisi beberapa pencatat yang ditolak server karena hak BU dipecah per pencatat dan dikirim lagi, supaya hanya baris tanpa hak yang gagal. Kiriman normal tetap satu laporan per BU.
11. Kiriman ulang laporan yang cocok tetap dijawab berhasil walau bukti pencatatnya sudah tidak berlaku. Bila penyimpan tidak boleh membaca BU itu, jawabannya (juga pada kiriman pertama) hanya nomor laporan dan isi yang ia kirim sendiri.
12. Halaman impor meminta pratinjau untuk semua baris. Ketidakcocokan dengan Barang Masuk hanya menolak baris yang akan membuat atau mengubah catatan; baris yang hanya masuk riwayat tetap diterima.
13. Bila halaman Catat ditinggalkan saat simpan berjalan, jawaban server diterapkan ke draft yang sedang tersimpan: baris dibuang hanya bila isinya sama dengan yang terkirim; baris yang sudah diubah tetap ada sebagai baris baru. Selama kirimannya belum dijawab, baris itu terkunci di halaman Catat yang dibuka lagi (tidak bisa diubah, dihapus, diberi foto, atau dikirim ulang) dan di daftar draft Country Lock, dengan keterangan "Sedang dikirim"; kuncinya lepas saat dijawab, gagal, atau halaman dimuat ulang. Batasnya: penanda ini berlaku per tab. Dua tab yang membuka draft yang sama tetap saling menimpa seperti sebelumnya, dan tab yang ditutup sebelum jawaban tiba tidak meninggalkan penanda.

## Keputusan lama yang berubah

- Soft delete 2026-11-20 §5 butir 5: serial yang dicatat ulang sesudah dihapus tidak lagi menjadi catatan baru, kecuali keadaan bagian 2 butir 6.
- Serial unik se-sistem 2026-11-18 §1 butir 4: BU yang pernah ditinggalkan boleh dimasuki lagi.
- Perbaikan 2026-12-25 dan revisi 2026-12-26: Catat Baru menolak serial yang sudah tercatat hanya bila BU-nya sama. Untuk impor, keputusan 2026-12-28 (serial tercatat ditolak) dan larangan mengimpor Tipe wajib foto atau ber-Form QC (revisi 2026-12-26 bagian 7) diganti bagian 4.
- Hasil inject susulan 2026-12-31 bagian B butir 5 dan 8.
- Catat Serial Number bersama 2026-11-18 keputusan 6: draft peramban tidak lagi dibuang saat keluar, dan halaman Catat Serial di aplikasi desktop memakai draft bersama (bagian 6).

Butir-butir itu diubah di dokumennya masing-masing saat pengerjaan.

## Pengujian

- Izin: A dan B dengan hak BU berbeda; bukti palsu, kedaluwarsa, akun nonaktif, hak dicabut, pencatat hilang; bukti ditolak sebagai sesi.
- Menghidupkan: riwayat utuh, status, unit dua nomor, nomor dipakai unit lain, dua kiriman serentak, kiriman ulang.
- Pindah BU: A ke B ke A, Lolos dan Tidak lolos, laporan aktif, dua BU mencatat serentak.
- Impor: tiga berkas BU berbeda dalam semua urutan impor menghasilkan BU saat ini dan riwayat yang sama; impor ulang; tanggal sama; serial Rusak.
- Draft: akun A keluar, B masuk (kosong), A masuk lagi (utuh); pindahan dari `localStorage`; IndexedDB tidak tersedia; tutup tab segera sesudah menyunting; satu draft di desktop dari ketiga tempat.
- Halaman publik dan `.qcsn` tidak memuat penyimpan maupun bukti.
