# Mulai cepat: dari mesin kosong sampai bisa login

Panduan ini mengutamakan Windows (PowerShell). Beda untuk bash disebut bila ada. Bila ada langkah yang gagal, lihat [troubleshooting.md](troubleshooting.md).

Ringkasnya, setelah prasyarat terpasang (jalur Docker):

```powershell
bun install
bun run qc env:init
bun run qc db:up
bun run qc doctor
bun run db:seed
bun run dev
```

Lalu buka `http://localhost:3000` dan tekan **Masuk sebagai pengguna dev**.

## 1. Prasyarat

| Alat | Keterangan |
|---|---|
| Git | Di Windows pasang **Git for Windows**; Git Bash dibutuhkan karena beberapa tes memanggil `bash` |
| Bun **1.4.2** | Versi yang dipatok CI (`.github/actions/setup/action.yml`) dan `Dockerfile` (`ARG BUN_VERSION`). `package.json` tidak memaksakannya, jadi periksa sendiri |
| Node.js | Dipakai tes web dan desktop (vitest), pengemasan desktop, dan pemasangan binari Electron. Pakai versi LTS yang baru (Electron 45 membawa Node 24) |
| Database | Pilih satu: **Docker** (Docker Desktop/Engine) **atau** **MariaDB 11.8** yang kamu pasang sendiri |

Tidak perlu akses SSH ke server mana pun dan tidak perlu akun Google untuk menjalankan aplikasi.

