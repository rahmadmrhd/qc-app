# Checklist E2E manual (di URL /exec)

Siapkan: akun A = `ADMIN_EMAIL`; akun B terdaftar dengan role ber-`access: view`; akun C tidak terdaftar.

| # | Langkah | Hasil yang diharapkan | PRD |
|---|---|---|---|
| 1 | Buka URL `/exec` di jendela privat | Halaman login dengan tombol "Masuk dengan Google" | FR-A1 |
| 2 | Login dengan akun A | Kembali ke aplikasi, beranda tampil, URL tanpa `?code=`/`&state=` | FR-A1, FR-A6 |
| 3 | Refresh halaman (F5) | Tetap login, tidak muncul "Login gagal" | FR-A3, FR-A6 |
| 4 | Buka Akses → Pengguna, refresh | Tetap di halaman Pengguna (hash di URL) | FR-A6 |
| 5 | Buat role "Pemantau" (access: Lihat) dan user B dengan role itu | Tersimpan, tercatat di sheet `audit_log` | FR-M2, FR-M5, FR-M7 |
| 6 | Login sebagai B di browser lain | Melihat Users/Roles tanpa tombol Tambah/Ubah | FR-P5 |
| 7 | Sebagai B, di console DevTools frame aplikasi jalankan `google.script.run.withSuccessHandler(console.log).api('access.users.save', JSON.stringify({email:'x@y.com',name:'X',status:'active',roleIds:[]}), localStorage.getItem('qc.session'))` | Respons `"code":"FORBIDDEN"` | FR-P4 |
| 8 | Sebagai A, nonaktifkan B; B klik menu apa pun | B kembali ke halaman login | FR-A5 |
| 9 | Login dengan akun C | Pesan "Email … belum terdaftar" beserta emailnya | FR-A2 |
| 10 | Sebagai A, coba nonaktifkan akun sendiri / hapus role yang dipakai | Ditolak dengan pesan jelas | FR-M3, FR-M6 |
| 11 | Logout | Kembali ke login; login ulang berhasil | FR-A4 |
| 12 | Buka `#/tidak-ada` | Halaman 404 | FR-S3 |
| 13 | Buka di ponsel | Sidebar menjadi menu geser, tabel bisa digulir | FR-S1, NFR-7 |
| 14 | Isi nama user `=1+1`, buka sheet `users` | Sel berisi teks `=1+1`, bukan `2` | NFR-1 |
| 15 | Ganti tema ke Gelap, refresh; lalu ganti ke Ikuti sistem | Tema bertahan setelah refresh tanpa kedipan putih; toast ikut tema | FR-S4 |
| 16 | Buat dua lokasi (mis. JKT dan BDG) di Akses → Lokasi | Tersimpan, tercatat di `audit_log` (`location.create`) | FR-L1–L4 |
| 17 | Edit user B: tambah penugasan JKT = role Manajer dan BDG = role Pemantau | Tersimpan; tabel Users merangkum penugasan per lokasi | FR-AS1, FR-AS4 |
| 18 | Login sebagai B | Pemilih lokasi tampil di header ("Semua lokasi"); memilih satu lokasi mengubah label dan bertahan setelah refresh | FR-C1, FR-C2 |
| 19 | Nonaktifkan lokasi BDG, muat ulang B | BDG hilang dari pemilih | FR-L3, FR-P8 |
| 20 | Pasang role ber-Akses pada penugasan lokasi tertentu (bukan Semua lokasi) | Menu Akses tidak tampil untuk user itu | FR-P7 |
| 21 | Di console frame aplikasi, panggil `api` method berlokasi dengan `locationIds` berisi lokasi yang tidak diizinkan | `"code":"FORBIDDEN"`, tidak ada data | FR-E2 |
| 22 | Admin non-super mengedit penugasannya sendiri hingga kehilangan Kelola global | Ditolak dengan pesan jelas | FR-AS5 |
| 23 | Buka Log Audit, detail `user.update` yang mengubah penugasan | Diff menampilkan lokasi dan role yang ditambah, diubah, dihapus | FR-AU2, FR-AU3 |
| 24 | (Tidak berlaku lagi: migrasi `setup` aplikasi Apps Script lama; skema MariaDB dibuat migrasi server saat start) | - | NFR-L2 |
| 25 | Dengan Google terkonfigurasi (`docs/setup-google.md`), unggah gambar pertama | Folder lampiran dibuat di bawah `GOOGLE_ROOT_FOLDER_ID` (atau memakai `ATTACHMENTS_FOLDER_ID`) dan id-nya tercatat di tabel `settings`; berkas muncul di Drive | FA1 |
| 26 | Unggah gambar kedua (atau mulai ulang server lalu unggah) | Tidak ada folder kedua; id folder sama | FA1 |
| 27 | (Fase B) Di halaman Item, sisipkan gambar ke detail Markdown lewat tombol, tempel, dan seret; simpan | Gambar terunggah (≤ 1 MB, ≤ 1600 px), tampil di pratinjau dan di halaman detail setelah muat ulang; baris `files` bertanda pemilik item | FA2, FA3, FA5 |
| 28 | (Fase B) Login sebagai user dengan `item: view` saja, coba unggah lewat console `api('files.upload', ...)`; lalu sisipkan Markdown berisi `<script>`, `[x](javascript:alert(1))`, dan gambar `https://` | Unggah `FORBIDDEN`; Markdown tampil sebagai teks/tautan mati tanpa eksekusi dan tanpa memuat gambar eksternal | FA3, FA6 |
| 29 | Buat item lengkap di Data Item: merk, tipe, country lock, dua nama lain, dua stiker (satu bergambar contoh), dua kelengkapan, tiga gambar galeri, detail Markdown dengan gambar disisipkan lewat tombol, tempel, dan seret | Tersimpan; halaman detail menampilkan semuanya; semua gambar tampil dan hanya terbuka bila login | FI2, FI5, FA5 |
| 30 | Unggah foto asli > 4 MB (mis. dari kamera) | Terunggah tanpa galat; ukuran tersimpan ≤ 1 MB dan sisi terpanjang ≤ 1600 px | FA2 |
| 31 | Buat item dengan tipe "es-24 250w" bila "ES 24 250W" (merk sama) sudah ada | Ditolak, pesan di bawah field Tipe | FI3 |
| 32 | Beri nama lain yang sama dengan nama lain item lain | Ditolak, pesan di bawah field Nama lain | FI3 |
| 33 | Login sebagai user `item: view`, buka Data Item | Daftar dan detail terlihat; tidak ada tombol Tambah, Ubah, Nonaktifkan | FI1, FI4 |
| 34 | Login sebagai user `item: edit`, ubah sebuah item | Berhasil; tidak ada tombol Nonaktifkan | FI4 |
| 35 | Login sebagai user `item: manage`, nonaktifkan lalu aktifkan item | Status berubah; item nonaktif tetap muncul dengan filter "Nonaktif" | FI4 |
| 36 | Buka Log Audit, detail `item.update` yang mengubah kelengkapan dan detail | Kelengkapan tampil per entri berwarna; "Isi Markdown diubah" tanpa hash; tidak ada isi Markdown penuh | FAU1, FAU2 |
| 37 | Cari "es24" di daftar item | Menemukan "ES 24 250W" | FI1 |
| 38 | Sisipkan `<script>alert(1)</script>` dan `[x](javascript:alert(1))` ke detail lalu simpan dan buka detail | Tampil sebagai teks/tautan mati; tidak ada dialog; tidak ada gambar eksternal termuat | FA6 |
| 39 | Buat item dengan merk yang belum ada (ketik "Mikrotik2") | Petunjuk "Merk baru … akan dibuat"; setelah simpan merk muncul di halaman Merk dan Log Audit mencatat `brand.create` | FI8 |
| 40 | Ketik merk dengan huruf berbeda ("ubiquiti") untuk merk yang ada | Petunjuk memakai merk yang sudah ada; tidak ada merk kedua | FI8 |
| 41 | Di halaman Merk ganti nama merk yang dipakai beberapa item | Nama di daftar dan detail semua item berubah; ganti ke nama merk lain ditolak; `brand.update` di Log Audit | FI8 |
| 42 | Nonaktifkan merk lalu buat item baru dengan merk itu | Ditolak: "aktifkan dulu di halaman Merk" | FI8 |
| 43 | Isi `DRIVE_FOLDER_ID` dengan id folder yang tidak ada lalu jalankan `setup` | Laporan "Folder Drive TIDAK dapat diakses"; properti tidak berubah; tidak ada folder baru | FS13 |
| 44 | ~~dihapus 2026-11-08~~ | Modul sinkron QC Desktop dihapus; baris dipertahankan agar nomor tidak bergeser | - |
| 45 | ~~dihapus 2026-11-08~~ | Modul sinkron QC Desktop dihapus; baris dipertahankan agar nomor tidak bergeser | - |
| 46 | ~~dihapus 2026-11-08~~ | Modul sinkron QC Desktop dihapus; baris dipertahankan agar nomor tidak bergeser | - |
| 47 | ~~dihapus 2026-11-08~~ | Modul sinkron QC Desktop dihapus; baris dipertahankan agar nomor tidak bergeser | - |
| 48 | ~~dihapus 2026-11-08~~ | Modul sinkron QC Desktop dihapus; baris dipertahankan agar nomor tidak bergeser | - |
| 49 | ~~dihapus 2026-11-08~~ | Modul sinkron QC Desktop dihapus; baris dipertahankan agar nomor tidak bergeser | - |
| 50 | ~~dihapus 2026-11-08~~ | Modul sinkron QC Desktop dihapus; baris dipertahankan agar nomor tidak bergeser | - |
| 51 | ~~dihapus 2026-11-08~~ | Modul sinkron QC Desktop dihapus; baris dipertahankan agar nomor tidak bergeser | - |
| 52 | ~~dihapus 2026-11-08~~ | Modul sinkron QC Desktop dihapus; baris dipertahankan agar nomor tidak bergeser | - |
| 53 | Login WH (`handover: edit`): Serah Terima → Tambah task (langsung form bulk, satu kartu); ketik customer baru, tempel di editor catatan kartu dua baris `CRS310 = 1 unt` dan `RB5009UG = 1 unt` → Simpan | Nomor `ST-YYYYMMDD-001`, status Baru; catatan tampil sebagai dua butir checklist; Log Audit memuat `customer.create` lalu `handover.create` | FC2, FH2, FH3, FH4 |
| 54 | Buat task tanpa mengisi customer (opsional), lalu task kedua di hari yang sama dengan ejaan customer berbeda ("pt. maju  jaya") | Task tanpa customer tersimpan (daftar menampilkan "—", detail "Tanpa customer"); task kedua memakai customer yang sama (ejaan resmi), nomor `-002`, tidak ada customer ganda | FC2, FH4 |
| 55 | Ketik nama customer mirip ("Maju Jaya PT" atau typo) | Petunjuk "Mirip: …, pakai ini?" dapat diklik; tidak memblokir simpan | FC4 |
| 56 | Buka form Tambah task sebagai WH | Langsung form bulk tanpa pengalih "Satu task"/"Banyak task": lokasi, panel Tempel dari WhatsApp, dan satu kartu berisi customer (opsional) dan editor catatan; tidak ada kolom item, tipe, atau qty, dan tidak ada tautan "Tambah item baru" | FH2 |
| 57 | Login QC (`qc: edit`): buka task Baru; centang satu butir, lalu butir kedua; tekan Mark done | Status Baru → Dikerjakan → Selesai; nama dan waktu centang tampil; audit `handover.check` per butir dan `handover.done` | FQ1, FQ2, FQ4 |
| 58 | Dua QC membuka task yang sama dan mencentang butir berbeda, lalu butir yang sama, hampir bersamaan | Tidak ada centang yang hilang; mencentang butir yang sama tidak saling membatalkan | FQ1 |
| 59 | Buka task Dibatalkan sebagai QC lalu sebagai WH; buka task Selesai sebagai QC dan WH | Dibatalkan: QC tidak melihat Mark done, centang ditolak (API langsung → `CONFLICT`); "Buka kembali" hanya tampil untuk WH dengan `handover: manage`. Selesai: tidak ada Mark done dan tidak ada Buka kembali | FH7, FQ6 |
| 60 | WH (`handover: edit`) mengubah teks butir yang sudah dicentang; lalu mencoba menghapus butir yang sudah dicentang | Teks diubah: centang butir itu kembali kosong dan tercatat di audit `handover.update`; penghapusan butir tercentang ditolak dengan pesan jelas | FH7 |
| 61 | WH (`handover: manage`) batalkan task (konfirmasi); WH `edit` saja | Task Dibatalkan, baca saja, audit `handover.cancel`; WH `edit` tidak melihat tombol Batalkan | FH8 |
| 62 | User dengan akses lokasi A saja: pilih lokasi lain / buka URL task lokasi B | Tidak ada data lokasi B; detail menampilkan "Task tidak ditemukan di lokasi aktif"; panggilan API ke lokasi B → `FORBIDDEN` | FH1, FH6 |
| 63 | Pilih dua lokasi di header, lalu satu | Daftar menggabungkan task; kolom Lokasi tampil hanya saat lebih dari satu lokasi | FH6 |
| 64 | Halaman Customer: ganti nama, nonaktifkan; buat task dengan customer nonaktif | Pesan "dinonaktifkan; aktifkan dulu di halaman Customer"; ganti nama ke nama customer lain ditolak | FC5 |
| 65 | WH tanpa izin `item` membuka form task | Saran customer tetap muncul (rute serah terima) | FC3 |
| 66 | Log Audit: `handover.update`, `handover.check`, dan `handover.done` | Isi catatan tampil sebagai "diubah" tanpa diff teks penuh; butir checklist dibandingkan per entri berwarna; status berlabel Indonesia | FAU1, FAU2 |
| 67 | Ukuran ponsel (375×812) pada daftar, form, dan detail task | Tidak ada gulir horizontal halaman | NFR6 |
| 68 | Buka form ubah item/task yang sama di dua tab; simpan di tab 1 lalu simpan di tab 2 | Tab 2 ditolak: "sudah diubah orang lain; muat ulang halaman…"; data tab 1 tidak tertimpa | Konkurensi optimistis |
| 69 | Buat item bertipe `0815`, `1/2`, atau `2026-10-15`, lalu buka daftar dan detail | Tipe tampil persis seperti diketik (bukan 815 atau tanggal); sel sheet berformat teks | Sel teks |
| 70 | Tekan Mark done pada task tanpa butir checklist (catatan berupa paragraf saja); lalu buka Log Audit | Task Selesai; Mark done tidak lagi tampil untuk task Selesai; satu baris `handover.done` | FQ2, FAU1 |
| 71 | Centang satu butir, lalu batal centang dari halaman detail; buka Log Audit | Dua baris audit `handover.check` dan `handover.uncheck`, masing-masing dengan pelaku dan waktu | FQ1, FQ4 |
| 72 | Akses → Role: modul "QR Code Label" tampil dengan level Lihat/Ubah/Kelola | Level tersimpan dan menentukan tombol di halaman QR Code | FQR/izin |
| 73 | Jalankan `setup` setelah deploy | Laporan memuat folder "QC App QR" dan "QC App QR Dokumen" siap; sheet `qr_designs` dan `qr_documents` ada | FS13 serupa |
| 74 | Buat konfigurasi: title, subtitle, link, footer, ukuran diubah | Pratinjau 3 × 3 berubah seketika; overflow memunculkan peringatan merah | FQR2, FQR3 |
| 75 | Tekan "Pratinjau lembar" | Dialog menampilkan lembar 10 × 14 dengan garis potong; menutupnya tanpa efek | FQR4 |
| 76 | *(diganti PB20-PB22, 2026-12-25)* Pakai logo (unggah), lalu buat konfigurasi lain dan pilih "Pakai logo dari konfigurasi lain" | Logo muncul di QR tanpa unggah ulang; QR tetap terbaca saat dipindai dari layar | FQR5, NFR3 |
| 77 | Duplikat konfigurasi | Form buat terisi penuh, judul "(salinan)"; logo ikut tanpa unggah | FQR6 |
| 78 | Ekspor (dialog konfirmasi → Simpan ke Drive) | Folder "QC App QR" berisi PDF dan PNG; status Sudah diekspor dengan pelaku dan waktu | FQR10 |
| 79 | Buka PDF hasil: ukuran halaman | 300 × 420 mm, 1 halaman, 140 label, garis potong tipis; cetak 100% dan ukur label = 30 mm | NFR4 |
| 80 | Ubah judul lalu lihat daftar; Ekspor ulang | Status "Berubah sejak ekspor"; dialog memperingatkan penimpaan; berkas lama masuk sampah Drive | FQR9, FQR11 |
| 81 | Dua tab: ubah konfigurasi di tab 1, ekspor di tab 2 dengan halaman lama | Tab 2 ditolak (CONFLICT) tanpa menulis berkas | FQR12 |
| 82 | Unduh PDF/PNG sebagai user level Lihat | Berkas terunduh lewat aplikasi; user tanpa akses folder Drive tetap bisa | FQR13 |
| 83 | Sumber link "PDF di Drive": unggah PDF | Dialog menyebut berbagi publik; setelah konfirmasi URL berbagi tampil dan dapat dibuka di jendela penyamaran | FQR15, FQR16 |
| 84 | Ganti PDF pada konfigurasi yang memakainya | URL tetap sama (Drive API v3 lewat UrlFetch bekerja); dokumen baru terbuka di URL lama | FQR17 |
| 85 | Hapus konfigurasi | Berkas ekspor ke sampah; PDF sumber dan logo tetap ada | FQR7, FQR18 |
| 86 | Link 300 karakter dengan QR 12 mm | Peringatan "QR terlalu padat"; ekspor tetap boleh | R4 |
| 87 | Title berisi huruf Mandarin atau emoji | Ditolak dengan pesan karakter tidak didukung | R5 |
| 88 | Ukuran ponsel (375 × 812) pada daftar dan form | Tidak ada gulir horizontal halaman | NFR5 |
| 89 | Aktifkan miring, garis bawah, coret, dan huruf kapital pada title/subtitle/footer | Pratinjau, PNG, dan PDF hasil ekspor menampilkan gaya yang sama (garis bawah/coret sepanjang teks) | FQR19 |
| 90 | Pilih bingkai "Siku di sudut" lalu "Kotak penuh"; ubah tebal, jarak, lengkung, panjang siku | Bingkai tampil di pratinjau/PNG/PDF; bila isi jadi tidak muat muncul banner galat dan ekspor ditolak | FQR20 |
| 91 | Unggah logo lebar (mis. 3:1) dan logo tinggi | Logo tidak terdistorsi dan tidak dipaksa persegi; QR tetap terbaca | FQR21 |
| 92 | Klik pratinjau 3 × 3; buka pratinjau lembar lalu zoom (tombol dan Ctrl + roda) | Tampilan diperbesar terbuka; lembar bisa di-zoom 50–400% dan digulir | FQR22 |
| 93 | Isi form lalu tekan "Simpan dan ekspor" | Tersimpan, dialog konfirmasi ekspor terbuka otomatis di daftar; setelah konfirmasi status "Sudah diekspor" | FQR24 |
| 94 | Simpan konfigurasi yang isinya tidak muat | Daftar menampilkan lencana "Tidak muat" dan tombol Ekspor nonaktif; "Simpan dan ekspor" nonaktif di form | FQR25 |
| 95 | Hapus konfigurasi bersumber PDF yang terakhir; buka link PDF di jendela penyamaran | Link tidak lagi dapat dibuka publik; pakai PDF itu lagi di konfigurasi baru → dapat dibuka lagi | FQR26 |
| 96 | Tekan "Lihat PDF" pada form; klik link di kolom Link pada daftar | PDF terbuka di Drive pada tab baru | FQR27 |
| 97 | Di form QR isi "Link atau ID berkas Drive" (PDF milik pemilik script) lalu "Salin dari Drive" | Salinan muncul di folder dokumen aplikasi, dibagikan via link, menjadi PDF sumber; berkas asli tidak berubah/tidak dibagikan | FQR28 |
| 98 | Salin dari link non-Drive, berkas non-PDF, atau berkas yang tidak bisa diakses | Ditolak dengan pesan jelas | FQR28 |
| 99 | Simpan konfigurasi PDF lalu cek nama berkas di Drive; ekspor lalu ganti PDF | Nama `{title}-{subtitle}-{timestamp}.pdf`; bila PDF sudah terpasang, unggah/salin dari Drive hanya mengganti isi (URL tetap), tanpa opsi PDF baru | FQR30, FQR31 |
| 100 | *(diganti PB20-PB22, 2026-12-25)* Pengelola (kelola) buka "Konfigurasi default", isi title/footer/ukuran/bingkai, tambah 2 logo ke pustaka, pilih logo awal, Simpan | Tersimpan; tanpa tombol ekspor; pengguna edit/lihat tidak melihat tombol "Konfigurasi default" | FQR32 |
| 101 | *(diganti PB20-PB22, 2026-12-25)* Pengguna edit buat QR baru | Isian awal sama dengan default dan logo awal terpilih; logo hanya dipilih dari pustaka (tanpa unggah) | FQR33, FQR34 |
| 102 | Ubah default lalu buka QR lama | QR lama tidak berubah | FQR33 |
| 103 | Atur luas logo+latar 15% (maks.) dengan logo lebar, coba isi 16% | Nilai di atas 15% ditolak/dijepit; luas logo+latar = persen yang diatur; QR terbaca saat dipindai | FQR35 |
| 104 | Pengelola tambah 2 konfigurasi default (nama berbeda) di Konfigurasi default; nama kembar ditolak | Keduanya tampil di daftar; nama sama (beda huruf besar) ditolak | FQR36 |
| 105 | Buat QR baru sebagai pengguna edit | Hanya pemilih default yang tampil; setelah memilih, isian terisi; Simpan nonaktif sebelum memilih; memilih default lain mengisi ulang | FQR38 |
| 106 | Pengguna edit mengekspor QR; pengguna lihat tidak melihat tombol Ekspor; pengguna edit tidak melihat tombol Konfigurasi default maupun Hapus | Ekspor berhasil untuk edit; default dan hapus hanya kelola | FQR10, FQR32 |
| 107 | Setelah `setup` pada data lama berisi default tunggal | Muncul satu default "Default" dengan isi lama; pustaka logo tetap | FQR39 |
| 108 | Buka ubah QR lalu klik "Perbarui sesuai konfigurasi default", pilih default, hilangkan centang Footer, Terapkan | Title/Subtitle/Logo terisi dari default, Footer tetap; gaya, ukuran, bingkai ikut; tersimpan hanya setelah Simpan | FQR40 |
| 109 | Ubah "Jarak antarbagian" pada QR tanpa subtitle | Posisi QR tidak bergeser; hanya jarak title ↔ subtitle berubah | FQR41 |
| 110 | Daftar QR tidak punya tombol Duplikat; pakai PDF yang sudah dipakai QR lain pada QR kedua | Tombol Duplikat tidak ada; PDF yang sudah dipakai QR lain ditolak; tidak ada info "dipakai N konfigurasi" | FQR42 |
| 111 | Ubah QR yang sudah punya PDF: unggah ulang, lalu "Ganti dari Drive" | Tidak ada opsi "Pakai PDF baru"; keduanya mengganti isi dan URL tetap (dengan konfirmasi) | FQR43 |
| 112 | Sebagai WH (`handover: edit`), di panel Tempel dari WhatsApp pada Tambah task, tempel satu tempelan "Orderan Online" berisi dua baris `= 1 unt` lalu Pecah | Langsung muncul satu kartu (tanpa pratinjau atau tombol "Tambahkan ke batch") dengan usulan customer "Orderan Online" dan catatan di editor (dua butir checklist, bukan teks `- [ ]` mentah); kotak tempelan kosong dan tampil "1 task ditambahkan ke batch."; awalan pesan WhatsApp dibuang bila ada | Desain 2026-10-23 §4.2, §9 (contoh 1) |
| 113 | Pada jalur bulk, tempel empat contoh pemilik secara terpisah (satu per satu) | Hasil 1, 2, 1, dan 3 task; customer sesuai contoh; butir checklist dan paragraf catatan sesuai contoh; kartu langsung ditambahkan saat Pecah; WH dapat mengoreksi customer dan catatan di kartu sebelum Simpan semua | Desain 2026-10-23 §4.3, §9 (contoh 1–4) |
| 114 | Pada batch, biarkan satu task tidak valid (mis. catatan > 5.000 karakter) lalu Simpan semua | Tidak ada task yang tersimpan; task bermasalah ditunjuk; draf seluruh task tetap utuh | Desain 2026-10-23 §4.3, §9 |
| 115 | Di kartu, centang satu butir; tekan Mark done; lalu lihat kartu di kolom Selesai | Kartu pindah kolom tanpa muat ulang dan tanpa membuka detail; Mark done mencentang semua butir; kartu Selesai tidak menampilkan Mark done maupun Buka kembali | Desain 2026-10-23 §4.4, §4.6, §12.1 |
| 116 | Sebagai QC, pilih teks catatan di desktop lalu di ponsel 375 px, tekan "Balas", kirim komentar | Tombol "Balas" muncul di dekat seleksi (tanpa klik kanan); komentar tampil dengan kutipan yang ditandai | Desain 2026-10-23 §4.5 |
| 117 | Sebagai pemantau (hanya `handover: view`), pilih teks lalu kirim komentar; coba centang butir | Komentar tersimpan; butir tidak dapat dicentang | Desain 2026-10-23 §4.4, §4.5 |
| 118 | Buka Serah Terima di desktop (≥ 768 px), lalu di ponsel 375 px | Desktop: kanban empat kolom (Baru, Dikerjakan, Selesai, Dibatalkan); ponsel: daftar kartu dengan filter; seluruh catatan tampil tanpa dipotong; tidak ada task yang hilang; di desktop hanya daftar kartu tiap kolom yang bergulir, judul kolom tetap | Desain 2026-10-23 §4.6, §12.2 |
| 119 | Buka tombol More pada kartu sebagai QC saja, lalu sebagai WH dengan `handover: edit`, lalu WH dengan `handover: manage` pada task Baru, Selesai, dan Dibatalkan | QC hanya melihat Mark done dan tidak ada More; More berisi Ubah pada task Selesai; Batalkan pada task Baru/Dikerjakan (bila `manage`); pada task Dibatalkan More tidak tampil | Desain 2026-10-23 §4.6, §12.1 |
| 120 | Buka task dengan catatan mendekati 5.000 karakter berisi banyak baris | Seluruh catatan tampil di kartu dan halaman detail, tidak ada teks yang dipotong | Desain 2026-10-23 §4.6 |
| 121 | Buka Detail Item yang berisi Markdown dan gambar lama, lalu sisipkan gambar baru dan simpan (tema terang dan gelap) | Markdown dan gambar lama tampil dengan makna sama; gambar baru tersisip dan tersimpan; editor WYSIWYG tampil dengan toolbar | Desain 2026-10-23 §4.1 |
| 122 | Pada jalur bulk (Tempel dari WhatsApp), tempel contoh pemilik nomor 5 (tujuh pesan WhatsApp) | 7 task berurutan: `D~net` (3 butir), `Cv. Prisma` (1 butir, 5 Set), `Indo Akses` (1 butir), `Indo Akses` (2 butir), `Cv. Prisma` (1 butir, 50 Set), `Surya Dexacom` (1 butir), `Dutakom` (1 butir); awalan WhatsApp dibuang; baris judul tidak menjadi butir | Desain 2026-10-23 §4.3, §9 (contoh 5) |
| 123 | Pada jalur bulk, tempel contoh pemilik nomor 6 | 2 task: `Orderan Online dari 3 resi` (1 butir) dan `Alokasi SAS, pengambilan nyicil` (7 butir); koma di tengah judul dipertahankan, baris kosong setelah judul diabaikan | Desain 2026-10-23 §4.3, §9 (contoh 6) |
| 124 | Pada jalur bulk, coba tambah task ke-31 (tombol Tambah/tempel) | Ditolak di UI: batas 30 task per formulir; draf utuh | Desain 2026-10-23 §4.3 |
| 124b | Tempel 25 task WhatsApp lalu Simpan semua | Tersimpan semua dalam SATU permintaan atomik (nomor berurutan); tidak ada task ganda | Keputusan pemilik 2026-10-26; diubah 2026-11-05 (batas kelompok dibuang) |
| 124c | Pada 25 task, buat task ke-8 bermasalah (mis. customer nonaktif) lalu Simpan semua | TIDAK ADA task yang tersimpan (atomik); draf tetap 25 kartu; kartu ke-8 ditandai; setelah diperbaiki, Simpan semua mengirim ulang seluruh 25 sekaligus (tanpa duplikat) | Keputusan pemilik 2026-10-26; menggantikan kelompok 10 -> 5 (2026-10-30) pada 2026-11-05 |
| 125 | Pada satu batch, pilih lokasi sekali di atas; isi tiga kartu dengan customer berbeda (satu kosong), lalu Simpan semua | Ketiga task tersimpan di lokasi yang sama; customer kosong diperbolehkan; tidak ada pemilih lokasi per kartu | Desain 2026-10-23 §4.3; FH1 |
| 126 | Pada form batch, tekan gandakan pada sebuah kartu | Kartu baru berisi catatan yang sama dengan customer kosong | Desain 2026-10-23 §4.3 (cara C) |
| 127 | Sebagai WH dengan `handover: manage`, buka task Dibatalkan lalu tekan Buka kembali; ulangi sebagai WH dengan `handover: edit` saja | Task kembali ke status turunan dari centang (centang tidak hilang), audit `handover.uncancel`; WH `edit` tidak melihat tombol Buka kembali. Buka kembali tidak tampil untuk task Baru, Dikerjakan, atau Selesai | Desain 2026-10-23 §12.1 |
| 128 | Sebagai QC, tekan "Tambah komentar" pada kartu tanpa memilih teks; kirim isi; lalu buka detail task | Komentar tampil di kartu dan detail tanpa kutipan; komentar umum tidak pernah ditandai usang | Desain 2026-10-23 §12.6, §12.7 |
| 129 | Pilih teks pada catatan di kartu daftar lalu tekan "Balas" dan kirim; ulangi dari halaman detail | Kedua jalur menyimpan kutipan yang ditandai di catatan; memilih teks di kartu tidak membuka detail | Desain 2026-10-23 §4.5, §12.6 |
| 130 | Kirim komentar 1.001 karakter | Ditolak dengan pesan batas 1.000 karakter; teks tetap di kotak komentar | Desain 2026-10-23 §12.8 |
| 131 | Tambah komentar ke-51 pada sebuah task; pada task lain, tambah komentar 1.000 karakter berulang hingga total JSON melampaui 40.000 karakter | Ditolak dengan pesan yang menyebut batas 50 komentar atau 40.000 karakter, mana lebih dulu; komentar sebelumnya tetap | Desain 2026-10-23 §12.8 |
| 132 | Tempel atau ketik catatan dengan 301 butir checklist (mis. 301 baris `- [ ] item`) lalu Simpan | Ditolak di UI dan server dengan pesan pada catatan yang menyebut batas 300 butir; draf tetap utuh | Desain 2026-10-23 §12.9 |
| 133 | Catatan 5.001 karakter (tanpa butir checklist) lalu Simpan, di form tunggal dan di batch | Ditolak di UI dan server; draf tidak hilang; pada batch tidak ada task yang tersimpan | Desain 2026-10-23 §4.3, §4.4 |
| 134 | Desktop (≥ 768 px) dengan banyak kartu di satu kolom, lalu gulir kolom itu | Hanya daftar kartu kolom itu yang bergulir; judul dan hitungan kolom tetap di atas; halaman tidak bergulir vertikal untuk papan | Desain 2026-10-23 §12.2 |
| 135 | Lihat kolom Selesai dan Dikerjakan di desktop dan ponsel, dalam tema terang dan gelap | Selesai hijau, Dikerjakan biru, Baru netral, Dibatalkan muted; label status terbaca | Desain 2026-10-23 §12.3 |
| 136 | Siapkan task Dikerjakan dengan progres 2/3 dan 1/3, task Baru, Selesai, dan Dibatalkan; buka daftar desktop dan ponsel | Urutan: Baru, Dikerjakan (progres lebih sedikit selesai di atas), Selesai, Dibatalkan; di dalam status, terbaru di atas | Desain 2026-10-23 §12.4 |
| 137 | Pilih teks pada catatan yang sudah memiliki komentar, dalam tema terang dan gelap | Kutipan disorot dengan latar semitransparan lembut; warna teks tidak berubah dan tetap terbaca | Desain 2026-10-23 §12.5 |
| 138 | Login sebagai user BU A dan user BU B (masing-masing `item: view` di BU-nya), buka Data Item | Daftar, jumlah, dan pencarian hanya memuat item BU masing-masing; item BU lain tidak muncul | BU FB4 |
| 139 | Sebagai user BU A, buka detail dan berkas gambar item BU B lewat URL atau panggilan API langsung (console frame) | `"code":"NOT_FOUND"` (bukan FORBIDDEN); tidak ada isi berkas | BU FB4 |
| 140 | Buat item di BU A dan BU B; beri user `item: view` di B dan `item: edit` di A; login sebagai user itu | Item A+B terlihat; tombol Ubah dan Nonaktifkan tidak tampil; `items.save` langsung ditolak `FORBIDDEN` | BU FB5 |
| 141 | Buat merk dengan BU bawaan BU A; di form item pilih merk itu tanpa memilih BU; lalu pilih merk tanpa BU bawaan | Field BU terisi BU A dan tetap bisa diubah; merk tanpa BU bawaan membuat field BU kosong | BU FB6 |
| 142 | Nonaktifkan BU C yang masih dipakai item dan user (halaman Business Unit); lalu buat item baru | Peringatan menampilkan jumlah item dan user; penonaktifan tetap berhasil; BU C tidak bisa dipilih untuk item baru; item lama tetap terlihat user BU C | BU FB7 |
| 143 | Login sebagai user lama yang belum punya penugasan BU (setelah rilis) | Daftar item kosong; detail item mana pun `NOT_FOUND`; setelah admin menugaskan BU di form user dan user memuat ulang, item BU itu muncul | BU FB2, FB4; keputusan 14 |
| 144 | Di form item, ketik nama merk yang sudah ada dengan huruf berbeda; lalu ketik merk baru tanpa menekan dialog "tambah" | Merk yang ada dipilih, tidak ada merk ganda; merk baru hanya lahir lewat dialog "tambah merk" (audit `brand.create`); teks yang diketik saja tidak membuat merk | BU FI8 (spek 5.5) |
| 145 | Sebagai user yang hanya berhak di BU A, buat item dengan merk+tipe yang sudah ada di BU B | Ditolak `CONFLICT` dengan pesan generik; pesan tidak menyebut BU B, merk, atau tipe item BU B | BU FB8 |
| 146 | Admin membuka form user yang sudah terbuka sebelum rilis, lalu menyimpan tanpa memuat ulang | Ditolak 422 (`buAssignments` wajib); setelah memuat ulang dan menyimpan, berhasil | BU FB2; keputusan 15 |
| 147 | Buat BU di `/access/business-units`, lalu coba menghapusnya | Tidak ada tombol hapus; BU baru dan perubahannya tercatat di Log Audit | BU FB1 |
| 148 | Sebagai admin (`access: manage`), jalankan ekspor Sheets (`exports.sheets`) bila fitur dipakai | Memuat seluruh item tanpa filter BU (pengecualian yang disengaja, keputusan 16; fitur belum dipakai) | BU FB4 (pengecualian) |
| 149 | Unggah gambar item lalu, sebagai user lain dengan `item: view`, buka UUID-nya sebelum item disimpan | `NOT_FOUND`; pengunggah tetap melihat pratinjaunya (keputusan 18) | BU FB4 |
| 150 | Simpan item di BU A dengan id berkas milik item BU B | `VALIDATION` seperti berkas tidak dikenal, tanpa menyebut item lain (keputusan 17) | BU FB4 |
| 151 | Buat Postel di `/postel/new` dengan dua item, satu nomor sertifikat (tanggal habis, tautan), catatan, lalu simpan | Postel tersimpan; nama turunan dari tipe kedua item (mis. "M5-200/400"); kedua item tertaut; stiker "Postel" muncul di katalog Stiker (jenis sistem Postel); nomor tampil Aktif | Spek 4b |
| 152 | Pada Postel itu tambah nomor baru lalu simpan | Nomor baru Aktif; nomor sebelumnya berlabel "Lama" dan tetap tampil; hanya nomor Lama yang punya tombol hapus | Spek 4b |
| 153 | Ubah tanggal habis sebuah nomor lalu simpan; buka Riwayat perubahan | Riwayat memuat entri dengan tanggal habis lama dan baru, pelaku, dan waktu; peringatan email nomor itu mulai lagi menurut ambang berikutnya | Spek 4b |
| 154 | Buat Postel lain dan pilih item yang sudah milik Postel pertama | Ditolak dengan pesan item sudah milik catatan Postel lain (menyebut nomor Aktifnya); tidak ada yang tersimpan | Spek 4b |
| 155 | Pada form Postel unggah lampiran PDF dan gambar, simpan, lalu unduh keduanya dari detail | Kedua lampiran tersimpan; unduhan bernama `lampiran-<id>.<ekstensi>` dengan isi yang sama; berkas bukan PDF/gambar dan berkas di atas 10 MB ditolak; lebih dari 10 lampiran ditolak | Spek 4b |
| 156 | Di `/postel` pakai filter "Segera habis" dan "Kedaluwarsa" | Catatan terfilter menurut kondisi nomor Aktifnya; nomor Lama yang kedaluwarsa tidak membuat catatan berlabel Kedaluwarsa | Spek 4b |
| 157 | Di Konfigurasi Stiker atur peringatan Postel (aktifkan, penerima, jam, ambang, pengulangan) lalu tunggu penjadwal (staging dengan SMTP diatur) | Email diterima berisi nama Postel, nomor, tanggal habis, sisa hari, dan tautan; tanpa nama atau jumlah item; tidak terkirim dua kali untuk nomor dan ambang yang sama | Spek 4b |
| 158 | Di halaman Stiker (menu Stok pada baris stiker) tambah stok stiker "Postel" lalu lihat riwayat stok | Stok bertambah dan riwayat tercatat seperti stiker lain; menipis dihitung dari minimum stiker | Spek 4b |
| 159 | Di item yang tertaut Postel, tambah instruksi penempelan dengan penanda ke jenis Postel | Tampilan baca item menampilkan stiker "Postel" pada penanda itu; item tanpa Postel menampilkan "belum ada stiker" | Spek 4b |
| 160 | Di daftar item pakai label dan filter "Belum ada Postel" (sebagai pengguna dengan `sticker: view`; lalu sebagai pengguna yang hanya punya `item: view`) | Hanya item aktif tanpa catatan Postel yang tampil; item yang sudah ber-Postel tidak berlabel; kedua jenis pengguna sama-sama melihat label dan filter (seperti Manual Book); pada detail item pengguna tanpa `sticker: view` hanya melihat keterangan "Belum ada Postel" untuk item tanpa Postel, tanpa ringkasan catatan | Spek 4b §7 butir 5 (keputusan pemilik 2026-11-12) |
| 161 | Di katalog nonaktifkan stiker "Postel" lalu aktifkan kembali; coba ubah namanya | Dapat dinonaktifkan dan diaktifkan kembali kapan saja; nama terkunci (ditolak), gambar dan minimum boleh diubah | Spek 4b |
| 162 | Masuk sebagai pengguna dengan `sticker: view` saja lalu buka `/postel` dan detailnya | Daftar dan detail terbaca; tidak ada tombol Ubah, Tambah, atau Hapus; membuka `/postel/new` atau `/postel/<id>/edit` langsung ditolak (izin `sticker: edit` diperlukan) | Spek 4b |
| 163 | Di `/postel` cari memakai nomor Lama sebuah catatan, lalu model item (tanpa merk) dan sebagian nomor Aktif | Catatan itu tampil pada tiap pencarian; pencarian tak peka huruf besar/kecil; nomor yang tidak ada di catatan mana pun menampilkan "Tidak ada Postel yang cocok." | Spek 4b |
| 164 | Di `/sticker/settings` isi "Kirim setiap (hari)" pada ringkasan stok menipis dengan 3, simpan, lalu biarkan stok menipis dan tunggu tiga hari jam kirim | Ringkasan terkirim pada hari pertama, tidak terkirim hari ke-2 dan ke-3, terkirim lagi hari ke-4 selama masih ada stok menipis; nilai 0 atau 366 ditolak dengan pesan; nilai 1 = tiap hari seperti sebelumnya | Spek 4a keputusan 14 (pemilik 2026-11-12) |

