# Pengembangan lokal server (Bun + MariaDB)

Server (Bun/Hono, :8788) dan Vite (:3000) berjalan di komputer sendiri. Vite meneruskan `/api`, `/auth`, dan `/sync` ke server. Basisdatanya MariaDB 11.8 di mesin sendiri; terowongan SSH ke VPS hanya jalur khusus pemilik. Developer baru sebaiknya mulai dari [dev/getting-started.md](dev/getting-started.md); dokumen ini merinci konfigurasi server, login dev, dan desktop.

## Cepat mulai

Sama di PowerShell dan bash, dari akar repo:

```powershell
bun install
bun run qc env:init     # server/.env + server/.env.test untuk DB Docker (port 3307)
bun run qc db:up        # menyalakan MariaDB lokal dan menunggu siap
bun run qc doctor       # memeriksa kesiapan mesin
bun run db:seed         # migrasi + data contoh (lihat peringatan di bawah)
bun run dev             # server (:8788) dan Vite (:3000) bersamaan
```

Buka `http://localhost:3000`, pada halaman login tekan **Masuk sebagai pengguna dev**. Dua terminal terpisah juga bisa: `bun run dev:server` dan `bun run dev:web`. Port server lain: isi `PORT` di `server/.env` dan set `SERVER_DEV_URL` untuk Vite.

## Tiga jalur basis data

| Jalur | Port bawaan | Siapkan konfigurasi | Siapkan DB |
|---|---|---|---|
| A. Docker (`deploy/compose.dev.yml`) | 3307 | `bun run qc env:init` | `bun run qc db:up` |
| B. MariaDB 11.8 sendiri, tanpa Docker | 3306 | `bun run qc env:init --native` | `bun run qc db:provision` (sekali) |
| C. Khusus pemilik: DB dev di VPS | 33063 | `bun run qc env:init --tunnel`, lalu ganti penanda `GANTI` dengan kata sandi asli | `bun run db:tunnel` di terminal lain, biarkan terbuka |

`env:init` tidak menimpa berkas yang sudah ada kecuali diberi `--force` (berkas lama disalin ke `.bak`). `--port N` mengganti port, `--email` mengganti email dev, `--dry-run` hanya menampilkan rencananya.

### A. Docker

- `bun run qc db:status` menampilkan status kontainer dan menguji koneksi dari `server/.env`.
- `bun run qc db:down` mematikan (data tetap ada); `bun run qc db:down --volumes` ikut menghapus data.
- `bun run qc db:reset --yes` menghapus data lalu membuat DB dari nol. Tanpa `--port` ia memakai `QC_LOCAL_DB_PORT`, lalu `DB_PORT` di `server/.env` (host loopback, bukan 3306 atau 33063), lalu 3307.
- Skema dan akun dibuat `deploy/mariadb/local-init.sql`, yang hanya berjalan saat volume baru dibuat. Setelah mengubahnya, jalankan `db:reset --yes`.
- Port lain: `bun run qc db:up --port N` (atau variabel `QC_LOCAL_DB_PORT`), lalu samakan `DB_PORT` dan `QC_TEST_DB_PORT` (mis. `bun run qc env:init --force --port N`).

### B. MariaDB sendiri

Pasang MariaDB 11.8 dan terapkan pengaturan `deploy/mariadb/qc.cnf` (kolasi dan `sql_mode` harus sama dengan CI dan VPS; `qc doctor` memeriksanya). Tambahkan juga `bind-address=127.0.0.1` di bagian `[mysqld]` (tidak ada di `qc.cnf`): akun yang dibuat berlaku dari alamat mana pun dengan kata sandi yang tertulis di repositori, dan pemasang MariaDB di Windows umumnya mendengarkan di semua antarmuka. `db:provision` dan `qc doctor` memperingatkan bila server mendengarkan di luar loopback. `db:provision` membuat skema `qc_dev` serta akun `qc_dev` dan `qc_test`, lalu memverifikasinya. Ia aman diulang. Kata sandi admin tidak diterima lewat argumen: jawab prompt, atau isi variabel `QC_DB_ADMIN_PASSWORD`.

