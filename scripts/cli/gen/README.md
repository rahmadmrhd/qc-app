# Generator `make:*` (scripts/cli/gen)

Berkas di folder ini hanya **merencanakan** perubahan (`Plan` dari `../lib/files.ts`). Yang menulis ke disk adalah
perintah di `../commands/` lewat satu panggilan `plan.apply()`. Kontrak lengkap tiap fungsi ada di komentar kepala
berkasnya; bila dokumen ini berbeda, kodenya yang benar.

| Berkas | Isi |
|---|---|
| `server.ts` | `planServerModule`, `planServerRoute`, `postApplySteps` (sisi `shared/` dan `server/`). Templat: `../templates/server/`. |
| `web.ts` | `planWebModule`, `planWebPage`, `planWebComponent`, `planWebQuery`. Templat: `../templates/web/`. |
| `apply.ts` | Bagian bersama `make:module` dan `make:route`: menjalankan perintah lanjutan, mencetak langkah berikutnya. |
| `tables.ts` | Pemeriksaan nama tabel: kata cadangan MariaDB, dan nama yang sudah dipakai migrasi atau daftar seed. |
| `route-tree.ts` | Membangkitkan `web/src/routeTree.gen.ts` tanpa Vite (`bun run scripts/cli/gen/route-tree.ts`). |

## make:module

```
bun run qc make:module <nama> --permission <kunci> [--label "Nama Tampil"] [--plural nama] [--soft-delete]
    [--scope global|location|bu] [--no-web] [--no-server] [--no-migration] [--with-fragment] [--dry-run]
```

- Semua perencanaan (server lalu web, ditambah fragmen) selesai sebelum satu-satunya `apply()`. Bila satu sisi menolak
  atau satu berkas tujuan sudah ada, **tidak ada** yang ditulis. Bila penulisannya sendiri gagal di tengah (mis. berkas
  dikunci program lain), isi lama berkas yang disisipi dikembalikan sebisanya dan galatnya mendaftar berkas baru yang
  harus dihapus sendiri sebelum menjalankan ulang.
- Sesudah menulis: `biome check --write` pada berkas TypeScript/TSX yang dibuat atau disisipi, lalu
  `bun run api:snapshot`. Bila salah satunya gagal, berkas tetap ada, kode keluar 1, dan perintah yang harus diulang
  dicetak.
- `--permission` harus kunci izin yang **sudah ada** (boleh dilewati hanya bila nama modul sama dengan kuncinya).
  Generator tidak membuat izin baru; langkah manualnya dicetak.
- `--scope` hanya pemeriksa: cakupan mengikuti klasifikasi izin.
- Nama: huruf, angka, `-`, `_`; maksimal 40 karakter. Jamak bawaan memakai aturan bahasa Inggris (`gudang` menjadi
  `gudangs`), jadi untuk nama Indonesia biasanya lebih enak diisi `--plural`.
- `--label` hanya huruf, angka, spasi, dan `-` (nilainya masuk ke literal kode).

Yang ditolak:

| Kombinasi | Alasan |
|---|---|
| `--no-web` bersama `--no-server` | Tidak ada yang dibuat. |
| Nama jamak (tabel) berupa kata cadangan MariaDB (`lines`, `rows`, `keys`, `order`) | Migrasi dan kueri hasil templat akan galat sintaks. |
| Tabel sudah dibuat migrasi mana pun atau terdaftar di daftar seed (`settings`, `counters`) | `CREATE TABLE IF NOT EXISTS` tidak berbuat apa-apa dan modul memakai tabel orang lain. Berlaku juga dengan `--no-migration`: buat modulnya dulu, baru tulis migrasi tabelnya. |
| `--no-server` bersama `--soft-delete` atau `--no-migration` | Keduanya hanya mengubah sisi server. |
| Izin berlokasi tanpa `--no-web` | Halaman web butuh `locationIds`/`locationId`, belum dibangkitkan. |
| Izin berlokasi bersama `--soft-delete` | Hak melihat data terhapus per lokasi perlu rancangan sendiri. |

Tanpa `--soft-delete`, DTO tidak punya `status`, jadi templat web dibangkitkan tanpa lencana status.

## make:route

```
bun run qc make:route <modul> <aksi> --verb GET|POST|PUT|PATCH|DELETE [--path /jalur] [--permission kunci]
    [--level view|edit|manage] [--status 201] [--no-web] [--dry-run]
```

- `<modul>` = folder di `server/src/modules` atau nama grup rute (`stickerTypes`). Id yang dibuat: `<grup>.<aksi>`.
- Tanpa `--permission`, kunci izin diturunkan hanya bila semua rute grup itu memakai satu kunci yang sama; kunci yang
  dipakai selalu dicetak. Level bawaan: `view` untuk GET, `edit` untuk verba lain.
- Di Git Bash, tulis `--path` tanpa garis miring awal (`customers/{id}/arsip`), karena `/...` diubah menjadi jalur
  Windows.
- Id yang sudah ada ditolak. Perubahan yang merusak kompatibilitas = id baru `<grup>.<aksi>@2`, ditulis manual
  (kebijakan versi API di `CLAUDE.md`).
- Belum didukung: rute di modul berlokasi, id tiga bagian (`access.users.list`), parameter jalur selain `{id}`.

## Yang selalu dikerjakan manual

- Union eksplisit `Pick<RouteTable, XMethod>` pada `routes.ts` modul lama.
- Relasi dan filter BU untuk izin ber-BU (`docs/adding-a-module.md`, "Modul ber-BU").
- Tinjauan tes lokasi untuk modul berlokasi, dan batas muatan di `server/src/http/body.test.ts`.
- Kunci izin baru.
- Di web: hapus/pulihkan, `ActivityLog`, filter jamak, aksi massal, panduan interaktif, ikon menu, dan harapan di
  `web/src/app/navigation.test.ts` bila butir menu baru mengubah isi menu yang disematkan tes.
- Fragmen changelog (kecuali `make:module --with-fragment`).

## Mengubah templat

Jalankan `bun test scripts/cli --timeout 60000`, lalu buktikan di pohon proyek: bangkitkan modul contoh (dengan dan
tanpa `--soft-delete`), `bun run qc sync`, `bun run qc check:fast`, lalu hapus lagi berkas contoh dan kembalikan berkas
yang disisipi dari salinan yang dibuat **sebelum** membangkitkan. Tes `rest.test.ts` hasil bangkitan butuh MariaDB.

Penanda templat: `{{variabel}}` diisi `lib/render.ts`; baris `@@<flag>: isi` hanya dipertahankan bila flag-nya aktif
(`applyTags` di `server.ts`).

Titik sambung di berkas besar tidak boleh bergantung pada entri terakhir sebuah daftar (pakai baris pembuka atau
penutupnya), dan dihitung pada teks LF; `Plan` mengembalikan akhiran baris asli berkas tujuan.
