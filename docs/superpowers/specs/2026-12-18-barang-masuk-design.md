# Barang Masuk (import kedatangan) sebagai gerbang tipe Serial Number

Tanggal: 2026-12-18. Status: disetujui pemilik produk; direvisi 2026-12-18 setelah review akhir (keputusan 2, 15-18).

## 1. Maksud dan alasan

Saat QC mencatat atau melaporkan Serial Number, kadang tipe (Item) yang dipilih salah. Fitur ini menambahkan
daftar rujukan "serial ini adalah tipe ini" yang diambil dari file kedatangan barang (dari vendor atau
distributor). Saat serial dicatat, sistem mencocokkan tipe yang dipilih dengan rujukan itu. Bila berbeda, simpan
ditolak dengan pesan jelas dan user diminta mengecek ulang. Bila serial tidak ada di rujukan mana pun, simpan
tetap diizinkan.

Contoh file nyata: `BK91608 mac id ok.xls` (641 baris, 24 SKU, 183 karton, satu pesanan, satu customer).
`MAC_ID` berisi campuran MAC 12 heksadesimal, serial teks (`BP26060403945`, `AF26076356149`), dan serial sampai
22 karakter; `SKU_NO` membawa kode negara di akhir (`U-PoE-EU`, `POE-24-12W(EU)`, `POE-24-12W-G EU`) yang tidak
dipakai di nama tipe kita, serta akhiran varian yang tetap dipakai (`U7-PRO-XG-B`).

## 2. Tujuan, bukan tujuan, anti-tujuan

Tujuan:
- Menolak pencatatan serial yang tipenya bertentangan dengan rujukan kedatangan, dengan pesan yang jelas.
- Impor file dari banyak vendor dengan format kolom berbeda lewat pemilihan kolom oleh user.
- Menampilkan keterangan kedatangan pada halaman detail serial.

Bukan tujuan:
- Bukan monitoring stok. Tidak ada hitungan sisa barang, tidak ada pengurangan saat serial dicatat.
- Tidak mengubah tabel `serials` dan fitur serial yang ada (bagian ini berdiri sendiri; hanya ditambah
  pemeriksaan di empat jalur tulis dan satu bagian tampilan di detail serial).

Anti-tujuan (dianggap gagal walau secara teknis jalan):
- Serial yang belum ada di rujukan malah ditolak.
- Pengecekan bisa dilewati lewat jalur lain (API langsung, draf desktop Country Lock).
- Salah cocok antar tipe yang namanya mirip (`U-PoE`, `U-PoE+`, `U-PoE++`).

## 3. Keputusan pemilik (2026-12-18)

1. Pendekatan A: file dibaca di browser; server menyimpan baris hasil pemetaan; pengecekan dijaga server.
2. Pengecekan dipasang di empat jalur: Catat Serial (termasuk Cek ulang), Lapor Rusak (serial baru DAN serial terdaftar; keputusan pemilik 2026-12-20: serial terdaftar bertipe salah harus diperbaiki lewat Ubah data dulu), Catat Serial
   Gudang, dan Ubah data serial (hanya bila Item atau nomor serial berubah; keputusan pemilik 2026-12-18 setelah
   review akhir, menutup pertentangan dengan anti-tujuan di bagian 2).
3. Satu file kedatangan = satu entry Barang Masuk, membawa tanggal kedatangan, Brand, BU, dan catatan
   (editor Markdown/Tiptap).
4. Kolom file dipilih user lewat pratinjau 5 baris teratas: Serial, Tipe (SKU), Carton ID. Format vendor
   berbeda-beda.
5. Bila satu serial muncul di dua entry, entry paling baru menjadi rujukan; entry lama tetap tersimpan sebagai
   riwayat.
6. Berdiri sendiri, terpisah dari tabel dan fitur serial yang ada.
7. Detail serial menampilkan informasi kedatangan.
8. Halaman detail entry: daftar serial dikelompokkan dan diurutkan menurut tipe; serial yang sudah tercatat di
   modul Serial menjadi tautan ke detail pencatatannya.
9. Tanpa batas jumlah baris per entry.
10. SKU yang cocok setelah normalisasi tetapi penulisannya berbeda dari tipe di sistem = peringatan, impor tetap
    bisa disimpan, dengan tombol cepat "Samakan nama" (ubah nama tipe menjadi penulisan SKU).
