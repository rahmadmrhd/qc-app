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
2. Berlaku di kedua area saat membuat berkas, membuat folder, unggah, rename, pindah, dan impor; ditegakkan di web (pesan di bawah field) dan server.
3. Aturan baru ini **terpisah** dari pemeriksaan jalur yang dipakai pembaca manifest, agar desktop tidak menolak bundel lama. [Builder]
4. Berkas lama yang namanya melanggar tetap terbaca, isinya tetap dapat diubah, tetapi Terbitkan menolaknya (`INVALID_PATH`) dengan saran rename.
5. Impor: nama yang melanggar disesuaikan otomatis (karakter terlarang menjadi `-`), ditampilkan "lama → baru" sebelum impor dijalankan, dan kaitan firmware mengikuti nama baru. Bila hasilnya bertabrakan (dengan hasil lain atau dengan berkas yang sudah ada), impor ditahan sampai diperbaiki; akibatnya mengimpor ulang config yang namanya pernah disesuaikan tertahan sampai nama sumbernya diperbaiki. [Usulan; akibatnya disetujui pemilik 2026-12-04]
6. Dalam satu area, dua folder tidak boleh berbeda hanya pada huruf besar/kecil; berkas baru memakai penulisan folder yang sudah ada. [Builder]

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

### 6.1 Selama sinkron router belum ada (sebelum fase 5) [Pemilik, disetujui 2026-12-04]

Berkas di router disusun **manual**. Web hanya mengubah rujukan di skrip, sehingga Terbitkan bisa lolos walau router belum disusun sama dan inject gagal di tengah jalan. Pengamannya:

1. Pratinjau pindah, rename, dan hapus yang menyangkut berkas router menampilkan daftar "lama → baru" yang harus dikerjakan di router.
2. Dialog **Terbitkan** (dan Aktifkan ulang) menampilkan perubahan berkas router dibanding bundel terbit terakhir (ditambah, pindah/ganti nama, isi diganti, dihapus; tanpa bundel sebelumnya = semua ditambah) dan meminta centang **"Sudah saya siapkan di router"**. Tanpa perubahan berkas router = tanpa daftar dan tanpa centang. Konfirmasi ini di web; server tidak menolak klien lama. [Builder: cara membandingkan]
3. Dialog yang sama menyarankan urutan aman: salin dulu ke tempat baru (yang lama dibiarkan), terbitkan, lalu hapus yang lama setelah semua komputer memakai bundel baru.
4. Sebelum berkas router pertama kali dipindah ke folder pada pemakaian nyata, `scp` (Ubiquiti) dan `/tool fetch src-path` (Mikrotik) dari dalam folder diuji di satu perangkat; masuk checklist E2E.

Ketika fase 5 membangun sinkron, pengaman 2 dan 3 ditinjau ulang.

## 7. Folder, pindah, rename, hapus

### 7.1 Folder

- Folder disimpan per area, boleh kosong, dan bertingkat. Membuat berkas, mengunggah, mengimpor, atau memindah otomatis membuat folder induk yang belum ada. Folder tidak hilang ketika isinya habis. [Pemilik: disimpan; Builder: caranya]
- Folder dari berkas yang sudah ada dibuat otomatis saat server mulai (idempoten). [Builder]
- Folder tidak boleh berjalur sama dengan berkas mana pun.
- Field **Folder** di semua dialog (tambah, unggah, pindah) memakai `LinkField` berisi folder area itu, dengan baris "Tambah folder" bila yang diketik belum ada; kosong = akar area. [Pemilik]
- Halaman Berkas: pohon dua area menampilkan folder kosong; ada aksi "Folder baru" di area dan folder.
- Izin: `countrylock: edit`, sama seperti berkas. Tercatat di audit.

### 7.2 Operasi

| Operasi | Berkas | Folder |
|---|---|---|
| Rename | ya | ya, beserta isinya |
| Pindah folder dalam area | ya | ya (tidak ke dalam dirinya sendiri) |
| Pindah antar area | ya, lihat 7.4 | ya, aturan 7.4 berlaku untuk tiap isinya; satu penghalang menggagalkan semuanya |
| Hapus | ya | ya, beserta seluruh isinya |

- Setiap operasi didahului **pratinjau**: daftar berkas "lama → baru", skrip yang akan diubah beserta barisnya, firmware yang terdampak, peringatan, dan penghalang. Operasi tanpa dampak ke berkas lain atau konfigurasi cukup konfirmasi singkat. [Pemilik: peringatan; Usulan: bentuknya]
- Penerapan **atomik**: semua berubah atau tidak sama sekali. Bila ada yang berubah sejak pratinjau, ditolak sebagai data usang dan pratinjau dihitung ulang.
- Id dan riwayat revisi berkas tetap setelah pindah/rename.
- Target yang sudah dipakai berkas atau folder lain = penghalang; tidak ada timpa atau gabung folder. [Usulan]
- `settings.json` tidak dapat dipindah, diganti nama, atau dihapus.
- Bundel terbit tidak berubah.
- Unggahan "Ganti berkas" yang berkasnya sudah dipindah atau dihapus ditolak saat selesai, bukan membuat berkas baru di jalur lama. [Builder]

### 7.3 Perbaikan rujukan

