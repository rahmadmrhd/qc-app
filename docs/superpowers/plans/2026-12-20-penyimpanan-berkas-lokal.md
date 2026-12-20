# Rencana implementasi: penyimpanan berkas lokal dan ukuran gambar sesuai permintaan

Spek: `docs/superpowers/specs/2026-12-20-penyimpanan-berkas-lokal-design.md` (keputusan pemilik 2026-12-20, bagian 6).
Cabang: `feat/local-server-storage`. Status 2026-12-20: Task 1-7 dan 9 diterapkan (Task 6 sebagian di commit `9bead5d0`, `ukuran gambar sesuai permintaan`). Satu commit per task (`feat(files): ...`). Tes server butuh MariaDB tes hidup; wajib `bun run check` hijau sebelum commit tiap task.

## Temuan kode yang membentuk rencana

Titik yang kini bicara ke Drive untuk baris `files` (semua harus lewat `FileStore`):

| Titik | Berkas | Operasi |
|---|---|---|
| Unggah gambar, baca, buang | `modules/files/service.ts` (`uploadFile`, `readFile`, `purgePendingFiles`, `purgePendingFilesById`, `deleteFiles`) | createFile, readFile, trashFile |
| Foto bukti serial | `modules/serial/proof/job.ts` (+ `sweep.ts`) | listFolder, uploadFile, deleteFile |
| PDF Form QC | `modules/serial/qc-pdf/job.ts`, `store.ts` | listFolder, uploadFile, readFile, deleteFile |
| Gambar pustaka stiker | `modules/sticker/guide-service.ts` | createFile, trashFile |
| Preview Manual Book | `modules/sticker/manual-book.ts` (`insertFileStmt`, baris `files`), unggahnya di `modules/qrcode/export.ts` | createFile |
| Lampiran Postel | `modules/postel/attachments.ts` | tandai `pending_delete` (buang lewat `purgePendingFilesById`) |
| Blob Country Lock | `modules/countrylock/blob-store.ts`, `sweep.ts`, `public-routes.ts` | uploadFile, downloadFile (Range), deleteFile, listFolder |

Catatan penting:
- `findActiveFile` (`files/repo.ts`) menolak baris ber-`drive_id` kosong. Berkas lokal tidak punya `drive_id`, jadi syaratnya harus sadar `storage`.
- `cachedFileContent`/`dropCachedFile` (`core/file-cache.ts`) berkunci `folderId + driveId` dan menyimpan base64. Tidak dipakai untuk berkas lokal (disk + page cache OS sudah cukup); tetap dipakai untuk berkas Drive.
- Ekspor PDF/PNG Manual Book dan PDF sumber QR (`qrcode/export.ts` ke `QR_FOLDER_ID`, `qr_documents`) TIDAK disentuh.
- `docker` sudah terpasang di mesin dev (`sg docker -c "docker ..."`); `sharp@0.35.6` terbukti jalan di `oven/bun:1.4.2-alpine`.

## Task 1 — Konfigurasi dan deploy (bawaan tidak mengubah perilaku) [SELESAI]

- `server/src/config.ts`: `FILES_DIR` (bawaan `./data/files` di dev, `/app/files` di compose), `FILES_STORAGE_DEFAULT` (`drive` | `local`, bawaan `drive`), `FILES_DISK_ALERT_PERCENT` (bawaan 15, 1-90). Nilai tak valid = `loadConfig` gagal.
- `deploy/compose.yml`: bind mount `${QC_FILES_DIR:-./files}:/app/files` pada `qc-app` dan tiga variabel di daftar `environment:` eksplisit; `deploy/.env.example`, `server/.env.example`.
- `Dockerfile`: `RUN mkdir -p /app/files && chown bun:bun /app/files` SEBELUM `USER bun` (pola `/var/backups/qc`).
- Tes: `server/src/deploy-files.test.ts` dan tes `config`.
- Commit: `chore(files): konfigurasi penyimpanan berkas lokal`.

## Task 2 — Migrasi dan model data [SELESAI]

- Migrasi `server/migrations/<UTC>_files_storage.sql` (expand-only, idempoten): `ALTER TABLE files ADD COLUMN IF NOT EXISTS storage VARCHAR(8) NOT NULL DEFAULT 'drive'`; sama untuk `cl_blobs`.
- `files/repo.ts`: `FileRecord.storage`, `FILE_COLUMNS`, `toFile`, `insertFileStmt`; `findActiveFile` tidak lagi mensyaratkan `drive_id` bila `storage = 'local'`.
- Tes: baris lama terbaca `drive`; baris lokal ber-`drive_id` kosong terbaca.
- Commit: `feat(files): kolom storage pada files dan cl_blobs`.

