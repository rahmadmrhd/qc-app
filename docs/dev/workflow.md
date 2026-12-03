# Alur kerja harian

Dari membuat cabang sampai perubahanmu berjalan di server. Detail CI/CD ada di [ci-cd.md](../ci-cd.md); daftar perintah di [cli.md](cli.md); persiapan mesin di [getting-started.md](getting-started.md).

```mermaid
flowchart LR
  A[cabang dari dev] --> B[tulis kode]
  B --> C[check:fast]
  C --> D[bun run check]
  D --> E[fragmen changelog]
  E --> F[PR ke dev]
  F -->|merge| G[deploy staging]
  G --> H[PR dev ke main]
  H -->|merge| I[deploy production atau rilis]
```

## 1. Buat cabang

Cabang dibuat dari `dev` terbaru, dengan awalan menurut jenis pekerjaan: `feat/`, `fix/`, `docs/`, `refactor/`, `chore/`, `ci/`. Awalan ini kesepakatan tim, tidak diperiksa mesin.

```powershell
git fetch origin
git switch -c feat/nama-fitur origin/dev
```

Perintah yang sama berlaku di bash.

## 2. Tulis kode

```powershell
bun run dev
```

Cara menyiapkan database dan `server/.env`: [getting-started.md](getting-started.md). Aturan yang wajib diikuti: [conventions.md](conventions.md).

Untuk pekerjaan yang berulang, pakai generator (tambahkan `--dry-run` untuk melihat rencananya dulu):

| Kebutuhan | Perintah |
|---|---|
| Modul baru | `bun run qc make:module <nama> --permission <kunci>` |
| Rute REST baru | `bun run qc make:route <modul> <aksi> --verb POST` |
| Halaman web di modul yang ada | `bun run qc make:page <modul> <halaman> --kind list` (atau `view`, `form`) |
| Komponen kecil | `bun run qc make:component <modul> <nama>` |
| Migrasi | `bun run qc make:migration <nama>` |
| Fragmen changelog | `bun run qc make:changelog ...` (langkah 5) |

Rincian opsi: `bun run qc help <perintah>`.

Setelah menambah atau mengubah rute (API atau halaman web), segarkan artefak terbangkit dan ikutkan hasilnya dalam commit:

```powershell
bun run qc sync
bun run qc sync --check
```

Ini memperbarui `shared/api-contract.snapshot.json` dan `web/src/routeTree.gen.ts`.

## 3. Periksa cepat (tanpa database)

```powershell
bun run qc check:fast
```

Menjalankan typecheck semua paket, Biome, lalu [penjaga arsitektur](guards.md). Opsi: `--skip-typecheck`, `--verbose`, `--parallel <n>`. Untuk merapikan format:

```powershell
bun run format
```

Hijau di sini belum berarti selesai: tes unit, integrasi, dan UI belum dijalankan.

## 4. Tes

Jalankan area yang kamu sentuh saat mengerjakan:

```powershell
bun run --cwd server test src/modules/brand
bun run --cwd web test src/modules/brand
bun run --cwd desktop test
bun run --cwd countrylock test
bun run --cwd shared test
```

Sebelum commit, semuanya harus hijau:

```powershell
bun run check
```

`check` = typecheck + Biome + semua tes. Tes server **membutuhkan MariaDB** yang dikonfigurasi di `server/.env.test`; tanpa itu hasilnya gagal, bukan dilewati. Database lokal: [database-and-migrations.md](database-and-migrations.md). Strategi dan jebakan tes: [testing.md](testing.md). Bila gagal karena lingkungan: [troubleshooting.md](troubleshooting.md).

## 5. Fragmen changelog

Setiap PR ke `dev` yang mengubah kode membawa fragmen **berkas baru** di `server/changelog.d/` dan/atau `desktop/changelog.d/`.

```powershell
bun run qc make:changelog server -m "feat(item): tambah filter merk"
bun run qc make:changelog both -m "fix(serial): perbaiki hitungan stok" --slug perbaiki-hitungan-stok
bun run changelog validate server
bun run changelog validate desktop
```

Bentuk fragmen:

