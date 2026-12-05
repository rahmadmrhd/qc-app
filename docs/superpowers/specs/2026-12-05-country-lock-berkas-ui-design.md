# Admin Country Lock: perbaikan halaman Berkas, editor, unggah, dan terbit

Tanggal: 2026-12-05. Dasar: delapan permintaan pemilik produk setelah mencoba halaman Berkas di staging. Rancangan dan rekomendasinya disetujui pemilik produk 2026-12-05; butir 4 ditegaskan pada hari yang sama.

**Status: disetujui pemilik produk 2026-12-05.**

Tanda: **[Pemilik]** diminta atau disetujui pemilik produk; **[Usulan]** pilihan perancang yang ikut disetujui bersama rancangan; **[Builder]** keputusan teknis pembangun.

Melengkapi `2026-12-04-country-lock-profil-folder-design.md` (profil-folder) dan `2026-11-28-country-lock-sync-bundel-design.md` (bundel). Butir yang berubah di sana ikut disunting.

## 1. Maksud

Mengelola berkas Country Lock masih lambat dan kurang terbaca: peringatan hanya muncul lewat tooltip bawaan peramban, pindah dan hapus satu per satu, dampak ke skrip sulit dibandingkan, dialog unggah tetap terbuka dengan baris yang sudah tak perlu, editor tidak punya pencarian, dan bundel ikut memuat berkas yang tidak dipakai siapa pun.

## 2. Tujuan, bukan tujuan, yang membuat gagal

Tujuan: delapan butir di §5.

Bukan tujuan:
- Mengganti editor menjadi Monaco (CodeMirror 6 tetap, keputusan 2026-11-28).
- Saran kata otomatis, palet perintah, dan minimap.
- Menghapus berkas dari draf secara otomatis.
- Mengubah bentuk manifest bundel, desktop, atau bundel yang sudah terbit.

Yang membuat hasilnya gagal: pindah atau hapus massal yang berhenti di tengah; rujukan skrip atau skrip firmware yang rusak diam-diam; berkas yang dipakai ternyata tidak ikut bundel; berkas draf hilang karena Terbitkan.

## 3. Batasan

- Kontrak API kompatibel mundur (CLAUDE.md, "Kebijakan versi API"). Rute dan bentuk data yang ada hanya boleh ditambah, tidak diubah.
- Warna hanya dari token tema; kontras AA di mode terang dan gelap.
- Tiap potongan JS tetap di bawah 600 KB gzip.
- Tanpa migrasi basis data.

## 4. Pendekatan yang dipertimbangkan

| Pokok | Pilihan | Pertukaran | Diambil |
|---|---|---|---|
| Aksi massal | Rute server baru, semua berubah atau tidak sama sekali | Kerja server tambahan | **Ya** [Pemilik] |
| | Web memanggil rute satu sasaran berulang | Tanpa perubahan server, tetapi bisa berhenti di tengah dan menulis banyak revisi | Tidak |
| Berkas tak dirujuk | Dikeluarkan dari bundel yang terbit; draf utuh | Draf tetap memuat berkas sisa | **Ya** [Pemilik] |
| | Dihapus dari draf saat Terbitkan | Draf bersih, tetapi merusak dan sulit dibatalkan | Tidak |
| Diff pratinjau | Komponen sederhana dari baris lama dan baru yang sudah dikirim server | Tanpa baris konteks | **Ya** [Usulan] |
| | `MergeView` CodeMirror | Butuh isi penuh dua sisi, berdampingan, buruk di ponsel | Tidak |

## 5. Rancangan

### 5.1 Lencana peringatan [Pemilik]

- Lencana "N peringatan" di halaman Berkas memakai tooltip shadcn (`components/ui/tooltip.tsx`), bukan atribut `title`.
- Isinya daftar temuan, satu per baris, kesalahan lebih dulu dan dibedakan dari peringatan.
- Lencana dapat difokus dengan keyboard. Di layar sentuh, mengetuknya membuka dan menutup isi yang sama. Mengetuk lencana tidak membuka berkas. [Usulan]

### 5.2 Pindah dan hapus massal [Pemilik]

**Memilih.**
- Kotak centang ada di baris berkas dan baris folder. Baris area dan `settings.json` tidak dapat dicentang.
- Mencentang folder berarti seluruh isinya; baris di dalamnya tampil tercentang dan terkunci. Satu pilihan boleh memuat campuran berkas dan folder, dari area dan folder mana pun. [Pemilik]
- Melipat folder tidak membuang pilihan. Mengubah pencarian mengosongkan pilihan. Berkas atau folder yang sudah tidak ada keluar dari pilihan.
- Desktop: shift-klik memilih rentang baris yang tampil; bar aksi massal kit (`BulkBar`) berisi Pindah dan Hapus.
- Ponsel: tekan lama masuk mode pilih (pola kit); lembar aksi baris juga memuat "Pilih" sebagai jalan tanpa gestur.

