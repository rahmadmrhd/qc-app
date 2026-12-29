# Admin Country Lock: profil Merk, folder berkas, pindah dan rename

Tanggal: 2026-12-04. Status: disetujui pemilik produk pada 2026-12-04.
Melanjutkan dan mengubah sebagian `2026-11-28-country-lock-sync-bundel-design.md` (selanjutnya "spek bundel").

Penanda: **[Pemilik]** = diminta atau diputuskan pemilik produk; **[Usulan]** = usulan perancang yang berlaku bila spek ini disetujui; **[Builder]** = keputusan teknis yang boleh disesuaikan pembangun tanpa mengubah perilaku.

## 1. Maksud

Setelah mencoba admin Country Lock, pemilik menilai pengelolaannya membingungkan dan tidak terasa seperti mengelola berkas di komputer: profil mengharuskan memilih Merk **dan** driver, berkas router jump selalu jatuh rata di `/temp/`, folder diketik sebagai teks, berkas tak bisa dipindah atau diganti nama, dan menambah firmware memaksa bolak-balik halaman. [Pemilik]

## 2. Tujuan dan bukan tujuan

Tujuan: berkas dan folder dikelola seperti di komputer; susunan di router jump sama dengan di web; profil dan firmware nyaman diisi.

Bukan tujuan:
- Menambah cara inject baru (driver) tanpa kode. Pemilik tidak menyebut Merk baru yang perlu didukung sekarang.
- Membangun sinkron berkas ke router jump (tetap fase 5 spek bundel).
- Mengubah bundel yang sudah terbit.
- Pulihkan untuk folder yang dihapus.

Yang membuat hasilnya gagal: rujukan skrip atau skrip firmware yang rusak diam-diam setelah pindah/rename/hapus; operasi yang berhenti di tengah.

## 3. Batasan

- `settings.json` skema 2 tetap tempat profil, router, dan jaringan. Bentuk manifest bundel tidak berubah.
- Komputer dan Router jump berbagi **satu ruang nama berkas** (manifest dikunci jalur): satu jalur hanya dapat dipakai satu berkas, di area mana pun. [Builder]
- Migrasi expand-only; rute lama tetap kompatibel.
- **Rilis desktop fase 2 tidak menunggu spek ini.** Bundel v1 boleh diterbitkan lebih dulu (dengan kode yang ada) asalkan **semua berkas router berada di akar Router jump**, sehingga rujukan `/temp/<nama>` sah menurut aturan lama maupun §6. Pemindahan ke folder menyusul lewat bundel berikutnya. Akibat yang diterima: sampai rilis desktop berikutnya, pilihan "Merk" di desktop masih "Mikrotik/Ubiquiti" (§8). [Pemilik, disetujui 2026-12-04]
- Belum ada bundel terbit di staging (manifest 404 pada 2026-12-04).
- Dokumentasi RouterOS (dibaca 2026-12-04): folder dapat dibuat dengan `/file/add name=... type=directory`; router melayani SFTP dan SCP; pada perangkat berfolder `flash`, semua di luarnya hilang saat reboot. Tidak dijelaskan: pembuatan folder induk otomatis, mkdir/rename lewat SFTP, `scp` dari folder bertingkat, serta aturan karakter dan panjang nama. Sumber: <https://manual.mikrotik.com/docs/system-information-and-utilities/files.md>, <https://manual.mikrotik.com/docs/management-tools/ssh.md>.

## 4. Pendekatan

| Pokok | Pilihan | Pertukaran | Diambil |
|---|---|---|---|
| Susunan di router | Jalur router = jalur di web | Rujukan skrip harus berupa jalur lengkap | **Ya** [Pemilik] |
| | Rata di `/temp/` dengan nama dasar unik (sekarang) | Sederhana, tetapi tidak sesuai permintaan | Tidak |
| Folder | Disimpan sungguhan | Tabel dan rute baru; folder kosong bisa ada | **Ya** [Pemilik] |
| | Awalan jalur saja (sekarang) | Tanpa migrasi; folder kosong hilang | Tidak |
| Pindah/rename | Satu operasi server yang atomik, dengan pratinjau | Rute baru | **Ya** [Usulan] |
| | Web menyimpan beberapa kali | Tanpa rute baru, tetapi bisa setengah jadi dan riwayat berkas putus | Tidak |
| | Skrip merujuk berkas lewat id (placeholder) | Pindah tak pernah memutus, tetapi semua skrip lama harus diubah dan tak lagi terbaca apa adanya | Tidak (tidak dibahas dengan pemilik) |

## 5. Nama berkas dan folder

