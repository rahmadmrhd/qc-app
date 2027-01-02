# Checklist uji manual: QC App Desktop (Country Lock + seluruh halaman web)

Dijalankan pemilik pada perangkat nyata sebelum Fase 2 ditulis (rencana `docs/superpowers/plans/2026-11-06-qc-desktop-country-lock-fase-0-1.md` Task 18, dan `docs/superpowers/plans/2026-11-12-qc-desktop-penuh-login-bearer-ui-hibrid.md` Task H8). Kolom **Hasil** dikosongkan: isi dengan Lulus / Gagal beserta catatan (tanggal, versi aplikasi, temuan). Temuan yang menyimpang dari spek (`docs/superpowers/specs/2026-11-06-qc-desktop-country-lock-design.md`) menunggu keputusan pemilik; jangan diperbaiki sepihak.

## Prasyarat

- Laptop Windows 10/11 x64 **bersih** (tanpa Node, Bun, atau Git) dan satu laptop/PC lain sebagai pembanding berisi **aplikasi WPF Country Lock lama**.
- Installer: `desktop/dist-app/QC-App-Setup-<versi>-<arch>.exe` (`<arch>` = `x64` atau `arm64`; dibuat `bun run build:desktop`, atau diunduh dari Drive hasil `release.yml`; pasang per pengguna, tanpa hak admin). Untuk uji tanpa installer: `bun run build && bun run --cwd desktop pack`, lalu `desktop/dist-app/win-unpacked/QC App.exe`.
- Bundel Country Lock: server uji (staging atau production) dengan bundel v1 yang sudah terbit lewat impor sekali pakai, dan build desktop dengan `CATALOG_TOKEN` yang sama dengan `DESKTOP_CATALOG_TOKEN` server. Komputer uji tidak perlu folder paket apa pun.
- Router jump Mikrotik (alamat sesuai `settings.router.ip` di bundel aktif) dan perangkat uji: satu Ubiquiti dan satu Mikrotik, keduanya **bukan** perangkat produksi.
- Akun QC terdaftar di server (staging `https://qc-dev.rhd.my.id` atau production `https://qc.rhd.my.id`) dan peramban sistem yang dapat login Google.
- **Gerbang spike perangkat nyata sudah lulus** (`docs/superpowers/spikes/2026-11-hardware-spike.md`, rencana Fase 0-1 Task 9 Step 6) sebelum bagian D dijalankan.
- Folder data aplikasi (`userData`, di bawah `%APPDATA%`) berisi `settings.json` (alamat server), `auth.json` (token terenkripsi), `pending.db`, `countrylock\` (bundel Country Lock tersimpan), dan `ui\` (bundel UI terunduh). Hapus folder ini untuk mengulang dari keadaan bersih.

Kata sandi perangkat tidak boleh muncul di layar progres, log, atau berkas mana pun; periksa di setiap langkah inject.

## A. Pemasangan dan Country Lock tanpa server

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| A1 | Di laptop bersih, jalankan `QC App Setup <versi>.exe` | Terpasang per pengguna tanpa permintaan hak admin; pintasan tersedia; aplikasi terbuka | |
| A2 | Di mesin yang sama jalankan `"QC App.exe" --smoke` dari folder pasang | Mencetak JSON dengan `node` berawalan `24.`, `ssh2: true`, `sqlite: true` | |
| A3 | Jalankan `"QC App.exe" --smoke-ui` | Mencetak `{"bridgeVersion":N}` (N sama dengan `BRIDGE_VERSION` di `countrylock/src/bridge-channels.ts`) lalu keluar | |
| A4 | Putuskan jaringan (atau pastikan server tak terjangkau), hapus folder `userData`, buka aplikasi | Aplikasi terbuka dari UI dasar tanpa galat fatal; tidak ada layar kosong | |
| A5 | Di komputer tanpa bundel dan tanpa server, buka Country Lock (menu atau `app://qc/country-lock`) tanpa login | Halaman tampil tanpa meminta login, tanpa meminta folder atau `config.QC`; keadaan "belum ada bundel" dengan alasan | |
| A6 | Di komputer tanpa bundel, server terjangkau, buka Country Lock | Dialog sinkron terkunci tampil dan bundel terunduh; setelah selesai nomor bundel tampil di baris judul; `sha256` setiap berkas cocok | |
| A7 | Tutup lalu buka aplikasi dengan server mati (bundel sudah ada) | Bundel terakhir yang utuh tetap dipakai; sinkron gagal hanya sebagai status, bundel tidak berubah | |
| A8 | Tutup lalu buka aplikasi dengan server hidup dan bundel sudah sama | Tidak ada unduhan ulang bila nomor sama (manifest 304); Country Lock siap dipakai tanpa memilih folder | |

## B. Login Bearer lewat peramban sistem

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| B1 | Dengan server menyala, buka halaman selain Country Lock | Diarahkan ke layar login desktop (bukan layar login web biasa) | |
| B2 | Klik tombol login | Jendela kecil bergaya popup (mode aplikasi Chrome/Edge bila peramban bawaan salah satunya; selain itu peramban biasa) terbuka di halaman login Google server; aplikasi menampilkan "Lanjutkan login di browser…" | |
| B3 | Selesaikan login Google di jendela popup | Peramban kembali ke `http://127.0.0.1:<port>/callback?...` dan menampilkan "Login berhasil" (jendela mencoba menutup sendiri; tanpa dialog "Buka aplikasi ini?"); aplikasi masuk ke beranda tanpa muat ulang manual. Tanpa registrasi `qc://` (mis. `electron .`) tetap berhasil | |
| B4 | Periksa URL peramban dan layar aplikasi | Tidak ada token/kode yang tampil di aplikasi; `auth.json` di folder `userData` tidak memuat token polos | |
| B5 | Tutup dan buka aplikasi | Tetap masuk (token terenkripsi bertahan) | |
| B6 | Klik tautan `qc://auth?code=x&state=yyyyyyyy` (atau salin ulang tautan B3 yang sudah dipakai) saat tidak ada login berjalan | Diabaikan: tidak ada perubahan status login, tidak ada galat yang tampil | |
| B7 | Mulai login, jangan selesaikan; mulai login kedua; selesaikan tautan dari login pertama | Tautan login pertama diabaikan; hanya login terbaru yang dapat selesai | |
| B8 | Selesaikan login, lalu buka tautan callback yang sama sekali lagi | Callback kedua diabaikan; status tetap masuk | |
| B9 | Tunggu lebih dari 10 menit setelah mulai login, lalu buka tautan callback | Diabaikan; login harus dimulai ulang | |
| B10 | Nonaktifkan akun di server (admin), lalu muat ulang halaman | Kembali ke layar login (token ditolak server, token lokal dihapus) | |

## C. Semua halaman web dan logout

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| C1 | Buka satu per satu semua menu (Item, Merk, Handover, QR Code, Stiker, Postel, Akses, dst.) | Setiap halaman terbuka dan datanya termuat | |
| C2 | Buat/ubah satu data (mis. merk uji) dan unggah satu gambar item ukuran ~5 MB | Tersimpan; gambar tampil kembali | |
| C3 | Unduh satu berkas (mis. PDF QR atau lampiran Postel) | Berkas terunduh utuh | |
| C4 | Dari DevTools (bila dapat dibuka) jalankan `fetch('/api/openapi.json')` dan `fetch('/auth/login')` | Ditolak 403 `application/problem+json`; hanya `/api/v1/*`, `/api/ping`, `/auth/logout` yang diteruskan | |
| C5 | Menu Country Lock tampil di sidebar | Section "Country Lock" (butir Country Lock, Berkas, Pengaturan, Firmware, Bundel, Impor; sejak Fase 1b bukan lagi di Pengaturan > Sistem) tampil hanya bila peran memberi izin Country Lock (modul `countrylock`), baik di desktop maupun di peramban | |
| C6 | Logout | Kembali ke layar login; `auth.json` terhapus; Country Lock tetap dapat dibuka tanpa login | |
| C7 | Login ulang | Berhasil seperti B2-B3 | |

## D. Country Lock dengan perangkat nyata

Jalankan hanya setelah gerbang spike lulus. Selalu bandingkan dengan aplikasi WPF lama pada perangkat sejenis.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| D1 | Pilih merk Ubiquiti dan firmware yang sesuai; hubungkan perangkat Ubiquiti | Ping perangkat dan router jump hijau; serial terbaca otomatis tiap ping sukses | |
| D2 | Klik baca info | Model, serial, dan negara tampil; kredensial salah memunculkan "Permission denied!!!" (bukan galat jaringan umum) | |
| D3 | Inject Ubiquiti (manual) | Progres bergerak (menghubungkan, mengirim, berjalan, selesai); tiap baris tampil bersama keluarannya; baris gagal (kode keluar bukan 0) menghentikan inject, baris berikutnya tidak dikirim, dan hasil akhir menyebut nomor baris; setelah perangkat reboot negara terkunci ke **Indonesia**, sama dengan hasil aplikasi WPF lama pada perangkat sejenis | |
| D4 | Ulangi D1-D3 untuk perangkat Mikrotik | Hasil sama dengan aplikasi WPF lama (negara terkunci, skrip RouterOS berjalan sampai selesai) | |
| D4b | Inject Mikrotik sampai baris reboot target, dengan target sungguhan | Progres menyebut target memutus sambungan karena reboot, inject berlanjut dan berhasil; dengan target yang dicabut sebelum baris itu = gagal | |
| D5 | Selama inject, periksa layar progres dan seluruh teks yang tampil (baris, stdout, dan stderr) | Kata sandi tidak muncul (diganti `****`), juga bentuk yang di-escape; baris yang tampil tanpa awalan `export` dan tanpa penanda `:put`; tidak ada urutan kendali terminal mentah | |
| D6 | Mulai inject lalu klik batal | Inject berhenti, status "dibatalkan", dapat dimulai lagi | |
| D7 | Nyalakan auto-inject dan sambungkan perangkat baru | Inject berjalan otomatis sekali; setelah sukses interface bridge router berganti ke berikutnya | |
| D8 | Sambungkan lagi perangkat dengan serial yang **sudah** tercatat di pending | Tidak di-auto-inject; tampil sebagai "sudah terdaftar"; inject manual tetap mungkin dan mencatat waktu inject ulang pada entri yang sama | |
| D9 | Cabut perangkat saat inject berjalan | Putus dianggap sukses hanya bila terjadi saat baris perintah terakhir berjalan (perangkat reboot atau `fwupdate`); putus di baris lain = gagal dengan nomor baris; router Mikrotik yang diam tanpa menutup sambungan = gagal sesudah batas 2 menit per baris; tidak ada hang | |
| D10 | Tutup paksa aplikasi (Task Manager > Akhiri tugas) saat ada beberapa entri pending, lalu buka lagi | Semua entri pending masih ada (`pending.db`) | |
| D11 | Hapus satu entri pending | Entri hilang dan tetap hilang setelah aplikasi dibuka ulang | |

## E. Server mati dan pembaruan UI

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| E1 | Matikan server (atau putuskan jaringan) saat aplikasi terbuka dan sudah masuk | Halaman selain Country Lock menampilkan pesan "tidak dapat terhubung"; aplikasi tidak crash | |
| E2 | Pada keadaan E1, buka Country Lock dan lakukan ping/baca info/inject | Berjalan normal (tidak bergantung server) | |
| E3 | Nyalakan server kembali | Halaman lain pulih tanpa memulai ulang aplikasi | |
| E4 | Prasyarat: aplikasi dibangun dengan `UI_PUBLIC_KEY_PEM` terisi (kunci publik disuntikkan saat build; `docs/desktop-ui-signing.md`, log build mencetak sidiknya) dan server menyajikan manifest bertanda tangan kunci pasangannya. Deploy versi web baru ke staging, buka aplikasi, tunggu pemeriksaan (saat dibuka, saat jendela fokus, atau sampai 1 jam) | Bundel baru terunduh di `userData\ui\versions\`; UI baru terpakai pada peluncuran berikutnya atau setelah tombol "Muat ulang" (spanduk muat ulang menyusul di web); tidak diterapkan saat inject berjalan | |
| E5 | Aplikasi dibangun tanpa `UI_PUBLIC_KEY_PEM` (build dev/`pack`; build rilis `dist` menolak ini) | Tidak ada unduhan UI; aplikasi tetap memakai UI dasar tanpa galat | |
| E6 | Rusak-kan bundel di server uji (ubah satu berkas tanpa menandatangani ulang, atau pakai manifest bertanda tangan kunci lain) | Bundel ditolak; UI aktif tidak berubah; tidak ada berkas setengah jadi di `userData\ui\staging` | |
| E7 | Terapkan bundel yang sengaja gagal dimuat (uji pengembang) dua kali berturut-turut | Aplikasi kembali ke bundel sebelumnya, lalu ke UI dasar; versi itu tidak diunduh ulang | |

## F. Tautan protokol dan instans tunggal

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| F1 | Di peramban biasa buka halaman Country Lock web | Menampilkan ajakan membuka aplikasi desktop (tautan `qc://country-lock`), bukan jembatan | |
| F2 | Klik tautan itu dengan aplikasi tertutup | Aplikasi terbuka di halaman Country Lock | |
| F3 | Klik lagi dengan aplikasi sudah terbuka | Tidak ada jendela kedua; jendela yang ada fokus | |
| F4 | Buka `qc://lain`, `qc://country-lock/x`, atau `qc://country-lock?a=1` | Diabaikan (tidak membuka rute apa pun) | |

## G. Notifikasi desktop (SSE) dan tray

Prasyarat: masuk di aplikasi desktop; satu akun lain (peramban biasa atau perangkat lain) yang dapat membuat task/komentar di lokasi yang sama.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| G1 | Buka menu profil | Tidak ada butir "Notifikasi push" (hanya di peramban); tidak ada dialog/banner izin push | |
| G2 | Dengan jendela QC App TIDAK fokus (terminimalkan atau pindah ke aplikasi lain), akun lain menulis komentar pada task di lokasi Anda | Dalam hitungan detik muncul notifikasi Windows berjudul "<nama> mengomentari task <nomor>" dengan cuplikan isi | |
| G3 | Klik notifikasi | Jendela QC App tampil dan fokus, lalu membuka halaman Serah Terima task itu | |
| G4 | Tutup jendela (X) | Jendela hilang, ikon QC App tetap di tray, balon "QC App tetap berjalan" muncul sekali; proses tidak berhenti | |
| G5 | Dengan jendela tersembunyi, akun lain menulis komentar lagi | Notifikasi Windows tetap muncul; klik membuka jendela lagi | |
| G6 | Klik ikon tray, lalu pilih "Keluar" dari menu tray | Klik membuka jendela; "Keluar" menutup aplikasi sepenuhnya (ikon tray hilang) | |
| G7 | Matikan jaringan 30 dtk, buat komentar dari akun lain, nyalakan jaringan | Aplikasi tersambung ulang sendiri; komentar yang masih di bawah 10 menit muncul sebagai notifikasi (sekali, tanpa ganda) | |
| G8 | Keluar dari akun (menu profil), lalu tutup jendela | Aplikasi benar-benar tertutup (bukan ke tray); tidak ada notifikasi lagi untuk akun itu | |
| G9 | Cabut izin lokasi akun dari admin, lalu akun lain menulis komentar di lokasi itu | Tidak ada notifikasi untuk akun yang dicabut | |
| G10 | Buka aplikasi di dua perangkat dengan akun yang sama | Keduanya menerima notifikasi (batas 3 koneksi per akun) | |
| G11 | Buka akun yang sama di peramban biasa dengan 4 tab sekaligus, lalu akun lain menulis komentar | Notifikasi Windows di aplikasi desktop tetap muncul (aliran web punya bucket terpisah dan tidak menggusur desktop); keempat tab peramban lonceng-nya berubah dalam hitungan detik | |
| G12 | Di aplikasi desktop dengan jendela TIDAK fokus, akun lain menulis komentar lalu amati lonceng di header | Notifikasi Windows DAN angka/daftar lonceng di header berubah bersamaan dalam hitungan detik, tanpa muat ulang (sinyal jembatan v4 dari proses utama; lonceng desktop sengaja tidak membuka aliran SSE sendiri) | |
| G13 | Tutup jendela ke tray, akun lain menulis komentar, lalu buka jendela dari tray | Lonceng sudah memuat notifikasi baru (tanpa menunggu polling) | |
| G15 | Dengan jendela QC App TERLIHAT dan FOKUS (jangan pindah jendela), akun lain menulis komentar | TIDAK ada popup Windows (dilewati karena Anda sedang melihat aplikasi), tetapi angka/daftar lonceng di header berubah dalam hitungan detik; pindah ke aplikasi lain lalu komentar berikutnya memunculkan popup lagi | |
| G14 | Pasang UI baru (bundel) di aplikasi desktop berjembatan lama v3 | UI tetap berjalan dan lonceng berubah lewat polling sekitar 10 detik (tanpa galat di konsol); pembaruan UI tidak terhenti | |

