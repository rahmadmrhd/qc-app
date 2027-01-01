# Perbaikan umum, Form QC, Serial Number, Item, BU, dan Dashboard (2026-12-25)

Semua butir di bawah diminta pemilik produk pada 2026-12-25. Butir bertanda **(rancangan)** adalah rincian yang diputuskan
saat implementasi karena permintaan tidak menyebutnya; boleh diubah pemilik.

## 1. Umum

1. Toast tampil di tengah atas, bukan kanan atas, karena menutupi tombol aksi di pojok kanan.
2. Menu akun memuat "Tentang aplikasi": nama, versi server dan desktop, pembuat (Rahmad Maulana), dan alamat server.
3. "Keluar" berwarna merah, dipisah garis, dan selalu meminta konfirmasi.
4. Tombol Impor di daftar Barang Masuk berwarna primary (satu-satunya aksi halaman itu).

## 2. Form QC

1. Isian Teks panjang memakai editor Markdown/Tiptap; jawaban tetap teks maks. 2.000 karakter. Jawaban lama berupa teks
   polos tetap tampil dengan baris barunya. PDF mencetaknya sebagai teks polos.
2. Tabel Isian di halaman detail (desktop) membungkus teks, tanpa gulir ke samping. Di ponsel berupa kartu: jenis dan
   wajib menjadi lencana, isian di bawah section menjorok.
3. Tab Pratinjau menampilkan form seperti saat diisi; jawabannya tidak disimpan.
4. Tab Versi membandingkan dua versi menurut `key` isian dan dapat mengembalikan versi lama. Mengembalikan = menyimpan
   isian lama sebagai versi BARU lewat `qcForms.save` (`qcform: edit`), jadi hasil lama tetap merujuk versinya. Rute baca
   `qcForms.versions` (`qcform: view`, 20 per halaman).

## 3. Hasil QC dan PDF

1. Nama pemeriksa adalah data internal: dibuang dari DTO publik, halaman publik, dan PDF. Versi form juga dibuang dari
   halaman publik dan PDF (di dalam aplikasi tetap tampil). Keterangan "Data terbatas..." di halaman publik dihapus.
   Membatalkan butir spek 2026-12-17 yang mencantumkan `actorName`, `version`, dan "versi N" pada judul PDF.
2. PDF berkop: logo BU pemegang serial saat hasil dicatat, judul form, lalu isian. BU tanpa logo, atau logo di atas
   16 juta piksel (pagar memori server), = judul saja.
3. Teks label dan jawaban memakai warna teks utama di detail Serial, dialog hasil, dan halaman publik.
4. Status PDF, tautan publik, Cetak, dan Unduh berada di atas hasil; tombolnya juga tetap ada di aksi utama halaman.
5. Dialog Hasil QC dilebarkan.
6. Daftar Serial menampilkan lencana "PDF diproses", "PDF siap", atau "PDF gagal" untuk hasil terbaru
   (`SerialSummaryDto.qcPdf`), dan aksi massal Cetak/Unduh PDF.
7. (rancangan) Aksi massal menghasilkan SATU PDF gabungan yang dirangkai di peramban; PDF yang gagal diambil dilewati dan
   disebutkan. Tersedia juga bagi pembaca (`serial: view`). Paling banyak 50 PDF sekaligus
   karena semuanya ditahan di memori peramban; peramban yang tak dapat mencetak langsung mengunduh berkasnya.
8. Diketahui: PDF yang dibuat sebelum perubahan ini tetap memuat nama pemeriksa dan versi sampai dibuat ulang.
9. (2026-12-26, keputusan pemilik produk) Cap foto bukti juga tanpa nama, lebih besar agar terbaca saat dicetak, dan
   memuat QR ke halaman publik hasil QC. Aksi "Perbarui cap foto" membuat foto baru ber-SN, merk, tipe, BU,
   dan lokasi terbaru (mis. sesudah salah tipe diperbaiki); foto lama tetap tersimpan sebagai riwayat. Rinciannya di spek bukti foto 2026-11-16 §5.3a.
10. (2026-12-26, ditegaskan pemilik produk) Versi form tidak tampil di PDF dan halaman publik; di dalam aplikasi tetap.

## 4. Business Unit dan QR Manual Book