1. Setiap bagian jalur hanya boleh berisi huruf `A-Z a-z`, angka, titik, `_`, dan `-`, ditambah larangan yang sudah ada (nama cadangan Windows, akhiran titik, panjang 200). [Pemilik: validasi saat membuat; Usulan: daftar karakternya] Alasan: spasi, kutip, kurung, koma, dan `;` memotong rujukan di skrip, dan dokumentasi RouterOS tidak mendefinisikan karakter yang aman.
2. Berlaku di kedua area saat membuat berkas, membuat folder, unggah, rename, pindah, dan impor; ditegakkan di web (pesan di bawah field) dan server. Pada **rename dan pindah hanya bagian nama yang berubah** yang diperiksa; bagian lama yang melanggar dibiarkan dan tetap ditahan saat Terbitkan. **Diubah 2026-12-05** (disetujui pemilik produk; alasan: folder lama berisi berkas bernama lama tidak bisa dibetulkan satu per satu). [Pemilik] Pengecualiannya: memindah ke **area lain** membuat folder di area tujuan, jadi nama folder yang baru dibuat di sana diperiksa seluruhnya walau teks jalurnya sama dengan asal. **Ditetapkan 2026-12-05** (disetujui pemilik produk; alasan: itu membuat folder baru). [Pemilik]
3. Aturan baru ini **terpisah** dari pemeriksaan jalur yang dipakai pembaca manifest, agar desktop tidak menolak bundel lama. [Builder]
4. Berkas lama yang namanya melanggar tetap terbaca, isinya tetap dapat diubah, tetapi Terbitkan menolaknya (`INVALID_PATH`) dengan saran rename. **Diubah 2026-12-05** (disetujui pemilik produk; alasan: berkas yang tidak dikirim tidak boleh menahan penerbitan): penolakan hanya berlaku bila berkas itu ikut bundel; selain itu hanya peringatan (`2026-12-05-country-lock-berkas-ui-design.md` §5.8).
5. Impor: nama yang melanggar disesuaikan otomatis (karakter terlarang menjadi `-`), ditampilkan "lama → baru" sebelum impor dijalankan, dan kaitan firmware mengikuti nama baru. Bila hasilnya bertabrakan (dengan hasil lain atau dengan berkas yang sudah ada), impor ditahan sampai diperbaiki; akibatnya mengimpor ulang config yang namanya pernah disesuaikan tertahan sampai nama sumbernya diperbaiki. [Usulan; akibatnya disetujui pemilik 2026-12-04]
6. Dalam satu area, dua folder tidak boleh berbeda hanya pada huruf besar/kecil; berkas baru memakai penulisan folder yang sudah ada. [Builder] Bila karena itu jalur yang disimpan berbeda dari rujukan skrip hanya pada huruf besar/kecil, dialog unggah **memperingatkan** agar rujukan di skrip diperbaiki; penulisan folder tidak mengikuti rujukan. Alasan: rujukan peka huruf (§6), jadi tanpa peringatan berkas tampak sudah diunggah tetapi tetap dianggap hilang. [Pemilik, disetujui pemilik produk 2026-12-04]

## 6. Jalur di router jump

Mengganti spek bundel §9 butir 14 untuk bagian berkas router. [Pemilik]

```text
Di web (Router jump)             Di router jump
MIKROTIK/customblock-ac.npk  →   /temp/MIKROTIK/customblock-ac.npk
system.cfg                   →   /temp/system.cfg
```

- Rujukan skrip dicocokkan terhadap **jalur lengkap** berkas router (peka huruf besar/kecil, seperti sekarang). Berlaku untuk validasi terbit, "Dipakai oleh", lencana peringatan, panel rujukan editor skrip, dan teks tujuan di halaman Berkas.
- `DUPLICATE_ROUTER_NAME` dihapus: nama dasar sama di folder berbeda sah.
- Skrip lama yang merujuk `/temp/<nama>` tetap sah selama berkasnya ada di akar Router jump. Draf yang berkas routernya sudah berada di folder tetapi skripnya masih merujuk nama pendek akan ditandai `TEMP_REF_MISSING` dan diperbaiki manual (tanpa penulisan ulang otomatis). [Usulan]
- Tombol "Unggah" pada rujukan yang belum ada mengisi folder dan nama dari rujukan itu.
- Catatan untuk fase 5 (ditulis ke spek bundel §5.8): folder dibuat tingkat demi tingkat dengan `type=directory` sebelum berkas dikirim; `scp` dari folder bertingkat dan mkdir lewat SFTP diuji di perangkat; bila `/temp` berada di RAM, sinkron harus dapat membangun ulang folder dan berkas setelah reboot; folder kosong tidak dikirim ke router.

### 6.1 Selama sinkron router belum ada (sebelum fase 5) [Pemilik, disetujui 2026-12-04; berakhir 2026-12-26]

**Berakhir 2026-12-26** (keputusan pemilik produk; alasan: aplikasi desktop kini mengirim berkas router dan memeriksanya sebelum inject): centang "Sudah saya siapkan di router" dan saran urutan salin manual dihapus. Terbitkan dan Aktifkan ulang tetap menampilkan perubahan berkas router (butir 2), hanya sebagai keterangan yang tak pernah menahan penerbitan, juga bila bundel pembandingnya gagal dimuat. Sisa bagian ini adalah catatan sejarah.

Berkas di router disusun **manual**. Web hanya mengubah rujukan di skrip, sehingga Terbitkan bisa lolos walau router belum disusun sama dan inject gagal di tengah jalan. Pengamannya:

1. Pratinjau pindah, rename, dan hapus yang menyangkut berkas router menampilkan daftar "lama → baru" yang harus dikerjakan di router.
2. Dialog **Terbitkan** (dan Aktifkan ulang) menampilkan perubahan berkas router dibanding bundel terbit terakhir (ditambah, pindah/ganti nama, isi diganti, dihapus; tanpa bundel sebelumnya = semua ditambah) dan meminta centang **"Sudah saya siapkan di router"**. Tanpa perubahan berkas router = tanpa daftar dan tanpa centang. Konfirmasi ini di web; server tidak menolak klien lama. [Builder: cara membandingkan] **Diubah 2026-12-05** (disetujui pemilik produk; alasan: daftar kerja harus sesuai isi bundel): di Terbitkan, yang dibandingkan hanya berkas router yang **ikut bundel**, sehingga berkas yang pernah terbit lalu tidak ikut tampil sebagai dihapus (`2026-12-05-country-lock-berkas-ui-design.md` §5.8).
3. Dialog yang sama menyarankan urutan aman: salin dulu ke tempat baru (yang lama dibiarkan), terbitkan, lalu hapus yang lama setelah semua komputer memakai bundel baru.
4. Sebelum berkas router pertama kali dipindah ke folder pada pemakaian nyata, `scp` (Ubiquiti) dan `/tool fetch src-path` (Mikrotik) dari dalam folder diuji di satu perangkat; masuk checklist E2E.

Pengaman 2 dan 3 sudah ditinjau ulang saat fase 5 dibangun: lihat awal bagian ini.

## 7. Folder, pindah, rename, hapus

### 7.1 Folder

- Folder disimpan per area, boleh kosong, dan bertingkat. Membuat berkas, mengunggah, mengimpor, atau memindah otomatis membuat folder induk yang belum ada. Folder tidak hilang ketika isinya habis. [Pemilik: disimpan; Builder: caranya]
- Folder dari berkas yang sudah ada dibuat otomatis saat server mulai (idempoten). [Builder]
- Folder tidak boleh berjalur sama dengan berkas mana pun. Folder juga tidak boleh berjalur `settings.json`, karena nama itu milik berkas pengaturan. [Builder]
- Field **Folder** di dialog tambah berkas, skrip baru, folder baru ("Folder induk"), dan unggah bergaya `LinkField`, dengan pilihan berbentuk **pohon** folder area itu. Folder (beserta induknya) yang diketik tetapi belum ada dibuat saat disimpan; kosong = akar area. **Diubah 2026-12-04** (sebelumnya `LinkField` dengan baris "Tambah folder" yang langsung membuat folder). [Pemilik] **Diubah 2026-12-05** (diminta pemilik produk; alasan: "akar area" tidak terbaca sebagai lokasi): di layar, akar area ditulis **"/"** (`2026-12-05-country-lock-berkas-ui-design.md` §5.3); "akar" di spek ini hanya istilah.
- Dialog **Pindah**, juga pemindahan di dalam dialog unggah, memakai **pemilih pohon** dengan aksi "Folder baru di ...", bukan `LinkField`. Ini pengecualian yang disengaja dari aturan "setiap field relasi memakai `LinkField`" (CLAUDE.md). Alasan: pemilik meminta tujuan pindah dilihat sebagai pohon. [Pemilik, disetujui pemilik produk 2026-12-04]
- "Folder baru" tersedia di **kedua area** (header halaman, area, dan folder), di desktop dan ponsel; dialognya memuat Area, Folder induk, dan Nama. [Pemilik, disetujui 2026-12-04]
- Halaman Berkas: pohon dua area menampilkan folder kosong.
- Paling banyak **20 folder** (gabungan kedua area; tiap tingkat dihitung satu), termasuk folder yang dibuat otomatis oleh simpan, unggah, impor, dan pindah. Penambahan melewati batas ditolak. Folder yang sudah ada dari berkas lama (pengisian awal) tidak dihapus dan tidak menggagalkan start walau lebih dari 20. Alasan: tanpa batas, setiap penulisan makin lambat, dan susunan Country Lock hanya butuh sedikit folder. [Pemilik, ditetapkan 2026-12-04; Builder: cara menghitung]
- Bundel hanya memuat berkas; **folder kosong tidak ikut dalam bundel**. [Pemilik, disetujui 2026-12-04] **Diubah 2026-12-05** (diminta pemilik produk; alasan: berkas sisa tidak perlu dikirim ke komputer dan router): tidak semua berkas ikut, hanya yang dipakai firmware beserta rujukannya (`2026-12-05-country-lock-berkas-ui-design.md` §5.8). [Pemilik]
- Izin: `countrylock: edit`, sama seperti berkas. Tercatat di audit.

### 7.2 Operasi

| Operasi | Berkas | Folder |
|---|---|---|
| Rename | ya | ya, beserta isinya |
| Pindah folder dalam area | ya | ya (tidak ke dalam dirinya sendiri) |
| Pindah antar area | ya, lihat 7.4 | ya, aturan 7.4 berlaku untuk tiap isinya; satu penghalang menggagalkan semuanya |
| Hapus | ya | ya, beserta seluruh isinya |

