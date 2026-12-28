# Pemasangan qc-app di VPS (staging dan production)

Prosedur MANUAL untuk memasang `qc-app` (Bun + Hono) dan `qc-db` (MariaDB 11.8) di VPS bersama, di belakang nginx host dan Cloudflare. Semua langkah yang mengubah VPS dijalankan pemilik atau agen dengan otorisasi pemilik secara terpisah; dokumen ini tidak menjalankan apa pun sendiri. Tiap langkah memuat cara membatalkannya.

**Notasi folder instalasi.** `<INSTALL_DIR>` = folder instalasi di server (berisi `deploy.sh`, `<env>/`, `backup/`, `ci-keys/`). Di VPS pribadi nilainya `/root/apps/qc-app`, dan semua jalur `/root/apps/qc-app` serta `/root/.ssh`, `/root/.docker` di dokumen ini adalah CONTOH untuk VPS itu (pengguna `root`); di server lain, ganti dengan `<INSTALL_DIR>` dan home pengguna deploy. `deploy.sh` menurunkan folder instalasinya dari lokasi skrip sendiri, jadi folder boleh di mana saja (lihat bagian "Pindah ke server/pengguna lain" di bawah).

| | Staging (`staging`) | Production (`production`) |
|---|---|---|
| Hostname | `qc-dev.rhd.my.id` | `qc.rhd.my.id` |
| Folder (contoh VPS pribadi; umumnya `<INSTALL_DIR>/<env>`) | `/root/apps/qc-app/staging` | `/root/apps/qc-app/production` |
| `QC_ENV` / `QC_NAME` | `staging` / `qc-staging` (bawaan) | `production` / `qc-production` (bawaan) |
| `APP_PORT` (127.0.0.1) | 8790 | 8791 |
| `DB_PORT` (127.0.0.1) | 33064 | 33065 |
| `QC_SUBNET` | `10.77.10.0/24` | `10.77.20.0/24` |

Aturan VPS bersama: jangan menyentuh kontainer, blok nginx, firewall, atau pengguna milik aplikasi lain. Port 8787 dilarang. Selalu periksa dulu (baca-saja) sebelum membuat sesuatu, dan jangan mencetak rahasia ke terminal, log, atau chat.

## 0. Hostname dan keputusan jalur

- Staging memakai `qc-dev.rhd.my.id`, BUKAN `qc.dev.rhd.my.id`: Universal SSL Cloudflare hanya mencakup satu tingkat di bawah `rhd.my.id`, hostname dua tingkat tidak tertutup sertifikat tepinya.
- Folder deploy `<INSTALL_DIR>/{staging,production}` (di VPS pribadi `/root/apps/qc-app/...`) menggantikan `/opt/qc/<env>`. Deploy otomatis (T28) masuk sebagai pengguna deploy dengan kunci SSH yang dibatasi `command=` ke satu skrip (lihat langkah 9); di VPS pribadi pengguna itu `root` (DIKONFIRMASI pemilik 2026-11-06, spek §19 butir 8), di server kantor nanti BUKAN root dan folder instalasinya lain (keputusan pemilik 2026-11-07, spek §19 butir 11; lihat bagian "Pindah ke server/pengguna lain").
- Penamaan lingkungan (keputusan pemilik 2026-11-07, spek §19 butir 10): `staging` dan `production` di semua tempat (folder, `QC_ENV`, `--only`, environment GitHub), menggantikan `dev`/`exec`. Instalasi staging yang dibuat dengan nama lama dipindahkan: hentikan stack, `mv /root/apps/qc-app/dev /root/apps/qc-app/staging`, ubah `QC_ENV=staging` dan tambahkan `QC_DB_USER=qc_dev`/`QC_DB_NAME=qc_dev` di `.env`, salin `compose.yml`/`deploy.sh` baru, ganti `--only dev` di `authorized_keys` menjadi `--only staging`, lalu `docker compose up -d` (nama proyek/kontainer `qc-staging` tidak berubah, volume tetap).

## 1. Stack dev lama (T1) yang masih berjalan di /opt/qc/dev

Sejak T1 ada stack MariaDB dev di `/opt/qc/dev` (proyek compose `qc-dev`, kontainer `qc-dev-db`, jaringan `qc-dev_default` 172.18.0.0/16, `127.0.0.1:33063`). Itu DB yang dipakai pemilik lewat `bun run db:tunnel` (skema `qc_dev` dan `qc_test_*`) dan TIDAK diubah oleh pemasangan ini:

- Staging memakai awalan sendiri `QC_NAME=qc-staging` (proyek `qc-staging`, kontainer `qc-staging-db`/`qc-staging-app`, jaringan `qc-staging_default`, volume `qc-staging_qc-db-data`), sehingga tidak bertabrakan nama dengan `qc-dev`. Konsekuensinya sementara ada dua kontainer MariaDB untuk "dev" (+384 MB RAM batas; periksa `free -m` dulu, lihat T29).
- **Keputusan pemilik 2026-11-06 ("pisahkan saja"): kedua MariaDB dev tetap terpisah** (`qc-dev-db` untuk pengembangan/tes lewat tunnel, `qc-staging-db` untuk staging); tidak ada tindakan terhadap `qc-dev-db`. Menyatukannya (staging memakai `qc-dev-db`) akan mengharuskan membuat ulang `qc-dev-db` dan jaringannya, dan tidak direncanakan.
- Jangan menghapus `/opt/qc/dev` atau volumenya.

## 2. Pemeriksaan baca-saja (aman)

```bash
ssh rhd_vps_ipv4
docker ps --format '{{.Names}} {{.Status}} {{.Ports}}'
docker network ls; docker network inspect $(docker network ls -q) --format '{{.Name}} {{range .IPAM.Config}}{{.Subnet}} {{end}}'
ss -ltn
free -m; df -h /
ls -l /etc/nginx/sites-available /etc/nginx/sites-enabled
grep -R "ssl_certificate" /etc/nginx/sites-enabled | sed 's/^/  /'   # jalur sertifikat yang dipakai situs lain
docker compose version; nginx -v
```