## H. Serah-terima Country Lock dari peramban

Prasyarat: aplikasi desktop terpasang dengan `qc://` terdaftar (atau `QC_DEV_REGISTER_PROTOCOL=1`); dua akun, keduanya berizin Country Lock; staging (production belum punya rute login desktop).

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| H1 | Di peramban, login sebagai akun A tanpa izin Country Lock | Butir Country Lock tidak ada di sidebar; membuka `/country-lock` lalu menekan tombol menampilkan pesan belum punya izin | |
| H2 | Beri izin Country Lock, muat ulang, tekan butir Country Lock di sidebar (desktop belum login) | Peramban menawarkan membuka QC App; aplikasi desktop terbuka di Country Lock, langsung masuk sebagai akun A tanpa dialog | |
| H3 | Ulangi H2 saat desktop sudah login sebagai akun A | Aplikasi desktop hanya membuka Country Lock; tidak ada dialog | |
| H4 | Di peramban login sebagai akun B, tekan butir Country Lock (desktop masih akun A) | Dialog "Peramban masuk sebagai B, sedangkan aplikasi desktop sedang masuk sebagai A" dengan tombol "Lanjut sebagai B" dan "Tetap dengan A" (bawaan Tetap) | |
| H5 | Pilih "Tetap dengan A" | Country Lock terbuka, akun desktop tetap A | |
| H6 | Ulangi H4, pilih "Lanjut sebagai B" | Halaman dimuat ulang; akun desktop kini B; data akun A tidak terlihat | |
| H7 | Salin tautan `qc://country-lock?handoff=...` dari H2, buka lagi setelah lewat 60 detik atau untuk kedua kalinya | Dialog "Tautan dari peramban sudah kedaluwarsa"; akun tidak berubah | |
| H8 | Jalankan inject Country Lock (perangkat nyata), lalu tekan butir Country Lock di peramban | Dialog "Country Lock sedang berjalan"; inject tidak terganggu | |
| H9 | Tekan butir Country Lock di peramban saat aplikasi desktop belum terpasang | Tidak ada yang terbuka; halaman `/country-lock` tetap tampil dengan tombol "Buka di aplikasi desktop" | |

## I. Katalog Tipe offline

Prasyarat: server (staging) sudah memuat rute katalog dengan `DESKTOP_CATALOG_TOKEN` terisi di `.env` VPS; build desktop dibuat dengan env `CATALOG_TOKEN` bernilai SAMA (`CATALOG_TOKEN=... bun run build:desktop`). Minimal satu item `isCountryLock` aktif dengan instruksi stiker.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| I1 | Buka aplikasi desktop (tanpa login) dengan server terjangkau, buka Country Lock | Baris judul halaman Country Lock menampilkan tombol sinkron dengan "Sinkron terakhir: <waktu>" (dan tombol itu TIDAK ada di navbar/halaman lain) (layar lebar; di layar sempit hanya ikon, waktu ada di tooltip); panel "Katalog Tipe" TIDAK ada; dropdown Tipe, Business Unit, dan Lokasi tampil di form inject | |
| I2 | Pilih Merk, buka dropdown Tipe dan ketik sebagian nama | Hanya Tipe milik merk itu yang tampil dan tersaring sesuai ketikan | |
| I3 | Matikan jaringan (atau hentikan server), tutup lalu buka aplikasi, buka Country Lock | Dropdown Tipe, BU, dan Lokasi tetap terisi dari cache; tombol sinkron di halaman Country Lock berwarna amber dan tooltipnya "Tidak dapat terhubung ke server" tanpa menghapus katalog | |
| I4 | Ubah instruksi/stiker sebuah item di web, tunggu deploy/memo server (30 dtk), tekan Sinkronkan | Perubahan muncul; gambar baru terunduh | |
| I5 | Build desktop tanpa `CATALOG_TOKEN` | Tombol sinkron di navbar dan dropdown Tipe/BU/Lokasi tidak tampil; Country Lock tetap berjalan seperti biasa | |
| I6 | Build dengan `CATALOG_TOKEN` salah | Setelah menekan tombol sinkron: tooltipnya "Server menolak sinkron"; tidak ada galat lain | |
| I7 | Hapus berkas di `<userData>/catalog/files/`, tekan Sinkronkan | Berkas yang hilang diunduh ulang | |
| I8 | Di web, buka item Country lock (mis. Ubiquiti AF-5XHD), pilih Firmware (mis. AF-5XHD), simpan; di desktop tekan Sinkronkan, pilih Merk lalu Tipe itu di dropdown Tipe | Firmware terisi (AF-5XHD) dan terkunci; mengosongkan Tipe (x) atau mengganti Merk membuka Firmware | |
| I9 | Pilih Tipe yang firmware-nya kosong atau kodenya tidak punya skrip di bundel aktif | Alasan tampil; Firmware kosong dan tetap dipilih manual | |
| I11 | Inject berhasil dengan Tipe terpilih, lalu lihat daftar antrean pending | Kolom Tipe memuat nama Tipe (bukan "-"); tanpa Tipe terpilih kolom tetap "-" | |
| I12 | Pilih Tipe yang punya satu BU; lalu Tipe yang punya dua BU; lalu Tipe tanpa BU | BU terisi sendiri pada Tipe satu BU; pada Tipe dua BU kosong dan hanya dua BU itu yang ditawarkan; pada Tipe tanpa BU kolom BU nonaktif dan kosong | |
| I13 | Pilih BU dan Lokasi, inject, lalu lihat daftar pending; tutup dan buka lagi aplikasi | Kolom BU dan Lokasi memuat "<kode> - <nama>"; setelah dibuka lagi pilihan terakhir masih terpilih | |
| I14 | Matikan jaringan, buka aplikasi, inject dengan BU dan Lokasi terpilih | Pilihan BU/Lokasi tetap tersedia dari cache dan tercatat di pending | |
| I15 | Ubah nama sebuah lokasi di web (atau nonaktifkan), tekan tombol sinkron di halaman Country Lock | Pilihan Lokasi mengikuti perubahan; lokasi nonaktif hilang dan pilihan lama yang sudah tak ada dibuang | |
| I16 | Munculkan dialog Kredensial perangkat (tombol Kredensial) | Password tampil apa adanya, tidak tersamar | |
| I17 | Biarkan salah satu dari Merk/Tipe/Firmware/BU/Lokasi kosong, sambungkan perangkat | Tombol Inject nonaktif (field wajib bertanda merah, tanpa pesan "Wajib diisi"); dengan Auto Inject menyala perangkat TIDAK diinject sampai form lengkap, lalu jalan sendiri | |
| I18 | Hapus folder `<userData>/catalog`, buka aplikasi tanpa jaringan | Inject nonaktif; field Tipe menulis "Belum tersinkron" | |
| I19 | Inject beberapa perangkat dengan Tipe, BU, dan Lokasi terpilih (sudah login, akun ber-`serial: edit`) | Tiap serial muncul sebagai baris di tab "Draft Serial" di halaman (form Catat tidak ada di halaman); setelah tombol "Catat Serial Number" ditekan, dialog menampilkan baris yang sama dengan kolom Serial berupa teks terkunci (tooltip "Serial dari perangkat, tidak dapat diubah"); Item = Tipe, BU dan Lokasi sesuai form | |
| I20 | Di dialog Catat Serial Number: tambah serial manual lewat Default (Item, BU, Lokasi) + kolom scan/tempel; ubah massal dan Ubah baris pada baris campuran | Baris manual masuk ke tabel yang sama dan serialnya dapat diubah; baris hasil inject tetap terkunci di tabel dan dialog Ubah baris | |
| I21 | Item wajib foto bukti: tambah foto lewat Ubah baris (kamera atau berkas) lalu Simpan ke staging | Foto terunggah lewat proksi Bearer (tidak gagal multipart), Simpan sukses, serial muncul di halaman Serial Number web dengan asal Country Lock dan foto bukti | |
| I22 | Tutup aplikasi dengan baris di draft, buka lagi; juga coba tanpa login dan dengan akun tanpa izin `serial: edit` | Draft utuh setelah dibuka lagi; tanpa login/izin: ringkasan hanya-baca dengan alasan, inject tetap jalan dan menambah baris; entri pending lama (jika ada) pindah ke draft | |
| I23 | Draft penuh (1000 baris) atau berkas `draft.db` dirusak sengaja | Penuh: Inject dan Auto Inject nonaktif dengan alasan; rusak: galat tampil, Inject nonaktif, draft tidak ditimpa | |
| I10 | Di web, matikan centang Country lock pada item berfirmware, simpan | Kolom Firmware hilang dan tersimpan kosong; item keluar dari katalog desktop pada sinkron berikutnya | |

## J. Mode Multi-Device

Prasyarat: build dengan katalog aktif (`CATALOG_TOKEN`), bundel aktif yang memuat profil Ubiquiti, router jump Mikrotik yang terjangkau lewat `settings.router.ip` di bundel aktif dan memuat DHCP lease; beberapa perangkat Ubiquiti pabrikan di jaringan yang sama. Tombol mode "Tunggal | Multi-Device" hanya tampil pada jembatan >= 9.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| J1 | Buka Country Lock, isi Merk, Tipe (dicentang "Boleh inject paralel"), Firmware, BU, Lokasi, pilih Mode Multi di panel kontrol, tekan Mulai | Tabel perangkat terisi dari DHCP lease (MAC, IP, status); field yang kosong membuat Mulai nonaktif | |
| J2 | Satu perangkat pabrikan terhubung, Inject All | Perangkat berstatus Berjalan lalu Sukses; satu baris baru di tab "Draft Serial" dengan Tipe/BU/Lokasi batch | |
| J3 | Pilih Tipe yang dicentang "Boleh inject paralel"; banyak perangkat (>= 6) sekaligus, concurrency bawaan 4 | Paling banyak 4 inject berjalan bersamaan, sisanya antre; semua akhirnya Sukses atau Gagal dengan alasan | |
| J4 | Masih dengan Tipe ber-"Boleh inject paralel": ubah concurrency di tengah batch (mis. 4 menjadi 2 lalu 8) | Tidak ada galat; inject yang berjalan tidak terputus; batas baru berlaku untuk antrean berikutnya | |
| J5 | Perangkat Sukses lalu dicabut dan dipasang lagi, atau lease berganti IP (IP berpindah ke perangkat lain) | MAC dikenali walau IP berpindah; perangkat yang sudah Sukses tidak diinject ulang otomatis; IP diambil alih perangkat lain terdeteksi | |
| J6 | Cabut perangkat yang sedang berjalan | Status menjadi terputus setelah masa tenggang 60 dtk; baris hilang dari tabel setelah tenggang; tak ada retry tak berujung | |
| J7 | Salah satu perangkat menolak kredensial bawaan | Panel kredensial muncul; sesudah kredensial diisi perangkat dicoba lagi; kredensial sama tidak dicoba berulang pada IP yang sama dalam sesi | |
| J8 | Tekan Stop Antrean, lalu Cancel All saat banyak perangkat berjalan | Stop: yang berjalan selesai, antrean berhenti; Cancel All: semua inject dibatalkan, tak ada baris draft untuk yang batal | |
| J9 | Muat ulang UI (Ctrl+R) atau tutup-buka jendela di tengah batch | Batch tetap berjalan di proses utama; setelah UI kembali, tabel dan hitungan pulih; baris `injected` yang belum di-ack tidak hilang dan tidak ganda | |
| J10 | Mulai inject tunggal, lalu coba mulai Multi (dan sebaliknya) | Yang kedua ditolak dengan pesan jelas; mode pertama tidak terganggu | |
| J11 | Buka mode Multi-Device | Tombol "Siapkan bridge router" tidak tampil: sejak fase 2 dibuang dan dibangun ulang di fase 5, sehingga bridge disiapkan manual di router sampai itu | |
| J12 | Draft penuh (1000 baris) atau draft rusak di tengah batch | Inject baru ditahan dengan alasan; perangkat yang sudah berjalan tidak menghilangkan baris; setelah ruang tersedia, penahanan dilepas | |
| J13 | Serial yang sudah ada di draft/terdaftar muncul lagi sebagai perangkat | Tidak diinject ulang otomatis (ditandai sudah terdaftar); Inject All juga melewatinya (keputusan pemilik 2026-11-19), sedangkan tombol Inject di baris perangkat itu tetap bisa meng-inject manual | |
| J14 | Server SSH router mati atau perintah lease gagal | Pesan galat tampil, batch yang berjalan tidak crash, pemindaian dicoba lagi berjenjang | |
| J15 | Jalankan di build dengan jembatan lama (< 9) | Pilihan Mode tidak tampil; mode tunggal normal | |
| J16 | Tambah kredensial di panel, inject satu perangkat yang butuh kredensial itu, biarkan ia reboot lebih dari 60 dtk, lalu cabut semua perangkat, tunggu sampai hilang dari daftar (bergantung masa sewa DHCP router: catat nilainya dan lamanya), lalu tunggu lagi lebih dari 33 menit | Sesudah reboot perangkat masuk lagi dengan "Antrian #N"; lebih dari 33 menit sesudah semua perangkat hilang dari daftar, jumlah antrean kredensial menjadi 0. Selama lease router masih "bound", perangkat yang sudah dicabut tetap di daftar dan password-nya belum mulai dihitung | |
| J17 | Mode Multi: tunggu satu perangkat terbaca, cabut lebih dari 60 dtk sampai barisnya hilang, pasang lagi; ulangi dengan aplikasi ditutup di antaranya | Model, Serial Number, negara, dan log lama langsung tampil pada baris itu, lalu info dibaca ulang; perangkat lain yang mendapat IP bekas tidak menampilkan data itu | |

## K. Pembaruan otomatis (rilis desktop)