## Task 3 — `FileStore` [SELESAI]

- `server/src/core/file-store/types.ts`: antarmuka `put`, `get(range?)` (aliran), `delete`, `exists`.
- `local.ts` (`LocalFileStore`): `objects/<2 karakter terakhir id>/<id>`; hanya menerima id lolos `isUlid` (blob: sha256 64 heks); tulis ke `tmp/<id>.partial`, `fsync`, `rename`, verifikasi ukuran; `delete` membuang berkas dan `derived/<id>/`; `statfs` untuk sisa disk.
- `drive.ts` (`DriveFileStore`): pembungkus tipis atas `BridgeClient` (perilaku Drive yang ada, termasuk `dropCachedFile`).
- `index.ts`: `storeFor(env, storage)` dan `defaultStorage(env)`.
- Tes (`server/src/core/file-store/*.test.ts`, folder sementara lewat `removeTempDir`): id tak valid ditolak (`../x`, huruf besar), atomik (`.partial` tidak pernah terbaca), hapus membuang `derived/`, Range.
- Commit: `feat(files): antarmuka FileStore dengan driver lokal dan Drive`.

## Task 4 — Jalur `files` memakai `FileStore` [SELESAI]

- `files/service.ts`: `uploadFile` menulis lewat `storeFor(defaultStorage)` dan mencatat `storage`; `readFile` membaca menurut `record.storage` (lokal: aliran/byte langsung, tanpa `cachedFileContent`); `purgePending*` dan `deleteFiles` membuang menurut `record.storage`. Aturan akses `readFile` tidak berubah (diperiksa sebelum baca).
- `guide-service.ts`, `manual-book.ts` + `qrcode/export.ts` (hanya baris preview), `serial/proof/job.ts`, `serial/qc-pdf/{job,store}.ts`: ganti pemanggilan bridge ke `FileStore`; idempotensi (cari berkas bernama sama lewat `listFolder`) untuk lokal diganti pemeriksaan `exists` pada id.
- Tes: seluruh tes modul ini dijalankan dua kali (driver `drive` dengan klien Google palsu, driver `local` dengan folder sementara); tes izin per `owner_type` tidak boleh berubah.
- Commit: `feat(files): unggah, baca, dan hapus berkas lewat FileStore`.

## Task 5 — Blob Country Lock [SELESAI]

- `cl_blobs.storage`; `blob-store.ts` menulis/membaca lewat `FileStore` (`blobs/<2 huruf sha256>/<sha256>`), Range tetap didukung `public-routes.ts`; `sweep.ts` (`sweepOrphanBlobs`) memindai folder lokal untuk blob tanpa baris `cl_blobs` lebih tua dari masa tenggang yang ada.
- Tes: tes bundel/unduhan yang ada dijalankan di kedua driver.
- Commit: `feat(countrylock): blob bundel di FileStore`.

## Task 6 — Parameter `?size=` (sharp) [SELESAI]

- `bun add sharp` di `server/` (cek `bun.lock`, `prod-deps` Dockerfile).
- `shared/files.ts`: `FILE_SIZES = [160, 320, 640, 1280]`, `parseFileSize(query)` murni (`thumb` = 320, bulatkan ke atas, di atas 1280 = galat).
- `shared/api.ts` + `shared/contract.ts`: `files.get` menerima `size?` (query aditif, tanpa id `@2`); `bun run api:snapshot`.
- `server/src/modules/files/resize.ts`: `sharp(..., { limitInputPixels: 50_000_000 })`, `resize(w, w, { fit: 'inside', withoutEnlargement: true })`, WebP; tulis ke `derived/<id>/<w>.webp` (atomik, kunci per berkas+lebar agar serentak tidak menggandakan), semafor konkurensi 2. Berkas Drive: baca asli dulu lalu hasil resize ditulis ke disk lokal bila `FILES_DIR` ada (cache turunan tetap lokal).
- `readFile`: izin dulu, baru `size`; non-gambar + `size` = `VALIDATION`; ETag `<id>-<lebar>`.
- Web: `web/src/lib/file-url.ts` (`fileUrl(id, size?)`); `GridView`, galeri foto bukti, dan lampiran memakai ukuran yang sesuai.
- Tes: pembulatan, tanpa perbesaran, PDF ditolak, bom piksel ditolak, serentak = satu hasil, izin tiap `owner_type` sama dengan berkas asli.
- Uji image: build `Dockerfile` target `runtime` lokal lalu `docker run ... bun -e "import('sharp')"` dan resize satu gambar.
- Commit: `feat(files): ukuran gambar sesuai permintaan lewat files.get?size`.

