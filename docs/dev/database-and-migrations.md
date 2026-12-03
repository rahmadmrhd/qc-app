# Basis data dan migrasi

Server memakai MariaDB 11.8. Pemasangan DB lokal dari nol ada di [getting-started.md](getting-started.md); dokumen ini
menjelaskan konfigurasi, skema, migrasi, dan cara kode berbicara dengan basis data.

## Menyiapkan DB lokal (ringkas)

Pakai salah satu jalur. Perintahnya sama di PowerShell dan bash kecuali disebut lain.

**A. Docker (bawaan, port 3307).**

```powershell
bun run qc env:init      # membuat server/.env dan server/.env.test
bun run qc db:up         # menyalakan MariaDB lokal dan menunggu siap
bun run qc doctor        # memeriksa lingkungan
bun run db:seed          # migrasi + data contoh
bun run dev
```

**B. MariaDB 11.8 pasangan sendiri, tanpa Docker (port 3306).**

Pasang MariaDB 11.8 dengan pengaturan dari `deploy/mariadb/qc.cnf`, lalu:

```powershell
bun run qc env:init --native
$env:QC_DB_ADMIN_PASSWORD = '<kata sandi admin MariaDB-mu>'
bun run qc db:provision
Remove-Item Env:QC_DB_ADMIN_PASSWORD
bun run qc doctor
```

```bash
QC_DB_ADMIN_PASSWORD='<kata sandi admin MariaDB-mu>' bun run qc db:provision
```

- Tanpa `QC_DB_ADMIN_PASSWORD`, perintah itu bertanya secara tersembunyi (hanya di terminal interaktif). Kata sandi
  tidak diterima sebagai argumen.
- Akun admin bawaan `root` (`--admin-user` untuk mengganti). Host selain loopback butuh `--allow-remote` (itu hanya
  memeriksa alamat yang dihubungi, bukan alamat yang didengarkan server).
- **Pasang `bind-address=127.0.0.1` di bagian `[mysqld]`** (Windows: `my.ini`; Linux: `my.cnf` atau `conf.d`), lalu
  restart layanannya. `qc.cnf` tidak memuatnya, dan pemasang MariaDB di Windows umumnya mendengarkan di semua antarmuka,
  sedangkan akun `qc_dev` dan `qc_test` ber-host `%` dengan kata sandi yang tertulis di repositori. `db:provision` dan
  `qc doctor` memperingatkan (bukan menggagalkan) bila server mendengarkan di luar loopback.
- Di Linux yang akun `root`-nya memakai `unix_socket`: `sudo mariadb < deploy/mariadb/local-init.sql`, lalu
  `bun run qc env:init --native` dan `bun run qc doctor`.
- `--dry-run` menampilkan rencana tanpa menulis apa pun.

**C. Terowongan SSH (`bun run db:tunnel`, port 33063).** Hanya untuk pemilik proyek (`bun run qc env:init --tunnel`,
lalu isi sendiri kata sandi bertanda `GANTI`).

Perintah lain:

```powershell
bun run qc db:status          # status kontainer lokal dan uji koneksi dari server/.env
bun run qc db:down            # mematikan; data tetap ada
bun run qc db:down --volumes  # mematikan dan MENGHAPUS data
bun run qc db:reset --yes     # hapus data lalu buat ulang dari nol
bun run qc db:up --port 3310  # port lain (atau variabel QC_LOCAL_DB_PORT)
```

Bila memakai port lain, samakan `DB_PORT` di `server/.env` dan `QC_TEST_DB_PORT` di `server/.env.test`. `db:reset`
tanpa `--port` memakai `QC_LOCAL_DB_PORT`, lalu `DB_PORT` di `server/.env` (hanya bila host-nya loopback dan portnya
bukan 3306 atau 33063), lalu 3307. `db:up` tidak membaca `DB_PORT`; ia hanya memperingatkan bila berbeda.
Skrip `deploy/mariadb/local-init.sql` hanya dijalankan otomatis saat volume Docker **baru**; bila skripnya berubah,
jalankan `bun run qc db:reset --yes`.

## Konfigurasi koneksi

Ada dua keluarga variabel, masing-masing punya dua bentuk (kode: `server/src/core/db-config.ts`).