Prasyarat: environment `desktop-release`, folder Drive, dan `DESKTOP_RELEASES_FOLDER_ID` di `.env` VPS sudah dipasang (`docs/desktop-release-signing.md`). Dua versi rilis berurutan, mis. N = `1.0.0` dan N+1 = `1.0.1`, sudah diterbitkan lewat `release.yml`; installer N diambil dari Drive (bukan dari GitHub). Uji pada Windows x64 **dan** Windows arm64 (ulangi K2-K9 di tiap arsitektur). Pembaruan hanya aktif pada aplikasi terpasang (`app.isPackaged`) yang dibangun dengan kunci publik rilis.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| K1 | Terbitkan N, pasang installer N (`QC-App-Setup-<N>-<arch>.exe`) pada laptop bersih | Muncul peringatan SmartScreen "penerbit tak dikenal" (belum ada Authenticode); setelah "Tetap jalankan" terpasang per pengguna tanpa hak admin | |
| K2 | Terbitkan N+1; buka aplikasi N, tunggu sekitar 90 detik (cek pertama) | Dialog bawaan OS "QC App versi N+1 tersedia" berisi catatan rilis dan tombol "Perbarui sekarang" / "Nanti" | |
| K3 | Pilih "Nanti"; biarkan aplikasi terbuka | Tidak ada dialog lagi untuk versi yang sama pada sesi itu; cek berikutnya 6 jam kemudian | |
| K4 | Tutup dan buka lagi aplikasi, tunggu dialog, pilih "Perbarui sekarang" | Unduhan berjalan tanpa login; muncul dialog "Pembaruan siap dipasang" | |
| K5 | Pilih "Nanti saat ditutup", tutup aplikasi sepenuhnya (keluar dari tray), buka lagi | Aplikasi sudah versi N+1 (periksa Properti > Detail pada `QC App.exe`) tanpa wizard | |
| K6 | Ulangi J2-J4 lalu pilih "Mulai ulang sekarang" | Aplikasi tertutup, terpasang senyap, dan terbuka lagi sebagai N+1 | |
| K7 | Mulai inject Country Lock (perangkat uji), biarkan berjalan saat cek pembaruan jatuh tempo | Tidak ada dialog dan tidak ada restart selama inject; dialog muncul setelah inject selesai | |
| K8 | Tarik N+1 (`tarik` = N+1) lalu buka aplikasi N | Tidak ada tawaran pembaruan ke N+1 (server hanya menyajikan versi bertanda tangan terbaru yang tersisa) | |
| K9 | Hubungkan ke server dengan Drive/folder rilis kosong atau `DESKTOP_RELEASES_FOLDER_ID` kosong | Tidak ada dialog dan tidak ada galat yang terlihat pengguna; Country Lock dan halaman lain normal | |
| K10 | Ganti `DESKTOP_RELEASE_PUBLIC_KEY_PEM` di build uji dengan kunci lain, pasang, terbitkan rilis dari kunci asli | Aplikasi menolak manifest (tanda tangan tak sah): tidak ada tawaran pembaruan, log aplikasi menyebut penolakan | |
| K11 | Ubah repositori menjadi **privat** dan/atau cabut token GitHub apa pun, ulangi K2-K5 | Pembaruan tetap berfungsi penuh (tak ada permintaan ke GitHub dari aplikasi atau server) | |
| K12 | Unduh `app-file` dengan nama di luar manifest atau versi tanpa `.sig` (curl) | 404 seragam; lebih dari 60 unduhan installer per jam dari satu IP = 429 | |

Halaman unduh di web (spek `2026-11-17-changelog-dan-unduh-desktop-web-design.md` 5.3, dibangun 2026-11-20), diuji di PERAMBAN (bukan di dalam aplikasi desktop):

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| K13 | Masuk di peramban Windows (x64 lalu ARM bila ada), buka menu "Aplikasi Desktop" (`/desktop`) | Kartu "Versi terbaru" menampilkan tombol "Unduh untuk Windows x64" (atau ARM) yang sesuai; daftar "Versi yang didukung" memuat versi terbit beserta ukuran | |
| K14 | Unduh installer dari tombol, jalankan `Get-FileHash -Algorithm SHA512 <berkas>` di PowerShell | Hash sama dengan checksum yang tampil di halaman (tombol "Salin" menyalin nilainya) | |
| K15 | Buka `/desktop` dari macOS/Linux/ponsel | Kalimat "Aplikasi desktop baru tersedia untuk Windows" tanpa tombol utama; tautan di daftar tetap ada | |
| K16 | Tarik rilis terbaru (hapus `.sig`), muat ulang halaman setelah memo 5 menit | Versi yang ditarik tidak tampil lagi; folder rilis kosong = "Belum ada versi yang tersedia untuk diunduh", `DESKTOP_RELEASES_FOLDER_ID` kosong = "Unduhan belum tersedia" | |
| K17 | Buka aplikasi desktop terpasang | Butir "Aplikasi Desktop" tidak ada di sidebar | |

Pembaruan paksa dan layar penahan (fase 3 versi API, 2026-11-20; spek `2026-11-20-versi-api-fase3-design.md` bagian 6). Tidak dapat dipastikan mesin; diuji di staging dengan build uji. Prasyarat: aplikasi desktop terpasang versi N (jembatan v10 atau lebih baru) dan rilis N+1 sudah terbit; `minClient` sengaja dinaikkan HANYA di staging (jangan di production):

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| K18 | Di staging naikkan `MIN_CLIENT.desktop` di atas versi N (build server uji), buka aplikasi N yang sudah login | Seluruh isi layout (sidebar, header, halaman) diganti layar "Perlu pembaruan" dengan tombol "Perbarui sekarang" dan tautan "Buka Country Lock"; tidak ada tombol "Nanti" | |
| K19 | Tekan "Perbarui sekarang" | Tombol nonaktif selama berjalan, lalu teks "Memasang pembaruan, aplikasi akan mulai ulang..."; aplikasi tertutup, terpasang senyap, dan terbuka lagi sebagai N+1 tanpa layar penahan | |
| K20 | Ulangi K18, putuskan jaringan atau pakai build uji yang unduhannya gagal, tekan "Perbarui sekarang" | Teks galat tampil ("Pembaruan gagal diunduh" atau pesan sejenis) dan muncul tautan "Unduh manual"; tombol utama dapat ditekan lagi | |
| K21 | Tekan "Unduh manual" | Peramban sistem membuka `<alamat server>/desktop` (halaman daftar unduhan, hanya versi yang didukung) | |
| K22 | Saat layar penahan tampil, tekan "Buka Country Lock" lalu jalankan inject uji | Halaman Country Lock terbuka normal, draf lokal utuh, inject berjalan; kembali ke halaman lain memunculkan layar penahan lagi | |
| K23 | Mulai inject Country Lock, lalu tekan "Perbarui sekarang" dari layar penahan di jendela lain/tab lain bila memungkinkan, atau pantau saat inject berjalan | Hasil `busy` ("Inject sedang berjalan, tunggu selesai dulu"); aplikasi TIDAK dimulai ulang selama inject | |
| K24 | Di staging jadikan sebuah versi API klien `deprecated` (build server uji), buka tab web lama | Spanduk "Aplikasi ini perlu diperbarui biar tetap bisa dipakai." dengan tombol "Muat ulang"; tidak memuat ulang sendiri. Di aplikasi desktop spanduk ini tidak tampil | |
| K25 | Hapus rute yang dipakai tab web lama (catat di `RETIRED_ROUTES`, build server uji), lakukan aksi yang memanggilnya di tab itu | Server menjawab 426 `CLIENT_OUTDATED`; tab memuat ulang sendiri bila tak ada ketikan belum tersimpan, selain itu menunggu sampai tersimpan atau dibuang | |
| K26 | Matikan koneksi, isi centang/komentar di PWA hingga masuk antrean offline, hapus rute yang dipakai entri itu di server uji, sambungkan kembali | Entri ditolak 426 dibuang ke jalur "ditolak" dengan alasan jelas (diumumkan sekali), tidak dicoba ulang tanpa henti dan tidak hilang tanpa jejak; berlaku untuk pengirim halaman DAN Background Sync (Chrome/Edge) | |
| K27 | Di aplikasi terpasang buka menu akun > Tentang aplikasi, tekan "Periksa pembaruan" saat ada versi lebih baru | Dialog menampilkan versi dan catatan rilis; "Nanti" tak mengunduh apa pun; aplikasi lama (jembatan 27-29): "Unduh dan pasang" mengunduh lalu aplikasi mulai ulang di versi baru. Jembatan 30: lihat bagian AC | |
| K28 | Ulangi saat sudah versi terbaru, lalu saat ada form terisi belum disimpan | Pesan "Tidak ada pembaruan yang ditemukan"; dengan isian belum tersimpan muncul "Simpan isian dulu" dan tak ada unduhan | |
| K29 | Buka halaman login dari aplikasi desktop | Footer memuat versi server dan versi desktop | |
| K30 | Putuskan jaringan, tekan "Periksa pembaruan" | Pesan "Gagal memeriksa pembaruan", bukan "Tidak ada pembaruan yang ditemukan" | |
| K31 | Selama "Mengunduh pembaruan...", coba tutup dialog Tentang (Esc, klik luar) | Dialog tidak bisa ditutup sampai unduhan selesai atau gagal | |
| K32 | Jalankan Mode Multi (menunggu perangkat), tekan "Periksa pembaruan" | Pesan "Mode Multi sedang berjalan, hentikan dulu" | |

## L. Sinkron bundel Country Lock (fase 2 sudah dikodekan; BELUM diuji di perangkat nyata)