Pasang Bun mengikuti petunjuk resmi di [bun.sh](https://bun.sh), lalu periksa:

```powershell
bun --version    # harus 1.4.2
git --version
node --version
```

Bila `bun` tidak dikenali, lihat [troubleshooting.md](troubleshooting.md#bun-tidak-ditemukan).

## 2. Clone dan pasang dependensi

Repositori tidak punya `.gitattributes`, sedangkan Biome dan sejumlah tes mengharapkan akhiran baris **LF**. Git for Windows sering memakai `core.autocrlf=true`, jadi matikan saat clone:

```powershell
git clone -c core.autocrlf=false <url-repo> qc
cd qc
git switch dev          # pekerjaan baru berangkat dari dev, lihat workflow.md
bun install
```

`bun install` memasang semua workspace sekaligus. Binari Electron **tidak** ikut terunduh (lihat bagian 7).

## 3. Siapkan database

Aplikasi memakai skema `qc_dev` dengan akun `qc_dev`; tes server memakai akun `qc_test` yang boleh membuat skema `qc_test_*`. Pilih satu jalur.

`bun run qc env:init` membuat `server/.env` dan `server/.env.test` dari berkas contohnya ([`.env.example`](../../server/.env.example), [`.env.test.example`](../../server/.env.test.example)), mengisi konfigurasi DB dalam variabel terpisah (`DB_*` dan `QC_TEST_DB_*`), `SESSION_SECRET` acak, serta `ADMIN_EMAIL` dan `DEV_LOGIN_EMAIL` (bawaan `dev@example.test`; ganti dengan `--email`). Perintah ini menolak menimpa berkas yang sudah ada kecuali diberi `--force` (cadangan `.bak` dibuat lebih dulu). Dua berkas itu diabaikan git; jangan dikomit.

### Jalur A: Docker (paling mudah)

```powershell
bun run qc env:init
bun run qc db:up
```

`db:up` menjalankan `deploy/compose.dev.yml`: MariaDB 11.8 dengan `deploy/mariadb/qc.cnf` (kolasi `utf8mb4_nopad_bin`, `sql_mode` ketat), di `127.0.0.1:3307`. Nilai wajibnya juga dipasang sebagai flag `command:` di berkas compose itu, jadi tetap berlaku walau `qc.cnf` yang di-mount dari Windows diabaikan MariaDB (jalur ini belum diuji di Windows dengan Docker). Skema dan akun dibuat `deploy/mariadb/local-init.sql` saat volume pertama kali dibuat. Perintah menunggu sampai akun `qc_dev` bisa login.

Port 3307 terpakai? Ganti di kedua tempat:

```powershell
bun run qc env:init --force --port 3310
bun run qc db:up --port 3310
```

Perintah terkait: `qc db:status`, `qc db:down` (data tetap ada), `qc db:down --volumes` dan `qc db:reset --yes` (data dihapus). Rinci di [cli.md](cli.md#db).

### Jalur B: MariaDB 11.8 sendiri (tanpa Docker)

> Langkah pemasangan di bawah belum diuji ujung ke ujung; lokasi berkas konfigurasi dan nama layanan bisa beda di mesinmu. `qc doctor` adalah pemeriksa akhirnya.

1. Pasang **MariaDB 11.8** (bukan MySQL) dari [mariadb.org](https://mariadb.org/download/). Catat kata sandi `root` dan portnya (bawaan 3306).
2. Terapkan isi [`deploy/mariadb/qc.cnf`](../../deploy/mariadb/qc.cnf). Yang wajib sama: `character-set-server=utf8mb4`, `collation-server=utf8mb4_nopad_bin`, `sql_mode=STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION` (jangan menambah `NO_BACKSLASH_ESCAPES`), `max_connections=40`.
   - Windows: tambahkan isi `qc.cnf` (termasuk baris `[mysqld]`) di akhir `my.ini` milik MariaDB (biasanya di folder data instalasi), lalu restart layanannya dari PowerShell **Administrator**:
     ```powershell
     Get-Service *maria*
     Restart-Service MariaDB     # pakai nama yang tampil di perintah sebelumnya
     ```
   - Linux (Debian/Ubuntu):
     ```bash
     sudo cp deploy/mariadb/qc.cnf /etc/mysql/mariadb.conf.d/99-qc.cnf
     echo 'bind-address=127.0.0.1' | sudo tee -a /etc/mysql/mariadb.conf.d/99-qc.cnf
     sudo systemctl restart mariadb
     ```
   - **Wajib juga `bind-address=127.0.0.1`** di bagian `[mysqld]` (tidak ada di `qc.cnf`). Di Windows tulis barisnya tepat sesudah isi `qc.cnf` yang kamu tempel, sebelum me-restart layanan. Alasannya: akun yang dibuat di langkah 3 berlaku dari alamat mana pun (`%`) dan kata sandinya tertulis di repositori, sedangkan pemasang MariaDB di Windows umumnya mendengarkan di semua antarmuka. Tanpa baris ini, komputer lain di jaringan yang sama bisa login bila firewall mengizinkan.
3. Buat berkas `.env`, lalu skema dan akun:
   ```powershell
   bun run qc env:init --native
   bun run qc db:provision
   ```
   `db:provision` menjalankan `deploy/mariadb/local-init.sql` lewat akun admin (bawaan `root`, ganti dengan `--admin-user`), lalu memeriksa hasilnya. Kata sandi admin ditanyakan lewat prompt tersembunyi, atau lewat variabel (tidak pernah lewat argumen):
   ```powershell
   $env:QC_DB_ADMIN_PASSWORD = '<kata sandi root MariaDB lokalmu>'
   bun run qc db:provision
   Remove-Item Env:QC_DB_ADMIN_PASSWORD
   ```
   Di bash: `QC_DB_ADMIN_PASSWORD='...' bun run qc db:provision`.

   Port bukan 3306: beri `--port N` pada `env:init --native` **dan** `db:provision`.

   Di Linux, `root` sering hanya bisa login lewat socket. Jalankan SQL-nya langsung:
   ```bash
   sudo mariadb < deploy/mariadb/local-init.sql
   ```

Kata sandi akun `qc_dev` dan `qc_test` ada di `local-init.sql`. Itu hanya untuk database di mesinmu sendiri; jangan dipakai di server yang bisa diakses orang lain. `db:provision` menolak host tujuan selain loopback kecuali diberi `--allow-remote`. Itu tidak memeriksa alamat yang didengarkan server; untuk itu `db:provision` dan `qc doctor` hanya **memperingatkan** bila MariaDB mendengarkan di luar loopback.

### Jalur C: terowongan SSH (khusus pemilik proyek)

Memakai DB dev di VPS pemilik; butuh alias SSH yang tertulis di `scripts/db-tunnel.ts`. Developer lain memakai jalur A atau B.

```powershell
bun run qc env:init --tunnel     # lalu ganti nilai GANTI di server/.env dan server/.env.test
bun run db:tunnel                # terminal terpisah, biarkan terbuka (127.0.0.1:33063)
```

DB dev itu berisi data yang mungkin masih dipakai; baca peringatan seed di bawah.

## 4. Periksa dengan `qc doctor`

```powershell
bun run qc doctor
```

Yang diperiksa: Bun, `node_modules`, git, Docker (opsional), isi `server/.env` (divalidasi sama seperti server), koneksi DB aplikasi (versi MariaDB, kolasi, `sql_mode`, `max_connections`), nama dan status migrasi, hak akun tes (membuat lalu menghapus skema `qc_test_doctor_probe`), dan ada tidaknya `server/dist`. Tiap baris berstatus `OK`, `PERINGATAN`, atau `GAGAL` beserta cara memperbaikinya. Kode keluar 1 bila ada `GAGAL`.

Pada database baru, wajar bila migrasi dilaporkan belum diterapkan dan `server/dist` belum ada.

## 5. Isi data contoh

> **PERINGATAN: `bun run db:seed` MENGOSONGKAN SEMUA tabel data di skema `qc_dev`** (serial, laporan, QR, Postel, notifikasi, dan lainnya; hanya `settings` dan `schema_migrations` yang dipertahankan), lalu mengisi data contoh. Jangan jalankan bila data dev itu masih kamu butuhkan.

```powershell
bun run db:seed
```

Perintah ini menerapkan migrasi lalu mengisi data contoh, termasuk akun admin (`DEV_LOGIN_EMAIL`), `wh@dev.test`, dan `qc@dev.test`. Ia menolak berjalan terhadap skema selain `qc_dev`. Argumen yang diterima hanya `--email=<email>`.

## 6. Jalankan dan login

```powershell
bun run dev
```

Ini menjalankan dua proses sekaligus; `Ctrl+C` menghentikan keduanya:

| Alamat | Proses |
|---|---|
| `http://localhost:3000` | Vite (web dengan hot reload), mem-proxy `/api`, `/auth`, `/sync` ke server |
| `http://localhost:8788` | server Bun (`--watch`); migrasi yang belum tercatat diterapkan sebelum port dibuka |

Pisah dalam dua terminal bila mau: `bun run dev:server` dan `bun run dev:web`.

Buka `http://localhost:3000`, lalu tekan **Masuk sebagai pengguna dev**. Kamu masuk sebagai `DEV_LOGIN_EMAIL` tanpa Google. Ingin mencoba akun lain (misalnya `qc@dev.test`)? Ganti `DEV_LOGIN_EMAIL` di `server/.env`, hentikan dan jalankan lagi `bun run dev`, keluar, lalu login ulang.

Login dev hanya melayani permintaan lokal (`localhost`/`127.0.0.1` dari mesin yang sama). Membuka lewat alamat IP jaringan atau dari ponsel tidak akan bisa login.

Periksa server hidup:

```powershell
Invoke-RestMethod http://localhost:8788/api/ping
```

Di bash: `curl http://localhost:8788/api/ping`.

## 7. Desktop lokal (opsional)

Desktop **tidak memakai Vite**: UI dimuat dari hasil build web di `server/dist`, dan `/api` serta `/auth` diteruskan ke server lokal. Jadi server harus hidup di terminal lain (`bun run dev:server` sudah cukup).

Pertama kali, binari Electron belum ada:

```powershell
bun run qc desktop:dev --install-electron    # mengunduh sekitar 100-150 MB dari GitHub Releases
```

Berikutnya:

```powershell
bun run qc desktop:dev                 # build desktop; build web hanya bila server/dist belum ada
bun run qc desktop:dev --rebuild-web   # WAJIB setelah mengubah web, karena tidak ada hot reload
bun run qc desktop:dev --dry-run       # hanya tampilkan rencananya
```

- Login: tekan tombol masuk di aplikasi (**Masuk dengan Google**). Bila `DEV_LOGIN_EMAIL` terisi dan server ada di mesin ini, server melewati Google dan langsung masuk sebagai akun itu. Akunnya harus sudah ada (`bun run db:seed`); bila belum, peramban hanya menampilkan pesan "DEV_LOGIN_EMAIL belum terdaftar" dan aplikasi tidak diberi tahu. Jalankan seed, lalu tekan tombol masuk lagi.
- Data aplikasi dev (token, draft, katalog, bundel Country Lock) ada di `server/data/desktop-dev`, terpisah dari aplikasi yang terpasang. Hapus folder itu untuk mulai dari nol.
- Setelah masuk, menutup jendela hanya menyembunyikannya ke tray. Keluar lewat ikon tray > Keluar, atau `Ctrl+C` di terminal.
- `DESKTOP_CATALOG_TOKEN` (minimal 32 karakter) di `server/.env` menyalakan dua hal sekaligus: katalog Tipe (pilihan BU, Lokasi, dan Tipe di form inject) dan sinkron bundel Country Lock. Setelah mengisinya, restart server lalu jalankan ulang `desktop:dev`.
- Inject sungguhan butuh perangkat dan router jump; tanpa itu kamu hanya bisa menguji sampai formnya.
- Dikembangkan untuk Windows; platform lain hanya mendapat peringatan.

### Bundel Country Lock di server lokal

Pengaturan, skrip, firmware, dan berkas router datang dari **bundel yang diterbitkan di server**; tidak ada folder paket di komputer. Database baru belum punya bundel, sehingga halaman Country Lock di desktop menampilkan "Belum ada bundel Country Lock".

Terbitkan lewat web (`http://localhost:3000`). Menerbitkan butuh izin Country Lock tingkat Kelola. Pengguna dev bawaan `env:init` memilikinya karena sama dengan `ADMIN_EMAIL` (super admin); peran Admin dari data contoh hanya Lihat.

1. **Country Lock > Berkas**: tambahkan skrip untuk firmware yang akan kamu uji.
2. **Country Lock > Firmware**: pasang skrip itu pada firmwarenya, lalu hapus firmware lain. Setelah `db:seed` dan server di-start ulang ada 17 firmware bawaan tanpa skrip, dan bundel tidak dapat diterbitkan selama masih ada firmware tanpa skrip.
3. **Country Lock > Pengaturan**: isi dan simpan (ini membuat `settings.json`), termasuk profil untuk tiap Merk yang firmwarenya tersisa.
4. **Country Lock > Bundel > Terbitkan**.
5. Di aplikasi desktop, tekan **Sinkronkan sekarang**.

Pengaturan dan skrip disimpan di database, jadi tidak butuh Google. Mengunggah berkas biner (misalnya berkas router) butuh Google (bagian 8).

`db:seed` mengosongkan bundel dan firmware di database. Sesudahnya terbitkan ulang, dan hapus `server/data/desktop-dev` agar aplikasi tidak memakai sisa bundel lama.

## 8. Yang tidak jalan tanpa konfigurasi tambahan

Aplikasi tetap bisa dipakai, tetapi:

| Fitur | Butuh | Tanpa itu |
|---|---|---|
| Unggah berkas/gambar, ekspor Sheets, ekspor QR, dan fitur lain yang memakai Drive | `GOOGLE_SA_KEY_FILE` + `GOOGLE_ROOT_FOLDER_ID` ([../setup-google.md](../setup-google.md)) | gagal dengan `UNAVAILABLE` ("Google belum dikonfigurasi") |
| Email peringatan dan ringkasan | `SMTP_*` | dinonaktifkan |
| Web Push | `VAPID_*` | dinonaktifkan; lonceng notifikasi tetap jalan |
| Katalog Tipe dan sinkron bundel Country Lock di desktop | `DESKTOP_CATALOG_TOKEN` | keduanya nonaktif |
| Login Google sungguhan | `OAUTH_CLIENT_ID`/`OAUTH_CLIENT_SECRET` milik sendiri | pakai login dev |

Bila mengisi Google, pakai folder induk **uji** milikmu, bukan folder produksi, dan simpan berkas kunci di luar repositori.

## 9. Sebelum mulai mengubah kode

```powershell
bun run qc check:fast    # typecheck, Biome, penjaga arsitektur; tanpa database
bun run check            # typecheck, lint, SEMUA tes; butuh database hidup (jalur A, B, atau C)
```

Di Windows, jalankan `bun run check` dari **terminal Git Bash**: beberapa tes memanggil `bash`, dan dari PowerShell nama itu bisa mengarah ke WSL ([troubleshooting.md](troubleshooting.md#bash-tidak-ditemukan-atau-galat-wsl)).

`bun run check` lama (tes web saja bisa belasan menit atau lebih) dan berhenti di kegagalan pertama. Rinci di [testing.md](testing.md).

Lanjutkan dengan peta bacaan di [README.md](README.md).
