# CLI `bun run qc`

CLI pengembangan proyek (gaya `php artisan`). Sumber kebenaran: kode di [`../../scripts/cli/`](../../scripts/cli/). Selalu bisa ditanya langsung:

```powershell
bun run qc list                   # semua perintah
bun run qc help make:module       # pemakaian, opsi, contoh satu perintah
bun run qc make:module --help     # sama
```

## Aturan umum

| Kode keluar | Arti |
|---|---|
| 0 | sukses |
| 1 | prasyarat tak terpenuhi atau pekerjaan gagal (petunjuk dicetak di bawah pesan) |
| 2 | salah pakai: perintah, argumen, atau opsi tak dikenal |

- Opsi tak dikenal ditolak. Nama perintah yang salah ketik mendapat saran.
- Galat tak terduga: set `QC_DEBUG=1` untuk melihat stack (`$env:QC_DEBUG = '1'`, bash: `QC_DEBUG=1 bun run qc ...`).
- Banyak perintah punya `--dry-run`: hanya mencetak rencana, tidak menulis apa pun.

## Daftar perintah

| Perintah | Fungsi |
|---|---|
| [`list`](#umum), [`help`](#umum) | daftar dan bantuan |
| [`doctor`](#umum) | memeriksa kesiapan mesin |
| [`env:init`](#env) | membuat `server/.env` dan `server/.env.test` |
| [`db:up`, `db:down`, `db:reset`, `db:status`, `db:provision`](#db) | database lokal |
| [`check:fast`, `guards`, `guard:soft-delete`, `sync`](#pemeriksaan) | pemeriksaan tanpa DB dan artefak terbangkit |
| [`desktop:dev`](#desktop) | membuka aplikasi desktop ke server lokal |
| [`make:module`, `make:route`, `make:page`, `make:component`, `make:migration`, `make:changelog`](#generator-make) | generator |

## Umum

### `list`, `help`

```
bun run qc list
bun run qc help [perintah]
```

### `doctor`

```
bun run qc doctor
```

Memeriksa Bun, dependensi, git, Docker (opsional), `server/.env`, koneksi dan pengaturan MariaDB, migrasi, hak akun tes, dan `server/dist`. Tanpa opsi. Satu-satunya yang ditulis ke DB adalah skema sementara `qc_test_doctor_probe` yang langsung dihapus. Kode keluar 1 bila ada `GAGAL`.

Dua pemeriksaan tambahan:

- Nilai di `server/.env` atau `server/.env.test` yang dibaca Bun lain dari yang tertulis: `$` tanpa escape, atau kutip yang tidak ditutup di barisnya sehingga baris berikutnya ikut tertelan ([database-and-migrations.md](database-and-migrations.md#konfigurasi-koneksi)). Variabel DB = `GAGAL` (dapat muncul sebagai dua baris), variabel lain = `PERINGATAN`. Variabel yang diset di shell dilewati karena menang atas berkas.
- MariaDB di host loopback yang mendengarkan di luar loopback = `PERINGATAN` (tidak diperiksa untuk port terowongan 33063 dan kontainer `qc-local-db` yang hanya dibuka ke `127.0.0.1`).

## env

### `env:init`

```
bun run qc env:init [--native | --tunnel] [--port N] [--email alamat] [--force] [--dry-run]
```

| Opsi | Keterangan |
|---|---|
| (tanpa) | mode Docker, port 3307 |
| `--native` | MariaDB dipasang sendiri, port 3306 |
| `--tunnel` | khusus pemilik, port 33063; kata sandi diisi manual (bertanda `GANTI`) |
| `--port N` | urutan: `--port`, lalu `QC_LOCAL_DB_PORT` (hanya Docker), lalu bawaan |
| `--email alamat` | `ADMIN_EMAIL` dan `DEV_LOGIN_EMAIL` (bawaan `dev@example.test`) |
| `--force` | menimpa; cadangan `.bak` (lalu `.bak1`, dst.) dibuat lebih dulu |
| `--dry-run` | hanya rencana |

```powershell
bun run qc env:init
bun run qc env:init --native
bun run qc env:init --force --port 3310
```

Perhatikan: `--force` menyusun ulang berkas dari berkas **contoh**, jadi isian tambahanmu (misalnya `GOOGLE_*` atau `SMTP_*`) harus disalin kembali dari cadangan.

## db

Perintah `db:up`, `db:down`, dan `db:reset` memakai Docker Compose (`deploy/compose.dev.yml`, proyek `qc-local`, kontainer `qc-local-db`, volume `qc-local-db-data`). Port bawaan 3307 atau variabel `QC_LOCAL_DB_PORT` (`db:reset` juga membaca `DB_PORT`, lihat tabel).

| Perintah | Pemakaian | Fungsi |
|---|---|---|
| `db:up` | `bun run qc db:up [--port N]` | menyalakan MariaDB, menunggu akun `qc_dev` bisa login; memperingatkan bila `DB_PORT` di `server/.env` berbeda |
| `db:down` | `bun run qc db:down [--volumes]` | mematikan. `--volumes` **menghapus semua data** |
| `db:reset` | `bun run qc db:reset --yes [--port N]` | **menghapus semua data** lalu membuat ulang dari nol; `--yes` wajib. Port: `--port`, lalu `QC_LOCAL_DB_PORT`, lalu `DB_PORT` yang tertulis di `server/.env` (host loopback, bukan 3306 atau 33063, dan tidak sedang dipakai server selain kontainer `qc-local-db`), lalu 3307. Port yang diambil dari berkas dicetak; port yang dilewati karena dipakai server lain diberi peringatan |
| `db:status` | `bun run qc db:status` | status kontainer (bila Docker ada) dan uji koneksi memakai `server/.env`; berlaku juga untuk MariaDB sendiri |
| `db:provision` | `bun run qc db:provision [--host 127.0.0.1] [--port 3306] [--admin-user root] [--allow-remote] [--dry-run]` | menyiapkan MariaDB 11.8 sendiri: skema `qc_dev`, akun `qc_dev` dan `qc_test`, lalu verifikasi; aman diulang. Memperingatkan bila MariaDB mendengarkan di luar loopback atau `server/.env` menunjuk port lain |

Kata sandi admin `db:provision` dibaca dari `QC_DB_ADMIN_PASSWORD` atau prompt tersembunyi. Memberikannya lewat argumen ditolak. Contoh per jalur ada di [getting-started.md](getting-started.md#3-siapkan-database).

`env:init`, `db:up`, `db:reset`, dan `db:provision` ditutup daftar "Langkah berikutnya" dengan ekor yang sama: `qc doctor`, `bun run db:seed` (**mengosongkan** tabel data `qc_dev`), lalu `bun run dev`.

## Pemeriksaan

### `check:fast`

```
bun run qc check:fast [--skip-typecheck] [--verbose] [--parallel <n>]
```

Tiga tahap: typecheck semua paket (scripts, shared, web, server, countrylock, desktop), Biome (`bun run lint`), lalu semua penjaga arsitektur. Semua langkah dijalankan sampai habis walau ada yang gagal. `--parallel` 1 sampai 16 (bawaan 3). Ini bukan pengganti `bun run check`: tes yang butuh DB dan sebagian besar tes web tidak ikut. `bun run check` butuh MariaDB tes yang menyala (`bun run qc db:up`, layanan MariaDB sendiri setelah `db:provision`, atau `bun run db:tunnel` untuk pemilik).

### `guards`

```
bun run qc guards [--only <id>]... [--list] [--verbose] [--parallel <n>]
```

Menjalankan penjaga arsitektur saja. `--list` menampilkan id dan jangkar dokumennya. Penjelasan tiap penjaga di [guards.md](guards.md). Penjaga `route-tree` selalu dijalankan lebih dulu, sebelum penjaga lain. `--only activity-wiring` menjalankan tes server dan tes web-nya. Penjaga berbasis vitest memuat konfigurasi Vite, yang membangkitkan ulang `web/src/routeTree.gen.ts` bila ada rute baru; periksa `git status`.

```powershell
bun run qc guards --list
bun run qc guards --only soft-delete
bun run qc guards --only page-frame --only raw-palette --verbose
```

### `guard:soft-delete`

Merawat penjaga soft delete: setiap `FROM`/`JOIN` ke tabel ber-soft-delete di `server/src` dan `server/scripts` harus tersaring (`deleted_at`) atau terdaftar di `server/src/core/soft-delete-pending.ts`.

```
bun run qc guard:soft-delete [--check | --explain <berkas[:baris]> | --prune
    | --update [--accept <kunci>]... | --add <berkas:baris> --reason "<alasan>" [--table <tabel>]] [--dry-run]
```

Pilih satu mode. `--dry-run` hanya untuk `--prune`, `--update`, `--add`.

| Mode | Fungsi |
|---|---|
| `--check` (bawaan) | daftar pelanggaran baru dan entri basi beserta cara memperbaikinya; kode keluar 1 bila ada |
| `--explain berkas[:baris]` | alias mana yang tersaring, mengapa dianggap tidak tersaring, cuplikan perbaikan |
| `--prune` | membuang entri basi yang aman (kueri sudah tersaring atau sudah hilang) |
| `--update` | menggeser nomor `@n` entri yang hanya bergeser (isi kueri sama persis). Kueri yang isinya berubah ditampilkan lama vs baru dan **tidak** diterima otomatis |
| `--update --accept "<berkas>#<kunci>[=<kunciBaru>]"` | menerima kueri yang berubah, setelah kamu meninjau apakah alasan lamanya masih berlaku |
| `--add berkas:baris --reason "..."` | mendaftarkan kueri yang sah tanpa penyaring ke `SOFT_DELETE_EXEMPT`; alasan minimal 30 karakter dan 5 kata, spesifik untuk kueri itu |

Urutan yang disarankan saat gagal: perbaiki kuerinya (`liveWhere`) lebih dulu; daftarkan pengecualian hanya bila kueri itu memang harus melihat data terhapus.

```powershell
bun run qc guard:soft-delete
bun run qc guard:soft-delete --explain "<berkas>:<baris>"      # pakai jalur dan baris dari pesan galat
bun run qc guard:soft-delete --prune --dry-run
```

### `sync`

```
bun run qc sync [--check] [--only snapshot|route-tree]...
```

Menyegarkan dua artefak yang ikut dikomit:

- `shared/api-contract.snapshot.json` (potret kontrak API). Hanya **penambahan** yang disegarkan otomatis; bila kontrak tak kompatibel mundur dengan potret, berkas tidak ditimpa dan masalahnya dicetak.
- `web/src/routeTree.gen.ts` (pohon rute TanStack Router), dibangkitkan lewat konfigurasi Vite tanpa menjalankan server dev.

`--check` hanya melaporkan; kode keluar 1 bila basi.

## Desktop

### `desktop:dev`

```
bun run qc desktop:dev [--server-url <url>] [--user-data-dir <folder>] [--no-build | --rebuild-web]
    [--install-electron] [--register-protocol] [--smoke] [--smoke-ui] [--dry-run]
```

| Opsi | Keterangan |
|---|---|
| `--server-url` | bawaan: `settings.json` di folder data bila ada, selain itu `http://localhost:<PORT di server/.env, bawaan 8788>`. Hanya `https://` atau `http://localhost` / `http://127.0.0.1` |
| `--user-data-dir` | folder data (token login, draft, katalog, bundel Country Lock); bawaan `server/data/desktop-dev`, relatif dari akar repo |
| `--no-build` | lewati build web dan desktop; hanya periksa hasilnya ada |
| `--rebuild-web` | bangun ulang web walau `server/dist` sudah ada |
| `--install-electron` | unduh binari Electron bila belum ada (sekitar 100-150 MB) |
| `--register-protocol` | izinkan aplikasi menulis registri `HKCU\Software\Classes\qc`; menimpa pendaftaran aplikasi terpasang. Hanya perlu untuk menguji tautan `qc://country-lock` dari web |
| `--smoke` | tanpa jendela: periksa runtime Electron (Node 24, ssh2, `node:sqlite`) |
| `--smoke-ui` | muat UI dasar di jendela tersembunyi dan cetak versi jembatan |
| `--dry-run` | hanya rencana |

Urutan kerja saat dijalankan biasa: periksa `/api/ping` server, bangun web bila perlu, cari binari Electron, bangun bundel desktop (selalu, kecuali `--no-build`), tulis `serverUrl` ke `settings.json`, jalankan Electron. Lihat [getting-started.md](getting-started.md#7-desktop-lokal-opsional).

## Generator `make:*`

Prinsipnya:

- Hanya membuat berkas **baru**; tidak pernah menimpa. Bila satu berkas tujuan sudah ada, tidak ada yang ditulis.
- Menyisipkan ke berkas yang ada hanya pada titik sambung yang cocok tepat satu kali; selain itu mencetak **langkah manual**. Penyisipan dilewati hanya bila baris utuh yang sama sudah ada. Akhiran baris berkas tujuan dipertahankan (berkas yang memuat CRLF ditulis kembali dengan CRLF).
- Semua prasyarat diperiksa sebelum menulis, tetapi penulisannya bukan transaksi. Bila gagal di tengah (mis. berkas dikunci editor atau antivirus), isi lama berkas yang disisipi dikembalikan sebisanya, dan pesan galat mendaftar berkas atau folder baru yang harus kamu hapus sendiri, yang tak bisa dikembalikan, dan yang belum ditulis.
- Hasilnya adalah **kerangka**. Baca daftar "Langkah manual" dan "Langkah berikutnya" yang dicetak; itu bagian dari pekerjaanmu.
- Biasakan `--dry-run` dulu dan mulai dari `git status` yang bersih supaya mudah dibatalkan.

### `make:module`

```
bun run qc make:module <nama> --permission <kunci> [--label "Nama Tampil"] [--plural nama] [--soft-delete]
    [--scope global|location|bu] [--no-web] [--no-server] [--no-migration] [--with-fragment] [--dry-run]
```

| Opsi | Keterangan |
|---|---|
| `--permission` | kunci izin **yang sudah ada** (`MODULES` di `shared/permissions.ts`). Boleh dilewati hanya bila nama modul sama dengan kuncinya |
| `--label` | nama tampil di menu dan teks (huruf, angka, spasi, `-`) |
| `--plural` | nama jamak untuk grup rute, tabel, jalur. Bawaan memakai aturan bahasa Inggris, jadi untuk nama Indonesia sebaiknya diisi |
| `--soft-delete` | status aktif/nonaktif, hapus dan pulihkan di server |
| `--scope` | hanya pemeriksa: ditolak bila tidak cocok dengan klasifikasi izin |
| `--no-web` / `--no-server` | hanya satu sisi |
| `--no-migration` | tanpa berkas migrasi; buat modulnya dulu, baru tulis migrasi tabelnya |
| `--with-fragment` | sekalian membuat fragmen changelog server dan desktop |

Yang dibangkitkan:

| Lapis | Berkas |
|---|---|
| Kontrak | `shared/<nama>.ts`; sisipan di `shared/contract.ts`, `shared/api.ts`, `shared/api-versions.ts` |
| Server | `server/src/modules/<namaCamel>/{repo,service,validate,routes}.ts` dan `rest.test.ts`; sisipan di `server/src/routes.ts` |
| Skema | `server/migrations/<stempel>_tabel_<jamak>.sql`; sisipan di `server/scripts/seed-data.ts` |
| Daftar tes | sisipan di `shared/api.test.ts`, `server/src/http/body.test.ts`; dengan `--soft-delete` juga `server/src/core/soft-delete.ts` dan `soft-delete-pending.ts` |
| Web | `web/src/modules/<nama>/` (queries, schemas, komponen daftar/View/form beserta tes), `web/src/routes/_app/<nama>/` (index, new, `$id`, `$id/edit`); sisipan di `web/src/app/route-meta-coverage.test.ts` dan `web/src/app/navigation.ts` (grup "Data Master") |

Rute yang dibuat: `list`, `get`, `save`; dengan `--soft-delete` juga `setStatus`, `remove`, `restore`.

Sesudah menulis, perintah menjalankan `bunx biome check --write` pada berkasnya dan `bun run api:snapshot`.

Ditolak:

| Kombinasi | Alasan |
|---|---|
| `--no-web` bersama `--no-server` | tidak ada yang dibuat |
| `--no-server` bersama `--soft-delete` atau `--no-migration` | keduanya hanya mengubah server |
| izin berlokasi tanpa `--no-web` | halaman web berlokasi belum didukung |
| izin berlokasi bersama `--soft-delete` | hak melihat data terhapus per lokasi perlu dirancang sendiri |
| nama jamak (tabel) berupa kata cadangan MariaDB, mis. `lines`, `rows`, `order` | migrasi dan kueri hasil templat akan galat; pilih `--plural` lain |
| tabel sudah dibuat migrasi mana pun (juga yang kemudian dihapus) atau terdaftar di `RESET_TABLES`/`SEED_KEPT_TABLES`; berlaku juga dengan `--no-migration` | `CREATE TABLE IF NOT EXISTS` tidak berbuat apa-apa dan modul baru memakai tabel orang lain |

Daftar kata cadangan ada di `scripts/cli/gen/tables.ts` (sebagian kata ditambahkan dari ingatan dan belum diverifikasi).

### `make:route`

```
bun run qc make:route <modul> <aksi> --verb GET|POST|PUT|PATCH|DELETE [--path /jalur] [--permission kunci]
    [--level view|edit|manage] [--status 201] [--no-web] [--dry-run]
```

- `<modul>` = folder di `server/src/modules` atau nama grup rute (mis. `stickerTypes`). Id yang dibuat `<grup>.<aksi>`.
- `--path` hanya mendukung parameter `{id}`. Bawaan `/<grup>/{id}/<aksi>` (GET dan DELETE tanpa `{id}`). Di Git Bash tulis tanpa garis miring awal (`customers/{id}/arsip`), karena `/...` diubah menjadi jalur Windows.
- `--permission` bawaan: kunci yang dipakai semua rute grup itu; bila tidak seragam, wajib diisi. `--level` bawaan `view` untuk GET, `edit` untuk lainnya.

Dibuat: `server/src/modules/<modul>/<aksi>.ts` (stub yang menjawab `INTERNAL` "belum diimplementasikan") dan `<aksi>.rest.test.ts`. Disisipi: tipe dan id kontrak di `shared/`, `shared/api.ts`, `shared/api.test.ts`, `server/src/http/body.test.ts`, `routes.ts` modul, dan `queries.ts` web (kecuali `--no-web`).

Belum didukung: rute modul berlokasi, id tiga bagian (`access.users.list`), parameter jalur selain `{id}`. Perubahan yang merusak kompatibilitas adalah id baru `<grup>.<aksi>@2` yang ditulis manual.

### `make:page`

```
bun run qc make:page <modul> <halaman> [--kind list|view|form] [--title "Judul"] [--permission <kunci>] [--dry-run]
```

Satu halaman di modul web yang **sudah ada**. `form` (bawaan): `/<modul>/<halaman>`; `list`: sama, dengan tabel; `view`: `/<modul>/<halaman>/$<halaman>Id`. Izin bawaan dibaca dari rute `index.tsx` modul itu. Membuat berkas rute dan mendaftarkan jenisnya di `route-meta-coverage.test.ts`. Halaman **tidak** masuk menu (diberi crumb); bila mau masuk menu, tambahkan di `NAV_GROUPS` (`web/src/app/navigation.ts`) dan hapus crumb-nya. Sesudahnya jalankan `bun run qc sync --only route-tree`.

### `make:component`

```
bun run qc make:component <modul> <nama> [--no-test] [--dry-run]
```

Membuat `web/src/modules/<modul>/components/<nama>.tsx` beserta tes vitest. Tanpa registrasi apa pun. Rapikan dengan `bunx biome check --write <berkas>`.

### `make:migration`

```
bun run qc make:migration <nama> [--contract] [--dry-run]
```

Membuat `server/migrations/<YYYYMMDDHHMMSS>_<nama_snake>.sql` (stempel waktu UTC). Berkas berisi aturan singkat dan `SELECT 1;` yang **wajib** diganti. `--contract` untuk migrasi yang menghapus atau mengganti nama skema (baris pertama `-- qc:contract`); selama belum berisi `DROP`/`RENAME`/`CHANGE`, `scripts/migration-contract.test.ts` sengaja gagal. Aturan lengkap di [database-and-migrations.md](database-and-migrations.md).

### `make:changelog`

```
bun run qc make:changelog <server|desktop|both> -m "tipe(area): ringkasan" [-m ...] [--slug nama] [--dry-run]
```

Menulis `<komponen>/changelog.d/<yyyymmdd>-<slug>.md` (tanggal WIB). Tipe: `feat`, `fix`, `change`, `refactor`, `perf`, `chore`, `ci`, `docs`, `test`, `build`, `style`. Satu `-m` = satu baris.

Komponen mana yang wajib (aturan proyek di `CLAUDE.md`): perubahan `web/`, `shared/`, dan `countrylock/` butuh fragmen server **dan** desktop (pakai `both`); `server/` saja cukup server; `desktop/` saja cukup desktop. Gerbang CI (`scripts/changelog-check.ts`) saat ini hanya menuntut fragmen server untuk `web/`, jadi fragmen desktop yang terlupa untuk `web/` tidak tertangkap di sana ([known-friction.md](known-friction.md#menunggu-keputusan-pemilik)).

```powershell
bun run qc make:changelog both -m "feat(vendor): modul vendor"
bun run changelog validate server
bun run changelog validate desktop
```

### Yang selalu tetap manual

- Isi sebenarnya: field, validasi, aturan bisnis, kolom migrasi, kolom tabel dan form, teks UI.
- **Kunci izin baru** (generator tidak membuat izin). Langkahnya dicetak oleh perintah; klasifikasikan di `LOCATION_MODULES`, `SHARED_MODULES` (`shared/assignments.ts`), atau `BU_MODULES` (`shared/business-units.ts`).
- Izin **ber-BU** (`item`, `serial`, ...): kerangkanya berbentuk global. Relasi BU, filter baca, dan pemeriksaan jalur tulis wajib kamu tambahkan ([../adding-a-module.md](../adding-a-module.md), "Modul ber-BU").
- Union eksplisit `Pick<RouteTable, ...>` pada `routes.ts` modul lama saat menambah rute.
- Batas muatan terburuk di `server/src/http/body.test.ts` perlu ditinjau.
- Di web: hapus/pulihkan, `ActivityLog`, filter jamak, aksi massal, panduan interaktif, ikon menu, dan harapan di `web/src/app/navigation.test.ts`.
- Tautan Log Audit per entitas (`shared/audit.ts`, `server/src/modules/activity/service.ts`).
- Fragmen changelog (kecuali `make:module --with-fragment`).
- Menjalankan tes yang butuh DB; generator tidak menjalankannya.

### Contoh alur: modul baru "vendor"

Contoh ini memakai izin `sticker` (global). Artinya **semua pemegang izin `sticker` langsung bisa memakai modul vendor**; untuk fitur sungguhan, tentukan dulu izinnya.

1. Branch baru dari `dev` ([workflow.md](workflow.md)), pastikan `git status` bersih.
2. Lihat rencananya:
   ```powershell
   bun run qc make:module vendor --permission sticker --soft-delete --label "Vendor" --plural vendors --with-fragment --dry-run
   ```
   Keluarannya (dipotong; stempel dan tanggal mengikuti saat dijalankan):
   ```
   OK (dry-run) akan dibuat: shared/vendor.ts
   OK (dry-run) akan dibuat: server/src/modules/vendor/repo.ts
   ...
   OK (dry-run) akan dibuat: server/migrations/20261203035101_tabel_vendors.sql
   OK (dry-run) akan dibuat: web/src/routes/_app/vendor/index.tsx
   ...
   OK (dry-run) akan disisipi: shared/contract.ts (2 sisipan)
   ...
   OK (dry-run) akan disisipi: web/src/app/navigation.ts

   PERINGATAN Langkah manual yang masih perlu kamu lakukan:
     ...
   21 berkas baru, 11 berkas disisipi (rencana).
   ```
3. Jalankan tanpa `--dry-run`.
4. Isi kerangkanya: DTO dan batas di `shared/vendor.ts`, `server/src/modules/vendor/`, migrasinya, lalu kolom, form, dan schema di `web/src/modules/vendor/`. Sesuaikan `web/src/app/navigation.test.ts`.
5. Perlu rute tambahan? Contoh:
   ```powershell
   bun run qc make:route vendor arsip --verb POST --level manage --dry-run
   ```
6. Segarkan artefak dan periksa tanpa DB:
   ```powershell
   bun run qc sync
   bun run qc check:fast
   ```
7. Dengan database hidup:
   ```powershell
   bun run db:seed     # PERINGATAN: mengosongkan tabel qc_dev
   bun run --cwd server test src/modules/vendor
   bun run --cwd server test src/core/soft-delete-guard.test.ts src/core/migrate.test.ts scripts/seed.test.ts
   bun run --cwd web test src/modules/vendor
   bun run dev         # coba di browser
   ```
8. Periksa fragmen changelog (`bun run changelog validate server`, `... desktop`), lalu `bun run check` sebelum commit.

Salah membuat? Karena mulai dari `git status` bersih, periksa daftar berkas yang dicetak: hapus berkas baru dan kembalikan berkas yang disisipi dengan `git restore <berkas>`. Ingat `git restore` juga membuang suntinganmu sendiri di berkas itu.

## Perintah di luar `qc`

| Perintah | Fungsi |
|---|---|
| `bun run dev`, `dev:server`, `dev:web` | server dan Vite |
| `bun run db:seed` | migrasi + data contoh (**mengosongkan** `qc_dev`) |
| `bun run db:tunnel` | terowongan SSH khusus pemilik |
| `bun run typecheck`, `lint`, `format`, `test`, `check` | pemeriksaan penuh |
| `bun run build`, `build:desktop` | build web; installer desktop (butuh kunci rilis) |
| `bun run api:snapshot [--check]` | potret kontrak API |
| `bun run changelog validate <server\|desktop>` | memeriksa fragmen |
| `bun run release:prepare ...` | persiapan rilis ([../ci-cd.md](../ci-cd.md)) |

## Menambah perintah `qc` baru

Rinci di [`../../scripts/cli/lib/README.md`](../../scripts/cli/lib/README.md).

1. Buat `scripts/cli/commands/<nama>.ts`; nama berkas = nama perintah dengan `:` diganti `-` (`make:module` menjadi `make-module.ts`).
2. Ekspor default satu objek `Command` (`lib/types.ts`): `name`, `summary` (satu baris), `usage` (diawali `bun run qc `), `options`, `examples`, `run(ctx)`.
3. `registry.ts` menemukannya otomatis. Jangan menaruh berkas bantu di `commands/` (taruh di `lib/`).
4. Semua efek samping lewat `ctx` (`ctx.fs`, `ctx.exec` tanpa shell, `ctx.db`, `ctx.now()`) supaya bisa diuji. Tulis berkas lewat `createPlan` (`lib/files.ts`), validasi nama lewat `parseName` (`lib/names.ts`).
5. Salah pakai: `throw new UsageError(pesan)`; gagal: `throw new CliError(pesan, [petunjuk])`. Jangan mencetak rahasia.
6. Tulis tes di `scripts/cli/*.test.ts` memakai `lib/testing.ts`, lalu:
   ```powershell
   bun test ./scripts/cli --timeout 60000
   bunx tsc -p tsconfig.json
   ```

Templat generator ada di `scripts/cli/templates/`; cara menguji perubahannya di [`../../scripts/cli/gen/README.md`](../../scripts/cli/gen/README.md).