Prasyarat: bundel v1 sudah terbit lewat impor sekali pakai (spek `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md` §5.10 butir 4) SEBELUM rilis desktop fase 2 dipasang di komputer operator. Fase 1 (server, admin web, unggah biner, impor, unduhan publik) sudah ada di kode. Fase 2 (sinkron komputer) sudah ada di desktop; jaringan (fase 3, bagian M) dan konfigurasi router jump (fase 5, bagian N dan T) juga sudah ada; pengiriman berkas router ke `/temp` belum dibangun. Jangan menandai hasil sebelum diuji di perangkat nyata.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| L1 | Di komputer tanpa folder paket, buka Country Lock dengan server terjangkau | Halaman tidak meminta folder atau `config.QC`; bundel terbaru terunduh dan `sha256` setiap berkas cocok | |
| L2 | Matikan server, buka Country Lock lagi | Bundel lokal terakhir yang utuh dipakai; mode tunggal tetap bisa inject | |
| L3 | Putuskan jaringan di tengah unduhan bundel | Bundel setengah jadi tidak aktif; bundel sebelumnya tetap dipakai | |
| L4 | (Router dari pabrik dan ganti mode single/multi belum dibangun; konfigurasi dan kirim berkas `/temp` sudah) Sambungkan router jump baru atau ganti mode single/multi | Sinkron router berjalan dengan dialog progres; inject terbuka hanya setelah `routerHash` cocok | |
| L5 | Terbitkan bundel dengan IP komputer yang berbeda dari bundel sebelumnya | Peringatan keras tampil sebelum terbit berisi daftar akibatnya; setelah sinkron kartu jaringan di halaman Country Lock menyatakan alamat baru belum ada di adapter dan inject ditahan sampai "Perbaiki jaringan" dijalankan (bagian M) | |
| L6 | `GET /api/desktop/countrylock/manifest` tanpa token, lalu dengan token salah 20 kali | Tanpa token atau token salah: 404 problem+json yang sama; setelah 20 kegagalan dari satu IP: 429 | |
| L7 | `GET /api/desktop/countrylock/files/<sha256>` dengan header `Range` | Respons 206 dengan `Content-Range`; isi sesuai rentang; `sha256` berkas utuh cocok | |
| L8 | Admin mendaftarkan firmware baru, lalu memilihnya di Data Item sebelum bundel terbit; coba hapus firmware yang masih dipakai item hidup | Firmware muncul dari daftar draf; penghapusan firmware yang dipakai ditolak | |
| L9 | Impor `config.QC` dan skrip lama di halaman Impor dua kali | Impor kedua tidak menggandakan berkas atau firmware | |
| L10 | Dua admin menyunting berkas yang sama | Admin kedua menerima "Berkas diubah orang lain" tanpa isian tertimpa | |
| L11 | Terbitkan bundel baru di server saat inject sedang berjalan di komputer | Bundel baru terunduh, tetapi inject yang berjalan tetap memakai bundel lama; inject berikutnya memakai bundel baru setelah inject selesai | |
| L12 | Server mati saat pertama kali membuka Country Lock di komputer tanpa bundel lokal | Keadaan "belum ada bundel" dengan alasan jelas, tanpa galat fatal; setelah server hidup dan dibuka lagi, sinkron berhasil | |
| L13 | Picu 429: lebih dari 600 permintaan sah dalam 10 menit dari satu IP (mis. skrip uji), lalu buka halaman, fokus jendela, dan tekan "Sinkronkan sekarang" (di samping nomor bundel) berulang | Sinkron ditahan sesuai `Retry-After` (maks. 1 jam); selama ditahan pemicu otomatis tidak mengirim permintaan, tombol manual pun tertahan; bundel aktif tetap dipakai | |
| L14 | Terbitkan bundel dengan `minApp` lebih tinggi dari versi aplikasi uji, atau pakai aplikasi yang lebih tua | Bundel ditolak `APP_TOO_OLD`; bundel aktif tetap dipakai; pesan meminta pembaruan aplikasi tampil beserta tombol "Perbarui aplikasi" (di keadaan tanpa bundel dan di peringatan bila bundel lama masih dipakai); hasil tombol (mis. tidak ada pembaruan) tampil sebagai teks | |
| L15 | Saat sinkron berjalan, tekan "Jalankan di background", buka menu lain, lalu kembali ke Country Lock | Dialog tertutup dan sinkron tetap jalan; indikator status tampil di header; kembali ke Country Lock memunculkan dialog lagi; memulai inject terkunci selama unduhan (rincian L20); bila sinkron selesai saat dialog tampil, hasilnya (berhasil atau sebab gagal) tampil sampai ditutup | |
| L16 | Terbitkan bundel baru saat inject berjalan, lalu sebelum inject selesai aktifkan ulang bundel sebelumnya di server dan sinkronkan | Setelah inject selesai komputer tetap memakai bundel yang sedang disajikan server; bundel yang ditarik tidak pernah aktif | |
| L17 | Matikan server, rusak berkas pengaturan bundel aktif di `<userData>/countrylock/blobs` (tanpa bundel sebelumnya), buka Country Lock | Judul "Bundel Country Lock rusak" (bukan "Belum ada bundel"); inject terblokir; setelah server hidup dan disinkronkan bundel pulih | |
| L18 | Bundel dengan dua Merk berdriver sama: pilih Tipe Merk kedua di mode tunggal dan Multi; ganti bundel saat Tipe terpilih | Kredensial bawaan, daftar firmware, dan skrip mengikuti Merk Tipe; setelah bundel berganti pilihan disegarkan (firmware yang hilang dikosongkan) | |
| L19 | Pilih Tipe yang TIDAK dicentang "Boleh inject paralel"; lalu centang Tipe itu di Data Item, sinkronkan katalog | Sebelum dicentang pilihan Mode tidak tampil (hanya Tunggal) dan pintasan/palet tak dapat membuka Multi; sesudah dicentang Mode tampil dan batch berjalan paralel sesuai concurrency | |
| L20 | Terbitkan bundel baru dengan berkas router besar; saat unduhan berjalan tekan "Jalankan di background" dan tetap di halaman: coba inject tunggal, Auto Inject, Mulai Multi; ulangi dengan batch Multi yang sudah berjalan sebelum unduhan dimulai, lalu pindah menu dan kembali | Memulai inject terkunci dengan alasan "Bundel Country Lock sedang diunduh. Inject dapat dipakai lagi setelah selesai."; inject yang sudah berjalan selesai; Hentikan Multi tetap bisa; tak ada inject baru di batch berjalan sampai selesai. Dengan batch Multi berjalan dan diam, pindah ke menu lain lalu muat ulang UI (spanduk pembaruan UI) di tengah unduhan, dan biarkan unduhan selesai tanpa membuka Country Lock: mesin tertahan selama unduhan dan lepas sesudahnya (Auto Inject jalan lagi). Setelah sinkron berhasil, gagal (putuskan jaringan), atau nonaktif, kunci lepas. Sinkron berkala yang hanya memeriksa manifest tidak membuat tombol berkedip | |
| L21 | Buat sinkron gagal menulis: penuhi disk (atau jadikan folder `<userData>/countrylock/blobs` tak dapat ditulis), terbitkan bundel baru, sinkronkan; bandingkan dengan jaringan diputus di tengah unduhan | Galat disk tampil "Berkas bundel di komputer ini tidak dapat dibaca atau disimpan. Periksa ruang disk dan pastikan berkasnya tidak dikunci program lain."; jaringan putus tetap "Tidak dapat menghubungi server"; bundel aktif tetap dipakai; setelah disk dipulihkan sinkron berikutnya berhasil | |
| L22 | Dengan bundel aktif dan bundel sebelumnya tersimpan, kunci satu berkas bundel aktif agar tak terbaca (mis. buka `blobs/<sha256>` milik `settings.json` secara eksklusif dari PowerShell, atau cabut izin baca), lalu coba inject tunggal, Mulai Multi, dan sinkron; lepaskan kuncinya | Tidak ada inject (bundel sebelumnya tidak dipakai); pesan "Berkas bundel di komputer ini tidak dapat dibaca atau disimpan. Periksa ruang disk dan pastikan berkasnya tidak dikunci program lain."; tidak ada tulisan "rusak"; isi folder `countrylock` (termasuk `state.json`) tidak berubah; setelah kunci dilepas, percobaan berikutnya memakai bundel aktif yang sama | |
| L23 | Dengan bundel siap menunggu (terbitkan bundel baru selagi inject berjalan), buat `state.json` tak dapat diganti (mis. beri atribut hanya-baca), tunggu inject selesai, lalu coba inject, Mulai Multi, dan buka ulang halaman; kembalikan atributnya | Tidak ada inject; pesan "Berkas bundel di komputer ini tidak dapat dibaca atau disimpan. Periksa ruang disk dan pastikan berkasnya tidak dikunci program lain." (bukan galat tanpa keterangan dan bukan "belum ada bundel" tanpa pesan disk); bundel lama tidak dipakai; setelah atribut dikembalikan, bundel baru dipakai pada percobaan berikutnya | |
| L24 | Multi Tipe yang boleh paralel dengan Auto Inject menyala: saat perangkat A sedang di-inject, batalkan lalu segera tekan Retry; ulangi dengan Hentikan lalu Mulai lagi | Tak pernah ada dua sesi ke perangkat A; bila sesinya belum tertutup, Retry (pada batch baru juga Inject All, bila A sudah siap) menampilkan "Inject sebelumnya ke perangkat ini masih ditutup. Tunggu sebentar lalu coba lagi." pada perangkat itu. Auto Inject tidak mengulang A pada batch yang sama; pada batch baru (setelah Hentikan lalu Mulai) ia menunggu sampai sesinya tertutup (sesi normalnya tertutup seketika, jadi pesan ini bisa tak sempat terlihat) | |
| L25 | Saat Multi sedang meng-inject: coba ganti mode; lalu tekan Hentikan, pilih Mode Tunggal, dan segera tekan Inject | Selama Multi berjalan pilihan Mode terkunci. Setelah Hentikan, bila sesi inject Multi belum tertutup, inject tunggal ditolak "Sesi inject Multi masih ditutup. Tunggu sebentar lalu coba lagi."; setelah sesinya tertutup inject tunggal berjalan (sesi normalnya tertutup seketika, jadi pesan ini bisa tak sempat terlihat) | |
| L26 | Multi dengan Auto Inject menyala dan beberapa perangkat: (a) batalkan perangkat A di tengah skrip, lalu tunggu ia reboot atau cabut-pasang kabelnya (juga lebih dari 60 detik) atau ganti IP-nya; (b) batalkan perangkat B yang masih antre, lalu matikan dan nyalakan Auto Inject; (c) tekan Cancel All, lalu matikan dan nyalakan Auto Inject; (d) tekan Retry pada A, lalu Inject All; (e) pada batch lain tekan Stop Antrean (tanpa Cancel), lalu matikan dan nyalakan Auto Inject; (f) tekan Stop Antrean lalu Cancel All, lalu nyalakan lagi Auto Inject | Perangkat yang dibatalkan tidak pernah di-inject sendiri oleh Auto Inject selama batch itu (setelah tersambung ulang tampil "Siap inject (dibatalkan; tidak diulang Auto Inject)"); perangkat lain tetap diproses; Retry dan Inject All meng-inject-nya lagi; setelah Stop Antrean saja, menyalakan Auto Inject melanjutkan antrean; setelah Stop Antrean lalu Cancel All, yang tadinya dijeda tidak diproses lagi; selama antrean berhenti, panel menulis bahwa yang dibatalkan hanya diulang lewat Retry atau Inject All | |
| L27 | Buka form inject dengan bundel yang punya dua atau lebih profil Merk, lalu ganti mode | Pilihan "Merk" menampilkan Merk berprofil di bundel dengan nama dari katalog (nama cara inject bila katalog belum memuatnya), bukan "Mikrotik/Ubiquiti"; Tipe dan Firmware tersaring menurut Merk itu | |
| L28 | Ganti Merk ke Merk lain yang berdriver sama (mis. dua Merk Mikrotik) saat Tipe sudah terisi | Kredensial bawaan mengikuti Merk baru; Tipe dikosongkan; bundel aktif tetap dipakai | |
| L29 | Terbitkan bundel baru tanpa profil Merk yang sedang dipilih di komputer (profilnya dihapus), sinkronkan, lalu buka form inject | Pilihan Merk tak lagi cocok; inject tidak jalan sampai Merk dipilih lagi; tidak ada inject diam-diam dengan Merk lama | |
| L30 | (Ditambahkan 2026-12-04, folder berkas router.) Pada Tipe berfirmware yang skripnya merujuk berkas router di folder (mis. `/temp/MIKROTIK/customblock-ac.npk`), terbitkan, sinkronkan komputer, buka info Router lalu Terapkan, dan inject. Ulangi sesudah menghapus berkas itu dari `/temp` lewat Winbox | Dialog menyebut berkas yang akan dikirim dan dihapus beserta kemajuannya; sesudahnya router "sinkron" dan inject memakai berkas di folder. Berkas yang dihapus membuat router "belum sinkron" dan inject tertahan sampai Terapkan lagi | |
| L31 | (Ditambahkan 2026-12-04.) Sebelum berkas router pertama kali dipindah ke folder pada pemakaian nyata: pada satu perangkat Ubiquiti, jalankan skrip uji yang menyalin berkas dari dalam folder dengan `scp` (`/temp/<folder>/<berkas>`) | Salinan berhasil dan isinya sama dengan berkas sumber; galat jalur tampil bila berkasnya tidak ada | |
| L32 | (Ditambahkan 2026-12-04.) Sebelum berkas router pertama kali dipindah ke folder pada pemakaian nyata: pada satu perangkat Mikrotik, jalankan `/tool fetch src-path` ke berkas di dalam folder `/temp` | Unduhan berhasil dan berkas di router sama dengan sumbernya; bila jalur salah, RouterOS menolak dan tidak ada berkas kosong yang tersisa | |
| L33 | (Ditambahkan 2026-12-05.) Pada satu perangkat, rename berkas router (mis. `system.cfg` menjadi nama baru di folder) lewat pratinjau Pindah/Ganti nama, lalu Terbitkan, sinkronkan, Terapkan ke router, dan inject Tipe yang skripnya merujuknya | Pratinjau menampilkan "lama → baru" dan skrip yang berubah beserta barisnya; setiap skrip yang merujuk jalur lama mendapat satu revisi baru; Terbitkan menampilkan berkas router yang berubah; inject memakai jalur baru dan berhasil; berkas berjalur lama terhapus dari `/temp`; sebelum Terapkan, inject tertahan | |
| L34 | Terbitkan bundel dengan beberapa berkas router besar, sinkronkan di komputer tanpa folder `countrylock`, perhatikan dialog; ulangi dengan "Jalankan di background" lalu buka chip header; saat berkas besar diunduh, putuskan jaringan tanpa menutup aplikasi (cabut kabel) | Dialog menampilkan persen total menurut ukuran beserta jumlah berkas dan ukuran terunduh, serta paling banyak tiga baris berkas yang sedang diunduh, masing-masing berpersentase dan bergerak; rincian chip sama; setelah sekitar 10 detik tanpa data baris itu menulis "menunggu server…"; sesudah paling lama sekitar 60 detik sinkron gagal dengan pesan jaringan | |
| L35 | Catat ukuran folder `Cache` di `<userData>`, sinkronkan bundel dari keadaan tanpa folder `countrylock`, catat lagi; lalu hapus `countrylock` dan sinkronkan ulang | Folder `Cache` tidak bertambah sebesar bundel; sinkron ulang benar-benar mengunduh dari server (lamanya sebanding dengan unduhan pertama, bukan beberapa detik) | |

## M. Jaringan komputer (fase 3; spek `2026-12-06-country-lock-jaringan-fase-3-design.md`)

Jangan menandai hasil sebelum diuji di komputer Windows nyata dengan adapter Ethernet sungguhan. Catat nama dan MAC adapter yang dipakai, dan alamat yang sudah ada di adapter itu sebelum uji (semuanya harus tetap ada sesudahnya). UAC memunculkan jendela izin administrator: itu yang diuji.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| M1 | Buka halaman Country Lock dengan bundel aktif yang IP komputernya belum ada di adapter Ethernet | Kartu jaringan: "perlu diperbaiki"; Inject, Auto Inject, dan Mulai Multi nonaktif dengan alasan jaringan; tidak ada UAC yang muncul sendiri | |
| M2 | Tekan "Perbaiki jaringan" | Dialog konfirmasi menyebut alamat dan "alamat lain tidak diubah"; setelah Jalankan, tepat satu UAC muncul | |
| M3 | Setujui UAC | Kartu menjadi "sesuai"; `Get-NetIPAddress` menunjukkan alamat bundel dan SEMUA alamat lama masih ada; inject terbuka lagi | |
| M4 | Ulangi M2 lalu tolak UAC | Kartu menyatakan dibatalkan, tidak ada perubahan di adapter, tombol "Perbaiki jaringan" masih ada | |
| M5 | Ubah panjang awalan di bundel (mis. /24 ke /16), sinkron, lalu perbaiki | Awalan alamat bundel berubah di tempat; alamat itu tidak pernah hilang sementara (pantau dengan ping ke alamat itu dari komputer lain bila mungkin) | |
| M6 | Cabut kabel Ethernet | Dalam sekitar satu menit kartu menyatakan kabel tidak tersambung; inject ditahan; tidak ada tombol "Perbaiki jaringan" (alamat dianggap benar) | |
| M7 | Matikan adapter (Disable di Windows) | Kartu menyatakan adapter dimatikan atau tidak tersedia, bukan "kabel tercabut" | |
| M8 | Komputer dengan dua adapter berkabel dan belum ada pilihan tersimpan | Kartu meminta memilih adapter; pilihan tersimpan (tutup dan buka aplikasi: tetap terpilih); mengganti nama adapter di Windows tidak memutus pilihan | |
| M9 | Pasang alamat bundel yang sama pada adapter lain yang aktif (mis. Wi-Fi atau adapter kedua) | Kartu menyatakan bentrok dan menyebut nama adapter lain; tidak ada tombol perbaikan | |
| M10 | Pakai alamat bundel yang sedang dipegang perangkat lain di jaringan | Sebelum UAC, ping menjawab: kartu menyatakan bentrok tanpa menambah alamat; bila ping tidak dijawab tetapi Windows mendeteksi duplikat setelah penambahan, alamat yang baru ditambah dibuang dan kartu menyatakan bentrok | |
| M11 | Blokir PowerShell (kebijakan atau ubah PATH uji) lalu buka halaman | Kartu "tidak dapat diperiksa" dengan "Periksa lagi" dan "Lanjut tanpa pemeriksaan"; pintasan meminta konfirmasi, melepas penahan, dan hilang saat aplikasi ditutup; tidak muncul untuk keadaan lain | |
| M12 | Selama Multi berjalan, cabut kabel | Inject baru ditahan dengan alasan jaringan, yang sedang berjalan selesai, Hentikan tetap berfungsi, dan penahan hilang setelah kabel kembali | |
| M13 | Mulai Multi lalu periksa daftar lease | IP komputer bundel tidak muncul sebagai perangkat (excludeIp dari bundel); form Multi tidak punya isian IP dikecualikan | |
| M14 | Jalankan M2 pada komputer dengan antivirus/EDR aktif | UAC dan skrip tidak diblokir atau ditandai (catat produk dan versinya); bila ditandai, catat sebagai risiko spek §7 | |
| M15 | Jalankan M2 pada Windows 11 (build terbaru) dan Windows 10 | UAC muncul dan perintah berhasil di keduanya (panjang argumen skrip `-EncodedCommand` sekitar 7100 karakter lolos pada nilai terpanjang; ini ujian paling penting untuk jalur RunAs: bila ditolak, skrip harus dipangkas sebelum rilis. Sudah terukur 2026-12-06 di Windows 11 TANPA elevasi: `ProcessStartInfo` dengan `UseShellExecute` menerima argumen sampai ±30.000 karakter dan baru menolak di ±33.000 ("The filename or extension is too long", batas 32.767), jadi ±7100 punya ruang 4x; yang belum terukur hanya jalur `runas`) | |
| M16 | Taruh modul tiruan bernama `NetTCPIP` (isi hanya menulis berkas penanda di Dokumen) di `Documents\WindowsPowerShell\Modules`, lalu jalankan M2 | Penanda TIDAK terbuat dan alamat tetap tertambah dengan benar (skrip admin hanya memuat modul sistem); hapus modul tiruan sesudahnya | |
| M17 | Jalankan M2 dengan UAC ditolak, lalu dengan UAC tersedia tetapi peluncuran proses ber-elevasi dipaksa gagal (mis. kebijakan yang memblokir elevasi); ulangi penolakan pada Windows berbahasa non-Inggris | Penolakan UAC = "dibatalkan"; kegagalan lain = "gagal" dengan pesan berbeda; keduanya tanpa perubahan di adapter | |
| M18 | Pasang adapter USB Ethernet kedua, atur pilihan adapter ke salah satunya, lalu cabut adapter yang dipilih | Kartu tidak buntu: jatuh ke adapter lain atau meminta memilih; tidak ada keadaan tanpa jalan keluar | |
| M19 | PC yang internetnya lewat satu-satunya kabel Ethernet | Kartu meminta memilih adapter itu (dengan peringatan membawa internet), bisa dipilih, dan alamat bundel hanya ditambah tanpa memutus internet | |
| M20 | Adapter berkabel BUKAN pembawa internet dengan DHCP menyala (catat alamat/gateway/DNS sebelumnya) | Kartu: "adapter memakai DHCP"; inject ditahan; tombol "Matikan DHCP dan perbaiki" membuka dialog khusus yang menjelaskan alamat otomatis hilang dan gateway/DNS otomatis tidak berlaku; Batal = tidak ada perubahan dan tidak ada UAC | |
| M21 | Lanjutan M20: setujui dialog dan UAC | Satu UAC; DHCP pada adapter itu mati; alamat bundel jadi alamat statis dengan awalan benar; alamat statis lain (bila ada) tetap; kartu "sesuai"; catat apakah alamat lease lama tetap atau hilang dan apakah ada jeda sebelum alamat statis aktif | |
| M22 | Paksa penambahan alamat gagal setelah DHCP dimatikan (mis. alamat bundel dipegang perangkat lain sehingga Duplicate, atau alamat bundel tidak sah di bundel uji) | DHCP menyala kembali di adapter itu (cek `Get-NetIPInterface`), alamat lama dari DHCP kembali, kartu menyatakan bentrok atau gagal | |
| M23 | Adapter pembawa internet dengan DHCP menyala (PC yang internetnya lewat satu-satunya kabel), sudah dipilih operator | Kartu "adapter memakai DHCP" TANPA tombol mematikan DHCP; pesan menyuruh memilih adapter lain atau mengatur IP statis sendiri; internet tidak terputus | |
| M24 | Windows berbahasa non-Inggris: baca status DHCP (`Get-NetIPInterface`) | Status DHCP terbaca benar (Enabled/Disabled); kartu tidak salah menyatakan ber-DHCP | |
| M25 | Buka dialog "Matikan DHCP" pada adapter tanpa gateway, lalu SEBELUM menyetujui, colokkan sumber yang memberi lease bergateway pada adapter itu (adapter menjadi pembawa rute default) | Dialog menutup sendiri dengan "Keadaan jaringan berubah, coba lagi" atau, bila sempat disetujui, skrip keluar dengan "keadaan berubah" dan DHCP TIDAK dimatikan | |
| M26 | Buka dialog "Perbaiki jaringan" (alamat belum ada), lalu sebelum menyetujui nyalakan DHCP di adapter itu lewat Windows | Dialog menutup sendiri atau persetujuan ditolak dengan "keadaan berubah" tanpa UAC; tidak ada tindakan lain yang dijalankan diam-diam | |
| M27 | Pada `dhcp-add`, alamat bundel yang tampak ada berasal dari lease DHCP | Setelah selesai alamat bundel berasal dari `Manual` (`Get-NetIPAddress` -> `PrefixOrigin`), bertahan setelah menunggu lebih lama dari lifetime lease dan setelah reboot | |
| M28 | Paksa kegagalan sesudah DHCP dimatikan, dan (terpisah) paksa menyalakan DHCP kembali gagal | Kegagalan biasa: DHCP kembali menyala dan alamat statis baru dibuang; kegagalan menyalakan kembali: pesan "DHCP tidak dapat dinyalakan kembali" dengan petunjuk mematikan lalu menyalakannya manual di Windows | |
| M29 | Ethernet ke router Country Lock yang memberi DHCP lengkap dengan gateway (gateway = IP router jump bundel), internet lewat Wi-Fi | Adapter TIDAK dianggap pembawa internet: dipilih otomatis bila satu-satunya, verdict "adapter memakai DHCP" dengan tombol "Matikan DHCP dan perbaiki"; internet lewat Wi-Fi tidak terganggu | |
| M30 | Ethernet dengan DHCP dan gateway BUKAN router jump (mis. kabel ke jaringan kantor yang membawa internet) | Dianggap pembawa internet: tanpa tombol mematikan DHCP, pesan menyuruh memilih adapter lain atau mengatur IP statis sendiri | |
| M31 | Buka dialog perbaikan, lalu sebelum menyetujui cabut adapter itu dan pasang adapter lain (atau ganti IP komputer di bundel lalu sinkron) | Dialog menutup sendiri dengan "Keadaan jaringan berubah, coba lagi"; tidak ada UAC dan tidak ada perubahan pada adapter mana pun | |