Pastikan 8790/8791 dan 33064/33065 bebas, subnet `10.77.x.0/24` tidak terpakai, dan `free -m` tersedia cukup (jangan lanjut bila < 600 MB). Sertifikat yang ditiru dari situs lain harus mencakup hostname baru; bila tidak, berhenti dan minta pemilik menerbitkan Origin CA untuk `qc-dev.rhd.my.id` dan `qc.rhd.my.id`.

## 3. Direktori

```bash
install -d -m 700 /root/apps/qc-app /root/apps/qc-app/backup /root/apps/qc-app/ci-keys
install -d -m 700 /root/apps/qc-app/staging /root/apps/qc-app/staging/secrets /root/apps/qc-app/staging/mariadb
# production hanya saat production disiapkan:
install -d -m 700 /root/apps/qc-app/production /root/apps/qc-app/production/secrets /root/apps/qc-app/production/mariadb
```

Pembatalan: `rmdir`/`rm -r` direktori baru itu saja (belum berisi data pada tahap ini).

### Folder berkas aplikasi (penyimpanan berkas lokal, 2026-12-20)

Berkas biasa (gambar, lampiran, foto bukti, PDF Form QC, blob Country Lock) dapat disimpan di disk server (`FILES_STORAGE_DEFAULT=local`). Foldernya NYATA di host (bind mount ke `/app/files` di `qc-app`, bukan named volume) dan harus dimiliki UID 1000:1000 (pengguna `bun` di image); compose gagal start bila folder belum ada:

```bash
install -d -o 1000 -g 1000 -m 750 /root/apps/qc-app/staging/files
# production: /root/apps/qc-app/production/files
```

Isi `QC_FILES_DIR=/root/apps/qc-app/<env>/files` di `.env` lingkungan itu. Isi folder: `objects/`, `derived/`, `blobs/`, `tmp/` (jangan diubah manual).

- **Cadangan:** berkas lokal TIDAK punya salinan Drive bila `FILES_STORAGE_DEFAULT=local` (berkas lama yang belum dipindah masih di Drive). Cadangkan folder ini dari host dengan `rsync` atau `restic` ke lokasi di luar server (mis. `rsync -a --delete-after /root/apps/qc-app/production/files/ <tujuan>/files/`, dijadwalkan cron), bersama dump DB (cadangan aplikasi ke Drive hanya memuat database). Folder `tmp/` dan `derived/` boleh dikecualikan (dapat dibuat ulang; `derived/` dibuat malas dari berkas asli).
- **Peringatan disk:** aplikasi mengirim surel ke `ALERT_TO` bila sisa ruang filesystem folder itu < `FILES_DISK_ALERT_PERCENT` (bawaan 15%; maks. sekali per 12 jam; perlu SMTP). Pantau juga `df -h` di host.
- **Pemindahan berkas lama dari Drive:** `server/scripts/migrate-files-to-local.ts` (prosedur di `docs/ci-cd.md`, "Perubahan berkas deploy").
- Pembatalan: kembalikan `FILES_STORAGE_DEFAULT` ke kosong (unggahan baru ke Drive); berkas yang sudah di disk tetap dibaca selama folder ada.

## 4. Berkas dari repositori

Dari mesin pengembang (repo `qc`, working tree bersih di komit yang akan dipasang):