- Setiap operasi didahului **pratinjau**: daftar berkas "lama → baru", skrip yang akan diubah beserta barisnya, firmware yang terdampak, peringatan, dan penghalang. Operasi tanpa dampak ke berkas lain atau konfigurasi cukup konfirmasi singkat. [Pemilik: peringatan; Usulan: bentuknya]
- Dialog Ganti nama dan Pindah terdiri dari **dua langkah**: isian, lalu pratinjau (Hapus langsung ke pratinjau). Mockup menampilkan satu tampilan; bentuk dua langkah yang dipakai. **Ditetapkan 2026-12-05** (disetujui pemilik produk). [Pemilik]
- Folder baru yang dibuat di pemilih pohon hanya ikut dibuat bila berada di **jalur tujuan** yang dipilih; yang lain dibuang. **Diubah 2026-12-05** (disetujui pemilik produk; alasan: folder yang tidak dipakai mengejutkan dan memakan batas 20 folder; menggantikan perilaku mockup). [Pemilik] Aturan ini ditegakkan di web **dan server**: server mengabaikan entri `createFolders` yang bukan folder tujuan atau induknya di area tujuan, sehingga pratinjau hanya menampilkan yang benar-benar akan dibuat. **Ditegaskan 2026-12-05** (disetujui pemilik produk; alasan: tab lama atau klien lain tidak boleh membuat folder di luar tujuan). [Pemilik]
- Penerapan **atomik**: semua berubah atau tidak sama sekali. Bila ada yang berubah sejak pratinjau, ditolak sebagai data usang dan pratinjau dihitung ulang.
- **Pindah dan Hapus juga bisa massal** (beberapa berkas dan folder sekaligus), dengan pratinjau gabungan dan penerapan atomik. **Ditambahkan 2026-12-05** (diminta pemilik produk; alasan: satu per satu terlalu lambat). Aturannya di `2026-12-05-country-lock-berkas-ui-design.md` §5.2. [Pemilik]
- Di pratinjau, rujukan skrip dan skrip firmware yang berubah tampil sebagai **diff berwarna** dengan bagian yang berubah di dalam baris disorot. **Diubah 2026-12-05** (diminta pemilik produk; alasan: perubahan harus terlihat tanpa membandingkan satu baris penuh); rinciannya di §5.4 spek yang sama. [Pemilik]
- Id dan riwayat revisi berkas tetap setelah pindah/rename.
- Nama tujuan yang bentrok diselesaikan lewat **pilihan pengguna**. **Diubah 2026-12-04** (disetujui pemilik produk; alasan: pengelolaan berkas diharapkan seperti di komputer; menggantikan "tidak ada timpa atau gabung folder"). Perbandingan nama tidak membedakan huruf besar/kecil.
  - Berkas tujuan sudah ada: **Timpa** atau **Nama otomatis** (akhiran `-2`, `-3`, ... sebelum ekstensi). Pada Pindah dan rename salah satunya wajib dipilih; ada pilihan massal. [Pemilik]
  - Folder tujuan sudah ada: **Gabungkan** (bentrok berkas di dalamnya mengikuti butir di atas) atau Nama otomatis. Gabungkan tidak tersedia bila jalur tujuan dipakai berkas. [Pemilik]
  - Timpa dilarang untuk `settings.json`, berkas teks yang ditimpa biner, jalur yang dipakai area lain, dan jalur yang dipakai folder. [Pemilik]
  - Timpa lewat Pindah atau rename: berkas tujuan menjadi terhapus (riwayatnya tetap), berkas yang dipindah menempati jalurnya dengan id dan riwayatnya sendiri. Firmware yang menunjuk jalur itu tetap menunjuknya dan pratinjau mengatakannya. Daftar kerja router menulisnya sebagai isi diganti, bukan dihapus. [Builder]
- `settings.json` tidak dapat dipindah, diganti nama, dihapus, atau ditimpa lewat Pindah dan unggah.
- Bundel terbit tidak berubah.
- Unggahan "Ganti berkas" yang berkasnya sudah dipindah atau dihapus ditolak saat selesai, bukan membuat berkas baru di jalur lama. [Builder]

### 7.3 Perbaikan rujukan

- Rename/pindah berkas router: setiap rujukan `/temp/<jalur lama>` di semua skrip diganti `/temp/<jalur baru>`, menjadi satu revisi baru per skrip dengan pesan yang menyebut perpindahannya. Hanya rujukan yang persis cocok yang diganti. **Ditambahkan 2026-12-05** (disetujui pemilik produk; alasan: rujukan di berkas teks Router jump kini menentukan isi bundel): rujukan di **berkas teks Router jump** tidak diubah otomatis; pratinjau pindah, ganti nama, dan hapus memperingatkan dengan menyebut berkasnya (`2026-12-05-country-lock-berkas-ui-design.md` §5.8). [Pemilik]
- Rename/pindah skrip: skrip firmware yang menunjuknya mengikuti jalur baru.
- Path yang disusun skrip lewat variabel tidak dapat dideteksi; pratinjau mengatakannya dan menyebut skrip yang memuat awalan folder lama tanpa nama berkas yang cocok. [Builder] Rujukan yang memuat `$` hanya disebut bila awalannya folder berkas yang dipindah, diganti nama, atau dihapus, bukan semua rujukan ber-`$`. **Ditegaskan 2026-12-05** (disetujui pemilik produk; alasan: peringatan yang terlalu luas diabaikan pengguna). [Pemilik]

### 7.4 Antar area [Pemilik: diizinkan; Usulan: aturannya]

| Dari → ke | Berkas | Akibat |
|---|---|---|
| Komputer → Router jump | skrip | peran menjadi berkas router (teks); firmware yang memakainya **dikosongkan skripnya**, dengan peringatan |
| Router jump → Komputer | teks | peran menjadi skrip; skrip yang masih merujuk `/temp/<jalur>`-nya diberi peringatan (tidak dapat diperbaiki otomatis) |
| Router jump → Komputer | biner | **ditolak**: area Komputer hanya berisi teks |

