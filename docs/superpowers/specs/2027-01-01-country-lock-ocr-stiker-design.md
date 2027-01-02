# OCR Scan untuk kredensial Country Lock

Tanggal 2027-01-01. Status: **disetujui pemilik 2027-01-01**, termasuk pengecualian dialog kredensial di §3.1.
Melanjutkan spek workbench `2026-12-07-country-lock-workbench-design.md` §5.14 (rancangan OCR yang ditunda) dan spek bundel `2026-11-28-country-lock-sync-bundel-design.md` §9 butir 65 dan 69. Menggantikan §6.5 spek desktop `2026-11-06-qc-desktop-country-lock-design.md` (Tesseract, kemunculan ke-7).

Penanda: **[Pemilik]** = keputusan pemilik; **[Usulan]** = pilihan perancang, boleh dikoreksi.

## 1. Tujuan dan alasan

Password pabrik perangkat tercetak di stiker dengan huruf kecil dan acak. Operator mengetiknya satu per satu, lambat dan rawan salah. Kamera membacanya, lalu hasilnya masuk ke **antrean kredensial** yang sudah ada dan dicoba otomatis lewat SSH. Berlaku untuk mode Tunggal dan Multi [Pemilik].

### Tujuan
- G1. Kredensial dari stiker masuk antrean tanpa mengetik, lewat kamera komputer **atau** ponsel [Pemilik].
- G2. Ponsel dan komputer menampilkan antrean yang sama dengan jeda yang tidak terasa [Pemilik].
- G3. Karakter mirip (`0/O`, `1/l/I`, `8/B`, `2/Z`, `5/S`, `9/g`) tidak membuat operator buntu [Pemilik].
- G4. Kamera komputer tetap berfungsi tanpa internet dan tanpa login [Usulan, mengikuti sifat Country Lock].

### Bukan tujuan
- Membaca serial, model, atau isi stiker selain username dan password.
- Mengirim gambar dari ponsel ke komputer atau server. Hanya teks yang dikirim.
- Menjalankan inject dari ponsel.
- Dua ponsel sekaligus untuk satu komputer.
- Paralel Mikrotik multi-port (dikerjakan sesudah ini [Pemilik]).

### Yang dianggap gagal
- Password masuk log, galat, database, audit, atau repositori.
- Operator harus menebak mengapa stikernya tidak terbaca.

## 2. Pendekatan

### 2.1 Koneksi ponsel ke komputer
| Pilihan | Untung | Rugi |
|---|---|---|
| **SSE + POST lewat server (dipilih)** [Pemilik 2027-01-01] | Pola, batas koneksi, dan jalur desktop sudah ada; nginx tidak diubah; sekitar 25-30 ms bolak-balik ke staging dari satu komputer | Ponsel dan komputer harus online dan login |
| WebSocket lewat server | Satu koneksi dua arah | Ubah nginx manual, jalur server dan klien baru, jeda hampir sama |
| WebRTC langsung | Jeda terkecil di Wi-Fi yang sama | Paling rumit, sering gagal beda jaringan, tetap butuh server untuk menyambungkan |

### 2.2 Mesin OCR
Diuji dengan stiker buatan (password acak 10 karakter, 40% huruf mirip, buram, miring, berbintik; 4 huruf; tinggi huruf 16-22 px). Angka ini **bukan** jaminan untuk stiker asli.

| Model | Terbaca utuh per gambar | Ukuran model |
|---|---|---|
| **Deteksi PP-OCRv6 Tiny + pengenal PP-OCRv6 Small (dipilih)** | 72/80 (dua kali uji) | 23 MB |
| PP-OCRv6 Small (keduanya) | 97/120 | 31 MB |
| PP-OCRv5 mobile (deteksi) + English (pengenal) | 91/120 | 13 MB |
| PP-OCRv6 Tiny | 63/120 | 6 MB |
| Tesseract (aplikasi lama) | 40/120 | 5 MB |

