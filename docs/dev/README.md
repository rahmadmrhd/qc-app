# Dokumentasi pengembangan QC App

Mulai dari sini bila kamu developer baru. Semua yang ada di folder ini ditulis untuk manusia yang bekerja sendiri, tanpa bantuan AI.

## Proyek ini apa

QC App adalah aplikasi internal Quality Control: data item dan merk, serah terima gudang ke QC, Serial Number dan laporan rusak, stok stiker, QR dan Manual Book, Postel, pengeluaran gudang, dashboard, serta alat Country Lock untuk perangkat jaringan. Antarmukanya web (React + TanStack Router/Query, Tailwind, shadcn/ui) yang juga berjalan sebagai PWA di ponsel.

Backend adalah server Bun + Hono di atas MariaDB 11.8 dengan API REST (`/api/v1`). Web dan server memakai satu kontrak bersama di `shared/`, jadi mengubah bentuk data atau rute akan terlihat sebagai galat tipe di kedua sisi. Berkas (gambar, PDF) disimpan di Google Drive lewat service account; di mesin developer bagian ini opsional.

Ada juga aplikasi desktop Windows (Electron, `desktop/`) yang menampilkan build web yang sama dan menjalankan Country Lock; logika Country Lock murni ada di `countrylock/`. Repositori ini adalah monorepo Bun workspace.

| Folder | Isi |
|---|---|
| `shared/` | kontrak web dan server (DTO, tabel rute, izin); murni, tanpa API runtime |
| `server/` | server Bun + Hono, migrasi SQL (`server/migrations/`), tes server |
| `web/` | aplikasi React |
| `desktop/` | aplikasi Electron |
| `countrylock/` | logika Country Lock (dipakai desktop dan web) |
| `scripts/` | skrip proyek, CLI `qc` (`scripts/cli/`), penjaga arsitektur |
| `deploy/` | Docker Compose, skrip deploy, konfigurasi MariaDB |
| `docs/` | dokumentasi, PRD, spek |

## Peta bacaan

### Hari pertama (target: aplikasi terbuka dan bisa login)

1. [getting-started.md](getting-started.md): dari mesin kosong sampai login.
2. [troubleshooting.md](troubleshooting.md): buka bila ada langkah yang gagal.
3. [architecture.md](architecture.md): gambaran bagian-bagian dan alur sebuah permintaan.

### Minggu pertama (target: bisa mengerjakan perubahan kecil sampai PR)

1. [conventions.md](conventions.md): aturan kode yang wajib diikuti.
2. [workflow.md](workflow.md): alur kerja dari branch sampai PR.
3. [cli.md](cli.md): perintah `bun run qc`, termasuk generator `make:*`.
4. [database-and-migrations.md](database-and-migrations.md): DB lokal, aturan migrasi, soft delete.
5. [testing.md](testing.md): jenis tes dan cara menjalankannya.
6. [guards.md](guards.md): penjaga arsitektur, arti galatnya, dan cara memperbaikinya.
7. [known-friction.md](known-friction.md): hal yang memang masih menyulitkan, supaya kamu tidak mengira itu salahmu.
8. [../adding-a-module.md](../adding-a-module.md): resep modul baru.

## Isi `docs/dev/`

| Dokumen | Kapan dibuka |
|---|---|
| [getting-started.md](getting-started.md) | memasang proyek di mesin baru |
| [architecture.md](architecture.md) | ingin tahu letak sesuatu |
| [conventions.md](conventions.md) | sebelum menulis kode |
| [workflow.md](workflow.md) | sebelum membuat branch atau PR |
| [cli.md](cli.md) | mencari perintah `qc` |
| [database-and-migrations.md](database-and-migrations.md) | mengubah skema atau kueri |
| [testing.md](testing.md) | menulis atau menjalankan tes |
| [troubleshooting.md](troubleshooting.md) | ada galat |
| [guards.md](guards.md) | tes penjaga gagal |
| [known-friction.md](known-friction.md) | kelemahan yang sudah diketahui |

## Dokumen lain di `docs/`

| Dokumen | Isi |
|---|---|
| [../dev-server.md](../dev-server.md) | rincian server dev lokal: konfigurasi, skrip, login dev, tes. Untuk memasang pertama kali, ikuti [getting-started.md](getting-started.md) |
| [../adding-a-module.md](../adding-a-module.md) | resep modul baru, termasuk modul berlokasi dan ber-BU |
| [../ci-cd.md](../ci-cd.md) | GitHub Actions, rilis, migrasi saat deploy, berkas deploy yang harus disalin manual |
| [../deploy-vps.md](../deploy-vps.md) | prosedur server (VPS), pembatalan deploy |
| [../setup-google.md](../setup-google.md) | service account Google, folder Drive, OAuth |
| [../observability.md](../observability.md) | membaca log server |
| [../desktop-ui-signing.md](../desktop-ui-signing.md), [../desktop-release-signing.md](../desktop-release-signing.md) | kunci tanda tangan desktop (tugas pemilik) |
| [../e2e-checklist.md](../e2e-checklist.md), [../e2e-checklist-desktop.md](../e2e-checklist-desktop.md), [../dashboard-email-checklist.md](../dashboard-email-checklist.md) | uji manual |
| [../prd/](../prd/) | kebutuhan produk per fitur |
| [../superpowers/specs/](../superpowers/specs/) | spek rancangan dan keputusan pemilik produk, bertanggal di nama berkas |
| [../superpowers/plans/](../superpowers/plans/) | rencana implementasi (catatan sejarah; kodenya yang benar) |

## Tentang `CLAUDE.md`

[`../../CLAUDE.md`](../../CLAUDE.md) di akar repo ditulis untuk agen AI dan sangat panjang. Jangan dibaca dari awal sampai akhir. Pakai sebagai acuan: cari nama modul atau berkas yang sedang kamu kerjakan, di sana tercatat banyak keputusan pemilik produk beserta tanggalnya. Bila dokumen mana pun berbeda dengan kode, kodenya yang benar; perbaiki dokumennya.