### 7.5 Hapus

- Pratinjau menyebut firmware yang memakai skrip terhapus dan skrip yang merujuk berkas router terhapus.
- Skrip firmware yang menunjuk skrip terhapus dikosongkan. Rujukan `/temp/` ke berkas terhapus dibiarkan dan ditandai saat Terbitkan. **Diubah 2026-12-05** (disetujui pemilik produk): tanda itu menahan Terbitkan hanya bila skripnya ikut bundel (`2026-12-05-country-lock-berkas-ui-design.md` §5.8).
- Berkas terhapus tetap menyimpan riwayat (seperti sekarang). Folder terhapus hilang permanen.

### 7.6 Teks atau biner dikenali dari isi [Pemilik, diminta 2026-12-04]

Alasan: berkas `.cfg` yang diunggah tercatat biner dan tidak bisa disunting, sedangkan `.cfg` yang dibuat lewat "berkas teks" bisa. Jalur masuk tidak boleh menentukan jenis.

- Berkas dianggap **teks** bila isinya UTF-8 sah, tanpa karakter kontrol selain tab, LF, dan CR, tanpa karakter tersembunyi (§7.10), dan tidak lebih dari 200 KB. Selain itu biner. Ekstensi tidak dipakai. [Builder: aturan; karakter tersembunyi: Pemilik, disetujui 2026-12-04]
- Aturan ditegakkan di server pada setiap unggahan. Isi berkas router tersimpan sama persis byte demi byte (BOM dan CRLF dipertahankan). [Builder]
- Berkas biner yang sudah tersimpan dan **seluruh revisinya** memenuhi aturan di atas diubah menjadi teks secara otomatis; satu revisi saja tidak memenuhi berarti berkasnya tetap biner. Id, jalur, nomor revisi, dan waktu ubahnya tetap; bundel terbit tidak berubah dan tetap terunduh; perubahan jenis tercatat di audit. [Usulan; cakupan "seluruh revisi" ditegaskan 2026-12-04]
- Pengubahan itu dijalankan penjadwal server (saat mulai lalu tiap jam), idempoten, tanpa menunda atau menggagalkan start; bila Google Drive tidak terjangkau atau belum diatur, berkasnya dilewati, dicatat singkat di log, dan dicoba lagi. Berkas yang sudah dihapus tidak diubah. [Builder]
- "Ganti berkas" mengikuti jenis berkas yang ada: berkas teks hanya dapat diganti isi yang memenuhi aturan teks (selain itu ditolak dan sesi unggahnya dibatalkan), berkas biner tetap biner. [Usulan]

### 7.7 Unggah berkas [Pemilik, disetujui 2026-12-04 berdasarkan mockup]

Mengganti tiga dialog unggah yang berbeda (area Komputer, Router jump, "Ganti berkas" untuk berkas baru) dengan **satu dialog untuk kedua area**.

- Halaman Berkas punya tombol "Unggah berkas" dan menerima **seret-lepas**. [Pemilik]
- **Banyak berkas sekaligus.** [Pemilik]
- Sebelum disimpan, tampil **pohon berkas**: mengatur folder dan nama berkas, sekaligus konfirmasi. Tidak ada yang dikirim sebelum "Simpan". [Pemilik]
- **Folder** dapat dipilih dari komputer maupun dijatuhkan; semua berkas di dalamnya dimuat secara rekursif dan susunannya dipertahankan. Paling banyak 400 berkas sekali unggah (batas bundel). Menjatuhkan pada baris folder di halaman mengisi folder tujuan. [Pemilik]
- Area jatuhkan menyatu dengan pohon "Susunan yang akan disimpan". [Pemilik]
- Di pohon: ganti nama berkas dan folder, folder baru, pindahkan lewat pemilih pohon atau **diseret**, **Skrip baru** (ditulis di editor), **Sunting** berkas teks sebelum disimpan, keluarkan dari daftar. Jenis (Teks/Biner), ukuran, dan galat tampil per baris. [Pemilik]
- Seret memakai pegangan di kanan baris, hanya untuk berkas yang belum disimpan dan folder baru; folder tidak bisa masuk ke dirinya atau turunannya. Urutan di dalam folder mengikuti nama; tidak ada urutan manual. [Pemilik: seret; Usulan disetujui: artinya]
- Jalur yang sudah dipakai: pilihan **Lewati** (bawaan), **Timpa** (revisi baru, riwayat tetap), atau **Nama otomatis**, per berkas dan massal. Larangan Timpa seperti §7.2, ditambah dua berkas bernama sama di daftar. Di Router jump, berkas yang disimpan dengan nama otomatis belum dirujuk skrip mana pun. **Diubah 2026-12-04** (menggantikan centang "Ganti isi"). [Pemilik]
- Nama yang melanggar §5 dapat diperbaiki sekaligus ("Perbaiki semua"). [Usulan disetujui]
- Area Komputer hanya menerima teks; baris biner ditandai. [Builder]
- Penyimpanan berurutan per berkas, **tidak atomik**: yang gagal tetap di daftar dengan pesannya dan dapat diulang. [Usulan disetujui]
- Saat Simpan ditekan, baris **"Dilewati" keluar dari daftar**; bila semua kiriman berhasil dan tidak ada yang tersisa belum tersimpan, **dialog tertutup sendiri** dengan notifikasi jumlahnya. **Ditambahkan 2026-12-05** (diminta pemilik produk; alasan: baris dan dialog yang sudah selesai tidak perlu ditutup manual); rinciannya di `2026-12-05-country-lock-berkas-ui-design.md` §5.5-5.6. [Pemilik]
- **Folder baru yang kosong** di daftar ikut disimpan (tetapi tidak ikut bundel, §7.1). **Diubah 2026-12-04** (disetujui pemilik produk; alasan: pohonnya berjudul "Susunan yang akan disimpan", jadi isinya tidak boleh hilang diam-diam; menggantikan perilaku mockup). [Pemilik]
- Menutup dialog selagi daftar masih memuat yang belum disimpan meminta **konfirmasi** (tombol tutup, Esc, klik luar, dan tombol kembali ponsel). Alasan: mencegah susunan hilang tanpa sengaja. [Pemilik, disetujui 2026-12-04] Baris yang **sengaja dilewati** tidak dihitung: bila yang tersisa hanya baris "Dilewati", dialog langsung tertutup. **Diubah 2026-12-05** (disetujui pemilik produk; alasan: tidak ada yang akan hilang). [Pemilik]
- Daftar unggah menampung paling banyak 400 berkas dan berkas **baru** paling banyak 400 dikurangi berkas yang sudah ada (batas bundel); impor di server tetap menolak berkas terlarang dengan `VALIDATION` sebagai penjaga cadangan, walau web melewati dan mendaftarnya. [Pemilik, disetujui pemilik produk 2026-12-05]
- "Skrip baru" dan "Tambah Skrip" di dialog firmware tetap ada. Butir §9 "Unggah berkas teks" di halaman Berkas digantikan dialog ini. "Ganti berkas" pada berkas biner tetap seperti sekarang (§7.6). [Builder]