11. SKU yang tidak ditemukan sebagai tipe = error, impor tidak bisa disimpan; tersedia satu tombol cepat "Buat
    tipe" per SKU. Tidak ada opsi melewati SKU. (Pemetaan SKU ke tipe lain ditambahkan oleh keputusan 15.)
12. Entry punya isian No PO (opsional, satu nilai per entry). Kolom PO di file (yang bisa berbeda per baris,
    mis. `CO1021215` dan `#RMA20260804` dalam satu file) tidak diimpor; No PO murni input manual user di
    kepala entry.
14. Kode negara di akhir SKU (mis. `-EU`) diabaikan dan dihilangkan sebelum pencocokan, tampilan, dan
    penyimpanan, karena nama tipe di perusahaan tidak memuat kode negara (aturan rinci di 5.3). Ini menggantikan
    anggapan awal bahwa `U-PoE-EU` dan `U-PoE` adalah dua tipe berbeda.
15. Jaring pengaman untuk format vendor yang berbeda-beda (pilihan B): SKU yang tidak cocok otomatis dapat
    dipetakan ke tipe yang sudah ada lewat "Pilih tipe yang ada" dengan saran tipe mirip. Pemetaan TIDAK
    disimpan di server (keputusan pemilik 2026-12-18 setelah review akhir, mengubah keputusan awal "diingat per
    Brand": penimpaan lintas BU dan pembajakan SKU yang cocok otomatis ditutup dengan tidak menyimpan apa pun):
    pemetaan hanya berlaku di sesi impor itu dan diulang pada impor berikutnya bila SKU tidak cocok. Tombol
    "Lepas" membatalkan pemetaan di sesi itu. Daftar kode negara cukup seperti di 5.3.
13. Pesan penolakan gerbang selalu menyebut tipe seharusnya, nomor entry, dan Carton ID, tanpa melihat BU entry.
16. Tanggal kedatangan di masa depan DIIZINKAN (keputusan pemilik 2026-12-18: daftar dapat dikirim duluan
    sebelum barang datang). Konsekuensi diterima: entry bertanggal ke depan menjadi rujukan gerbang sampai
    tanggalnya diubah atau entry dihapus.
17. Isi Serial 2 yang berupa penanda kosong (`-`, `--`, `N/A`, `NA`, `none`, `null`) dianggap kosong, bukan
    nomor serial (keputusan pemilik 2026-12-18). Serial 1 dan Serial 2 diproses sendiri-sendiri: masalah pada
    satu nomor tidak membuang nomor lainnya. Pelengkap (implementasi, dicatat 2026-12-18): tanda pisah panjang
    `—` dan `–` ikut dianggap kosong (`isEmptySerial2`, `shared/arrival.ts`).
17a. Sel angka panjang TIDAK ditolak (keputusan pemilik 2026-12-18; menggantikan versi awal butir ini yang
    menolak angka >= 16 digit). Alasan: Excel menyimpan nilai aslinya walau tampil sebagai notasi ilmiah
    (mis. `1,24097E+11` padahal isinya `124097124897`). Pembaca file memakai NILAI MENTAH sel (`cell.v`) sebagai
    teks, bukan teks tampilan, bila tampilannya notasi ilmiah. Bila tetap berisiko, yaitu angka bulat >= 1e15
    (di atas ketelitian 15 digit Excel, digit belakang mungkin sudah berubah) atau teks CSV yang sudah berbentuk
    notasi ilmiah (digit sudah hilang, dipakai apa adanya), pengguna diberi PERINGATAN sebelum menyimpan
    (jumlah sel, kolom, contoh). Peringatan hanya untuk kolom bertugas Serial, Serial 2, Carton ID, atau SKU
    dan TIDAK memblokir Lanjut atau Simpan. Penghapusan akhiran desimal nol (`5.0` menjadi `5`) tidak berlaku
    untuk kolom SKU. Penegasan setelah review (2026-12-19): nilai mentah dipakai hanya bila TEKS TAMPILAN
    berbentuk notasi ilmiah bertanda (`E+nn`/`E-nn`), apa pun format selnya; selain itu teks tampilan dipakai
    apa adanya (nol di depan, awalan, format kustom tetap utuh). Notasi tanpa tanda (`12E34`, MAC `18E829041235`)
    bukan notasi ilmiah. Berkas berekstensi `.xls`/`.xlsx` yang isinya HTML atau TSV dibaca seperti CSV
    (teks asli tak diubah menjadi angka). Peringatan memuat jumlah sel, kolom, dan maks. 3 contoh, tampil di
    langkah 1 dan di atas formulir langkah 2. Pemilik produk menyetujui perluasan `.xls` HTML/TSV dan
    memutuskan TIDAK ada batas jumlah kolom (2026-12-19; sama seperti baris, tanpa batasan).
18. Kartu Kedatangan di detail serial tetap tampil penuh (No PO, label BU, entry lain) bagi siapa pun yang boleh
    membaca serial (keputusan pemilik 2026-12-18; tidak dibatasi hak `arrival: view`).

## 4. Pendekatan yang dipertimbangkan

- A (dipilih): parsing di browser, server menyimpan baris rapi dan menegakkan pengecekan. Konsisten dengan impor
  `.qcsn` yang sudah ada; server tidak mem-parsing file luar.
- B: unggah file, server mem-parsing dan membuat pratinjau. Ditolak: butuh endpoint unggah, penyimpanan
  sementara, dan library spreadsheet di server; hasil sama dengan A, beban lebih besar.
- C: hanya peringatan di layar. Ditolak: tidak menjadi gerbang; bisa dilewati lewat API dan draf desktop.

## 5. Rancangan

### 5.1 Data (modul `arrival`, migrasi expand-only baru)

- `arrival_entries`: id (ULID), nomor entry, `arrived_on` (tanggal WIB), `po_number` (No PO, teks bebas
  opsional, maks. 100 karakter; keputusan pemilik 2026-12-18), `brand_id`, `bu_id`, `note` (Markdown,
  maks. 5.000 karakter), `file_name` (nama berkas asal, hanya keterangan), `row_count`, `created_at`,
  `created_by`, `updated_at`, soft delete (`deleted_at`, `deleted_by`) mengikuti pola model lain.
- `arrival_rows`: id, `entry_id`, `serial` (ternormalisasi), `sku` (SKU dari file setelah kode negara dibuang, lihat 5.3; teks mentah tidak disimpan), `item_id` (hasil
  pemetaan SKU ke Item), `carton_id`, `seq` (urutan di file). Indeks pada `serial` untuk pengecekan, pada
  `(entry_id, item_id)` untuk pengelompokan.
- Rujukan sebuah serial = baris `arrival_rows` hidup dengan entry hidup paling baru (urut `arrived_on`, lalu
  `created_at`, lalu id). Entry lama tidak dihapus.
- Satu entry tidak boleh memuat serial yang sama dua kali. Baris ganda dalam file dilewati (yang pertama dipakai)
  dan jumlahnya ditampilkan di pratinjau; impor tidak diblokir (keputusan pembangun, belum dikonfirmasi).
- Pemetaan SKU manual (jaring pengaman untuk format vendor yang berbeda-beda) TIDAK disimpan: klien
  membawanya sebagai `skuMap: [{ sku, itemId }]` (maks. 500 pasang) pada `arrivals.checkSkus` dan
  `arrivals.importRows`. Tabel `arrival_sku_map` dan rute `mapSku`/`unmapSku` tidak ada (keputusan pemilik
  2026-12-18). Hanya SKU yang tidak cocok otomatis yang dipetakan manual; cocok otomatis selalu menang atas
  `skuMap`.
- Server MENENTUKAN `item_id` sendiri saat impor disimpan (urutan di 5.3), tidak mempercayai `item_id` kiriman
  klien; satu-satunya masukan klien tentang tipe adalah pilihan `item_id` pemetaan manual, yang diperiksa ulang
  (Item hidup, milik Brand dan BU entry). Impor ditolak seluruhnya bila ada SKU yang tidak terselesaikan.
- Serial diproses dengan `normalizeSerial`; baris yang ditolak
  normalisasi (kosong, karakter kontrol, terlalu panjang) dilaporkan di pratinjau dan dilewati.
- Serial berpasangan: pilihan kolom boleh menambah "Serial 2" (opsional). Tiap nomor disimpan sebagai baris
  sendiri dengan `item_id` dan Carton ID yang sama; gerbang memeriksa tiap nomor sendiri-sendiri terhadap Item
  yang dipilih pencatat.
- Tanpa batas jumlah baris per entry (keputusan pemilik 2026-12-18). Pengiriman dalam potongan hanyalah cara
  angkut karena JSON server dibatasi 2 MB per permintaan, bukan batas isi; entry baru aktif setelah semua
  potongan masuk. Daftar serial di halaman detail dimuat bertahap (paginasi tampilan, bukan batas data).
- Tabel `serials` tidak diubah.

### 5.2 Alur impor (web)

1. Pilih file `.xls`, `.xlsx`, atau `.csv`; dibaca di browser (library dimuat malas, di luar potongan utama).
2. Pratinjau 5 baris pertama, user memilih kolom Serial, Tipe (SKU), dan Carton ID. Baris pertama dianggap
   header; kolom bernama mirip ditebak sebagai saran awal, tetap dipilih user.
3. Kepala entry: tanggal kedatangan, No PO (opsional), Brand, BU, catatan (`WysiwygEditor` mode `note`, seperti catatan Serah
   Terima).
4. Pemeriksaan SKU (dihitung server lewat `arrivals.checkSkus`, resolver yang sama dengan saat menyimpan; keputusan implementasi 2026-12-18 agar hasil layar tak bisa berbeda dari data tersimpan). Tiap SKU unik di file dicocokkan ke Item milik Brand dan BU entry (5.3) dan tampil di
   daftar hasil dengan tiga kemungkinan:
   - **Cocok** (penulisan sama persis): tanpa tanda.
   - **Peringatan**: cocok setelah normalisasi tetapi penulisan nama tipe di sistem berbeda dari SKU
     (contoh: SKU `USW-Pro-Max-16`, tipe di sistem `USW PRO MAX 16`). Impor tetap bisa disimpan. Ada tombol
     cepat "Samakan nama" yang mengubah nama tipe di sistem menjadi penulisan SKU (standar penulisan brand).
   - **Dipetakan**: SKU dipetakan manual di impor ini (tidak diingat untuk impor berikutnya);
     lencana "Dipetakan ke <tipe>" dengan tombol "Lepas" untuk membatalkan pemetaan yang salah.
   - **Error** ("Belum ada"): tidak ada tipe yang cocok dan tidak ada pemetaan. Impor TIDAK bisa disimpan
     sampai semua SKU berstatus cocok, peringatan, atau dipetakan. Tiap baris menawarkan tipe yang namanya
     mirip (paling atas) dan dua tombol cepat: "Pilih tipe yang ada" (satu klik pada saran, atau cari tipe
     lain milik Brand dan BU itu; pilihan hanya berlaku di impor ini) dan "Buat tipe" yang membuka dialog Tambah Item
     dengan Brand, BU, dan nama tipe terisi dari SKU. Begitu selesai, hasil pemeriksaan diperbarui otomatis tanpa menggeser posisi gulir (permintaan pemilik produk 2027-01-02).
   Tombol hanya aktif bagi pengguna yang berhak `item: edit` pada semua BU Item terkait; selain itu tombol
   dinonaktifkan dengan alasan terlihat.
5. Pengiriman ke server bertahap (potongan, tiap potongan idempoten lewat `clientId`), entry diaktifkan hanya
   setelah semua potongan masuk.

### 5.3 Pencocokan SKU ke Item

Nama dinormalisasi dengan fungsi kunci tipe yang sudah ada (`normalizeModelKey`, membedakan `+`, `++`, desimal).
Urutan penentuan Item untuk satu SKU: (1) lewat kunci tipe
`model` atau kunci alias Item hidup (tidak terhapus; Item nonaktif tetap dihitung) milik Brand entry dan BU entry (cocok otomatis SELALU menang);
(2) bila tidak cocok, pemetaan manual `skuMap` dari klien (Item divalidasi ulang di server; pada pemeriksaan pemetaan yang Itemnya sudah tidak valid dilewati sehingga SKU menjadi `missing`, pada penyimpanan ditolak);
(3) tidak ada = error dengan saran tipe mirip (kemiripan memakai kunci tanpa pemisah, awalan sama, dan jarak
edit kecil; ranking diserahkan ke pembangun). Kecocokan lewat alias dianggap cocok tanpa peringatan. Peringatan
muncul hanya bila yang cocok adalah `model` dan penulisannya berbeda dari SKU.

Kode negara di akhir SKU dihilangkan sebelum pencocokan (keputusan pemilik 2026-12-18: di perusahaan ini kode
negara tidak ditulis pada nama tipe). `U-PoE-EU`, `POE-24-12W(EU)`, dan `POE-24-12W-G EU` menjadi `U-PoE`,
`POE-24-12W`, dan `POE-24-12W-G`. Aturan pembuangan (keputusan pembangun, daftar dapat diperluas):
- hanya token di AKHIR SKU, dengan pemisah di depannya (`-`, spasi, atau tanda kurung `(EU)`);
- hanya kode `EU`, `US`, `UK`, `AU`, `JP`, `BR`, `CN` (tanpa membedakan huruf besar/kecil), satu daftar konstanta
  di `shared/` yang dipakai browser dan server;
- tidak dibuang bila sisanya kosong; akhiran varian lain seperti `-B` (`U7-PRO-XG-B`) dan `-LW` tetap;
- `+` dan `++` tetap bagian tipe (`U-PoE+-EU` menjadi `U-PoE+`, berbeda dari `U-PoE`).
Dua SKU yang berbeda hanya karena kode negara (mis. `X-EU` dan `X-US`) menjadi satu tipe. Hasil pembuangan
itulah yang dicocokkan, ditampilkan sebagai SKU, disimpan di `arrival_rows.sku`, dan dipakai sebagai nama
tipe baru oleh tombol "Buat tipe". Tombol "Samakan nama" juga memakai nama tanpa kode negara.

Aturan yang sama dihitung ulang oleh server saat impor disimpan, sehingga klien yang diubah tidak bisa
menyimpan SKU yang tidak ditemukan. "Samakan nama" mengubah `model` Item lewat jalur simpan Item yang ada
(penjaga versi, hak per BU, dan audit tetap berlaku), dengan konfirmasi bahwa nama tipe berubah di seluruh
aplikasi. Tombol aktif hanya bila pengguna berhak `item: edit` pada SEMUA BU Item; hak itu dihitung server
(`ArrivalItemOptionDto.canEdit` dari `arrivals.itemOptions`, aturan `canActOnAllBus` yang sama dengan jalur tulis
Item) sehingga id BU lain tidak dikirim ke klien dan pengguna tanpa `item: view` tetap dapat memakainya.

Gerbang hanya membandingkan `item_id`; BU entry tidak ikut membandingkan (serial dapat berpindah BU lewat Cek
ulang), BU entry hanya menentukan siapa yang berhak membaca dan mengubah entry itu.

### 5.3a Mengubah dan menghapus entry

Kepala entry (tanggal, No PO, catatan) dapat diubah dengan penjaga versi `updated_at`; Brand dan BU tidak dapat diubah
setelah dibuat, begitu pula baris serial. Koreksi isi = hapus entry (soft delete) lalu impor ulang, atau impor
file koreksi sebagai entry yang lebih baru (entry terbaru menang). Menghapus entry terbaru otomatis
mengembalikan rujukan ke entry hidup berikutnya, atau tanpa rujukan bila tidak ada (keputusan pembangun).

### 5.4 Gerbang di server

Satu fungsi pengecekan dipakai empat jalur: `serials.saveBatch` (baris baru dan Cek ulang), `serials.reportNew`,
`serialWarehouse.submit`, dan `serials.update`/`updateBatch` (hanya bila `itemId`, `serial`, atau `serial2`
berubah). Untuk tiap serial: cari rujukan (5.1). Tidak ada rujukan = lolos. Ada rujukan dan
`item_id` rujukan sama dengan Item yang dipilih = lolos. Berbeda = baris ditolak (`invalid` atau `VALIDATION`
sesuai bentuk respons jalur itu) dengan pesan yang menyebut tipe seharusnya menurut kedatangan, nomor entry, dan
Carton ID, serta meminta user mengecek kembali. Pada serial berpasangan (dua nomor), kedua nomor diperiksa.
Draf desktop Country Lock ikut terjaga karena disimpan lewat Catat Serial.

### 5.5 Tampilan

- Halaman Barang Masuk: daftar entry (kit CRUD: `ListPage`, `DataTable`), View entry, form Tambah/Impor.
- Detail entry: ringkasan, catatan, dan daftar serial dikelompokkan menurut tipe (urut nama tipe), lalu serial
  di dalam tiap tipe. Serial yang sudah punya catatan di modul Serial tampil sebagai tautan ke `/serial/$id`
  hanya bila pengguna berhak membacanya; selain itu teks biasa.
- Daftar entry memuat kolom No PO dan pencarian mencocokkannya; detail entry menampilkannya di ringkasan.
- Detail serial: bagian "Kedatangan" berisi nomor entry (tautan), tanggal, No PO, Brand, BU, Carton ID, SKU vendor;
  bila ada beberapa entry, yang terbaru tampil dan sisanya sebagai riwayat.

### 5.6 Izin

Modul ber-BU baru `arrival` di `BU_MODULES`: `view` melihat, `edit` mengimpor dan mengubah entry. Hapus dan
pulihkan entry memakai `edit`. Pengecekan gerbang berjalan untuk semua pencatat tanpa melihat izin modul ini
(pencatat tidak perlu hak `arrival` agar ditolak bila salah tipe).

## 6. Batasan

- Tidak ada batas jumlah baris (keputusan pemilik). Ukuran potongan pengiriman mengikuti batas JSON server
  2 MB per permintaan; angka pastinya ditentukan di rencana.
- Server tidak menyimpan file asli, hanya baris hasil pemetaan.
- Pesan penolakan SELALU menyebut nama tipe yang seharusnya, nomor entry, dan Carton ID, juga bila entry itu
  milik BU yang tidak dapat dibaca pencatat (keputusan pemilik 2026-12-18). Hanya tiga data itu yang
  disebut: tanpa catatan, No PO, customer, atau serial lain.

## 7. Diserahkan ke pembangun

Nama rute, bentuk DTO, penamaan tabel dan indeks, angka batas baris/potongan, library spreadsheet yang dipakai,
tata letak halaman, panduan interaktif, serta dokumen dan fragmen changelog.

## 8. Pertanyaan terbuka

Tidak ada. Pertanyaan tentang pesan penolakan dijawab pemilik (keputusan 13). Jalur koreksi bila vendor salah
tipe: hapus entry lalu impor ulang, atau impor file koreksi sebagai entry yang lebih baru (5.3a, keputusan
pembangun; baris dalam entry tidak dapat diubah satu per satu).

## Keputusan pemilik 2026-12-19 (revisi)

Disetujui pemilik produk. Rinci dan ruang lingkup lengkap ada pada bullet "Revisi Form QC, scanner, Barang Masuk, Gudang, dan Laporan" di `CLAUDE.md`. Ringkas: fitur Form QC dinamai "Template Form QC"; field Tipe di tab Umum; Yes/No berlabel dan berkatatan; Deskripsi Markdown; dialog pengisian 2 langkah dengan komponen Verifikasi bersama scanner; Lolos/Tidak lolos eksplisit di Catat Serial untuk semua item; Carton ID opsional, impor tanpa header, Qty/Unit per carton ke `items.box_size`, tampilan Per Serial, dan pemeriksaan gerbang saat serial dimasukkan; Catat Riwayat Gudang boleh lintas BU (Item tertaut ke salah satu BU tulis pengguna); "Tambah catatan" laporan dihapus. Butir yang menyimpang dari teks spek di atas diganti oleh keputusan ini.


## Keputusan pemilik 2026-12-20 (review akhir)

- Gerbang Barang Masuk berlaku juga pada Lapor Rusak serial TERDAFTAR (`kind: 'existing'`): laporan ditolak sampai data tipe diperbaiki lewat Ubah data. Alasan: konsisten dengan Cek ulang dan mencegah laporan atas tipe yang salah.
- Pada item wajib foto atau berform, serial salah tipe ditolak sebelum dialog scan/Form QC terbuka (hanya toast); mengganti Item baris draft ke tipe salah ditolak dengan toast dan baris tidak dibuang.
- Catatan Update Servis tampil dalam SATU kartu bersama catatan laporan, dipisah garis per update dengan pelaku dan waktu. Diubah pemilik 2026-12-23: penggabungan hanya di tampilan, tidak di basis data, dan catatan servis tidak dapat diubah (rinci: `2026-12-16-laporan-rusak-banyak-unit-design.md` bagian 13 butir 10).
