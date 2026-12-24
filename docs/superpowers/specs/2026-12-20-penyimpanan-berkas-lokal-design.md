# Penyimpanan berkas di server (driver lokal) dan ukuran gambar sesuai permintaan

Status: diterapkan di cabang `feat/local-server-storage` (belum di-merge). Dibuat 2026-12-20; keputusan pemilik di bagian 6 dan 7. Bagian 4 (dampak web, Task 8) dikerjakan terpisah mengikuti spek ini.

## 1. Latar belakang dan keputusan

Rencana pindah ke server kantor. Semua berkas sekarang di Google Drive. Keputusan pemilik produk 2026-12-20:

1. Berkas biasa (gambar, lampiran, foto bukti, PDF hasil Form QC, blob Country Lock) disimpan di disk server lewat driver `local`. Driver `drive` tetap ada untuk berkas lama dan sebagai pilihan.
2. Tetap di Drive: ekspor PDF/PNG Manual Book (`qr_designs.export_pdf_drive_id`, `export_png_drive_id`, folder `QR_FOLDER_ID`), PDF sumber QR (`qr_documents`, folder `QR_DOC_FOLDER_ID`, dibagikan lewat link publik karena dibuka dari hasil scan QR), dan cadangan DB (`BACKUP_FOLDER_ID`). Alasan: dibagikan ke tim percetakan dan pembuka QR di luar kantor.
3. Berkas disajikan lewat server berdasarkan id berkas (ULID), izin diperiksa sebelum cache. Tidak diserahkan langsung ke nginx.
4. Satu URL per berkas dengan parameter ukuran: `GET /files/{id}?size=thumb|original|<n>`. Resize di server dengan `sharp`.
5. Thumbnail tidak lagi disimpan sebagai BLOB di DB.
6. Penyapu unggahan yang tidak pernah ditautkan ikut dikerjakan di perubahan ini.

## 2. Fakta kode saat ini (diperiksa 2026-12-20)

- Tabel `files` (`0001_baseline.sql`): `id`, `drive_id`, `mime`, `size`, `width`, `height`, `owner_type`, `owner_id`, `status` (`active` | `pending_delete`). `owner_type` = `item`, `qrlogo`, `sticker`, `stickerguide`, `postel`, `serial`, `serialproof`, `serialqc`, `serialreport`.
- Penunjuk ke `files`: `stickers.file_id`, `serial_proof_photos.file_id`, `serial_qc_results.pdf_file_id`, `postels.attachments` (JSON), `qr_designs.logo_file_id`, `qr_defaults.logo_file_ids` dan `default_logo_id`, rujukan `qcfile:<id>` di Markdown.
- Id Drive disimpan langsung di luar `files`: `qr_designs.export_*_drive_id`, `qr_documents.drive_id` (tetap Drive), `cl_blobs.drive_file_id` (beralamat sha256, ikut driver).
- `sticker_guide_images.thumb` adalah `MEDIUMBLOB` (maks. 40 KB, dibuat klien) dengan rute `stickerGuides.thumbnail`.
- Hapus berkas = dua langkah: tandai `pending_delete`, lalu `purgePendingFiles` (dipanggil job `cleanup_qr`) membuang berkas dan baris. Unggahan yang belum ditautkan (`owner_type = ''`, `status = 'active'`) hanya dibatasi `MAX_UNATTACHED_UPLOADS` per pengguna; belum ada penyapu.
- Baca isi lewat `cachedFileContent` (`core/file-cache.ts`); `files.get` ber-ETag id dan cache `immutable`.
- Image runtime: `oven/bun:1.4.2-alpine`. Uji 2026-12-20: `sharp@0.35.6` terpasang dan me-resize di image itu (binary prebuilt musl, tanpa compiler).

## 3. Rancangan

### 3.1 Antarmuka `FileStore`

Satu antarmuka di `server/src/core/file-store/`: `put(key, stream|bytes)`, `get(key, range?)` (aliran), `delete(key)`, `exists(key)`, `list(prefix)`. Dua implementasi:

- `DriveFileStore`: membungkus `BridgeClient` yang sudah ada (tidak ada perubahan perilaku).
- `LocalFileStore`: akar `FILES_DIR`.

Pemilih driver per berkas dibaca dari kolom `files.storage`. Driver untuk unggahan BARU ditentukan satu konfigurasi global `FILES_STORAGE_DEFAULT` (bawaan `drive`, keputusan pemilik bagian 6 butir 2; bukan per `owner_type`). Yang tetap Drive (bagian 1 butir 2) memang tidak memakai `files`.

### 3.2 Skema (migrasi baru, expand-only)