- Dipilih: pustaka `ppu-paddle-ocr` (MIT) di atas `onnxruntime-web`, deteksi PP-OCRv6 Tiny dan pengenal PP-OCRv6 Small (Apache-2.0) [Usulan]. Pemilik meminta akurasi tinggi; pengenal yang menentukan akurasi, deteksi kecil menghemat ukuran dan waktu. Contoh ujinya tidak sama dengan baris lain, jadi angkanya tidak bisa dibandingkan persis.
- Ditolak: PARSeq, karena memakai konteks bahasa yang dapat "membetulkan" teks acak secara salah.
- **Membaca berulang tidak memperbaiki huruf mirip.** Pada model terpilih, dua uji berisi 16 password masing-masing tetap punya 1 password salah walau bacaan yang sama muncul 3 dari 5 gambar atau lebih, karena kamera konsisten salah di huruf yang sama. Karena itu ada §5 (kemungkinan lain).
- Kecepatan `onnxruntime-web` WASM satu thread di komputer pengembang: deteksi Tiny 640x384 121 ms, 480x192 42 ms; pengenalan satu baris (Small) 107 ms. Ponsel belum diukur (§10).

### 2.3 Letak penghubung di komputer
- **Dipilih [Usulan]: renderer halaman Country Lock**, memakai proksi `app://qc/api/*` yang sudah ada. Renderer sudah memegang daftar antrean lengkap lewat `bridge.credentials`, dan token login tetap hanya di proses utama. Komputer tampil "online" hanya selama halaman Country Lock terbuka, sesuai kebutuhan.
- Ditolak: proses utama, karena menambah kanal jembatan dan salinan logika antrean.

## 3. Alur dan tampilan

Acuan visual: mockup `https://claude.ai/artifact/XUTQphG5ZidrarDEuhxuYc` (privat milik pemilik). Yang mengikat adalah teks di bagian ini.

### 3.1 Komputer
- Di bagian **Kredensial** panel kontrol, di atas daftar antrean: saklar **OCR Scan**. Bila menyala tampil pilihan sumber **Kamera komputer** | **Ponsel** (hanya bila jembatan desktop >= 33, §7; 2027-01-02, disetujui pemilik produk) dan baris **Format label** (§4). Saklar "Kredensial dinamis" di rancangan lama sudah tidak ada, jadi saklar OCR berdiri sendiri.
- Saklar dan sumber terakhir diingat di komputer itu [Usulan]. Kamera komputer menyala lagi sendiri saat halaman dibuka hanya bila saklar terakhir menyala.
- **Sumber Kamera komputer:** panel **Kamera OCR** tersendiri di area tengah (bukan dialog), berdampingan dengan panel web. Tetap tampil saat panel web disembunyikan, di Tunggal maupun Multi [Pemilik]. Isi: pilih kamera, putar 90 derajat, zoom, pesan status, daftar kandidat. Tombol X mematikan OCR.
- **Sumber Ponsel:** tanpa panel kamera [Pemilik]; hanya satu baris status ("Belum ada ponsel", "Ponsel terhubung", "Ponsel terhubung, sedang membaca"), tombol QR, dan tombol **Putuskan** (§6.2; 2027-01-02, disetujui pemilik produk).
- Selama saklar OCR menyala, dialog kredensial **tidak terbuka sendiri** sesudah login ditolak. Panel Kredensial menampilkan pemberitahuan dengan tombol **Ketik manual** yang membuka dialog itu [Usulan; mengecualikan keputusan pemilik 2026-12-28 selama OCR menyala].
- Panel kamera tidak boleh tertutup penampil web perangkat (`WebContentsView`): keduanya wilayah tata letak terpisah.
- Tiap baris antrean menampilkan username dan password apa adanya [Pemilik], asal (`OCR komputer`, `OCR ponsel`, `Manual`), dan keadaan: **Menunggu**, **Dicoba**, **Ditolak**, **Berhasil** + SN. Karakter rawan tertukar bergaris bawah kuning. Baris yang passwordnya dikoreksi menulis bacaan asalnya.