**Pindah.**
- Satu folder tujuan (pemilih pohon yang sama, termasuk "Folder baru di ..."). Tiap sasaran pindah ke folder itu dengan nama tetap.
- Folder yang dipilih beserta turunannya tidak dapat menjadi tujuan. Area Komputer tidak dapat dipilih bila ada berkas biner di pilihan.
- Sasaran yang sudah berada di tujuan dilewati dan disebut di pratinjau. Bila semuanya sudah di sana, tidak ada yang diterapkan.
- Bentrok nama mengikuti profil-folder §7.2: berkas memilih Timpa atau Nama otomatis (ada pilihan massal), folder memilih Gabungkan atau Nama otomatis, per folder.
- Berkas yang termasuk pilihan tidak dapat ditimpa. Bila dua sasaran bernama sama menuju tujuan yang sama, yang diproses kemudian (urut jalur) tidak boleh menimpa yang pertama; dua folder bernama sama boleh digabung. [Usulan]
- Kasus itu tampil sebagai bentrok biasa dengan **Timpa** mati beserta alasannya, sehingga diselesaikan dengan Nama otomatis; bukan penghalang. Hal yang sama berlaku untuk isi dua folder yang digabung. Pratinjau menampilkan setiap bentrok folder, bukan hanya satu. [Builder, temuan cek spek 2026-12-05]

**Hapus.** Langsung ke pratinjau, seperti sekarang.

**Penerapan.**
- Pratinjau menampilkan dampak gabungan: daftar "lama → baru" atau yang dihapus, skrip yang diubah, firmware terdampak, pekerjaan router, peringatan, dan penghalang.
- Satu penghalang menggagalkan seluruh operasi; penghalang menyebut berkas atau foldernya.
- Semua berubah atau tidak sama sekali. Bila ada yang berubah sejak pratinjau, ditolak sebagai data usang dan pratinjau dihitung ulang.
- Satu skrip yang rujukannya berubah karena beberapa sasaran mendapat **satu** revisi baru.
- Aturan lain (izin `countrylock: edit`, audit per berkas dan folder, batas 20 folder, `settings.json`, antar area) sama dengan operasi satu sasaran.

**Server.** Rute baru untuk pratinjau dan penerapan massal; `clOps.preview` dan `clOps.apply` tidak berubah. [Usulan] Cara menyusun rencana gabungan [Builder]; aturan satu sasaran dan massal tidak boleh punya dua salinan.

### 5.3 "akar area" menjadi "/" [Pemilik]

| Tempat | Teks baru |
|---|---|
| Pemilih folder tujuan (Pindah) | baris area: "Komputer (/)", "Router jump (/)" |
| Field Folder | pilihan dan teks bayangan: "/" |
| Pindah di daftar unggah | "/" |
| Dialog Ganti nama | "Di / (Komputer)" |
| Keterangan seret-lepas di dialog unggah | "… ke / (Router jump)" |

Nama aksesibel mengikuti teks baru. [Usulan: bentuk kalimatnya]

### 5.4 Dampak skrip dan firmware sebagai diff berwarna [Pemilik]

- "Rujukan di skrip diperbaiki otomatis" tampil seperti diff git: per berkas, per baris diberi keterangan "Baris N", baris lama bertanda "−" berlatar merah lembut, baris baru bertanda "+" berlatar hijau lembut.
- **Bagian yang benar-benar berubah di dalam baris disorot pekat** (merah di baris lama, hijau di baris baru), sehingga pengguna langsung melihatnya tanpa membandingkan seluruh baris. **Ditegaskan 2026-12-05.** [Pemilik] Beberapa perubahan dalam satu baris disorot masing-masing; bagian yang sama di antaranya tidak.
- Satuan perbandingan: kata (huruf, angka, `_`) dan tiap tanda baca. Contoh: `/temp/ac.npk` → `/temp/MIKROTIK/ac.npk` hanya menyorot `MIKROTIK/`. Baris yang terlalu panjang untuk dibandingkan rinci cukup menyorot bagian tengah yang berbeda. [Builder]
- "Firmware terdampak" memakai tampilan yang sama: nama firmware, "− Skrip: lama", "+ Skrip: baru" atau "+ Skrip: (dikosongkan)", dengan alasannya bila dikosongkan karena pindah ke Router jump.
- Alasan "dikosongkan" diturunkan web dari daftar berkas yang dipindah, seperti sekarang; tanpa perubahan kontrak. [Builder]
- Tanda "−" dan "+" tetap ada sehingga tidak hanya mengandalkan warna. Baris panjang membungkus; tidak melebarkan dialog. Tanpa baris konteks di sekitarnya. [Usulan]
- Berlaku untuk pratinjau satu sasaran dan massal.