## Task 7 — Penyapu dan peringatan disk [SELESAI]

- `files/sweep.ts`: `sweepUnattachedUploads` (`owner_type = ''`, `status = 'active'`, lebih tua dari 7 hari, tandai `pending_delete`, audit ringkasan), `sweepOrphanDerived` (folder `derived/<id>` tanpa baris `files`; `tmp/*.partial` > 1 jam). Daftarkan di `schedulerTick` (`jobs/runner.ts`).
- `files/disk-alert.ts`: surel lewat `backup/alert.ts` bila sisa ruang `FILES_DIR` < `FILES_DISK_ALERT_PERCENT`, maks. sekali per 12 jam.
- Tes dengan jam terkendali `env.clock`.
- Commit: `feat(files): penyapu unggahan yatim dan peringatan disk`.

## Task 8 — Pensiun thumbnail BLOB [dikerjakan child terpisah, status di commit Task 8]

- Web: pustaka stiker memakai `fileUrl(id, 'thumb')`; hapus `modules/files/thumbnail.ts` dan pembuatan thumbnail saat unggah; `stickerGuides.upload` tidak lagi mengirim bagian thumbnail.
- Server: `stickerGuides.thumbnail` ditandai `deprecated` di `API_GROUP_VERSIONS` (kebijakan versi API: hapus rute di rilis berikutnya, >= 24 jam, catat `RETIRED_ROUTES`); `upload` tetap menerima thumbnail opsional dan mengabaikannya demi klien lama.
- Migrasi contract (buang `thumb`, `thumb_mime`) DITUNDA ke rilis berikutnya; jangan dibuat di PR ini.
- Tes web dan server menyesuaikan.
- Commit: `refactor(sticker): thumbnail pustaka dari files.get?size`.

## Task 9 — Skrip pemindah [SELESAI]

- `server/scripts/migrate-files-to-local.ts`: dry-run bawaan; `--apply --confirm-database <skema>`; per berkas `storage = 'drive'` dan `status = 'active'`: unduh, tulis lokal, verifikasi ukuran dan md5 (md5 Drive bila ada), `UPDATE files SET storage = 'local', drive_id = ''` bersyarat (`storage = 'drive'`), baru berkas Drive dibiarkan (tidak dihapus; operator menghapus manual setelah verifikasi). Dapat diulang. Opsi `--include-blobs` untuk `cl_blobs`.
- Tes dengan Google palsu dan folder sementara.
- Commit: `feat(files): skrip pemindah berkas Drive ke lokal`.

## Task 10 — Dokumen, changelog, review [bagian dokumen dan changelog SELESAI; review akhir menunggu]

- Sinkron dokumen: `CLAUDE.md` (bagian server: FileStore, `files.storage`, `?size=`, penyapu, variabel baru), `docs/ci-cd.md` ("Perubahan berkas deploy": compose, `.env`, bind mount, `chown 1000:1000`), `docs/deploy-vps.md` (folder berkas, cadangan `rsync`/`restic`), `docs/setup-google.md` bila perlu, `docs/e2e-checklist*.md` (unggah, ukuran, hapus), spek (status "diterapkan").
- Fragmen changelog baru: `server/changelog.d/20261220-penyimpanan-berkas-lokal.md` dan `desktop/changelog.d/20261220-penyimpanan-berkas-lokal.md` (perubahan `web/` dan `shared/` dihitung keduanya). `bun run changelog validate server|desktop`.
- Review akhir (sebelum push/PR), tanpa review per task: dua reviewer independen paralel (Claude Opus dan Antigravity `gemini-4-neon` `xhigh`), hanya-baca, diberi diff dan spek tanpa kesimpulan; lalu cross-check. Security review memakai skill `security-audit` pada perubahan ini (path traversal `LocalFileStore`, otorisasi `?size=`, gambar bom, mass assignment, race pada derived). Temuan sesuai spek dikerjakan semua, di luar spek minta konfirmasi.
- Sebelum push: `git fetch`, cek status PR cabang (`gh pr list --head feat/local-server-storage --state all`).

## Risiko dan catatan

- Perubahan `compose.yml`/`.env` tidak dibawa CI: isi manual di server SEBELUM merge (`QC_FILES_DIR`, `chown 1000:1000`).
- Cadangan berkas lokal ke luar server adalah tanggung jawab operasi; Drive tidak lagi menjadi salinan kedua untuk berkas baru bila `FILES_STORAGE_DEFAULT=local`.
- Uji ujung ke ujung di Docker lokal: `docker compose` dengan bind mount, unggah, `?size=`, hapus, lalu periksa `derived/` terbuang.