| Keperluan | Berkas | Bentuk terpisah | Bentuk URL |
|---|---|---|---|
| Aplikasi | `server/.env` | `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` | `DATABASE_URL` |
| Tes | `server/.env.test` | `QC_TEST_DB_HOST`, `QC_TEST_DB_PORT`, `QC_TEST_DB_USERNAME`, `QC_TEST_DB_PASSWORD` | `QC_TEST_DB_URL` (berakhiran `/`) |

Contoh isinya ada di `server/.env.example` dan `server/.env.test.example`. Pengembangan memakai bentuk terpisah;
production, compose, dan CI memakai URL.

Aturan:

- **Jangan mengisi kedua bentuk sekaligus.**
- Bentuk terpisah wajib punya host dan username (aplikasi juga database). Port kosong berarti **3306**, bukan 3307.
  Kata sandi boleh kosong.
- Host, port, username, dan database dipangkas spasinya; kata sandi tidak.
- Di berkas `.env`, nilai tanpa kutip dipotong di `#`. Kata sandi yang memuat `#` tulis dalam kutip tunggal:
  `DB_PASSWORD='sandi#aneh'`.
- Tanda `$` **wajib ditulis `\$`**, atau dihindari. Pemuat `.env` Bun mengganti `$NAMA` dan `${NAMA}` dengan isi
  variabel lain, **juga di dalam kutip tunggal**. `\$` berlaku tanpa kutip, dalam kutip tunggal, maupun kutip ganda:
  `DB_PASSWORD='sandi\$aneh'`.