### 3.2 Ponsel, halaman 1: koneksi dan antrean [Pemilik]
- Rute `/ocr-scan`, butir menu **OCR Scan** di bagian Operasional, hanya tampil di ponsel, izin `countrylock: view` [Usulan].
- Halaman uji tanpa sambungan (PR 1, untuk Gerbang 1) sudah **diganti** halaman tersambung ini (2027-01-02, sesuai rencana PR 2). Akibatnya **Mulai scan** baru aktif sesudah terhubung ke komputer. Potret antrean hanya di memori halaman ponsel; yang disimpan hanya id komputer, nama, dan bukti sambungan.
- Belum terhubung: daftar komputer online milik akun yang sama, dan tombol **Scan QR di layar komputer**. Tidak ada komputer = petunjuk membuka halaman Country Lock di komputer.
- Terhubung: nama komputer dan modenya, tombol **Ganti**, format label, antrean yang sama dengan komputer (tambah, ubah, hapus), tombol **Mulai scan**. Bila potret dipotong (§6.4), di bawah antrean tertulis "N baris lain hanya di komputer" (2027-01-02, disetujui pemilik produk).
- Komputer terakhir diingat; bila masih online, langsung tersambung lagi [Usulan].

### 3.3 Ponsel, halaman 2: kamera OCR [Pemilik]
- Layar penuh bergaya dialog kamera foto yang ada: tutup, nama komputer tujuan, senter, ganti kamera depan/belakang, zoom (rel dan cubit), ketuk untuk fokus, tombol **Selesai**, jumlah antrean.
- Daftar kandidat dengan hitungan `n/5`. Layar ponsel dijaga tetap menyala selama kamera terbuka.
- Tombol kembali ponsel menutup kamera dan kembali ke halaman 1.

### 3.4 Satu kamera pada satu waktu [Usulan]
- Membuka kamera ponsel memindah sumber di komputer ke Ponsel dan mematikan kamera komputer.
- Memilih Kamera komputer menutup kamera ponsel dengan pesan "Kamera komputer sedang dipakai" dan tombol untuk mengambil alih.
- Ponsel baru menggantikan ponsel lama; yang lama diberi tahu.

### 3.5 Kandidat
- Satu **bacaan** = satu gambar yang menghasilkan username (atau nilai tetap) dan password sekaligus. Kandidat dikelompokkan menurut pasangan username + password persis.
- Pada **bacaan ke-5**, pasangan masuk antrean, daftar kandidat dikosongkan, ada pesan dan (di ponsel) getar [Pemilik untuk pola; angka 5 menggantikan kemunculan ke-7 aplikasi lama].
- Tanpa bacaan sah selama **5 detik**, daftar kandidat dikosongkan, dengan hitung mundur terlihat [Pemilik untuk pola; 5 detik = aplikasi lama].
- Mengetuk kandidat langsung memasukkannya ke antrean.
- "Baris yang sama" = username sama dan password persis sama atau hanya berbeda di huruf mirip [Usulan]:
  - baris masih **Menunggu**, **Dicoba**, atau **Berhasil**: tidak ditambah ("Sudah ada di antrean"); bila passwordnya berbeda di huruf mirip, bacaan baru menjadi alternatif pertama baris yang belum berhasil;
  - baris **Ditolak** dan bacaannya password yang sudah pernah ditolak: baris tidak berubah ("Sudah dicoba, ditolak");
  - baris **Ditolak** dan bacaannya password yang belum pernah dicoba: menggantikan passwordnya, alternatif dibuat ulang tanpa password yang sudah ditolak, kembali ke Menunggu.
  Mencoba ulang pasangan yang sama hanya lewat tindakan operator (ubah atau hapus lalu tambah).
- Paling banyak 3 kandidat teratas yang ditampilkan.
- Pesan status membedakan: belum ada teks, label tidak cocok dengan format, sedang membaca, sudah ada di antrean, kamera atau model gagal dimuat (dengan **Coba lagi**). Kegagalan menambahkan kandidat ke antrean ditulis "Gagal menambahkan ke antrean" (bukan "label tidak cocok"); mesin OCR yang gagal membaca beruntun sesudah siap dianggap gagal dimuat. Izin kamera ditolak dan kamera sibuk ditulis sebabnya (di aplikasi desktop, izin ditolak mengarah ke Setelan Windows). Kamera tersimpan yang sudah tidak ada diganti kamera bawaan.

