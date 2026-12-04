# Perkakas developer: DB lokal, CLI `qc`, dan dokumentasi pengembangan

Tanggal: 2026-12-03. Disetujui pemilik produk (lewat percakapan) pada tanggal yang sama.

## Latar dan tujuan
Developer baru tidak dapat menjalankan proyek karena `bun run db:tunnel` memakai alias SSH `rhd_vps_ipv4` milik
pemilik. Tujuan: (1) developer baru bisa jalan penuh dengan DB di mesinnya sendiri, (2) ada CLI scaffolding gaya
`php artisan` untuk modul, migrasi, rute, halaman, dan changelog, (3) ada dokumentasi pengembangan yang lengkap.

## Non-tujuan
Tidak mengubah CI/CD, deploy, skema, atau perilaku aplikasi. Alur tunnel pemilik tetap berjalan (opsional).
Tidak menambah dependensi runtime baru.

## Pendekatan
1. **DB lokal = Docker, mengikuti resep CI** (`.github/actions/mariadb`): MariaDB 11.8 + `deploy/mariadb/qc.cnf`
   (kolasi `utf8mb4_nopad_bin`, `sql_mode` ketat) lewat `deploy/compose.dev.yml`. Pengguna `qc_dev` (skema `qc_dev`)
   dan `qc_test` (pola `qc_test_%`) meniru `deploy/mariadb/grants-dev.sql` agar hak sama dengan VPS dev. Pilihan lain
   (MariaDB 11.8 sendiri tanpa Docker) didokumentasikan dengan syarat kolasi, `sql_mode`, dan hak `CREATE`.
   Alternatif yang ditolak: SQLite/MariaDB in-memory (kolasi dan perilaku berbeda dari produksi) dan DB bersama di VPS
   (menambah beban dan rahasia yang harus dibagikan).
2. **CLI `bun run qc <perintah>`** di `scripts/cli/` (tanpa dependensi baru, dengan tes `bun:test`):
   `list`, `doctor`, `env:init`, `db:up|down|reset|status`, `make:migration`, `make:module`, `make:route`,
   `make:page`, `make:component`, `make:changelog`. Generator hanya membuat berkas baru, menolak menimpa, punya
   `--dry-run`, dan menyisipkan ke berkas yang ada hanya pada titik sambung yang aman (selain itu mencetak langkah
   manual).
3. **Dokumentasi** `docs/dev/` (Bahasa Indonesia): indeks, mulai cepat, arsitektur, alur kerja, panduan CLI, DB dan
   migrasi, testing, konvensi, pemecahan masalah. `README.md` dan `docs/dev-server.md` diperbarui; `CLAUDE.md` hanya
   mendapat satu baris pointer.

## Tambahan keputusan pemilik produk (2026-12-03, setelah persetujuan awal)
Keempat butir ini menggantikan bagian di atas yang bertentangan (non-tujuan "tidak mengubah perilaku aplikasi" kini
dikecualikan untuk butir 2 dan 4, atas permintaan pemilik).
1. **Opsi pengembangan tanpa Docker.** Selain Docker, developer dapat memakai MariaDB 11.8 yang dipasang sendiri.
   CLI menyediakan `qc db:provision` (membuat skema `qc_dev`, pengguna `qc_dev` dan `qc_test` dengan hak seperti
   `deploy/mariadb/local-init.sql`, lewat akun admin DB yang diberikan developer) dan `doctor` memeriksa syaratnya
   (versi, kolasi, `sql_mode`).
2. **Nama berkas migrasi berbasis waktu pembuatan**, seperti Laravel, agar tidak bentrok saat banyak orang membuat
   migrasi bersamaan. Berkas lama `NNNN_nama.sql` tidak diganti nama (nama sudah tercatat di `schema_migrations`);
   migrasi baru memakai `YYYYMMDDHHMMSS_nama.sql` (UTC, 14 digit rapat). Migrator, pemeriksa `migration-contract`,
   pagar downgrade skema, dan perkakas yang membaca nama migrasi disesuaikan.
3. **CLI untuk membuka aplikasi desktop (Electron) yang terhubung ke server lokal** (`qc desktop:dev`).
4. **Konfigurasi DB dalam variabel terpisah, bukan URL**, gaya Laravel: `DB_HOST`, `DB_PORT`, `DB_DATABASE`,
   `DB_USERNAME`, `DB_PASSWORD`; untuk tes `QC_TEST_DB_HOST`, `QC_TEST_DB_PORT`, `QC_TEST_DB_USERNAME`,
   `QC_TEST_DB_PASSWORD`. `DATABASE_URL` / `QC_TEST_DB_URL` tetap didukung (produksi, compose, dan CI memakainya);
   bila bentuk URL dan bentuk terpisah sama-sama diisi, konfigurasi ditolak dengan pesan yang jelas.