```bash
scp deploy/deploy.sh rhd_vps_ipv4:/root/apps/qc-app/deploy.sh
scp deploy/compose.yml rhd_vps_ipv4:/root/apps/qc-app/staging/compose.yml
scp deploy/mariadb/qc.cnf rhd_vps_ipv4:/root/apps/qc-app/staging/mariadb/qc.cnf
ssh rhd_vps_ipv4 'chmod 700 /root/apps/qc-app/deploy.sh; chmod 600 /root/apps/qc-app/staging/compose.yml; chmod 644 /root/apps/qc-app/staging/mariadb/qc.cnf'

**`mariadb/qc.cnf` HARUS dapat dibaca pengguna `mysql` di dalam kontainer (izin 644, tanpa rahasia).** Bila berizin 600 milik root, mariadbd (berjalan sebagai `mysql`) mengabaikannya TANPA galat: `collation-server`, `sql_mode`, dan `max_connections=40` tidak berlaku (teramati 2026-11-07 di staging dan production: `max_connections` 151 dan kolasi bawaan `utf8mb4_uca1400_ai_ci`; diperbaiki dengan `chmod 644` dan `docker compose restart qc-db`). Verifikasi: `docker exec <qc-db> sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" -N -e "select @@global.collation_server, @@global.max_connections"'` harus `utf8mb4_nopad_bin` dan `40`. Skema yang dibuat entrypoint SEBELUM berkas terbaca memiliki kolasi bawaan: setel `ALTER DATABASE <skema> CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin`.
```

**Catatan 2026-11-16 (bukti foto QC Serial Number):** `compose.yml` yang disalin di atas sudah memuat volume `qc-proofs` dan `PROOF_STAGING_MAX_BYTES`. Di `/root/apps/qc-app/<env>/.env`, baris `PROOF_STAGING_MAX_BYTES=` boleh ditambahkan (kosong = 2 GiB; tidak wajib, compose memakai bawaan). Volume dibuat oleh `docker compose up -d`. Verifikasi setelah deploy: `docker volume ls | grep qc-proofs`, dan `docker exec <qc-app> sh -c 'ls -ld /var/lib/qc/proofs'` (pemilik `bun`, bukan root). Pembatalan: volume `qc-proofs` dihapus manual bila dibuang (`docker volume rm`, hanya berkas sementara yang hilang).

**Catatan 2026-11-23 (dashboard, ukuran pool):** `compose.yml` yang disalin di atas kini memuat `DB_POOL_SIZE`. Di `/root/apps/qc-app/<env>/.env`, isi `DB_POOL_SIZE=10` hanya bila perlu (kosong = 8). Salin `compose.yml` baru SEBELUM mengisinya: tanpa itu nilai di `.env` diabaikan tanpa pesan galat.

**Catatan 2026-11-24 (memori qc-db per lingkungan):** `compose.yml` yang disalin di atas kini membaca `QC_DB_MEM_LIMIT` (bawaan `512m`), `QC_DB_BUFFER_POOL` (bawaan `256M`), dan `QC_DB_ARIA_CACHE` (bawaan `32M`) dari `.env`; kosongkan untuk memakai bawaan VPS bersama, atau isi nilai sendiri di mesin yang RAM-nya lebih besar. Salin juga `mariadb/qc.cnf` baru (ukuran cache tak lagi di sana), lalu `docker compose up -d qc-db` membuat ulang kontainer database. Rinci dan aturan angka: `docs/ci-cd.md` ("Catatan 2026-11-24") dan komentar di `deploy/.env.example`.

**Catatan 2026-12-21 (memori qc-app):** `compose.yml` juga membaca `QC_APP_MEM_LIMIT` (bawaan `256m`). Untuk mesin 2 GB khusus production dengan swap 2 GB: `QC_APP_MEM_LIMIT=512m`, `QC_DB_MEM_LIMIT=768m`, `QC_DB_BUFFER_POOL=384M` (terukur 2026-12-21: puncak `qc-app` 179 MiB sebelum resize gambar ada).

**Keputusan pemilik 2026-12-28 (memori qc-app production 512m):** `.env` production WAJIB berisi `QC_APP_MEM_LIMIT=512m`, juga di VPS bersama, diisi SEBELUM merge rilis yang membawa cap foto baru. Alasan: foto bukti besar yang tidak diperbesar (mis. 1599×2625 dari API langsung) memuncak 235-264 MB saat dicap, di atas bawaan `256m`. Langkah: isi baris itu di `<INSTALL_DIR>/production/.env`, `docker compose up -d qc-app`, lalu periksa `docker inspect -f '{{.HostConfig.Memory}}' <QC_NAME>-app` (hasil `536870912`). Staging tetap bawaan.

Ulangi untuk `production` bila perlu. Pembatalan: hapus berkas yang disalin.

## 5. .env per lingkungan (izin 600, rahasia dibangkitkan di VPS)

Salin `deploy/.env.example` menjadi `/root/apps/qc-app/<env>/.env` lalu isi LANGSUNG di VPS. Bangkitkan rahasia di sana tanpa mencetaknya:

```bash
cd /root/apps/qc-app/staging
umask 077
# contoh: tulis nilai acak langsung ke berkas, tidak ke layar
sed -i "s/^SESSION_SECRET=.*/SESSION_SECRET=$(openssl rand -hex 24)/" .env
sed -i "s/^MARIADB_ROOT_PASSWORD=.*/MARIADB_ROOT_PASSWORD=$(openssl rand -hex 24)/" .env
sed -i "s/^QC_DB_PASSWORD=.*/QC_DB_PASSWORD=$(openssl rand -hex 24)/" .env
chmod 600 .env
```

Nilai yang diisi pemilik (OAUTH_*, SMTP_*, GOOGLE_ROOT_FOLDER_ID, GOOGLE_SPREADSHEET_ID; kunci service account bukan variabel melainkan berkas `secrets/google-sa.json`, lihat `docs/setup-google.md`) ditulis `ISI_OLEH_PEMILIK` sampai diisi. Pastikan `QC_ENV` sama dengan nama folder, `QC_NAME=qc-staging` (staging), `QC_SUBNET`, `TRUSTED_PROXY` (loopback + `QC_SUBNET`), `APP_PORT`, `DB_PORT`, dan `APP_ORIGIN` (`https://qc-dev.rhd.my.id` atau `https://qc.rhd.my.id`). Kata sandi hanya heksa (aman-URL). Jangan `cat .env`.

Katalog Tipe offline desktop (opsional): isi `DESKTOP_CATALOG_TOKEN` di `.env` dengan string acak minimal 32 karakter (mis. `openssl rand -hex 32`). Kosong atau lebih pendek = rute `/api/desktop/catalog` menjawab 404 dan desktop tak menyinkronkan katalog; server tetap berjalan. Nilai yang sama dipakai saat membangun installer desktop (env `CATALOG_TOKEN`); token ikut terdistribusi di installer (menghalangi pengambilan sembarangan, bukan kontrol akses). `deploy/compose.yml` dan `.env` tidak dibawa CI, jadi isi manual SEBELUM push yang men-deploy.

Pembatalan: hapus `.env` (rahasia dapat dibangkitkan ulang; belum ada data).

## 6. Kunci service account Google

Pemilik menyalin berkas kunci langsung ke `/root/apps/qc-app/<env>/secrets/google-sa.json` (`scp`, tidak lewat GitHub) lalu `chown 1000:1000` dan `chmod 600`. PEMILIK HARUS uid 1000: kontainer berjalan sebagai pengguna `bun` (uid 1000), dan berkas milik `root` berizin 600 tidak terbaca olehnya (diverifikasi di staging 2026-11-06). Compose memasangnya baca-saja ke `/run/secrets/google-sa.json` dan GAGAL bila berkas tidak ada. Sebelum T30a kode belum membacanya: berkas kosong sementara (`install -m 600 -o 1000 -g 1000 /dev/null .../google-sa.json`) cukup agar kontainer jalan. Pembatalan: hapus berkas.

## 7. Image dan registri

Normal (T28): Actions membangun dan mendorong ke GHCR; di server `docker login ghcr.io -u <pengguna>` dengan PAT `read:packages` milik pemilik, dijalankan SEBAGAI pengguna deploy (tersimpan di `~/.docker/config.json` pengguna itu; VPS pribadi: `/root/.docker/config.json`, izin 600; token tidak pernah di repositori/chat). Sebelum T28 (branch belum di-push), bangun SEKALI di VPS dari arsip komit (tanpa mengubah remote):

