# QC App

Aplikasi internal Quality Control. Frontend React + TanStack + shadcn/ui (`web/`), server Bun + Hono + MariaDB (`server/`), kontrak bersama (`shared/`), aplikasi desktop Electron (`desktop/`), dan logika Country Lock (`countrylock/`). Production berjalan di VPS (`docs/deploy-vps.md`, `docs/ci-cd.md`). Aplikasi Google Apps Script + Google Sheets yang lama sudah dipensiunkan; kodenya hanya ada di tag `gas-legacy`.

**Developer baru: mulai dari [docs/dev/README.md](docs/dev/README.md).**

## Prasyarat

- [Bun](https://bun.sh) **1.4.2** (versi yang dipakai CI dan `Dockerfile`)
- Git; di Windows **Git for Windows**, karena beberapa tes memanggil `bash` (Git Bash)
- Node.js versi LTS yang baru (tes web dan desktop, pengemasan desktop)
- MariaDB 11.8 di mesin sendiri, salah satu dari: lewat Docker, atau dipasang sendiri tanpa Docker

Rincian per alat: [docs/dev/getting-started.md](docs/dev/getting-started.md#1-prasyarat).

Akses SSH ke VPS tidak diperlukan. Terowongan `bun run db:tunnel` hanya untuk pemilik proyek.

## Mulai cepat

Perintah berikut sama di PowerShell dan bash. Jalankan dari akar repo.

```powershell
bun install
bun run qc env:init     # membuat server/.env dan server/.env.test (DB Docker, port 3307)
bun run qc db:up        # menyalakan MariaDB lokal lewat Docker
bun run qc doctor       # memeriksa kesiapan mesin
bun run db:seed         # migrasi + data contoh; MENGOSONGKAN data di skema qc_dev
bun run dev             # server :8788 + Vite :3000
```

Tanpa Docker (MariaDB 11.8 sendiri, port 3306), ganti dua langkah ini:

```powershell
bun run qc env:init --native
bun run qc db:provision  # sekali saja; akan menanyakan kata sandi admin MariaDB
```

Buka http://localhost:3000 dan tekan **Masuk sebagai pengguna dev**. Langkah lengkap: [docs/dev/getting-started.md](docs/dev/getting-started.md). Bila gagal: [docs/dev/troubleshooting.md](docs/dev/troubleshooting.md).

## Perintah

| Perintah | Fungsi | Butuh MariaDB |
|---|---|---|
| `bun run dev` | server Bun (:8788) + Vite (:3000, proxy `/api`, `/auth`, `/sync`) | ya |
| `bun run db:seed` | migrasi + data contoh ke skema `qc_dev` (data lama di skema itu dihapus) | ya |
| `bun run qc list` | daftar perintah CLI (`bun run qc help <perintah>` untuk rinciannya) | tidak |
| `bun run qc doctor` | memeriksa Bun, dependensi, git, Docker, `server/.env`, dan DB | tidak (tetapi memeriksanya) |
| `bun run qc check:fast` | typecheck, Biome, dan penjaga arsitektur | tidak |
| `bun run check` | typecheck, Biome, dan semua tes; wajib hijau sebelum commit | ya |
| `bun run build` | build web ke `server/dist` (dilayani server Bun) | tidak |
| `bun run qc desktop:dev` | membuka aplikasi desktop terhadap server lokal | server lokal harus jalan |
| `bun run db:tunnel` | khusus pemilik: terowongan SSH ke MariaDB dev di VPS | - |

## Dokumentasi

Panduan developer (`docs/dev/`):

- [Peta panduan](docs/dev/README.md)
- [Memulai](docs/dev/getting-started.md)
- [Arsitektur](docs/dev/architecture.md)
- [Konvensi](docs/dev/conventions.md)
- [Alur kerja](docs/dev/workflow.md)
- [CLI `qc`](docs/dev/cli.md)
- [Basis data dan migrasi](docs/dev/database-and-migrations.md)
- [Pengujian](docs/dev/testing.md)
- [Penjaga arsitektur](docs/dev/guards.md)
- [Pemecahan masalah](docs/dev/troubleshooting.md)
- [Hambatan yang diketahui](docs/dev/known-friction.md)

Dokumen lain:

- [Server lokal: `.env`, DB, login dev, desktop](docs/dev-server.md)
- [Menambah modul](docs/adding-a-module.md)
- [CI/CD](docs/ci-cd.md) dan [penyebaran ke VPS](docs/deploy-vps.md)
- [Membaca log server](docs/observability.md)
- [Setup Google Cloud (service account untuk Drive/Sheets)](docs/setup-google.md)
- [Checklist uji manual](docs/e2e-checklist.md) dan [desktop](docs/e2e-checklist-desktop.md)
- [PRD](docs/prd/)

`CLAUDE.md` adalah panduan untuk agen AI; isinya rinci dan dipakai sebagai catatan keputusan.