## N. Klien router jump (fase 5a; spek `2026-12-06-country-lock-router-fase-5a-design.md`)

Jangan menandai hasil sebelum diuji di komputer Windows nyata dengan router uji RB850Gx2 yang sudah diberi bundel. Catat versi RouterOS, alamat router, dan apakah `www` menyala sebelum uji. Fase 5a hanya membaca: uji ini harus memastikan tidak ada yang ditulis ke router.

**Diuji 2026-12-10 oleh pemilik produk, router uji RB850Gx2 (`192.168.88.50`/`192.168.88.1` sesuai profil mode), mode Tunggal dan Multi.** Seluruh 12 skenario dikonfirmasi lolos.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| N1 | Buka halaman Country Lock dengan router uji yang terhubung dan bundel aktif | Kartu Router menampilkan versi, board, identitas, dan penanda "belum ada" (belum pernah disinkron) | Lolos |
| N2 | Ubah sandi router di pengaturan menjadi salah, lalu "Periksa lagi" | Pesan "Kredensial router ditolak"; tidak ada sandi yang tampil | Lolos |
| N3 | Cabut kabel Ethernet komputer, lalu "Periksa lagi" | Kartu menunggu jaringan ("Menunggu jaringan komputer") tanpa mencoba menghubungi router | Lolos |
| N4 | Matikan layanan `www` di router, lalu tunggu sekitar 65 detik (lebih cepat bila adapter QC siap) | Kartu menyatakan REST mati (`rest-off`) setelah sekitar 65 detik, bukan langsung | Lolos |
| N5 | Pindahkan router ke IP lain (bukan `router.ip` bundel), lalu periksa | Kartu menyatakan "Perangkat MikroTik terdengar di <alamat> (<identitas>), tetapi tidak ada yang beralamat <router.ip>." (`found-elsewhere`), tanpa menyebutnya router kita | Lolos |
| N6 | Pada kabel langsung, router yang dimatikan menurunkan tautan Ethernet komputer, sehingga yang tampil kartu Jaringan "kabel tidak tersambung" dan kartu Router menunggu (sama dengan N3; ini perilaku yang benar). Untuk menguji `not-found`: biarkan kabel tersambung, di router jalankan `/ip neighbor discovery-settings set discover-interface-list=none` (catat nilai semula dengan `print` dulu) dan matikan `www`, lalu periksa. Kembalikan nilai semula sesudahnya | Kartu menyatakan `not-found` dan menyebut kabel, daya, Windows Firewall, dan UDP 5678 | Lolos |
| N7 | Jalankan build kemas. Periksa pertama kali pencarian MNDP | Dialog Windows Firewall muncul; setelah diizinkan (Private), MNDP tetap terdengar dan router ditemukan | Lolos |
| N8 | Mulai inject tunggal, lalu buka halaman Country Lock | Kartu Router tidak memeriksa selama inject berjalan (tombol "Periksa lagi" nonaktif, tampil "Pemeriksaan ditunda selama inject berjalan."); inject tidak ditahan oleh kartu; sesudah inject selesai pemeriksaan jalan lagi | Lolos |
| N9 | Sembunyikan jendela ke tray | Tidak ada pemeriksaan maupun soket MNDP yang dibuka selama jendela tersembunyi | Lolos |
| N10 | Selama semua skenario di atas, periksa DevTools (Network), log proses utama, dan galat yang tampil | Sandi router tidak tampil di mana pun; log proses utama bersih dari sandi | Lolos |
| N11 | Buka Winbox (tab Neighbors terlihat) atau program lain yang memegang UDP 5678, dan buktikan dulu bahwa port itu benar-benar dipegang: `netstat -ano -p UDP \| findstr :5678` harus menampilkan baris. Lalu matikan `www` router agar REST tak terjangkau dan tekan "Periksa lagi"; selama kartu "Mencari router…", jalankan netstat lagi | Pendengar membuka port dengan `reuseAddr` sehingga dapat berbagi port di Windows: netstat memuat dua PID dan pencarian tetap menemukan router (`rest-off`); hanya bila program lain memegang port tanpa berbagi, bind gagal dan kartu menyatakan `not-found` dengan petunjuk "port UDP 5678 dipakai program lain atau diblokir Windows Firewall". Catatan 2026-12-07: pada mesin pemilik Winbox tidak memegang port ini (netstat kosong), jadi skenario konflik belum teruji | Lolos |
| N12 | Pada router yang interface-nya punya alamat IPv4 kedua (secondary), dengarkan MNDP sampai selesai dengan REST tak terjangkau | Paket MNDP dapat datang dari alamat sumber UDP yang berbeda dari IPv4 di TLV; paket itu dibuang filter sumber (keputusan pemilik 2026-12-06, lihat spek 5a bagian 8) sehingga kartu dapat menyatakan `not-found`. Catat apa yang terlihat untuk pemilik (apakah router ditemukan atau tidak) | Lolos |

## O. Ruang kerja dua kolom dan penampil web perangkat (fase 5a-lanjutan; spek `2026-12-07-country-lock-ruang-kerja-design.md`, induk `2026-11-28-country-lock-sync-bundel-design.md` §9 butir 46-48)

Jangan menandai hasil sebelum diuji di komputer Windows nyata dengan perangkat uji (router Ubiquiti dan Mikrotik, atau Multi dengan beberapa perangkat). Catat versi aplikasi, alamat perangkat, dan templat "Alamat web" profil yang dipakai. Penampil memakai `WebContentsView` terisolasi: uji ini harus memastikan halaman perangkat tidak keluar dari host perangkat dan tidak menyentuh sesi aplikasi.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| O1 | Buka Country Lock pada layar lebar (≥ 1280 px) | Dua kolom tampil; kolom kanan (penampil dan pemantauan) sticky di bawah bilah judul | |
| O2 | Perkecil jendela di bawah 1280 px lalu gulir halaman dengan penampil terbuka | Satu kolom, urutan sama seperti sebelumnya; saat badan penampil tergulir ke bawah header atau bilah judul yang menempel, atau keluar dari jendela, penampil disembunyikan dengan keterangan "Gulir ke penampil agar terlihat" (tak menimpa header, tak membeku) dan tampil lagi saat terlihat penuh | |
| O3 | Buka penampil untuk perangkat Ubiquiti (https, sertifikat swa-tanda-tangan) dan Mikrotik (http atau templat profil) | Halaman admin perangkat tampil di penampil; untuk Ubiquiti peringatan sertifikat tidak muncul karena hanya host itu yang diterima | |
| O4 | Buka dialog, konfirmasi, menu, atau daftar pilihan (combobox) di atas area penampil | Penampil menghilang saat lapisan terbuka dan tampil lagi setelah ditutup; tooltip (arahkan kursor ke tombol berikon) TIDAK menyembunyikannya dan tak merebut fokus | |
| O5 | Ubah ukuran jendela dan zoom Ctrl+/− | Penampil mengikuti posisi dan ukuran area tanpa meleset atau menimpa elemen lain | |
| O6 | Buka dan tutup sidebar (di jendela 768-959 px sidebar melayang di atas isi), lalu biarkan bilah judul bersembunyi saat menggulir | Penampil menghilang selama sidebar overlay terbuka dan tampil lagi setelah ditutup; tidak menimpa sidebar atau bilah judul; tetap berada di kolom kanan | |
| O7 | Ulangi O3 dan O5 pada layar DPI tinggi (150% atau 200%) | Ukuran dan posisi penampil sesuai, tidak ada blur atau pergeseran | |
| O8 | Pilih perangkat yang sedang mati lalu buka penampil | Penampil disembunyikan dan keterangan "Perangkat tidak menjawab" dengan tombol Coba lagi terlihat dan dapat diklik (bukan halaman galat Chromium); Coba lagi menampilkan penampil lagi saat memuat | |
| O9 | Mode Multi dengan beberapa perangkat: pindah baris "Lihat" berulang kali | Penampil berpindah ke perangkat yang dipilih; alamat di bilah atas ikut berganti | |
| O10 | Mulai inject pada perangkat yang sedang dibuka (tunggal, atau baris Multi itu) | Penampil disembunyikan oleh proses utama selama inject (bukan hanya oleh halaman) dan tampil lagi setelah selesai; tombol "Lihat" dinonaktifkan untuk perangkat itu | |
| O11 | Muat ulang UI, ganti bundel, atau ganti mode saat penampil terbuka; di Multi, ubah IP perangkat yang dilihat (perangkat restart dengan alamat baru) | Penampil menutup tanpa sisa; setelah itu bisa dibuka lagi. Perangkat yang sekadar hilang dari daftar Multi tidak menutupnya. Menghentikan Multi saat melihat perangkat mode tunggal tidak menutupnya | |
| O12 | Dari halaman perangkat, coba buka sumber dari internet, tautan dengan `target=_blank`, dan unduhan | Permintaan ke host lain dibatalkan; jendela baru dan unduhan ditolak; tidak ada izin yang diberikan | |
| O13 | Masuk ke halaman admin perangkat A, buka perangkat B di IP yang sama (atau buka A lagi) | Cookie, sesi, dan cache perangkat tidak bertahan (partisi baru tanpa `persist:` tiap tampilan); halaman tidak otomatis masuk | |
| O14 | Pintasan zoom (Ctrl+= / Ctrl+− / Ctrl+0) saat fokus di penampil | Zoom jendela utama berubah seperti saat fokus di halaman utama, penampil mengikuti ukuran barunya | |
| O15 | Tutup penampil atau dialog, lalu ketik dan pindai kode | Fokus papan ketik dan pemindai kembali ke halaman utama | |
| O16 | F11 saat fokus di penampil | Jendela masuk dan keluar layar penuh; penampil mengikuti | |
| O17 | Tekan Esc saat fokus di penampil | Esc sampai ke halaman perangkat (tidak ditelan aplikasi) dan tidak menutup apa pun di aplikasi | |
| O18 | Isi alamat IP profil dengan IP publik (mis. 8.8.8.8) lalu pilih Merk itu | Penampil tidak membuka halaman apa pun dan menampilkan "Perangkat tidak menjawab"/galat generik; "Buka di peramban" tetap dapat dipakai (keputusan 49) | |
| O18 | Di aplikasi Electron terkemas, bandingkan tiga keadaan batas area terlihat (dibaca dari `--headroom-offset`, bukan elemen penanda): (a) dua kolom (≥ 1280 px): penampil terlihat di kolom kanan di bawah header; (b) satu kolom (< 1280 px), gulir halaman sampai badan penampil masuk ke bawah header: penampil bersembunyi di bawah header lalu tampil lagi saat digulir kembali; (c) gulir ke bawah sampai bilah judul bersembunyi (headroom), lalu naik: penampil mengikuti batas yang berubah tanpa menimpa header | Tidak pernah menimpa header atau bilah judul; tidak membeku; jendela sangat pendek menampilkan "Jendela terlalu pendek untuk penampil" (bukan "Gulir ke penampil") | |
| O19 | Buka dan tutup penampil sekitar 200 kali (ganti perangkat berulang, Task Manager > Details, proses `QC App.exe` dan prosesnya anak) | Memori tidak tumbuh mengganggu setelah ~200 pembukaan; bila ya, ganti ke kolam partisi kecil (partisi sesi Electron tak dapat dibebaskan dari proses) | |

## P. Ruang kerja gaya editor, susunan per akun, dan penampil (fase 5a-lanjutan; spek `2026-12-07-country-lock-ruang-kerja-design.md`, rencana `2026-12-07-country-lock-workbench.md`)

