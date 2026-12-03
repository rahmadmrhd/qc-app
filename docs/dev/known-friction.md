# Hambatan developer yang belum diselesaikan

Daftar jujur hal yang masih menyulitkan, per 2026-12-03. Nomor baris dapat bergeser. Hapus butir begitu diperbaiki, dan
periksa ulang ke kode sebelum mengerjakannya.

Ukuran perkiraan: **K** (kecil, beberapa jam), **S** (sedang, 1-3 hari), **B** (besar, lebih dari itu).

## Menunggu keputusan pemilik

Butir di bawah sudah diperiksa ke kode, tetapi sengaja belum dikerjakan karena mengubah perilaku, hak, atau aturan
proyek. "Usul" bukan keputusan.

### Login desktop dev tanpa akun terdaftar tidak memberi tahu aplikasi

- **Dampak:** bila akun `DEV_LOGIN_EMAIL` belum ada, `/auth/desktop/start` menjawab 404 JSON di peramban
  (`devUserMissing` di `server/src/modules/auth/routes.ts`) tanpa mengalihkan ke callback loopback, jadi aplikasi desktop
  tetap menunggu.
- **Jalan memutar:** `bun run db:seed`, lalu tekan tombol masuk lagi.
- **Usul:** kirim `error=NOT_WHITELISTED` ke callback loopback, seperti login Google yang akunnya tak terdaftar.
- **Ukuran:** K.

### Akun lokal ber-host `%` dengan kata sandi yang tertulis di repositori

- **Dampak:** `deploy/mariadb/local-init.sql` membuat `'qc_dev'@'%'` dan `'qc_test'@'%'`. Pada MariaDB yang dipasang
  sendiri dan mendengarkan di luar loopback, komputer lain di jaringan yang sama dapat login bila firewall mengizinkan.
  Saat ini `db:provision` dan `qc doctor` hanya memperingatkan. Jalur Docker hanya membuka port ke `127.0.0.1`.
