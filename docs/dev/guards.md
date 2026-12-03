# Penjaga arsitektur

"Penjaga" adalah tes yang memindai kode sumber dan gagal bila aturan proyek dilanggar. Pesan gagalnya biasanya berakhir
dengan `Rincian: docs/dev/guards.md#<id>`; cari bagian dengan nama `<id>` itu di bawah.

Menjalankan:

```powershell
bun run qc guards                       # semua penjaga tanpa basis data
bun run qc guards --list                # daftar id
bun run qc guards --only page-frame     # satu penjaga (boleh diulang)
bun run qc guards --only page-frame --verbose
bun run qc check:fast                   # typecheck + Biome + semua penjaga
```

Perintahnya sama di PowerShell dan bash. `check:fast` bukan pengganti `bun run check` (tes penuh, lihat
[testing.md](testing.md)).

Penjaga yang memakai vitest (`route-meta`, `module-guide-coverage`, `filter-limits`, `activity-wiring-web`) memuat
konfigurasi Vite, jadi `web/src/routeTree.gen.ts` dapat dibangkitkan ulang sebagai efek samping. Karena itu penjaga
`route-tree` dijalankan lebih dulu, sebelum yang lain.

Bentuk umum pesan gagal dari penjaga yang memakai `scripts/guard-hints.ts` (ini bentuk, bukan keluaran sungguhan):

```
<ringkasan>: N pelanggaran
  - <berkas:baris>  <apa yang salah>
Cara memperbaiki: <langkah>
Rincian: docs/dev/guards.md#<id>
```