```bash
# di mesin pengembang
git archive --format=tar.gz -o /tmp/qc-src.tgz HEAD && scp /tmp/qc-src.tgz rhd_vps_ipv4:/root/apps/qc-app/
# di VPS (rendah prioritas; berhenti bila memori kurang)
free -m   # tersedia harus >= 600 MB
mkdir -p /root/apps/qc-app/build && tar -xzf /root/apps/qc-app/qc-src.tgz -C /root/apps/qc-app/build
nice -n 19 ionice -c3 docker build -t qc-app:local-<sha> /root/apps/qc-app/build
```

Untuk image lokal isi `.env`: `QC_IMAGE=qc-app` dan `QC_IMAGE_TAG=local-<sha>`, lalu jalankan `docker compose up -d` langsung (bukan `deploy.sh`: `pull` gagal untuk image lokal, dan `deploy.sh` menolak `QC_IMAGE` yang bukan `ghcr.io/...`). Peralihan dari image lokal ke GHCR (hapus/komentari `QC_IMAGE`, `docker login ghcr.io`, deploy GHCR pertama tanpa target pengembalian): lihat "Urutan uji pertama" di `docs/ci-cd.md`. Bangun memakai pembangun klasik dengan batas sumber daya (BuildKit tidak dapat dibatasi per build dari klien): `DOCKER_BUILDKIT=0 nice -n 19 ionice -c3 docker build --memory 1200m --memory-swap 1200m --cpu-shares 64 --cpu-quota 100000 -t qc-app:local-<sha> .`, dan pantau `MemAvailable` (hentikan bila < 600 MB). Pembatalan: `docker rmi qc-app:local-<sha>`; `rm -r /root/apps/qc-app/build /root/apps/qc-app/qc-src.tgz`.

## 8. Menjalankan stack

`qc-app` menjalankan migrasi saat start, jadi skema dan pengguna DB harus ada SEBELUM `qc-app` dinyalakan (bila tidak, `qc-app` gagal start berulang karena `restart: unless-stopped`). Sejak 2026-11-07 (spek §19 butir 15) skema dan pengguna aplikasi dibuat OTOMATIS oleh entrypoint MariaDB dari `MARIADB_DATABASE`/`MARIADB_USER`/`MARIADB_PASSWORD` (= `QC_DB_NAME`/`QC_DB_USER`/`QC_DB_PASSWORD`, bawaan `qc_${QC_ENV}`) di `compose.yml`, HANYA saat volume `qc-db-data` pertama kali diinisialisasi; kolasi skema mengikuti `collation-server=utf8mb4_nopad_bin` di `mariadb/qc.cnf`, dan pengguna berhak ALL PRIVILEGES pada skema itu (setara GRANT di bawah). Pada volume yang SUDAH terinisialisasi (mis. staging) ketiga variabel itu DIABAIKAN MariaDB: pembuatan manual di bawah hanya untuk volume lama atau pemulihan. Verifikasi pada volume baru: `SELECT DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='<QC_DB_NAME>'` (lewat `docker exec -it <QC_NAME>-db mariadb -uroot -p`) harus `utf8mb4_nopad_bin`. Urutan manual (volume lama): nyalakan `qc-db` saja, tunggu sehat, buat skema/pengguna, baru nyalakan semuanya.

```bash
cd /root/apps/qc-app/staging
docker compose config --quiet            # validasi (baca-saja)
docker compose up -d qc-db               # hanya MariaDB: membuat jaringan qc-staging_default dan qc-staging-db
docker inspect --format '{{.State.Health.Status}}' qc-staging-db   # ulangi sampai: healthy
```

Setelah `qc-staging-db` sehat, pemilik/agen membuat skema dan pengguna di dalam kontainer (root DB dari `.env`; kata sandi tidak dicetak dan tidak lewat argumen proses):

```sql
CREATE DATABASE IF NOT EXISTS `qc_dev` CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin;
CREATE USER IF NOT EXISTS 'qc_dev'@'%' IDENTIFIED BY '<QC_DB_PASSWORD>';
GRANT ALL PRIVILEGES ON `qc_dev`.* TO 'qc_dev'@'%';
```

(production: `qc_production`, bawaan `qc_${QC_ENV}`). Pada staging nama `qc_dev` WAJIB diisi eksplisit di `.env` (`QC_DB_USER=qc_dev`, `QC_DB_NAME=qc_dev`): skema itu sudah berisi data dan bawaan `qc_${QC_ENV}` akan menjadi `qc_staging`, yang tidak ada. Lalu nyalakan sisanya:

```bash
docker compose up -d                     # membuat qc-staging-app
docker compose ps; docker inspect --format '{{.State.Health.Status}}' qc-staging-app
```
 Pembatalan: `docker compose down` (TANPA `-v`) menghentikan dan membuang kontainer/jaringan, volume tetap; `docker compose down -v` juga menghapus data (hanya bila memang ingin menghapus staging).

## 9. Kunci SSH deploy (khusus, terbatas)

Buat satu pasang kunci per lingkungan di VPS (kunci privat hanya di `/root/apps/qc-app/ci-keys`, izin 600, tidak dicetak; pemilik memindahkannya ke secret environment GitHub lalu menghapus salinan di VPS bila mau):

```bash
ssh-keygen -t ed25519 -N '' -C 'qc-deploy staging' -f /root/apps/qc-app/ci-keys/qc-deploy-staging
```

Cadangkan dan tambahkan SATU baris ke `authorized_keys` milik PENGGUNA DEPLOY (contoh di bawah: `root`, `/root/.ssh/authorized_keys`; untuk pengguna lain `~pengguna/.ssh/authorized_keys`). Jalur di `command=` HARUS jalur mutlak lokasi `deploy.sh` yang sebenarnya (`<INSTALL_DIR>/deploy.sh`):

```bash
cp -p /root/.ssh/authorized_keys /root/apps/qc-app/backup/authorized_keys.$(date +%Y%m%d%H%M%S)
printf 'restrict,command="/root/apps/qc-app/deploy.sh --only staging" %s\n' "$(cat /root/apps/qc-app/ci-keys/qc-deploy-staging.pub)" >> /root/.ssh/authorized_keys
```

