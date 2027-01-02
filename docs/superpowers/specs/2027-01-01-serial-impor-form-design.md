# Rancangan halaman Impor Serial Number (`/serial/import`)

Tanggal: 2027-01-01. Status: disetujui pemilik produk 2027-01-01 (mockup v4 dan spek). Rencana: `docs/superpowers/plans/2027-01-01-serial-impor-form.md`.

Mengubah §7 spek `2026-12-26-revisi-ui-qc-dashboard-login-serial-design.md`. Aturan tanggal, pindah BU, dan pencatat di spek `2027-01-01-serial-pencatat-dan-catat-ulang-design.md` tetap; bagian 4 butir 11 (tanpa tombol buang baris) dan bagian 5 butir 5 (ganda tanggal sama dilewati) diubah oleh spek ini.

## 1. Tujuan

Halaman disamakan dengan Impor Barang Masuk (kartu, lencana, pemeriksaan tipe), isi berkas bisa dilihat dan diperbaiki di tempat, dan Simpan tidak bisa ditekan sebelum semua masalah diputuskan.

## 2. Langkah 1: "File dan kolom"

- Pemilih sumber dan isian susunan berkas tetap.
- **Tabel seperti spreadsheet** (`@revolist/react-datagrid`):
  - menampilkan **semua** baris dengan nomor baris Excel; baris tidak bisa ditambah atau dihapus;
  - sel bisa diedit dan menerima tempelan banyak sel;
  - sel bermasalah berwarna, dengan alasan di kolom "Pemeriksaan";
  - pemilih peran kolom ada di header tabel (menggantikan `ColumnMapping` di halaman ini saja) dan berlaku untuk semua tab menurut judul kolom;
  - judul `SN`, `SN 1`, `SN1`, dan `No SN 1` ditebak sebagai Serial Number, `SN 2` sebagai SN 2 (keputusan pemilik produk 2027-01-02: sebelumnya `SN 1` harus dipilih manual);
  - filter "Hanya bermasalah".
- **Tab berkas di bawah tabel:** ganti tampilan per tab, centang ikut diimpor, hari atau bulan tab, jumlah baris dan jumlah masalah.
- Edit hanya mengubah data yang diimpor, bukan berkas asli. Edit disimpan menurut tab, nomor baris Excel, dan kolom asli. Mengedit sel membuang nilai angka mentah sel itu, sehingga teks baru yang dipakai.
- **Angka:** sel angka Excel dan Google Spreadsheet dibaca dari **nilai mentahnya**, bukan tampilan sel, dan tabel menampilkan angka lengkap (permintaan pemilik produk 2027-01-01; pembacaan ini sudah dilakukan `resolveNumericMeta`). Yang tetap ditahan: teks notasi ilmiah yang memang tersimpan di berkas (mis. CSV berisi `4.50E+11`, digitnya sudah hilang) dan angka di atas 15 digit (Excel hanya menyimpan 15 digit).
- `-` dan `N/A` dianggap kosong di SN 1 dan SN 2.
- **Tanggal** angka Excel tampil sebagai `YYYY-MM-DD` di kolom berperan Tanggal uji, dan di kolom Abaikan yang selnya berformat tanggal, agar salin-tempel tidak menukar hari dan bulan. Kolom lain (Catatan, Tipe, Sample) menampilkan teks yang disimpan. Baris baru tampil sebagai " / " di sel serial dan sebagai spasi di sel lain (editor satu baris akan membuangnya).
- **Tempelan selalu dibaca sebagai teks**, bukan HTML, karena pengurai HTML library menjalankan skrip dari halaman asal salinan.

Masalah di Langkah 1: notasi ilmiah, angka di atas 15 digit, dua nomor dalam satu sel, nomor tidak sah, tanggal tidak sah, catatan terlalu panjang, serial ganda (SN 1 dan tanggal sama). Baris tanpa SN 1 dan SN 2 dilewati dan tidak menahan.

"Dua nomor dalam satu sel" = sel SN berisi `/`, `;`, atau baris baru. Bila tanda itu memang bagian serial, pilih "Pakai apa adanya" (kecuali baris baru, yang wajib diperbaiki). **Lanjut ditahan** sampai tiap baris bermasalah diperbaiki atau diabaikan. Cek nomor di Langkah 1 hanya untuk SN 1 (atau SN 2 bila SN 1 kosong); SN 2 yang berdampingan dinilai di Langkah 2, sesudah tipe diketahui, dan hanya bila dipakai.

## 3. Langkah 2: "Data default dan tipe"

Urutan kartu: **Data default** (isian sekarang, termasuk stiker per tipe), **Pemeriksaan tipe**, **Hasil per serial**.

### 3.1 Pemeriksaan tipe

Tabel di desktop, kartu di ponsel: tipe di file, jumlah serial, tipe di sistem, status, aksi.

