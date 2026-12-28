# Rilis aplikasi desktop: langkah pemilik

Aplikasi desktop dirilis dengan semver (`desktop-vX.Y.Z`, installer Windows x64 dan arm64) dan **memperbarui dirinya sendiri**. Installer disimpan di **Google Drive** dan disalurkan oleh **server QC**: pengguna dan aplikasi tidak pernah menyentuh GitHub, jadi repositori boleh kembali privat dan token GitHub boleh dicabut tanpa memengaruhi pembaruan (keputusan pemilik 2026-11-18, spek `docs/superpowers/specs/2026-11-17-rilis-desktop-auto-update-design.md` kendala 3.1). Integritas dijaga **tanda tangan Ed25519** atas manifest rilis yang diverifikasi aplikasi dengan kunci publik tertanam, jadi server dan Drive tidak perlu dipercaya. Alur workflow: `docs/ci-cd.md` ("Rilis aplikasi desktop"); pola kunci: `docs/desktop-ui-signing.md` (kunci manifest UI, **terpisah** dari kunci rilis ini).

## Nama yang dipakai

Semua nilai di bawah disimpan pada **environment GitHub `desktop-release`** (Settings > Environments), yang dibatasi ke ref `main` (aturan *Deployment branches*). Jangan memakai secret repositori biasa: ia terbaca workflow mana pun, termasuk yang diubah di branch PR.

| Nama | Isi | Jenis | Dipakai oleh |
|---|---|---|---|
| `DESKTOP_RELEASE_SIGNING_KEY` | Kunci **privat** Ed25519 penandatangan rilis (PEM PKCS8, berbaris banyak) | **Secret** | Job `publish` (menandatangani `release-<versi>.json`) |
| `DESKTOP_DRIVE_PUBLISHER_KEY` | Isi `publisher.json` hasil `scripts/google-publisher-login.ts` (login OAuth pemilik Drive, scope `drive.file`) | **Secret** | Job `publish` dan `withdraw` |
| `DESKTOP_CATALOG_TOKEN` | Token katalog Tipe offline (nilai SAMA dengan `DESKTOP_CATALOG_TOKEN` di `.env` VPS) | **Secret** | Langkah build installer (tertanam di installer; `CATALOG_TOKEN` pada build lokal). WAJIB sejak sinkron bundel Country Lock: build rilis gagal bila kosong atau tak sah (bundel dan katalog memakai token ini) |
| `DESKTOP_RELEASE_PUBLIC_KEY_PEM` | Kunci **publik** rilis, bentuk **satu baris** (isi base64) | **Variable** | Build installer (ditanam di aplikasi) dan `publish` (memeriksa pasangan sebelum menandatangani) |
| `DESKTOP_RELEASES_FOLDER_ID` | Id folder Drive rilis | **Variable** | `publish` dan `withdraw` |
| `UI_PUBLIC_KEY_PEM` | Kunci publik manifest UI (sama dengan yang dipakai build image server) | **Variable** | Build installer (pembaruan UI web; lihat `docs/desktop-ui-signing.md`) |

Kunci privat penandatangan **tidak** ada di job `build` (yang menjalankan kode dependensi dan electron-builder) dan **tidak** ada di server. Job `publish` tidak memasang dependensi apa pun.

**Versi beta** memakai environment `desktop-beta` dengan kunci dan folder sendiri (login penerbit yang sama) (`docs/superpowers/specs/2026-12-29-desktop-beta-design.md`).

## 1. Bangkitkan kunci rilis (sekali, di mesin pribadi)

```
bun run scripts/gen-release-signing-key.ts C:\jalur\pribadi\qc.release-signing-key.pem
```

- Nama berkas privat **harus** berakhiran `.release-signing-key.pem` (ditangkap `.gitignore`); skrip menolak menimpa berkas yang sudah ada.
- Kunci privat ditulis ke berkas itu dan **tidak dicetak**. Kunci publik ditulis ke `qc.release-signing-key.pub.pem` dan dicetak dalam tiga bentuk: PEM, **nilai satu baris untuk `DESKTOP_RELEASE_PUBLIC_KEY_PEM`**, dan sidik SHA-256.
- Di Windows izin `0600` tidak berlaku: simpan di folder pribadi, jangan di dalam repositori atau folder yang disinkronkan publik. Buat **cadangan** kunci privat di tempat aman. Kunci privat hilang atau bocor = harus merilis aplikasi dengan kunci publik baru (lihat "Rotasi").
- Kunci ini **berbeda** dari kunci manifest UI; jangan memakai berkas yang sama.