`restrict` mematikan sekaligus pty, port/agent/X11 forwarding, `~/.ssh/rc`, dan penerusan tun (serta fitur baru OpenSSH yang kelak aktif bawaan), jadi opsi `no-*` terpisah tidak dipakai. `--only staging` adalah tambahan di atas bentuk dasar `command="/root/apps/qc-app/deploy.sh"`: kunci staging tak dapat men-deploy production. Klien menjalankan `ssh -i <kunci> <pengguna-deploy>@<host> "deploy staging <tag>"`; input divalidasi ketat (`deploy <staging|production> <tag>`, tag permintaan = SHA commit 40 heksa huruf kecil `[0-9a-f]{40}`; hanya tag sebelumnya yang dikembalikan boleh lebih longgar), tidak pernah di-eval, dan perintah lain apa pun ditolak. Uji tanpa efek: `SSH_ORIGINAL_COMMAND='deploy staging <sha-40-heksa>' /root/apps/qc-app/deploy.sh --only staging --dry-run`.

Hanya bila pengguna deploy = `root`: periksa juga di VPS (baca-saja, belum terverifikasi) `sshd -T | grep -i permitrootlogin`, harus `prohibit-password` atau `forced-commands-only`, agar kunci root hanya dapat menjalankan perintah paksa dan tidak membuka shell lewat kata sandi.

Pembatalan: hapus baris itu dari `authorized_keys` (cari komentar `qc-deploy staging`: `grep -v 'qc-deploy staging' /root/.ssh/authorized_keys > /tmp/ak && cat /tmp/ak > /root/.ssh/authorized_keys`), atau pulihkan salinan di `/root/apps/qc-app/backup/`.

## 10. nginx (SATU berkas baru per hostname)

```bash
# tiru situs lain: baca-saja, pilih berkas yang sudah ada sebagai contoh jalur sertifikat dan gaya
sed -n '1,60p' /etc/nginx/sites-available/<situs-lain>
# salin blok STAGING dari deploy/nginx/qc.conf.example ke berkas baru, ganti ISI_JALUR_* dengan jalur sertifikat yang sama
# dengan situs lain (harus mencakup qc-dev.rhd.my.id), simpan sebagai:
#   /etc/nginx/sites-available/qc-dev.rhd.my.id
ln -s /etc/nginx/sites-available/qc-dev.rhd.my.id /etc/nginx/sites-enabled/qc-dev.rhd.my.id
nginx -t && nginx -s reload     # reload HANYA bila nginx -t lulus
```

Bila `nginx -t` gagal: `rm /etc/nginx/sites-enabled/qc-dev.rhd.my.id` dan JANGAN reload. Blok production (`qc.rhd.my.id`) dipasang dengan cara yang sama: berkas `/etc/nginx/sites-available/qc.rhd.my.id` dari blok PRODUCTION `deploy/nginx/qc.conf.example`, symlink ke `sites-enabled`, lalu `nginx -t && nginx -s reload` (production live sejak cutover 2026-11-07; pemasang server baru atau pemulih bencana wajib mengaktifkannya, kalau tidak `qc.rhd.my.id` tidak dilayani). Perbarui daftar `set_real_ip_from` dari https://www.cloudflare.com/ips-v4 dan `/ips-v6`. **Log akses tanpa token tautan laporan** (keputusan pemilik 2026-11-14): `map $request_uri`, `map $http_referer`, dan `log_format qc_masked` di bagian atas `qc.conf.example` berada di konteks `http` dan dipasang SEKALI (nama ganda membuat `nginx -t` gagal; boleh dipindah ke `/etc/nginx/conf.d/qc-log.conf`); blok TLS memakai `access_log /var/log/nginx/qc-access.log qc_masked;`. `error_log` nginx dapat memuat baris permintaan pada galat upstream dan tidak dapat disamarkan: batasi akses berkas log (root saja). Log Cloudflare di luar kendali server. Pembatalan: hapus symlink, `nginx -t && nginx -s reload`, hapus berkas di `sites-available`.

## 11. DNS Cloudflare dan OAuth (tindakan PEMILIK)

- DNS: rekaman `A` (dan `AAAA` bila ada) `qc-dev` dan `qc` ke IP VPS, status Proxied (awan oranye); mode SSL/TLS = Full (strict). Pembatalan: hapus rekaman.
- Google Cloud Console, klien OAuth yang sama: tambahkan URI redirect `https://qc-dev.rhd.my.id/auth/callback` dan `https://qc.rhd.my.id/auth/callback`. Pembatalan: hapus URI itu.

## 12. Verifikasi

Di VPS (tanpa DNS publik, melewati sertifikat tepi):

```bash
curl -sk --resolve qc-dev.rhd.my.id:443:127.0.0.1 https://qc-dev.rhd.my.id/api/ping -o /dev/null -w '%{http_code}\n'      # 200
curl -sk --resolve qc-dev.rhd.my.id:443:127.0.0.1 https://qc-dev.rhd.my.id/api/v1/me -i | head -15                         # 401 application/problem+json
docker inspect --format '{{.State.Health.Status}} {{.Config.User}}' qc-staging-app                                         # healthy, user non-root
docker exec qc-staging-app id                                                                                              # uid=1000(bun)
docker stats --no-stream; free -h
```

Lewat Cloudflare (setelah DNS): `curl -s https://qc-dev.rhd.my.id/api/ping`. Perhatikan memori (`docker stats`, `free -h`) terhadap batas di rencana (T29).

## 12b. Rotasi kata sandi dan rahasia