Jangan menandai hasil sebelum diuji di komputer Windows nyata dengan perangkat uji (router Ubiquiti dan Mikrotik, atau Multi dengan beberapa perangkat). Catat versi aplikasi, alamat perangkat, dan dua akun yang dipakai untuk uji susunan per akun.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| P1 | Seret pembatas antar-panel melintasi penampil web yang terbuka | Pembatas bergerak tanpa memutus penampil; penampil tetap di tempatnya dan tidak menimpa elemen lain | |
| P2 | Simpan susunan panel (preset), lalu ganti akun dua kali bergantian | Setiap akun memulihkan susunannya sendiri, termasuk keadaan panel web (`showWeb`); susunan akun lain tidak berubah | |
| P3 | Sembunyikan panel web dari tata letak, lalu tampilkan lagi, di halaman perangkat yang sama | Panel muncul lagi TANPA memuat ulang halaman perangkat (sesi dan keadaan halaman tetap). Ini uji kritis (Review Focus 7) | |
| P4 | Jendela 800×560 dan 1024 px | Tata letak tetap utuh; tidak ada elemen terpotong atau tumpang tindih; tabel dan panel bawah dapat digulir | |
| P5 | Mode Multi dengan beberapa perangkat: tabel `DataTable`, lalu tab Hasil inject di panel bawah | Kolom Data perangkat satu dan sama untuk semua perangkat (bukan sub-tab per perangkat); data berganti mengikuti baris yang dipilih | |
| P6 | Mode Tunggal: tambah, ubah, dan hapus kredensial tambahan; kredensial bawaan Merk salah, antrean berisi yang benar | Daftar kredensial tampil sebagai daftar username; perubahan tersimpan; inject mencoba antrean dan berhasil dengan kredensial yang benar | |
| P7 | Inject Tunggal yang berhasil, lalu perangkat berhenti menjawab setelah skrip | Tahap `verifying` tampil; bila SN sudah tercatat, status "Perlu dicek ulang" muncul dan SN tidak hilang dari draft; hilang sendiri begitu SN yang sama terbaca bernegara Indonesia; skrip yang selesai tidak dihitung gagal | |
| P8 | Pintasan zoom dan Ctrl+B saat fokus di penampil maupun di halaman utama | Ctrl+B dipakai sidebar; pintasan zoom mengikuti aturan bagian O (diteruskan ke jendela utama; penampil mengikuti ukuran barunya) | |
| P9 | Status bar | Label "Data Item" tampil dan mengikuti pilihan yang sedang aktif | |
| P10 | Buka penampil pada perangkat dengan halaman yang memuat teks sertifikat | Penampil tidak menampilkan teks sertifikat (hanya halaman perangkat dan keterangan galat yang sudah ada) | |
| P11 | Sidebar aplikasi dalam mode rel dan melayang, serta tema terang | Tata letak, kontras, dan tombol tetap terbaca; penampil tidak menimpa sidebar | |
| P12 | DPI tinggi (150% atau 200%) | Ukuran panel dan tabel sesuai; tidak ada blur atau teks terpotong | |

## Q. Rotasi interface Mode Tunggal (fase 6, potongan; spek `2026-12-10-country-lock-router-fase-6-design.md`, rencana `2026-12-13-country-lock-router-rotasi-interface-tunggal.md`)

Jangan menandai hasil sebelum diuji di router nyata (gerbang spek §6 sebelum fitur ini dianggap selesai). Catat merk/model router, firmware RouterOS/AirOS, dan jumlah kandidat interface yang dipakai.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| Q1 | Rotasi interface berulang kali (◀/▶/dropdown) di router nyata sambil memonitor akses jaringan ke perangkat target secara terus-menerus (ping kontinu atau sejenis) | Urutan tambah-dulu-hapus-belakangan benar-benar tidak memutus akses sesaat pun -- tanpa paket hilang akibat rotasi, bukan hanya "cepat" | |
| Q2 | Ambil respons `/rest/interface/bridge/host` dari router nyata saat komputer tersambung, dan catat bentuk JSON persisnya (field `local`, `external`, `on-interface`, `mac-address`) | Bentuk jawaban sesuai asumsi deteksi port komputer G3 (spike §5.11); catat di spek fase-6 §5.11/[Builder] bila berbeda dari yang diasumsikan | |
| Q3 | Setelah rotasi ke interface baru, periksa tabel ARP router | `clearArp` berhasil menghapus entri ARP lama lewat REST (pola sama dengan task 2), tanpa entri tersisa yang membuat perangkat lama masih terlihat "online" di interface sebelumnya | |
| Q4 | Inject tunggal sukses di perangkat Ubiquiti NYATA, Mode Tunggal, dengan >= 2 kandidat interface | Rotasi otomatis (G6) berjalan ke kandidat berikutnya; baris Interface menampilkan port baru sebagai aktif; perangkat berikutnya dapat diinject tanpa colok-cabut kabel | |
| Q5 | Router baru yang belum pernah dilihat aplikasi | Checklist kandidat menyajikan semua interface ethernet tanpa konfigurasi sendiri selain port komputer, dan pilihan tersimpan terkunci ke `routerKey` (serial number routerboard, `sn:<serial>`; cadangan `ib:<identity>::<board>` hanya untuk router tanpa serial) router itu, bukan ke komputer | |
| Q6 | Mulai inject (tunggal atau Multi), lalu selama inject berjalan coba memutar interface lewat ◀/▶/dropdown | Permintaan rotasi DITOLAK `busy` (lihat `canWriteRouter()`) -- bukan diam-diam menunggu antre, dan bukan menulis router di tengah transaksi inject | |

## R. Serial pair pada Country Lock (2026-12-13; spek `2026-12-13-tipe-serupa-serial-pair-aturan-stiker-design.md` bagian 3)

Uji dengan perangkat dari Tipe yang "Serial per unit" = 2 di katalog, dan satu Tipe biasa sebagai pembanding.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| R1 | Inject perangkat dari Tipe pair (tunggal, lalu Multi) | Baris draf lahir dengan SN 1 terkunci dan SN 2 kosong; baris bertanda belum lengkap; Simpan ditahan sampai SN 2 diisi | |
| R2 | Isi SN 2 di tabel draf, lalu Simpan ke Catat Serial Number | Unit tersimpan dua nomor; SN 1 tetap dari perangkat; tidak ada baris ganda | |
| R3 | Inject perangkat dari Tipe biasa | Baris lengkap tanpa kolom SN 2 yang wajib; Simpan tidak tertahan | |

## S. Form QC offline (2026-12-18; spek `2026-12-17-serial-form-qc-custom-design.md` bagian 5.9, keputusan 12)

Prasyarat: minimal satu Tipe `isCountryLock` aktif terhubung ke Form QC aktif di server, dan akun desktop punya izin `serial: edit`.

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| S1 | Tekan tombol sinkron Data Item (katalog) saat server terjangkau | Katalog terunduh; `<userData>/catalog/catalog.json` memuat `qcForms` dan `qcFormId` pada Tipe berform aktif, sedangkan form nonaktif atau terhapus tidak ikut | |
| S2 | Matikan jaringan, buka dialog "Catat Serial Number", pilih Tipe berform dan Lokasi, lalu ketik atau pindai SN | Dialog Form QC terbuka memakai definisi dari katalog offline; tombol Lanjut tertahan sampai isian wajib terisi; selesai mengisi, baris masuk ke draft beserta jawaban dan hasilnya | |
| S3 | Masih tanpa jaringan: tutup dialog, tutup aplikasi sepenuhnya, lalu buka lagi; juga uji inject Country Lock pada Tipe berform | Baris berform bertahan utuh di draft SQLite; baris hasil inject pada Tipe berform masuk draft tanpa jawaban form | |
| S4 | Nyalakan jaringan kembali, buka dialog "Catat Serial Number", lalu tekan Simpan | Serial dan hasil Form QC tersimpan ke server; detail Serial menampilkan hasil form dan PDF mulai dibuat | |
| S5 | Di web, ubah isian Form QC sehingga naik versi sementara draft desktop masih menyimpan hasil versi lama; simpan draft ke server, lalu sinkron ulang katalog di desktop dan catat SN baru | Draft versi lama tetap diterima server dan tersimpan dengan versi saat diisi; setelah sinkron ulang katalog, pengisian baru memakai definisi versi terbaru | |

## T. Perbaikan router, bundel, dan penampil (2026-12-23; BELUM diuji di perangkat nyata)

| No | Langkah | Hasil yang diharapkan | Lulus? |
|---|---|---|---|
| T1 | Terbitkan bundel dengan NAT dan DHCP Server "Semua" tanpa DHCP Network, lalu terapkan ke router | Pemeriksaan draf memberi peringatan DHCP Network; NAT dan IP Pool tertulis di router | |
| T2 | Terapkan dua DHCP Server baru di bridge yang sama | Keduanya tertulis; yang kedua nonaktif; penerapan tidak berhenti | |
| T3 | Terbitkan bundel baru selagi aplikasi terbuka | Dalam sekitar 1 menit progres unduhan tampil di bilah status dan nomor bundel berganti tanpa membuka ulang aplikasi | |
| T4 | Klik nomor bundel di bilah status | Pemeriksaan berjalan saat itu juga dan progresnya tampil | |
| T5 | Mode Tunggal: pilih Merk, lalu pasang perangkat | Halaman perangkat tampil sendiri begitu ping hijau | |
| T6 | Mode Tunggal dan Multi: cabut lalu pasang lagi perangkat yang dilihat | Halaman dibuka ulang begitu ping hijau lagi | |
| T8 | Terbitkan bundel baru selagi inject atau batch Multi berjalan | Bundel diunduh, tetapi yang lama tetap dipakai, juga setelah inject selesai; pemberitahuan tampil dan tombol "Terapkan bundel" baru aktif setelah selesai; menekannya mengganti nomor bundel | |
| T9 | Ulangi T8 tanpa menekan Terapkan, lalu tutup dan buka aplikasi | Bundel baru dipakai | |
| T10 | Terbitkan bundel lain selagi pemberitahuan T8 masih tampil | Nomor di pemberitahuan berganti ke yang terbaru; bundel tidak berganti sendiri | |
| T11 | Mulai batch Multi, lalu terbitkan bundel baru | Inject baru di batch itu tetap berjalan selama unduhan | |
| T12 | Nonaktifkan semua DHCP Server di satu bridge router | Dalam sekitar 1 menit info Router memperingatkan "DHCP nonaktif"; inject tidak ditahan | |
| T13 | Mode Tunggal: ganti Merk ke Merk yang bridge-nya berbeda dan kosong, lalu setujui | Dialog menyebut port dan kedua bridge; port berpindah di router, port komputer tidak berubah, Merk berganti | |
| T14 | Ulangi T13 dengan bridge Merk baru yang tidak ada di router | Port kembali ke bridge lama, Merk tetap, alasan tampil | |
| T15 | Ganti ke Merk yang bridge-nya sudah punya port perangkat | Merk langsung berganti, port yang dipakai disebut, router tidak berubah | |
| T16 | Putuskan router, ganti ke Merk beda bridge, lalu sambungkan router lagi | Merk langsung berganti dengan pemberitahuan; port berpindah sendiri ke bridge Merk di panel tanpa memilih ulang | |
| T17 | Tutup aplikasi dengan port di bridge Merk A, buka lagi, langsung pilih Merk B | Konfirmasi pemindahan port dari bridge A muncul | |
| T18 | Ulangi T16, tetapi sambungkan router lain dengan alamat dan sandi yang sama | Port tidak dipindah otomatis; dialog menyebut nomor seri router berbeda | |

## U. Hasil inject, log, dan pembaruan tampilan (2026-12-24; BELUM diuji di perangkat nyata)

| No | Langkah | Hasil yang diharapkan | Lulus |
|---|---|---|---|
| U1 | Inject satu perangkat sampai selesai | Toast "Proses inject" bisa ditutup dan diganti hasilnya; tab Hasil inject memuat log SSH selama berjalan; tab Log hanya peristiwa ringkas dan menyebut negara bila terbaca ulang | |
| U2 | Cabut perangkat, buka tab Hasil inject dan Log | Data tetap ada dengan "Perangkat terputus, ini data terakhir" dan waktu pembaruannya | |
| U3 | Pindah ke interface lain yang berisi perangkat berbeda, lalu kembali | Tiap interface menampilkan datanya sendiri; serial perangkat lama tidak terbawa ke interface baru | |
| U3a | Inject berhasil di ether1, pindahkan perangkat yang sama ke ether2; lalu tutup dan buka aplikasi | Tab Hasil inject tetap menampilkan hasil dan log SSH-nya; Data perangkat menulis interface ether2 | |
| U3b | Tarik panel kontrol sesempit mungkin; lihat halaman di jendela maksimal dan 1280×720 | Field tetap rapi (lebar minimal 300px); tidak ada scrollbar di luar ruang kerja | |
| U3c | Buka tab Log sesudah inject gagal dan berhasil, di tema terang dan gelap | Baris berwarna menurut jenis dan tetap terbaca | |
| U4 | Ganti perangkat di interface yang sama | Tampilan berganti ke perangkat baru | |
| U5 | Draft Serial: cari MAC dengan pemisah (juga cari Tipe, BU, lokasi), ubah satu baris, hapus satu baris, pilih semua saat tersaring | Tabel sama dengan form Catat; pencarian cocok; hanya dialog "Ubah baris" yang terbuka dan menutup sendiri; hapus satu baris langsung; pilih semua hanya atas baris yang tampil | |
| U5a2 | Selagi foto draft diunggah, pindah ke halaman lain lewat sidebar lalu kembali; kemudian ulangi dengan Keluar akun | Pindah halaman tidak ditanya dan unggahan tetap berjalan; Keluar akun membatalkan unggahan | |
| U5a3 | Di dialog tekan Simpan, konfirmasi, lalu segera tutup dialog; buka lagi | Tab dan dialog terkunci sampai selesai; tidak ada kiriman kedua | |
| U5a4 | Selagi foto diunggah atau gagal, klik notifikasi Windows, tekan F5/Ctrl+R | Halaman tidak dimuat ulang | |
| U5b | Country Lock mode Tunggal dan Multi, termasuk jendela sempit dan baris perangkat terpilih | Garis bawah bar "Panel kontrol", bar alat tengah, dan "Penampil perangkat" satu garis lurus | |
| U6 | Simpan serial hasil inject ke Daftar Serial Number, buka riwayatnya | Rincian "Inject Country Lock berhasil: negara ..., firmware ..." tampil | |
| U7 | Deploy server baru selagi aplikasi terbuka dan senggang | Tampilan berganti sendiri dalam sekitar 1 menit; Merk, Tipe, dan Firmware kembali terisi | |
| U8 | Ulangi U7 selagi inject berjalan atau form terbuka | Tampilan baru berganti sesudah selesai | |
| U9 | Batch Multi beberapa perangkat, salah satunya gagal | Satu toast batch dengan jumlah, satu toast untuk yang gagal; pilih baris untuk melihat log SSH-nya | |
| U10 | Inject Tunggal perangkat yang memulai ulang sesudah skrip, tunggu sampai hidup lagi | Hasil berhasil berstatus "Perlu dicek ulang", lalu terverifikasi saat negara terbaca Indonesia; penanda di draft hilang; interface tidak maju selama belum terverifikasi | |
| U11 | Ulangi U10, tetapi pasang perangkat lain sebelum perangkat pertama hidup lagi | Hasil perangkat pertama tetap "Perlu dicek ulang"; berubah hanya saat perangkat pertama terbaca lagi | |
| U12 | Ulangi U10, tetapi pindah ke mode Multi sebelum perangkat hidup lagi | Hasil dan draft terverifikasi; port router tidak dipindah | |
| U13 | Pasang installer di komputer yang juga memasang PWA, lihat desktop, Start, taskbar, judul jendela, dan tray | Aplikasi desktop berikon logo QC dengan bilah jendela biru bertiga titik di atasnya; PWA berikon logo QC yang sama tanpa bilah | |
| T7 | Ubah pengaturan router di bundel sehingga router belum sinkron | Info Router di bilah status berwarna peringatan "belum sinkron"; tombol terapkan hanya ada di sana | |
| U5a | Lampirkan foto besar di tab Draft Serial lalu sembunyikan panel bawah; buka dialog Catat | Unggahan tetap berjalan; Simpan tertahan sampai selesai atau kegagalan dibuang | |
| U5b | Draft > 100 baris, isi pencarian di tab, buka dialog Catat, Pilih semua | Semua baris terpilih | |
| U5c | Inject selesai selagi dialog Catat masih mencari serial | Baris inject dan hasil pencarian sama-sama ada | |