| Id di `--only` | Bagian |
|---|---|
| `soft-delete` | [soft-delete](#soft-delete) |
| `migration-names`, `migration-contract` | [migrations](#migrations) |
| `api-snapshot` | [api-snapshot](#api-snapshot) |
| `route-tree` | [route-tree](#route-tree) |
| `route-meta` | [route-meta](#route-meta) |
| `module-guide-coverage` | [module-guide-coverage](#module-guide-coverage) |
| `filter-limits` | [filter-limits](#filter-limits) |
| `page-frame` | [page-frame](#page-frame) |
| `native-select` | [native-select](#native-select) |
| `raw-palette` | [raw-palette](#raw-palette) |
| `legacy-variants` | [legacy-variants](#legacy-variants) |
| `native-file-input` | [native-file-input](#native-file-input) |
| `mobile-navigation` | [mobile-navigation](#mobile-navigation) |
| `pwa-server-paths` | [pwa-server-paths](#pwa-server-paths) |
| `deploy-files` | [deploy-files](#deploy-files) |
| `activity-wiring` (ikut menjalankan `activity-wiring-web`) | [activity-wiring](#activity-wiring) |
| `activity-wiring-web` | [activity-wiring](#activity-wiring) |
| `no-nul-bytes` | [nul-bytes](#nul-bytes) |
| `no-raw-recursive-rm` | [raw-recursive-rm](#raw-recursive-rm) |
| (tidak ada di `qc guards`) | [changelog-fragment](#changelog-fragment) |

## soft-delete

Penjaga soft delete.

**Yang dijaga.** Setiap `FROM` atau `JOIN` ke tabel ber-soft-delete di `server/src` dan `server/scripts` (bukan berkas
tes, bukan `test-support`) harus menyaring record terhapus, atau tercatat di daftar pengecualian
`server/src/core/soft-delete-pending.ts`.

**Kenapa.** Record yang "dihapus" masih ada di tabel (`deleted_at` terisi). Kueri yang lupa menyaring akan menghitung,
menawarkan, atau memberi hak berdasarkan data yang menurut pengguna sudah tidak ada. Aturan produknya ada di
`docs/superpowers/specs/2026-11-20-soft-delete-design.md`.

**Berkas.**

- Tes: `server/src/core/soft-delete-guard.test.ts` (tidak butuh basis data).
- Pemindai: `server/src/core/soft-delete-scan.ts`.
- Daftar: `server/src/core/soft-delete-pending.ts`.
- Tabel yang dijaga: `SOFT_DELETE_TABLES` di `server/src/core/soft-delete.ts`, ditambah tabel anak di `CHILD_PARENTS`
  (mis. `serial_events` anak `serials`, `item_business_units` anak `items`).

**Cara pemindai menilai.**

- Yang dibaca hanya isi literal string atau template. Literal yang diawali `UPDATE` atau `DELETE`, isi `EXISTS(...)`, dan
  komentar dilewati.
- Dianggap tersaring bila di literal itu ada `alias.deleted_at =`, `<>`, atau `!=`, atau `${liveWhere('alias')}` /
  `${deletedWhere('alias')}`. `deleted_at` tanpa alias hanya dihitung bila literal memuat satu rujukan tabel.
- Menyebut `deleted_at` di `SELECT` atau `ORDER BY` tanpa membandingkannya tidak dihitung.
- Penyaring yang dirakit lewat array (`where.push(...)`) tidak terlihat. Taruh penyaringnya di literal kueri.
- Fragmen SQL berupa konstanta (mis. `HANDOVER_FROM`, `SERIAL_FROM`) diperluas ke tiap kueri pemakainya. Nama tabel
  `FROM ${...}` yang tak dapat diperluas dilaporkan sebagai `*dinamis` dan tidak pernah dianggap tersaring.
- Tabel anak lolos bila minimal satu induknya di-JOIN di literal yang sama dan semua induk yang di-JOIN tersaring.

**Format kunci.** Tiap rujukan punya kunci `tabel@n#sidik`:

- `n` = urutan kemunculan tabel itu di berkas tersebut. Semua rujukan dihitung, termasuk yang sudah tersaring.
- `sidik` = hash 8 heksadesimal dari teks mentah literal (spasi dinormalkan).

Di `SOFT_DELETE_PENDING` kuncinya dikelompokkan per berkas. Di `SOFT_DELETE_EXEMPT` kuncinya `"<berkas>#tabel@n#sidik"`
dengan alasan sebagai nilai.

**PENDING dan EXEMPT.**

| Daftar | Arti | Alasan | Cara keluar dari daftar |
|---|---|---|---|
| `SOFT_DELETE_PENDING` | Utang: kueri belum disaring | tidak disimpan | tambah penyaring, lalu `--prune` |
| `SOFT_DELETE_EXEMPT` | Sah tanpa penyaring | wajib, spesifik per kueri | hapus bila kuerinya berubah atau hilang |

Satu kemunculan tidak boleh ada di kedua daftar, tidak boleh ada kunci ganda, alasan EXEMPT tidak boleh kosong, dan
berkas di PENDING tidak boleh punya daftar kosong. Jangan menambah entri PENDING baru untuk kode baru.

**Entri basi.** Entri yang tak lagi cocok dengan rujukan tak tersaring mana pun membuat tes gagal. Jenisnya:

| Jenis | Arti | Tindakan |
|---|---|---|
| nomor bergeser (sidik sama) | ada sisipan atau penghapusan kueri di atasnya | `--update` |
| isi kueri berubah (sidik berbeda) | kuerinya diedit | tinjau alasannya, lalu `--update --accept` |
| sidik sama tetapi jumlahnya tak sama | pasangannya tak dapat ditentukan | `--update --accept <kunci>=<kunciBaru>` |
| berkas hilang, kueri ada di berkas lain | kode dipindah | `--add` di berkas baru (atau saring), lalu `--prune` |
| kueri kini sudah tersaring | utang lunas | `--prune` |
| kueri sudah tidak ada / berkasnya tidak ada | kode dibuang | `--prune` |

**Perintah bantu.**

```powershell
bun run qc guard:soft-delete                      # sama dengan --check; kode keluar 1 bila ada masalah
bun run qc guard:soft-delete --explain server/src/modules/files/service.ts
bun run qc guard:soft-delete --explain server/src/modules/files/service.ts:178
bun run qc guard:soft-delete --prune --dry-run    # buang entri basi yang aman (kueri tersaring atau hilang)
bun run qc guard:soft-delete --update             # geser nomor @n; hanya yang sidiknya sama persis
bun run qc guard:soft-delete --update --accept "<berkas>#<kunci lama>"
bun run qc guard:soft-delete --update --accept "<berkas>#<kunci lama>=<kunci baru>"
bun run qc guard:soft-delete --add <berkas>:<baris> --reason "alasan spesifik kueri ini" [--table <tabel>]
```

- Pilih satu mode per pemanggilan. `--dry-run` hanya untuk `--prune`, `--update`, dan `--add`.
- Perintah yang menulis akan memformat `soft-delete-pending.ts` dengan Biome. Periksa hasilnya dengan `git diff`.
- `--update` tidak menerima kueri yang isinya berubah. Ia menampilkan kueri lama (diambil dari `git show HEAD`) dan
  kandidat barunya supaya kamu bisa menilai.
- `--accept` ditulis sebagai `<berkas>#<kunci lama>`. Bagian `=<kunci baru>` (bentuk `tabel@n#sidik`) wajib bila
  kandidatnya lebih dari satu.
- `--add` hanya menulis ke EXEMPT. Alasan harus satu baris, minimal 30 karakter dan 5 kata, bukan teks umum ("aman",
  "sesuai spek", dan sejenisnya) dan bukan isian contoh. `--table` wajib bila baris itu memuat rujukan ke beberapa tabel.
- `--add` menolak rujukan yang sudah tersaring atau sudah terdaftar. Memindahkan entri PENDING menjadi EXEMPT dilakukan
  manual dan merupakan keputusan pemilik produk.

Keluaran sungguhan saat lolos (2026-12-03; angkanya berubah mengikuti kode):

```
Dipindai 300 berkas: 536 rujukan ke tabel soft delete, 273 tanpa penyaring (daftar: 253 EXEMPT, 20 PENDING).
OK Penjaga soft delete lolos: semua rujukan tersaring atau terdaftar, tak ada entri basi.
```

Cuplikan sungguhan `--explain` untuk satu entri PENDING:

```
server/src/modules/files/service.ts:178
  kueri : SELECT 1 AS ok FROM item_business_units WHERE item_id = ? AND bu_id IN (${itemBuIds.map(() => '?').join(',')}) LIMIT 1
  alias yang tersaring di literal ini: (tidak ada)
  - FROM item_business_units [baris 178]: TIDAK TERSARING
      alasan : tabel anak item_business_units: tak ada induknya (items) yang di-JOIN di literal ini, jadi anak dari induk terhapus ikut terbaca
      status : terdaftar di PENDING (utang: kueri ini harus disaring)
```

**Contoh pesan gagal** (bentuk dari kode tes; bagian dalam `<...>` diisi saat gagal):

```
Ada 1 FROM/JOIN ke tabel ber-soft-delete yang tidak menyaring record terhapus dan belum terdaftar:
  <berkas>:<baris>  FROM <tabel> (alias <alias>) tanpa penyaring, kunci "<tabel>@<n>#<sidik>"
    (entri lama "<kunci>" kemungkinan bergeser ke sini: sidik sama)
Cara memperbaiki (pilih satu per kueri):
  1) Tambahkan ${liveWhere('<alias>')} di literal kueri itu (klausa WHERE, atau ON bila LEFT JOIN). ...
  2) Bila memang sah tanpa penyaring: bun run qc guard:soft-delete --add <berkas>:<baris> --reason "alasan spesifik kueri ini".
  Penjelasan per kueri: bun run qc guard:soft-delete --explain <berkas>:<baris>
  Entri lama hanya bergeser nomor: bun run qc guard:soft-delete --update
Rincian: docs/dev/guards.md#soft-delete
```

Baris "bergeser" hanya muncul bila ada pasangan yang cocok. Entri basi dilaporkan tes kedua dengan awalan
`Ada N entri PENDING/EXEMPT yang basi`, satu baris `[PENDING|EXEMPT] <berkas> <kunci>: <jenis>` per entri.

**Cara memperbaiki, langkah demi langkah.**

1. Jalankan `bun run qc guard:soft-delete`.
2. Bila ada **pelanggaran** yang diberi catatan "kemungkinan bergeser", kerjakan `--update` dulu.
3. Untuk pelanggaran yang tersisa, jalankan `--explain <berkas>:<baris>`.
4. Hampir selalu jawabannya menambah penyaring. Literal harus template (backtick):

   ```ts
   import { liveWhere } from '@server/core/soft-delete';

   `SELECT i.id FROM items i
    LEFT JOIN brands b ON b.id = i.brand_id AND ${liveWhere('b')}
    WHERE ${liveWhere('i')}`;
   ```

   Pada `LEFT JOIN`, penyaring ditaruh di `ON`. Di `WHERE` ia diam-diam mengubah join menjadi inner join.
   Perhatikan aturan produknya: record terhapus sering **tetap harus tampil** sebagai rujukan (nama + penanda
   "Terhapus"). Dalam kasus itu jangan saring, daftarkan di EXEMPT dengan alasan.
5. Bila sah tanpa penyaring, pakai `--add` dengan alasan yang menjelaskan mengapa **kueri itu** sah.
6. Jalankan lagi `--check`. Bila ada entri basi, pakai tabel jenis di atas.

**Contoh kasus pergeseran @n.** Berkas `x.ts` punya satu kueri terdaftar:

```ts
b('SELECT 1 FROM items WHERE id = ?'); // terdaftar sebagai items@1#<sidik B>
```

Kamu menambah kueri baru yang **sudah benar** di atasnya:

```ts
a(`SELECT 1 FROM items i WHERE ${liveWhere('i')}`); // sekarang inilah items@1
b('SELECT 1 FROM items WHERE id = ?'); // menjadi items@2#<sidik B>
```

Kode barumu tidak salah, tetapi tes gagal dua kali: `items@2#<sidik B>` dilaporkan sebagai pelanggaran, dan
`items@1#<sidik B>` sebagai entri basi. Karena sidiknya sama, cukup:

```powershell
bun run qc guard:soft-delete --update
```

Alasan dan status entri dipertahankan. Pada berkas besar satu sisipan dapat menggeser banyak entri sekaligus; itu
normal, dan `--update` menggesernya semua. Hasil perubahannya ikut di-commit.

## migrations

Dua penjaga: penamaan berkas (`migration-names`) dan penanda contract (`migration-contract`). Panduan menulis migrasi
ada di [database-and-migrations.md](database-and-migrations.md).

**Yang dijaga.**

- Nama migrasi baru wajib `YYYYMMDDHHMMSS_nama.sql` (UTC). Daftar berformat lama `NNNN_nama.sql` dibekukan.
- Stempel harus tanggal dan jam yang nyata, dan tidak lebih awal dari `20261203000000`.
- Pola nama di kode sama dengan pola di `deploy/deploy.sh` dan `.github/workflows/deploy-tag.yml`.
- Migrasi yang memuat `DROP`, `RENAME`, atau `CHANGE [COLUMN]` di luar komentar wajib berbaris pertama `-- qc:contract`.
  Sebaliknya, berkas berpenanda wajib memuat salah satunya.
- Daftar migrasi lama (`NNNN_`) yang berstatus contract dikunci: `0002`, `0003`, `0012`, `0030`, dan `0036`. Menambah
  atau membuang penandanya pada berkas lama menggagalkan tes.

**Kenapa.** Nomor urut membuat dua cabang berebut nomor yang sama. Nama berkas tercatat di tabel `schema_migrations`,
jadi mengganti nama membuat migrasi dijalankan lagi. Penanda contract dibaca pagar downgrade saat deploy.

**Berkas tes.** `scripts/migration-names.test.ts`, `scripts/migration-contract.test.ts` (pemindai
`scripts/migration-contract.ts`; aturan nama `server/src/core/migration-names.ts`).

```powershell
bun run qc guards --only migration-names --only migration-contract
```

**Contoh pesan gagal** (teks dari kode tes):

```
Migrasi baru wajib YYYYMMDDHHMMSS_nama.sql: ganti nama (mis. dengan bun run qc make:migration). Berkas: <nama>
```

```
Migrasi destruktif (DROP, RENAME, atau CHANGE) tanpa penanda contract:
  - server/migrations/<berkas>.sql:<baris>
Cara memperbaiki: tulis `-- qc:contract` PERSIS di baris pertama ...
Rincian: docs/dev/guards.md#migrations
```

```
Migrasi berpenanda -- qc:contract tetapi tanpa DROP, RENAME, atau CHANGE di luar komentar: ...
```

```
Migrasi lama yang sudah diterapkan berubah status contract:
  - server/migrations/<berkas>.sql:1  kehilangan penanda -- qc:contract (atau berkasnya hilang/ganti nama)
Cara memperbaiki: kembalikan isi berkas migrasi itu seperti semula ...
Rincian: docs/dev/guards.md#migrations
```

**Cara memperbaiki.**

1. Nama ditolak: buat berkas dengan generator, pindahkan isinya, hapus berkas lama. Lakukan hanya bila migrasi itu
   **belum pernah** diterapkan di basis data bersama (staging, production).

   ```powershell
   bun run qc make:migration tambah_kolom_catatan
   ```

2. Destruktif tanpa penanda: pastikan dulu memang boleh (expand lalu contract di rilis berikutnya), baru tambahkan
   `-- qc:contract` di baris pertama. Pemindai bersifat luas: `DROP KEY`, `RENAME INDEX`, bahkan kata itu di dalam
   literal string ikut terhitung. Komentar yang diabaikan hanya blok `/* */` dan baris yang diawali `--`.
3. Berpenanda tetapi tidak destruktif: isi pernyataannya, atau buang penandanya. Kerangka kosong dari
   `make:migration --contract` memang sengaja gagal.
4. Status contract berkas lama berubah: kembalikan isi berkas itu seperti semula; perubahan skema = migrasi baru.
5. Jangan menambah entri ke daftar `LEGACY_MIGRATIONS` di tes.

## api-snapshot

Kontrak API kompatibel mundur.

**Yang dijaga.** Bentuk kabel tiap rute (`shared/api.ts`) dibandingkan dengan potret `shared/api-contract.snapshot.json`:
verba, jalur, query, `create`, status, `etag`, `ifMatch`, `rawBody`, `multipart`, `download`. Menghapus atau mengubah
rute yang sudah ada ditolak.

**Kenapa.** Tab web lama dan aplikasi desktop yang belum diperbarui masih memanggil kontrak lama.

**Berkas.** `scripts/api-snapshot.ts`, `shared/api-snapshot.ts` (aturan), tes `shared/api-snapshot.test.ts` dan
`shared/api-versions.test.ts`. Kesejajaran tabel rute dengan handler server dijaga `server/src/routes.test.ts` (butuh
MariaDB, tidak ikut `qc guards`).

```powershell
bun run qc guards --only api-snapshot    # sama dengan: bun run api:snapshot --check
bun run qc sync --check                  # juga mendeteksi potret yang basi karena rute baru
bun run qc sync                          # perbarui potret dan routeTree
```

`api:snapshot --check` **hanya** memeriksa kompatibilitas: rute baru yang belum masuk potret tetap lolos. Basinya potret
terlihat lewat `qc sync --check`. Keluaran sungguhan saat lolos (2026-12-03): `Kontrak sesuai potret (252 rute).`

**Contoh pesan gagal.** `Rute <id> hilang dari kontrak tanpa dicatat di RETIRED_ROUTES`, pesan sejenis untuk perubahan
verba, jalur, atau query, dan dari tes server:

```
Tabel rute server (server/src/routes.ts) tidak sama dengan API_ROUTES (shared/api.ts).
Ada di API_ROUTES tanpa handler: ...
Ada handler tanpa entri API_ROUTES: ...
```

**Cara memperbaiki.**

1. Hanya menambah rute: `bun run qc sync`, lalu commit potretnya.
2. Mengubah bentuk rute yang sudah ada: jangan. Buat id baru `<grup>.<aksi>@2` yang berdampingan, naikkan `latest` di
   `API_GROUP_VERSIONS` (`shared/api-versions.ts`), dan jadikan handler lama adaptor tipis.
3. Menghapus rute: tandai `deprecated`, rilis server, minimal 24 jam kemudian hapus dari `API_ROUTES` dan catat di
   `RETIRED_ROUTES`, lalu rilis lagi (bagian "Kebijakan versi API" di `CLAUDE.md`).
4. Rute tanpa handler: daftarkan `<modul>Routes()` di `realRoutes()` (`server/src/routes.ts`). `bun run qc make:route`
   membuatkan kerangkanya.

## route-meta

Meta rute web.

**Yang dijaga.** Setiap rute daun di bawah `/_app` tercatat di tabel `ROUTE_KINDS` beserta jenisnya (`index`, `view`,
`form-narrow`, `form-default`, `form-full`, `other`); `staticData.pageWidth` sesuai jenisnya; rute form, detail, dan rute
yang bukan tujuan butir menu punya `staticData.crumb`; tujuan butir menu tidak punya `crumb`; penanda `locationAware`
sama dengan array `LOCATION_AWARE`.

**Kenapa.** Breadcrumb, judul header ponsel, dan lebar halaman diambil dari data ini. Rute baru dipaksa memutuskannya.

**Berkas tes.** `web/src/app/route-meta-coverage.test.ts`.

```powershell
bun run qc guards --only route-meta
```

**Contoh ringkasan gagal.** `Tabel ROUTE_KINDS tidak sinkron dengan rute daun di /_app`,
`Lebar halaman (staticData.pageWidth) tidak sesuai jenis halaman`,
`Rute form dan detail wajib punya crumb (breadcrumb dan judul header ponsel)`,
`Rute tercantum lebih dari sekali di ROUTE_KINDS (baris terakhir diam-diam menang)`.

**Cara memperbaiki.**

1. Bila rute barumu belum dikenal sama sekali, bangkitkan dulu pohon rute ([route-tree](#route-tree)).
2. Tambahkan baris yang dicetak pesan galat ke `ROUTE_KINDS`. Jangan mengubah baris pembuka
   `const ROUTE_KINDS: Record<string, PageKind> = {`: generator `make:module` dan `make:page` menyisipkan tepat
   sesudahnya.
3. `form-narrow` memasang `pageWidth: 'narrow'`, `form-full` memasang `'full'`, jenis lain tidak memasang `pageWidth`.
4. Pasang atau buang `crumb` sesuai pesan.
5. Halaman berlokasi: beri `locationAware` di `staticData` dan catat di `LOCATION_AWARE`.

## route-tree

Pohon rute hasil bangkitan.

**Yang dijaga.** `web/src/routeTree.gen.ts` dibangkitkan dari berkas di `web/src/routes/` dan **ikut di-commit**. Bila
basi, typecheck dan penjaga rute melihat daftar rute yang salah. Jangan menyunting berkas itu dengan tangan.

**Memeriksa.** Penjaga ini menjalankan `bun run qc sync --check --only route-tree`, selalu sebelum penjaga lain (penjaga
vitest membangkitkan ulang berkasnya, sehingga bila bersamaan berkas basi bisa tampak mutakhir).

```powershell
bun run qc guards --only route-tree
bun run qc sync --only route-tree        # memperbaiki
```

**Cara membangkitkan.**

```powershell
bun run scripts/cli/gen/route-tree.ts    # tanpa Vite, hanya pohon rute
bun run qc sync                          # pohon rute + potret API
bun run qc sync --check                  # hanya memeriksa; berkas dipulihkan
bun run --cwd web typecheck
```

`bun run dev`, `bun run build`, dan vitest juga membangkitkannya.

**Pesan.** Perintah pertama mencetak `routeTree.gen.ts dibangkitkan ulang: ... (ikut di-commit)` atau
`routeTree.gen.ts sudah mutakhir.`. `qc sync --check` melaporkan `route-tree: ... basi` beserta `bun run qc sync`.

**Cara memperbaiki.** Jalankan `bun run qc sync`, lalu commit berkasnya. Bila bentrok saat merge, selesaikan berkas rute
lebih dulu, lalu bangkitkan ulang.

## module-guide-coverage

Cakupan panduan interaktif.

**Yang dijaga.** Setiap modul di `MODULE_LINKS` (`web/src/app/module-links.ts`) punya panduan `dasar`, atau dicantumkan
di `MODULES_WITHOUT_GUIDE_YET`. Daftar itu tidak boleh basi.

**Kenapa.** Modul baru tidak boleh terbit tanpa keputusan sadar soal panduan ("Checklist rilis panduan interaktif" di
`CLAUDE.md`).

**Berkas tes.** `web/src/modules/guide/catalog/module-coverage.test.ts`.

```powershell
bun run qc guards --only module-guide-coverage
```

**Contoh ringkasan gagal.** `Modul di MODULE_LINKS tanpa panduan dasar` dengan butir
`web/src/app/module-links.ts:<baris>  modul '<kunci>' belum punya panduan dasar dan belum dicantumkan`, atau
`Entri MODULES_WITHOUT_GUIDE_YET sudah tidak berlaku`.

**Cara memperbaiki.** Pilih satu:

1. Buat panduan: entri `kind: 'dasar'` dengan `izin: { module: '<kunci>', level: 'view' }` di
   `web/src/modules/guide/catalog/<modul>.ts`, plus id dan versinya di `GUIDE_IDS` dan `GUIDE_VERSIONS`
   (`shared/guides.ts`) dalam perubahan yang sama.
2. Tunda: tambahkan kunci modul ke `MODULES_WITHOUT_GUIDE_YET` dengan komentar alasan.

Untuk entri basi, hapus entri (dan komentarnya).

## filter-limits

Batas filter jamak.

**Yang dijaga.** `FILTER_LIST_MAX` di `web/src/lib/filter-limits.ts` sama dengan `server/src/core/validate.ts`; skema
search param jamak memakai `.max(FILTER_LIST_MAX)`; setiap `MultiSelect`/`LinkMultiField` di berkas filter yang terdaftar
memasang `maxSelected`; batas BU/Lokasi `ScopeEditor` dashboard tidak menyimpang.

**Kenapa.** Tanpa batas di UI, nilai ke-21 dibuang diam-diam atau ditolak server.

**Berkas tes.** `web/src/lib/filter-limits.test.ts`. Komentar diabaikan saat memindai. `maxSelected={maxIds}` hanya
diterima di `ScopeEditor` dashboard (bawaan `maxIds` = `FILTER_LIST_MAX`).

```powershell
bun run qc guards --only filter-limits
```

**Contoh ringkasan gagal.** `Batas filter jamak di web dan server berbeda`,
`Batas filter jamak (FILTER_LIST_MAX) tidak ditegakkan di UI` dengan butir
`web/src/<berkas>:<baris>: <MultiSelect> tanpa maxSelected={FILTER_LIST_MAX}`,
`Batas BU/Lokasi pada ScopeEditor menyimpang`.

**Cara memperbaiki.**

1. Tambahkan `maxSelected={FILTER_LIST_MAX}` pada komponen yang disebut.
2. Di skema, ganti angka literal `.max(20)` dengan `.max(FILTER_LIST_MAX)`.
3. Berkas filter **baru** didaftarkan sendiri di `FILTER_SCHEMA_FILES` atau `FILTER_COMPONENT_FILES` pada tes; penjaga
   tidak menemukannya otomatis.

## page-frame

Halaman memakai kerangka kit.

**Yang dijaga.** Setiap berkas rute di `web/src/routes` merender `ListPage`, `ViewPage`, `FormPage`, atau `KanbanBoard`
(langsung atau lewat komponen yang dirender, sampai dua tingkat impor), atau tercantum di `ROUTE_EXCEPTIONS` beserta
alasan. Mengimpor saja tidak cukup. Juga: `FormHeader` (form lama) tidak dipakai lagi, dan halaman Catat/Lapor Rusak
Serial Number memakai `FormPage`.

**Kenapa.** Header, aksi, dan perilaku ponsel seragam karena berasal dari kit.

**Berkas tes.** `scripts/page-frame.test.ts`.

```powershell
bun run qc guards --only page-frame
```

**Contoh ringkasan gagal.** `Rute halaman tanpa kerangka kit` dengan butir
`web/src/routes/<berkas>: tidak merender kerangka kit`; `Pengecualian rute di ROUTE_EXCEPTIONS basi`.

**Cara memperbaiki.**

1. Bungkus halaman dengan komponen dari `web/src/components/page/` (atau `KanbanBoard`); form dialog memakai
   `FormDialogShell`. `bun run qc make:page` membuat kerangka yang sudah benar.
2. Pengecualian hanya untuk halaman non-CRUD, dengan alasan, dan atas keputusan pemilik produk.
3. Entri pengecualian basi: hapus.

## native-select

Tanpa `<select>` bawaan.

**Yang dijaga.** Seluruh `.ts`/`.tsx` di `web/src`, termasuk tes, tidak memuat `<select`, `<option`, `<optgroup`,
`NativeSelect`, atau impor `components/ui/select`.

**Kenapa.** Semua pilihan lewat satu inti combobox agar tampilan, keyboard, dan perilaku di dalam dialog seragam.

**Berkas tes.** `scripts/no-native-select.test.ts`.

```powershell
bun run qc guards --only native-select
```

**Contoh ringkasan gagal.** `Elemen <select> bawaan (atau NativeSelect/ui/select) dilarang di web/src`.

**Cara memperbaiki.** Enum atau daftar tetap: `Select`/`MultiSelect` (`web/src/components/select.tsx`). Nilai yang
merujuk record: `LinkField`/`LinkMultiField` (`web/src/components/link-field.tsx`). Di tes ganti
`userEvent.selectOptions` dengan `pickSelect`/`pickLink` (`web/src/test/link-field.ts`).

## raw-palette

Warna lewat token.

**Yang dijaga.** Di `web/src` (bukan tes, di luar `components/ui`) tidak ada kelas palet mentah Tailwind seperti
`text-red-600`. Teks status polos (`text-destructive`, `text-success`, `text-warning`, `text-info`) dilarang, termasuk di
`components/ui`.

**Kenapa.** Kontras mode terang dan gelap hanya dijamin untuk token di `web/src/styles.css`.

**Berkas tes.** `scripts/no-raw-palette.test.ts`.

```powershell
bun run qc guards --only raw-palette
```

**Contoh ringkasan gagal.** `Kelas warna palet Tailwind mentah dilarang di web/src (di luar components/ui)` dan
`Teks status polos (text-destructive/success/warning/info) dilarang`.

**Cara memperbaiki.** Pakai token semantik (`bg-warning`, `bg-warning-text/15`) dan akhiran `-text` untuk teks
(`text-destructive-text`). Daftar `ALLOWED` hanya untuk tiga berkas kamera yang tampil di atas pratinjau gelap; menambah
entri butuh alasan dan persetujuan pemilik produk.

## legacy-variants

Varian lama shadcn.

**Yang dijaga.** `Button`, `Badge`, `Alert`, `AlertDialogAction`, `AlertDialogCancel` (juga `buttonVariants` dan
`badgeVariants`) tidak memakai `variant="default" | "destructive" | "secondary"`. `outline`, `ghost`, dan `link` wajib
menyebut `color`. Berkas tes dan `components/ui` dikecualikan.

**Kenapa.** Warna dan gaya dipisah: `color` x `variant`.

**Berkas tes.** `scripts/no-legacy-variants.test.ts`.

```powershell
bun run qc guards --only legacy-variants
```

**Contoh ringkasan gagal.** `Varian lama Button/Badge/Alert (atau varian gaya tanpa color) dilarang di web/src`.

**Cara memperbaiki.** Ganti `variant="destructive"` menjadi `color="destructive"`; tambahkan `color` pada `outline`,
`ghost`, `link`. Untuk aksi umum pakai `ActionButton`.

## native-file-input

Lampiran berkas lewat kit.

**Yang dijaga.** Tidak ada `<input type="file">` baru di `web/src`. Yang diizinkan:
`web/src/components/file-dialog/file-picker.tsx` dan `web/src/modules/serial/components/import-export-bar.tsx`.

**Kenapa.** Validasi, batas ukuran, seret-lepas, kamera, dan unggahan latar harus seragam.

**Berkas tes.** `scripts/no-native-file-input.test.ts`.

```powershell
bun run qc guards --only native-file-input
```

**Contoh ringkasan gagal.** `Input berkas baru (<input type="file">) dilarang di web/src`.

**Cara memperbaiki.** Pakai `FileDialog` dan `useBackgroundUploads`; untuk kasus inline pakai `FilePicker`,
`FileDropZone`, `intakeFiles`, dan `UploadProgress` dari `web/src/components/file-dialog/`. Menambah `ALLOWED` butuh
persetujuan pemilik produk. Entri `ALLOWED` yang tak terpakai lagi harus dihapus.

## mobile-navigation

Aturan navigasi ponsel.

**Yang dijaga dan cara memperbaiki.**

| Ringkasan gagal | Perbaikan |
|---|---|
| `Overlay modal dirakit langsung dari primitif Radix (tanpa useBackToClose)` | pakai `ui/dialog`, `ui/alert-dialog`, atau `ui/sheet` |
| `Kit overlay tidak lagi memasang useBackToCloseRoot` | kembalikan pemanggilannya di komponen kit itu |
| `Lembar pilihan combobox atau mode pilih tidak memasang useBackToClose` | kembalikan di `combobox.tsx` / `use-long-press-select.ts` |
| `navigate({ search }) di halaman yang sama tanpa replace: true` | tambahkan `replace: true` (filter, cari, urut, tab) |
| `Rute form tulis (new/edit) memakai navigate mentah` | pakai `useStackNavigation` (contoh `web/src/routes/_app/item/new.tsx`) |
| `useBlocker tanpa leaveBlocker` | `shouldBlockFn: leaveBlocker(...)` dari `web/src/lib/leave-blocker.ts` |

**Kenapa.** Di ponsel riwayat peramban diperlakukan sebagai tumpukan layar; tombol kembali harus menutup overlay, bukan
meninggalkan halaman.

**Berkas tes.** `scripts/mobile-navigation-guard.test.ts`.

```powershell
bun run qc guards --only mobile-navigation
```

## pwa-server-paths

Jalur server dan service worker.

**Yang dijaga.** `isServerPath` di `server/src/http/static.ts` sepakat dengan `SERVER_PATH_DENYLIST` di
`web/src/app/pwa/server-paths.ts`. Rute klien bertoken yang tokennya bertitik (`/laporan/<token>`,
`/dashboard-publik/<token>`) adalah halaman SPA, bukan berkas.

**Kenapa.** Bila tidak sepakat, service worker menjawab permintaan API dengan cangkang aplikasi, atau sebaliknya.

**Berkas tes.** `scripts/pwa-server-paths.test.ts`.

```powershell
bun run qc guards --only pwa-server-paths
```

**Contoh ringkasan gagal.** `Daftar rute server (static.ts) dan denylist service worker tidak sepakat` dengan butir
`<rute>: denylist service worker = <x>, seharusnya <y>`.

**Cara memperbaiki.** Ubah kedua berkas bersama. Awalan klien bertoken baru juga perlu dicek di
`web/src/app/parent-chain.ts`, `scripts/verify-dist.ts`, dan konfigurasi nginx (lihat
[known-friction.md](known-friction.md)).

## deploy-files

Variabel lingkungan ikut sampai ke deploy.

**Yang dijaga.** Setiap variabel yang dibaca `server/src/config.ts` diteruskan ke `qc-app` di `deploy/compose.yml`
(kecuali `DEV_LOGIN_EMAIL`, `STATIC_DIR`, `GIT_SHA`) dan tercantum di `deploy/.env.example` (kecuali juga `HOST`, `PORT`,
`NODE_ENV`, `DATABASE_URL`, `RESTORE_DATABASE_URL`, `BACKUP_LOCAL_DIR`, `PROOF_STAGING_DIR`). Berkas `.env.example` tidak
boleh memuat nilai yang tampak seperti rahasia. Kelengkapan `server/.env.example` **tidak** diperiksa.

**Kenapa.** `compose.yml` memakai daftar `environment:` eksplisit. Variabel yang lupa ditulis tidak pernah sampai ke
production.

**Berkas tes.** `server/src/deploy-files.test.ts` (tanpa basis data).

```powershell
bun run qc guards --only deploy-files
```

**Contoh ringkasan gagal.** `Variabel konfigurasi server belum ada di compose.yml` dengan butir
`deploy/compose.yml: <NAMA> dibaca server/src/config.ts tetapi tidak diteruskan ke qc-app`.

**Cara memperbaiki.**

1. Tambahkan `NAMA: "${NAMA:-}"` di `deploy/compose.yml`.
2. Tambahkan ke `deploy/.env.example` (nilai kosong atau pengganti `ganti-...`) dan ke `server/.env.example`.
3. Beri tahu pemilik VPS: nilainya harus diisi manual di `.env` VPS **sebelum** merge yang men-deploy
   (`docs/ci-cd.md`).
4. Bila memang tidak boleh diteruskan, catat di `NOT_IN_COMPOSE` atau `NOT_IN_ENV_EXAMPLE` dengan alasan.

## activity-wiring

Log aktivitas. Ada dua tes: `activity-wiring` (server) dan `activity-wiring-web`.

```powershell
bun run qc guards --only activity-wiring        # server dan web
bun run qc guards --only activity-wiring-web    # web saja
```

**Server.** `server/src/core/audit-target.test.ts`, tes "penulis audit entitas membawa targetId" (dan tes pemetaan
`auditTargetKind`). Setiap penulisan audit dengan aksi entitas (atau aksi berupa variabel) wajib menyertakan `targetId:`.

**Contoh ringkasan gagal.** `Penulis audit entitas ber-View tanpa targetId (...)` dengan butir
`<berkas>:<baris> (<aksi>)`.

**Perbaikan:** tambahkan `targetId` berisi id record pada pemanggilan itu (juga bila aksinya berasal dari variabel).
Bila aksinya memang bukan perubahan pada record ber-View, daftarkan di `AUDIT_NON_ENTITY_ACTIONS` (`shared/audit.ts`).

**Web.** `web/src/modules/activity/activity-wiring.test.ts`. Setiap View yang memakai `ViewMeta` harus memasang
`ActivityLog` dengan `kind` literal dan `id={...}`, atau tercantum di `WITHOUT_ACTIVITY_LOG`. Log aktivitas juga tidak
boleh masuk `query-persist`.

**Contoh ringkasan gagal.** `Pemasangan log aktivitas (ActivityLog) di halaman View tidak sesuai`.

**Cara memperbaiki.**

1. Taruh `<ActivityLog kind="..." id={record.id} createdAt={record.createdAt} />` di bawah `<ViewMeta>`.
2. Catat berkas dan `kind` di array `VIEWS` pada tes.
3. `kind` baru juga perlu `ACTIVITY_KINDS` serta pemetaan aksi di `shared/audit.ts`, dan gerbang baca di
   `server/src/modules/activity`.
4. Bila View itu memang tanpa log, catat di `WITHOUT_ACTIVITY_LOG` dengan alasan.

## nul-bytes

Id di `qc guards`: `no-nul-bytes`.

**Yang dijaga.** Berkas yang dilacak git (`git ls-files`, kecuali ekstensi biner) tidak memuat byte NUL.

**Kenapa.** Satu byte NUL membuat git dan alat pencarian menganggap berkas teks sebagai biner.

**Berkas tes.** `scripts/no-nul-bytes.test.ts`.

```powershell
bun run qc guards --only no-nul-bytes
```

**Contoh ringkasan gagal.** `Berkas teks memuat byte NUL mentah (...)` dengan butir `<berkas>:<baris>: byte NUL mentah`.

**Cara memperbaiki.** Buka berkas yang disebut dan tulis karakternya sebagai escape `'\u0000'`, bukan byte mentah.
Berkas biner yang sah dikecualikan menurut ekstensi lewat `BINARY_EXT` di tes.

## raw-recursive-rm

Id di `qc guards`: `no-raw-recursive-rm`.

**Yang dijaga.** Tes dan `test-support` di `server`, `scripts`, `desktop`, `web/src`, `countrylock`, dan `shared` tidak
menghapus folder secara rekursif langsung (`rm`/`rmSync`/`rmdir` rekursif, alias, `rm -rf`, `Remove-Item -Recurse`,
`rd /s`, `rimraf`).

**Kenapa.** `rm('', { recursive: true })` dari hook yang variabel foldernya belum terisi dapat menghapus isi folder kerja.

**Berkas tes.** `scripts/no-raw-recursive-rm.test.ts` (pemindai `scripts/raw-rm-scan.ts`).

```powershell
bun run qc guards --only no-raw-recursive-rm
```

**Cara memperbaiki.** Pakai `removeTempDir`/`removeTempDirSync` dari `server/test-support/safe-rm.ts` (salinan:
`desktop/test-support/safe-rm.ts`, `web/src/test/safe-rm.ts`). Fungsi itu menolak jalur kosong, relatif, atau di luar
folder sementara sistem. Pemindai sengaja gagal-aman: string yang menyerupai pemanggilan juga dihitung dan harus
dikecualikan eksplisit di tes. Nomor baris pada laporan adalah petunjuk (baris pertama yang memuat pemanggil
penghapusan), bukan hasil pemindai.

**Contoh ringkasan gagal.** `Tes menghapus folder secara rekursif langsung (...)`.

## changelog-fragment

Fragmen changelog di PR (tidak ada di `qc guards`).

**Yang dijaga.** PR ke `dev` yang mengubah kode membawa berkas fragmen **baru** di `server/changelog.d/` atau
`desktop/changelog.d/`. Menambah baris ke fragmen lama tidak dihitung.

| Komponen | Perubahan yang mewajibkan fragmen (menurut `scripts/changelog-check.ts`) |
|---|---|
| server | `server/`, `web/`, `shared/`, `countrylock/` |
| desktop | `desktop/`, `shared/`, `countrylock/` |

Berkas `*.md`, `docs/`, `.superpowers/`, `.claude/`, `.github/`, `scripts/`, `deploy/`, dan berkas di akar diabaikan.
`CLAUDE.md` menyatakan perubahan `web/` butuh fragmen di **kedua** komponen; skrip CI belum menuntut bagian desktopnya.
Ikuti `CLAUDE.md`.

**Kenapa.** Catatan rilis disusun dari fragmen.

**Berkas.** `.github/workflows/changelog.yml`, `scripts/changelog-check.ts`.

**Contoh pesan gagal** (teks dari kode, dipersingkat):

```
::error::PR ini mengubah <komponen> tetapi belum ada fragmen baru di <komponen>/changelog.d/ (satu berkas <yyyymmdd>-<slug>.md; ...). Bila memang tidak perlu dicatat, beri label "tanpa-changelog".
```

**Cara memperbaiki.**

```powershell
bun run qc make:changelog server -m "fix(item): perbaiki urutan daftar"
bun run qc make:changelog both -m "feat(serial): ..." --dry-run
bun run changelog validate server
bun run changelog validate desktop
git status    # fragmen harus muncul sebagai berkas BARU
```

Tipe yang sah: `feat`, `fix`, `change`, `refactor`, `perf`, `chore`, `ci`, `docs`, `test`, `build`, `style`. Bila
perubahan memang tidak perlu dicatat, beri label `tanpa-changelog` pada PR. Belum ada perintah lokal yang meniru
pemeriksaan "fragmen ada".