```powershell
$env:QC_DB_ADMIN_PASSWORD = '<kata sandi admin>'
bun run qc db:provision
Remove-Item Env:QC_DB_ADMIN_PASSWORD
```

```bash
QC_DB_ADMIN_PASSWORD='<kata sandi admin>' bun run qc db:provision
```

Opsi lain: `--host`, `--port`, `--admin-user` (bawaan `root`), `--dry-run`, dan `--allow-remote` (tanpa itu host selain loopback ditolak). Di Linux dengan akun root ber-`unix_socket`, jalankan langsung `sudo mariadb < deploy/mariadb/local-init.sql`.

### C. Terowongan (pemilik)

`bun run db:tunnel` membuka SSH ke MariaDB dev di VPS pada `127.0.0.1:33063`. Hak akun di sana tercatat di `deploy/mariadb/grants-dev.sql`.

## Konfigurasi (`server/.env`)

Berkas ini tidak masuk git. `server/.env.example` adalah contoh yang tidak memuat rahasia nyata.

### Basis data

Tulis satu bentuk saja:

- Terpisah (dipakai pengembangan): `DB_HOST`, `DB_PORT` (bawaan 3306), `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` (boleh kosong).
- Satu URL (dipakai kontainer/produksi): `DATABASE_URL=mysql://pengguna:kata-sandi@host:port/skema`, karakter khusus pada kata sandi di-URL-encode.

Aturannya:

- Mengisi `DATABASE_URL` bersama salah satu `DB_*` ditolak.
- Variabel yang diset di shell menang atas isi berkas. Bila server menunjuk DB yang tak diharapkan, periksa variabel shell (`qc doctor` memberi tahu).
- Kata sandi yang memuat `#` ditulis dengan kutip tunggal: `DB_PASSWORD='contoh#sandi'`.
- Tanda `$` wajib ditulis `\$` (atau hindari): pemuat `.env` Bun mengganti `$NAMA` dengan isi variabel lain, juga di dalam kutip tunggal. Contoh: `DB_PASSWORD='contoh\$sandi'`. `bun run dev`, `qc doctor`, dan `qc db:status` menolak variabel DB yang lupa di-escape; `bun run dev:server` dan `bun run db:seed` tidak bisa mendeteksinya.