### 7.8 Berkas yang ditolak [Pemilik, disetujui 2026-12-04]

Alasan: hanya berkas yang berguna bagi proses Country Lock yang boleh masuk.

- Ditolak menurut nama: gambar (`jpg jpeg png gif bmp webp svg ico tif tiff heic heif avif psd`), video (`mp4 m4v mkv mov avi webm wmv flv 3gp mpg mpeg`), audio (`mp3 wav ogg oga flac aac m4a wma opus mid midi amr`), PDF dan dokumen kantor (`pdf doc docx xls xlsx ppt pptx odt ods odp rtf`), program komputer (`exe msi dll apk dmg iso`), font (`ttf otf woff woff2`), dan berkas sistem komputer (`Thumbs.db`, `desktop.ini`, `.DS_Store`, `._*`). Arsip (`zip rar 7z tar`) dan ekstensi tak lazim diterima. Gambar tetap ditolak walau merupakan aset halaman hotspot Mikrotik. [Pemilik]
- Ditolak menurut isi, apa pun namanya: PDF, gambar (PNG, JPEG, GIF, WEBP), video dan audio (MP4, Matroska, AVI, Ogg, FLAC, WAVE, MP3 ber-ID3), dokumen kantor (format lama maupun berbasis ZIP). Tanda dua byte (`BM`, `MZ`) sengaja tidak dipakai. Web juga menolak berkas yang dilaporkan peramban sebagai gambar, video, atau audio. [Builder: tandanya]
- Ditegakkan di web (daftar berkas ditolak beserta alasannya; tidak dihitung ke batas 400) **dan server** (`VALIDATION`). [Pemilik]
- Aturan nama berlaku untuk nama **baru**: buat, unggah, rename, dan impor (yang ditolak dilewati dan didaftar). Berkas yang sudah tersimpan tidak dihapus, tetap terbaca, boleh dipindah tanpa ganti nama, boleh diganti isinya, dan tidak menghalangi Terbitkan. Aturan isi berlaku pada setiap isi baru. [Builder] **Nama otomatis** pada bentrok tetap boleh untuk berkas lama yang kini terlarang: akhiran `-2` tidak dihitung sebagai nama baru karena jenis berkasnya tidak berubah. **Diubah 2026-12-05** (disetujui pemilik produk; alasan: pilihan yang ditawarkan tidak boleh berakhir sebagai penghalang). [Pemilik]
- "Kembalikan revisi" **tidak** memeriksa ulang aturan isi: revisi lama bukan isi baru, dan hanya berlaku pada berkas teks sehingga praktis tidak bisa dipakai melewati aturan. [Pemilik, disetujui pemilik produk 2026-12-04]

### 7.9 Tampilan halaman Berkas [Pemilik, disetujui 2026-12-04 berdasarkan mockup]