- **Jalan memutar:** pasang `bind-address=127.0.0.1` ([getting-started.md](getting-started.md#jalur-b-mariadb-118-sendiri-tanpa-docker)).
- **Usul:** untuk jalur tanpa Docker buat akun ber-host `localhost`/`127.0.0.1`, atau `db:provision` menolak server yang
  `bind_address`-nya bukan loopback. Pertimbangannya: spek meminta hak meniru `grants-dev.sql`.
- **Ukuran:** K.

### Gerbang changelog berbeda dari aturan tertulis

- **Dampak:** `CLAUDE.md` meminta fragmen server **dan** desktop untuk perubahan `web/`; `scripts/changelog-check.ts`
  hanya menuntut yang server. Pemeriksaan "fragmen baru ada" juga tidak punya perintah lokal; ketahuan setelah PR
  dibuka.
- **Jalan memutar:** `bun run qc make:changelog both ...` untuk perubahan `web/` atau `shared/`; cek `git status`.
- **Usul:** samakan skrip dengan aturan (atau sebaliknya), dan tambah perintah lokal.
- **Ukuran:** K.

### Tidak ada `.gitattributes`

- **Dampak:** akhiran baris bergantung pada `core.autocrlf` tiap mesin. Di Windows dengan `core.autocrlf=true`, berkas
  menjadi CRLF sehingga Biome dan tes yang membaca sumber gagal. CI Windows mematikannya secara manual.
- **Jalan memutar:** clone dengan `git clone -c core.autocrlf=false`
  ([troubleshooting.md](troubleshooting.md#ratusan-galat-format-setelah-clone-crlf)).
- **Usul:** tambahkan `.gitattributes` (`* text=auto eol=lf`).
- **Ukuran:** K.

### `vite --host` membuat dev-login terjangkau dari jaringan lokal

- **Dampak:** proxy Vite (`web/vite.config.ts`, bentuk string) meneruskan ke server dengan Host diganti ke alamat
  server lokal, dan koneksinya datang dari loopback tanpa `CF-Connecting-IP`. Ketiga syarat `devLoginEmailOf`
  (`server/src/modules/auth/routes.ts`) terpenuhi untuk **siapa pun** yang membuka Vite dari LAN, jadi ia bisa masuk
  sebagai `DEV_LOGIN_EMAIL` lewat `/auth/dev-login` atau `/auth/desktop/start`. Kesimpulan ini dari membaca kode kita
  dan kode Vite; belum dicoba langsung. Bawaannya aman (`vite` tanpa `--host`, server di `127.0.0.1`).
- **Jalan memutar:** jangan menjalankan Vite dengan `--host` selama `DEV_LOGIN_EMAIL` terisi; kosongkan dulu bila perlu
  menguji dari perangkat lain.
- **Usul:** tolak dev-login bila permintaan proxy berasal dari peer non-loopback (mis. proxy mengirim header peer asli
  yang diperiksa server), atau gagalkan start Vite dengan `--host` saat dev-login aktif.
- **Ukuran:** K.

### Pemicu CI selektif tidak mencakup semua dokumen yang dibaca tes

- **Dampak:** `scripts/ci-workflows.test.ts` membaca `CLAUDE.md`, `docs/desktop-release-signing.md`,
  `docs/setup-google.md`, dan `docs/e2e-checklist-desktop.md`, tetapi `DOC_EXCEPTIONS` di `scripts/ci-changes.ts` hanya
  memuat `docs/ci-cd.md`. PR yang hanya menyunting dokumen lain dapat lolos, lalu merusak PR kode berikutnya.
- **Jalan memutar:** setelah menyunting dokumen itu, jalankan `bun test scripts/ci-workflows.test.ts --timeout 60000`
  (dari Git Bash di Windows).
- **Usul:** tambahkan ketiga dokumen dan `CLAUDE.md` ke `DOC_EXCEPTIONS`.
- **Ukuran:** K.

### `verify-dist` tidak memeriksa tautan publik dashboard

- **Dampak:** `MUST_ALLOW` di `scripts/verify-dist.ts` memeriksa `/laporan/`, belum `/dashboard-publik/`. Hasil build yang
  denylist service worker-nya salah untuk tautan dashboard tidak tertangkap di sana (tes
  `scripts/pwa-server-paths.test.ts` menjaga sumbernya).
- **Jalan memutar:** jalankan `bun run qc guards --only pwa-server-paths`.
- **Usul:** tambahkan jalur `/dashboard-publik/...` ke `MUST_ALLOW`.
- **Ukuran:** K.

### Jenis pemilik berkas baru terbuka secara bawaan

- **Dampak:** di `readFile` (`server/src/modules/files/service.ts`, sekitar baris 218-231), pembaca yang punya hak item
  (`itemBuIds` bukan `null`) hanya diperiksa untuk berkas milik `item`; pemilik `postel` dan `serial` ditangani lebih
  dulu, sisanya lewat. Menambah nilai baru pada `FileOwnerType` (`shared/files.ts`) tanpa menambah cabang berarti
  berkasnya terbaca pembaca item. Ini belum dikonfirmasi sebagai bug pada pemilik yang ada sekarang; perlu tinjauan
  keamanan.
- **Jalan memutar:** setiap pemilik berkas baru wajib menambah cabang aksesnya sendiri sebelum cabang `itemBuIds`, plus
  tes penolakan.
- **Usul:** ubah menjadi daftar izin eksplisit per `FileOwnerType` dengan pemeriksaan tipe yang lengkap.
- **Ukuran:** K sampai S.

### `mariadb-dump` menerima host IPv6 bertanda kurung

- **Dampak:** `parseMysqlUrl` di `server/src/modules/backup/dump.ts` memakai `url.hostname` apa adanya (baris 79), lalu
  `clientArgs` membuat `--host=[::1]` (baris 99). Adaptor aplikasi membuang kurungnya (`driverHost` di
  `server/src/core/db.ts`), sedangkan bentuk `DB_HOST` selalu menghasilkan IPv6 berkurung. Cadangan, verifikasi, dan
  pemulihan dengan host IPv6 kemungkinan gagal. Belum diuji terhadap `mariadb-dump` sungguhan.
- **Jalan memutar:** pakai nama host atau IPv4 di `DATABASE_URL` dan `RESTORE_DATABASE_URL`.
- **Usul:** buang kurung di `parseMysqlUrl`, tambah tes.
- **Ukuran:** K.

### Angka dan keterangan basi di `CLAUDE.md`

- **Dampak:** bullet Country Lock sudah menyebut potret kontrak 253 rute (sesuai kode), tetapi bagian lain masih
  menyebut 203, 231, dan 197,
  `BRIDGE_VERSION` "saat ini 10" (nyata: 11, `countrylock/src/bridge-channels.ts`), dan di bagian "Perintah" menyebut
  tiap berkas tes server memakai skema sementara sendiri (nyata: satu skema per proses `bun test`).
- **Jalan memutar:** percayai kode dan keluaran perintah.
- **Usul:** betulkan keterangannya dan buang angka yang bisa dibaca dari kode.
- **Ukuran:** K.

### `make:module --no-migration` tidak bisa menunjuk tabel yang sudah ada

- **Dampak:** nama tabel yang sudah dibuat migrasi ditolak, juga bila kamu sengaja menulis migrasinya lebih dulu lewat
  `make:migration`.
- **Jalan memutar:** buat modulnya dulu, baru tulis migrasi tabelnya.
- **Usul:** bila memakai tabel yang sudah ada memang diinginkan, sediakan opsi eksplisit yang tetap menolak tabel di
  `SEED_KEPT_TABLES`.
- **Ukuran:** K.

## Dokumen

### `CLAUDE.md` sangat besar dan ditulis untuk agen

- **Dampak:** sekitar 279 KB dalam 177 baris, satu baris sampai 14.580 karakter. Sulit dibaca manusia, diff dan konflik
  merge tidak terbaca.
- **Jalan memutar:** mulai dari [README.md](README.md) di folder ini; cari di `CLAUDE.md` dengan kata kunci modul.
- **Usul:** pindahkan isi per modul ke `docs/` dan sisakan aturan inti serta tautan. Perlu keputusan pemilik, dan tes
  yang membaca `CLAUDE.md` harus ikut disesuaikan.
- **Ukuran:** B.

## Modul, izin, dan tes

### Fixture izin tersebar

- **Dampak:** peta izin lengkap ditulis ulang di banyak tes (`serialwh: 'none'` muncul 112 kali di 56 berkas `.ts`/`.tsx`).
  Menambah satu modul izin memaksa menyunting banyak berkas.
- **Jalan memutar:** di tes web baru pakai `makeMe` (`web/src/test/make-me.ts`); untuk server cukup izin yang dipakai
  lewat `seedRole`.
- **Usul:** satu pembangun peta izin "semua none" yang diturunkan dari daftar modul, lalu ganti literal lama.
- **Ukuran:** S.

### Klasifikasi izin baru mudah terlewat

- **Dampak:** modul yang tidak dicantumkan di `LOCATION_MODULES`, `SHARED_MODULES` (`shared/assignments.ts`), atau
  `BU_MODULES` (`shared/business-units.ts`) dianggap global dari penugasan "Semua lokasi". Salah klasifikasi mengubah
  makna izin tanpa galat.
- **Jalan memutar:** putuskan klasifikasinya saat menambah kunci izin; baca pesan `make:module`.
- **Usul:** daftar eksplisit untuk modul global dan tes bahwa setiap modul ada tepat di satu daftar.
- **Ukuran:** K.

### Aksi audit berawalan baru tidak terdaftar secara diam-diam

- **Dampak:** `auditTargetKind` (`shared/audit.ts`) mengembalikan kosong untuk awalan tak dikenal, dan tes server hanya
  menuntut `targetId` untuk awalan yang dikenal (atau aksi dari variabel). Akibatnya log aktivitas record baru kosong
  tanpa ada tes gagal.
- **Jalan memutar:** saat menambah aksi audit, perbarui `PREFIX_KINDS`/`ACTION_KINDS` atau `AUDIT_NON_ENTITY_ACTIONS`.
- **Usul:** tes bahwa setiap awalan aksi yang ditulis kode terdaftar di salah satunya.
- **Ukuran:** K.

### Daftar pemilik berkas ekspor tidak diikat tipe

- **Dampak:** `EXPORT_FILE_OWNERS` (`server/src/modules/jobs/sheets-export.ts`) bertipe `Record<string, string>`, jadi
  pemilik berkas baru tidak memaksa keputusan soal ekspor.
- **Jalan memutar:** periksa daftar itu setiap menambah `FileOwnerType`.
- **Usul:** tipe `Record<FileOwnerType, ... | null>`.
- **Ukuran:** K.

## Penjaga

### Kunci soft delete ber-`@n` bergeser

- **Dampak:** menyisipkan kueri yang sudah benar dapat menggeser banyak kunci dan membuat tes gagal; konflik merge di
  `soft-delete-pending.ts` mudah terjadi.
- **Jalan memutar:** `bun run qc guard:soft-delete --update` ([guards.md#soft-delete](guards.md#soft-delete)).
- **Usul:** nomor hanya dihitung di antara kueri dengan sidik yang sama.
- **Ukuran:** S.

### Entri `SOFT_DELETE_PENDING` tanpa alasan

- **Dampak:** 20 kunci utang di 7 berkas (`item`, `sticker`, `files`) tanpa alasan, pemilik, atau tenggat; developer
  baru tidak tahu apakah itu bug atau sengaja.
- **Jalan memutar:** `--explain <berkas>` untuk melihat kuerinya.
- **Usul:** selesaikan satu per satu (saring, atau pindahkan ke EXEMPT beralasan atas keputusan pemilik).
- **Ukuran:** S.

### `api:snapshot --check` lolos walau potret basi

- **Dampak:** rute baru yang belum masuk potret tidak terdeteksi oleh `qc guards`; perlindungan kompatibilitas untuk
  rute itu belum aktif.
- **Jalan memutar:** `bun run qc sync --check` sebelum membuat PR.
- **Usul:** jadikan basinya potret kegagalan penjaga.
- **Ukuran:** K.

### Kesamaan `compose.dev.yml` dengan `qc.cnf` bukan penjaga terdaftar

- **Dampak:** `scripts/cli/local-files.test.ts` menjaga flag `command:` di `deploy/compose.dev.yml` sama dengan
  `deploy/mariadb/qc.cnf`, tetapi tidak ikut `qc guards`/`check:fast` dan pesannya tidak menunjuk bagian
  [guards.md](guards.md).
- **Jalan memutar:** setelah menyunting salah satunya, jalankan `bun test scripts/cli/local-files.test.ts --timeout 60000`.
- **Usul:** daftarkan sebagai penjaga beserta bagian dokumennya.
- **Ukuran:** K.

### Pesan menyesatkan pada penjaga target panduan

- **Dampak:** `web/src/modules/guide/catalog/catalog.test.ts` hanya menghitung prop `tour`/`actionsTour`/`saveTour`
  pada komponen di `TOUR_FORWARDERS`. Meneruskannya lewat komponen lain menghasilkan pesan `data-tour="..." tidak ada di
  web/src` walau prop-nya tertulis.
- **Jalan memutar:** pasang `data-tour` langsung, atau daftarkan komponen penerus di `TOUR_FORWARDERS`.
- **Usul:** pesan yang menyebut kemungkinan penerus belum terdaftar.
- **Ukuran:** K.

## CI dan rilis

### Langkah manual di VPS tidak terdeteksi CI

- **Dampak:** perubahan `deploy/compose.yml`, `deploy/deploy.sh`, `deploy/mariadb/qc.cnf`, nginx, atau variabel `.env`
  tidak dibawa CI; lupa menyalinnya baru ketahuan saat atau setelah deploy.
- **Jalan memutar:** tulis langkah manualnya di deskripsi PR; baca `docs/ci-cd.md`.
- **Usul:** workflow memberi peringatan di PR bila berkas tersebut berubah.
- **Ukuran:** K sampai S.

## Menjalankan di mesin lokal

### `$` tanpa escape dan kutip tak tertutup di `.env` tidak terdeteksi di semua jalur

- **Dampak:** `bun run dev:server`, `bun run db:seed`, dan `bun test` yang dijalankan langsung menerima nilai yang sudah
  diubah pemuat `.env` Bun, jadi gejalanya hanya login database ditolak. Di dalam `bun test`, variabel `QC_TEST_DB_*`
  dari shell dan dari `.env.test` juga digabung per variabel, berbeda dari penilaian `qc doctor`.
- **Jalan memutar:** `bun run qc doctor`; kosongkan `QC_TEST_DB_*` di shell
  ([troubleshooting.md](troubleshooting.md#kata-sandi-di-env-berisi--atau-)).
- **Usul:** saat pengembangan, server dan preload tes ikut memeriksa berkas `.env`-nya.
- **Ukuran:** K.

### `db:reset` hanya mengenali server lain yang sedang menyala

- **Dampak:** bila `DB_PORT` di `server/.env` menunjuk MariaDB milikmu di port tak bawaan yang sedang **mati**, `db:reset`
  menerbitkan kontainer Docker di port itu, dan server milikmu bentrok saat dinyalakan lagi.
- **Jalan memutar:** `bun run qc db:reset --yes --port 3307`, atau matikan kontainernya dengan `bun run qc db:down`.
- **Usul:** pakai port berkas hanya bila kontainer `qc-local-db` pernah dibuat dengan port itu.
- **Ukuran:** K.

### Jalur Docker di Windows belum diuji ujung ke ujung

- **Dampak:** flag `command:` di `deploy/compose.dev.yml` ditambahkan agar pengaturan wajib tetap berlaku bila `qc.cnf`
  yang di-mount diabaikan, tetapi `db:up`, pembuatan ulang kontainer lama, dan hasil `qc doctor`-nya belum dicoba di mesin
  ber-Docker.
- **Jalan memutar:** percayai `bun run qc doctor` setelah `db:up`.
- **Usul:** satu kali uji di mesin Windows dengan Docker Desktop.
- **Ukuran:** K.

### Batas waktu tes `scripts/` hanya 5 detik

- **Dampak:** di Windows yang sibuk, tes pemindai atau yang memanggil proses dapat gagal karena waktu, bukan karena
  salah. Tidak ada `bunfig.toml`.
- **Jalan memutar:** `bun test ./scripts --timeout 60000`.
- **Usul:** pasang batas di `scripts/test-scripts.ts`.
- **Ukuran:** K.

### Tes yang memanggil `bash` di Windows

- **Dampak:** di PowerShell, `bash` menunjuk ke peluncur WSL, sehingga `scripts/ci-workflows.test.ts`,
  `scripts/deploy-tag-facts.test.ts`, dan `server/src/deploy-script.test.ts` dapat gagal. `jq` juga tidak bawaan.
- **Jalan memutar:** jalankan dari Git Bash.
- **Usul:** tes mencari Git Bash sendiri, atau dilewati dengan pesan jelas.
- **Ukuran:** K.

### `bun run check` lambat dan berurutan

- **Dampak:** tes server (butuh DB) berjalan sebelum web; DB mati atau satu tes server gagal membuat tes web, countrylock,
  dan desktop tidak jalan. Suite web sendiri lama (komentar di `ci.yml`: sekitar 7,6 menit sebelum dipecah). `verify-dist`
  tidak ikut `check`.
- **Jalan memutar:** `bun run qc check:fast`, lalu tes per paket ([testing.md](testing.md)).
- **Usul:** opsi "lanjut walau gagal" dengan rangkuman, atau perintah tes menurut berkas yang berubah.
- **Ukuran:** S.

## Web dan generator

### Awalan rute bertoken tersebar di banyak tempat

- **Dampak:** menambah halaman publik bertoken berarti menyunting `server/src/http/static.ts` (`CLIENT_TOKEN_PREFIXES`),
  `web/src/app/pwa/server-paths.ts`, `web/src/app/parent-chain.ts` (`SKIP_PREFIXES`), `scripts/verify-dist.ts`
  (`MUST_ALLOW`), `scripts/pwa-server-paths.test.ts`, dan `deploy/nginx/qc.conf.example` (penyamaran token di log; manual
  di VPS).
- **Jalan memutar:** ikuti daftar di atas.
- **Usul:** satu konstanta bersama di `shared/`.
- **Ukuran:** K sampai S.

### `navigation.test.ts` mematok isi menu

- **Dampak:** `web/src/app/navigation.test.ts` menyematkan label grup dan id induk; butir menu baru dapat membuat tes
  gagal walau benar, dan generator tidak menyuntingnya.
- **Jalan memutar:** perbarui harapan tes secara manual.
- **Usul:** uji aturannya, bukan daftar utuh.
- **Ukuran:** K.

### `make:page` tidak selalu menemukan izin

- **Dampak:** izin dibaca dari `requirePermission(context.queryClient, '<kunci>', ...)` di
  `web/src/routes/_app/<modul>/index.tsx`. Untuk modul yang rutenya berbentuk lain (mis. `dashboard`, `handover`,
  `serial`, `sticker`) atau tanpa `index.tsx` di tingkat atas (`access`, `countrylock`), deteksinya gagal.
- **Jalan memutar:** berikan `--permission <kunci>`.
- **Usul:** baca dari `app/navigation.ts` atau berkas rute lain.
- **Ukuran:** K.

### `make:route` belum mendukung semua bentuk

- **Dampak:** modul berizin per lokasi, id tiga bagian (`access.users.list`), dan parameter jalur selain `{id}` harus
  ditulis manual.
- **Jalan memutar:** salin rute serupa; ikuti `docs/adding-a-module.md`.
- **Usul:** dukung bertahap, mulai dari izin per lokasi.
- **Ukuran:** S.

### Bentuk jamak generator berbahasa Inggris

- **Dampak:** `make:module gudang` menghasilkan `gudangs`.
- **Jalan memutar:** selalu isi `--plural`.
- **Usul:** bawaan jamak = nama itu sendiri untuk nama non-Inggris, atau wajibkan `--plural`.
- **Ukuran:** K.

## Sudah membaik, tinggal sisanya

- **Meta rute web:** daftar yang harus diisi kini dua, `ROUTE_KINDS` dan `LOCATION_AWARE`, dengan pesan yang mencetak
  baris yang kurang. Halaman non-CRUD masih perlu dicatat terpisah di `ROUTE_EXCEPTIONS` (`scripts/page-frame.test.ts`).
- **Nomor migrasi bentrok:** selesai dengan stempel waktu; cabang lama yang membawa `0052_*.sql` harus mengganti nama.
- **Perawatan daftar soft delete:** ada `qc guard:soft-delete`; masalah nomor bergeser dan utang PENDING tetap ada
  (di atas).
- **Cakupan `qc guards` dan pesan penjaga:** tes web log aktivitas dan pemeriksaan pohon rute sudah ikut, dan penjaga
  terdaftar menunjuk bagiannya di [guards.md](guards.md). Pemeriksaan fragmen changelog masih hanya di CI (di atas).