## 4. Format label [Pemilik: cara aplikasi lama dipertahankan]

- Dua isian: **Username** dan **Password**.
- `{...}` = tulisan label yang dicari di stiker, beberapa pilihan dipisah `|`. Bawaan `{username|user}` dan `{password|pass|pw}`.
- Tanpa `{}`, misalnya `admin` = nilai tetap; stiker tidak dicari untuk isian itu.
- Besar kecil huruf pada label diabaikan. Pemisah `:`, `=`, `.`, `-`, atau spasi sesudah label diabaikan. Nilai boleh di kanan label atau tepat di bawahnya [Usulan].
- Label dicocokkan sebagai kata utuh, label terpanjang menang, sehingga `pass` tidak memotong `password`.
- Nilai adalah satu kata tanpa spasi. Simbol tidak dibuang (aplikasi lama memotongnya).
- Isian Password wajib memakai `{}` [Usulan]; password tetap sudah dilayani kredensial bawaan Merk.
- **Isi password**: "Huruf besar dan angka" (bawaan) atau "Huruf besar, kecil, dan angka". Pada pilihan pertama, huruf kecil hasil OCR diubah menjadi besar. Pilihan kedua ada karena format pabrik dapat berubah [Pemilik]; dalam uji, `l` sering terbaca `I`, sehingga 35/60 gambar terbaca utuh dibanding 54/60.
- Disimpan **per Merk di komputer itu**, berlaku langsung; perubahan dari ponsel diteruskan ke komputer [Usulan]. Ganti Merk = format Merk itu yang dipakai, di ponsel juga.

## 5. Kemungkinan lain untuk huruf mirip

- Saat kandidat masuk antrean, dibuat paling banyak **3** password alternatif:
  1. bacaan lain yang muncul di daftar kandidat dan hanya berbeda di huruf mirip, urut jumlah kemunculan;
  2. lalu satu huruf ditukar, urut `0/O`, `1/I`, `8/B`, `5/S`, `2/Z` (pada "huruf besar, kecil, dan angka" ditambah `l/I/1`, `o/O/0`, `s/S/5`, `z/Z/2`, `9/g`).
- Urutan percobaan di perangkat: bawaan Merk, semua password utama di antrean, kredensial yang diingat, baru alternatif. Alasan: alternatif adalah tebakan.
- Paling banyak **6 percobaan alternatif** per perangkat per sesi IP [Usulan]. Urutannya bergiliran: alternatif pertama semua baris yang belum berhasil, lalu alternatif kedua, dan seterusnya, supaya jatah tidak habis pada satu stiker.
- Alternatif sebuah baris dibuang begitu baris itu berhasil di perangkat mana pun, lewat password utama maupun alternatif.
- Bila jatah perangkat habis, baris yang alternatifnya belum semua dicoba tidak ditandai Ditolak; perangkatnya menampilkan "Jatah huruf mirip habis" dan menunggu operator.
- Perubahan antrean atau kemajuan alternatif tidak boleh mengulang daftar dari awal: pasangan yang sudah ditolak perangkat itu pada sesi ini tidak dikirim lagi (di Tunggal sekarang daftar diulang tiap antrean berubah). Pengecualian (perbaikan review 2027-01-02): baris yang diubah atau dihapus operator membuang ingatan penolakan pasangannya, sehingga dapat dicoba lagi (hitungan 6 alternatif tidak direset).
- Alternatif hanya dicoba setelah login ditolak. Galat jaringan tidak memicunya.
- Alternatif yang berhasil menjadi password baris itu, dan bacaan asalnya ditampilkan. Alternatif lainnya dibuang.
- Alternatif tidak tampil sebagai baris antrean dan tidak dihitung dalam jumlah antrean. Keadaan "Ditolak" baru dipakai setelah semua alternatif ditolak; selama dicoba tertulis "Coba huruf mirip 1/3".
- Mengubah baris secara manual membuang alternatifnya. Entri manual tidak mendapat alternatif sendiri; alternatif hanya datang dari hasil scan, termasuk scan yang mirip dengan baris manual (§3.5; keputusan pemilik produk 2027-01-02, disetujui pemilik; alasan: alternatif berasal dari scan operator sendiri).
- Aturan lama antrean tetap: kedaluwarsa 30 menit sejak terakhir dipakai, entri yang sedang dipakai inject tidak dapat diubah atau dihapus (pembacaan perangkat mode Tunggal tidak menahan entri), dan kredensial yang terbukti diingat terenkripsi.
- Keadaan baris di Multi: **Berhasil** bila pernah berhasil di satu perangkat; **Dicoba** bila sedang dipakai login; **Ditolak** bila percobaan terakhir ditolak dan belum pernah berhasil; selain itu **Menunggu**.