Prinsip: **ubah di sumber yang menyimpan nilai itu DULU, baru `.env`, lalu `docker compose up -d`**. `.env` hanya dibaca compose saat `up -d` (bukan `restart`, yang memakai konfigurasi kontainer lama), dan kata sandi DB di `.env` TIDAK mengubah database: `MARIADB_ROOT_PASSWORD` hanya dipakai MariaDB saat inisialisasi volume pertama, dan pengguna aplikasi dibuat manual (langkah 8). Bila `.env` diubah lebih dulu, aplikasi baru gagal login ke DB dan rollback `deploy.sh` (yang hanya mengganti tag) tidak menolong: kode 4. Karena itu `deploy.sh` menjalankan **preflight kredensial DB** sebelum mengubah apa pun (kontainer DB berjalan: `docker exec ... mariadb ... SELECT 1` dengan kata sandi lewat env `MYSQL_PWD`); `.env` yang tak cocok = kode keluar 2, tidak ada yang diubah. Jangan menulis kata sandi di argumen perintah (tampak di `ps`) maupun riwayat shell.

- **Kata sandi DB aplikasi (`QC_DB_PASSWORD`)**: (1) di database dulu, lewat root: `docker exec -it <QC_NAME>-db mariadb -uroot -p` (prompt kata sandi) lalu `ALTER USER 'qc_dev'@'%' IDENTIFIED BY '<baru>';` (nama pengguna = `QC_DB_USER`); (2) ubah `QC_DB_PASSWORD` di `.env`; (3) `docker compose up -d` (membuat ulang `qc-app` dengan `DATABASE_URL` baru). Tidak ada variabel `MARIADB_PASSWORD` di stack ini. JANGAN `.env` dulu.
- **Kata sandi root DB (`MARIADB_ROOT_PASSWORD`)**: `ALTER USER 'root'@'localhost' IDENTIFIED BY '<baru>';` (dan `'root'@'%'` bila ada) lebih dulu, baru ubah `.env`. Perubahan `.env` saja tidak mengubah root di volume yang sudah ada. `qc-app` tidak memakai root.
- **Pengguna `qc_restore`** (`docs/setup-google.md` S8): kata sandinya tidak ada di `.env`; `ALTER USER 'qc_restore'@'%' IDENTIFIED BY '<baru>';` di database, lalu pakai nilai baru pada `RESTORE_DATABASE_URL` saat pemulihan. `QC_TEST_DB_PASSWORD` (pengguna tes) diperlakukan sama: database dulu, lalu `.env`.
- **`SESSION_SECRET`**: cukup ubah di `.env` lalu `docker compose up -d`; EFEK: semua sesi login keluar (pengguna masuk ulang) DAN semua tautan bertanda tangan laporan rusak Serial Number (`/laporan/<token>`) berhenti berlaku (kunci tautan diturunkan dari rahasia ini; spek Serial Number butir 49 dan 52).
- **`SYNC_API_TOKEN`**: variabel dihapus (2026-11-08, modul sinkron QC Desktop dihapus). Baris itu di `.env` VPS boleh dibuang kapan saja; yang masih ada tidak berbahaya (diabaikan).
- Setelah mengubah `.env` apa pun: `docker compose up -d` (bukan `restart`), lalu pastikan sehat (`docker inspect --format '{{.State.Health.Status}}' <QC_NAME>-app`).

## 13. Ringkasan pembatalan

| Langkah | Pembatalan |
|---|---|
| 3 direktori | hapus direktori baru |
| 4 berkas | hapus berkas yang disalin |
| 5 .env | hapus `.env` |
| 6 kunci Google | hapus berkas kunci |
| 7 image | `docker rmi`, hapus `build/` |
| 8 stack | `docker compose down` (tanpa `-v`); `-v` hanya untuk menghapus data staging |
| 9 kunci SSH | hapus baris `authorized_keys` (cadangan di `backup/`), hapus kunci di `ci-keys` |
| 10 nginx | hapus symlink, `nginx -t && nginx -s reload`, hapus berkas |
| 11 DNS/OAuth | hapus rekaman/URI (pemilik) |

## 14. Pindah ke server/pengguna lain

Checklist (bukan implementasi; server kantor dibangun nanti). Tidak ada kode yang terikat ke `root` atau `/root/apps/qc-app`: `deploy.sh` menurunkan folder instalasinya dari lokasi skrip, dan bawaan `QC_SECRETS_DIR` adalah `./secrets` (relatif terhadap folder compose). Keputusan pemilik 2026-11-07 (spek §19 butir 11).