- `files.storage VARCHAR(8) NOT NULL DEFAULT 'drive'` (berkas lama otomatis `drive`).
- Berkas lokal: `drive_id` diisi kosong, lokasi diturunkan dari `id`.
- `cl_blobs.storage VARCHAR(8) NOT NULL DEFAULT 'drive'`; blob lokal disimpan di `blobs/<2 huruf pertama sha256>/<sha256>`. Migrasi: `20261220110332_files_storage.sql`. Skrip pemindah TIDAK mengosongkan `cl_blobs.drive_file_id` (berkas Drive blob tetap terlindung dari penyapu blob yatim sampai operator menghapusnya).
- Kolom `sticker_guide_images.thumb` dan `thumb_mime`: dibuang oleh migrasi contract terpisah (`-- qc:contract`) di rilis berikutnya, setelah tak ada image yang membacanya.

### 3.3 Tata letak disk

```
$FILES_DIR/
  objects/<2 karakter terakhir id>/<id>      berkas asli
  derived/<id>/<lebar>.webp                  hasil resize (dibuat malas)
  blobs/<2 huruf sha256>/<sha256>            blob Country Lock
  tmp/                                       *.partial
```

- Jalur selalu diturunkan dari id ULID (`isUlid`) atau sha256 tervalidasi. Tidak pernah dari input pengguna, sehingga path traversal tertutup. Ekstensi tidak dipakai di nama; tipe dari kolom `mime`.
- Tulis atomik: tulis ke `tmp/<id>.partial` di filesystem yang sama, `fsync`, lalu `rename`. Verifikasi `size` dan sha256/md5 sebelum rename. Berkas `.partial` lebih tua dari 1 jam disapu.

### 3.4 Parameter ukuran

`files.get` mendapat query opsional `size` (aditif, tanpa id `@2`):

- tanpa `size` atau `original`: perilaku sekarang.
- `thumb`: alias lebar 320.
- angka: dibulatkan ke atas ke daftar tetap `FILE_SIZES = [160, 320, 640, 1280]`; lebih besar dari 1280 = 400.
- Hanya gambar. PDF atau non-gambar dengan `size` = 400 `VALIDATION`.

Perilaku: izin dan pemeriksaan pemilik SAMA dengan berkas asli dan dilakukan sebelum cache. Hasil resize ditulis ke `derived/<id>/<lebar>.webp` sekali (kunci per berkas+lebar agar permintaan serentak tidak menggandakan kerja), disajikan `image/webp`, `fit: inside`, `withoutEnlargement: true`, `limitInputPixels` 50 juta. ETag = `<id>-<lebar>`; `Cache-Control` `immutable` (berkas asli tak pernah berubah). Gambar yang lebih kecil dari lebar sasaran tidak diperbesar tetapi tetap di-encode WebP dan disimpan sebagai varian (ETag varian tetap `<id>-<lebar>` menurut lebar yang diminta setelah pembulatan). Berkas asli di Drive juga mendapat varian di `derived/` lokal bila `FILES_DIR` ada. Di atas 1280 = `VALIDATION` (bukan dijepit ke 1280).

Dependensi baru: `sharp` di `server/package.json`. Batas keamanan: daftar ukuran tetap (tidak ada lebar bebas), batas piksel masukan, satu resize per kunci pada satu waktu, dan batas konkurensi resize global kecil (bawaan 2).

### 3.5 Penghapusan dan penyapu

- `FileStore.delete` untuk berkas lokal menghapus `objects/.../<id>` DAN seluruh `derived/<id>/`. Semua jalur hapus yang ada (`purgePendingFiles`, `postel/attachments`, `guide-service`) otomatis ikut karena memakai satu fungsi pembuangan.
- Penyapu baru `sweepUnattachedUploads` (di `schedulerTick`, jam-an; audit `files.sweep_unattached`): berkas `owner_type = ''`, `status = 'active'`, `created_at` lebih tua dari 7 hari ditandai `pending_delete` (lalu dibuang oleh `cleanup_qr`). Audit satu baris ringkasan. Masa tenggang 7 hari jauh di atas lama mengisi form.
- Penyapu `sweepOrphanDerived`: folder `derived/<id>` yang `id`-nya tak ada di `files` (jaring pengaman bila server mati di tengah hapus), dan `tmp/*.partial` lebih tua dari 1 jam.

### 3.6 Kuota dan cadangan

- Peringatan disk: surel (jalur `alert.ts` yang ada) bila ruang bebas `FILES_DIR` di bawah `FILES_DISK_ALERT_PERCENT` (bawaan 15%).
- Cadangan berkas lokal ke luar server adalah tanggung jawab operasi, bukan aplikasi. Dicatat di `docs/deploy-vps.md`: bind mount (bukan named volume) agar dapat dicadangkan dengan `rsync` atau `restic` dari host.

### 3.7 Docker dan konfigurasi

- Compose: bind mount `${QC_FILES_DIR:-./files}:/app/files` pada `qc-app` (`create_host_path: false`: compose gagal bila folder belum ada); folder host dimiliki UID 1000:1000 (user `bun` di container). Image membuat `/app/files` milik `bun` agar jalan tanpa mount.
- Variabel baru di `config.ts`, `deploy/compose.yml`, `deploy/.env.example`: `FILES_DIR`, `FILES_STORAGE_DEFAULT`, `FILES_DISK_ALERT_PERCENT`. Dijaga `deploy-files.test.ts`. Harus diisi manual di `.env` server SEBELUM push yang men-deploy.