## 6. Koneksi

### 6.1 Peserta dan izin
- Komputer mendaftar saat halaman Country Lock terbuka, saklar OCR menyala, dan akun sudah masuk [Usulan]. Identitasnya id acak per instalasi; namanya nama komputer Windows.
- Ponsel memakai sesi web biasa. Keduanya wajib `countrylock: view`, diperiksa server pada tiap permintaan dan berkala pada aliran yang terbuka.
- Belum masuk atau tanpa izin di komputer: sumber Ponsel nonaktif dengan alasan; Kamera komputer tetap bisa.

### 6.2 Menyambungkan
- **Akun sama:** ponsel memilih komputer dari daftar.
- **QR:** berisi tautan `<alamat server>/ocr-scan?code=<acak>` (alamat server di pengaturan desktop, origin yang sama dengan `APP_ORIGIN`), berlaku 2 menit dan sekali pakai. Ponsel yang belum masuk diarahkan ke login lalu **kembali ke tautan yang sama** (sekarang login selalu ke Beranda dan kode hilang). Ponsel tetap harus masuk dan berizin, tetapi **akunnya boleh berbeda** [Usulan: komputer meja QC sering memakai akun bersama]. Ponsel lalu memegang bukti sambungan bertanda tangan yang berlaku 12 jam dan hanya untuk akun dan komputer itu, supaya tetap tersambung setelah server dimulai ulang. Aliran ponsel beda akun berakhir saat bukti itu kedaluwarsa. Bila akun ponsel sama dengan pemilik komputer, bukti diabaikan, juga yang sudah kedaluwarsa.
- Komputer dapat memutus ponsel (**Putuskan**). Komputer menyimpan **epoch** sambungan di `settings.json` desktop; bukti sambungan ikut menandatangani epoch itu, dan Putuskan menggantinya. Bukti lama tidak berlaku lagi, juga sesudah server restart, sehingga ponsel beda akun harus scan QR lagi (2027-01-02, disetujui pemilik produk).
- Komputer tersimpan terikat ke akun yang menyimpannya, jadi akun lain di ponsel yang sama tidak melihatnya walau sesi sebelumnya habis tanpa keluar (2027-01-02, disetujui pemilik produk). Keluar akun di ponsel membuang komputer tersimpan (id, nama, bukti sambungan), sehingga akun berikutnya di ponsel yang sama memilih ulang (2027-01-02, disetujui pemilik produk; alasan: ponsel dapat dipakai bergantian).
- Keputusan pelaksanaan 2027-01-02: Putuskan juga memutus ponsel dengan akun yang sama; ponsel itu melupakan komputer tersebut dan dapat memilihnya lagi dari daftar. Agar berlaku juga bagi ponsel yang sedang tidur saat itu, daftar komputer dan klaim QR membawa `linkId` (hash dari id komputer dan epoch, bukan epochnya) yang disimpan ponsel dan dikirim pada alirannya; `linkId` basi dari akun pemilik dijawab "diputus".