1. BU punya logo (`business_units.logo_file_id`).
2. Logo QR Manual Book diambil dari BU preset, bukan dari pustaka logo. Pustaka logo dihapus dari antarmuka; rute
   `qrcodes.saveLogoLibrary` berstatus deprecated.
3. (rancangan) Server mengisi logo saat konfigurasi disimpan. Mengganti logo BU tidak otomatis melahirkan versi Manual
   Book baru. BU tanpa logo = logo yang tersimpan dipertahankan.
4. (2026-12-26, keputusan pemilik produk) Logo dari pustaka lama dipindah otomatis ke BU, sekali, lewat migrasi
   `20261226090000_bu_logo_dari_pustaka.sql`: logo yang dipakai semua konfigurasi QR BU itu, atau logo awal preset bila
   belum ada konfigurasi. Bila konfigurasinya berlogo berbeda-beda (atau ada yang tanpa logo), logo BU dibiarkan kosong
   dan dipilih sendiri; logo tiap konfigurasi tetap berlaku. Berkasnya sama persis, jadi konfigurasi
   tidak perlu disimpan atau diekspor ulang. BU yang sudah berlogo tidak disentuh.

## 5. Item

1. Cubit dua jari pada foto instruksi stiker memperbesar foto, bukan halaman.
2. Instruksi stiker dapat memuat stiker atau jenis stiker yang dibutuhkan tanpa foto (`item_sticker_needs`,
   maks. 50). Stiker itu diperlakukan sama dengan penanda foto: dihitung sebagai "punya instruksi", ikut katalog desktop, dan
   ikut menjadi stiker bawaan (memotong stok) di Catat Serial Number.

## 6. Dashboard

1. Halaman publik dashboard memuat tombol Masuk.
2. Grup baru Barang Masuk, menurut hak `arrival: view` per BU; hanya kedatangan yang selesai diimpor.

## 7. Catat Serial Number

1. Mode "Catat Baru" (bawaan) menolak serial yang sudah tercatat **di BU baris**; serial di BU lain diterima dan pindah ke BU baris, serial terhapus dihidupkan (diubah 2027-01-01, disetujui pemilik produk; alasan: serial yang kembali ke BU lama tidak boleh buntu; spek `2027-01-01-serial-pencatat-dan-catat-ulang-design.md` §2-3). "Cek Ulang" mengizinkan serial yang sudah tercatat. Tiap mode punya deskripsi.
   Server ikut menegakkan bila klien mengirim modenya; kiriman ulang yang sama tetap berhasil.
2. Baris yang berbeda dari isian default diberi lencana peringatan.
3. Impor dari Excel atau tautan Google Spreadsheet: berkas per bulan (tab = tanggal), berkas per tahun (tab = bulan), atau
   satu kolom tanggal. Impor kini di halaman sendiri dan menyimpan langsung; serial yang sudah tercatat mengikuti tanggal catat (lebih baru = pindah BU, lebih lama = hanya riwayat; diubah 2027-01-01, disetujui pemilik produk; alasan: serial yang kembali ke BU lama tidak boleh buntu; spek `2027-01-01-serial-pencatat-dan-catat-ulang-design.md` §4).
4. (rancangan) Tautan Google diambil server TANPA kredensial service account, jadi spreadsheet harus dibagikan ke siapa
   saja yang punya link. Dengan kredensial, pengguna dapat membaca berkas milik server yang bukan haknya.
5. (rancangan) Mode draf web disimpan di `localStorage` `qc.serial.mode:<email>`; impor Excel/Spreadsheet kini halaman `/serial/import` tanpa `?import=1` (keputusan pemilik 2026-12-26).
   impor. Baris hasil impor tidak membawa stiker (`stickers: []`) agar data lama tidak memotong stok.
6. (rancangan) Pada berkas per bulan, tab menentukan tanggal; kolom tanggal hanya dipakai menolak baris yang bulan atau
   tahunnya bertentangan. Tipe dicocokkan lewat nama tipe atau label, selain itu
   wajib dipilih tangan (atau tombol eksplisit "Pakai Item Default") sebelum baris dapat ditambahkan. Tab yang menyebut bulan
   atau tahun lain dari isian tidak dapat dicentang.
7. (rancangan) Di aplikasi desktop (Country Lock) mode selalu mulai dari Catat Baru tiap dialog dibuka; serial hasil inject yang
   sudah tercatat tidak dibuang, hanya ditahan sampai mode diganti ke Cek Ulang.