### 3.8 Migrasi berkas lama

Tanpa migrasi massal saat rilis: berkas lama tetap `storage = 'drive'` dan terbaca seperti biasa; berkas baru masuk lokal. Skrip operator opsional `server/scripts/migrate-files-to-local.ts` (dry-run bawaan, `--apply --confirm-database <skema>`, `--limit`, `--include-blobs`) memindahkan berkas Drive ke lokal satu per satu dengan verifikasi md5 lalu mengubah `storage`.

## 4. Dampak ke web

- Pustaka gambar stiker memakai `files.get?size=thumb` menggantikan `stickerGuides.thumbnail`. Klien tidak lagi membuat thumbnail (`modules/files/thumbnail.ts` dibuang); `stickerGuides.upload` tidak lagi menerima bagian `thumbnail`.
- `GridView`, galeri foto bukti, dan lampiran memakai `?size=` yang sesuai agar tidak mengunduh berkas penuh.
- Rute `stickerGuides.thumbnail` ditandai deprecated mengikuti kebijakan versi API (deprecated, rilis, tunggu >= 24 jam, hapus dengan catatan `RETIRED_ROUTES`).

## 5. Pengujian

- `LocalFileStore`: tulis atomik, `.partial` yatim, path traversal (id tak valid ditolak), hapus membuang `derived/`.
- Resize: ukuran dibulatkan ke daftar, tanpa perbesaran, PDF ditolak, gambar bom ditolak oleh batas piksel, serentak = satu hasil.
- Izin: `?size=` tidak melonggarkan izin berkas asli (uji tiap cabang `owner_type`).
- Penyapu: unggahan yatim 7 hari ditandai, yang ditautkan tidak; derived yatim dibuang.
- Build image di Docker lokal dan `--smoke` yang memuat `sharp`.

## 6. Keputusan pemilik produk (2026-12-20)

1. Preview Manual Book ikut driver lokal (tampilan di aplikasi saja). Ekspor PDF/PNG dan PDF sumber QR tetap Drive.
2. `FILES_STORAGE_DEFAULT` bawaan `drive`; `local` dinyalakan lewat `.env` saat server kantor siap. Pemilihan per berkas tetap lewat `files.storage`.
3. Skrip pemindah `server/scripts/migrate-files-to-local.ts` dibangun di perubahan ini (bagian 3.8), bukan menunggu hari pindah.
4. Lokasi penyimpanan lokal: bind mount ke folder nyata di host (`QC_FILES_DIR`), bukan named volume Docker (bagian 3.7).
5. Gambar unggahan (`files.upload`) yang header dimensinya tidak terbaca DITOLAK (`VALIDATION` "Dimensi gambar tidak terbaca"), tidak lagi memakai klaim klien. Disetujui pemilik produk 2026-12-20. Alasan: selaras lampiran Postel dan pustaka gambar stiker; klaim klien tak boleh dipercaya. Mengubah butir lama di spek `2026-11-22-revisi-tampilan-lanjutan-2-design.md` (sudah diperbarui).
6. Penyapu berkas yatim di `objects/` (`sweepOrphanObjects`, `schedulerTick`): berkas asli tanpa baris `files` dan terakhir berubah > 24 jam dibuang; baris berstatus apa pun dianggap ada. Atas permintaan pemilik produk 2026-12-20 ("benar-benar memastikan bersih dari berkas yatim"); sebelumnya sempat ditunda karena kasusnya langka.

## 7. Catatan penerapan (2026-12-20)

- Bagian 3.3 diterapkan sebagaimana ditulis; nama berkas `.partial` memuat sufiks acak (`<key>.<uuid>.partial`) agar penulisan serentak tak bertabrakan.
- Ekspor Sheets (`exports.sheets`) memuat kolom `storage` tabel `files`.
- Keputusan pemilik 2026-12-20: TIDAK ada variabel `QC_UID`/`QC_GID`; folder host dimiliki UID 1000:1000 (user `bun`), dibuat manual lewat `install -d -o 1000 -g 1000`.
- Bagian 4 (web): `stickerGuides.thumbnail` ditandai deprecated per rute lewat `DEPRECATED_ROUTES` (mekanisme baru di `shared/api-versions.ts` karena `API_GROUP_VERSIONS` hanya per kelompok; disetujui pemilik produk 2026-12-20); `stickerGuides.upload` menerima thumbnail opsional dan mengabaikannya; kolom `thumb`/`thumb_mime` dibuang migrasi contract di rilis berikutnya (Task 8).

Tidak ada pertanyaan terbuka.

- 2026-12-21 (disetujui pemilik produk): batas memori `qc-app` di `deploy/compose.yml` diatur lewat `QC_APP_MEM_LIMIT` (bawaan `256m`, sama seperti sebelumnya), karena resize gambar dengan `sharp` menambah kebutuhan memori.