- Pohon dengan **garis pendukung** nesting, juga di dialog unggah, pemilih Pindah, dan pilihan field Folder.
- Tombol baris yang maknanya terwakili ikon (Sunting, Lihat, Ganti nama, Pindah, Hapus, Unggah, Skrip baru, Folder baru) berupa **ikon saja** dengan tooltip shadcn (`ActionButton compact`) dan label untuk pembaca layar; warnanya mengikuti `ACTIONS` kit, bukan warna di mockup. Pilihan tanpa ikon yang mewakili (Lewati, Timpa, Nama otomatis, Gabungkan) tetap berlabel.
- Baris berkas dan folder punya kotak centang untuk Pindah dan Hapus massal, dan lencana peringatan memakai tooltip shadcn berisi daftar temuan. **Ditambahkan 2026-12-05** (diminta pemilik produk); rinciannya di `2026-12-05-country-lock-berkas-ui-design.md` §5.1-5.2. [Pemilik]
- **"Skrip baru" tersedia di kedua area.** Di Router jump ia membuat berkas teks (nama bawaan `baru.cfg`) yang tidak menjadi pilihan skrip firmware.
- Ponsel: dialog layar penuh dengan header dan footer tetap (hanya badan yang digulir, juga di desktop), target sentuh minimal 44 px, aksi baris lewat satu tombol ⋯ yang membuka lembar bawah berikon dan berlabel, dan satu tombol melayang berisi Unggah berkas atau folder, Skrip baru, Folder baru, Terbitkan bundel.

### 7.10 Karakter tersembunyi [Pemilik, disetujui pemilik produk 2026-12-04]

Alasan: skrip diketik ke perangkat apa adanya, dan editor tidak menampilkan karakter ini, sehingga yang dibaca pemeriksa dapat berbeda dari yang diterima perangkat (DEL umumnya dibaca terminal sebagai tombol hapus; efeknya belum diuji di perangkat).

- Daftarnya: DEL (`U+007F`); kontrol C1 (`U+0080`-`U+009F`); pengubah arah teks (`U+061C`, `U+200E`, `U+200F`, `U+202A`-`U+202E`, `U+2066`-`U+2069`); karakter tanpa lebar (`U+200B`-`U+200D`, `U+2060`, dan `U+FEFF` di mana pun selain BOM di awal berkas); pemisah baris dan paragraf (`U+2028`, `U+2029`; ditambahkan 2026-12-05, disetujui pemilik produk, agar sejalan dengan `shared/text.ts`). Huruf beraksen dan huruf non-Inggris biasa tetap diterima.
- **BOM di awal skrip area Komputer dibuang di server** saat disimpan lewat jalan mana pun, termasuk impor. Berkas teks Router jump tetap mempertahankannya (§7.6). Alasan: skrip diketik atau dikirim baris demi baris, sehingga BOM ikut terkirim, dan inject tanpa shell akan menolak baris pertama yang diawalinya. **Ditetapkan 2026-12-05** (disetujui pemilik produk). [Pemilik]
- **Skrip area Komputer** menolaknya di semua jalan masuk (simpan dari editor, skrip baru, unggah, unggah berkas teks, impor), di web dan server, dengan menyebut nomor baris pertama yang memuatnya.
- **Berkas Router jump** yang diunggah dan memuatnya disimpan sebagai **Biner** (dikirim utuh, tidak diketik ke terminal). Berkas teks router tidak dapat disimpan dari editor selagi memuatnya. [Builder: butir editor]
- **Editor dan tampilan beda** menampilkan karakter ini sebagai tanda yang terlihat, termasuk pada skrip yang sudah tersimpan.
- **Terbitkan dan Aktifkan ulang** menolak selama skrip yang akan diterbitkan memuatnya, dengan menyebut berkas dan barisnya. Bundel yang sudah terbit tidak diubah, dan "Kembalikan revisi" tetap tidak memeriksa (§7.8): penjaganya Terbitkan. **Diubah 2026-12-05** (Aktifkan ulang ikut memeriksa; disetujui pemilik produk; alasan: bundel lama tidak boleh melewati aturan). [Pemilik]
- `settings.json` tidak dicakup. [Pemilik, diputuskan 2026-12-05]
- Sebelum perubahan ini masuk `dev` dan ter-deploy, skrip draf di staging diperiksa dan hasilnya dilaporkan ke pemilik. [Builder] **Sudah dilakukan 2026-12-05** atas permintaan pemilik (hanya membaca): 10 skrip area Komputer dan 1 berkas teks Router jump di staging tidak memuat karakter tersembunyi maupun BOM di awal; `settings.json` tidak dibaca. Berkas yang ditambahkan sesudah itu dijaga oleh Terbitkan.

## 8. Profil Merk

Mengubah spek bundel §9 butir 10 pada cara mengisi profil. [Pemilik]