Tes memakai `server/.env.test`: `QC_TEST_DB_HOST`, `QC_TEST_DB_PORT`, `QC_TEST_DB_USERNAME`, `QC_TEST_DB_PASSWORD` (tanpa nama database), atau `QC_TEST_DB_URL` (berakhiran `/`, dipakai CI). Aturan campur yang sama berlaku; urutan menang antara shell dan berkas dijelaskan di [dev/database-and-migrations.md](dev/database-and-migrations.md#konfigurasi-koneksi).

### Variabel lain

Wajib: `SESSION_SECRET` (minimal 16 karakter), `OAUTH_CLIENT_ID`, `OAUTH_CLIENT_SECRET`, `ADMIN_EMAIL`. Untuk login dev, nilai OAuth palsu sudah cukup.

Opsional: Google langsung (`GOOGLE_SA_KEY_FILE`, `GOOGLE_ROOT_FOLDER_ID`, `GOOGLE_SPREADSHEET_ID`, `ATTACHMENTS_FOLDER_ID`, `QR_FOLDER_ID`, `QR_DOC_FOLDER_ID`, `BACKUP_FOLDER_ID`, `ALLOWED_FOLDER_IDS`; wajib hanya bila `NODE_ENV=production`: `GOOGLE_SA_KEY_FILE` dan `GOOGLE_ROOT_FOLDER_ID`; rincian [setup-google.md](setup-google.md)), `APP_ORIGIN` (wajib https di produksi), `DEV_LOGIN_EMAIL` (hanya dev), `PORT` (8788), `HOST` (127.0.0.1), `TRUSTED_PROXY` (daftar CIDR dipisah koma, bawaan `127.0.0.1/32,::1/128`; peer di luar daftar tidak dipercaya header `CF-Connecting-IP`-nya), `DB_POOL_SIZE` (8), `STATIC_DIR` (`server/dist`). Daftar lengkap beserta penjelasannya ada di `server/.env.example`.

Server menolak jalan dan menyebut semua variabel yang hilang atau tidak sah, tanpa mencetak nilainya.

## Yang dilakukan tiap skrip

- `bun run dev` (`scripts/dev.ts`): memeriksa `server/.env`, konfigurasi DB, dan (bila host DB loopback) apakah port-nya menjawab; bila tidak, ia mencetak pilihan `db:up`, `db:provision`, atau `db:tunnel`. Setelah itu menjalankan `dev:server` dan Vite.
- `bun run dev:server` (`server/src/main.ts` dengan `--watch`): memuat konfigurasi, memeriksa MariaDB, menerapkan migrasi yang belum tercatat, lalu menjalankan Hono, runner job, dan penjadwal. `SIGINT`/`SIGTERM` menutup server, runner, lalu pool koneksi.
- `bun run db:seed` (`server/scripts/seed-dev.ts`): menerapkan migrasi lalu mengosongkan dan mengisi data contoh: pengguna admin (`DEV_LOGIN_EMAIL`), `wh@dev.test`, `qc@dev.test`, serta contoh peran, lokasi, merk, item, customer, dan task serah terima. Boleh dijalankan ulang. **PERINGATAN: seed MENGOSONGKAN SEMUA tabel data di `qc_dev` kecuali `settings` dan `schema_migrations`** (termasuk serial, laporan, QR, Postel, notifikasi, push, dan `guide_progress`); jangan dijalankan bila data dev itu masih dipakai. Skrip menolak skema selain `qc_dev` dan semua argumen selain `--email=<email>`.

## Login pengembangan

`GET /auth/dev-login` aktif **hanya bila** `DEV_LOGIN_EMAIL` terisi, host permintaan `localhost`/`127.0.0.1`, **dan** peer TCP-nya loopback tanpa header `CF-Connecting-IP` (bukan lewat reverse proxy); selain itu 404. Lewat proxy Vite, peminta aslinya juga harus dari mesin ini: proxy mencap alamatnya pada header `x-qc-dev-peer`, jadi `vite --host` tidak membuka dev-login ke jaringan lokal (dan membuka Vite lewat IP LAN mesin sendiri pun ditolak; pakai `localhost`). Terowongan atau proxy lain yang menyambung dari mesin ini tetap terlihat lokal. Tombol **Masuk sebagai pengguna dev** memakai rute ini lewat proxy Vite, sehingga cookie sesi terbit di origin :3000. `loadConfig` menolak start bila `DEV_LOGIN_EMAIL` terisi dengan `NODE_ENV=production` atau `APP_ORIGIN` bukan `http://localhost`/`http://127.0.0.1`. Jangan isi variabel ini di produksi.

Email harus terdaftar dan aktif, atau sama dengan `ADMIN_EMAIL` (`env:init` mengisi keduanya sama). Bila tidak, jawabannya 404 dengan pesan `DEV_LOGIN_EMAIL belum terdaftar; jalankan bun run db:seed`.

Atribut `Secure` cookie dan origin redirect OAuth diturunkan dari `APP_ORIGIN` (bukan header Host): tanpa `Secure` hanya bila `APP_ORIGIN` adalah `http://localhost`/`http://127.0.0.1`. `APP_ORIGIN` wajib https saat `NODE_ENV=production`.

### Login desktop terhadap server lokal

Kondisi yang sama persis berlaku untuk `GET /auth/desktop/start`: aplikasi desktop yang menunjuk server lokal tidak perlu OAuth Google. Kode login langsung diterbitkan untuk `DEV_LOGIN_EMAIL` dan dialihkan ke callback loopback tanpa interaksi pengguna (risikonya setara `/auth/dev-login`, keputusan pemilik 2026-12-03). Bila akunnya belum terdaftar, peramban menampilkan pesan galat di atas dan tidak kembali ke aplikasi.

## Aplikasi desktop (`qc desktop:dev`)

Jalankan server dulu (`bun run dev` atau `bun run dev:server`), lalu di terminal lain:

```powershell
bun run qc desktop:dev
```

- Alamat server: `--server-url`, selain itu nilai di `settings.json` folder data, selain itu `http://localhost:<PORT atau 8788>`. Server harus menjawab `/api/ping`.
- Folder data bawaan: `server/data/desktop-dev` (tidak masuk git); ganti dengan `--user-data-dir`.
- UI diambil dari `server/dist`, bukan dari Vite. Web hanya dibangun bila `server/dist` belum ada; setelah mengubah web pakai `--rebuild-web`. Desktop dibangun tiap kali kecuali `--no-build`.
- `bun install` tidak mengunduh biner Electron (sekitar 100-150 MB). Pakai `--install-electron`, atau set `ELECTRON_MIRROR` / `ELECTRON_OVERRIDE_DIST_PATH`.
- Katalog Tipe offline (pilihan Tipe, BU, dan Lokasi di form inject) dan sinkron bundel Country Lock butuh `DESKTOP_CATALOG_TOKEN` minimal 32 karakter di `server/.env`; setelah mengisinya, restart server lalu jalankan ulang `desktop:dev`. Bundel harus diterbitkan dulu di server lokal: [dev/getting-started.md](dev/getting-started.md#bundel-country-lock-di-server-lokal).
- `--register-protocol` mendaftarkan `qc://` di `HKCU\Software\Classes\qc`; tidak diperlukan untuk login dev. Hapus lagi dengan `reg delete HKCU\Software\Classes\qc /f` (di Git Bash tulis `//f`).
- Setelah login, menutup jendela hanya menyembunyikan aplikasi ke tray.
- Opsi lain: `--dry-run`, `--smoke`, `--smoke-ui`. Rinciannya: `bun run qc help desktop:dev`.

Di luar Windows perintah ini memberi peringatan: hasilnya tak dijamin.

## Tes

```powershell
bun run qc check:fast                      # typecheck, Biome, penjaga; tanpa DB
bun run --cwd server test src/modules/brand  # satu berkas atau folder
bun run check                              # semuanya
```

Tes server butuh MariaDB yang hidup dan `server/.env.test`. `bun run --cwd server test` membagi berkas tes ke 3 proses `bun test` paralel (bawaan; `QC_TEST_SHARDS`, maks. 4). Tiap proses memakai satu skema sementara `qc_test_<waktu>_<acak>` yang dikloning dari templat `qc_test_template` dan dihapus saat proses selesai. Bila DB tak terjangkau, atau port terbuka tetapi `SELECT 1` tak dijawab dalam 5 detik, runner berhenti dengan petunjuk; ia tidak melewati tes. Keluaran proses yang lulus diringkas; `QC_TEST_VERBOSE=1` mencetak semuanya.

Lewat terowongan (jalur C) tes jauh lebih lambat dan dapat gagal acak saat SSH putus (`ECONNREFUSED` atau `Connection lost`). Jalankan ulang berkas yang gagal sendiri sebelum menganggapnya bug. Rincian lain: [dev/testing.md](dev/testing.md).

## Batasan

- Google (Drive/Sheets) hanya tersedia lokal bila `GOOGLE_SA_KEY_FILE` dan `GOOGLE_ROOT_FOLDER_ID` diisi di `server/.env` (kunci service account dari berkas di luar repositori; sebaiknya folder induk uji sendiri, bukan produksi). Tanpa itu, unggah berkas, ekspor, dan fitur QR yang memakai Drive gagal dengan `UNAVAILABLE` ("Google belum dikonfigurasi").
- `http://localhost:8788` melayani build web dari `server/dist` (jalankan `bun run build`); untuk pengembangan UI pakai `http://localhost:3000` (Vite, hot reload).
- Service worker (PWA) nonaktif di `bun run dev`; untuk mencoba PWA jalankan `bun run build` lalu buka `http://localhost:8788`. Logo (ikon PWA dan favicon) dibangkitkan ulang dengan `bun run scripts/make-pwa-icons.ts`, ikon desktop dengan `bun run scripts/make-desktop-icon.ts`; bentuk dan warnanya satu definisi di `make-pwa-icons.ts`.
- Uji API tanpa UI (di PowerShell tulis `curl.exe`): `curl -b cookie -H "X-Requested-With: qc" http://localhost:8788/api/v1/me`. Kabel web = REST `/api/v1`; daftar lengkap rute: `GET /api/openapi.json` (butuh sesi).
