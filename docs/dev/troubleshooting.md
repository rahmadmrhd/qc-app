# Pemecahan masalah

Langkah pertama untuk hampir semua masalah lingkungan:

```powershell
bun run qc doctor
```

## Daftar isi

- Alat: [bun tidak ditemukan](#bun-tidak-ditemukan), [bash tidak ditemukan](#bash-tidak-ditemukan-atau-galat-wsl), [CRLF](#ratusan-galat-format-setelah-clone-crlf)
- Database: [tak terjangkau](#database-tak-terjangkau), [konfigurasi ditolak](#galat-konfigurasi-database), [sandi dengan # atau $](#kata-sandi-di-env-berisi--atau-), [shell menimpa .env](#variabel-di-shell-menang-atas-env), [port bentrok](#port-bentrok), [login ditolak](#login-database-ditolak), [kolasi / sql_mode](#kolasi-atau-sql_mode-salah-di-mariadb-sendiri), [hak CREATE](#akun-tes-tidak-bisa-membuat-skema), [seed menolak](#dbseed-menolak-jalan)
- Aplikasi: [login dev](#tombol-login-dev-tidak-ada-atau-authdev-login-404), [Google](#unggah-atau-ekspor-gagal-unavailable)
- Pemeriksaan: [tes timeout](#tes-timeout-di-windows), [memori](#kehabisan-memori-saat-typecheck-atau-pemeriksaan), [routeTree basi](#routetreegents-basi), [potret kontrak basi](#potret-kontrak-api-basi), [penjaga](#penjaga-arsitektur-gagal)
- [Desktop](#desktop)

## Alat

### `bun` tidak ditemukan

Penyebab: folder Bun (`~/.bun/bin`) belum ada di `PATH`.

```powershell
$env:Path = "$env:USERPROFILE\.bun\bin;$env:Path"    # sesi ini saja
bun --version
```

bash: `export PATH="$HOME/.bun/bin:$PATH"`. Untuk permanen, tambahkan folder itu ke variabel `Path` pengguna (Windows) atau `~/.bashrc`, lalu buka terminal baru.

### `bash` tidak ditemukan, atau galat WSL

Gejala: tes di `scripts/` (`ci-workflows.test.ts`, `deploy-tag-facts.test.ts`) atau `server/src/deploy-script.test.ts` gagal dengan "bash not found" atau galat WSL.

Penyebab: tes memanggil program `bash`. Dari PowerShell, `bash` bisa berarti peluncur WSL di `C:\Windows\System32`.

Langkah: pasang Git for Windows dan jalankan tes dari **terminal Git Bash**. Periksa dengan `Get-Command bash` (PowerShell) atau `which bash` (Git Bash).

### Ratusan galat format setelah clone (CRLF)

Gejala: `bun run lint` melaporkan perbedaan akhiran baris di banyak berkas, atau tes yang membaca sumber gagal.

Penyebab: salinan dibuat dengan `core.autocrlf=true` sebelum repositori punya `.gitattributes`. Setelah aturan itu masuk lewat `git pull`, berkas yang tidak berubah tetap CRLF di disk walau `git status` bersih. Clone baru tidak terkena.

Langkah: commit dulu semua perubahanmu, sebab perintah kedua **membuang perubahan yang belum dikomit** pada berkas terlacak. Berkas yang diabaikan (mis. `server/.env`) dan yang belum dilacak tidak disentuh.

```powershell
git status
```

Lanjutkan hanya bila tidak ada perubahan pada berkas terlacak, jalankan dari akar repositori:

```powershell
git rm -r -q --cached .; if ($?) { git reset -q --hard }
```

## Database

### Database tak terjangkau

Gejala: `bun run dev` berhenti dengan "MariaDB dev tidak terjangkau di <host>:<port>"; server berhenti dengan "Basis data tidak terjangkau"; tes server berhenti dengan "MariaDB tes tidak terjangkau".

Langkah, sesuai jalurmu:

| Jalur | Tindakan |
|---|---|
| Docker | nyalakan Docker Desktop, lalu `bun run qc db:up`. Lihat log: `docker logs qc-local-db` |
| MariaDB sendiri | pastikan layanannya hidup (`Get-Service *maria*`; Linux: `systemctl status mariadb`) |
| Terowongan (pemilik) | `bun run db:tunnel` di terminal lain, biarkan terbuka |

Lalu `bun run qc db:status`. Pastikan `DB_PORT` (`server/.env`) dan `QC_TEST_DB_PORT` (`server/.env.test`) sama dengan port DB.

Pesan tes "menerima koneksi tetapi tidak menjawab SELECT 1": periksa kata sandi di `server/.env.test`; pada terowongan SSH, mulai ulang terowongannya.

### Galat konfigurasi database

Konfigurasi DB punya dua bentuk, **pilih satu**:

- terpisah: `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` (tes: `QC_TEST_DB_HOST`, `QC_TEST_DB_PORT`, `QC_TEST_DB_USERNAME`, `QC_TEST_DB_PASSWORD`);
- URL: `DATABASE_URL` (tes: `QC_TEST_DB_URL`).

| Pesan | Penyebab | Langkah |
|---|---|---|
| "... tidak boleh diisi bersama ...; pilih salah satu bentuk" | URL dan variabel terpisah sama-sama terisi | kosongkan salah satu bentuk; periksa juga variabel di shell |
| "Konfigurasi DB terpisah belum lengkap: ... belum diisi" | host, pengguna, atau (aplikasi) nama skema kosong | lengkapi; port boleh kosong (3306), kata sandi boleh kosong |
| "... harus bilangan bulat 1-65535", "... hanya boleh berisi ..." | nilai tak sah | perbaiki variabel yang disebut |

Pesan hanya menyebut nama variabel, tidak pernah nilainya.

### Kata sandi di `.env` berisi `#` atau `$`

Gejala: login database ditolak padahal kata sandinya terasa benar, atau muncul pesan "... memuat `$` tanpa escape".

Penyebab:

- Tanpa kutip, `#` memulai komentar, jadi sandi terpotong.
- Pemuat `.env` Bun mengganti `$NAMA` dan `${NAMA}` dengan isi variabel lain, **juga di dalam kutip tunggal** (dicoba pada Bun 1.4.2). Misalnya `'pa$$word'` terbaca `pa$`.

Langkah:

1. `#`: pakai kutip tunggal, `DB_PASSWORD='sandi#aneh'`.
2. `$`: tulis setiap `$` sebagai `\$`, misalnya `DB_PASSWORD='sandi\$aneh'` (berlaku tanpa kutip, kutip tunggal, maupun ganda). Atau ganti kata sandi database lokalmu dengan yang tanpa `$`.
3. Bentuk URL: URL-encode karakter khusus (`#` = `%23`, `$` = `%24`).
4. Kutip: tutup di baris yang sama. `'sandi\'` tidak menutup, sehingga Bun bisa menelan baris berikutnya ("... terkena kutip yang tidak ditutup di barisnya").
5. Periksa dengan `bun run qc doctor`; ia menggagalkan variabel DB yang bermasalah di `server/.env` dan `server/.env.test`, dan memperingatkan untuk kunci lain.

Pemeriksaan awal `bun run dev` dan `qc db:status` juga menolak variabel DB yang bermasalah. `bun run dev:server`, `bun run db:seed`, dan `bun test` yang dijalankan langsung **tidak** bisa mendeteksinya: yang mereka terima sudah diganti Bun, jadi gejalanya hanya login ditolak.

### Variabel di shell menang atas `.env`

Gejala: mengubah `server/.env` tidak berpengaruh, atau konfigurasi "campur" padahal berkasnya benar. Sering terjadi bila shell masih mengekspor `DB_*` dari proyek lain (misalnya Laravel).

Aturannya:

- DB aplikasi: variabel shell menimpa berkas **per variabel**. `qc doctor` memperingatkannya.
- DB tes, dibaca CLI dan runner: bila **satu saja** `QC_TEST_DB_*` ada di shell, `server/.env.test` diabaikan seluruhnya. Proses `bun test` juga memuat `.env.test` sendiri, dengan shell tetap menang per variabel, sehingga nilai dua sumber bisa tercampur. Jadi bersihkan saja semuanya.

```powershell
Get-ChildItem Env:DB_*, Env:DATABASE_URL, Env:QC_TEST_DB_* -ErrorAction SilentlyContinue
Remove-Item Env:DB_HOST     # ulangi untuk tiap variabel yang muncul
```

bash: `env | grep -E '^(DB_|DATABASE_URL|QC_TEST_DB_)'`, lalu `unset NAMA`.

### Port bentrok

| Port | Dipakai | Cara pindah |
|---|---|---|
| 3307 | MariaDB Docker | `bun run qc env:init --force --port 3310`, lalu `bun run qc db:up --port 3310` (atau set `QC_LOCAL_DB_PORT`). `db:up` tidak membaca `DB_PORT`; `db:reset` membacanya bila `--port` dan `QC_LOCAL_DB_PORT` kosong |
| 3306 | MariaDB sendiri | ubah port di konfigurasi MariaDB, lalu samakan `DB_PORT` dan `QC_TEST_DB_PORT` |
| 33063 | terowongan pemilik | hentikan proses yang memakainya (tetap di `scripts/db-tunnel.ts`) |
| 8788 | server Bun | `PORT` di `server/.env`, dan set `SERVER_DEV_URL` untuk Vite |
| 3000 | Vite | bebaskan port itu. `APP_ORIGIN` mengarah ke `:3000`, jadi pastikan Vite benar-benar memakai port tersebut |

Mencari pemakai port:

```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen | Select-Object OwningProcess
Get-Process -Id <angka tadi>
```

bash (Linux/macOS): `lsof -i :3000`.

Memindah port server:

```powershell
# server/.env: PORT=8790
$env:SERVER_DEV_URL = 'http://localhost:8790'
bun run dev
```

`env:init --force` menyusun ulang `.env` dari berkas contoh; salin kembali isian tambahanmu dari cadangan `.bak`.

### Login database ditolak

- Docker: skrip pembuat akun hanya jalan pada volume **baru**. Bila volume lama punya kata sandi lain atau `local-init.sql` berubah: `bun run qc db:reset --yes` (**data hilang**).
- MariaDB sendiri: jalankan lagi `bun run qc db:provision` (menyetel ulang kata sandi kedua akun). Bila akun `qc_dev` tetap tak bisa login di Linux, pengguna anonim `''@'localhost'` bisa menutupinya: `DROP USER ''@'localhost';`.
- `root` ditolak lewat TCP (Linux, `unix_socket`): `sudo mariadb < deploy/mariadb/local-init.sql`.

### Kolasi atau `sql_mode` salah di MariaDB sendiri

Gejala: `qc doctor` melaporkan "Kolasi server ..., seharusnya utf8mb4_nopad_bin", `sql_mode` tidak ketat, atau skema berkolasi salah; tes berperilaku aneh soal huruf besar/kecil dan spasi.

Penyebab: isi `deploy/mariadb/qc.cnf` tidak terpakai, atau skema dibuat sebelum konfigurasi diterapkan.

Langkah:

1. Terapkan `qc.cnf` ke konfigurasi MariaDB dan restart layanannya ([getting-started.md](getting-started.md#jalur-b-mariadb-118-sendiri-tanpa-docker)). Hapus `NO_BACKSLASH_ESCAPES` dari `sql_mode`.
2. Bila skema `qc_dev` terlanjur salah, buat ulang (**data hilang**):
   ```sql
   DROP DATABASE qc_dev;
   ```
   lalu `bun run qc db:provision` dan `bun run db:seed`.
3. Bila skema templat tes `qc_test_template` dibuat dengan pengaturan lama, hapus juga (`DROP DATABASE qc_test_template;`); ia dibangun ulang saat tes berikutnya.

Pada Docker: MariaDB bisa mengabaikan `qc.cnf` yang di-mount dari Windows (berkas konfigurasi world-writable), karena itu `deploy/compose.dev.yml` juga memasang nilai wajibnya sebagai flag `command:`. Kontainer yang dibuat dari berkas compose lama perlu dibuat ulang dengan `bun run qc db:up` (tambahkan `--port N` bila bukan 3307; data tetap), dan pastikan `server/.env` menunjuk port kontainer itu. Bila skema `qc_dev` atau `qc_test_template` sudah terlanjur dibuat dengan pengaturan salah, `bun run qc db:reset --yes` membuat semuanya dari nol (**data hilang**). Perilaku ini belum diuji di Windows dengan Docker.

### Akun tes tidak bisa membuat skema

Gejala: `qc doctor` atau tes server melaporkan akun tes tak boleh `CREATE DATABASE`.

Penyebab: tes membuat skema `qc_test_template` dan `qc_test_<waktu>_<acak>`, jadi akun tes butuh hak atas pola `qc_test_%`.

Langkah: `bun run qc db:provision` (MariaDB sendiri) atau `bun run qc db:reset --yes` (Docker). Bila membuat akun manual, tirulah `GRANT` di `deploy/mariadb/local-init.sql` (garis bawah di pola harus di-escape: `qc\_test\_%`). Pastikan `QC_TEST_DB_USERNAME` adalah akun tes, bukan `qc_dev`.

Galat "too many connections": naikkan `max_connections` (minimal 40) atau kurangi proses tes dengan `QC_TEST_SHARDS=1`.

### `db:seed` menolak jalan

- "db:seed hanya untuk skema qc_dev": `DB_DATABASE` (atau `DATABASE_URL`) menunjuk skema lain.
- "DEV_LOGIN_EMAIL belum diatur": isi di `server/.env` atau beri `--email=<email>`.
- "Argumen tidak dikenal": hanya `--email=<email>` yang diterima.

Ingat: seed **mengosongkan** tabel data `qc_dev`.

## Aplikasi

### Tombol login dev tidak ada, atau `/auth/dev-login` 404

- Tombol **Masuk sebagai pengguna dev** hanya muncul di web versi Vite (`http://localhost:3000`). Di `http://localhost:8788` (build) tombolnya tidak ada; buka langsung `http://localhost:8788/auth/dev-login`.
- 404: syaratnya `DEV_LOGIN_EMAIL` terisi, alamat `localhost`/`127.0.0.1`, dan permintaan datang dari mesin yang sama tanpa reverse proxy publik. Dengan `vite --host`, perangkat lain selalu ditolak, begitu juga mesinmu sendiri bila membuka Vite lewat IP LAN; pakai `localhost`. Restart server setelah mengubah `.env`.
- "DEV_LOGIN_EMAIL belum terdaftar": jalankan `bun run db:seed`.
- Server menolak start karena `DEV_LOGIN_EMAIL`: `APP_ORIGIN` harus `http://localhost...` atau `http://127.0.0.1...`, dan `NODE_ENV` bukan `production`.

### Unggah atau ekspor gagal `UNAVAILABLE`

Pesan "Google belum dikonfigurasi" berarti `GOOGLE_SA_KEY_FILE` atau `GOOGLE_ROOT_FOLDER_ID` kosong. Wajar di lokal. Cara mengisinya: [../setup-google.md](../setup-google.md). `UNAVAILABLE` dengan pesan "Tidak ada koneksi" di web berarti server tidak terjangkau.

## Pemeriksaan

### Tes timeout di Windows

Gejala: "timed out after 5000ms" atau kegagalan yang hilang saat tes diulang sendiri.

Penyebab: mesin sibuk (typecheck dan tes berjalan bersamaan), atau tes yang menjalankan proses lain memang lambat di Windows.

Langkah: jalankan sendirian, per berkas atau folder. `bun run scripts/test-scripts.ts` (seluruh `scripts/`) sudah memakai 60 detik per tes; bila memanggil `bun test` langsung, longgarkan sendiri:

```powershell
bun test ./scripts --timeout 60000
bun run --cwd web test <berkas> --testTimeout=60000
bun run --cwd server test src/modules/brand
bun run qc guards --only <id>                      # penjaga bun test sudah memakai 60 dtk
```

Untuk tes server, `--timeout` di baris perintah kemungkinan tidak berpengaruh karena `test-support/global-setup.ts` memanggil `setDefaultTimeout(30_000)` (pada percobaan kecil dengan Bun 1.4.2, nilai dari preload mengalahkan `--timeout`). Kurangi beban dengan `$env:QC_TEST_SHARDS = '1'` (bash: `QC_TEST_SHARDS=1 bun run --cwd server test`).

### Kehabisan memori saat typecheck atau pemeriksaan

Gejala: proses `tsc` atau tes mati tanpa pesan jelas, atau mesin sangat lambat. Penyebab pastinya belum direproduksi; langkah di bawah mengurangi pemakaian memori.

```powershell
bun run qc check:fast --parallel 1       # satu proses per waktu (bawaan 3)
bun run --cwd web typecheck              # satu paket saja
bun run qc check:fast --skip-typecheck
```

Jangan menjalankan `bun run check` bersamaan dengan pemeriksaan lain, dan tutup server dev bila memori terbatas.

### `routeTree.gen.ts` basi

Gejala: typecheck web gagal pada `createFileRoute(...)` atau `to="/..."` untuk rute baru.

Penyebab: `web/src/routeTree.gen.ts` dibangkitkan plugin Vite dan belum diperbarui. Jangan disunting tangan.

```powershell
bun run qc sync --only route-tree
```

Commit berkas yang berubah. Bila perintah mencatat galat pembangkit, periksa berkas rute yang baru.

### Potret kontrak API basi

Gejala: penjaga `api-snapshot` atau `bun run api:snapshot --check` gagal.

```powershell
bun run qc sync --only snapshot
```

Bila perintah menolak ("tidak kompatibel mundur"), kamu mengubah atau menghapus rute yang sudah ada. Jangan paksa timpa: buat id baru `<grup>.<aksi>@2`, atau ikuti urutan penghapusan (deprecated dulu) di kebijakan versi API pada `CLAUDE.md`.

### Penjaga arsitektur gagal

Jalankan satu penjaga untuk melihat rinciannya, lalu baca [guards.md](guards.md):

```powershell
bun run qc guards --only <id> --verbose
bun run qc guard:soft-delete               # khusus soft delete
```

## Desktop

| Gejala | Penyebab | Langkah |
|---|---|---|
| "Electron belum terpasang" | `bun install` tidak mengunduh binarinya | `bun run qc desktop:dev --install-electron`. Jaringan terbatas: set `ELECTRON_MIRROR`, atau `ELECTRON_OVERRIDE_DIST_PATH` ke folder `dist` Electron yang sudah ada |
| "Server tidak terjangkau di ..." | server lokal mati | `bun run dev:server` di terminal lain |
| Aplikasi langsung keluar dengan peringatan | instans lain memakai folder data yang sama | tutup lewat tray > Keluar, atau pakai `--user-data-dir` lain |
| Aplikasi langsung keluar atau gagal tanpa pesan | antivirus/SmartScreen memblokir `electron.exe` | jalankan `desktop\node_modules\electron\dist\electron.exe --version` |
| Terminal "menggantung" setelah jendela ditutup | setelah masuk, aplikasi tetap hidup di tray | ikon tray > Keluar, atau `Ctrl+C` |
| Build desktop gagal `EBUSY` | `desktop/dist` dihapus saat instans dev masih berjalan | tutup instans, ulangi |
| Perubahan web tidak muncul | desktop memakai `server/dist`, tanpa hot reload | `bun run qc desktop:dev --rebuild-web` |
| Login tidak berhasil, ada peringatan placeholder | `DEV_LOGIN_EMAIL` kosong dan `OAUTH_CLIENT_ID` masih `dev-client-id` | isi `DEV_LOGIN_EMAIL`, `bun run db:seed`, restart server |
| Peramban menampilkan "DEV_LOGIN_EMAIL belum terdaftar" dan aplikasi tidak berubah | akun dev belum ada di database; jawaban itu tidak diteruskan ke aplikasi | `bun run db:seed` (mengosongkan data `qc_dev`), lalu tekan tombol masuk lagi |
| Login Google berputar tanpa hasil | host `serverUrl` beda dengan host `APP_ORIGIN` (`localhost` vs `127.0.0.1`) | samakan keduanya |
| "Alamat server tidak sah" | hanya `https://` atau `http://localhost` / `http://127.0.0.1`; `[::1]` ditolak | perbaiki `--server-url` |
| BU/Lokasi/Tipe kosong di form inject | katalog nonaktif | isi `DESKTOP_CATALOG_TOKEN` (>= 32 karakter) di `server/.env`, restart server, jalankan ulang `desktop:dev` |
| Country Lock: "Sinkron bundel tidak aktif pada build ini" | desktop dibangun tanpa token yang sah | isi `DESKTOP_CATALOG_TOKEN`, restart server, jalankan ulang `desktop:dev` tanpa `--no-build` |
| Country Lock: "Server belum punya bundel Country Lock ..., atau aksesnya ditolak" | belum ada bundel terbit, atau token server beda dengan yang tertanam di build desktop | [terbitkan bundel](getting-started.md#bundel-country-lock-di-server-lokal); bila token diubah, restart server dan jalankan ulang `desktop:dev` |
| Bundel tidak dapat diterbitkan sesudah `db:seed` | 17 firmware bawaan belum punya skrip | pasang skrip atau hapus firmwarenya di **Country Lock > Firmware** |
| Tautan `qc://` dari web tidak membuka aplikasi dev | skema belum didaftarkan | jalankan dengan `--register-protocol` (menimpa pendaftaran aplikasi terpasang) |

Menghapus pendaftaran `qc://` milik dev (aplikasi terpasang mendaftar ulang saat dijalankan):

```powershell
reg delete HKCU\Software\Classes\qc /f
```

Git Bash: `reg delete 'HKCU\Software\Classes\qc' //f`.

Mulai dari nol: tutup aplikasi, lalu hapus folder `server\data\desktop-dev`.