- Nama berkas `<yyyymmdd>-<slug>.md` dengan tanggal yang sah.
- Satu butir per baris: `tipe(area): ringkasan`, ringkasan maksimal 200 karakter, akhiran baris LF.
- Tipe: `feat` (Ditambah), `fix` (Diperbaiki), `change`/`refactor`/`perf` (Diubah), `chore`/`ci`/`docs`/`test`/`build`/`style` (Internal).

Yang diwajibkan gerbang CI (`scripts/changelog-check.ts`):

| PR mengubah | `server/changelog.d/` | `desktop/changelog.d/` |
|---|---|---|
| `server/` | wajib | tidak |
| `web/` | wajib | tidak |
| `shared/` atau `countrylock/` | wajib | wajib |
| `desktop/` | tidak | wajib |
| Hanya `scripts/`, `deploy/`, `docs/`, `.github/`, `.claude/`, `.superpowers/`, berkas `.md`, atau berkas di akar repo (mis. `package.json`, `bun.lock`) | tidak | tidak |

**Untuk `web/`, ikuti [CLAUDE.md](../../CLAUDE.md):** keputusan pemilik di sana meminta fragmen di **kedua** komponen (server dan desktop), dan petunjuk `make:changelog` mengikutinya. Tabel di atas menggambarkan perilaku gerbang CI, yang (seperti tertulis di [ci-cd.md](../ci-cd.md)) baru menuntut fragmen server untuk `web/`; fragmen desktop yang terlupa tidak tertangkap di sana. Meluruskan gerbangnya masih [menunggu keputusan pemilik](known-friction.md#menunggu-keputusan-pemilik).

Hal yang sering menjebak:

- Menambah baris ke fragmen yang sudah ada di `dev`, atau mengganti nama fragmen, **tidak dihitung**. Pastikan `git status` menampilkannya sebagai berkas baru.
- Gerbang juga memvalidasi **semua** fragmen yang ada di kedua komponen, jadi satu fragmen rusak menggagalkan check.
- Bila perubahan memang tidak perlu dicatat, beri PR label `tanpa-changelog`.
- Gerbang ini (`.github/workflows/changelog.yml`) hanya berjalan untuk PR yang bertujuan ke `dev`. Komentar di workflow menyebutnya peringatan, bukan penghalang merge; tetap perlakukan sebagai wajib.

## 6. Commit dan PR

Pesan commit mengikuti gaya riwayat repo: `tipe(area): ringkasan`.

```powershell
git add <berkas>
git commit -m "feat(item): tambah filter merk"
git push -u origin feat/nama-fitur
```

Buka PR dengan tujuan **`dev`** (lewat web GitHub, atau `gh pr create --base dev` bila GitHub CLI terpasang).

Daftar periksa sebelum meminta review:

- `bun run check` hijau.
- Fragmen changelog ada (atau label `tanpa-changelog`).
- `bun run qc sync --check` tidak melaporkan artefak basi.
- Modul yang punya panduan di aplikasi: checklist di [conventions.md](conventions.md#panduan-interaktif-checklist-tiap-rilis).
- Ada perubahan yang harus dipasang manual di VPS (lihat langkah 9): tulis di deskripsi PR.
- Tidak ada rahasia, `.env`, atau berkas kunci yang ikut ter-commit.

Bila PR cabangmu sudah di-merge atau ditutup, commit susulan tidak ikut masuk. Periksa dengan `git fetch origin` lalu `git log origin/dev..HEAD`; sisanya butuh PR baru.

## 7. CI pada PR

`.github/workflows/test.yml` memanggil `ci.yml`. Job yang berjalan dipilih menurut berkas yang berubah (`scripts/ci-changes.ts`):

| Berkas berubah | typecheck, Biome, tes `scripts/`, `shared/`, `countrylock/` | tes server (8 shard) | tes web (4 shard) | desktop (Windows) | uji bangun image |
|---|---|---|---|---|---|
| `server/` | ya | ya | tidak | tidak | ya |
| `web/` | ya | tidak | ya | tidak | ya |
| `shared/` | ya | ya | ya | tes dan kemas | ya |
| `countrylock/` | ya | tidak | ya | tes dan kemas | ya |
| `desktop/` | ya | tidak | tidak | tes dan kemas | hanya bila `desktop/package.json` |
| `deploy/` | ya | ya | tidak | tidak | tidak |
| `.github/workflows/` | ya | tidak | tidak | tidak | tidak |
| `docs/`, `.claude/`, `.superpowers/`, `.md` | tidak (kecuali `docs/ci-cd.md`) | tidak | tidak | tidak | tidak |
| Lainnya (`scripts/`, berkas akar, `.github/actions/`, folder baru) | ya | ya | ya | tes dan kemas | ya |

Job `test` adalah gerbangnya: lulus bila pemeriksaan sukses atau dilewati.

Perhatikan bedanya dengan changelog: PR yang hanya mengubah `scripts/` menjalankan seluruh CI tetapi tidak butuh fragmen.

## 8. Merge dan deploy

**Merge PR langsung men-deploy.** Push langsung ke `dev` atau `main` tidak memicu deploy.

| Kejadian | Hasil |
|---|---|
| PR di-merge ke `dev` | deploy ke staging |
| PR `dev` ke `main` di-merge, variabel repo `RELEASE_FLOW` kosong atau `langsung` | deploy ke production |
| PR ke `main` saat `RELEASE_FLOW` = `tag` | merge biasa tidak men-deploy; production lewat alur rilis |
| Label `skip-deploy` dipasang **sebelum** merge | PR itu tidak men-deploy; kodenya ikut deploy berikutnya |

Urutan di `deploy-server.yml`: pemeriksaan (`ci`), bangun image (dilewati bila isi image tak berubah, mis. PR hanya `desktop/` atau workflow), deploy lewat SSH, lalu penanda `refs/deployed/<env>`. PR yang hanya mengubah `docs/` atau berkas `.md` tidak memicu workflow deploy.

Bila versi baru gagal sehat, image dikembalikan ke versi sebelumnya, **tetapi migrasi database tidak dibatalkan**. Karena itu migrasi harus kompatibel mundur ([database-and-migrations.md](database-and-migrations.md); [ci-cd.md](../ci-cd.md), "Migrasi basis data dan pengembalian").

Nilai `RELEASE_FLOW` yang sedang berlaku diatur di Settings repo GitHub, tidak terlihat dari kode; tanyakan pemilik.

## 9. Yang TIDAK dibawa CI

CI hanya mengganti versi image di VPS. Hal berikut harus disalin atau diisi **manual di VPS sebelum merge** PR yang membutuhkannya:

- `deploy/compose.yml`
- `deploy/deploy.sh`
- `deploy/mariadb/qc.cnf`
- variabel baru di `.env` VPS (variabel baru di `server/src/config.ts` juga harus ada di `deploy/compose.yml` dan `deploy/.env.example`)
- konfigurasi nginx (contoh: `deploy/nginx/qc.conf.example`)

Bila kamu tidak punya akses VPS, tulis dengan jelas di deskripsi PR apa yang harus dilakukan dan minta pemilik mengerjakannya sebelum merge. Langkahnya: [ci-cd.md](../ci-cd.md), "Perubahan berkas deploy", dan [deploy-vps.md](../deploy-vps.md).

## 10. Rilis berversi (ringkas)

Biasanya dikerjakan pemilik. Rinci dan prasyaratnya di [ci-cd.md](../ci-cd.md).

```powershell
bun run release:prepare server patch --dry-run
bun run release:prepare desktop minor --dry-run
bun run release:prepare both patch patch --dry-run
```

- `server` dan `both` hanya jalan bila `RELEASE_FLOW` = `tag`.
- Perintah ini menyiapkan cabang `release/...`, merangkum fragmen ke `CHANGELOG.md`, dan membuka PR ke `main`. PR rilis di-merge dengan **merge commit**; `release.yml` lalu menerbitkan tag dan GitHub Release.
- Memasang ulang versi server yang sudah dirilis (naik atau turun): workflow "Deploy Tag" (`deploy-tag.yml`) dari tab Actions.