## V. Mode router, pemeriksaan sebelum inject, dan setup dari pabrik (fase 6; 2026-12-26; diuji sebagian lewat aplikasi di RB850Gx2, RouterOS 7.22.2, 2026-12-26)

V10-V14 butuh router yang di-reset ke pabrik: cadangkan konfigurasinya dulu.

| No | Langkah | Hasil yang diharapkan | Lulus |
|---|---|---|---|
| V1 | Pindah dari Tunggal ke Multi saat router masih dalam keadaan Tunggal | Layar langsung Multi dan mode diterapkan sendiri tanpa dialog port; Mulai tertahan sampai selesai | LOLOS 2026-12-26 (1,2 detik) |
| V2 | Lihat port sesudah V1 | Semua port selain port komputer masuk bridge Multi, DHCP Server "All" aktif, peringatan "interface belum konsisten" tidak muncul | LOLOS 2026-12-26 |
| V3 | Kembali ke Tunggal, centang dua kandidat, colok perangkat di kandidat kedua saja | Hanya port berperangkat itu tersisa di bridge (keduanya kosong: port aktif sebelumnya atau kandidat teratas); DHCP Server Mikrotik aktif bila bundel mengaturnya | (sebelumnya LOLOS 2026-12-26 dengan pilihan satu port; uji ulang) |
| V4 | Pindah ke Tunggal, lalu tekan Batal pada dialog port | Layar tetap Tunggal, peringatan "Terapkan mode" menetap, inject tertahan | LOLOS 2026-12-26 |
| V5 | Cabut kabel router di tengah Terapkan mode, lalu pasang lagi | Peringatan menyebut perubahan terputus; Terapkan ulang berhasil | LOLOS 2026-12-26 dengan koneksi REST diputus di router sesudah dua port masuk; cabut kabel belum dicoba |
| V6 | Ubah port lewat Winbox sesudah mode diterapkan, lalu tekan Inject | Inject ditahan dengan alasannya; perangkat tidak tersentuh | LOLOS 2026-12-26 (port diubah lewat REST, bukan Winbox; terdeteksi sesudah "Periksa lagi") |
| V7 | Mode Tunggal, dua perangkat beralamat sama di dua port | Inject ditahan dengan pesan mencabut perangkat lain | |
| V8 | Pilih Merk Mikrotik dan Tipe wireless-only yang boleh paralel, pilih Mode Multi, mulai batch | Beberapa perangkat di-inject bersamaan dan hasilnya benar | |
| V9 | Matikan router sesudah sempat terbaca | Kartu menampilkan "Terputus sejak" beserta tanggal dan jam | LOLOS 2026-12-26 |
| V10 | Router pabrik, kabel di ether5, buka "Siapkan router baru…", isi sandi label | Nomor seri, board, versi, dan device-mode sama dengan label dan router | LOLOS 2026-12-26 dengan sandi label tiruan; sandi salah ditolak |
| V11 | Router ber-device-mode selain advanced: minta dari dialog setup, cabut daya, pasang lagi setelah 3-5 detik | Dialog mengenali advanced sendiri, dan tombol Siapkan router muncul | LOLOS 2026-12-26 (mode `home`) |
| V12 | Siapkan router, lalu Terapkan konfigurasi | Router terbaca di alamat bundel dengan sandi bundel; berkas, konfigurasi, dan penanda terkirim | LOLOS 2026-12-26 (setup 55 detik, Terapkan 10-13 detik) |
| V13 | Ulangi V12, cabut kabel di tengah jalan, pasang lagi, lalu Siapkan router lagi | Dilanjutkan sampai selesai tanpa reset | LOLOS 2026-12-26 dengan aplikasi dimatikan di tengah jalan; cabut kabel belum dicoba |
| V14 | Buka setup dengan router yang sudah dipakai (bukan pabrik) di 192.168.88.1 | Ditolak dan tidak ada yang berubah | LOLOS 2026-12-26 dengan router terpakai di alamat bundel; varian di `192.168.88.1` belum dicoba |
| V15 | Router terpakai ber-device-mode home: tekan "Minta device-mode advanced" di kartu Router, tutup dan buka lagi kartunya, cabut daya, pasang lagi | Panduan cabut daya tetap tampil; kartu menjadi normal sendiri sesudah router menyala | LOLOS 2026-12-26 |

## W. Setup router tanpa konfigurasi (2026-12-26; spek `2026-12-26-country-lock-router-kosong-design.md`)

**Uji lewat aplikasi terpasang belum dilakukan.** Yang sudah diuji di router nyata hanya pembacaan dan script lewat kedua jalur (spek §3), bukan lewat aplikasi terpasang dengan Windows Firewall-nya. Cadangkan konfigurasi router dulu; reset dengan `no-defaults=yes`.

| No | Langkah | Hasil yang diharapkan | Lulus |
|---|---|---|---|
| W1 | Router kosong, IPv6 aktif, kabel di port mana pun: buka setup, isi sandi, Periksa | Jalur "IPv6", port komputer benar; Windows Firewall tidak menghalangi penemuan | 2026-12-27: lulus lewat aplikasi terkemas (win-unpacked), Firewall diizinkan |
| W2 | Lanjutkan W1: Siapkan router, lalu Terapkan konfigurasi | Router terbaca di alamat bundel dengan sandi bundel; semua port ethernet di bridge | 2026-12-27: Siapkan router lulus lewat aplikasi terkemas (sandi bundel staging kosong, jadi ganti sandi hanya terbukti lewat skrip); Terapkan konfigurasi belum |
| W3 | Router kosong dengan `disable-ipv6=yes`: Periksa, lalu Siapkan | Jalur "MAC-Telnet"; hasil sama dengan W2; Windows Firewall tidak menghalangi | 2026-12-27: Periksa dan Siapkan lulus lewat aplikasi terkemas (RB850Gx2 7.22.2), Firewall sudah diizinkan; sandi bundel kosong, jadi ganti sandi belum terbukti |
| W4 | Router tanpa IP tetapi sudah punya konfigurasi lain (mis. satu aturan NAT) | Ditolak "sudah punya konfigurasi"; tidak ada yang berubah | |
| W5 | Putuskan sambungan sesudah bridge atau alamat dibuat, lalu Siapkan lagi | Dilanjutkan sampai selesai tanpa reset | |
| W6 | Lakukan W1 sambil kartu Router sedang mencari router | Router kosong tetap ditemukan | |
| W7 | Router kosong dengan dua kabel ke jaringan komputer (dua port mengumumkan IPv6 berbeda, mis. lewat switch) | Ditolak "lebih dari satu router kosong"; sandi tidak dikirim. Cabut kabel lain, lalu berhasil | |

## X. Request akses dari desktop (2026-12-26; BELUM diuji)

| # | Langkah | Hasil yang diharapkan |
|---|---|---|
| X1 | Login dengan akun Google yang tidak terdaftar | Tampil tawaran kirim permintaan akses untuk email itu |
| X2 | Kirim, lalu setujui di web, lalu login lagi di desktop | Masuk berhasil |

## Y. Router cepat, port di luar bridge, hasil inject, kredensial (2026-12-28; BELUM diuji di perangkat nyata)

| No | Langkah | Hasil yang diharapkan | Status |
|---|---|---|---|
| Y1 | Colok perangkat di Mode Tunggal | Info tampil segera sesudah menjawab ping | |
| Y2 | Buka aplikasi, jangan tekan "Terapkan", tekan panah interface | Rotasi jalan di semua port bawaan | |
| Y3 | Cabut alamat router dari jangkauan IPv4 (router tetap di kabel) | Kartu Router menemukan router jauh lebih cepat dari 65 detik | |
| Y4 | Beri satu port alamat IP, buka dialog kandidat dan dialog mode | Port itu tidak ditawarkan; alasannya tampil | |
| Y5 | Colok komputer ke port tanpa IP di luar bridge, tekan "Masukkan port ke bridge komputer…" | Konfirmasi menyebut port dan bridge; sesudahnya router terjangkau | |
| Y6 | Ulangi Y5 dengan port anggota bridge lain | Peringatan menyebut bridge asal dan tujuan; port dipindahkan | |
| Y7 | Inject perangkat yang memulai ulang sesudah skrip | Hasil "perlu dicek ulang", bukan gagal; hilang saat terbaca negara Indonesia | |
| Y8 | Colok perangkat bersandi label | Dialog kredensial terbuka sendiri; sandi salah ditahan di dialog | |
| Y9 | Tutup aplikasi, buka lagi, colok perangkat Y8 | Terbaca tanpa mengetik ulang | |
| Y10 | Tekan tombol "Kredensial" di panel kontrol | Dialog atau daftar kredensial muncul | |
| Y11 | Pindahkan perangkat Y8 ke interface lain, buka ulang aplikasi | Terbaca tanpa mengetik (cocok MAC) | |
| Y12 | Multi: perangkat bersandi label yang sudah pernah berhasil | Terbaca dan di-inject dengan sandi itu | |
| Y13 | Hapus kredensial dari daftar, buka ulang aplikasi | Sandi itu tidak dipakai lagi | |
| Y14 | Masukkan satu port ke bridge lain, lalu terapkan mode Multi | Dialog konfirmasi menyebut bridge asal; Batal = tidak ada yang dipindah dan inject Multi tetap bisa jalan | |
| Y15 | Bridge bernama berspasi: rotasi dan terapkan mode | Berjalan tanpa ditolak | |
| Y16 | Multi: inject sampai perangkat reboot dan terbaca lagi | Kolom ping dan negara terisi; badge biru berputar saat inject, lalu "Selesai" hanya sesudah negara Indonesia terbaca | |
| Y17 | Buka daftar kredensial sesudah perangkat berhasil masuk | Badge SN dan MAC muncul pada kredensial yang dipakai | |
| Y18 | "Hapus semua" lalu buka ulang aplikasi | Sandi yang tadi tampil tidak dipakai lagi | |
| Y19 | Multi: dua perangkat bersandi di luar daftar | Satu dialog saja; Batal tidak memunculkan dialog kedua; tombol kunci pada baris membukanya lagi | |
| Y20 | Multi: isi sandi salah lalu benar di dialog | Salah: dialog tetap, tidak masuk daftar. Benar: masuk daftar, perangkat terbaca, perangkat lain yang sama sandinya ikut terbaca | |
| Y21 | Multi berjalan: minimize, tunggu, buka lagi (juga sesudah UI dimuat ulang) | Merk, Tipe, Firmware, BU, dan Lokasi batch tetap terisi | |

## Pengisian hasil

- Penguji dan tanggal: 
- Versi aplikasi (`desktop/package.json`) dan commit: 
- Perangkat yang dipakai (model, firmware): 
- Ringkasan temuan dan keputusan lanjut: 

## AA. Revisi ruang kerja Multi (2026-12-29; BELUM diuji)

| No | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| AA1 | Mode Multi, lihat baris perangkat | Tidak ada tombol mata | |
| AA2 | Pilih perangkat (Multi) dan buka penampil (Tunggal), tekan "Buka di peramban" di panel web | Peramban sistem membuka alamat perangkat itu | |
| AA3 | Mode Multi, isi form | Concurrent, Auto Inject, dan Mulai/Hentikan di dasar panel kontrol (tetap ada saat "Konfigurasi batch" dilipat); petunjuk isian di bawahnya | |
| AA4 | Multi berjalan, pakai Scan, Inject All, Stop Antrean, Cancel All di atas tabel | Bekerja; tabel menempel tanpa bingkai dan jarak | |

## Z. QC App Beta (2026-12-29; BELUM diuji)

| No | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| Z0 | Copot versi ber-appId lama (`id.my.rhd.qc-app`), pasang versi baru | Satu entri di daftar aplikasi; aplikasi jalan | |
| Z1 | Pasang beta di komputer yang sudah punya versi rilis | Dua aplikasi, dua shortcut, ikon berbeda; keduanya bisa jalan bersamaan | |
| Z2 | Buka beta, pilih Lanjut | Judul "QC App Beta · Staging", terhubung ke staging | |
| Z3 | Buka ulang, "Ganti ke production" | Aplikasi terbuka ulang, judul PRODUCTION; login dan draft staging tidak terbawa | |
| Z4 | Tekan menu Country Lock di web saat keduanya terpasang | Web production membuka versi rilis; web staging membuka beta | |
| Z5 | Merge perubahan desktop ke `dev` sesudah beta terpasang | Beta menawarkan pembaruan, juga saat memakai server production | |

## AB. Terminal SSH (2026-12-30; spek `2026-12-30-country-lock-terminal-design.md`; BELUM diuji)

| No | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| AB1 | Info Router, tekan "Terminal" | Tab Terminal terbuka, login otomatis, perintah RouterOS jalan | |
| AB2 | Data perangkat (Tunggal) dan aksi baris (Multi), tekan "Terminal" | Masuk ke perangkat yang dipilih; sesi sebelumnya tertutup | |
| AB3 | Ketik Ctrl+Enter, Ctrl+B, Esc di terminal | Tidak memicu inject, sidebar, atau panel; diterima perangkat | |
| AB4 | Pilih teks lalu Ctrl+C; tempel skrip panjang dengan Ctrl+V | Tersalin; tertempel utuh | |
| AB5 | Ganti tab panel lalu kembali; ubah tinggi panel | Sesi tetap hidup; ukuran baris/kolom mengikuti | |
| AB6 | Perangkat dengan sandi yang tak dikenal | Dialog kredensial, lalu tersambung sesudah sandi benar | |
| AB7 | Mulai inject pada perangkat yang terminalnya terbuka | Sesi diputus; terminal perangkat itu tak bisa dibuka sampai selesai; terminal router tetap | |
| AB8 | Ganti mode, IP perangkat Multi berubah, atau muat ulang UI | Sesi ditutup | |
| AB9 | Buka terminal di aplikasi desktop lama (jembatan < 29) | Tab dan tombol Terminal tidak tampil | |
| AB10 | Cabut kabel atau matikan router selagi terminal tersambung | Dalam kira-kira 30 detik status berubah menjadi terputus | |
| AB11 | Buka Country Lock tanpa sesi terminal; lalu buka terminal, pindah halaman, dan kembali | Tab Terminal hanya ada selama ada sesi; sesudah kembali tidak ada dan panel menampilkan Hasil inject | |

## AC. Progres pembaruan dan pasang saat ditutup (2026-12-30; spek `2026-12-30-desktop-progres-pembaruan-design.md`; BELUM diuji)

Butuh dua rilis nyata (N terpasang, N+1 terbit). Uji di komputer uji, bukan komputer kerja.

