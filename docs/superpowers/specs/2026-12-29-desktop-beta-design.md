# QC App Beta (desktop)

Tanggal: 2026-12-29. Diputuskan dan disetujui pemilik produk di percakapan hari itu.

## Tujuan

Versi beta aplikasi desktop yang terbit sendiri dari `dev`, terpasang berdampingan dengan versi rilis, dan dapat memakai server staging maupun production.

## Keputusan

| Hal | Keputusan |
|---|---|
| `appId` | Rilis `RHDev.QC` (menggantikan `id.my.rhd.qc-app`, keputusan pemilik), beta `RHDev.QC-beta` |
| Identitas beta | Nama "QC App Beta", exe `QC App Beta.exe`, paket `@qc/desktop-beta` (folder data sendiri), ikon berbilah jingga, judul jendela memuat nama server |
| Pemicu | Push ke `dev` yang menyentuh `desktop/`, `web/`, `shared/`, `countrylock/`, `package.json`, `bun.lock`, atau workflow-nya; bukan jadwal malam |
| Versi | `<major>.<minor>` dari `desktop/package.json` + nomor run; tetap `X.Y.Z` sehingga parser rilis tak berubah |
| Server | Ditanyakan saat aplikasi dibuka; bawaan staging. Folder data terpisah per server (`staging`, `production`); ganti server = buka ulang |
| Pembaruan | Selalu dari staging, apa pun server yang dipilih. `.env` VPS staging `DESKTOP_RELEASES_FOLDER_ID` menunjuk folder Drive beta |
| Token katalog | Dua token tertanam (staging dan production), dipilih menurut server |
| `qc://` | Beta tidak mendaftarkan skema apa pun (milik versi rilis); login lewat loopback |
| Kunci | Environment `desktop-beta` (hanya ref `dev`), kunci tanda tangan, service account, dan folder Drive terpisah dari `desktop-release` |
| Saklar | Variable repositori `DESKTOP_BETA_ENABLED=true`; tanpa itu workflow dilewati |

## Di luar cakupan

Tombol "Buka di beta" (`qc-beta://`) di web; menunggu keputusan pemilik.

## Risiko yang diterima

- Beta yang diarahkan ke production menulis data asli dan menjalankan kode yang belum dirilis; fitur yang rute servernya belum dirilis gagal di sana.
- Token production tertanam di installer beta (sama terbukanya dengan installer rilis).
- Mengganti `appId` rilis: installer lama yang terpasang tidak tertimpa dan harus dicopot manual (belum ada rilis desktop resmi).

## Langkah pemilik

1. Buat folder Drive beta dan service account penerbit yang hanya berhak di folder itu.
2. Isi `DESKTOP_RELEASES_FOLDER_ID` di `.env` VPS staging, lalu `docker compose up -d`.
3. `bun run scripts/gen-release-signing-key.ts <jalur>.release-signing-key.pem` (kunci baru, bukan kunci rilis).
4. Environment `desktop-beta`, deployment branch hanya `dev`. Secret: `DESKTOP_RELEASE_SIGNING_KEY`, `DESKTOP_DRIVE_PUBLISHER_KEY`, `DESKTOP_CATALOG_TOKEN` (staging), `DESKTOP_CATALOG_TOKEN_PRODUCTION`. Variable: `DESKTOP_RELEASE_PUBLIC_KEY_PEM`, `DESKTOP_RELEASES_FOLDER_ID`, `UI_PUBLIC_KEY_PEM`.
5. Variable repositori `DESKTOP_BETA_ENABLED=true`.