- Rename/pindah berkas router: setiap rujukan `/temp/<jalur lama>` di semua skrip diganti `/temp/<jalur baru>`, menjadi satu revisi baru per skrip dengan pesan yang menyebut perpindahannya. Hanya rujukan yang persis cocok yang diganti.
- Rename/pindah skrip: skrip firmware yang menunjuknya mengikuti jalur baru.
- Path yang disusun skrip lewat variabel tidak dapat dideteksi; pratinjau mengatakannya dan menyebut skrip yang memuat awalan folder lama tanpa nama berkas yang cocok. [Builder]

### 7.4 Antar area [Pemilik: diizinkan; Usulan: aturannya]

| Dari → ke | Berkas | Akibat |
|---|---|---|
| Komputer → Router jump | skrip | peran menjadi berkas router (teks); firmware yang memakainya **dikosongkan skripnya**, dengan peringatan |
| Router jump → Komputer | teks | peran menjadi skrip; skrip yang masih merujuk `/temp/<jalur>`-nya diberi peringatan (tidak dapat diperbaiki otomatis) |
| Router jump → Komputer | biner | **ditolak**: area Komputer hanya berisi teks |

### 7.5 Hapus

- Pratinjau menyebut firmware yang memakai skrip terhapus dan skrip yang merujuk berkas router terhapus.
- Skrip firmware yang menunjuk skrip terhapus dikosongkan. Rujukan `/temp/` ke berkas terhapus dibiarkan dan ditandai saat Terbitkan.
- Berkas terhapus tetap menyimpan riwayat (seperti sekarang). Folder terhapus hilang permanen.

### 7.6 Teks atau biner dikenali dari isi [Pemilik, diminta 2026-12-04]

Alasan: berkas `.cfg` yang diunggah tercatat biner dan tidak bisa disunting, sedangkan `.cfg` yang dibuat lewat "berkas teks" bisa. Jalur masuk tidak boleh menentukan jenis.

- Berkas dianggap **teks** bila isinya UTF-8 sah, tanpa karakter kontrol selain tab, LF, dan CR, dan tidak lebih dari 200 KB. Selain itu biner. Ekstensi tidak dipakai. [Builder: aturan]
- Aturan ditegakkan di server pada setiap unggahan. Isi berkas router tersimpan sama persis byte demi byte (BOM dan CRLF dipertahankan). [Builder]
- Berkas biner yang sudah tersimpan dan **seluruh revisinya** memenuhi aturan di atas diubah menjadi teks secara otomatis; satu revisi saja tidak memenuhi berarti berkasnya tetap biner. Id, jalur, nomor revisi, dan waktu ubahnya tetap; bundel terbit tidak berubah dan tetap terunduh; perubahan jenis tercatat di audit. [Usulan; cakupan "seluruh revisi" ditegaskan 2026-12-04]
- Pengubahan itu dijalankan penjadwal server (saat mulai lalu tiap jam), idempoten, tanpa menunda atau menggagalkan start; bila Google Drive tidak terjangkau atau belum diatur, berkasnya dilewati, dicatat singkat di log, dan dicoba lagi. Berkas yang sudah dihapus tidak diubah. [Builder]
- "Ganti berkas" mengikuti jenis berkas yang ada: berkas teks hanya dapat diganti isi yang memenuhi aturan teks (selain itu ditolak dan sesi unggahnya dibatalkan), berkas biner tetap biner. [Usulan]

### 7.7 Unggah berkas [Pemilik: butir yang diminta 2026-12-04; Usulan menunggu persetujuan]

Mengganti tiga dialog unggah yang berbeda (area Komputer, Router jump, "Ganti berkas" untuk berkas baru) dengan **satu dialog untuk kedua area**.

- Halaman Berkas punya tombol "Unggah berkas" dan menerima **seret-lepas**. [Pemilik]
- **Banyak berkas sekaligus.** [Pemilik]
- Sebelum disimpan, tampil **pohon berkas**: mengatur folder dan nama berkas, sekaligus konfirmasi. Tidak ada yang dikirim sebelum "Simpan". [Pemilik]
- Di pohon: ganti nama berkas dan folder, folder baru, pindahkan ke folder lain, keluarkan dari daftar; jenis (Teks/Biner), ukuran, dan galat tampil per baris. [Usulan]
- Menjatuhkan **folder** dari komputer mempertahankan susunannya. Menjatuhkan pada baris folder di halaman mengisi folder tujuan. [Usulan]
- Jalur yang sudah dipakai: baris ditandai dan tidak ikut disimpan, kecuali pengguna mencentang "Ganti isi" (revisi baru, riwayat tetap). [Usulan]
- Area Komputer hanya menerima teks; baris biner ditandai. [Builder]
- Penyimpanan berurutan per berkas, **tidak atomik**: yang gagal tetap di daftar dengan pesannya dan dapat diulang. [Usulan]
- "Skrip baru" (tulis di editor) dan "Tambah Skrip" di dialog firmware tetap ada. Butir §9 "Unggah berkas teks" di halaman Berkas digantikan dialog ini; isinya disunting sesudah tersimpan. [Usulan]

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
- Halaman Berkas area Komputer juga mendapat "Unggah berkas teks" (komponen yang sama). [Usulan]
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