### 6.3 Pesan
- Komputer adalah **sumber kebenaran** antrean. Ia mengirim potret (id sesi antrean, mode, Merk, format, sumber, antrean beserta keadaannya; dipotong sesuai §6.4) saat ponsel tersambung dan tiap berubah. Perintah ubah dan hapus membawa id sesi itu; dari sesi lama ditolak, karena nomor baris dipakai ulang sesudah aplikasi dibuka ulang (2027-01-02, disetujui pemilik produk).
- Ponsel mengirim perintah: tambah, ubah, hapus, ubah format, kamera dibuka/ditutup. Tidak ada perintah lain.
- Keputusan pelaksanaan 2027-01-02: perintah tambah punya tanda opsional `manual: true` untuk password yang diketik di ponsel, sehingga tidak dibuatkan alternatif (mengikuti §5).
- Keputusan pelaksanaan 2027-01-02: potret membawa nomor urut; server membuang potret yang tiba sesudah potret yang lebih baru.
- Server hanya meneruskan antara peserta sambungan yang sama. Server tidak menyimpan isi pesan, juga tidak di memori setelah diteruskan.
- Tiap perintah ponsel punya id. Komputer membalas tiap id (diterima, sudah ada, atau ditolak beserta alasannya) dan mengabaikan id yang sudah diproses, juga setelah baris itu diubah atau dihapus. Ponsel menandai "Mengirim" dan mengirim ulang hanya id yang belum dibalas. Perintah tertunda hanya di memori halaman.
- Menambah ulang pasangan yang sudah ada tidak dilakukan, karena di Multi itu memicu login ulang pada perangkat yang daftarnya sudah habis. Ini juga berlaku bagi password yang diketik di ponsel dan sama dengan alternatif huruf mirip yang sudah ditolak: daftar kredensial jembatan membawa `rejected` (tetap jembatan v33 karena v33 belum dirilis; 2027-01-02, disetujui pemilik produk). Ketikan manual di komputer tetap boleh mencoba ulang.
- Mengubah atau menghapus dari ponsel berlaku sama seperti di komputer, termasuk membuang sandi yang diingat di disk [Usulan].
- Aliran di komputer lewat proksi renderer adalah pemakaian baru (aliran notifikasi desktop memakai proses utama). Tidak memakai `Last-Event-ID`: tiap sambungan dimulai dengan potret utuh.
- Aliran terputus = kedua sisi menyambung ulang sendiri; ponsel menulis "Menyambungkan lagi" dan tetap dapat membaca stiker.
- Komputer dianggap offline setelah alirannya hilang 10 detik; selama jeda itu ia tetap ada di daftar komputer. Bila komputer menyambung lagi, ponsel yang masih terpasang diberi `ready` lagi agar melaporkan ulang kamera yang terbuka.
- Aliran yang antrean keluarnya melewati 128 KB (klien berhenti membaca) diputus dan antreannya dibuang; klien menyambung ulang dan mendapat potret utuh.
- Asumsi yang sudah berlaku di notifikasi dipakai lagi: satu proses server, keadaan di memori, detak 5 detik. Batas koneksinya terpisah dari notifikasi agar tidak saling menutup.
- Batas koneksi: 500 total, dan per akun 3 komputer serta 5 ponsel. Sambungan di atas batas ditolak, bukan menggusur yang lama (penggusuran membuat keduanya bergantian menyambung); menyambung ulang ke komputer yang sama tidak dihitung; komputer dihitung per komputer, termasuk selama jeda offline. Yang ditolak dijawab 429 dan menulis "Akun ini sudah dipakai di 3 komputer" atau "5 ponsel", lalu tetap mencoba lagi (2027-01-02, disetujui pemilik produk; alasan: tanpa alasan, penolakan tampak seperti gangguan) (2027-01-02, disetujui pemilik produk; alasan: satu akun tidak boleh menghabiskan slot semua pengguna).

### 6.4 Batas
Pesan maks. 64 KB; username 128 dan password 256 karakter tanpa karakter kontrol; antrean yang dikirim maks. 100 baris; 20 pesan per detik per sambungan. Potret yang melebihi 100 baris atau 64 KB dipotong dari belakang, dan ponsel menulis "N baris lain hanya di komputer" (2027-01-02, disetujui pemilik produk).

Keputusan pelaksanaan 2027-01-02: isian format label (§4) dibatasi sama, Username 128 dan Password 256 karakter, karena potret dengan format lebih panjang ditolak.