## Notifikasi Serah Terima (tahap 5)

Spek: `docs/superpowers/specs/2026-11-12-notifikasi-serah-terima-design.md` (matriks §3). Uji di staging dengan tiga akun: WH (`handover: edit` di lokasi JKT), QC (`qc: edit` di JKT), dan akun ketiga untuk pencabutan akses. Lonceng ada di header (ikon dengan jumlah belum dibaca). Pelaku tidak pernah menerima notifikasi atas aksinya sendiri.

| # | Langkah | Hasil yang diharapkan | Spek |
|---|---|---|---|
| N1 | WH membuat task baru di JKT | QC menerima satu notifikasi "task baru" dengan cuplikan isi catatan (satu baris, tanpa penanda daftar); WH tidak menerima apa pun | §3 Task baru dibuat, §6 |
| N2 | WH mengubah catatan task | QC menerima satu notifikasi "diubah" dengan cuplikan catatan yang baru; WH tidak menerima | §3 Task diubah, §6 |
| N3 | QC mengubah catatan task | WH tidak menerima notifikasi "diubah" (sisi QC saja yang menerima) | §3 Task diubah |
| N4 | WH membatalkan task (akun `handover: manage`) | QC menerima notifikasi "dibatalkan" | §3 Task dibatalkan |
| N5 | WH membuka kembali task Dibatalkan | QC menerima notifikasi "dibuka kembali" | §3 Task dibuka kembali |
| N6 | QC menekan Mark done pada task | WH menerima satu notifikasi "selesai"; QC tidak | §3 Task selesai |
| N7 | QC mencentang satu butir | Tidak ada notifikasi langsung; WH menerima ringkasan setelah paling lambat 1 menit (ditambah sampai 10 detik detak putaran latar) | §3 Butir dicentang |
| N8 | WH menulis komentar pada task | QC menerima notifikasi komentar; WH (penulis) tidak | §3 Komentar |
| N9 | QC menulis komentar pada task | WH menerima notifikasi komentar; QC (penulis) tidak | §3 Komentar |
| N10 | Akun yang punya `qc: edit` dan `handover: view` sekaligus di JKT; WH membuat task | Akun itu menerima TEPAT satu notifikasi | §3 aturan umum |
| N11 | Kirim ulang centang dengan nilai yang sama (mis. panggilan API langsung) | Tidak ada kejadian baru; jumlah notifikasi tidak bertambah | §3 (keadaan benar-benar berubah) |
| N12 | QC mencentang lima butir dalam sekitar 40 detik pada satu task, lalu tunggu | WH menerima TEPAT satu ringkasan, paling lambat 1 menit sejak centang pertama | §4.2 |
| N13 | QC mencentang butir terakhir pada task | WH menerima satu notifikasi "selesai", tidak ada ringkasan centang tambahan untuk rangkaian itu | §4.2 |
| N14 | Tandai satu notifikasi dibaca, lalu "tandai semua dibaca" | Penanda belum dibaca dan jumlah pada ikon lonceng hilang | §5.1 |
| N15 | Admin mencabut akses lokasi JKT dari akun WH, lalu WH membuka lonceng | Notifikasi JKT tidak tampil lagi; tidak ada galat | §5.1 |
| N16 | WH membuka notifikasi dari lokasi yang tidak sedang aktif di header | Task terbuka (tidak `NOT_FOUND`). Celah diketahui: halaman detail memakai lokasi aktif, sehingga muncul "Task tidak ditemukan di lokasi aktif" (belum diperbaiki) | §5.1 |
| N17 | Dengan VAPID kosong (push nonaktif), lonceng tetap dipakai | Lonceng tampil dan terisi; tidak ada galat di konsol | §5.1 |
| N17a | **Butuh peramban sungguhan.** Akun WH membuka aplikasi (tab terfokus, jangan ganti tab); QC menekan Mark done pada task | Angka dan daftar lonceng WH berubah dalam beberapa detik TANPA muat ulang dan tanpa menunggu 60 detik. DevTools Network: satu permintaan `notifications/stream` bertipe `eventsource`, tetap terbuka | §5.1, "Lonceng seketika" |
| N17b | Sama seperti N17a tetapi izin push akun WH ditolak | Lonceng tetap berubah seketika (stream tidak bergantung izin peramban) | §5.1 |
| N17c | Putuskan jaringan tab WH beberapa detik (DevTools Offline), QC menulis komentar, lalu sambungkan lagi | Setelah tersambung lagi, komentar muncul di lonceng WH tanpa muat ulang manual (muat ulang saat reconnect) | §5.1 |
| N17d | Di staging/produksi (di belakang nginx dan Cloudflare), biarkan tab terbuka sekitar 5 menit tanpa aktivitas, lalu QC menulis komentar | Lonceng tetap berubah seketika (komentar detak 5 dtk menjaga koneksi hidup; tidak ada putus berkala); bila stream gagal, polling 10 detik tetap memperbarui | §5.1 |
| N17e | **Butuh peramban sungguhan.** Akun WH membuka aplikasi dengan tab terlihat; QC menulis komentar pada task di lokasi itu | Muncul toast "<QC> mengomentari task ST-..." dengan cuplikan komentar dan tombol "Buka" (sekitar 8 detik); angka lonceng bertambah. Klik "Buka" membuka task dan angka berkurang. Membuka aplikasi baru (login ulang) TIDAK menoast notifikasi lama | §5.1, "Toast notifikasi baru" |
| N17f | Buka dua tab akun WH (satu terlihat, satu di latar); QC menulis komentar | Hanya tab yang terlihat menampilkan toast; tab latar tidak. Saat tab latar dibuka, toast untuk komentar itu TIDAK muncul belakangan (angka lonceng sudah benar) | §5.1 |
| N17g | QC menulis 4 komentar beruntun dalam beberapa detik pada tab WH terlihat | Bila tiba bersamaan dalam satu pemuatan lonceng (> 3): satu toast "N notifikasi baru"; bila terpisah beberapa detik: toast satu per satu | §5.1 |
| N17h | Akun WH tertaut di dua perangkat (mis. Chrome PC dan ponsel). Di Chrome PC buka menu profil, Notifikasi push, matikan "Terima notifikasi push di perangkat ini"; QC menulis komentar | Chrome PC TIDAK menerima push (teks "Dimatikan di perangkat ini. Perangkat lain tetap menerima."); ponsel tetap menerima. Saklar akun "di semua perangkat" tetap menyala | §5.2, "Push dimatikan per perangkat" |
| N17i | Setelah N17h, muat ulang/login ulang di Chrome PC (sinkron senyap berjalan), lalu QC menulis komentar lagi | Saklar perangkat tetap mati dan push tetap tidak muncul di Chrome PC; hapus data situs lalu masuk lagi: perangkat tertaut kembali dengan pengaturan tersimpan di server | §5.2 |
| N17j | Matikan semua perangkat akun WH (atau saklar akun), buka halaman admin Status Push | Status akun WH = "Dimatikan pengguna" (bukan Aktif/Gagal) | §10 |
| N18a | **Belum teruji di perangkat nyata; butuh `VAPID_*` terisi di staging.** Android (Chrome, aplikasi terpasang): login pertama | Dialog "Aktifkan notifikasi?" tampil; klik Aktifkan memunculkan dialog izin peramban SEKALI; setelah Izinkan, notifikasi muncul saat WH membuat task di lokasi QC itu (aplikasi tertutup juga) | §5.2 |
| N18b | Klik notifikasi push | Aplikasi terbuka/terfokus di task terkait dengan `?loc=` benar; tidak ada tab kosong | §5.2 |
| N18c | Login pertama di aplikasi terpasang, jawab "Nanti" | Tidak ditanya lagi pada muat ulang; menu profil "Notifikasi push" menawarkan "Aktifkan di perangkat ini" | §5.2 |
| N18d | Tolak izin peramban | Tidak ada permintaan ulang; banner pengingat dengan langkah sesuai platform tampil, tidak lagi dalam 7 hari setelah ditutup; Status Push admin menunjukkan "Izin ditolak"; lonceng tetap menerima semuanya | §5.2 |
| N18e | Nyalakan kembali izin lewat pengaturan peramban/OS lalu fokuskan aplikasi | Banner hilang, perangkat tertaut otomatis, push diterima | §5.2 |
| N18f | Matikan kotak "Terima notifikasi push" di menu profil, lalu picu notifikasi | Tidak ada push; lonceng tetap terisi; Status Push admin menunjukkan "Dimatikan pengguna"; menyalakan kembali memulihkan push | §5.2 |
| N18g | Logout lalu picu notifikasi untuk akun itu | Perangkat tetap menerima push (keputusan pemilik 2026-11-12); login akun lain di perangkat yang sama = kedua akun menerima notifikasinya masing-masing | §5.2 |
| N18h | iPhone/iPad (iOS 16.4+): buka di Safari biasa, lalu pasang ke layar utama dan login | Di Safari biasa pengaturan push menjelaskan harus dipasang dan tidak meminta izin; setelah dipasang alurnya sama seperti N18a | §5.2 |
| N18i | Desktop Chrome dan Firefox (aplikasi terpasang dan tab biasa) | Tab biasa: izin hanya lewat menu profil; terpasang: dialog pra-izin; push diterima | §5.2 |
| N18j | Buka `/access/push` sebagai admin (`access: view`) dan sebagai pengguna tanpa izin itu | Admin melihat tabel status (bermasalah dulu) tanpa pengenal perangkat; pengguna tanpa izin tidak melihat menunya dan tidak dapat membuka halamannya | §10 |