## 2. Login penerbit dan folder Drive

Service account tidak punya kuota Drive, jadi unggahannya ditolak (`storageQuotaExceeded`). Penerbit memakai **login OAuth pemilik Drive** dengan scope `drive.file` (keputusan pemilik 2026-12-29): hanya berkas buatan penerbit yang dapat disentuh, dan berkasnya memakai kuota Drive pemilik.

1. Google Cloud Console, project yang dipakai server, **Google Auth Platform**: isi *Branding*; *Audience* = External lalu **Publish app** sampai "In production" (mode Testing mematikan refresh token setelah 7 hari); *Data access* tambah `.../auth/drive.file`; *Clients* > Create client > **Desktop app**, unduh JSON-nya. Pastikan Google Drive API aktif.
2. Dari akar repo: `bun run scripts/google-publisher-login.ts --client <oauth-client.json> --out <publisher.json>` (simpan keduanya di luar repo). Peramban terbuka; login dengan akun pemilik Drive. Skrip menulis `publisher.json` dan mencetak id folder `QC Rilis` dan `QC Beta` (dibuat bila belum ada). Folder buatan tangan tidak dapat dipakai. `publisher.json` memuat refresh token: hapus dari komputer setelah isinya masuk secret (bila hilang, jalankan skrip ini lagi).
3. Bagikan kedua folder ke service account **server** sebagai **Viewer** (server hanya membaca; `docs/setup-google.md` S9).
4. Folder harus berisi hanya berkas rilis: `QC-App-Setup-<versi>-<arch>.exe`, `release-<versi>.json`, `release-<versi>.sig` (tata letak **datar**, keputusan pemilik 2026-11-18). Berkas lain diabaikan server dan penyapu retensi.

## 3. Isi environment `desktop-release`

1. Settings > Environments > New environment `desktop-release`; *Deployment branches* = hanya `main`.
2. **Secret**: `DESKTOP_RELEASE_SIGNING_KEY` (ISI berkas `.release-signing-key.pem`), `DESKTOP_DRIVE_PUBLISHER_KEY` (ISI `publisher.json` dari langkah 2), `DESKTOP_CATALOG_TOKEN` (nilai yang sama dengan `.env` VPS, minimal 32 karakter; WAJIB: `dist` memakai `--require-catalog-token`, karena sinkron bundel Country Lock dan katalog Tipe offline memakai token ini).
3. **Variable**: `DESKTOP_RELEASE_PUBLIC_KEY_PEM` (nilai satu baris dari langkah 1), `DESKTOP_RELEASES_FOLDER_ID`, dan `UI_PUBLIC_KEY_PEM` (Variable repositori yang sudah ada boleh dipakai).
4. Jangan menempelkan kunci ke issue, PR, log, atau obrolan.

## 4. Konfigurasi server (VPS)

Tambahkan di `.env` setiap environment (`staging` dan `production`) lalu `docker compose up -d` **sebelum** push yang men-deploy (perubahan `.env` tidak dibawa CI; `docs/ci-cd.md`):

```
DESKTOP_RELEASES_FOLDER_ID=<id folder rilis>
```

Kosong = fitur nonaktif: `GET /api/desktop/app-manifest` dan `/api/desktop/app-file/...` menjawab 404 dan aplikasi tidak menawarkan pembaruan. Rute (publik, tanpa sesi): `app-manifest?arch=x64|arm64` (versi tertinggi yang punya `.sig`, mengembalikan `{ manifest, signature }`) dan `app-file/<versi>/<nama>` (aliran installer; hanya nama yang tercantum di manifest; dibatasi 60 unduhan per IP per jam). Server tidak memegang kunci rilis apa pun.

## 5. Merilis