## 7. Jembatan desktop

Versi 32 untuk kamera komputer dan **33** (`OCR_LINK_BRIDGE_VERSION`) untuk ponsel; `UI_MIN_BRIDGE_VERSION` tetap 12 (v33: 2027-01-02, disetujui pemilik produk; alasan: v32 sudah ada di `dev` dan menolak asal selain `ocr-computer`). Jembatan di bawah 32 = saklar OCR tidak tampil. Jembatan 32 = saklar dan kamera komputer jalan, sumber Ponsel tidak tampil.
- `credentials.add` menerima alternatif dan asal.
- `credentials.list` memuat asal, keadaan, kemajuan alternatif, bacaan asal, dan password yang sudah ditolak (`rejected`).
- v33: `ocrLink.identity` (id komputer acak, nama komputer untuk daftar di ponsel, epoch, id sesi antrean) dan `ocrLink.rotate` (epoch baru); `credentials.addScan` menerima asal `ocr-phone`.

Aturan kolam dan pembuatan alternatif adalah logika murni di `countrylock/src/`, dipakai Tunggal dan Multi. Penguraian teks OCR menjadi pasangan dan hitungan kandidat juga murni dan dipakai komputer dan ponsel, satu definisi.

## 8. Model dan pemuatan

- Model, kamus, dan WASM OCR **tidak masuk manifest pembaruan UI desktop** [Usulan]. Di desktop ikut installer dan disajikan lewat `app://qc`; ponsel mengambilnya dari server QC. Alasan: pembaruan UI mengunduh ulang semua berkas manifest dengan batas 60 detik per berkas, sehingga installer lama akan ikut terbebani tiap pembaruan. Akibatnya mengganti model perlu installer baru. Tidak ada unduhan dari Hugging Face atau CDN saat aplikasi berjalan (bawaan pustaka menguduh dari sana dan harus dimatikan).
- Berkas model (23 MB) disimpan di repositori dengan berkas lisensinya [Usulan: build production tidak boleh bergantung pada situs luar].
- Dimuat hanya saat kamera OCR pertama dibuka, dengan kemajuan unduhan, lalu disimpan peramban. Tidak masuk pra-cache PWA; anggaran pra-cache tetap 5,5 MB.
- Runtime, WASM, dan model adalah satu **versi aset OCR**. JavaScript OCR ikut pembaruan UI sedangkan WASM ikut installer, jadi versinya diperiksa saat dimuat; tidak cocok = "Perbarui aplikasi desktop", Kamera komputer nonaktif.
- `app://qc` menyajikan aset ini dari installer juga saat UI aktif berupa bundel unduhan.
- OCR berjalan di Web Worker supaya kamera tetap lancar, satu gambar pada satu waktu, gambar terbaru yang diambil. CSP desktop tidak dilonggarkan selain yang dibutuhkan worker dari asal sendiri.
- WebGPU dipakai hanya bila terbukti hasilnya sama dengan WASM; bila ragu, WASM.
- Installer desktop bertambah sebesar model ditambah WASM.

## 9. Keamanan dan privasi

- Password melewati server lewat HTTPS, tidak ditulis ke database, log, audit, galat, atau `localStorage`. Ada tes sentinel yang menegakkannya.
- Gambar kamera tidak pernah keluar dari perangkat yang membacanya.
- Ponsel yang tersambung melihat semua password di antrean komputer. Ini sifat yang diminta ("sinkron dengan desktop") [Pemilik].
- Daftar komputer hanya memuat milik akun sendiri. Id komputer, kode, atau bukti yang salah dijawab seragam "tidak ditemukan"; percobaan kode yang salah dibatasi lajunya.
- Permintaan yang mengubah wajib header CSRF seperti rute lain. Semua respons `no-store`.
- Komputer memvalidasi ulang setiap perintah ponsel; isinya diperlakukan sebagai data tak tepercaya.
- Foto stiker asli tidak boleh masuk repositori (repositori publik).

## 10. Pengujian dan gerbang