## PWA Fase 1

> **BELUM TERUJI di perangkat nyata (Android, iOS, desktop); wajib dijalankan di staging sebelum rilis.**

| # | Langkah | Hasil yang diharapkan | PRD |
|---|---|---|---|
| 165 | Pasang aplikasi di Android Chrome lewat menu "Pasang aplikasi" atau "Tambahkan ke layar utama" | Aplikasi terpasang dengan ikon QC; terbuka tanpa bilah alamat (mode mandiri) | PWA FR-P2, FR-P4, FR-P5 |
| 166 | Pasang di iOS Safari lewat "Tambahkan ke Layar Utama", lalu buka dari ikon | Aplikasi mandiri membuka halaman aplikasi, bukan peramban; ikon 180×180 tampil; menu "Pasang aplikasi" menampilkan petunjuk singkat | PWA FR-P2, FR-P4, FR-P5 |
| 167 | Pasang di desktop (Chrome atau Edge) lewat butir "Pasang aplikasi" di menu pengguna | Jendela aplikasi terbuka sendiri dengan ikon QC; tidak ada pop-up pemasangan yang mengganggu | PWA FR-P4, FR-P5 |
| 168 | Buka aplikasi, tutup, lalu buka lagi (kunjungan kedua) | Cangkang tampil lebih cepat; berkas JS/CSS berhash yang tidak berubah tidak diunduh ulang (DevTools → Network) | PWA FR-P6 |
| 169 | Buka rute langsung (mis. `/handover`) lalu refresh saat mode pesawat | Cangkang tampil dari cache; aplikasi menampilkan keadaan galat jaringan yang jelas, bukan halaman kosong | PWA FR-P7 |
| 170 | Login Google penuh di mode terpasang (Android dan iOS) | Callback OAuth selesai; aplikasi kembali dalam keadaan sudah login | PWA FR-P8 |
| 171 | Buka `/auth/callback?code=x&state=y` langsung di peramban | Dijawab server, bukan cangkang `index.html` | PWA FR-P8 |
| 172 | Deploy versi baru ke staging saat tidak ada formulir terisi, lalu pindah halaman di aplikasi yang sudah terpasang | Setelah pindah halaman, versi baru dimuat sendiri tanpa spanduk | PWA FR-P11, FR-P12 |
| 173 | Deploy versi baru saat ada formulir terisi tanpa disimpan (mis. draf task), lalu tunggu | Tidak ada spanduk; halaman TIDAK dimuat ulang; isian tetap utuh dan aplikasi tetap dapat dipakai selagi versi baru diunduh | PWA FR-P13, FR-P12 |
| 174 | Ganti tema ke Gelap, lalu ke Terang, di dalam aplikasi | Warna bilah sistem (`theme-color`) di Android ikut berubah sesuai tema | PWA FR-P3 |
| 175 | Keluar (logout) dari aplikasi terpasang, lalu periksa DevTools → Application → Storage dan Cache | Data perangkat dibersihkan (cache query tersimpan dan data pengguna tidak tersisa); login ulang berhasil | PWA FR-P14 |
| 176 | Buka DevTools → Application → Manifest dan Service Workers | Manifest terbaca tanpa galat (nama, ikon, `theme_color`); service worker aktif; Console tanpa galat | PWA FR-P1, FR-P6 |
| 177 | Lanjutan 173: simpan atau kosongkan formulir, lalu pindah halaman | Versi baru dimuat otomatis tanpa spanduk (bila unduhannya sudah selesai; bila belum, pada pindah halaman berikutnya) | PWA FR-P12 |
| 178 | Centang checklist tepat ketika versi baru sudah siap (centang sedang dikirim) | Centang tidak terputus dan tidak hilang; muat ulang otomatis ditunda sampai penulisan selesai | PWA FR-P12, FR-P13 |
| 179 | Dengan tidak ada formulir terisi, pindah ke aplikasi lain lalu kembali ke tab aplikasi | Bila versi baru sudah siap, versi baru dimuat ulang otomatis | PWA FR-P12 |
| 180 | Pada ponsel, tampilkan spanduk (langkah 182) di halaman form | Spanduk tidak punya tombol "Nanti" dan berada di atas bar Batal/Simpan; "Simpan" tetap dapat ditekan | PWA FR-P11 |
| 181 | Dengan versi baru sudah siap, lakukan penulisan singkat maupun lama (mis. centang, unggah) | Tidak ada spanduk; versi baru baru dipakai setelah penulisan selesai dan halaman berpindah | PWA FR-P12, FR-P13 |
| 182 | Muat potongan rute yang gagal (mis. versi baru sudah menghapus potongan lama, atau saat pindah ke rute lazy yang gagal) lalu pindah halaman | Spanduk "Ada versi baru" tampil tanpa muat ulang seketika; pada perpindahan halaman berikutnya halaman dimuat ulang otomatis hanya bila aman (tidak ada formulir terisi dan tidak ada penulisan berjalan) | PWA FR-P11, FR-P12 |
| 182a | Pemulihan cangkang basi (2026-11-14): pada perangkat yang masih membuka versi LAMA (cangkang lama dari service worker lama), deploy versi baru ke staging, lalu buka halaman QR (potongan >1 MB yang tidak dipra-cache) tanpa menutup aplikasi; saat spanduk/galat "Ada versi baru" tampil, tekan "Muat ulang" SEKALI | Tombol berubah "Memuat…" paling lama sekitar 8 detik; halaman termuat ulang dengan versi baru dan halaman QR terbuka normal tanpa hard refresh dan tanpa galat berulang; bila ada SW baru yang menunggu, ia diaktifkan lebih dulu (tanpa membuang cache); DevTools → Application: service worker baru terdaftar ulang dan cache `workbox-precache*` berisi versi baru | PWA FR-P11, FR-P12 |
| 182b | Seperti 182a tetapi dengan formulir terisi tanpa disimpan (draf task) saat halaman rusak | Tidak ada muat ulang atau pembuangan service worker/cache otomatis; spanduk tampil menyebut formulir belum tersimpan; pemulihan baru jalan setelah pengguna menekan "Muat ulang" | PWA FR-P13 |
| 182c | Kemajuan unduhan (2026-12-24): dengan versi yang sudah memuat perubahan ini terbuka, batasi jaringan (DevTools > Network > Slow 4G; centang juga untuk service worker), deploy versi berikutnya ke staging, lalu buka rute lazy yang belum pernah dibuka sehingga gagal dimuat | Spanduk "Ada versi baru" menampilkan bilah dengan persen yang naik dan tombol yang tidak aktif; setelah selesai, satu kali "Muat ulang" (atau pindah halaman saat aman) membuka versi baru. Tanpa halaman rusak, tidak ada spanduk selama unduhan | PWA FR-P11, FR-P12 |
| 182d | Versi baru siap, lalu buka dialog form apa pun, pindah ke tab lain, dan kembali | Halaman tidak dimuat ulang selama dialog terbuka; setelah dialog ditutup, versi baru dipakai pada pindah halaman berikutnya | PWA FR-P12, FR-P13 |
| 182e | Buat pemasangan versi baru gagal (DevTools > Network: blokir satu berkas `/assets/`), pindah halaman dua kali, lalu tekan "Muat ulang" pada spanduk yang muncul | Spanduk muncul setelah pemasangan gagal; "Muat ulang" membersihkan berkas versi lama lalu membuka versi baru. Dengan server mati, aplikasi lama tetap bisa dibuka | PWA FR-P11 |
| 182f | Saat peramban menampilkan "Tinggalkan situs?" setelah "Muat ulang" ditekan, pilih batal | Isian tetap utuh; sekitar 5 detik kemudian tombol "Muat ulang" berfungsi lagi | PWA FR-P11, FR-P13 |
| 182g | Pada ponsel, selama spanduk 182c mengunduh, tekan "Sembunyikan", lalu tekan ikon kemajuan di header; sembunyikan lagi dan tunggu selesai | Spanduk hilang dan tombol + dapat ditekan; header menampilkan ikon dengan persen; menekannya memunculkan spanduk lagi; setelah unduhan selesai ikon hilang dan spanduk kembali dengan "Muat ulang" aktif | PWA FR-P11 |
| 182h | Versi baru sudah terunduh diam-diam (182c tanpa halaman rusak), lalu pindah halaman sekali | Sekitar 2 detik kemudian halaman tujuan dimuat ulang ke versi BARU, tanpa spanduk; bila membuka dialog atau mengisi form dalam jeda itu, muat ulang ditunda ke pindah halaman berikutnya | PWA FR-P12 |

## Panduan interaktif (2026-11-13)

Spek: `docs/superpowers/specs/2026-11-13-panduan-interaktif-design.md` (bagian 4.2-4.7). Uji di staging dengan akun individu, akun bersama (sudah ditandai di Akses), akun WH (`handover: view`/`edit`), dan akun QC (`qc: edit`). Pengguna yang sudah menyelesaikan panduan `dasar` tidak ditawari panduan `baru`-nya.