### 5.5 Baris "Dilewati" saat Simpan unggah [Pemilik]

- Saat Simpan ditekan, semua baris berstatus "Dilewati" keluar dari daftar, termasuk yang dilewati secara bawaan (belum dipilih) dan yang terpaksa dilewati karena tidak boleh ditimpa.
- Baris bermasalah (galat nama, jenis, batas) tidak termasuk dan tetap di daftar.
- Bila semua baris dilewati, tombol Simpan tetap mati seperti sekarang dan Tutup langsung menutup.
- Nama tujuan yang sudah direncanakan untuk baris lain tidak bergeser karena pembuangan ini. [Builder]

### 5.6 Dialog unggah tertutup sendiri [Pemilik]

- Setelah Simpan, bila semua kiriman berhasil dan tidak ada baris maupun folder baru yang tersisa belum tersimpan, dialog tertutup sendiri disertai notifikasi "N berkas tersimpan" (ditambah jumlah folder bila ada).
- Bila ada yang gagal, atau masih ada baris bermasalah atau folder yang tidak bisa dibuat, dialog tetap terbuka seperti sekarang. [Pemilik]
- Daftar "berkas ditolak" (tidak pernah masuk daftar) tidak menahan penutupan. [Usulan]

### 5.7 Pintasan editor teks [Pemilik]

Editor tetap CodeMirror 6 dengan kemampuan setara Monaco. Ctrl dibaca Cmd di macOS.