5. **Login desktop lewat "masuk sebagai pengguna dev" (disetujui pemilik 2026-12-03, perubahan perilaku server).**
   Aplikasi desktop memakai login Bearer (PKCE + peramban + Google), sedangkan `/auth/dev-login` hanya menerbitkan
   cookie sesi web, jadi desktop lokal tidak dapat login tanpa OAuth client Google sungguhan. Keputusan: pada
   `/auth/desktop/start`, bila kondisi yang SAMA PERSIS dengan `/auth/dev-login` terpenuhi (`DEV_LOGIN_EMAIL` terisi,
   host permintaan lokal, peer TCP loopback tanpa `CF-Connecting-IP`, akun terdaftar dan aktif), langkah Google
   dilewati dan kode login desktop langsung diterbitkan lalu dialihkan ke callback loopback. Validasi `challenge`,
   `state`, dan `port` tetap berlaku seperti biasa. `loadConfig` sudah menolak `DEV_LOGIN_EMAIL` di produksi atau
   bila `APP_ORIGIN` bukan localhost, jadi jalur ini tidak ada di produksi/staging. Alasan: developer baru dapat
   menjalankan desktop terhadap server lokal tanpa membuat OAuth client Google. Dicatat juga di `CLAUDE.md`
   (bagian login Bearer desktop) dan `docs/dev-server.md`.
   Risiko diterima (pemilik 2026-12-03): jalur ini tidak meminta interaksi pengguna, jadi halaman web jahat di
   peramban yang sama dapat memicu navigasi ke `/auth/desktop/start` dengan `challenge` dan `port` pilihannya dan kode
   untuk `DEV_LOGIN_EMAIL` terkirim ke `127.0.0.1:<port>`. Dampak tambahannya tidak berarti: penyerang jarak jauh tak
   dapat membaca redirect ke loopback atau menukar kode lintas origin (`POST /auth/desktop/token` dijaga
   `X-Requested-With` dan CORS), dan program lokal yang mendengarkan port itu sudah dapat memanggil `/auth/dev-login`
   langsung; akunnya selalu akun dev sendiri, jadi tak ada login CSRF ke akun lain. Jalur hanya hidup di mesin
   developer ber-`DEV_LOGIN_EMAIL`. Cookie `qc_desktop` tidak dipasang pada jalur ini (tak ada callback Google yang
   memakainya).

6. **Dev-login tertutup bagi perangkat lain lewat proxy Vite (disetujui pemilik 2026-12-03, perubahan perilaku
   server; melengkapi syarat pada butir 5).** Terbukti dengan percobaan: saat Vite dijalankan dengan `--host`,
   permintaan dari alamat LAN sampai ke server dengan peer loopback, `Host` lokal (`changeOrigin`), dan tanpa
   `CF-Connecting-IP`, sehingga `/auth/dev-login` dan `/auth/desktop/start` terbuka bagi siapa pun di jaringan.
   Keputusan: proxy dev (`web/src/app/dev-proxy.ts`) mencap alamat peminta asli pada header `x-qc-dev-peer`
   (`shared/dev-peer.ts`), menimpa nilai kiriman klien, pada setiap permintaan; `devLoginEmailOf` mensyaratkan, bila
   header itu ada, nilainya loopback (selain itu, termasuk `unknown` atau kosong, ditolak). Tanpa header perilaku tak
   berubah (permintaan langsung ke server sudah dibatasi peer TCP loopback). Akibat yang disengaja: dev-login juga
   ditolak bila mesin sendiri membuka Vite lewat IP LAN-nya; pakai `localhost`. Batas: penerus lain di mesin developer
   (terowongan atau proxy yang menyambung dari loopback ke Vite atau langsung ke server) tetap terlihat sebagai lokal;
   jangan membukanya selama `DEV_LOGIN_EMAIL` terisi.

7. **Hambatan kecil yang ditutup (disetujui pemilik produk 2026-12-04).** Alasan: semuanya tercatat di
   `docs/dev/known-friction.md` sebagai jebakan bagi developer baru. (a) `.gitattributes` di akar menetapkan
   `* text=auto eol=lf`, sehingga akhiran baris tidak lagi bergantung pada `core.autocrlf` tiap mesin; pengecualian
   fixture tetap di `countrylock/.gitattributes`; langkah CI yang mematikan `core.autocrlf` dipertahankan.
   (b) `scripts/test-scripts.ts` memberi batas 60 detik per tes, sama dengan `qc guards`. (c) `scripts/verify-dist.ts`
   memeriksa bahwa denylist service worker hasil build membiarkan `/dashboard-publik/<token>`. (d) Keterangan basi di
   `CLAUDE.md` dibetulkan dan angka jumlah rute potret dibuang (baca dari kode).

## Batasan verifikasi
Mesin pengembangan agen tidak punya Docker dan tidak punya akses DB, jadi `db:*` dan tes server tidak dapat dijalankan
di sini. Yang diverifikasi: typecheck, Biome, tes skrip, penjaga yang ada (`page-frame`, `route-meta-coverage`,
`soft-delete-guard`, dll.) terhadap modul contoh yang dibangkitkan lalu dihapus.