| # | Langkah | Hasil yang diharapkan | Spek |
|---|---|---|---|
| G1 | Login pertama dengan akun individu yang belum pernah menjawab sapaan | Dialog "Mau tur singkat?" tampil sekali; "Nanti" tidak ditanya lagi pada muat ulang dan menu profil "Panduan" tetap ada | 4.4 Sapaan login |
| G2 | Mulai tur "Dasar layout" dari sapaan atau menu profil > Panduan | Sidebar, pemilih lokasi, lonceng, tema, dan menu profil disorot berurutan; tidak ada field yang terisi atau berubah | 4.5 |
| G3 | Jalankan tur Serah Terima dengan akun WH, lalu dengan akun QC | Langkah sesuai sisi akun (langkah tanpa izin dilewati, bukan tampil sebagai teks); tur berhenti sebelum tombol simpan/kirim; di tab Network tidak ada permintaan tulis handover | 4.5, 4.1 |
| G4 | Buka ikon info "Tempel dari WhatsApp" setelah tur selesai | Ikon tetap ada di tempatnya; demo bergerak berjalan, tombol jeda dan titik adegan bisa diketuk; titik penanda hilang setelah pernah dibuka | 4.6 |
| G5 | Ikon info di perangkat tanpa gerakan (kurangi gerakan di OS) dan saat offline | Keterangan tampil sebagai daftar langkah bernomor; tidak ada galat di konsol | 4.6 |
| G6 | Selesaikan tur dengan akun individu di peramban A, lalu login akun sama di peramban B | Panduan yang sudah selesai tidak ditawarkan lagi di peramban B; penanda dimuat dari server | 4.3 |
| G7 | Selesaikan tur dengan akun bersama di peramban A, lalu login akun sama di peramban B | Panduan ditawarkan lagi di peramban B (disengaja); di peramban A tetap tidak ditawarkan | 4.3 |
| G8 | Ulangi tur dari menu profil "Ulangi" pada panduan yang sudah selesai | Tur berjalan dari awal tanpa mengubah penanda selain yang ditulis saat tur selesai | 4.4 |
| G9 | Ubah satu akun dari individu ke bersama lalu kembali ke individu di Akses | Setelah diubah ke bersama, panduan ditawarkan lagi di tiap perangkat; setelah kembali ke individu, ditawarkan sekali lagi bila belum pernah selesai di database | 4.3 Mengubah jenis akun |
| G10 | Buka `/handover` pertama kali (panduan belum selesai) | Banner "Pertama kali di ...? Ada panduan N langkah." tampil dengan Mulai, Nanti, dan Sudah paham; N hanya menghitung langkah yang lolos izin akun | 4.4 Banner |
| G11 | Tekan "Nanti" lalu buka tab baru aplikasi | Banner tidak tampil di sesi tab itu; di sesi tab baru banner muncul lagi selama panduan belum selesai | 4.4 Banner |
| G12 | Tekan "Sudah paham" pada banner panduan `dasar` | Banner hilang dan tidak muncul lagi; panduan `baru` yang tercakup ikut tertutup; panduan tetap ada di menu profil "Panduan" | 4.4, 4.2 |
| G13 | Lihat sidebar saat ada panduan belum selesai, lalu selesaikannya | Titik penanda pada item sidebar yang bersangkutan tampil, lalu hilang setelah panduan selesai | 4.4 Titik penanda |
| G14 | Akun tanpa izin `handover` (mis. hanya `item: view`) | Panduan Serah Terima tidak ditawarkan di info beranda, banner, atau menu; tidak ada titik penanda di menu Serah Terima | 4.2 |
| G15 | Akun individu saat `guides.list` gagal (matikan jaringan lalu buka aplikasi) | Tidak ada penawaran panduan sama sekali (tidak menampilkan "semua belum selesai"); aplikasi tetap berfungsi | 4.3 Pemuatan |
| G16 | Buka peramban yang belum memasang PWA di Android Chrome dan iOS Safari | Panduan "Pasang PWA" ditawarkan; setelah dipasang dan dibuka dari ikon, panduan itu tidak ditawarkan lagi, dan tidak tampil di menu "Panduan" | 4.3 Diturunkan, 4.4 Menu |
| G17 | Login di aplikasi terpasang dengan izin notifikasi `default` (bersamaan dengan dialog pra-izin push) | Panduan push tidak muncul bersamaan dengan dialog pra-izin; penawarannya menunggu dialog itu selesai | 4.3 Diturunkan |
| G22 | Buka Safari iOS di tab biasa (bukan aplikasi terpasang), atau server staging tanpa `VAPID_*`, lalu buka menu "Panduan" | Panduan "Aktifkan push" tidak ditawarkan dan tidak tampil di menu (keputusan 2026-11-14, butir A dan B); "Pasang PWA" hanya tampil bila pemasangan memang tersedia | 4.3 Diturunkan, 4.4 Menu |
| G23 | Matikan kotak "Terima notifikasi push" di menu profil, lalu buka menu "Panduan" | Panduan "Aktifkan push" tidak tampil (`userEnabled` = `false`, butir A) | 4.3 Diturunkan |
| G18 | Di ponsel (layar sempit), mulai tur yang menyorot menu sidebar | Sidebar terbuka lebih dulu bila perlu; kartu tur tidak menutupi item sidebar yang sedang disorot; langkah berikutnya tetap berjalan | 4.5, dan tes fokus kartu tur vs sidebar ponsel |
| G19 | Di perangkat nyata (Android Chrome dan iOS Safari, aplikasi terpasang dan tab biasa): jalankan tur dengan sentuhan | Kartu tur dapat digeser/dibaca, tombol Lanjut dan Lewati dapat diketuk, tidak ada elemen yang tertutup keyboard; tur tidak macet saat pindah rute | 4.5 |
| G20 | Tooltip dengan klip (bila sudah direkam) dibuka di jaringan lambat | Klip diunduh hanya saat tooltip dibuka (`preload="none"`); tanpa klip, tampil daftar langkah bernomor; tidak ada klip yang dipra-cache oleh service worker | 4.6, 9 |
| G24 | Buka ikon info "Tempel dari WhatsApp" (tooltip, lalu juga dari langkah tur Serah Terima), terang dan gelap, layar sempit 375 px | Demo berurutan: chat WhatsApp tiruan (bilah atas hijau, latar chat, bubble putih berekor dengan nama pengirim dan jam, tanpa bracket mentah) -> tekan lama satu bubble (bilah pilihan "1", bubble tersorot biru muda) -> ketuk pesan lain (angka bertambah) -> ikon salin dan toast "Disalin" -> kotak tempel -> Pecah -> kartu task; terbaca di terang dan gelap; tanpa scroll horizontal; tanpa logo WhatsApp | 4.6, butir E 2026-11-14 |
| G25 | Sebagai akun WH/QC dengan papan Serah Terima KOSONG (tanpa task), jalankan tur Serah Terima dan buka ikon info demo checklist dan komentar | Langkah checklist dan komentar tetap terjelaskan lewat demo kartu task berlencana "Contoh" (kartu asli: centang, nama dan waktu pencentang, status Baru -> Dikerjakan -> Selesai; teks terpilih, tombol Balas, komposer, komentar dengan kutipan); tidak ada task, komentar, atau penyimpanan yang dibuat (tab Network kosong untuk rute tulis); kartu contoh tidak pernah disorot tur | 4.6, butir F 2026-11-14 |
| G26 | Jalankan tur "Dasar layout" (desktop dan ponsel) dan panduan perangkat "Pasang aplikasi" / "Aktifkan push" | Tiap menu (lokasi, lonceng, tema, profil) terbuka SENDIRI saat langkahnya aktif dan isinya disorot (daftar lokasi, daftar kabar, pilihan tema, nama + email dan butir profil; butir "Pasang aplikasi" dan "Notifikasi push" disorot satu per satu); kartu tur tetap dapat diklik (Lanjut/Tutup) dan menu tidak menutup sendiri; kartu tidak menutupi menu yang disorot; Esc dan Tutup menutup tur DAN menu; di ponsel tak ada sidebar/menu yang tertinggal terbuka; menu yang sudah dibuka sendiri sebelum tur tetap terbuka sesudahnya; tidak ada butir menu yang terjalankan oleh tur (tema tak berubah, dialog push tak terbuka) | 4.5, butir G 2026-11-14 |
| G27 | Sebagai akun WH/QC dengan papan Serah Terima KOSONG, jalankan tur Serah Terima sampai selesai | Langkah checklist, komentar, dan centang QC tampil sebagai kartu di tengah layar tanpa sorotan dengan teks "Papan masih kosong, ..." dan demo langsung terputar (bukan dilewati diam-diam); "Langkah x dari N" tidak melompat; penanda panduan ditulis saat Selesai; dengan papan berisi, langkah yang sama menyorot kartu asli | 4.5, butir H 2026-11-14 |
| G21 | Pengguna tanpa izin apa pun pada modul panduan yang dimaksud membuka rute tujuan tur langsung | Tur tidak memunculkan target yang tak berhak; langkah dilewati atau jatuh ke penjelasan teks; tidak macet | 4.5 |
| G28 | Sebagai akun `qrcode: edit`, buka `/qrcode/new` dan mulai "Membuat QR Code Manual Book" (jangan pilih apa pun) | Halaman tidak digelapkan, Lanjut nonaktif dengan petunjuk "Kerjakan dulu bagian yang disorot", kartu parkir di pojok kanan bawah (di ponsel menempel di dasar) dan tidak menutup kolom pencarian maupun daftar saran | 4.5 langkah `wait`, butir K dan N |
| G29 | Lanjutan G28: pilih satu item sendiri (satu BU = default otomatis; beda BU atau BU tanpa default = pilih sendiri), Lanjut sampai Selesai | Lanjut aktif begitu bagian form berikutnya muncul; 7 langkah (item, default, nama, sumber link, label, pratinjau, simpan) menyorot form NYATA; isian tidak berubah, tidak ada yang tersimpan; panduan formulir tetap satu (bukan dua) | 4.5, butir K dan N |
| G30 | Sebagai akun `qrcode: view` saja, buka `/qrcode` dan mulai "Mengenal daftar QR Code Manual Book" | Hanya 2 langkah (kepala halaman dan daftar); panduan formulir tidak ditawari; di `/qrcode/new` bannernya panduan formulir, bukan daftar | 4.5 izin per langkah, butir N |
| G31 | Sebagai akun WH dengan izin tulis, buka `/handover/new` dan jalankan "Membuat task Serah Terima" (dengan kartu kosong, lalu ulangi setelah menempel dan menekan Pecah) | 7 langkah (lokasi, tempel, kartu, customer, catatan, Gandakan/Hapus/Tambah task, Simpan semua); kartu tidak menutup sorotan; berhenti di tombol Simpan semua dan tidak ada task tersimpan; di `/handover` bannernya panduan papan (5 langkah bagi WH+QC), bukan formulir | butir L dan N |
| G32 | Sebagai akun `serial: view`, buka `/serial` lalu mulai "Mengenal daftar Serial Number" dan "Membaca detail Serial Number" | Daftar 2 langkah (tabel, filter; tanpa tombol Tambah); detail: klik serial di daftar, lalu baris tahap, tombol update, alur, linimasa disorot (bukan kartu pengganti); akun yang hanya punya `serialservice` tidak ditawari | butir M 2026-11-17 |
| G33 | Sebagai akun `serial: edit`, buka `/serial/new`, mulai "Mencatat Serial Number" sampai Selesai (ketik serial + Enter, lalu centang satu baris) | 7 langkah: bawaan (teks langkah 1 menyebut urutan baru Lokasi, Tanggal uji, Item, BU, lokasi terkunci, dan BU yang bisa diganti; panduan versi 3), scan (Lanjut aktif setelah ada baris draft), isi draft, Detail/Hapus, centang baris (Lanjut aktif setelah bilah Ubah massal muncul), bilah Ubah massal, Simpan; tur berhenti sebelum Simpan; teks langkah scan, isi draft, dan Simpan menyebut baris "Cek ulang" untuk serial yang sudah tercatat (2026-11-18; versi panduan tetap 3, perubahan teks saja); tidak ada serial tersimpan dan tidak ada yang diterapkan; banner halaman ini panduan catat | butir M dan N |
| G33a | Sebagai akun `serial: edit` dengan lebih dari satu lokasi aktif di header, buka `/serial/new`; lalu pilih tepat satu lokasi aktif di header | Urutan field Default: Lokasi, Tanggal uji, Item, Business Unit, Sample, Stiker yang ditempel, Catatan. Dua lokasi aktif atau lebih: Lokasi bebas dipilih. Tepat satu lokasi aktif (atau hanya ada satu pilihan lokasi): Lokasi terisi dan terkunci (nonaktif) dengan teks "Terkunci ke lokasi aktif: ..."; mengganti lokasi lewat pemilih header membuka kunci. Gerbang scan tidak menyebut Lokasi bila terkunci | butir N |
| G33b | Di Default, buka field Business Unit sebelum memilih Item; lalu pilih item yang hanya punya satu BU, item dengan beberapa BU, dan ganti BU ke BU di luar BU item | Field BU selalu tampil (`LinkField`, bukan teks "Business Unit: X") dan menawarkan semua BU tempat pengguna boleh menulis serial. Item satu BU: BU terisi otomatis; beberapa BU: BU sebelumnya dipertahankan bila salah satu BU item, selain itu kosong sampai dipilih; BU boleh diganti ke BU mana pun di daftar. BU kosong = Default belum lengkap. Hal yang sama berlaku di Ubah baris dan Ubah massal (BU boleh diubah tanpa item). Impor `.qcsn` dengan BU di luar BU item tidak ditandai "pilih ulang" selama BU ada di daftar BU tulis; server tetap menolak bila pengguna tak berhak menulis di BU itu | butir N |
| G33c | Isi Catatan di Default, Ubah baris, dan Ubah massal (tebalkan teks, buat daftar); tambahkan serial; buka detail serial | Catatan memakai editor Markdown dengan penghitung maks. 1000 karakter; tabel dan kartu draft menampilkan ringkasan teks polos (tanpa sintaks Markdown); detail serial merender Markdown. "Kosongkan catatan" di Ubah massal menonaktifkan editor | butir N |
| G33d | Buka dialog Foto bukti (Tambah foto di Ubah baris, kolom Foto, Cek ulang, dan Unggah ulang foto) dan tombol kamera di kolom scan di ponsel | Dialog hanya menawarkan Kamera (dalam aplikasi) dan Telusuri; tidak ada tombol "Kamera bawaan" atau "Ambil foto dengan kamera" (kamera sistem ponsel). Tombol kamera di kolom scan tampil primary (berisi, bukan outline) | butir N |
| G35 | Sebagai akun `serial: edit`, buka `/serial/reports`, mulai "Mengenal daftar Laporan" | 3 langkah (tabel, filter, tombol Lapor Rusak); banner halaman ini panduan Laporan, bukan daftar/detail | butir M |
| G36 | Buka `/serial/report`, mulai "Membuat laporan unit rusak"; ulangi tiga kali dengan serial yang (a) belum tercatat, (b) sudah punya laporan aktif, (c) tercatat dan Lolos | Lanjut aktif setelah hasil muncul; (a) tampil item/lokasi, catatan, tombol Lapor rusak; (b) hanya langkah "tidak bisa dilaporkan" dengan tombol Buka LP; (c) hanya catatan dan tombol; TIDAK ada kartu pengganti yang tak sesuai layar; tab Network hanya `GET serials/lookup`; tur berhenti sebelum "Lapor rusak" (kasus c BELUM TERUJI) | butir M, 4.5 `langsung` |
| G36a | Buka detail Laporan Rusak banyak Serial Number di lebar 1440, 768, dan 375 px; pilih beberapa baris; seret foto ke satu baris | Aksi alur pertama jadi tombol utama primary di header; ponsel: bar bawah hanya dua tombol utama + ⋯ dan tidak tertimpa bar pilihan; kolom Aksi tabel tetap terjangkau di 768 px; foto yang diseret terunggah ke baris itu; tidak ada tombol X ganda pada pratinjau foto | spek laporan rusak bagian 13 |
| G36b | Di detail laporan, jalankan Update Servis campuran (satu baris Rusak, satu tanpa catatan baris) dengan catatan bersama; lalu klik "Ubah catatan", buka lagi Update Servis, dan buka daftar Laporan | Kartu "Catatan laporan" memuat catatan laporan lalu satu entri servis dipisah garis (pelaku, tanggal, catatan bersama, tiap Serial Number + tahap + catatannya); kolom Catatan memuat catatan servis Serial Number itu; dialog "Ubah catatan" TIDAK memuat catatan servis; dialog Update Servis menampilkan "Servis sebelumnya"; ringkasan daftar: catatan laporan lalu baris "<SN>: <catatan>" (maks. 6 baris + "+N lainnya") tanpa catatan servis | spek laporan rusak bagian 13 butir 5, 8, 10 |
| G37 | Buka Beranda dengan akun yang masih punya panduan belum selesai | Hanya satu baris "Ada N panduan yang belum kamu ikuti" dengan tombol "Lihat panduan" (tanpa daftar judul/kartu); tombol membuka dialog Panduan; baris hilang bila semua selesai; ditunda selama onboarding push tampil | 4.4, butir O |
| G38 | Buka dialog Panduan (menu profil > Panduan atau tombol di Beranda) di desktop lebar, lalu di ponsel | Panduan dikelompokkan per fitur (Umum, Serah Terima, QR Code Manual Book, Serial Number; Perangkat bila relevan) dengan "x/y selesai"; desktop 3 kolom tanpa ruang kosong besar, ponsel 1 kolom yang bisa digulir; header dialog memuat sisa yang belum selesai; Mulai/Ulangi/Lihat lagi bekerja | 4.4, butir O |

## PWA Fase 2

> **BELUM TERUJI di perangkat nyata (Android, iOS, desktop); wajib dijalankan di staging sebelum rilis.**