| Pintasan | Kegunaan |
|---|---|
| Ctrl+F, Ctrl+H | cari; ganti |
| F3, Shift+F3 | hasil berikutnya, sebelumnya |
| Ctrl+G | ke nomor baris |
| Ctrl+D, Ctrl+Shift+L | pilih kemunculan berikutnya; semua |
| Alt+klik, Ctrl+Alt+↑/↓ | banyak kursor |
| Alt+↑/↓, Shift+Alt+↑/↓, Ctrl+Shift+K | geser, salin, hapus baris |
| Ctrl+/ | komentar (`#` pada `.rsc` dan skrip shell; JSON tanpa komentar) |
| Ctrl+], Ctrl+[ | tambah, kurangi indentasi |
| Ctrl+Shift+[ , Ctrl+Shift+] | lipat, buka blok |
| Ctrl+S | simpan |

- Pasangan kurung disorot; kemunculan lain dari teks terpilih disorot; ada lajur lipat blok.
- Ctrl+S menjalankan tombol Simpan tempat editor itu berada (halaman berkas; dialog skrip: Simpan, Tambahkan ke daftar, atau Perbarui). Bila belum bisa disimpan, alasannya tampil. Dialog "simpan halaman" peramban tidak muncul. [Usulan]
- Tombol "Pintasan" menampilkan daftar di atas, dan tombol "Cari" membuka pencarian untuk layar sentuh. [Usulan]
- Panel cari berbahasa Indonesia. Escape menutup panel cari lebih dulu, tidak ikut menutup dialog.
- Tampilan baca saja dan perbandingan revisi juga dapat dicari.
- Paket baru: `@codemirror/search`.

### 5.8 Berkas yang tidak dirujuk tidak ikut bundel [Pemilik]

**Yang ikut bundel:**
1. `settings.json`;
2. skrip yang ditunjuk skrip firmware mana pun;
3. berkas router yang dirujuk `/temp/<jalur lengkap>` (peka huruf, seperti sekarang) oleh skrip yang ikut, **atau oleh berkas teks Router jump yang ikut**, ditelusuri berantai. [Pemilik, pilihan A 2026-12-05, §9]

Selain itu tidak ikut, termasuk skrip yang belum dipasang ke firmware. [Pemilik]

**Rujukan di berkas teks Router jump** [Pemilik, pilihan A 2026-12-05]:
- Isinya tidak pernah diubah otomatis; rujukannya dibetulkan manual.
- Pratinjau pindah, ganti nama, dan hapus memperingatkan, dengan menyebut berkas teks Router jump yang masih merujuk jalur lama.
- Rujukan yang berkasnya tidak ada, pada berkas teks Router jump yang ikut bundel, hanya **peringatan**; tidak menahan Terbitkan.
- Keterangan baris dan "Dipakai oleh" tidak boleh menyebut berkas yang hanya dirujuk berkas teks Router jump sebagai tidak dirujuk. [Builder]

**Akibat.**
- Draf tidak diubah; tidak ada berkas yang dihapus. [Pemilik]
- Manifest, `computerHash`, `routerHash`, jumlah berkas, dan penilaian "ada perubahan" hanya memakai berkas yang ikut. Menyunting berkas yang tidak ikut bukan perubahan bundel.
- Kesalahan pada berkas yang tidak ikut (nama tidak sah, placeholder tak dikenal, rujukan hilang, karakter tersembunyi, bentrok nama) **tidak menghalangi Terbitkan**; di draf tampil sebagai peringatan. [Pemilik] Kesalahan tingkat firmware dan pengaturan tidak berubah.
- Bentrok jalur (hanya beda huruf besar/kecil; berkas lawan folder) menahan Terbitkan hanya bila kedua berkasnya ikut. Skrip firmware yang cocok dengan dua berkas (beda huruf besar/kecil) membuat keduanya ikut, jadi tetap kesalahan. [Builder, temuan cek spek 2026-12-05]
- Terbitan pertama sesudah perubahan ini dapat dinilai "ada perubahan" walau draf tidak disunting, karena berkas yang tidak ikut keluar dari hash; disebut di changelog. [Builder]
- Tiap berkas yang tidak ikut mendapat peringatan "tidak ikut bundel" beserta alasannya; menggantikan peringatan `ORPHAN_ROUTER_FILE`.
- Dialog **Terbitkan** menampilkan daftar "Tidak ikut bundel" (jalur dan alasan) dan jumlah berkas yang ikut. Daftar kerja router di dialog itu hanya menghitung berkas yang ikut, sehingga berkas yang pernah terbit lalu kini tidak ikut tampil sebagai "Dihapus".
- Halaman Berkas: lencana peringatan berkas itu memuat keterangannya; keterangan baris berkas router yang tidak ikut menyebutnya.
- Bundel lama, Aktifkan ulang, bentuk manifest, dan desktop tidak berubah.
- Pratinjau pindah, ganti nama, dan hapus tetap menyusun pekerjaan router dari semua berkas router draf, karena berkasnya mungkin masih ada di router. [Builder]

**Risiko yang diterima.** Jalur yang dirakit skrip dari variabel, misalnya `("/temp/" . $nama)`, tidak terdeteksi, sehingga berkasnya tidak ikut. Penjaganya daftar "Tidak ikut bundel" di dialog Terbitkan dan daftar kerja router. [Pemilik, disetujui 2026-12-05]

**Catatan untuk fase berikutnya.** Bila fase 5 atau 6 memerlukan skrip atau berkas yang tidak melekat pada firmware, aturan "yang ikut bundel" harus diperluas. [Builder]

## 6. Pengujian

- Fungsi murni di `shared/`: penentuan berkas yang ikut bundel (berantai termasuk lewat berkas teks Router jump, huruf besar/kecil, skrip tanpa firmware), peringatan rujukan berkas teks Router jump, dan penurunan temuan.
- Server: rencana dan penerapan massal (gabungan dampak, bentrok antar sasaran, penghalang membatalkan semuanya, data usang), Terbitkan dengan berkas yang tidak ikut.
- Web: pemilihan, dialog massal, diff (perubahan per kata), unggah (Dilewati, tutup sendiri, gagal sebagian), pintasan editor yang bisa diuji di jsdom, teks "/".
- Belum bisa diuji otomatis: gestur sentuh dan pintasan di peramban sungguhan; diperiksa manual di staging.

## 7. Yang diperbarui bersama kode

`CLAUDE.md` (bagian Country Lock), potret kontrak API (`bun run api:snapshot`), tabel uji ukuran badan JSON, dan fragmen changelog baru di `server/changelog.d/` serta `desktop/changelog.d/`.

## 8. Diserahkan ke pembangun

Nama rute dan bentuk data massal, cara menyusun rencana gabungan, susunan komponen, algoritma perbandingan kata, letak tombol Pintasan dan Cari, dan teks alasan "tidak ikut bundel".

## 9. Keputusan yang diambil sesudah cek spek

**Rujukan `/temp/` di dalam berkas teks Router jump** (ditemukan cek spek 2026-12-05). Saat itu kode hanya membaca dan memperbaiki rujukan di skrip (area Komputer); isi berkas router tidak pernah diubah operasi pindah, ganti nama, atau hapus (profil-folder §7.3 dan §7.6). **Pemilik produk memilih A pada 2026-12-05**; aturannya di §5.8. Tidak ada pertanyaan terbuka.

| Pilihan | Isi | Pertukaran |
|---|---|---|
| A (rekomendasi) | Rujukannya ikut menentukan berkas yang ikut bundel, tetapi isinya tidak diubah otomatis; pratinjau pindah, ganti nama, dan hapus serta draf hanya memperingatkan | Tidak ada berkas terpakai yang keluar diam-diam; rujukan dibetulkan manual |
| B | Tidak dihitung; hanya rujukan skrip | Paling kecil; berkas yang hanya dirujuk berkas router lain tidak ikut, terlihat di daftar "Tidak ikut bundel" |
| C | Diperlakukan seperti skrip: diperbaiki otomatis dan rujukan hilang menahan Terbitkan | Isi berkas router berubah (mengubah §7.6) dan harus disalin ulang ke router |