| No | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| AC1 | Tentang aplikasi > Periksa pembaruan > Unduh | Bilah kemajuan naik (persen dan MB); dialog bisa ditutup | |
| AC2 | Tutup dialog selagi mengunduh | Indikator header menampilkan persen, lalu "Siap dipasang"; diklik = dialog Tentang terbuka | |
| AC3 | Putus jaringan di tengah unduhan | Pesan gagal di dialog dan indikator; bisa diunduh ulang | |
| AC4 | "Pasang sekarang" | Aplikasi mulai ulang di N+1 dengan jendela tampil | |
| AC5 | Sudah login, sudah terunduh: tekan tutup jendela | Terpasang senyap; aplikasi jalan lagi tersembunyi di tray; notifikasi tetap masuk; dibuka dari tray = N+1 | |
| AC6 | Sesudah AC5, periksa shortcut Start Menu dan desktop, serta pin taskbar | Masih ada, ikon benar, membuka aplikasi | |
| AC7 | Tutup jendela dengan isian belum disimpan, dialog terbuka, terminal tersambung, Auto Inject menyala, atau Multi menunggu perangkat | Muncul dialog "Selesaikan dulu / Batal / Hentikan"; "Batal" dan "Selesaikan dulu" membiarkan jendela terbuka, isian dan sesi utuh | |
| AC8 | Tutup jendela saat inject Tunggal, pilih "Selesaikan dulu" | Jendela tetap ada; sesudah inject selesai jendela tertutup sendiri dan hasil tercatat di draft | |
| AC8a | Ulang AC7 dan AC8, pilih "Hentikan" (dengan dan tanpa pembaruan siap) | Kegiatan berhenti; Auto Inject mati; jendela tertutup; ada pembaruan = terpasang dan jalan lagi di tray | |
| AC8b | Tutup jendela saat ubah adapter jaringan atau terapkan konfigurasi router | Tanpa tombol "Hentikan"; "Selesaikan dulu" menutup sesudah selesai | |
| AC8e | Terapkan konfigurasi router, tutup jendela, "Selesaikan dulu" (dialog router tetap terbuka) | Sesudah tahap Selesai jendela tertutup sendiri | |
| AC8g | Terapkan konfigurasi router sampai gagal, tutup jendela, "Selesaikan dulu" | Jendela tetap terbuka dengan pesan galat | |
| AC8f | "Hentikan" saat inject lambat berhenti | Toast "Sedang menghentikan…", Auto Inject mati; kegiatan baru muncul = jendela tidak ditutup dan diberi tahu | |
| AC8c | "Keluar" dari menu tray selagi ada kegiatan; lalu matikan Windows selagi ada kegiatan | Tray: dialog yang sama. Shutdown: tidak ditahan | |
| AC8d | Tampilan macet (mis. jeda di DevTools build uji), tutup jendela lalu "Hentikan" | Dialog tetap muncul dan jendela akhirnya tertutup | |
| AC9 | Sesudah AC5, buka ikon aplikasi (instans kedua) dan tautan `qc://country-lock` | Jendela tampil | |
| AC10 | Belum login, sudah terunduh: tutup jendela | Aplikasi keluar, terpasang, tidak jalan lagi sendiri | |
| AC11 | Beta: ulangi AC5 | Tidak muncul dialog pilih server; server tetap yang dipakai sebelumnya | |
| AC12 | Layar "Perlu pembaruan" > Perbarui sekarang | Bilah kemajuan, lalu mulai ulang otomatis | |
| AC13 | Ulang AC12 dengan inject/terminal/Auto Inject aktif di Country Lock | "Menunggu kegiatan selesai"; baru mulai ulang sesudah semuanya selesai | |

## AD. Country Lock berjalan di halaman lain (2026-12-30; BELUM diuji)

| No | Langkah | Yang diharapkan | Hasil |
|---|---|---|---|
| AD1 | Mulai inject Tunggal, pindah ke Daftar Tipe, tunggu selesai | Toast hasil muncul di halaman itu; baris draft ada tepat satu | |
| AD2 | Selagi inject berjalan di halaman lain | Butir Country Lock di sidebar bertanda; status bar menampilkan interface, SN, IP, tipe, dan progres | |
| AD3 | Klik butir status bar (juga dengan Tab lalu Enter); sorot dengan tetikus | Panel rincian terbuka dengan tombol Buka Country Lock; sorot menampilkan ringkasan | |
| AD4 | Mode Multi berjalan dengan Auto Inject, pindah halaman, colok perangkat | Perangkat tetap diproses; hitungan aktif/antre/selesai/gagal di status bar berubah | |
| AD5 | Saat belum masuk akun, mulai inject Tunggal, lalu selesaikan login desktop selagi inject berjalan (jendela dimuat ulang) | Inject tetap tampil berjalan, tombol Inject terkunci, hasil tercatat tepat sekali | |
| AD6 | Saat inject berjalan, tutup aplikasi paksa lalu buka lagi | Serial tercatat di draft bertanda perlu dicek ulang | |
| AD7 | Buka terminal dan penampil web, lalu pindah halaman | Keduanya tertutup, inject tetap jalan | |
| AD8 | Di halaman lain dengan status bar tampil, lihat tabel, papan Serah Terima, tombol mengambang, dan bar aksi bawah (jendela sempit) | Tak ada yang tertutup status bar | |
| AD9 | Tutup paksa aplikasi saat log masih menampilkan baris skrip (sebelum verifikasi), buka lagi | Satu baris draft bertanda perlu dicek ulang; toast menyebut hasil inject tidak diketahui | |
| AD10 | Inject dengan sandi salah; lalu inject yang skripnya gagal atau dibatalkan di tengah jalan (juga lewat "Hentikan" saat menutup aplikasi, dan dengan UI dimuat ulang sebelum gagal) | Sandi salah: tak ada baris. Selebihnya: tepat satu baris draft bertanda perlu dicek ulang. Perangkat yang menolak membuka kanal untuk baris pertama (sulit dibuat manual; dijaga tes) juga tanpa baris | |
| AD11 | Auto Inject Tunggal menyala, lalu ada bundel UI baru; matikan Auto Inject | UI tidak dimuat ulang selama menyala; dimuat ulang sesudah dimatikan | |
| AD12 | Auto Inject Tunggal menyala, klik notifikasi Windows (atau login desktop) | Sesudah dimuat ulang muncul satu toast Auto Inject dimatikan | |
| AD13 | Multi berjalan dengan Auto Inject dan antrean berisi, keluar akun | Auto Inject mati, yang berjalan selesai (juga yang masih di pemeriksaan awal), antrean tidak dimulai tetapi batch dan targetnya tetap ada, satu toast | |
| AD14 | Multi menunggu perangkat, buka Country Lock dari peramban dengan akun lain lalu pilih ganti | Auto Inject Multi mati, antrean dijeda, dan sesudah dimuat ulang muncul satu toast akun berganti | |
| AD15 | Hapus satu baris draft di tab Draft Serial dan di form Catat (juga dalam dialog); coba Batal lalu Hapus | Konfirmasi muncul; Batal mempertahankan baris; Hapus membuangnya | |
| AD16 | Ulangi AD9, lalu sambungkan lagi perangkat yang sama setelah negaranya Indonesia; ulangi dengan menutup paksa saat tahap verifikasi | AD9 (sebelum verifikasi): baris tetap perlu dicek ulang. Saat verifikasi: menjadi berhasil | |
| AD17 | Buat inject gagal di tengah skrip, sunting Lokasi barisnya, ganti Tipe/BU/Lokasi di form, lalu inject ulang perangkat yang sama (juga Tipe pair ke Tipe satu nomor) | Baris memakai Tipe/BU/Lokasi terbaru; SN 2 tidak hilang dan baris menahan Simpan sampai dikosongkan; baris yang sudah sukses tidak berubah, juga sesudah aplikasi ditutup lalu dibuka lagi; pesan penolakan lama hilang; inject ulang dengan target lain selagi Simpan berjalan tidak membuang baris, dan Simpan berikutnya atas baris Cek Ulang meminta konfirmasi dobel (juga sesudah aplikasi dibuka ulang) | |

## AE. Satu form, mode dipilih terakhir (2026-12-31; BELUM diuji di perangkat nyata)

| # | Langkah | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| AE1 | Isi Merk, Tipe berparalel, Firmware, BU, Lokasi; pilih Mode Multi lalu kembali ke Tunggal | Isian tidak berubah; tak ada tombol mode di navbar | |
| AE2 | Di Multi, ganti Tipe (atau Merk) ke yang tak boleh paralel, lalu pilih lagi Tipe paralel | Tetap Tunggal, Auto Inject mati, router tidak ditulis sendiri (peringatan "Terapkan mode" bila perlu) | |
| AE3 | Saat batch berjalan, muat ulang tampilan sebelum Data Tipe tersinkron | Halaman kembali ke Multi, tombol Hentikan ada; sesudah katalog termuat isian sama dengan batch dan terkunci | |
| AE4 | Saat batch berjalan, cabut centang "Boleh inject paralel" lalu sinkronkan Data Tipe | Tetap Multi sampai dihentikan, sesudah itu kembali ke Tunggal | |
| AE5 | Cabut kabel Ethernet adapter, di Tunggal dan di Multi | Pesan penahan yang sama tampil di bawah form pada kedua mode; Inject/Mulai nonaktif | |
| AE6 | Di Tunggal perangkat terbaca, pindah ke Multi, lalu cabut/ganti perangkat dan kembali ke Tunggal (2027-01-01) | Selama Multi tak ada ping/login/dialog kredensial Tunggal (periksa log perangkat); router jump tetap terpantau; kembali = perangkat dibaca lagi dari nol | |
| AE7 | Muat ulang tampilan selagi batch Multi berjalan, dan selagi inject Tunggal berjalan | Multi: tak ada login Tunggal; Tunggal: progres diteruskan seperti biasa | |

## AF. Hasil inject susulan ke server (spek 2026-12-31 bagian B; belum diuji di perangkat nyata)

| # | Langkah | Hasil yang diharapkan | Status |
|---|---|---|---|
| AF1 | Multi: inject, Simpan sebelum negara terbaca, tunggu perangkat terbaca Indonesia | Riwayat Serial Number memuat "Hasil inject diperbarui" satu kali | |
| AF2 | Sama seperti AF1 di Mode Tunggal, termasuk Simpan selagi tahap verifikasi | Sama | |
| AF3 | SN yang belum pernah disimpan: hapus baris dari draft tanpa Simpan, lalu perangkat terbaca Indonesia | Tak ada kejadian di server | |
| AF4 | Terverifikasi saat jaringan putus, tutup aplikasi, buka lagi, sambungkan jaringan | Terkirim tanpa membuka halaman Country Lock | |
| AF5 | Keluar akun sebelum terkirim, masuk akun lain | Terkirim; pelaku = pencatat barisnya (atau akun yang masuk bila baris tanpa pencatat atau buktinya tak berlaku) | |
| AF6 | Kirim saat pencatat maupun akun yang masuk tanpa hak `serial: edit` di BU serial | Tak ada toast berulang; 7 hari sesudah penolakan pertama muncul toast berisi SN | |
| AF7 | Simpan sebelum terverifikasi, inject ulang SN itu, hapus baris barunya, tunggu terbaca Indonesia | Hasil baru tetap masuk riwayat | |
| AF8 | SN di-scan manual, perangkatnya di-inject, Simpan sebelum terverifikasi | Hasil menyusul ke riwayat | |
| AF9 | Simpan sebelum terverifikasi, hentikan batch, mulai lagi (juga sesudah aplikasi dibuka ulang) dengan perangkat masih tercolok | Terverifikasi dan terkirim tanpa inject ulang | |

## Izin pencatat dan draft bersama (2027-01-01; BELUM diuji di perangkat)

Spek `docs/superpowers/specs/2027-01-01-serial-pencatat-dan-catat-ulang-design.md`. Akun A: `serial: edit` di BU X. Akun B: `serial: edit` di BU Y saja.

| # | Langkah | Hasil yang diharapkan |
|---|---|---|
| PD1 | A inject atau scan serial BU X, keluar; B masuk dan Simpan | Tersimpan; riwayat: pelaku A, "Disimpan oleh B"; baris menampilkan nama A sebelum disimpan |
| PD2 | B menyunting baris milik A lalu Simpan | Pencatat tetap A |
| PD3 | Nonaktifkan akun A sebelum B Simpan | Dinilai dengan izin B (ditolak bila B tak berhak di BU X) |
| PD4 | Isi draft lewat `/serial/new`, tab Draft Serial, dan dialog Catat | Ketiganya menampilkan draft yang sama |
| PD5 | Punya draft lama di `localStorage` (versi sebelumnya), buka `/serial/new` sebagai pemiliknya | Baris masuk draft bersama sekali, pencatat = akun itu, tanpa ganda |
| PD6 | Putus jaringan, inject lebih dari 12 jam sejak terakhir tersambung | Baris tanpa pencatat; disimpan dengan izin penyimpan |
| PD7 | Ekspor `.qcsn` dari draft berpencatat, buka berkasnya | Tidak memuat bukti pencatat |

## Y. OCR Scan, kamera komputer (2027-01-01; BELUM diuji)

Spek `docs/superpowers/specs/2027-01-01-country-lock-ocr-stiker-design.md`. Butuh webcam, stiker asli, dan perangkat uji.

| # | Langkah | Hasil yang diharapkan |
|---|---|---|
| OC1 | Nyalakan saklar OCR Scan, tunjukkan stiker asli tiap Merk ke webcam | Username dan password terbaca, masuk antrean dengan lencana "OCR komputer" |
| OC2 | Tanpa internet dan tanpa login, ulangi OC1 | Tetap membaca |
| OC3 | Pasang lewat installer, ulangi OC1 | Model termuat dari aplikasi terpasang, tanpa galat |
| OC4 | Desktop berjembatan di bawah 32 dengan UI baru | Saklar OCR Scan tidak tampil |
| OC5 | Panel web disembunyikan, mode Tunggal dan Multi | Panel Kamera OCR tetap tampil |
| OC6 | Password dengan huruf mirip (mis. 0/O) terbaca salah | Alternatif dicoba; yang berhasil menggantikan password baris |
| OC7 | Kasus terburuk: bawaan + antrean + diingat + 6 alternatif semuanya ditolak, Mikrotik dan Ubiquiti | Akun perangkat tidak terkunci |
| OC8 | Stiker yang sudah ditolak tetap di depan kamera | Tidak ada percobaan login baru |

## AG. OCR Scan dari ponsel, sisi komputer (2027-01-02; BELUM diuji)

Spek `docs/superpowers/specs/2027-01-01-country-lock-ocr-stiker-design.md` §3, §6, §7. Langkah di ponsel ada di `docs/e2e-checklist.md` (OS1-OS18).

| # | Langkah | Hasil yang diharapkan |
|---|---|---|
| AG1 | Pasang lewat installer, masuk, nyalakan OCR Scan, pilih sumber Ponsel | Tanpa panel kamera; status "Belum ada ponsel"; Kode QR aktif dan ponsel dapat tersambung (aliran lewat `app://qc`) |
| AG2 | Desktop berjembatan 32 dengan UI baru | Saklar dan kamera komputer jalan; pilihan sumber tidak tampil |
| AG3 | Belum masuk, atau akun tanpa izin `countrylock` | Ponsel nonaktif dengan alasan; Kamera komputer tetap jalan |
| AG4 | Tutup lalu buka lagi aplikasi | Komputer tetap dikenali ponsel (identitas sama); ponsel menampilkan antrean sesi baru |
| AG5 | Password dari scan ponsel salah di huruf mirip | Alternatif dicoba seperti hasil kamera komputer |