| # | Langkah | Hasil yang diharapkan | PRD |
|---|---|---|---|
| 183 | Matikan jaringan (mode pesawat), lalu buka aplikasi terpasang dari ikon | Layar "Tidak ada koneksi" dengan tombol "Coba lagi", bukan halaman login; setelah jaringan kembali, "Coba lagi" memuat aplikasi dalam keadaan login | PWA FR-P7, FR-P15 |
| 184 | Saat sudah login dan beranda terbuka, matikan jaringan, lalu pindah ke halaman yang memuat data tersimpan (mis. Merk) | Spanduk "Server sedang tidak tersedia — menampilkan data terakhir (hh:mm)" tampil dengan jam data; halaman lain tanpa data tersimpan menampilkan galat biasa dengan "Coba lagi" | PWA FR-P16 |
| 184a | Di Catat Serial, matikan jaringan lalu Simpan; nyalakan lagi, ubah Lokasi baris itu lewat Ubah massal, lalu Simpan | Isi baru tidak hilang: bila server belum menyimpan, tersimpan dengan lokasi baru; bila sudah, baris tertahan sebagai serial tercatat (Cek Ulang: ada konfirmasi cek ulang dobel) | |
| 185 | Nyalakan jaringan lagi dan tunggu atau buka halaman lain | Spanduk hilang sendiri setelah permintaan berikutnya berhasil | PWA FR-P16 |
| 186 | Buka detail task, matikan jaringan, lalu centang satu butir (dan klik butir yang sama lagi) | Centang tampak tersimpan dengan penanda "Belum terkirim"; satu toast info (tidak menumpuk); tidak ada toast galat | PWA FR-P17 |
| 187 | Nyalakan jaringan lagi (tanpa memuat ulang halaman) | Centang tertunda terkirim sendiri, penanda hilang; centang tampil dengan nama dan waktu dari server; riwayat audit mencatat satu centang per butir | PWA FR-P17 |
| 188 | Centang saat offline, tutup aplikasi, buka lagi saat online | Centang tertunda terkirim saat aplikasi dibuka; tidak ada yang hilang atau terkirim ganda | PWA FR-P17 |
| 189 | Centang saat offline, lalu minta orang lain menyelesaikan atau membatalkan task itu sebelum Anda online | Saat online muncul "N perubahan centang tidak dapat dikirim" beserta alasannya; entri dibuang dan tidak diulang | PWA FR-P18 |
| 190 | Ubah jam perangkat maju lebih dari 24 jam setelah mengantre centang offline, lalu online | Entri dibuang dengan pemberitahuan kedaluwarsa; tidak terkirim | PWA FR-P19 |
| 191 | Centang saat offline, lalu Keluar; login sebagai pengguna lain di perangkat yang sama dan online | Antrean pemilik pertama tidak pernah terkirim; DevTools → Application → Local Storage tidak menyisakan kunci `qc.outbox:*` | PWA FR-P14, FR-P19 |
| 192 | Saat offline, coba aksi lain (simpan item, ganti nama merk; komentar dan task baru kini diantrekan, lihat #208) | Galat biasa; tidak diantrekan; dapat diulang manual setelah online | PWA FR-P17 |

## PWA Fase 3, Tahap A

> **BELUM TERUJI di perangkat nyata; wajib dijalankan di staging sebelum rilis.**

| # | Langkah | Hasil yang diharapkan | PRD |
|---|---|---|---|
| 193 | Saat offline, centang beberapa butir di dua task | Chip di header menampilkan "N belum terkirim"; butir yang diantrekan bertanda "Belum terkirim" | PWA FR-P20 |
| 194 | Nyalakan jaringan lagi | Chip menjadi "Mengirim X dari N…" lalu hilang setelah semua terkirim; penanda butir hilang | PWA FR-P20 |
| 195 | Online dengan jaringan lambat (throttling); centang satu butir | Penanda "Mengirim…" tampil lalu hilang saat server menjawab | PWA FR-P20 |
| 196 | Dengan antrean tersisa, pilih Keluar | Dialog "Keluar sekarang?" menyebut jumlah; Batal tidak membuang apa pun; Tetap keluar membuang antrean; angka di dialog mengikuti antrean selagi dialog terbuka, dan bila semua sudah terkirim teksnya menjadi "Semua perubahan sudah terkirim. Aman untuk keluar." | PWA FR-P20 |
| 197 | Offline dengan antrean tersisa, tutup lalu buka aplikasi | Layar "Tidak ada koneksi" menyebut "N perubahan menunggu dikirim. Hubungkan ke jaringan, lalu coba lagi agar terkirim."; entri yang sudah lewat 24 jam tidak dihitung | PWA FR-P20 |
| 198 | Buka di ponsel sempit (375 px) saat ada antrean | Chip hanya ikon dan angka; header tidak meluap; ketuk chip membuka daftar singkat (jenis, nomor task atau "Task lain", jam) | PWA FR-P20 |

## PWA Fase 3, Tahap B

> **BELUM TERUJI di perangkat nyata; wajib dijalankan di staging sebelum rilis.**

| # | Langkah | Hasil yang diharapkan | PRD |
|---|---|---|---|
| 199 | Buka papan saat online, lalu matikan jaringan dan buka papan lagi | Spanduk "data terakhir hh:mm" tampil; papan tetap terbaca; "muat lagi" pada kolom yang dipotong tetap bekerja saat online | PWA FR-P21 |
| 200 | Saat offline, buka kartu yang belum pernah dibuka pada sesi ini | Detail terbuka dari data papan | PWA FR-P21 |
| 201 | Tutup aplikasi, lalu buka lagi dengan jaringan hidup | Papan tampil instan dari data tersimpan, lalu diganti data server | PWA FR-P21 |
| 202 | Boot dingin tanpa sinyal (aplikasi ditutup sebelumnya, jaringan mati) | Tetap layar "Tidak ada koneksi"; papan tersimpan tidak ditampilkan | PWA FR-P21 |
| 203 | Ganti akun Google di perangkat yang sama | Data papan akun lama tidak terlihat | PWA FR-P21 |
| 204 | Keluar, lalu buka DevTools → Application → IndexedDB `qc-device` | Basis data kosong (tanpa rekaman) | PWA FR-P21 |
| 205 | Sesi kedaluwarsa (401), lalu login ulang pemilik yang sama | Papan lama masih tersedia sebagai data awal sebelum data server datang | PWA FR-P21 |
| 206 | Buka detail task dari lokasi A, ganti lokasi aktif ke B, lalu buka tautan detail task milik lokasi A | Tampil "Task tidak ditemukan di lokasi aktif."; data task tidak tampil. Skenario ini berlaku daring; saat luring dan task tidak ada di data papan, tampil "Gagal memuat task" (bukan data lain) | PWA FR-P21 |
| 207 | Pada peramban yang IndexedDB-nya macet atau diblokir (mis. mode privat tertentu), tekan Keluar | Aplikasi keluar ke halaman login dalam beberapa detik; tidak menggantung. Bila IndexedDB benar-benar macet (tak pernah menjawab), pembersihan dilepas setelah 1,5 dtk: isi toko tidak terhapus saat itu, dan tidak ada data pengguna lama yang tampil bagi pengguna berikutnya (rekaman dibuang pada boot pemilik lain atau Keluar berikutnya yang berhasil) | PWA FR-P21 |

## PWA Fase 3, Tahap C

> **BELUM TERUJI di perangkat nyata; wajib dijalankan di staging sebelum rilis.**

| # | Langkah | Hasil yang diharapkan | PRD |
|---|---|---|---|
| 208 | Saat online, buka task, matikan jaringan, tulis komentar, lalu tekan kirim | Komposer langsung kosong; komentar tampil di akhir daftar dengan "Belum terkirim" | PWA FR-P22 |
| 209 | Dengan jaringan mati, buat task baru (batch dua baris) lalu simpan | Kartu sementara di kolom Baru dengan nomor "—" dan "Belum terkirim"; kartu tidak dapat dibuka | PWA FR-P22 |
| 210 | Nyalakan jaringan | Penanda hilang; komentar dan task tampil sebagai data server; tidak ada duplikat | PWA FR-P22 |
| 211 | Kiriman pertama sampai di server, tetapi respons terputus (mis. jaringan putus tepat setelah kirim, lalu pulih) | Entri tetap "Belum terkirim" lalu terkirim ulang tanpa komentar atau task ganda (periksa daftar komentar dan nomor ST) | PWA FR-P22; Review Focus 1 |
| 212 | Dengan komentar masih antre, tutup aplikasi lalu buka lagi saat online | Komentar tetap antre dan terkirim setelah boot; tidak hilang | PWA FR-P22 |
| 213 | Offline dengan komentar dan task baru antre, pilih Keluar | Dialog "Keluar sekarang?" menghitung komentar dan task baru; Batal tidak membuang apa pun; Tetap keluar membuang seluruh antrean | PWA FR-P20, FR-P22 |
| 214 | Dua tab akun sama, offline; di tab A tulis komentar, lalu nyalakan jaringan | Penanda dan hitungan sama di kedua tab; komentar terkirim sekali, bukan dua | PWA FR-P22 |
| 215 | Dua tab; di tab A pilih Keluar saat ada antrean | Tab B ikut keluar (siaran `qc-session`): salinan antrean dibuang dan tab B tidak menulis ulang setelahnya | PWA FR-P14, FR-P22 |
| 216 | Ganti akun Google di perangkat yang sama saat antrean komentar akun pertama masih ada | Antrean akun pertama tidak terlihat dan tidak terkirim dengan akun kedua | PWA FR-P19, FR-P22 |
| 217 | Kirim komentar offline ke task yang sementara dibatalkan pelaku lain, lalu online | Entri dibuang dengan toast yang bertahan (alasan dari server, mis. "Task sudah dibatalkan"); tombol "Salin teks" menyalin isi komentar; toast tidak hilang sendiri | PWA FR-P18, FR-P22 |
| 218 | Offline, buka formulir task baru saat daftar customer belum pernah dimuat | Formulir tetap tampil dengan customer diketik bebas; galat "Gagal memuat daftar customer" hanya tampil bila bukan `UNAVAILABLE` | PWA FR-P22 |
| 219 | Buka komentar dan task baru tertunda di ponsel sempit (375 px) | Tidak ada gulir horizontal; kartu dan toast terbaca; tombol "Salin teks" dapat ditekan | PWA FR-P22, NFR-P5 |
| 220 | Task baru ditolak atau kedaluwarsa (mis. customer dinonaktifkan sebelum kirim ulang), lalu tekan "Salin teks" dan tempel ke catatan | Teks memuat tiap task sebagai "Customer: <nama>", baris kosong, lalu catatan; task tanpa nama customer hanya catatan; antar task dipisah baris kosong | PWA FR-P22 |
| 221 | Dua tab, akun sama, tab A tanpa antrean; di tab A pilih Keluar, lalu login ulang akun yang sama; kembali ke tab B (tertahan) dan fokuskan | Tab B memuat ulang sekali; antrean akun itu terkirim; masukan formulir yang belum disimpan di tab B hilang | PWA FR-P14, FR-P22 |
| 222 | Tab tertahan (siaran keluar dari tab lain), server dimatikan, lalu fokuskan tab | Tab tetap tertahan dan tidak memuat ulang; saat server menyala lagi, fokus berikutnya memuat ulang sekali | PWA FR-P14 |
| 223 | Tab tertahan di latar belakang (tersembunyi) selama beberapa menit; pantau DevTools → Network | Tidak ada permintaan ke `/api/v1/me` selama tab tersembunyi | PWA FR-P14 |
| 224 | Tab tertahan; di tab lain keluar lalu login dengan akun LAIN; fokuskan tab tertahan | Tab memuat ulang sekali sebagai login biasa; antrean akun lama tidak terlihat dan dibuang | PWA FR-P14, FR-P19 |

## PWA Fase 3, Tahap D

> **BELUM TERUJI di perangkat nyata; wajib dijalankan di staging sebelum rilis.** Skenario Background Sync (#225-#230, #232) dijalankan di Chrome/Edge Android dan desktop. Pengiriman dari latar belakang dapat ditunda peramban; penundaan beberapa menit bukan galat, cukup dicatat waktunya.

| # | Langkah | Hasil yang diharapkan | PRD |
|---|---|---|---|
| 225 | Online, buka Serah Terima, matikan sinyal; centang, tulis komentar, dan buat task baru; tutup aplikasi sepenuhnya; nyalakan sinyal dan jangan membuka aplikasi | Entri terkirim dari latar belakang; saat aplikasi dibuka, data server tampil tanpa "Belum terkirim" dan tanpa duplikat | PWA FR-P23 |
| 226 | Seperti #225, tetapi kunci layar ponsel setelah entri antre, nyalakan sinyal, lalu tunggu beberapa menit tanpa membuka aplikasi | Entri terkirim saat ponsel terkunci (atau tertunda peramban, tercatat); tidak ada duplikat setelah aplikasi dibuka | PWA FR-P23 |
| 227 | Saat sinyal ada dan antrean berisi banyak entri, buka aplikasi lalu tutup atau putus jaringan di tengah pengiriman; buka lagi dengan sinyal | Sisa entri terkirim; tidak ada entri yang hilang atau terkirim dua kali (periksa daftar komentar dan nomor ST) | PWA FR-P23, FR-P17 |
| 228 | Akun A antre (offline), tutup aplikasi, login akun B di perangkat yang sama, lalu nyalakan sinyal | Entri akun A tidak terkirim atas nama akun B (periksa server: tak ada centang, komentar, atau task baru dari entri itu); antrean akun A dibuang | PWA FR-P23, FR-P19 |
| 229 | Offline dengan antrean, pilih Keluar lalu Tetap keluar; nyalakan sinyal dan tunggu | Tidak ada entri yang terkirim setelah keluar (periksa server) | PWA FR-P23, FR-P14 |
| 230 | Antre komentar dan centang pada task yang nanti dibatalkan pelaku lain; tutup aplikasi; nyalakan sinyal; tunggu; buka aplikasi | Toast beralasan muncul tepat sekali (muat ulang dua kali tidak mengulang toast); komentar memakai toast bertahan dengan "Salin teks"; centang memakai toast "N perubahan centang tidak dapat dikirim: <alasan>" | PWA FR-P23, FR-P18, FR-P22 |
| 231 | Firefox (desktop) atau Safari (iOS), tanpa `SyncManager`: offline, antre, tutup aplikasi, nyalakan sinyal, lalu buka aplikasi | Entri terkirim saat aplikasi dibuka; tidak ada galat terkait sync di konsol | PWA FR-P23, FR-P17 |
| 232 | Dua tab akun sama terbuka, antrean berisi komentar dan task baru, nyalakan sinyal, dan biarkan Background Sync dan penguras halaman berjalan bersamaan | Setiap entri terkirim sekali; tidak ada komentar atau task ganda; kedua tab menampilkan data yang sama tanpa penanda tertinggal | PWA FR-P23, FR-P22 |

### Rilis server percobaan (CI/CD, saklar RELEASE_FLOW)

> Dijalankan pemilik setelah PR pipeline rilis dipromosikan ke `main`. Bukan skenario aplikasi: memeriksa alur GitHub Actions yang tak dapat diuji tanpa GitHub.

| # | Langkah | Hasil yang diharapkan | Rancangan |
|---|---|---|---|
| 233 | `RELEASE_FLOW` kosong: merge PR kecil ke `dev`, lalu `dev` ke `main` | Staging dan production ter-deploy seperti biasa; `/api/ping` memuat `version` `0.0.0` dan `build` = SHA; `release.yml` dilewati | Rilis semver 5.4 |
| 234 | Setel `RELEASE_FLOW=tag`; merge PR biasa (bukan cabang `release/server-v...`) ke `main` | `deploy-server.yml` melewati production; `release.yml` berjalan dan melewati PR itu tanpa galat | Rilis semver 3, 5.4 |
| 235 | `bun run release:prepare server 1.0.0` lalu merge PR rilis dengan merge commit | `release.yml` lolos meta dan guard, image bertag SHA dan `server-v1.0.0`, production ter-deploy, tag dan GitHub Release berisi changelog, `main` tergabung ke `dev` | Rilis semver 5.3, 5.4 |
| 236 | Jalankan ulang `release.yml` lewat `workflow_dispatch` dengan versi yang sama | Tidak men-deploy ulang secara membabi buta dan tidak membuat tag ganda (tag pada SHA sama dilewati) | Rilis semver 5.4 |
| 237 | Merge PR rilis dengan squash (bukan merge commit) | `meta` menolak (identitas); tidak ada build, deploy, atau tag | Rilis semver 5.4 |
| 238 | (Prasyarat: `deploy.sh` baru sudah disalin ke VPS, lihat `docs/deploy-vps.md`.) Actions > Deploy Tag: `tag` = versi LEBIH BARU dari yang berjalan, `environment` = staging, izin downgrade tidak dicentang | `verify` lulus, `deploy` sukses, `/api/ping` staging memuat versi itu, `refs/deployed/staging` = SHA tag | Rilis semver 5.5 |
| 239 | Deploy Tag ke staging dengan `tag` LEBIH LAMA yang melewati minimal satu migrasi (bukan contract), izin TIDAK dicentang | `verify` gagal ("Downgrade ini melewati N migrasi ... izinkan_downgrade_skema") sebelum SSH; staging tak berubah | Rilis semver 5.5 |
| 240 | Ulangi #239 tetapi lewati `verify` (mis. `SSH_ORIGINAL_COMMAND` manual di VPS tanpa kata izin) | `deploy.sh` keluar kode 6; `.env` persis semula (izin 600), kontainer tak tersentuh, kunci terlepas (`.deploy.lock` tidak ada) | Rilis semver 5.5.1 |
| 241 | Ulangi #239 dengan `izinkan_downgrade_skema` dicentang | `verify` lulus dengan peringatan migrasi yang dilewati, `deploy` sukses, log VPS (`.deploy.log` dan keluaran job) menyebut jumlah dan nama migrasi; aplikasi sehat | Rilis semver 5.5 |
| 242 | (Butuh rilis yang membawa migrasi `-- qc:contract` bernomor di atas `0023`, mis. pada rilis ber-migrasi destruktif berikutnya.) Setelah rilis itu ter-deploy di staging, Deploy Tag ke tag SEBELUMNYA dengan izin dicentang | Ditolak di `verify` DAN di `deploy.sh` (kode 6): izin tidak berlaku untuk migrasi contract | Rilis semver 5.5.1 |
| 243 | Buat tag palsu `server-v9.9.9` pada commit apa pun tanpa Release, lalu Deploy Tag dengannya | `verify` gagal di provenance (Release tidak ada / versi tak cocok); SSH tak pernah dibuka. Hapus tag palsu lalu kembalikan staging ke versi semula | Rilis semver 5.5 |

## Serial Number unik se-sistem dan cek ulang lintas BU (2026-11-18)

Spek: `docs/superpowers/specs/2026-11-18-serial-unik-sistem-design.md`. Uji di staging dengan tiga BU (A, B, C) dan akun yang punya `serial: edit` pada A dan B (tanpa hak di C), akun `serial: edit` hanya di B, dan akun `serial: view` hanya di A. Siapkan satu item yang boleh dicatat di A dan B, satu serial Lolos di A, satu serial dengan laporan aktif, dan satu serial Rusak. Setelah migrasi `0026`, indeks `serials_serial` hanya ada bila tidak ada serial ganda lintas BU (cek log start: tidak ada peringatan "Serial Number ganda").

| # | Langkah | Hasil yang diharapkan | Spek |
|---|---|---|---|
| S1 | Di `/serial/new`, pilih mode **Cek Ulang**, isi Default (lokasi, tanggal uji, item, BU A, stiker), lalu ketik serial yang sudah tercatat (Lolos, di A) dan Enter | Barisnya berlencana "Cek ulang" (tooltip menyebut BU saat ini); Item, BU, lokasi, tanggal uji, sample, dan stiker mengikuti Default dan dapat diubah; yang berbeda dari data tersimpan diberi badge peringatan | 2026-12-26 bagian 8 |
| S2 | Pada baris Cek ulang S1, sisakan satu stiker tercentang, ganti tanggal uji, isi catatan, lalu Simpan | Hasil "1 dicek ulang"; tidak ada serial baru di daftar; detail serial menampilkan kejadian Cek ulang dengan catatan tadi; tanggal uji tersimpan ikut berganti dan perubahannya tercatat di riwayat; lokasi unit pindah ke lokasi baris; stok stiker yang dicentang berkurang 1 di lokasi itu dan stiker yang tak dicentang tidak berubah | 2026-12-26 bagian 8 |
| S3 | Simpan ulang draft yang sama setelah memutus jaringan sesaat di tengah simpan (atau kirim ulang dari tab Network) | Tidak ada kejadian cek ulang ganda dan stok tidak terpotong dua kali | 4.3 |
| S4 | Catat serial yang sudah tercatat di A, tetapi pilih BU B di baris Cek ulang lalu Simpan | Serial pindah ke B: kolom BU di daftar = B; linimasa memuat "Pindah BU: A → B"; detail memuat "Pernah di: A"; pencatat tanpa hak tulis di A tetap bisa melakukannya | 5.1, 5.3 |
| S5 | Setelah S4, catat serial yang sama lagi dan buka daftar BU di baris Cek ulang | Semua BU aktif yang boleh ditulis, termasuk A yang sudah ditinggalkan; memilih A lalu Simpan memindahkan serial kembali ke A | 2027-01-01 §3 |
| S6 | Login sebagai akun yang hanya punya hak di A: buka daftar `/serial` dan detail serial S4 | Serial tetap terlihat (BU A pernah memegangnya) beserta seluruh riwayat sesudah pindah; semua tombol aksi dan Ubah tidak tersedia (hanya baca); mencoba menulis lewat permintaan manual dijawab `NOT_FOUND`/ditolak | 5.3, 7 |
| S7 | Di daftar `/serial`, isi Filter BU dengan A, lalu dengan B | Filter A menampilkan serial yang pernah di A (termasuk yang kini di B) dan menyebut "Termasuk serial yang pernah di BU ini"; filter B menampilkan yang pernah di B; kolom BU tetap BU saat ini | 5.3 |
| S8 | Catat serial yang punya laporan aktif (Dilaporkan sampai Menunggu cek ulang), di BU saat ini maupun BU lain | Baris langsung bermasalah dengan pesan "Serial ini sedang ada laporan aktif; selesaikan lewat halaman laporannya."; tidak bisa disimpan; tidak ada efek di data | 5.1 |
| S9 | Catat serial berstatus Rusak (laporan sudah ditutup), sekali di BU yang sama, sekali di BU lain | BU sama: ditolak "Unit ini sudah dinyatakan rusak."; BU lain: tersimpan, serial pindah, status mengikuti hasil baru, riwayat Rusak tetap ada | 2027-01-01 §3 |
| S10 | Mode Cek Ulang: simpan serial yang sudah ada dengan Item lain yang aktif dan tertaut ke BU baris; ulangi dengan Item yang ditolak gerbang Barang Masuk | Yang pertama tersimpan, Item catatan berganti, dan riwayat memuat perubahannya; yang kedua ditolak dan Item catatan tidak berubah | 2026-12-26 bagian 8 |
| S11 | Catat dua serial baru yang sama dari dua BU berbeda hampir bersamaan (dua akun, dua tab) | Tepat satu menjadi serial baru; yang lain menjadi Cek ulang (atau duplikat bila kalah balapan); stok stiker tidak terpotong ganda | 5.1, 9 |
| S12 | Serial di BU tempat kamu tidak punya hak tulis: buka `/serial/report`, ketik serialnya | Muncul peringatan "Serial ini ada di BU <kode> dan Anda tidak punya akses untuk melaporkannya"; tidak ada pemilih BU dan tidak ada formulir lapor; serial yang belum tercatat tetap menampilkan formulir | 5.4 |
| S13 | Di detail serial, jalankan aksi Cek ulang atau Cek ulang: lolos (laporan aktif) dan pilih BU lain di field BU; ulangi dengan hasil tidak lolos | Hasil lolos: field BU tampil (bawaan BU saat ini; hanya BU yang boleh menurut S5) dan serial pindah; laporan ditutup dengan BU laporan tetap BU saat dibuka. Hasil tidak lolos: field BU tidak ada | 5.2 |
| S14 | Buat laporan baru lewat Lapor rusak pada serial di BU SBY (atau BU lain) pada bulan ini, lalu satu lagi di BU yang sama dan satu di BU lain | Nomor berformat `LP/<kode BU>/YYMM-iiii` (mis. `LP/SBY/2611-0001`); urutan per BU dan bulan; laporan lama (`LP-YYYYMMDD-NNN`) tetap tampil apa adanya; pencarian daftar Laporan dengan awalan `LP/SBY/2611` dan `LP-2026` sama-sama menemukan | 5.5 |
| S15 | Setelah rilis, mulai ulang server dengan serial ganda lintas BU masih ada, lalu jalankan `merge-duplicate-serials` (dry-run, lalu `--apply`) dan mulai ulang lagi | Start pertama tidak gagal dan log memuat peringatan jumlah ganda; dry-run hanya mencetak rencana (CSV, jangan di-commit); sesudah `--apply` serial ganda hilang (pemenang menampung kejadian, stiker, stok, foto, laporan), dan start berikutnya membuat indeks unik `serials_serial_live` dan membuang indeks lama `serials_serial`/`serials_bu_serial` | 8 |

## Hapus dan pulihkan Serial Number dan Serah Terima, migrasi contract (redesain fase 4d, 2026-11-21)

Spek: `docs/superpowers/specs/2026-11-20-soft-delete-design.md`, rencana `docs/superpowers/plans/2026-11-20-redesain-fase-4d-serial-serah-terima.md`. Uji di staging SESUDAH deploy migrasi `0030_soft_delete_contract.sql` (akun `serial: manage` di semua BU, akun `serial: edit` saja, akun `handover: manage` dan `handover: edit`).

| # | Langkah | Hasil yang diharapkan | Spek |
|---|---|---|---|
| H1 | Setelah deploy, cek `SHOW INDEX FROM serials` dan `SHOW INDEX FROM brands` di basis data staging | `serials` hanya punya `serials_serial_live` (bukan `serials_serial`/`serials_bu_serial`) bila tak ada serial ganda; `brands` hanya `brands_key_live`; `users_email` tetap ada | 5.7 |
| H2 | Di `/serial` (akun `serial: manage` di semua BU), centang satu serial lalu Hapus | Dialog menyebut jumlah dan memperingatkan stok tidak dikembalikan; serial hilang dari daftar, muncul di tampilan Terhapus dengan lencana "Terhapus" | 12-13 |
| H3 | Dengan akun `serial: edit` saja, buka daftar dan detail serial yang sama | Tidak ada checkbox/aksi Hapus; tidak ada "Ubah massal" di daftar | 13 |
| H4 | Catat ulang serial yang sama (Tambah Serial Number) saat ia terhapus, dengan akun tanpa hak Pulihkan | Catatan LAMA hidup lagi (riwayat, laporan, foto utuh; kejadian menyebut kapan dihapus), status Lolos di QC; tidak ada catatan kedua | 2027-01-01 §2 |
| H5 | Serial terhapus punya laporan rusak aktif: buka halaman Laporan, tautan surel/halaman publik laporan itu | Laporan tidak tampil di daftar Laporan; halaman publik 404 seragam; setelah Pulihkan laporan muncul lagi | 12 |
| H6 | Di papan Serah Terima (akun `handover: manage`), hapus satu task lewat View; buka filter Terhapus; Pulihkan | Task hilang dari kolom, tampil di Terhapus; setelah Pulihkan kembali ke kolom statusnya; nomor ST tidak dipakai ulang | 14 |
| H7 | Ulangi H6 dengan akun `handover: edit` | Tombol Hapus/Pulihkan tidak tersedia; komentar ke task terhapus lewat tab lain menjawab "tidak ditemukan" | 14 |
| H8 | Matikan jaringan, centang butir dan beri komentar di task; dari akun lain hapus task itu; nyalakan jaringan | Antrean ditolak dengan toast "Task sudah dihapus" dan "Salin teks"; papan luring tidak lagi memuat task itu setelah dimuat ulang | 14 |
| H9 | Buka `/serial/new` dan `/serial/report` di desktop dan di ponsel 375 px | Judul, Batal, dan Simpan/Lapor rusak di bar judul (desktop) atau bar bawah (ponsel, ditambah tombol kamera dan menu Impor/Ekspor); Simpan ditahan selama unggahan foto dengan alasan terlihat | 48 |
| H10 | Di aplikasi desktop (dialog Catat Serial Number Country Lock), perhatikan field Item, BU, dan Lokasi | Tidak ada tautan "Buka" (jendela baru ditolak cangkang); di peramban tautan tetap ada bagi pemegang izin | 49 |

## Serial pair (2026-12-13)

Spek: `docs/superpowers/specs/2026-12-13-tipe-serupa-serial-pair-aturan-stiker-design.md` bagian 3-4. Uji di staging dengan akun `serial: edit` dan `serialwh: edit`. Siapkan satu Item dengan "Serial per unit" = 2 dan satu Item biasa.

| # | Langkah | Hasil yang diharapkan | Spek |
|---|---|---|---|
| SP1 | Tempel dua kolom dari Excel (TAB) di Catat Serial untuk Item pair | Satu baris menjadi satu unit lengkap (SN 1 dan SN 2); baris satu kolom mengikuti mode scan | 3 |
| SP2 | Scan dengan kamera pada mode Berpasangan, lalu ganti ke Per kolom lewat "Mulai kolom SN 2" | Urutan slot sesuai mode; petunjuk "Berikutnya" benar; mode tetap diingat setelah dialog ditutup dan dibuka lagi | 3 |
| SP3 | Pada Item pair yang wajib foto, scan satu unit tanpa foto lalu Simpan | Ditolak sesuai minimum foto per pasangan; setelah foto cukup, Simpan berhasil dan daftar menampilkan "SN1 / SN2" | 3, 4 |
| SP4 | Cari unit lewat SN 2 di daftar Serial Number dan di Lapor Rusak | Unit ditemukan; Lapor Rusak satu laporan per unit | 3 |
| SP5 | Lapor Rusak untuk serial baru pada Item pair | Field Serial ke-2 wajib; SN 2 yang sudah dipakai unit lain memblokir tombol dan menyebut pemiliknya | 3 |
| SP6 | Ubah Item dari "Serial per unit" 2 menjadi 1 saat masih ada unit berpasangan | Ditolak (CONFLICT) dengan pesan jelas | 3 |
| SP7 | Keluar Gudang dengan Item pair: satu unit lewat scan nomor ke-2, lalu Simpan | Satu baris per unit; hitungan dan kardus menghitung unit; stok stiker terpotong satu kali per unit | 4 |

## Keluar Gudang, badge dan filter Serial Number, dan saran Item (2026-11-26)

Spek: `docs/superpowers/specs/2026-11-26-serial-keluar-gudang-design.md`. Uji di staging dengan akun `serialwh: edit` dan `serialwh: view` pada satu BU, serta satu akun tanpa izin `serialwh`. Siapkan item yang boleh dicatat, satu serial Lolos yang sudah ada, dan satu item wajib foto.

| # | Langkah | Hasil yang diharapkan | Spek |
|---|---|---|---|
| W1 | Scan tiga serial baru di `/serial/gudang` dengan Item terisi, lalu salin ke clipboard di Chrome dan Safari | Tiga baris berstatus draf; clipboard berisi satu SN per baris dalam urutan scan; bila clipboard gagal muncul "Salin lagi" tanpa kiriman ulang | 5.6 |
| W2 | Keluarkan lagi dengan No SO yang sama (akun `edit`) | Masuk ke catatan SO yang sama; satu SO tetap satu BU | 6 |
| W3 | Pilih rentang dengan shift-klik di desktop dan pilih tarik di ponsel 375 px | Rentang terpilih; bar aksi tampil; baris di luar rentang tidak ikut terpilih | 5.13 |
| W4 | Tutup tab saat pengeluaran 1.000+ serial sedang dikirim, lalu buka lagi | Draf utuh; kiriman dilanjutkan dari potongan berikutnya tanpa serial ganda | 5.6 |
| W5 | Buka Riwayat dengan akun `serialwh: view` | Hanya baca; tidak ada tombol keluarkan | 5.10 |
| W6 | Buka Daftar Serial Number dengan filter "Butuh foto" dan "Gudang" | Badge "Butuh foto" dan "Tercatat WH" sesuai isi serial | 8 |
| W7 | Dari detail task Serah Terima pilih Keluar Gudang, lalu tautkan SO | Task tampil di detail SO; task yang sudah dihapus tidak tampil | 5.11 |
| W8 | Ketik nama Item di checklist Serah Terima | Saran Item tampil; lencana muncul di catatan; pembaca tanpa hak Item tidak melihat lencana | 5.15 |
| W9 | Buka `/serial/gudang` di desktop dan di ponsel 375 px | Tidak ada scroll horizontal; di ponsel Item di atas kolom scan | 22 |
| W10 | Uji manual yang belum bisa diotomasi: pemindai Bluetooth dan pemindai kamera di perangkat fisik | Scan berurutan tanpa serial ganda; kamera tetap menyala sampai dialog ditutup | 5.4 |

## Form QC custom (2026-12-18)

Spek: `docs/superpowers/specs/2026-12-17-serial-form-qc-custom-design.md`. Uji di staging dengan akun pemegang `qcform` pada tiap level (`none`, `view`, `edit`, `manage`), akun `serial: edit` dan `serial: manage` di semua BU, serta satu akun lain tanpa hak baca BU target (dan satu jendela penyamaran/tanpa login untuk tautan publik). Siapkan satu Tipe biasa, satu Tipe wajib foto bukti (mis. min. 2 foto), dan satu Tipe pair (`Serial per unit` = 2).

| # | Langkah | Hasil yang diharapkan | Spek |
|---|---|---|---|
| FQ1 | Login dengan akun `qcform: edit`, buka menu Serial Number → Form QC (`/qcform`), buat Form QC baru dengan beberapa jenis isian (judul seksi, teks pendek/panjang, angka bersatuan, pilihan tunggal, pilihan banyak, Lulus/Gagal, tanggal), atur urutan naik/turun, cek tab Pratinjau, lalu Simpan | Form tersimpan dengan versi `1`; tab Pratinjau menampilkan input sesuai jenis isian; simpan ditahan dengan tanda galat per tab bila ada label kosong, opsi kosong/ganda, atau batas isian dilanggar | 5.1, 5.8, 8.8 |
| FQ2 | Ubah hanya nama/deskripsi atau daftar Tipe pada form FQ1 lalu Simpan; kemudian ubah salah satu isian (tambah/hapus/ubah tipe isian) lalu Simpan | Mengubah nama/Tipe saja mempertahankan versi `1`; mengubah daftar isian menaikkan versi menjadi `2` tanpa mengubah versi lama | 5.1, 3.6 |
| FQ3 | Tautkan Tipe A ke Form 1 lewat field "Tipe" (`LinkMultiField`) di halaman Form QC, lalu buka Data Item Tipe B dan pilih Form 1 pada field "Form QC" (`LinkField`) | Kedua arah sinkron: Tipe A dan Tipe B tampil pada Form 1, dan detail kedua Tipe menampilkan Form 1 | 3.9, 5.3 |
| FQ4 | Buat Form 2 lalu pilih Tipe A (yang sudah tertaut ke Form 1) pada field "Tipe" di Form 2 | Muncul peringatan sebelum simpan yang menyebut Form 1 sebagai form asal; setelah disimpan, Tipe A berpindah ke Form 2 dan terlepas dari Form 1 | 5.3 |
| FQ5 | Buka `/serial/new` (akun `serial: edit`), isi Default dengan Tipe wajib foto yang berform, lalu pindai atau ketik satu SN | Dialog Form QC 4 langkah (Form QC → Foto bukti → Stiker → Hasil) langsung terbuka; tombol Lanjut tertahan sampai semua isian wajib terisi; langkah Foto bukti menahan lanjut sampai minimum foto Tipe terpenuhi | 3.5, 5.4, 8.3 |
| FQ6 | Ulangi FQ5 pada Tipe berform yang TIDAK wajib foto bukti, tanpa melampirkan foto | Langkah Foto bukti boleh dilewati (0 foto), namun lampiran tetap bisa ditambahkan bila diinginkan; baris masuk draft dengan lencana hasil Form QC | 3.5, 5.4 |
| FQ7 | Pada langkah Hasil, pilih "Lolos" untuk satu unit dan "Tidak lolos" untuk unit lain; coba lanjut tanpa mengisi catatan tidak lolos | Saat memilih "Tidak lolos", kolom catatan tidak lolos wajib terisi; tombol Simpan dialog tertahan sampai catatan diisi | 3.7 |
| FQ8 | Tekan Simpan draft yang memuat baris baru "Lolos" dan baris baru "Tidak lolos"; uji klik "Batal" pada dialog laporan lebih dulu, lalu ulangi Simpan dan lengkapi catatan laporan (serta foto tambahan opsional) | Dialog laporan rusak wajib terbuka SEBELUM data dikirim (tanpa tombol "Lewati") memuat unit "Tidak lolos" beserta catatan form; klik "Batal" tidak menyimpan apa pun dan seluruh draft tetap utuh; setelah catatan laporan diisi dan "Buat laporan & simpan" ditekan, unit "Tidak lolos" lahir langsung berstatus `reported` bersama LP banyak unit (`serialReports.create`), hasil Form QC, dan job PDF secara atomik, sedangkan unit "Lolos" tersimpan lewat `saveBatch` | 3.8, 5.4, 8.2, 10 |
| FQ9 | Catat satu unit Tipe pair berform di `/serial/new` (scan/ketik SN 1 dan SN 2) lalu Simpan | Satu dialog Form QC untuk satu pasangan (menampilkan kedua SN); setelah tersimpan, detail Serial memuat satu hasil QC dan satu PDF yang mencantumkan SN 1 dan SN 2 | 3.10, 8.1 |
| FQ10 | Ubah Form QC (tambah 1 isian baru, hapus 1 isian lama, ubah jenis 1 isian) sehingga naik versi, lalu cek ulang SN yang sudah tercatat pada versi lama lewat `/serial/new` | Dialog Form QC membuka versi terbaru dengan jawaban lama yang `key` dan jenisnya cocok terbawa otomatis (bertanda "dari cek terakhir"); isian baru kosong; isian yang dihapus/berubah jenis diumumkan lewat peringatan dan tidak salah isi; setelah Simpan, hasil dan PDF lama tetap utuh di linimasa | 3.6, 5.5 |
| FQ11 | Pindai satu SN berform ke draft (versi lama), lalu dari tab/akun lain ubah Form QC sampai naik versi sebelum draft disimpan; tekan Simpan pada draft awal | Server menerima baris versi usang dan menyimpannya pada versi saat diisi tanpa galat | 5.4, 8.7 |
| FQ12 | Buka detail Serial hasil FQ5/FQ9; pantau bagian "Hasil QC" saat PDF dibuat, lalu uji tombol Unduh PDF dan Cetak | Status berkas PDF berpindah dari "Sedang dibuat" (menunggu foto bukti selesai) menjadi "Siap dicetak dan diunduh"; Unduh PDF mengunduh berkas `qc-<SN>.pdf` berisi jawaban, foto bukti, dan QR; Cetak membuka PDF yang sama di dialog cetak peramban | 3.1, 3.2, 3.4, 5.6, 5.8 |
| FQ13 | Pada hasil yang PDF-nya gagal (atau lewat aksi Buat ulang PDF), uji dengan akun `serial: edit` lalu akun `serial: manage` pada BU saat ini dan klik "Buat ulang PDF" | Akun `serial: edit` tidak melihat aksi "Buat ulang PDF" (rute menolak `FORBIDDEN`); akun `serial: manage` pada BU saat ini dapat menjalankannya, status kembali "Sedang dibuat" lalu "Siap dicetak dan diunduh", dan tautan publik (`publicUrl`) serta QR di dalam PDF tetap sama | 5.6, 8.5 |
| FQ14 | Salin tautan publik `/hasil-qc/<token>` (atau pindai QR di PDF) lalu buka di jendela penyamaran (tanpa login); klik "Unduh PDF" saat PDF sudah siap (dan uji saat PDF belum siap) | Halaman publik tampil tanpa login memuat SN (keduanya bila pair), Tipe, tanggal uji, nama form (tanpa versi dan nama pemeriksa sejak 2026-12-25), jawaban, hasil/catatan tidak lolos, foto bukti (bisa dibuka penuh), tombol "Unduh PDF" (hanya tampil bila PDF siap dan mengunduh `qc-<SN>.pdf` tanpa login; rute `/api/public/qc-results/<token>/pdf` menjawab 404 seragam bila PDF belum siap/dicabut), dan tombol "Masuk untuk detail lengkap"; tidak ada stok, surel pengguna, atau catatan internal | 3.2, 3.3, 5.7, 9.14 |
| FQ15 | Buka tautan publik yang sama saat sudah login sebagai akun berizin baca BU serial itu; lalu ulangi dengan akun yang sudah login tetapi TANPA hak baca BU serial itu | Akun berizin langsung dialihkan (`replace`) ke halaman detail Serial (detail lengkap); akun tanpa hak baca BU tetap melihat halaman publik terbatas tanpa galat | 3.3, 5.7, 8.4 |
| FQ16 | Login sebagai akun `serial: manage` pada semua BU riwayat serial, buka detail Serial, jalankan aksi "Cabut tautan" (konfirmasi), lalu buka kembali tautan publik tadi; juga uji token acak dan >20 percobaan token salah per 10 menit | Tautan yang dicabut, token acak, dan batas laju (429) semuanya menampilkan pesan seragam "Tautan tidak berlaku atau terlalu banyak permintaan" (404 identik untuk penolakan token); PDF yang sudah dibuat tetap dapat diunduh pengguna berizin dari detail Serial | 5.7, 8.5 |
| FQ17 | Ekspor draft berform ke `.qcsn`, lalu impor kembali saat versi form sama; kemudian naikkan versi form (atau lepas form dari Tipe) lalu impor berkas `.qcsn` yang sama; uji juga berkas `.qcsn` lama tanpa `qcForm` pada Tipe berform | Versi sama masuk langsung siap simpan; versi berbeda atau form dilepas memunculkan peringatan jumlah baris, menandai baris perlu isi ulang (`needsFormRefill`), membawa nilai cocok-`key` sebagai nilai awal saat dibuka, dan menahan Simpan sampai diisi ulang; `.qcsn` lama tanpa form juga menahan Simpan sampai form diisi | 5.9, 9.13 |
| FQ18 | Uji hak akses modul `qcform` per level (`none`, `view`, `edit`, `manage`) serta hapus lunak dan pulihkan Form QC | `none`: menu Form QC tersembunyi dan rute ditolak; `view`: hanya lihat daftar/detail tanpa tombol tambah/ubah/hapus; `edit`: dapat membuat, mengubah, menonaktifkan, dan menautkan Tipe di BU yang berhak (tanpa Hapus/Pulihkan dan tanpa tampilan Terhapus); `manage`: hanya form Nonaktif yang boleh dihapus (melepas tautan Tipe, hasil dan halaman publik lama tetap terbaca) dan dapat dipulihkan dari tampilan Terhapus | 5.2, 5.3 |
| FQ19 | Pada serial berform QC yang memiliki foto bukti berstatus `failed`, unggah ulang foto tersebut (`replace`) atau coba lagi (`retry`) lalu pantau status PDF | PDF otomatis kembali ke "Sedang dibuat" lalu "Siap dicetak dan diunduh" tanpa klik "Buat ulang PDF"; PDF baru memuat foto pengganti, berkas PDF lama dibuang, dan tautan publik/QR tetap sama | 8.5, 8.6 |
| FQ20 | Buka detail Serial Tipe berform QC (status Lolos maupun Dilaporkan/Menunggu cek ulang) dan jalankan aksi "Cek ulang"; uji hasil Lolos dan Tidak lolos, lalu bandingkan dengan aksi "Cek ulang" pada Tipe tanpa form | Untuk Tipe berform, dialog memuat Form QC versi terbaru dengan jawaban cocok-`key` terbawa dari hasil terakhir (bertanda "dari cek terakhir"), satu kontrol verdict Lolos/Tidak lolos menggantikan pilihan hasil dialog (Tidak lolos mewajibkan catatan, Tipe wajib foto mewajibkan foto bukti), dan setelah simpan terbentuk hasil QC serta PDF baru sementara hasil lama tetap utuh; Tipe tanpa form tetap seperti sebelumnya tanpa Form QC | 5.5, 8.2, 10 |
| FQ21 | Lakukan cek ulang yang memindahkan BU pada serial Tipe berform QC (baik dari aksi "Cek ulang" di detail Serial maupun dari Catat Serial `/serial/new`), lalu unduh atau cetak PDF hasil cek ulang barunya | Serial berpindah ke BU tujuan dan baris BU pada PDF menampilkan BU asal dan tujuan (`ASAL -> TUJUAN` memakai format kode dan nama BU); cek ulang tanpa pindah BU tetap menampilkan satu BU | 5.6, 10 |
| FQ22 | Pindai SN Tipe berform ke draft lalu isi Form QC, kemudian nonaktifkan atau hapus Form QC tersebut dari tab lain sebelum menekan Simpan pada draft; uji juga pencatatan baru pada Tipe itu tanpa Form QC | Draft yang sudah terisi tetap berhasil disimpan dengan versi lama form yang dinonaktifkan/dihapus; pencatatan baru pada Tipe itu berjalan biasa tanpa mewajibkan Form QC; percobaan mengirim versi form lain yang hidup aktif ditolak | 8.7 |
| FQ23 | Pada hasil QC yang PDF-nya sudah siap, jalankan "Buat ulang PDF" lalu segera klik "Unduh PDF" (di detail Serial dan halaman publik) saat status masih `pending` (atau setelah `failed`), lalu tekan "Buat ulang PDF" lagi saat masih `pending` | Berkas PDF lama tetap dapat diunduh di detail Serial maupun halaman publik (`pdfAvailable` tetap true) sampai PDF baru selesai menggantikannya; menekan "Buat ulang PDF" saat masih `pending` tidak menumpuk job baru | 5.6, 5.7 |
| FQ24 | Buka halaman publik `/hasil-qc/<token>` tanpa login dan periksa ringkasan unitnya | Halaman publik menampilkan BU (`<kode> - <nama>`) dan nama lokasi selain SN, Tipe, tanggal uji, nama form (tanpa versi dan nama pemeriksa sejak 2026-12-25), jawaban, hasil/catatan tidak lolos, dan foto bukti; tetap tanpa stok, surel, atau catatan internal | 5.7, 10 |
| FQ25 | Login sebagai akun `item: edit` dengan `qcform: view` (atau `none`), buka Data Item Tipe yang sudah berform, ubah catatan/detail tanpa mengubah Form QC lalu Simpan; kemudian coba pasang, ganti, atau lepas Form QC lewat API/form Item; ulangi dengan akun `item: edit` + `qcform: edit` | Akun tanpa `qcform: edit` dapat menyimpan perubahan lain pada item (nilai Form QC tetap utuh), tetapi mengubah tautan Form QC ditolak `FORBIDDEN`; akun `item: edit` + `qcform: edit` berhasil memasang, mengganti, dan melepas tautan | 5.2, 10 |
| FQ26 | Di aplikasi desktop (Country Lock), sinkronkan katalog offline untuk Tipe yang wajib foto bukti (`proofRequired: true`, mis. `proofMin: 2`) lalu catat serial secara offline | Katalog offline membawa `proofRequired` dan `proofMin` per Tipe sehingga alur Catat di desktop menegakkan jumlah foto minimum Tipe saat offline | 5.9, 10 |
| FQ27 | Buka halaman publik `/hasil-qc/<token>` (tanpa login) saat PDF sudah siap lalu klik tombol "Cetak"; ulangi saat PDF belum siap | Tombol "Cetak" hanya tampil bila PDF siap dan mencetak berkas PDF yang sama lewat dialog cetak peramban tanpa kredensial; bila PDF belum siap/dicabut, tombol tersembunyi atau menampilkan pesan galat tanpa mengarahkan halaman | 3.4, 5.7, 5.8 |
| FQ28 | Login sebagai akun `qcform: manage` di `/qcform`, pilih beberapa form Nonaktif lalu jalankan Hapus massal dari `BulkBar`; pindah ke filter Status "Terhapus", pilih form tersebut lalu jalankan Pulihkan massal; bandingkan dengan akun `qcform: edit` | Form Aktif tidak dapat dicentang untuk hapus massal; dialog konfirmasi menyebut jumlah form dan total Tipe tertaut; penghapusan dan pemulihan berjalan berurutan dengan toast ringkasan (termasuk gagal sebagian); akun `qcform: edit` tanpa kotak centang maupun `BulkBar` | 5.8, 5.2 |
| FQ29 | Di aplikasi desktop dengan katalog tersinkron, putuskan jaringan komputer sepenuhnya (offline), buka dialog Catat Serial Number, pilih Tipe berform (dan Tipe wajib foto), lalu scan/ketik SN | Dialog Form QC langsung terbuka tanpa menggantung menunggu lookup server; hasil isian tersimpan ke draft lokal; pada Tipe wajib foto, langkah foto bukti dan Simpan menahan bila foto belum mencapai `proofMin` dari katalog | 5.9, 10 |
| FQ30 | Di `/serial/new`, scan/ketik SN yang sudah tercatat pada Tipe berform yang nonaktif atau di luar BU pengguna, lalu buka barisnya; uji juga membuka "Ubah baris" saat jaringan terputus sementara | Baris Cek ulang memakai definisi Form QC dari `lookupMany` (bila ada) bersama nilai awal cek terakhir; saat definisi form sedang dimuat atau gagal, tombol "Terapkan" tertahan dan tidak membuang isian form lama | 5.5, 5.4 |
| FQ31 | Pada halaman detail Laporan Rusak (`/serial/reports/$id`) yang memuat campuran unit Tipe berform QC aktif dan unit tanpa form, jalankan aksi massal "Cek ulang lolos" dan "Cek ulang gagal" (`serialReports.actBatch`) dengan mengosongkan salah satu form unit berform lalu melengkapinya | Permintaan ditolak atomik dengan pesan menyebut nomor serial bila ada unit berform tanpa Form QC atau verdict tak cocok; saat semua unit berform terisi (unit tanpa form tidak mengirim form), hasil Form QC dan job PDF tercipta per unit berform dalam batch yang sama dan kiriman ulang `clientId` sama tidak menggandakan hasil | 10 |
| FQ32 | Di `/serial/new`, scan SN yang SUDAH tercatat (berstatus Lolos) pada Tipe berform QC, isi Form QC dengan verdict "Tidak lolos", lalu tekan Simpan; uji juga mengirim langsung lewat `saveBatch` | `saveBatch` menolak baris cek ulang ber-verdict Tidak lolos agar unit tidak tersimpan sebagai `good`; alur Simpan membuka dialog laporan rusak wajib dan mengirim `serialReports.create` (`kind: 'existing'` + `qcForm`), mengubah status unit ke `reported` sekaligus menulis hasil Form QC dan job PDF secara atomik | 10 |
| FQ33 | Di `/serial/gudang`, pilih Tipe yang tertaut Form QC aktif, simpan serial baru dari Gudang, lalu buka `/serial` (daftar Serial Number) dengan filter "Butuh form QC"; setelah itu lakukan cek ulang berform QC pada serial tersebut | Memilih Tipe berform di form Gudang menampilkan peringatan (`hasQcForm`), serial tetap tersimpan tanpa wajib Form QC; di daftar Serial muncul penanda "Butuh form QC" (`needsQcForm`) dan terjaring filter; setelah tim QC melengkapi Form QC lewat cek ulang, penanda hilang | 10 |
| FQ34 | Catat serial berform QC lalu segera hapus serial sebelum job PDF selesai, biarkan job PDF dilewati, lalu pulihkan serial dan jalankan "Buat ulang PDF"; uji juga memindahkan BU serial lalu membuka PDF & halaman publik hasil lama | Saat job dilewati karena serial terhapus, status PDF kembali ke `failed` (atau `ready` bila PDF lama masih terpasang) sehingga setelah pemulihan "Buat ulang PDF" memasang job baru hingga `ready`; label BU pada PDF dan halaman publik hasil lama tetap menampilkan BU pada waktu kejadian, bukan BU baru | 5.6, 5.7, 10 |
| FQ35 | Di `/serial/new`, scan satu SN baru dan satu SN yang sudah tercatat (Cek ulang) pada Tipe berform QC, pastikan nilai bawaan hasil di dialog Form QC adalah "Lolos", ubah baris Cek ulang menjadi "Tidak lolos" (isi catatan wajib) lalu tekan Simpan; klik "Batal" di dialog laporan rusak wajib lebih dulu, lalu ulangi Simpan, lengkapi catatan laporan, dan kirim; uji juga putus jaringan sesaat setelah `serialReports.create` sukses di server lalu tekan Simpan ulang | Dialog laporan rusak wajib terbuka tanpa tombol Lewati, menampilkan lencana "Cek ulang" + "Tidak lolos" pada unit lama; klik "Batal" membiarkan draft utuh tanpa tersimpan; kiriman berhasil memakai `kind: 'existing'` beserta `qcForm`/`proofPhotoIds`; pada percobaan ulang sesudah jaringan putus, potongan laporan dikirim ulang dengan `clientId` idempoten yang sama sebelum lookup ulang sehingga baris selesai bersih dan tidak menyangkut | 10 |
| FQ36 | Nonaktifkan satu Tipe yang masih tertaut Form QC aktif (atau gunakan akun tanpa hak `item: view` pada BU Tipe tersebut, tetapi punya `serial: edit` pada BU serialnya), lalu buka detail Serial dan jalankan aksi "Cek ulang"; uji juga saat jaringan terputus sementara ketika dialog dibuka | Dialog aksi memuat definisi Form QC lewat `serials.lookupMany` (bukan `itemOptions`), sehingga Form QC tetap tampil dengan nilai bawaan "Lolos" dan jawaban lama terbawa; saat memuat atau gagal memuat definisi, dialog menampilkan status memuat/galat + tombol "Coba lagi" dan tombol kirim terkunci sampai definisi tersedia | 10 |
| FQ37 | Buka halaman detail Laporan Rusak (`/serial/reports/$id`) yang memuat minimal dua unit bertipe sama dengan Form QC aktif dan satu unit tanpa Form QC, lalu jalankan aksi massal "Cek ulang lolos" dan "Cek ulang tidak lolos"; isi satu unit, gunakan tombol bantu salin jawaban ke unit lain berform sama, lalu kirim | Dialog aksi massal memuat definisi form lewat `lookupMany`, menampilkan status "Belum diisi" / "Sudah diisi" per unit berform (unit tanpa form ditandai "Tanpa Form QC"), dan menahan tombol kirim sampai semua unit berform terisi; tombol "Isi form" membuka dialog Form QC dengan verdict terkunci ("Lolos" untuk lolos; "Tidak lolos" + catatan wajib untuk tidak lolos, plus catatan batch wajib); tombol salin mengisi unit lain berform sama yang belum terisi; setelah kirim, `serialReports.actBatch` menerima `rows[].qcForm` hanya untuk unit berform | 10 |
| FQ38 | Pada detail Serial yang sudah memiliki PDF (`pdfAvailable: true`), jalankan "Buat ulang PDF" sehingga status kembali `pending` sementara berkas lama masih ada; periksa bagian Hasil QC serta tombol Cetak dan Unduh PDF | Bagian Hasil QC menampilkan status "Sedang dibuat ulang" beserta keterangan bahwa PDF sebelumnya masih bisa dicetak dan diunduh; tombol Cetak dan Unduh PDF tetap aktif selama `pdfAvailable` bernilai benar | 5.6, 10 |
| FQ39 | Di `/serial/gudang`, pilih Tipe yang memiliki Form QC aktif (`hasQcForm`), periksa pesan peringatan lalu simpan serial baru tanpa mengisi Form QC; kemudian buka `/serial` di tampilan desktop maupun ponsel, periksa lencana pada baris/kartu dan aktifkan filter "Butuh form QC" (`?needsQcForm=true`) | Form Catat Serial Gudang menampilkan peringatan `Alert` kuning bahwa Tipe memakai Form QC dan tim QC perlu melengkapinya lewat cek ulang tanpa menahan Simpan; di daftar Serial (tabel desktop dan kartu ponsel) muncul lencana "Butuh form QC", dan filter chip "Butuh form QC" menyaring tepat serial Gudang yang belum punya hasil QC serta tersimpan di parameter URL `needsQcForm` | 10 |
| FQ40 | Di detail Laporan Rusak, jalankan Cek ulang massal (`recheck_pass`/`recheck_fail`) untuk unit berform QC pada Tipe wajib foto; coba kirim sebelum minimum foto terpenuhi, lalu unggah foto bukti di langkah foto dialog Form QC dan kirim | Tombol kirim tertahan selama jumlah foto unit berform kurang dari minimum atau unggahan masih berjalan/gagal; sesudah foto mencukupi dan dikirim, foto bukti menempel pada kejadian cek ulang dan tampil di PDF serta halaman publik | 10 |
| FQ41 | Di Catat Serial Number, pindai serial existing pada Tipe berform, ubah lokasi ke lokasi berbeda, centang stiker, isi catatan baris, lalu isi Form QC dengan hasil Tidak lolos dan simpan lewat dialog laporan wajib | BU baris terkunci di BU serial saat ini (tidak menawarkan pindah BU dan konfirmasi Simpan menampilkan BU saat ini); sesudah tersimpan, lokasi serial dan asal kasus berpindah ke lokasi baru, stok stiker terpotong +1 di lokasi baru, dan cap foto serta PDF/halaman publik memakai lokasi baru | 10 |
| FQ42 | Lakukan cek ulang lolos yang memindahkan BU (mis. dari BU A ke BU B) pada Tipe berform, tunggu PDF selesai, lalu buka tautan halaman publik `/hasil-qc/<token>` tanpa sesi | Halaman publik menampilkan perpindahan BU asal → tujuan (`A - Alfa → B - Beta`) selaras dengan isi PDF | 10 |
| FQ43 | Dengan akun yang hanya punya `serial: edit` di BU B, masukkan ke draft Catat Serial 1 baris cek ulang existing di BU A dengan hasil Tidak lolos dan 1 baris baru yang sah di BU B, lalu klik Simpan | Baris BU A langsung ditandai pesan jelas bahwa unit di BU A tak bisa ditulis sehingga tidak bisa dilaporkan dari Catat; klik Simpan tetap menyimpan baris sah di BU B tanpa terhenti oleh baris BU A | 10 |
| FQ44 | Di detail Laporan Rusak, jalankan Cek ulang massal (`recheck_pass`/`recheck_fail`) pada unit Tipe wajib foto yang TIDAK tertaut Form QC; coba kirim dengan 0 foto lalu ulangi dengan melampirkan 1 foto opsional | Panel foto bertajuk opsional tanpa penanda wajib minimum; tombol kirim langsung aktif walau 0 foto dan berhasil tersimpan; bila foto opsional dilampirkan (meski di bawah `proofMin`), foto tetap divalidasi dan menempel pada kejadian cek ulang | 10 |
| FQ45 | Di Catat Serial Number, cek ulang serial existing pada Tipe berform dengan tanggal uji kemarin (mis. H-2) dan hasil Tidak lolos, lalu simpan lewat dialog laporan rusak memakai tanggal laporan hari ini | Kasus dibuka pada tanggal laporan hari ini, sedangkan kejadian `report_failure`, PDF hasil QC, dan halaman publik `/hasil-qc/<token>` menampilkan tanggal uji kemarin sesuai isian baris | 10 |
| FQ46 | Pada skenario FQ45, isi catatan baris cek ulang (internal) sekaligus catatan tidak lolos Form QC, lalu buka detail Serial/Laporan internal dan bandingkan dengan halaman publik laporan `/laporan/<token>` | Catatan baris cek ulang tampil di linimasa internal (detail Serial & Laporan), tetapi TIDAK muncul pada catatan atau linimasa halaman publik laporan | 10 |
| FQ47 | Di detail Laporan Rusak, buka dialog Cek ulang massal (`recheck_fail`), lengkapi isian Form QC & catatan lalu putus jaringan / simulasikan galat tak pasti (`UNAVAILABLE`) saat kirim; periksa keadaan isian, coba kirim ulang, lalu klik "Tutup" | Setelah galat tak pasti, semua isian dialog terkunci dengan peringatan "Belum diketahui apakah terkirim..."; tombol kirim mengirim ulang payload dan `clientId` yang sama persis; klik "Tutup" melepas kunci, membuang foto draf yang belum terkirim, dan mereset state dialog | 10 |

## Barang Masuk (gerbang tipe Serial Number)

Spek: `docs/superpowers/specs/2026-12-18-barang-masuk-design.md`. Uji di staging dengan akun `arrival: edit`, `arrival: view`, dan satu akun `serial: edit` tanpa izin `arrival`. Siapkan file kedatangan contoh (`.xls`, 641 baris, 24 SKU) dan Item untuk sebagian SKU.

| # | Langkah | Hasil yang diharapkan |
|---|---|---|
| BM1 | Impor file `.xls`, pilih kolom Serial, SKU, Carton ID | Pratinjau 5 baris; tombol Lanjut aktif hanya bila tiga kolom terpilih |
| BM2 | SKU berakhiran `-EU` atau `(EU)` | Kode negara hilang di tampilan dan data tersimpan |
| BM3 | SKU yang penulisannya beda dari tipe di sistem | Status Peringatan; Simpan tetap bisa; "Samakan nama" mengubah nama tipe |
| BM4 | SKU yang belum punya tipe | Error; Simpan nonaktif; "Buat tipe" membuka dialog terisi; "Pilih tipe yang ada" memetakan dan muncul lencana "Dipetakan" dengan tombol Lepas; pemetaan tidak diingat: impor berikutnya dengan SKU sama harus dipetakan lagi |
| BM5 | Impor file sangat besar (5.000+ baris) | Progres naik per potongan; entry jadi aktif dengan nomor `BM/...`; putus di tengah lalu ulang tidak menggandakan baris |
| BM6 | Catat Serial dengan Item berbeda dari data kedatangan | Baris ditolak dengan pesan berisi tipe seharusnya, nomor entry, dan Carton ID; pencatat tanpa izin `arrival` mendapat pesan sama |
| BM7 | Catat serial yang belum ada di entry mana pun | Tersimpan seperti biasa |
| BM8 | Lapor Rusak serial baru dan Catat Serial Gudang dengan tipe salah | Lapor Rusak ditolak pada field Item; Gudang melewati serial itu dengan pesan penuh |
| BM9 | Serial ada di dua entry bertipe berbeda; hapus entry terbaru | Rujukan berpindah ke entry sebelumnya; pulihkan mengembalikannya |
| BM10 | Detail entry | Serial dikelompokkan per tipe terurut; serial yang sudah dicatat menjadi tautan ke detailnya |
| BM11 | Detail serial yang ada di entry | Kartu Kedatangan menampilkan entry, PO, Brand, BU, Carton ID, dan entry lebih lama |
| BM12 | Semua halaman di ponsel 375 px | Kartu, FAB Impor, tanpa scroll horizontal |
| BM13 | File Excel dengan serial/Carton ID angka 12+ digit (format General) | Nilai tetap utuh dan berbeda (bukan `7.88112E+11`); angka bulat >= 1e15 atau teks notasi ilmiah di CSV tidak ditolak, tetapi muncul peringatan (jumlah sel, kolom, maks. 3 contoh) di langkah 1 dan di atas formulir langkah 2 yang tidak memblokir |
| BM14 | Kolom Serial 2 berisi `-`/`N/A`, sama dengan Serial 1, atau sel berisi baris baru | Placeholder dianggap kosong; Serial 1 tetap tersimpan; sel kotor dibersihkan |
| BM15 | Tanggal kedatangan di masa depan (impor dan Ubah) | Diterima; entry itu menjadi rujukan gerbang |
| BM16 | Ubah data serial: ganti Item ke tipe berbeda dari kedatangan; ganti hanya catatan | Ganti Item ditolak dengan pesan gerbang; ganti catatan lolos |
| BM17 | Akun hanya `arrival: edit` (tanpa `item: view`) membuka Impor | Halaman terbuka; pilihan Brand/BU dan "Pilih tipe yang ada" bekerja |
| BM18 | Detail serial yang tipenya beda dari rujukan kedatangan | Lencana "Tipe berbeda dari kedatangan" dengan keterangan tipe dari kedatangan |

## Penyimpanan berkas lokal dan ukuran gambar (2026-12-20)

Spek: `docs/superpowers/specs/2026-12-20-penyimpanan-berkas-lokal-design.md`. Uji di staging dengan `FILES_STORAGE_DEFAULT=local`, `QC_FILES_DIR` terpasang, akun `item: edit`/`serial: edit`, dan akses shell ke folder host.

| # | Langkah | Hasil yang diharapkan |
|---|---|---|
| PL1 | Unggah gambar di form Item (mode `local`), simpan | Gambar tampil; di folder host ada `objects/<2 karakter terakhir id>/<id>`; tidak ada berkas baru di Drive; `files.storage = 'local'` |
| PL2 | Buka `/api/v1/files/<id>?size=thumb` dan `?size=640` (di tab baru, sesi masuk) | Gambar WebP berukuran <= 320 / 640 px; muncul `derived/<id>/320.webp` dan `640.webp`; muat ulang tidak membuat ulang; `?size=5000` dan `?size=abc` ditolak; `?size=` pada PDF ditolak |
| PL3 | Buka berkas milik item BU lain dengan `?size=thumb` (akun tanpa hak) | `NOT_FOUND`, sama dengan tanpa `size` |
| PL4 | Grid Pustaka Gambar stiker, galeri foto bukti (foto selesai), logo QR, dan gambar sisip Markdown | Permintaan memakai `?size=`; tidak mengunduh berkas penuh (foto bukti belum selesai tetap asli) |
| PL5 | Hapus berkas (mis. lepas gambar item lalu tunggu job pembersihan, atau hapus gambar pustaka) | Berkas di `objects/` dan folder `derived/<id>/` hilang |
| PL6 | Unggah gambar lalu jangan simpan form; majukan jam 7 hari lebih (atau tunggu) | Unggahan yatim ditandai dan dibuang oleh penyapu; entri audit `files.sweep_unattached` |
| PL7 | Unggah foto bukti Serial dan tunggu `done`; buat PDF Form QC | Hasil bercap dan PDF ada di `objects/`; unduh PDF dari detail serial dan halaman publik berfungsi |
| PL8 | Sinkron bundel Country Lock di desktop dengan blob lokal (`cl_blobs.storage = 'local'`) | Unduhan Range berfungsi (lanjut setelah putus), sha256 cocok; berkas di `blobs/<2 huruf>/<sha256>` |
| PL9 | Jalankan `migrate-files-to-local.ts` tanpa opsi, lalu `--apply --confirm-database <skema> --limit 5` | Dry-run tak mengubah apa pun; apply memindahkan 5 berkas (`storage = 'local'`, `drive_id` kosong), gambar tetap tampil; berkas Drive masih ada; ulang = tidak menggandakan |
| PL10 | Ekspor PDF/PNG Manual Book dan buka PDF sumber QR | Tetap di Drive (id Drive terisi), tautan QR berfungsi; preview di aplikasi tampil |
| PL11 | Naikkan `FILES_DISK_ALERT_PERCENT` (mis. 90) agar di atas sisa ruang, tunggu putaran jam-an | Surel peringatan disk ke `ALERT_TO`; tidak terkirim lagi dalam 12 jam |
| PL12 | Compose dijalankan dengan `QC_FILES_DIR` menunjuk folder yang tak ada | `docker compose up` gagal (bukan membuat folder); setelah folder dibuat (UID 1000:1000) start normal |

## Perbaikan umum, Form QC, Serial Number, BU, dan dashboard (2026-12-25)

Spek: `docs/superpowers/specs/2026-12-25-perbaikan-qc-form-serial-bu-design.md`.

| # | Langkah | Hasil yang diharapkan |
|---|---|---|
| PB1 | Simpan data apa pun di desktop dan ponsel | Toast tampil di tengah atas dan tidak menutupi tombol aksi kanan atas |
| PB2 | Menu akun: Tentang aplikasi | Nama, versi, dan pembuat tampil |
| PB3 | Menu akun: Keluar | Merah, terpisah garis; konfirmasi muncul; Batal tidak mengeluarkan akun |
| PB4 | Isi Form QC berisian Teks panjang | Editor Markdown; hasil di detail, dialog, dan halaman publik terformat; jawaban lama tetap berbaris |
| PB5 | Detail Form QC di desktop dan ponsel 375 px | Desktop tanpa gulir horizontal; ponsel memakai lencana dan indentasi di bawah section |
| PB6 | Tab Versi: bandingkan dua versi lalu Kembalikan yang lama | Selisih tampil per isian; versi baru dibuat; hasil lama tidak berubah |
| PB7 | Tab Pratinjau | Form tampil seperti saat diisi; tidak ada yang tersimpan |
| PB8 | Buat hasil QC pada BU berlogo dan BU tanpa logo | PDF berkop logo + judul, atau judul saja; tanpa nama pemeriksa dan versi |
| PB9 | Halaman publik hasil | Tanpa keterangan "Data terbatas", nama pemeriksa, dan versi; teks isian kontras di terang dan gelap |
| PB10 | Daftar Serial setelah menyimpan hasil | Lencana "PDF diproses" berubah menjadi "PDF siap" |
| PB11 | Pilih beberapa serial: Cetak PDF dan Unduh PDF | Satu PDF gabungan; yang gagal disebut dalam toast |
| PB12 | Catat Baru: masukkan serial yang sudah tercatat di BU baris, lalu serial yang tercatat di BU lain | BU sama ditolak dengan alasan (mode Cek Ulang menerimanya); BU lain berlencana "Pindah dari BU <kode>" dan tersimpan pindah |
| PB13 | Cek Ulang: masukkan serial tercatat dengan Item/BU/lokasi default yang berbeda | Lencana peringatan "beda" pada baris dan toast; Simpan menimpa data tersimpan |
| PB14 | Impor Excel per bulan (tab = tanggal) dan per tahun (tab = bulan) | Tanggal uji setiap baris benar; di halaman `/serial/import`, baris tersimpan langsung. Serial yang sudah tercatat mengikuti tanggal catat (lihat PC4-PC6); tidak ada pilihan Mode/Cek Ulang |
| PB15 | Impor dari tautan Google Spreadsheet publik dan tidak publik | Publik terbaca; tidak publik ditolak dengan petunjuk membagikan |
| PB16 | Cubit foto instruksi stiker di ponsel (form Item) | Foto membesar, halaman tidak |
| PB17 | Tambah stiker tanpa foto pada instruksi Item, simpan, buka View | Stiker tampil di instruksi tanpa foto |
| PB18 | Dashboard: tab Barang Masuk dengan akun berhak dan tanpa hak `arrival` | Hanya akun berhak yang melihatnya, menurut BU-nya |
| PB19 | Login: Request akses dengan akun Google tak terdaftar, lalu admin Setujui/Tolak di halaman Pengguna | Permintaan tampil; setelah disetujui akun dapat masuk |
| PB20 | Buka pratinjau foto: zoom, putar, geser, layar penuh, unduh (ponsel dan desktop) | Semua berfungsi; pratinjau QR tanpa unduh |
| PB21 | Papan Serah Terima: filter Tanggal | Hanya task yang dibuat pada rentang itu; hitungan kolom ikut |
| PB22 | Barang Masuk: filter Tipe dan buka pohon Per Serial | Anak dimuat saat dibuka, "muat lagi" berfungsi |
| PB23 | Tombol: desktop dan ponsel (daftar, detail, form), dan kembali ke atas | Primary paling kanan; FAB hanya di daftar ponsel |
| PB19 | Halaman publik dashboard | Tombol Masuk membuka halaman login |
| PB20 | Isi logo pada BU | Logo tampil di View BU |
| PB21 | Buat QR Manual Book dengan preset BU berlogo | Logo BU tercetak; tidak ada pemilih logo |
| PB22 | Preset BU tanpa logo pada QR lama berlogo | Logo lama tetap; ekspor tidak membuat versi baru |
| PB23 | Sesudah migrasi, buka BU yang preset QR-nya berlogo | Logo BU sudah terisi; konfigurasi QR tetap "sudah terbaru" tanpa disimpan ulang |
| PB24 | Catat serial berform dengan foto, buka fotonya lalu cetak PDF | Cap tanpa nama, terbaca di kertas, QR membuka halaman publik hasil QC |
| PB25 | Ubah Tipe serial lewat Ubah data, lalu "Perbarui cap foto" (akun manage) | Foto lama tetap tampil sampai cap baru siap; cap dan PDF memuat Tipe baru serta BU dan lokasi serial saat ini; buka foto: tombol "Sampai <waktu>" menampilkan foto lama |
| PB26 | "Perbarui cap foto" pada foto lama (dicap sebelum 2026-12-26) | Cap lama terpotong rapi, tidak bertumpuk, isi foto utuh |

## Izin pencatat dan mencatat ulang serial (2027-01-01)

Spek: `docs/superpowers/specs/2027-01-01-serial-pencatat-dan-catat-ulang-design.md`. Siapkan akun A (`serial: edit` di BU X), akun B (`serial: edit` di BU Y saja), dan tiga BU. Skenario pencatat lintas akun dan draft bersama ada di `e2e-checklist-desktop.md`.

| # | Langkah | Hasil yang diharapkan |
|---|---|---|
| PC1 | Hapus satu serial yang punya laporan tertutup dan foto, lalu catat lagi (Catat Baru) sebagai akun tanpa `serial: manage` | Catatan lama hidup dengan riwayat, laporan, foto, dan hasil QC; kejadian menyebut kapan dihapus |
| PC2 | Serial Lolos di BU X dicatat di BU Y dengan hasil Tidak lolos | Serial pindah ke Y; laporan dibuka bernomor BU Y; BU X masih dapat membaca riwayat |
| PC2b | Serial Rusak (laporan tertutup) di BU X dicatat di BU Y dengan hasil Tidak lolos, lalu dikeluarkan dari laporan itu | Status kembali Rusak, tetap di BU Y; laporan lama di BU X tetap tertutup |
| PC3 | Serial berlaporan aktif dicatat di BU lain (Catat Baru dan Cek Ulang) | Ditolak, BU tidak berubah |
| PC4 | Impor tiga berkas berisi serial yang sama: BU X 5 Januari, BU Y 10 Maret, BU Z 2 Februari, dalam urutan acak | BU saat ini Y; riwayat memuat X, Z, Y menurut tanggal; "Pernah di" lengkap |
| PC5 | Impor ulang salah satu berkas | Semua "Dilewati" (sudah tercatat); tidak ada kejadian atau stok ganda |
| PC6 | Impor berkas BU lain bertanggal sama dengan kejadian terakhir | Halaman meminta memilih BU (semua sekaligus, bisa diubah per serial); mulai tertahan sampai dipilih |
| PC6b | Impor Tipe wajib foto, Tipe ber-Form QC, dan Tipe dua nomor tanpa SN 2 | Dua Tipe pertama tersimpan tanpa foto dan form; baris dua nomor meminta SN 2 diisi di halaman impor sebelum ikut disimpan |
| PC6c | Catat serial 10 November di BU X, koreksi tanggal ujinya ke 1 November, lalu impor berkas BU Y bertanggal 5 November | Serial pindah ke BU Y; mengimpor ulang berkas BU X 10 November dilewati |
| PC7 | Di peramban: isi draft sebagai A, keluar, masuk sebagai B, keluar, masuk lagi sebagai A | B tidak melihat draft A; A mendapat draftnya utuh |
| PC8 | Sunting draft lalu langsung tutup tab, buka lagi | Suntingan terakhir ada |
| PC9 | Buka halaman laporan publik untuk serial yang disimpan orang lain dari pencatat | Tidak ada nama penyimpan |
| PC10 | Impor: di Langkah 1 ubah satu sel, tempel beberapa sel dari Excel, ganti peran kolom di header, lalu pindah ke Langkah 2 dan kembali | Hasil memakai nilai baru; berkas asli tidak berubah; edit bertahan; ganti berkas meminta konfirmasi |
| PC11 | Impor: nyalakan "Hanya bermasalah", lalu tempel beberapa sel | Hanya baris yang terlihat yang berubah |
| PC12 | Impor di ponsel nyata: sentuh sel, edit, geser tabel, pilih peran kolom, Abaikan satu baris | Edit tersimpan, halaman tidak ikut tergeser ke samping, tombol dapat ditekan |
| PC13 | Impor di aplikasi desktop (`app://`) | Tabel tampil dan dapat diedit tanpa galat CSP |
| PC14 | Impor berkas 10.000 baris | Tabel tetap bisa digulir; Lanjut dan Simpan selesai; Hasil per serial memuat 100 per kali |
| PC15 | Impor: putus koneksi di tengah Simpan, sambungkan lagi, tekan "Coba lagi" | Tidak ada kejadian atau stok ganda; ringkasan memisahkan tersimpan, diabaikan, ditolak, dilewati, belum terkirim |
| PC16 | Impor tipe belum ada, beda penulisan, dan ada di dua Merk | Simpan ditahan sampai dipilih, dibuat, atau diabaikan; "Samakan nama" meminta konfirmasi |

## OCR Scan di ponsel tersambung ke komputer, Gerbang 1 (2027-01-02; BELUM diuji)

Spek: `docs/superpowers/specs/2027-01-01-country-lock-ocr-stiker-design.md` §3, §6, §10. Jalankan di Android (Chrome) **dan** iPhone (Safari) lewat HTTPS, dengan akun berizin `countrylock: view`. Komputer: desktop berjembatan 33, sudah masuk, halaman Country Lock terbuka, saklar OCR Scan menyala. Catat model ponsel, perkiraan lama baca (stopwatch bila ragu), ukuran bingkai, dan milidetik per bingkai yang tampil di bawah kamera. OS1-OS6 memakai komputer dengan akun yang sama.

| # | Langkah | Hasil yang diharapkan |
|---|---|---|
| OS1 | Menu > Operasional > OCR Scan, pilih komputer, Mulai scan, izinkan kamera | Terhubung; model termuat dengan persen, lalu kamera belakang tampil; komputer beralih ke sumber Ponsel dan menulis "sedang membaca" |
| OS2 | Jauhkan dari teks, lalu arahkan ke satu stiker yang jelas | Baris "OCR ponsel" masuk antrean di ponsel dan komputer dalam **5 detik** atau kurang; username dan password sama dengan stiker |
| OS3 | Hapus baris hasil dari antrean, lalu ulangi OS2 sepuluh kali dengan beberapa stiker dan pencahayaan | Catat berapa yang lulus 5 detik dan berapa yang salah baca |
| OS4 | Pilih Merk di komputer; stiker dengan label selain `User`/`Password`; atur "Format label" di ponsel | Format tersimpan di komputer untuk Merk itu; hasil terbaca |
| OS5 | Tombol kembali ponsel saat kamera terbuka | Kamera mati, kembali ke antrean bersama |
| OS6 | Muat ulang halaman ponsel | Tersambung lagi sendiri dan antrean dari komputer tampil utuh |
| OS7 | Akun ponsel beda: di komputer tekan Kode QR, di ponsel "Scan QR di layar komputer" | Terhubung; dialog QR di komputer menutup |
| OS8 | Ponsel belum masuk: buka QR dengan kamera bawaan, masuk dengan Google | Kembali ke `/ocr-scan` dan terhubung |
| OS9 | Pakai QR yang sudah dipakai atau lewat 2 menit | "Kode habis, scan QR lagi." |
| OS10 | Ponsel kedua menyambung ke komputer yang sama, saat kamera ponsel pertama terbuka | Yang pertama: kamera tertutup, "Diambil alih ponsel lain", ada "Sambungkan lagi" |
| OS11 | Komputer tekan Putuskan | Ponsel diberi tahu dan lupa komputer itu, juga pada akun yang sama |
| OS11b | Kunci layar ponsel (akun sama), komputer tekan Putuskan, lalu buka kunci ponsel | Ponsel tidak tersambung diam-diam: "Komputer memutus sambungan" dan kembali ke daftar |
| OS12 | Restart server dengan ponsel beda akun tersambung; ulangi sesudah Putuskan | Sebelum Putuskan tersambung lagi sendiri; sesudah Putuskan tidak tersambung tanpa QR baru |
| OS13 | Muat ulang halaman Country Lock di komputer (tersambung lagi dalam 10 detik) | Ponsel tetap "Terhubung" dan menerima antrean baru; perintah yang dikirim di sela itu dikirim ulang |
| OS13b | Tutup aplikasi komputer lebih dari 10 detik, lalu buka lagi | Ponsel "Menyambungkan lagi", lalu "Komputer offline atau sambungan sudah diputus..."; tersambung lagi sendiri saat komputer kembali |
| OS14 | Saat kamera ponsel terbuka, pilih Kamera komputer di desktop; lalu di ponsel "Ambil alih" | Kamera ponsel tertutup dengan "Kamera komputer sedang dipakai"; Ambil alih mengembalikan sumber ke Ponsel |
| OS15 | Matikan jaringan ponsel, ketik satu kredensial yang huruf-hurufnya mirip (mis. berisi 0/O), nyalakan lagi | "Mengirim", lalu masuk sekali saja; baris tidak mendapat percobaan huruf mirip |
| OS16 | Ubah dan hapus baris dari ponsel, termasuk baris yang sedang dipakai inject | Antrean sama di kedua sisi; baris yang sedang dipakai tidak berubah (catat pesan yang tampil) |
| OS17 | Cabut izin `countrylock` akun ponsel saat terhubung | Perintah ditolak; dalam sekitar 5 menit aliran ditutup dan ponsel menulis "Tidak diizinkan" |
| OS18 | Antrean lebih dari 100 baris | Ponsel menulis "N baris lain hanya di komputer" |
| OS19 | Keluar akun di ponsel yang tersambung, masuk dengan akun lain, buka `/ocr-scan` | Daftar komputer tampil; komputer akun lama tidak diingat |
| OS19b | Biarkan sesi ponsel habis (tanpa keluar), masuk dengan akun lain, buka `/ocr-scan` | Komputer akun lama tidak tampil; daftar komputer akun baru |
| OS20 | Satu akun: buka komputer ke-4, lalu ponsel ke-6 | Keduanya tidak tersambung dan menulis "Akun ini sudah dipakai di 3 komputer" / "5 ponsel"; yang sudah tersambung tidak terganggu |
| OS21 | Matikan paksa jaringan satu dari 3 komputer, segera sambungkan komputer ke-4 | Catat berapa lama sampai komputer ke-4 diterima (aliran mati masih dihitung sampai server mengetahuinya) |