| Status | Aksi | Menahan Simpan |
|---|---|---|
| Cocok | tidak ada | tidak |
| Beda penulisan | Samakan nama | tidak |
| Dipetakan | Lepas | tidak |
| Belum ada | saran, Pilih tipe yang ada, Buat tipe, Abaikan | ya |
| Ada di beberapa merk | saran per merk, Pilih tipe yang ada, Abaikan | ya |

- "Samakan nama" mengubah nama tipe di seluruh sistem, jadi pakai dialog konfirmasi. Hanya bagi `item: edit` pada semua BU item; selain itu tombol nonaktif dengan alasan.
- "Buat tipe" membuka `ItemFormDialog` dengan aturan `serialItemCreateAccess`, **nama tipe dari file sudah terisi** di field Tipe. Tanpa hak, tombol nonaktif dengan alasan.
- Tabel, saran, dan dialognya **komponen yang sama dengan Barang Masuk** (`web/src/modules/item/components/type-check.tsx`): "Pilih tipe yang ada" membuka dialog berisi field "Tipe di sistem" dan "Saran tipe mirip". Keputusan pemilik produk 2027-01-02; alasan: tampilan dan cara kerja kedua form harus sama. Menggantikan field sebaris dan "Buat tipe" tanpa nama terisi.
- Memilih saran atau menautkan tipe tidak menggeser posisi gulir: tabel tetap terpasang selama data baru dimuat (berlaku juga di Barang Masuk; permintaan pemilik produk 2027-01-02).
- Pemetaan hanya berlaku selama impor itu, tidak disimpan.

### 3.2 Nomor seri menurut jumlah serial per unit

Dihitung sesudah tipe diketahui. Ganti tipe = hitung ulang.

| Kasus | Perlakuan |
|---|---|
| Tipe 1 serial, SN 1 dan SN 2 terisi | Pakai SN 1. SN 2 dicoret, "SN 2 diabaikan": tidak dikirim saat simpan, tidak ikut cek format atau ganda, hanya dicek apakah sudah tercatat |
| Tipe 1 serial, hanya SN 2 terisi | Pakai SN 2, "Dipakai dari SN 2" |
| Tipe 2 serial, salah satu kosong atau keduanya sama | Ditahan: isi atau Abaikan. Kecuali `importPreview` menjawab `skip` (sudah tercatat): dilewati, tidak menahan |
| Tipe 1 serial, SN 1 berbentuk MAC (12 heksadesimal yang memuat huruf A-F atau ditulis dengan pemisah MAC) dan SN 2 terisi bukan MAC | Ditahan: Tukar, Pakai apa adanya, atau Abaikan |
| SN 2 yang diabaikan sudah tercatat sebagai serial | Ditahan: Tetap simpan atau Abaikan (unitnya bisa tercatat dua kali) |

Serial ganda diperiksa ulang atas **nomor final** (SN 2 yang diabaikan tidak ikut). Penahan "SN 2 kosong" dinilai **sesudah** pratinjau, jadi baris itu tetap dikirim ke pratinjau dengan nomor yang ada.

### 3.3 Keputusan dan Abaikan

- **Simpan ditahan** selama ada tipe atau serial yang belum diputuskan (keputusan pemilik produk 2027-01-01; alasan: mencegah klik Simpan tanpa memeriksa hasil). Teks penahan menyebut jumlahnya.
- **Abaikan** = baris tidak disimpan. Bisa per serial, per tipe (semua barisnya), dan per jenis masalah (mis. "Abaikan 12: SN 2 kosong"). Selalu bisa dibatalkan. Tidak ada "Abaikan semua".
- Per jenis masalah juga ada "Tukar N", "Pakai apa adanya N", dan "Tetap simpan N", agar satu kesalahan kolom di ratusan baris tidak perlu diputuskan satu per satu.
- Setiap keputusan **menampilkan hasilnya**: SN 2 yang diketik tampil di bawah SN 1; "Ubah" membuka lagi isian berisi nilainya; lencana menyebut keputusannya ("SN 2 diisi", "Ditukar", "Tetap di RTL", "Pindah ke DST"). Jangan hanya "Sudah diputuskan".
- SN 2 ketikan yang tidak sah, sama dengan SN 1, atau ganda tetap menahan.
- Mengedit baris atau mengganti tipe menghapus keputusan dan status abaikan baris itu.
- Mengganti peran kolom membatalkan "Pakai apa adanya" pada baris yang SN 1 atau SN 2-nya berubah. "Abaikan" hanya batal bila nomor pengenal baris berubah (SN 1, atau SN 2 bila SN 1 kosong), jadi memetakan SN 2 tidak menghidupkan lagi baris yang diabaikan.
- Bila Abaikan batal sendiri (sel disunting atau ditempel, peran kolom diganti), muncul toast "N baris tidak lagi diabaikan" (keputusan pemilik produk 2027-01-02: jangan hilang diam-diam).
- Tanggal sama di BU lain: pilihan per serial dan pilihan untuk semua tetap ada. Memperbaiki satu baris tidak menghapus pilihan baris lain; hanya pilihan untuk semua yang direset.