- [ ] **Folder instalasi** `<INSTALL_DIR>` bebas (mis. `/srv/qc-app` atau `~deploy/qc-app`), dimiliki pengguna deploy; salin `deploy.sh` ke `<INSTALL_DIR>/deploy.sh` dan `compose.yml`, `mariadb/qc.cnf`, `.env` ke `<INSTALL_DIR>/<env>/` seperti langkah 3-5 (ganti awalan jalurnya).
- [ ] **Pengguna deploy** non-root: masuk ke grup `docker` (setara akses root atas host; karena itu kuncinya TETAP `restrict,command=` dan hanya menjalankan `deploy.sh`), `docker login ghcr.io` DENGAN pengguna itu (kredensial di `~/.docker/config.json`-nya, bukan `/root/.docker`).
- [ ] **`authorized_keys` milik pengguna deploy** (`~pengguna/.ssh/authorized_keys`): tulis ulang `command="<INSTALL_DIR>/deploy.sh --only <env>"` dengan jalur mutlak baru; kunci lama di server lama dicabut. `PermitRootLogin` tak relevan lagi bila root tidak dipakai; pastikan `PasswordAuthentication no` bagi pengguna itu.
- [ ] **Secret GitHub** per environment: `DEPLOY_USER` (pengguna baru), `DEPLOY_HOST`, `DEPLOY_PORT`, `DEPLOY_HOST_KEY` (kunci host server baru; verifikasi sidik jarinya lewat jalur lain sebelum disimpan), dan `DEPLOY_SSH_KEY` (pasangan baru). Validasi `DEPLOY_USER` di workflow sudah umum (`^[a-z_][a-z0-9_-]{0,31}$`).
- [ ] **`.env`** di `<INSTALL_DIR>/<env>/`: `QC_SECRETS_DIR` biarkan bawaan (`./secrets`) atau isi jalur mutlak/relatif yang benar; berkas `google-sa.json` berpemilik uid 1000 seperti langkah 6.
- [ ] **nginx/DNS/OAuth**: contoh `deploy/nginx/qc.conf.example` tidak memuat jalur instalasi; yang berubah hanya host/port dan sertifikat origin bila server baru. Daftarkan URI redirect OAuth untuk hostname baru.
- [ ] **Uji**: `SSH_ORIGINAL_COMMAND='deploy staging <sha>' <INSTALL_DIR>/deploy.sh --dry-run` (melaporkan `root=<INSTALL_DIR>`), lalu satu deploy nyata dari Actions.
- [ ] **Ringkas migrasi (HANYA atas permintaan pemilik; keputusan 2026-11-23, spek migrasi VPS §19 butir 25)**: server kantor dibangun dari migrasi dasar yang hanya berisi `CREATE`, tetap berupa beberapa file per tabel atau fitur (BUKAN satu file tunggal; koreksi pemilik 2026-11-23), menggantikan seluruh rantai migrasi. Urutan: (1) beri tag pada commit sebelum ringkasan; (2) tulis migrasi dasar per tabel atau fitur dari skema produksi (kolom, indeks, kolom turunan, kunci asing langsung di tiap `CREATE TABLE`; tanpa pernyataan data; indeks buatan kode seperti `serials_serial_live` ikut ditulis; nama file berformat `YYYYMMDDHHMMSS_nama.sql` karena format `NNNN_` dibekukan; stempelnya naik menurut ketergantungan kunci asing, mis. `postels` sebelum `items`, supaya tidak perlu `ALTER`, dan lebih besar daripada semua migrasi yang ada; migrasi dari cabang yang belum di-merge diberi stempel ulang sesudah migrasi dasar terakhir, kalau tidak ia berjalan lebih dulu di basis data kosong dan dapat gagal; daftar `LEGACY_MIGRATIONS` di `scripts/migration-names.test.ts` ikut disesuaikan); (3) tes membangun database dari rantai lama dan dari migrasi dasar lalu membandingkan `SHOW CREATE TABLE` semua tabel, HARUS identik; (4) muat data ke server kantor: disarankan data-saja ke database yang dibuat dari migrasi dasar. Bila memakai dump penuh, ganti isi `schema_migrations` dengan nama-nama file migrasi dasar (hapus semua nama lama sebelum start pertama), kalau tidak deploy berikutnya ditolak `deploy.sh` kode 6 (lihat "Menyalin `deploy.sh` baru", langkah 5). JANGAN men-deploy image berisi migrasi dasar ke VPS yang `schema_migrations`-nya masih berisi nama lama.

### Menyalin `deploy.sh` baru (pagar downgrade skema, rilis semver bagian 3)

**Salin lagi untuk nama migrasi berstempel waktu (2026-12-03).** `schema_guard` kini menerima `YYYYMMDDHHMMSS_nama.sql` selain `NNNN_nama.sql`. Salin `deploy/deploy.sh` terbaru ke VPS SEBELUM merge PR yang membawa perubahan ini (langkah 1-3 di bawah berlaku; pembatalan = kembalikan `deploy.sh.bak`). Skrip lama yang tertinggal tidak mengganggu deploy naik atau pengembalian otomatis; ia hanya menolak (kode 6, juga dengan `allow-schema-downgrade`) downgrade manual yang melewati migrasi berformat baru yang sudah diterapkan. Rincian: `docs/ci-cd.md`, "Perubahan berkas deploy".

`deploy.sh` TIDAK dibawa CI. Perubahannya (`schema_guard`, kode keluar 6, ekor perintah ` allow-schema-downgrade`, batas panjang perintah 96) hanya berlaku setelah pemilik menyalinnya ke VPS, dan HARUS dilakukan sebelum PR yang menambah `deploy-tag.yml` di-merge ke `main`. Langkah (pemilik, bukan agen), untuk `staging` lalu `production` (satu skrip dipakai kedua lingkungan, di `<INSTALL_DIR>/deploy.sh`):

0. **Periksa dulu `schema_migrations`** (di staging dan production): `docker exec -e MYSQL_PWD <NAME>-db mariadb -N -u<user> <db> -e 'SELECT name FROM schema_migrations ORDER BY name'` (kata sandi lewat env, jangan di argumen) lalu bandingkan dengan `ls /app/server/migrations` di image yang SEDANG berjalan (`docker run --rm --pull never --network none --entrypoint ls <image-berjalan> /app/server/migrations`). Semua nama di basis data harus ada di image itu: nama yang tak ada di image berjalan (migrasi yang kemudian diganti nama atau di-revert, atau sisa downgrade berizin) membuat deploy BERIKUTNYA berkode 6 walau dengan izin, karena berkasnya dianggap contract (tak terbaca di image berjalan).
1. Cadangkan skrip lama: `cp -p <INSTALL_DIR>/deploy.sh <INSTALL_DIR>/deploy.sh.bak`.
2. Salin berkas dari repositori (`deploy/deploy.sh` pada commit yang akan di-merge), pertahankan izin eksekusi dan pemilik pengguna deploy.
3. Uji tanpa efek: `SSH_ORIGINAL_COMMAND='deploy staging <sha-40-heksa>' bash <INSTALL_DIR>/deploy.sh --dry-run` harus menyebut "pagar downgrade skema"; lalu `SSH_ORIGINAL_COMMAND='deploy staging <sha-40-heksa> allow-schema-downgrade' bash <INSTALL_DIR>/deploy.sh --dry-run` harus berkode keluar 0.
4. Prasyarat pagar: image yang SEDANG berjalan harus ada di Docker lokal (tag di `.env`), karena baris pertama migrasi yang akan dilewati dibaca dari sana; pembersihan image (`QC_KEEP_IMAGES`, bawaan 3) tidak menghapusnya. `deploy.sh` baru juga memakai `docker run --rm --pull never --network none --entrypoint ls|head` pada image target dan berjalan; pengguna deploy sudah berhak menjalankan docker.
5. **Pemulihan bila deploy terkunci kode 6 karena nama migrasi basi** (pesan: "migrasi <nama> tak terbaca dari image yang sedang berjalan"): pastikan benar bahwa migrasi itu memang tak lagi ada di kode mana pun (mis. sisa downgrade berizin ke versi lama, atau migrasi yang diganti nama), pastikan skemanya tak lagi dipakai, lalu hapus barisnya secara manual: `DELETE FROM schema_migrations WHERE name = '<nama>'` (satu per satu; bukan `TRUNCATE`). Bila migrasi itu ternyata masih dibawa image yang akan datang, jangan dihapus: deploy ke image yang membawanya. Pagar sengaja tidak memulihkan diri sendiri (keputusan 2026-11-18: perubahan aturan "tak terbaca = contract" menunggu keputusan pemilik; reviewer bagian 3 merekomendasikan mencari penanda di image lokal lain).
6. Pembatalan: kembalikan `deploy.sh.bak`. `deploy.sh` lama menolak ekor ` allow-schema-downgrade` dengan kode 2 dan tidak punya pagar; deploy biasa tetap berjalan.