- **Gerbang 1** (semula sebelum mengerjakan UI ponsel; sejak 2027-01-02 tidak lagi menahan pengerjaan PR 2, dan dinilai begitu perangkat tersedia; keputusan pemilik; alasan: belum ada perangkat uji, menunggu membuat fitur lama selesai; risiko yang diterima: bila ponsel ternyata terlalu lambat, UI ponsel sudah terlanjur dibangun): percobaan di ponsel Android dan iPhone dengan stiker asli. Lulus bila satu stiker yang jelas masuk antrean dalam **5 detik** sejak diarahkan. Bila tidak lulus, coba berurutan: gambar lebih kecil, hanya area bidik, lalu model yang lebih kecil; hasilnya dilaporkan ke pemilik sebelum lanjut. Ambang 5 bacaan tidak diturunkan tanpa persetujuan pemilik. Pemilik yang menguji. Kamera komputer cukup diuji dengan webcam [Usulan].
- Halaman uji tidak menghitung lama baca (keputusan pemilik 2027-01-02; alasan: saat "diarahkan" tidak dapat diketahui kamera, jadi angka otomatis menyesatkan). Batas 5 detik dinilai pemilik sendiri; halaman hanya menampilkan ukuran bingkai dan milidetik per bingkai. Sejak halaman tersambung menggantikan halaman uji (2027-01-02), gerbang di ponsel butuh komputer online dengan desktop berjembatan 33.
- Gerbang yang sama memastikan: `ppu-paddle-ocr` berjalan di Web Worker pada Chrome, Safari iOS, dan Electron; SSE dapat dibaca lewat `app://qc`; dan percobaan login ditolak sebanyak kasus terburuk (bawaan Merk + antrean + yang diingat + 6 alternatif) di Mikrotik dan Ubiquiti tidak mengunci akun. Bila mengunci, jatah diturunkan dan dilaporkan ke pemilik.
- Bukti SSE lewat `app://qc` (2027-01-02, Electron 45.0.0, `createApiProxy` asli, token palsu, server lokal): bingkai tiba bertahap (selang 1 detik). `AbortController.abort()` dan `location.reload()` **tidak** memutus sambungan ke server (ditunggu 20 detik) karena `request.signal` di `protocol.handle` tidak pernah aktif; hanya `cancel` pada body respons yang dipanggil. Perbaikan kandidat yang diuji di spike (cancel body memicu `AbortController` untuk `net.fetch`): putus dalam 7 ms (abort) dan 19-22 ms (reload). Perbaikan itu **sudah diterapkan** di `desktop/src/main/api-proxy.ts` (`abortOnCancel`; 2027-01-02, disetujui pemilik produk). Angka milidetik di atas dari spike, bukan dari kode yang diterapkan. Diulang dengan kode proksi yang di-commit (Electron asli, tanpa pembungkus): putus 7 ms (abort) dan 16 ms (reload). Batas yang diketahui: abort sebelum header respons tiba tidak sampai ke server (ditunggu 20 detik); aliran SSE langsung mengirim header, dan potret yang terlambat dibuang lewat nomor urut.
- Tes murni: penguraian format, hitungan kandidat, pembersihan 5 detik, alternatif, urutan percobaan di Tunggal dan Multi.
- Tes server: isolasi antarakun, kode sekali pakai, izin dicabut saat aliran terbuka, batas, sentinel password.
- Tes web: sinkron dua arah, kirim ulang, ganti sumber, putus dan sambung.
- Uji nyata dicatat di `docs/e2e-checklist-desktop.md` bagian baru.

## 11. Yang diserahkan ke builder
Nama rute dan bentuk pesan, struktur berkas, cara menyimpan alternatif di kolam, ukuran gambar dan jeda antar gambar OCR, tampilan rinci, dan urutan task. Fitur boleh dibagi dua PR: (1) kamera komputer, format, kandidat, alternatif; (2) ponsel.

## 12. Dokumen yang ikut diubah
Saat dikerjakan: §6.5 dan §9 spek desktop, §5.14 spek workbench, butir 65 dan 69 spek bundel, `CLAUDE.md`, checklist uji, fragmen changelog server dan desktop.