- Halaman sendiri **Profil** dengan pola halaman lain: daftar (`ListPage`: Merk, cara inject, alamat web, jumlah firmware), View, dan form Tambah/Ubah. Halaman Pengaturan tinggal router jump dan jaringan. [Pemilik: seperti halaman indeks]
- Form: cukup memilih **Merk**. Bila Merk bernama Mikrotik atau Ubiquiti, cara inject terisi sendiri dan tidak ditampilkan; untuk Merk lain muncul field wajib **Cara inject** ("Seperti Mikrotik (RouterOS)" / "Seperti Ubiquiti (airOS)") dengan penjelasan bahwa perangkatnya harus cocok. Profil yang tersimpan dengan cara inject berbeda dari tebakan nama tetap menampilkan field itu. [Usulan]
- Penyimpanan tetap ke `settings.json` dengan penjagaan versi yang ada; mengubah satu profil tidak menimpa perubahan orang lain. [Builder]
- Hapus profil menyebut firmware Merk itu (Terbitkan akan menolak selama profilnya tak ada).
- `settings.json` belum ada, masih skema lama, atau rusak: halaman Profil mengarahkan ke Pengaturan.
- Hapus pada profil yang Merk-nya tidak ditemukan membuang **semua** profil semacam itu sekaligus, dan konfirmasinya menyebut jumlahnya. Alasan: server menolak menyimpan pengaturan selama masih ada profil semacam itu, jadi bila ada dua atau lebih, menghapus satu per satu selalu gagal (hanya mungkin dari data janggal, karena Merk berprofil tidak bisa dihapus). [Pemilik, disetujui 2026-12-04]
- Pada form Ubah, Merk terkunci (ganti Merk = hapus lalu tambah). Di desktop operator harus memilih Merk (tidak otomatis memakai profil pertama; satu-satunya pengecualian: mode Multi saat form pertama dibuka, lihat di bawah), dan nama Merk yang kembar diberi akhiran `(1)`, `(2)`. [Pemilik, disetujui 2026-12-04]
- Merk yang sedang berlaku di form desktop (dipilih operator, atau di Multi terpilih sendiri karena satu-satunya) dan hilang dari pilihan setelah bundel baru **dikosongkan** beserta Tipe dan Firmware, di mode Tunggal maupun Multi. Ia tidak diganti Merk lain walau tinggal satu, dan tidak terisi lagi dengan sendirinya. Di Multi, satu-satunya Merk tetap terpilih sendiri selama belum pernah ada Merk yang berlaku di form itu. Alasan: pergantian diam-diam dapat membuat perangkat di-inject dengan profil yang tidak dipilih operator. [Pemilik, disetujui 2026-12-04] Pindah ke mode Tunggal lalu kembali ke Multi memulai form baru, kecuali Merk-nya sedang dikosongkan (tetap kosong). [Builder]

**Di desktop** [Usulan]: pilihan "Merk" pada form inject menampilkan **Merk yang punya profil di bundel**, bukan "Mikrotik/Ubiquiti". Nama diambil dari katalog Tipe (`brand` + `brandId`); tanpa nama di katalog dipakai nama cara inject. Tipe dan Firmware tersaring menurut Merk itu. Mode Multi menampilkan Merk bercara inject Ubiquiti. Tanpa perubahan manifest dan jembatan.

## 9. Firmware

- Field **Urutan** dihapus. Firmware diurutkan menurut **label** dalam tiap Merk, di halaman Firmware dan pilihan Firmware pada form Item. [Pemilik] Kolom basis data dibiarkan dan input lama tetap diterima. [Builder]
- Di dialog firmware, field Skrip dapat memilih yang ada, **membuat skrip baru** (folder, nama, isi di editor), atau **mengunggah berkas teks** (isinya dapat diperiksa dan disunting sebelum disimpan), tanpa pindah halaman. Skrip tersimpan saat dibuat (tetap ada walau dialog firmware dibatalkan) lalu langsung terpilih. Peringatan skrip tampil seperti di editor. [Pemilik: dukungan di dialog; Usulan: perilakunya]
- Halaman Berkas tidak punya "Unggah berkas teks" tersendiri; unggah di sana lewat satu dialog §7.7. **Diubah 2026-12-04** (disetujui pemilik produk; alasan: dialog unggah dibuat satu untuk kedua area). [Pemilik]
- Field Skrip hanya punya satu baris "Tambah Skrip"; di dialognya isi ditulis atau diambil dari berkas. Urutan pilihan Firmware di desktop tidak diubah. [Pemilik, disetujui 2026-12-04]
- Isi yang diambil dari berkas: **BOM UTF-8 di awal berkas dibuang**, dan akhir baris CRLF menjadi LF setelah isi disunting di editor; keduanya dibiarkan, tanpa peringatan. Alasan: skrip dikirim ke perangkat baris demi baris apa adanya, sehingga BOM yang dipertahankan akan ikut terkirim, sedangkan CRLF memang dinormalkan menjadi baris terpisah saat inject. Aturan "tidak dibetulkan diam-diam" tetap berlaku bagi berkas yang ditolak (bukan UTF-8, berkarakter kontrol, atau terlalu besar). [Pemilik, disetujui 2026-12-04]

## 10. Menu

Mengubah spek bundel §9 butir 16. [Pemilik]
- Section **Operasional**: butir "Country Lock" (membuka desktop), izin dan perilaku tetap.
- Section **Country Lock**: Profil, Berkas, Pengaturan, Firmware, Bundel, Impor.

## 11. Urutan pengerjaan

1. Menu, hapus Urutan, skrip di dialog firmware. [Usulan]
2. Halaman Profil dan Merk di desktop.
3. Aturan nama, folder, jalur router (beserta §6.1), pindah/rename/hapus.

Rilis desktop fase 2 tidak menunggu urutan ini (§3).

## 12. Yang diperbarui bersama kode

Spek bundel (butir 10, 14, 16 dan §5.8 diubah, bukan hanya ditambah catatan), `CLAUDE.md`, potret kontrak API, fragmen changelog server dan desktop, checklist E2E desktop (pilihan Merk, skrip berjalur folder, uji `scp` dan `/tool fetch` dari dalam folder).

## 13. Diserahkan ke pembangun

Bentuk tabel folder, nama dan bentuk rute, cara menandai pratinjau usang, tata letak dialog pratinjau, dan pemecahan task.
