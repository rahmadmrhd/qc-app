# QC App Beta (desktop)

Tanggal: 2026-12-29. Diputuskan dan disetujui pemilik produk di percakapan hari itu.

## Tujuan

Versi beta aplikasi desktop yang terbit sendiri dari `dev`, terpasang berdampingan dengan versi rilis, dan dapat memakai server staging maupun production.

## Keputusan

| Hal | Keputusan |
|---|---|
| `appId` | Rilis `RHDev.QC` (menggantikan `id.my.rhd.qc-app`, keputusan pemilik), beta `RHDev.QC-beta` |
| Identitas beta | Nama "QC App Beta", exe `QC App Beta.exe`, paket `@qc/desktop-beta` (folder data sendiri), ikon berbilah jingga, judul jendela memuat nama server |
| Pemicu | Tiap push ke `dev` (bukan jadwal malam); dibangun bila `desktop/`, `web/`, `shared/`, `countrylock/`, `package.json`, `bun.lock`, atau workflow-nya berubah **sejak beta terakhir** (`refs/deployed/desktop-beta`). PR berlabel `skip-deploy` tidak membangun; perubahannya disusulkan merge berikutnya (keputusan pemilik 2026-12-29). Run yang dilewati ikut dihitung pada nomor `ii` versi, jadi nomornya boleh meloncat. Dispatch manual selalu membangun |
| Catatan rilis | Judul semua PR yang masuk `dev` sejak rilis desktop terakhir (tag `desktop-v*`; belum ada = sejak `main`), maks. 70 baris (keputusan pemilik 2026-12-29; `scripts/beta-notes.ts`). Batas diketahui: dialog pembaruan di aplikasi hanya memuat 600 karakter pertama (daftar lengkap di halaman unduh), dan PR yang di-merge dengan rebase tidak tercatat |
| Versi | `X.Y.Z-yymmdd-ii` (keputusan pemilik 2026-12-29). `X.Y.Z` = versi rilis berikutnya dari `desktop/package.json`: minor bila ada fragmen `feat` di `desktop/changelog.d/`, selain itu patch (major hanya manual). `yymmdd` = tanggal WIB, `ii` = build ke berapa hari itu (maks. 99). Rilis `release:prepare desktop auto` memakai hitungan yang sama, jadi beta `1.1.1-261229-01` dirilis sebagai `1.1.1`. Gerbang versi minimum (`minApp`, `minClient`) membandingkan `X.Y.Z` saja. `release:prepare` menolak versi desktop yang lebih rendah dari hitungan beta. Batas diketahui: menghapus satu-satunya fragmen `feat` menurunkan versi beta; beta `0.1.1` (format lama) tidak mengenali format baru dan harus dipasang ulang manual |
| Server | Ditanyakan saat aplikasi dibuka; bawaan staging. Folder data terpisah per server (`staging`, `production`); ganti server = buka ulang |
| Pembaruan | Selalu dari staging, apa pun server yang dipilih. `.env` VPS staging `DESKTOP_RELEASES_FOLDER_ID` menunjuk folder Drive beta |
| Token katalog | Dua token tertanam (staging dan production), dipilih menurut server |
| Skema tautan | Rilis `qc://`, beta `qc-beta://`. Web staging membuka `qc-beta://`, web lain `qc://` (keputusan pemilik 2026-12-29); login tetap lewat loopback, dan beta tanpa cadangan `qc://auth` (port lokal gagal = login gagal) |
| Kunci | Environment `desktop-beta` (hanya ref `dev`), kunci tanda tangan dan folder Drive terpisah dari `desktop-release`. Penerbit Drive = login OAuth pemilik (`drive.file`) yang SAMA untuk kedua environment (keputusan pemilik 2026-12-29: service account tanpa kuota Drive tidak dapat mengunggah; akibatnya workflow dari `dev` dapat mengubah berkas folder rilis, tetapi tanpa kunci rilis tidak dapat membuat manifest yang diterima) |
| Saklar | Variable repositori `DESKTOP_BETA_ENABLED=true`; tanpa itu workflow dilewati |

## Risiko yang diterima

- Beta yang diarahkan ke production menulis data asli dan menjalankan kode yang belum dirilis; fitur yang rute servernya belum dirilis gagal di sana.
- Serah-terima akun dari web staging gagal bila beta sedang memakai server production (tiket milik staging).
- Token production tertanam di installer beta (sama terbukanya dengan installer rilis).
- Mengganti `appId` rilis: copot versi lama sebelum memasang yang baru (installer baru tidak mengenali pemasangan lama; belum ada rilis desktop resmi).
- Token production juga ada di environment job `build`, yang menjalankan `bun install` pada setiap push ke `dev`: dependensi yang disusupi dapat mengambilnya.
- Sesudah `DESKTOP_RELEASES_FOLDER_ID` staging menunjuk folder beta, halaman `/desktop` di staging menawarkan installer beta, dan pembaruan versi rilis tidak dapat diuji lewat staging.
- Beta hanya menanam satu `UI_PUBLIC_KEY_PEM`: kunci UI staging dan production harus sama, kalau tidak pembaruan UI di salah satunya ditolak.

## Langkah pemilik

1. Jalankan login penerbit (`docs/desktop-release-signing.md` bagian 2), yang membuat folder `QC Beta`; bagikan ke service account server sebagai Viewer.
2. Isi `DESKTOP_RELEASES_FOLDER_ID` di `.env` VPS staging, lalu `docker compose up -d`.
3. `bun run scripts/gen-release-signing-key.ts <jalur>.release-signing-key.pem` (kunci baru, bukan kunci rilis).
4. Environment `desktop-beta`, deployment branch hanya `dev`. Secret: `DESKTOP_RELEASE_SIGNING_KEY`, `DESKTOP_DRIVE_PUBLISHER_KEY`, `DESKTOP_CATALOG_TOKEN` (staging), `DESKTOP_CATALOG_TOKEN_PRODUCTION`. Variable: `DESKTOP_RELEASE_PUBLIC_KEY_PEM`, `DESKTOP_RELEASES_FOLDER_ID`, `UI_PUBLIC_KEY_PEM`.
5. Variable repositori `DESKTOP_BETA_ENABLED=true`.