- Baris yang ditolak pratinjau (laporan rusak terbuka, serial Rusak, dan sejenisnya) atau tidak cocok dengan Barang Masuk juga menahan; satu-satunya aksi: Abaikan.
- Baris tanpa tipe saat Tipe default kosong tampil sebagai "(tanpa tipe)" di Pemeriksaan tipe dan menahan sampai dipilih atau diabaikan.

### 3.4 Hasil per serial

100 baris per muat, yang perlu keputusan paling atas. Sesudah Simpan: tersimpan, diabaikan, ditolak server, dan belum terkirim dihitung terpisah; "Coba lagi" dan "Impor berkas lain" tetap.

Urutan hitung: nilai berkas + edit → tipe → nomor final → serial ganda → `serials.importPreview`.

## 4. Isian tidak boleh hilang

Edit sel, Abaikan, dan keputusan bertahan saat pindah Langkah 1 dan 2. Semuanya dijaga `useUnsavedChanges` dan `leaveBlocker`. Ganti file atau ubah centang header yang membuang edit meminta konfirmasi.

## 5. Server

Satu rute baca baru `serials.typeCheck` (POST, `serial: edit`):

- masukan: maks. 200 teks tipe per permintaan;
- cakupan: Item aktif pada BU ber-`serial: edit` milik pengguna (sama dengan pencocokan sekarang), lintas merk;
- keluaran per tipe: status (`match`, `warn`, `multi`, `missing`), item cocok atau maks. 5 saran (`itemId`, nama, `serialCount`), dan `canRename`;
- kecocokan lewat `normalizeModelKey` atas tipe, "Merk Tipe", dan nama lain (`warn` hanya untuk tipe yang penulisannya beda; lewat "Merk Tipe" atau nama lain = `match`); fungsi saran di `arrival/resolve.ts` dipakai bersama, tidak disalin.

Alasan rute baru: `arrivals.checkSkus` butuh `arrival: edit` dan satu Brand.

Cek "SN 2 yang diabaikan sudah tercatat" memakai `serials.importPreview` yang ada, dalam permintaan terpisah (agar tidak memengaruhi penilaian baris lain): hasil selain `create` dan `revive` = sudah tercatat. Nomornya dibuat unik dulu, karena kemunculan kedua dalam satu kiriman terbaca `skip`. Cek ini dapat menggandakan jumlah permintaan pratinjau. Tanpa perubahan server.

## 6. Library tabel (hasil uji 2027-01-01)

| Library | Hasil |
|---|---|
| `react-datasheet-grid` 4.11.6 | **Gagal.** Dependensinya (`react-resize-detector` 7) mengimpor `findDOMNode` yang sudah dihapus di React 19 |
| `@revolist/react-datagrid` 4.35.0 (MIT) | **Dipakai.** Lihat angka di bawah |
| Handsontable | Tidak diuji: lisensi berbayar |
| Glide Data Grid | Tidak diuji: belum mendukung React 19 |

Uji RevoGrid (elemen inti, di browser headless dengan CSP tanpa `unsafe-eval`): 10.000 baris tampil dalam sekitar 2,6 detik termasuk unduh dari CDN, 56 sel di DOM (virtualisasi), warna per sel, `select` di header, tempel 2x2, dan saring baris berjalan, tanpa pelanggaran CSP. Ukuran gabungan 119 KB gzip, potongan terbesar 26 KB (anggaran 600 KB).

**Belum diuji, wajib di awal implementasi:** pembungkus React 19 di build Vite, sentuhan dan edit di ponsel nyata, edit dan tempel saat filter "Hanya bermasalah" aktif (tempelan tidak boleh mengenai baris tersembunyi), desktop (`app://`), dan pembaca layar serta keyboard. Bila gagal, tanyakan pemilik produk.

Library dimuat malas dan dikeluarkan dari pra-cache PWA, seperti SheetJS.

## 7. Tidak termasuk

Undo dan redo di tabel (fitur berbayar RevoGrid), tambah atau hapus baris, unduh kembali berkas yang sudah diedit, dan perubahan pada Impor Barang Masuk (kecuali komponen "Pemeriksaan tipe" bersama dan posisi gulir di 3.1).

## 8. Tes

`sheet-import` (pemisahan nilai mentah, SN 1 kosong, `N/A`), aturan nomor per jumlah serial, penahan Lanjut dan Simpan, `import-save`, `import-verify`, `import-page` (tabel digantikan tiruan), rute `serials.typeCheck` (izin, cakupan BU, beberapa merk, `canRename`), potret kontrak. Fragmen changelog `server` dan `desktop`, butir impor di `CLAUDE.md`, dan `docs/e2e-checklist.md` diperbarui bersama kodenya.