1. Dari `dev`: `bun run release:prepare desktop <auto|patch|minor|major|X.Y.Z>` (menyiapkan cabang `release/desktop-vX.Y.Z` yang menaikkan `desktop/package.json` dan merangkum fragmen `desktop/changelog.d/`; rinci di `docs/ci-cd.md`), lalu buka PR cabang itu ke `main`. Rilis pertama: `1.0.0`. Sesudahnya pakai `auto`: versinya sama dengan `X.Y.Z` beta terakhir; versi yang lebih rendah dari itu ditolak.
2. Merge PR itu ke `main` dengan **merge commit** (squash/rebase ditolak pagar identitas). `release.yml` berjalan (jalur desktop): `meta` -> `ci` -> `build-desktop` -> `publish-desktop` -> `sync-dev`.
3. `publish-desktop` mengunggah installer, `release-<versi>.json`, lalu `release-<versi>.sig` **terakhir**: versi baru baru terlihat pengguna saat `.sig` ada. Setelah itu tag `desktop-vX.Y.Z` dan GitHub Release (catatan rilis dan installer x64 + arm64 yang sama dengan di Drive; keputusan pemilik 2026-11-18, token katalog diperlakukan publik) dibuat, dan Drive dibersihkan ke 10 versi terbaru.
4. Run gagal di tengah: jalankan ulang lewat Actions > Release > Run workflow, input `komponen` = `desktop` dan `versi` (tag yang sudah ada pada commit yang sama dilewati; installer dibangun ulang dan NSIS tidak reproducible, jadi MD5-nya berbeda dan installer yang sudah live ditimpa. `.sig` lama dihapus lebih dulu, sehingga versi itu hilang dari server selama unggah ulang (sekitar 200 MB) dan tetap hilang bila run gagal sampai dijalankan ulang; pengguna yang sedang mengunduh pada saat itu gagal verifikasi `sha512` dan mencoba lagi pada cek berikutnya. Jalankan pemulihan di luar jam kerja bila versinya sudah terlihat pengguna).
5. Pemeriksaan: `GET https://qc.rhd.my.id/api/desktop/app-manifest?arch=x64` menjawab 200 dengan `signature`; pasang versi sebelumnya dan ikuti `docs/e2e-checklist-desktop.md` bagian K.

## 6. Menarik rilis bermasalah

Actions > Release > Run workflow, input `tarik` = versi (mis. `1.2.0`), **kosongkan** `komponen` dan `versi`. Job `withdraw` menghapus HANYA `release-<versi>.sig`: server berhenti menyajikan versi itu dan pembaruan berikutnya memilih versi tertinggi yang tersisa. Installer, manifest, dan tag tetap ada untuk penelusuran. Pengguna yang sudah memperbarui tidak diturunkan otomatis (pembaruan hanya naik); mereka memasang installer versi lama secara manual, dan NSIS dapat meminta pencopotan lebih dulu.

## 7. Rotasi dan pencabutan

- **Kunci rilis bocor atau hilang**: bangkitkan pasangan baru (langkah 1), perbarui secret dan Variable, lalu rilis aplikasi baru dengan kunci publik baru. Aplikasi lama (kunci publik lama) tidak akan menerima manifest yang ditandatangani kunci baru: pengguna harus memasang installer baru secara manual satu kali.
- **Login penerbit bocor atau mati** (`invalid_grant`): cabut akses aplikasi di akun Google (Keamanan > Koneksi pihak ketiga), jalankan ulang skrip login, ganti secret `DESKTOP_DRIVE_PUBLISHER_KEY` di `desktop-release` DAN `desktop-beta`. Penyerang hanya dapat mengubah atau menghapus berkas di folder rilis dan beta; tanpa kunci rilis ia tidak dapat membuat manifest yang diterima aplikasi. Kedua environment memakai login yang sama, jadi di sisi Drive kedua kanal tidak terisolasi.
- **Token GitHub dicabut atau repositori dijadikan privat**: tidak berdampak pada pembaruan (hanya GitHub Release arsip bagi pemilik).

## 8. Build lokal untuk uji

```powershell
$env:UI_PUBLIC_KEY_PEM = '<satu baris>'
$env:DESKTOP_RELEASE_PUBLIC_KEY_PEM = '<satu baris>'
$env:CATALOG_TOKEN = '<token katalog>'   # wajib untuk `dist`
bun run build:desktop
```

`dist` menolak berjalan tanpa kedua kunci publik dan tanpa `CATALOG_TOKEN` yang sah (build biasa `bun run --cwd desktop build` tetap jalan tanpa token; sinkron bundel dan katalog lalu nonaktif). Build lokal ini tidak mengunggah apa pun; penerbitan hanya lewat `release.yml`. Pembaruan otomatis hanya aktif pada aplikasi **terkemas** (`app.isPackaged`) dengan kunci publik rilis tertanam; build pengembangan tidak pernah memeriksa pembaruan.