- Kutip yang dibuka **wajib ditutup di baris yang sama**. Bila tidak (mis. `'sandi\'`, karena `\` membuat kutipnya tidak
  menutup) dan kutip sejenis muncul lagi di baris mana pun sesudahnya, Bun membaca semuanya sebagai satu nilai dan
  variabel di baris yang tertelan hilang.
- Variabel DB yang terkena salah satu dari dua hal itu ditolak oleh pemeriksaan awal `bun run dev`, `qc db:status`,
  `qc doctor`, dan pembacaan `server/.env.test` oleh CLI serta runner tes. `qc doctor` juga memeriksa kunci lain di
  `server/.env` dan `server/.env.test`, tetapi hanya memperingatkan. `bun run dev:server`, `bun run db:seed`, dan
  `bun test` yang dijalankan langsung **tidak bisa mendeteksinya**, karena nilai yang mereka terima sudah diubah Bun.
- Pada bentuk URL, karakter khusus pada kata sandi harus di-URL-encode (`#` = `%23`, `$` = `%24`).
- Host IPv6 boleh ditulis dengan atau tanpa kurung siku (lihat batasannya di [known-friction.md](known-friction.md)).

**Urutan menang.**

- Aplikasi (`bun run dev`): variabel lingkungan shell menang atas `server/.env`, **per variabel**. Karena digabung dulu,
  `DATABASE_URL` di shell ditambah `DB_*` di `server/.env` dihitung "dua bentuk sekaligus" dan ditolak.
- Tes, menurut CLI `qc` dan pemeriksaan awal runner (`bun run --cwd server test`): sumber pertama yang memuat **salah
  satu** `QC_TEST_DB_*` menang seluruhnya (lingkungan shell dulu, baru `server/.env.test`). Mengekspor hanya
  `QC_TEST_DB_PORT` di shell membuat `.env.test` diabaikan dan kamu mendapat galat "belum lengkap".
- Tes, di dalam proses `bun test` dari folder `server/`: Bun memuat `.env.test` sendiri dan shell menang **per
  variabel**, jadi kedua sumber bisa tercampur. Contoh: `QC_TEST_DB_URL` di shell ditambah `QC_TEST_DB_*` di berkas
  gagal "dua bentuk", padahal `qc doctor` menyatakan baik. Kosongkan `QC_TEST_DB_*` di shell bila ragu.

**Pesan galat** hanya menyebut nama variabel, tidak pernah nilainya:

| Pesan | Arti |
|---|---|
| `<X> tidak boleh diisi bersama <Y, Z>; pilih salah satu bentuk` | URL dan bentuk terpisah terisi |
| `Konfigurasi DB terpisah belum lengkap: ... belum diisi` | host, username, atau database kosong |
| `<X> harus berbentuk mysql://pengguna:kata-sandi@host:port/skema` | URL salah (versi tes berakhiran `/`) |
| `<X> hanya boleh berisi huruf, angka, titik, garis bawah, dan strip` | host tidak sah |
| `<X> bukan alamat IPv6 yang sah` | host memuat `:` tetapi bukan IPv6 |
| `<X> harus bilangan bulat 1-65535` | port tidak sah |
| ``<X> memuat `$` tanpa escape: ...`` | tulis `\$` sebagai pengganti `$` di berkas `.env`, atau hindari `$` |
| `variabel wajib belum diisi: DATABASE_URL (atau DB_HOST, ...)` | tak satu pun konfigurasi DB terisi |
| `Konfigurasi DB tes kosong. Isi QC_TEST_DB_HOST, ...` | `server/.env.test` belum ada atau kosong |

## Skema dan hak akses

| Skema | Dipakai | Pengguna | Hak |
|---|---|---|---|
| `qc_dev` | aplikasi saat pengembangan | `qc_dev` | semua hak, hanya di `qc_dev` |
| `qc_test_template` | templat tes, dibangun ulang bila isi migrasi berubah | `qc_test` | semua hak pada skema berpola `qc_test_%` |
| `qc_test_<epoch>_<8 heksa>` | satu per proses `bun test`, dihapus setelah selesai | `qc_test` | sama |

Tidak ada hak global. Definisinya di `deploy/mariadb/local-init.sql` (lokal; kata sandi lokal juga di sana dan di
berkas hasil `env:init`) dan `deploy/mariadb/grants-dev.sql` (DB dev pemilik).

Pengaturan server DB mengikuti `deploy/mariadb/qc.cnf`: `utf8mb4`, kolasi `utf8mb4_nopad_bin` (membedakan huruf besar
dan spasi di ujung), `sql_mode` ketat, `max_connections=40`. Pada jalur Docker, `deploy/compose.dev.yml` memasang nilai
yang sama sebagai flag `command:` (kesamaannya dijaga `scripts/cli/local-files.test.ts`), jadi tetap berlaku walau
`qc.cnf` yang di-mount diabaikan MariaDB. `bun run qc doctor` dan `db:provision` memeriksa: bukan MariaDB atau versi di
bawah 11 gagal; versi 11.x selain 11.8 peringatan; kolasi, charset, atau `sql_mode` yang berbeda gagal;
`max_connections` di bawah 40 peringatan.

## Menulis migrasi

Berkas SQL ada di `server/migrations/`.

```powershell
bun run qc make:migration tambah_kolom_catatan_item
bun run qc make:migration buang_kolom_lama --contract
bun run qc make:migration contoh --dry-run
```

### Penamaan

- Baru: `YYYYMMDDHHMMSS_nama.sql`, stempel waktu **UTC** saat dibuat, nama huruf kecil, angka, dan garis bawah.
- Lama: `NNNN_nama.sql`. **Beku**: tidak ditambah dan tidak diganti nama. Cabang lama yang masih membawa
  `0052_x.sql` harus mengganti namanya.
- Nama `.sql` yang tidak sah membuat pemuatan migrasi gagal.

### Urutan penerapan

Migrator (`server/src/core/migrate.ts`) mengurutkan menurut **nama berkas** dan menerapkan **semua** yang belum tercatat
di tabel `schema_migrations`, bukan hanya yang lebih baru dari yang terakhir.

Akibatnya:

- Cabang yang terlambat di-merge, dengan stempel lebih lama, tetap diterapkan di basis data yang sudah lebih maju.
- Urutan penerapan di basis data lama bisa berbeda dari basis data baru (yang menerapkan murni menurut nama). Jangan
  menulis migrasi yang bergantung pada urutan antar cabang menurut waktu merge. Bila migrasimu bergantung pada migrasi
  lain, pastikan stempelnya lebih besar dan keduanya sudah ada di cabangmu.
- **Mengganti nama** migrasi yang sudah dijalankan membuatnya dianggap baru dan **dijalankan lagi**.
- Menyunting isi migrasi yang sudah diterapkan tidak berpengaruh pada basis data itu. Ubah skema dengan migrasi baru.

### Kapan diterapkan

- `bun run dev` (server menerapkannya saat start, sebelum mendengarkan; gagal berarti proses keluar dengan pesan
  `Migrasi <nama> gagal: ...`).
- `bun run db:seed`.
- Production dan staging: otomatis saat container `qc-app` start.

Catatan deploy: `deploy/deploy.sh` **tidak** dibawa CI. Versi yang mengenal nama berstempel waktu harus disalin ke VPS
sebelum perubahan ini di-merge. Bila terlewat, deploy naik dan pengembalian otomatis tidak terpengaruh, tetapi
downgrade manual yang melewati migrasi berformat baru ditolak skrip lama (kode keluar 6). Lihat `docs/ci-cd.md`.

### Wajib idempoten

DDL MariaDB tidak transaksional: setiap `CREATE`/`ALTER` langsung tersimpan. Migrasi yang gagal di tengah meninggalkan
sebagian perubahan, **tidak** tercatat, dan dijalankan ulang dari awal pada start berikutnya.

```sql
-- komentar di baris sendiri
CREATE TABLE IF NOT EXISTS contoh (
  id CHAR(26) NOT NULL,
  nama VARCHAR(200) NOT NULL,
  created_at VARCHAR(30) NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

ALTER TABLE items ADD COLUMN IF NOT EXISTS catatan VARCHAR(200) NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS contoh_nama ON contoh (nama);
```

Aturan lain (juga tertulis di kerangka yang dibuat generator):

- Kerangka generator berisi `SELECT 1;`: ganti dengan pernyataan sebenarnya.
- Kolom baru yang `NOT NULL` wajib punya `DEFAULT` (image lama masih menulis tanpa kolom itu).
- ID baris: ULID 26 karakter (`newId()` dari `server/src/core/id.ts`). Waktu: teks ISO UTC.
- Setiap tabel punya primary key, InnoDB, kolasi `utf8mb4_nopad_bin`.
- Komentar di baris sendiri. Jangan memakai `PREPARE` atau `SET @variabel` (ditolak pemeriksa dump pemulihan).
- Nama indeks dipakai kode untuk menerjemahkan galat duplikat. Jangan mengganti nama indeks tanpa memperbarui petanya.

### Expand lalu contract

Saat deploy gagal, image dikembalikan ke versi sebelumnya, tetapi **migrasi tidak dibatalkan**. Jadi image lama harus
tetap jalan di atas skema baru:

1. Rilis pertama (**expand**): tambah kolom atau tabel; kode baru menulisnya.
2. Rilis berikutnya (**contract**): hapus atau ganti nama yang lama, setelah tidak ada image yang memakainya.

Migrasi yang memuat `DROP`, `RENAME`, atau `CHANGE [COLUMN]` di luar komentar wajib berbaris pertama persis
`-- qc:contract`. Pagar downgrade skema tidak pernah mengizinkan migrasi berpenanda dilewati. Pemeriksaannya:
[guards.md#migrations](guards.md#migrations). Pengecualian "perbaiki ke depan" yang pernah diambil dicatat di
`CLAUDE.md` dan `docs/ci-cd.md`; pengecualian baru adalah keputusan pemilik produk.

### Sesudah membuat migrasi

1. Tabel baru: daftarkan di `RESET_TABLES` (anak lebih dulu) atau `SEED_KEPT_TABLES` di `server/scripts/seed-data.ts`
   (dijaga `server/scripts/seed.test.ts`).
2. Tabel dengan soft delete: daftarkan di `SOFT_DELETE_TABLES` (lihat di bawah).
3. Fragmen changelog: `bun run qc make:changelog server -m "feat(area): ringkasan"`.
4. Uji:

   ```powershell
   bun run qc guards --only migration-names --only migration-contract   # tanpa DB
   bun run --cwd server test src/core/migrate.test.ts                  # butuh MariaDB
   bun run --cwd server test scripts/seed.test.ts                      # butuh MariaDB
   ```

## Adaptor `Db`

Semua akses lewat `server/src/core/db.ts` (di handler: `env.DB`). Parameter selalu `?` berurutan dan nilai selalu
di-bind.

```ts
const row = await env.DB.prepare('SELECT name FROM contoh WHERE id = ?').bind(id).first<{ name: string }>();
const list = (await env.DB.prepare('SELECT id FROM contoh ORDER BY id').all<{ id: string }>()).results;

// beberapa pernyataan = SATU transaksi
await env.DB.batch([
  env.DB.prepare('UPDATE contoh SET nama = ? WHERE id = ?').bind(nama, id),
  env.DB.prepare('DELETE FROM contoh_anak WHERE contoh_id = ?').bind(id),
]);

// baca lalu tulis di dalam transaksi
await env.DB.transaction(async (tx) => {
  const current = await tx.prepare('SELECT nama FROM contoh WHERE id = ? FOR UPDATE').bind(id).first();
  // ...
});
```

- `bind` hanya menerima `null`, string, number, bigint, boolean, `Date`, dan `Uint8Array`. `undefined`, objek, dan array
  melempar `TypeError`.
- `batch` dan `transaction` mengulang sekali bila deadlock. Fungsi `transaction` tidak boleh punya efek di luar basis
  data.
- `exec()` (banyak pernyataan) hanya untuk SQL tepercaya milik migrator dan harness tes.
- Galat menjadi `DbError` dengan `kind` `duplicate`, `out_of_range`, `deadlock`, `unavailable`, atau `other`; `key` =
  nama indeks.
- `SUM` dan `COUNT` dapat kembali sebagai string: bungkus `Number()`.
- Penulisan yang bergantung pada nilai yang baru dibaca harus dijaga CAS di dalam `batch()` (`server/src/core/cas.ts`)
  atau `SELECT ... FOR UPDATE`. Rinciannya di `CLAUDE.md` bagian "Aturan server".

## Soft delete di skema

Tabel ber-soft-delete (daftar `SOFT_DELETE_TABLES` di `server/src/core/soft-delete.ts`) punya:

```sql
deleted_at VARCHAR(30) NOT NULL DEFAULT '',   -- '' = hidup; ISO UTC = terhapus
deleted_by VARCHAR(254) NOT NULL DEFAULT ''
```

- `''`, bukan `NULL`, karena `NULL` tidak dijaga indeks unik.
- Indeks unik yang memuat kunci record diberi akhiran `_live` dan kolom terakhirnya `deleted_at`, mis.
  `UNIQUE KEY contoh_nama_live (nama, deleted_at)`. Nama dasarnya (tanpa `_live`) dipakai peta konflik.
  Indeks yang tidak unik jangan diberi akhiran itu (satu pengecualian lama: `handovers_board_live`).
- Tabel anak yang bergantung pada induk ber-soft-delete didaftarkan di `CHILD_PARENTS`
  (`server/src/core/soft-delete-scan.ts`).
- Baca dengan `${liveWhere('alias')}`; hapus, pulihkan, dan penjaganya memakai helper di `soft-delete.ts`.
- Penjaga: `server/src/core/soft-delete-migration.test.ts` (skema, butuh DB) dan
  [guards.md#soft-delete](guards.md#soft-delete) (kueri, tanpa DB).

## Data contoh (seed)

```powershell
bun run db:seed
```

- **Peringatan:** seed mengosongkan semua tabel di `RESET_TABLES` pada `qc_dev` (serial, laporan, notifikasi, dan data
  lain) sebelum mengisi data contoh. `settings` (kecuali kunci `COUNTRYLOCK_FIRMWARE_SEEDED`) dan `schema_migrations`
  tidak disentuh.
- Hanya berjalan bila konfigurasi menunjuk skema bernama `qc_dev`.
- Menerapkan migrasi dulu, lalu menulis data dalam satu `batch()`.
- Email admin dan pengguna dev diambil dari `DEV_LOGIN_EMAIL`. Skripnya juga menerima `--email=<alamat>`:

  ```powershell
  cd server
  bun run scripts/seed-dev.ts --email=dev@example.test
  ```

- Setelah selesai: `bun run dev`, lalu buka `http://localhost:3000/auth/dev-login`.