## 15. Spesifikasi server minimum (rekomendasi 2026-11-24)

Acuan saat memilih atau memindahkan mesin (bagian 14). Ini REKOMENDASI agen atas permintaan pemilik, bukan keputusan pemilik: dasarnya pengukuran nyata di VPS bersama pada 2026-11-24 (sekitar 15 pengguna) dan angka pertumbuhan dari audit kueri; perkiraan pertumbuhannya asumsi, bukan data. Berlaku untuk mesin yang menjalankan `qc-app`, `qc-db`, dan nginx; staging sebaiknya di mesin lain atau dimatikan saat tidak dipakai.

**Pemakaian nyata (VPS bersama, 2026-11-24):** mesin 2 vCPU, RAM 3,9 GB, swap 2 GB (terpakai ~94% saat tumpukan lain masih hidup), disk 38 GB (85% terpakai bersama aplikasi lain). Datadir database production 609 MB (data 238 MB + indeks 179 MB; ~208 ribu serial), staging 168 MB. `qc-app` ~50 MB RAM per lingkungan (batas 256 MB). Cadangan lokal 3 berkas ~30-35 MB (terkompres). Image `qc-app` 211 MB (3 tag disimpan) dan `mariadb:11.8` 458 MB. Volume foto bukti 0 B.

| | Minimum (cukup untuk beban sekarang) | Disarankan (aman sampai sekitar 10x data) |
|---|---|---|
| CPU | 2 vCPU | 4 vCPU |
| RAM | 4 GB + swap 2 GB | 8 GB + swap 2 GB |
| Disk | 40 GB SSD/NVMe | 80 GB NVMe |
| `QC_DB_MEM_LIMIT` | `1g` | `3g` |
| `QC_DB_BUFFER_POOL` | `512M` | `1500M` sampai `2G` |
| `QC_DB_ARIA_CACHE` | `64M` | `128M` |

Tiga variabel `QC_DB_*` diisi di `.env` mesin itu (bagian 5; nilai kosong = bawaan VPS bersama 512m/256M/32M, rinci di `docs/ci-cd.md` catatan 2026-11-24); tanpa mengubah kode. Untuk mesin 4 GB tanpa staging, nilai paling aman `1g` / `512M` / `64M`; untuk mesin 2 GB (tidak disarankan, tanpa staging di mesin yang sama) `512m` / `256M` / `32M`.

**Alasan angka:**
- **RAM 4 GB, bukan 2 GB.** Sistem operasi, Docker, nginx, dan SSH ~0,6-0,8 GB; `qc-app` ~0,1-0,25 GB; database ~0,7-0,9 GB (buffer pool 512M, Aria 64M, sampai 40 koneksi, proses dasar); sisanya cache sistem file untuk datadir. Totalnya ~1,8-2,3 GB. Pada 2 GB database akan masuk swap, seperti di VPS bersama (production sempat ~365 MB di swap, diukur 2026-11-22).
- **Buffer pool seukuran data panas, bukan sebesar mungkin.** Audit memperkirakan `serials` pada 10x data (~2 juta serial) menjadi ~720 MB data + ~950 MB indeks, sehingga buffer pool 1,5-2 GB menutup sebagian besar bacaan.
- **Cache Aria kecil.** Hanya menampung hasil antara kueri besar (bukan data) dan tidak melepas memori setelah terisi; naikkan hanya bila `Created_tmp_disk_tables` tinggi.
- **CPU 2 vCPU minimum.** Kueri daftar dan widget dashboard terikat CPU (1-3 detik sebelum perbaikan indeks) dan dashboard menjalankan sampai 4-6 widget bersamaan (`DB_POOL_SIZE`, `docs/ci-cd.md`); satu vCPU membuat semuanya antre.
- **Disk 40 GB.** Sistem operasi 8-10 GB, database 0,6 GB sekarang dan 2-6 GB pada 10x, cadangan lokal 3x ukuran dump (~100 MB sekarang, ~300 MB pada 10x), image Docker ~2 GB, volume foto sementara (batas 2 GiB, `PROOF_STAGING_MAX_BYTES`), log; sisakan bebas minimal 30%. Wajib SSD/NVMe: kueri yang memindai ratusan ribu baris tidak layak di HDD.

**Syarat lain:** Ubuntu LTS dengan Docker (Compose v2) dan nginx; keluar ke internet untuk Google Drive/Sheets, SMTP, dan GHCR; masuk hanya 80/443 lewat Cloudflare dan SSH dengan kunci saja; jam sistem tersinkron (NTP) karena masa berlaku token dan sesi bergantung padanya; cadangan di luar mesin sudah ada lewat Google Drive.

**Hindari:** berbagi mesin dengan tumpukan lain yang boros memori (ERP/Frappe, database lain): itu penyebab VPS bersama kekurangan RAM (RAM tersedia naik dari 1,4 GB ke 2,1 GB setelah Frappe dimatikan pada 2026-11-24); menjadikan swap sebagai kapasitas (hanya jaring pengaman); menjalankan stack dev lama (`qc-dev-db`) di mesin production.
