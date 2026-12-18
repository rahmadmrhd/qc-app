# Menambah modul baru

Contoh: modul `item` (Data Item). Modul sudah terdaftar di `MODULES` (`shared/permissions.ts`); untuk modul yang benar-benar baru, tambahkan key dan label di sana terlebih dahulu.

## Mulai dari generator (disarankan)

CLI `bun run qc` membuat kerangka lintas lapis dan menyisipkan pendaftaran yang biasa terlupa. Lihat rencananya dulu dengan `--dry-run`:

```powershell
bun run qc make:module gadget --permission qrcode --soft-delete --dry-run
bun run qc help make:module
```

| Perintah | Membuat |
|---|---|
| `make:module <nama> --permission <kunci>` | modul baru: kontrak di `shared/`, server beserta tes, migrasi, halaman web (daftar, View, form), dan pendaftarannya |
| `make:route <modul> <aksi> --verb POST` | satu rute REST di modul yang sudah ada (kontrak, tabel rute, handler stub, tes, query web) |
| `make:page <modul> <halaman> --kind list\|view\|form` | satu halaman web di modul yang sudah ada |
| `make:component <modul> <nama>` | komponen React kecil beserta tesnya |
| `make:migration <nama> [--contract]` | berkas migrasi SQL berstempel waktu |
| `make:changelog <server\|desktop\|both> -m "..."` | fragmen changelog |

Batas yang perlu diketahui:

- `--permission` harus kunci izin yang sudah ada. Generator tidak membuat izin baru; langkah manualnya dicetak.
- Izin berlokasi butuh `--no-web` (halaman web belum dibangkitkan) dan tidak mendukung `--soft-delete`.
- Izin ber-BU menghasilkan kerangka berbentuk global: filter BU **wajib** ditambahkan sendiri (bagian "Modul ber-BU").
- `make:route` belum mendukung modul berlokasi, id tiga bagian (`access.users.list`), dan parameter jalur selain `{id}`. Di Git Bash tulis `--path` tanpa garis miring awal.
- Nama jamak bawaan mengikuti aturan bahasa Inggris; untuk nama Indonesia isi `--plural`.
- Nama jamak menjadi nama tabel: kata cadangan MariaDB (`lines`, `order`) dan tabel yang sudah dibuat migrasi atau terdaftar di daftar seed ditolak, juga dengan `--no-migration`.

Sesudah membangkitkan:

```powershell
bun run qc sync          # potret kontrak API dan web/src/routeTree.gen.ts
bun run qc check:fast    # typecheck, Biome, penjaga arsitektur; tanpa DB
bun run --cwd server test src/modules/gadget   # butuh MariaDB tes
bun run qc make:changelog both -m "feat(gadget): modul gadget"
```

Yang tetap dikerjakan manual: kunci izin baru, relasi dan filter BU, union `Pick<RouteTable, ...>` pada `routes.ts` modul lama, tes lokasi, serta di web hapus/pulihkan, `ActivityLog`, filter jamak, aksi massal, panduan interaktif, dan ikon menu. Daftar lengkap dan cara mengubah templat: [`scripts/cli/gen/README.md`](../scripts/cli/gen/README.md). Rincian CLI: [dev/cli.md](dev/cli.md).

Bagian selanjutnya menjelaskan tiap lapis secara manual; pakai untuk memahami hasil generator dan mengerjakan sisanya.

## 1. Kontrak — `shared/contract.ts` dan `shared/api.ts`
Tambahkan DTO, input, dan entri `ApiContract` (`shared/contract.ts`), mis. `'item.list': { input: null; output: ItemDto[] }`, lalu entri `API_ROUTES` di `shared/api.ts` (verba HTTP, jalur `/api/v1/...`, field query, `ifMatch`/`etag` untuk rute berversi, `create` untuk 201+`Location`). Satu tabel itu dipakai klien, server, dan OpenAPI; `shared/api.test.ts` gagal bila id kontrak dan tabel tidak sejalan.

## 2. Backend — `server/src/modules/item/`
- `repo.ts` — kueri MariaDB lewat adaptor `Db` (`prepare(sql).bind(...)`, `batch`, `transaction`).
- Migrasi skema = berkas baru `server/migrations/YYYYMMDDHHMMSS_nama.sql` (waktu UTC; buat dengan `bun run qc make:migration <nama>`). Berkas lama berformat `NNNN_nama.sql` tidak diganti namanya. Aturan expand lalu contract: [dev/database-and-migrations.md](dev/database-and-migrations.md). Tabel baru juga dimasukkan ke `RESET_TABLES` di `server/scripts/seed-data.ts` (dijaga `server/scripts/seed.test.ts`).
- `validate.ts` — `validateXxx(raw)` yang mengembalikan input bertipe atau melempar `VALIDATION`.
- `service.ts` — logika bisnis; penulisan berbasis baca-lalu-tulis dijaga CAS di dalam `batch()` atau `SELECT ... FOR UPDATE` (lihat "Aturan server" di `CLAUDE.md`); catat audit bila perlu. Versi usang dilempar lewat `staleError(message)` agar menjadi 412 pada rute berETag.
- `routes.ts` — tabel `RouteTable` per modul dengan `permission: { module: 'item', level: 'view' | 'edit' | 'manage' }`; daftarkan tabel modul di `realRoutes()` pada `server/src/routes.ts`. Tidak ada daftar id yang ditulis tangan: rute yang belum terdaftar menggagalkan typecheck (`RouteTable`) dan `server/src/routes.test.ts`.
- Test di samping berkas (`*.test.ts`, `rest.test.ts`) memakai MariaDB sungguhan lewat `createTestEnv`, `restClient`, dan `restCall` (`server/test-support`). Rute baru juga butuh contoh di `EXAMPLES` (`shared/api.test.ts`), dan rute JSON bermuatan perlu entri di `WORST` (`server/src/http/body.test.ts`).

## 3. Frontend — `web/src/modules/item/`
- `queries.ts` — `queryOptions` + mutation (invalidate key modul).
- `schemas.ts` — skema zod form.
- `components/` — form & tabel. Pakai kit CRUD (`web/src/components/page/`, `data-table/`, `grid/`, `kanban/`; aturan lengkap di CLAUDE.md, bagian "Kit CRUD"): daftar `ListPage` + `FilterBar`, View `ViewPage`, form `FormPage` (halaman) atau `FormDialogShell` (dialog), tabel `DataTable`, aksi massal lewat `runChunkedBatch`. Jangan membuat kerangka halaman sendiri.
- Route di `web/src/routes/_app/item/*.tsx` dengan `beforeLoad: ({ context }) => requirePermission(context.queryClient, 'item', 'view')`.
- Tambahkan menu di `NAV_GROUPS` (`web/src/app/navigation.ts`) dan link di `MODULE_LINKS` (`web/src/app/module-links.ts`).
- Data contoh untuk dev ada di `server/scripts/seed-data.ts` (`bun run db:seed`); klien memanggil rute lewat `api(id, input)` (`web/src/lib/api`).
- Beberapa penjaga meminta keputusan eksplisit: tabel `ROUTE_KINDS` untuk setiap rute daun baru (`web/src/app/route-meta-coverage.test.ts`), daftar View di `web/src/modules/activity/activity-wiring.test.ts`, dan `web/src/modules/guide/catalog/module-coverage.test.ts` untuk modul tanpa panduan. Berkas filter banyak pilihan yang baru didaftarkan sendiri di `web/src/lib/filter-limits.test.ts` (tes itu hanya memeriksa berkas terdaftar). Cara membaca dan memperbaiki galatnya: [dev/guards.md](dev/guards.md).

## 4. Selesai bila
`bun run check` hijau, `bun run build` lolos verify-dist, alur utama dicoba di `bun run dev` (terang dan gelap) serta di deployment, dan fragmen changelog sudah ditulis ([dev/workflow.md](dev/workflow.md)).

## Modul berlokasi (izin per lokasi)

Modul `handover`, `qc`, `stock`, dan `stickerstock` bersifat berlokasi (`LOCATION_MODULES` di `shared/assignments.ts`). `access` global dan hanya dari penugasan "Semua lokasi"; `qrcode`, `sticker`, `countrylock`, dan `dashboard` global bersama (levelnya tertinggi dari **semua** penugasan berlaku, `SHARED_MODULES`); `item`, `serial`, `serialservice`, dan `serialwh` ber-BU, bukan berlokasi (lihat bagian "Modul ber-BU"). Untuk modul berlokasi:

1. **Rute server** wajib menandai `scope: 'location'`:

   ```ts
   'handover.list': {
     permission: { module: 'handover', level: 'view', scope: 'location' },
     validate: validateListHandovers_,   // input memuat `locationIds: string[]`
     handler: (input, ctx) => listHandovers_(ctx.locationIds),
   },
   'handover.save': {
     permission: { module: 'handover', level: 'edit', scope: 'location' },
     validate: validateSaveHandover_,    // input memuat `locationId: string`
     handler: (input, ctx) => saveHandover_(input, ctx.locationIds[0]),
   },
   ```

   Router memeriksa tiap lokasi (ada, aktif, level cukup); satu gagal menolak seluruh permintaan dengan `FORBIDDEN`. **Gunakan `ctx.locationIds`, bukan input mentah.** Lupa `scope: 'location'` membuat izin diperiksa secara global.
2. **Data**: setiap baris punya kolom `location_id`; baca difilter ke `ctx.locationIds`, ubah/hapus memeriksa lokasi baris yang ada (izin ditegakkan lagi di lokasi baris itu).
3. **Frontend**: baca dengan `useActiveLocations().selectedIds`; form tulis memakai `LocationField` (`web/src/modules/location/location-field.tsx`, berbasis `LinkField`); menu memakai `permission: { module, level, scope: 'location' }` pada `NAV_GROUPS`; guard route memakai `requirePermission` (memeriksa minimal satu lokasi).
4. **Tabel**: tampilkan kolom **Lokasi** bila `selectedIds.length > 1` (PRD FR-C5); dengan satu lokasi terpilih kolom itu tidak perlu.
5. **Tes**: tambahkan kasus lokasi terlarang, tak dikenal, dan nonaktif untuk method baru.
6. **Izin alternatif**: bila method boleh diakses oleh salah satu dari beberapa izin (mis. WH atau QC), pakai `permission: { anyOf: [ ... ] }`. Semua alternatif harus sama lingkupnya (semua global atau semua `scope: 'location'`); tiap lokasi yang diminta cukup memenuhi satu alternatif, dan satu lokasi yang gagal menolak seluruh permintaan.
7. **Baris yang diubah lewat id**: rute tulis menerima `locationId` **dan** `id`; router memeriksa izin di `locationId`, lalu servis wajib memeriksa bahwa lokasi baris yang ada sama dengan `locationId` (bila tidak, `NOT_FOUND`) sehingga izin di satu lokasi tidak dapat dipakai untuk mengubah baris lokasi lain (contoh: `loadForWrite` di `server/src/modules/handover/service.ts`).
8. **Saran toleran di klien**: pakai `suggestMatches`/`similarNames` (`shared/suggest.ts`) atas daftar yang sudah dimuat; ambil daftar lewat rute modul itu sendiri (izin modul), bukan rute modul lain yang mungkin tidak boleh diakses user.
9. **Menu dan guard dengan izin "salah satu dari"**: `NavItem.permission` boleh berupa daftar; guard route memakai `requireAnyPermission` (`web/src/modules/auth/permissions.ts`).

### Katalog global + stok berlokasi (contoh: stiker)

Satu fitur boleh memakai dua modul: katalog `sticker` (global, `SHARED_MODULES`, levelnya dari semua penugasan) dan stok `stickerstock` (berlokasi, `LOCATION_MODULES`). Rute stok memakai `scope: 'location'`; rute katalog tidak. Bila sebuah angka dihitung dari semua lokasi (mis. "menipis" = total semua lokasi), hitung di server dari seluruh baris, lalu tampilkan hanya rincian lokasi yang boleh dilihat user; angka lokasi lain tidak boleh bocor. Lihat `server/src/modules/sticker/stock-service.ts` dan `docs/superpowers/specs/2026-11-09-stiker-katalog-stok-design.md`.

## Gambar dan Markdown

- **Unggah**: frontend memakai `FileDialog` + `useBackgroundUploads` (`web/src/components/file-dialog/`; lihat "Lampiran berkas" di bawah) dengan sumber `itemFileSource` (`web/src/modules/files/file-source.ts`): gambar dikecilkan (maks. 1600 px, ≤ 1 MB, JPEG/PNG/WebP), diunggah lewat rute REST `files.upload`, dan menghasilkan id berkas. Berkas lahir **tanpa pemilik**; tiap user dibatasi 50 berkas belum terpakai (`MAX_UNATTACHED_UPLOADS`), jadi tautkan lewat `planAttachFiles` saat entitas disimpan.
- **Memiliki berkas**: saat entitas (mis. item) disimpan, panggil `planAttachFiles(env, ids, 'item', itemId)` (`server/src/modules/files/service.ts`) dan gabungkan pernyataan yang dikembalikannya ke `batch()` penyimpanan entitas (satu transaksi atomik; `attachFiles` hanya untuk pemakaian terpisah). Berkas yang sudah dimiliki entitas lain ditolak `CONFLICT`. Jenis pemilik baru ditambahkan ke `FileOwnerType` di `shared/files.ts`.
- **Tampil**: `useFileUrl(id)` (`web/src/modules/files/queries.ts`) memuat byte lewat `files.get` (di-cache lama di TanStack Query) dan membuat URL objek Blob di `useEffect` (di-revoke saat komponen lepas atau data berganti; aman StrictMode). Server hanya membaca berkas yang tercatat di tabel `files`; klien tidak pernah mengirim Drive id.
- **Markdown**: tampilkan dengan `MarkdownView` dan edit dengan `MarkdownEditor` (`web/src/modules/markdown/`). Gambar ditulis `![alt](qcfile:<id>)`. HTML mentah tidak dirender dan hanya tautan `http`/`https`/`mailto` yang aktif. Validasi panjang (`MARKDOWN_MAX_LENGTH` = 20.000) tetap dilakukan di skema form dan di validator server. Gambar di editor: tombol toolbar membuka `FileDialog`, drop/tempel langsung diunggah di latar; teruskan `onBusyChange` editor ke penahan Simpan form.
- **Drive/Sheets** hanya diakses lewat klien Google (`getBridge(env)` = `env.BRIDGE`, antarmuka `BridgeClient` di `server/src/core/bridge-client.ts`; implementasi service account di `server/src/core/google/`, lihat `docs/setup-google.md`); jangan memanggil API Google langsung dari modul. Isi berkas dibaca lewat `cachedFileContent` (izin diperiksa SEBELUM cache).

### Lampiran berkas (`FileDialog`)

Modul yang butuh lampiran (gambar atau PDF) memakai satu dialog dan satu hook unggah; jangan membuat dialog atau `<input type="file">` sendiri (dijaga `scripts/no-native-file-input.test.ts`; keputusan pemilik 2026-11-20, `docs/superpowers/specs/2026-11-20-dialog-unggah-seragam-design.md`):
1. **Sumber unggah**: adaptor `FileSource` (`key`, `mimeTypes`, `upload(file, name, ctx)` dengan `ctx.onProgress`/`signal`, `onDiscard` opsional); contoh `modules/files/file-source.ts`, `modules/postel/lib/postel-source.ts`. Sumber berpustaka (`FileLibrarySource`) menambah `list`/`rename`/`remove` dan tab Pustaka.
2. **Dialog**: `FileDialog` (`accept`: `'image'`/`'pdf'`, `mode`, `maxFiles` = sisa kuota, `camera`, `hideNames`, `confirmLabel`). Dialog TIDAK mengunggah: `onConfirm({ library, files })` menyerahkan berkas, lalu pemanggil menyerahkannya ke `useBackgroundUploads`.
3. **Unggah latar**: `useBackgroundUploads({ source, onUploaded })` di komponen pemegang nilai; `onUploaded` mengembalikan `false` untuk menolak (mis. melewati batas). Tampilkan progres dengan `AttachmentView` (`pending`, `onRetry`, `onCancel`) dan seret-lepas dengan `FileDropZone`; validasi masuk lewat `intakeFiles`/`checkFile` (pesan seragam, batas 10 MB). Komponen dilepas = unggahan dibatalkan.
4. **Simpan ditahan**: sediakan `onBusyChange(busy)` dan gabungkan (OR) dengan penahan lain di form.
5. **Inline tanpa dialog** hanya untuk `PdfSourceField` dan `LogoLibraryField` (modul QR), tetap memakai `FilePicker`, `FileDropZone`, `intakeFiles`, dan `UploadProgress`.

## Field relasi di form (`LinkField`)

Field form yang merujuk record model lain (merk, BU, jenis, role, lokasi pada penugasan, dst.) memakai `LinkField` (satu pilihan) atau `LinkMultiField` (banyak pilihan) dari `web/src/components/link-field.tsx`, bukan `Select`, checkbox daftar, atau teks bebas (spek BU, keputusan 24-25); filter relasi di halaman daftar juga `LinkField`. Resep:
1. **Opsi**: daftar kecil yang sudah dimuat disaring lokal menurut teks pencarian (`normalizeKey`); daftar besar memakai `onSearchChange` + `hasMore`. Hanya record aktif yang ditawarkan; record nonaktif yang sudah terpasang tetap tampil lewat `labelOf`.
2. **Tambah** (`onCreate`): hanya bila ada dialog tambah dan user berhak. Dialog dirender di luar `<form>` induk, menghentikan penjalaran submit, dan record baru langsung terpilih (simpan salinan lokal sampai daftar dimuat ulang).
3. **Buka** (`openHref`): hanya bila ada halaman lihat record dan user berhak; tanpa halaman lihat, tidak ada Buka (jangan membuat rute baru hanya untuk ini).
4. **Izin Tambah/Buka**: fungsi di `web/src/lib/link-access.ts` (UX saja; penegakan di server).
5. **Pengecualian**: enum/daftar tetap (pakai `Select`/`MultiSelect` dari `web/src/components/select.tsx`, bukan `<select>` bawaan), pemilih visual (gambar/logo), dan field teks bebas yang memang membuat record saat disimpan (`CustomerCombobox`). Daftar record yang seluruhnya sudah dimuat (mis. jenis stiker pada filter) memakai `LinkField` dengan `localFilter`/`highlight`.
6. **Tes**: `pickLink` dan `linkOptionNames` (alias `pickSelect`/`selectOptionNames` untuk `Select`) di `web/src/test/link-field.ts`; uji juga bahwa Tambah/Buka hilang tanpa izin.

## Modul ber-BU (izin per Business Unit)

Modul ber-BU diizinkan per Business Unit, bukan per lokasi. Daftarnya `BU_MODULES` di `shared/business-units.ts`; saat ini `item`, `serial`, `serialservice` (Serial Number), `serialwh` (Keluar Gudang), dan `arrival` (Barang Masuk). Izinnya dihitung dari penugasan BU user (`users.bu_assignments`, `null` = Semua BU), bukan dari penugasan lokasi. Spek: `docs/superpowers/specs/2026-11-08-business-unit-design.md`.

Yang sudah otomatis ikut setelah modul masuk `BU_MODULES`:
- `resolveBuAccess` menghitung level per BU (`UserContext.businessUnits`; `MeDto.businessUnits` untuk klien).
- `buIdsWithLevel` dan `canActOnAllBus` memeriksa level; `globalBuLevel` memberi level global untuk halaman non-BU (Merk, Customer).

Yang harus dikerjakan modul sendiri:
1. **Relasi**: tabel penghubung `<entitas>_business_units` (`<entitas>_id`, `bu_id`, kunci utama gabungan, indeks `bu_id`), ditulis dalam `batch()` bersama entitasnya dengan penjaga CAS yang ada.
2. **Filter baca di SQL**: setiap jalur baca (daftar, jumlah, pencarian, detail, berkas) memakai `EXISTS` pada tabel penghubung dengan himpunan `visibleBuIds` (level ≥ `view`). Himpunan kosong berarti tidak ada hasil, tanpa menjalankan kueri (lihat `server/src/modules/item/`).
3. **Di luar hak = `NOT_FOUND`**, bukan `FORBIDDEN`, agar keberadaan data tidak bocor (`assertItemVisible` sebagai pola).
4. **Jalur tulis**: butuh level pada SEMUA BU entitas (`canActOnAllBus`). BU yang ditambah harus aktif dan user harus berhak `edit` di BU itu; BU nonaktif yang sudah melekat tetap dihitung.
5. **Konflik keunikan**: pesan generik, tanpa menyebut BU, merk, atau nilai entitas lain.
6. **Rute**: izin tetap `permission: { module, level }` tanpa `scope: 'location'`; penegakan BU ada di service.
7. **Tes**: jalur baca dan tulis untuk user BU lain, user tanpa penugasan BU, pelepasan dan penambahan BU, serta konkurensi `Promise.all` untuk ubah himpunan BU.

**Peringatan:** role yang sudah berisi izin modul itu, bila dipasang pada penugasan BU, langsung berlaku di BU-BU tersebut setelah modul masuk `BU_MODULES`. Tinjau role dan penugasan BU yang ada sebelum menambah modul.

**Pelajaran dari Serial Number 5b (dua modul ber-BU untuk dua tim, alur berstatus):**
- Bila izin bergantung pada keadaan data, simpan aturannya di SATU tabel murni di `shared/` (`serial-flow.ts`: aksi, status asal, posisi, modul pelaku, efek) dan biarkan server (`resolveAction`), web (`availableActions`), dan tes membacanya; jangan menyebar `if` izin di komponen atau handler. Rute memakai `anyOf` kasar (`serial` ATAU `serialservice`), penegakan per baris tabel ada di service.
- Bedakan galat: keadaan yang tak cocok = `CONFLICT`, ada barisnya tetapi bukan milik modul pelaku = `FORBIDDEN`, data di luar hak baca = `NOT_FOUND`.
- Pengaturan GLOBAL yang hidup di modul ber-BU (mis. penerima email `SERIAL_ALERT`) tidak boleh diubah pemegang `manage` satu BU saja: periksa `canActOnAllBus` atas SEMUA BU (atau super admin) dan cerminkan di web hanya sebagai penyembunyi tampilan (`canManageSerialSettings`); server tetap otoritatif.
- Jenis berkas baru (pemilik `serial`) mengikuti BU entitasnya: periksa visibilitas SEBELUM cabang lain di `readFile`, dan tambahkan modul barunya ke `anyOf` rute `files.upload`/`files.get`.

**Peringatan (5a):** modul ber-BU baru WAJIB masuk `BU_MODULES`. Loop override global di `resolveAccess` (`shared/assignments.ts`) menghitung `global[module]` dari `globalBuLevel` lewat `for (const module of BU_MODULES)`, jadi tidak ada daftar terpisah di `assignments.ts` yang perlu diubah.

## Rute publik bertoken (tanpa sesi)
Contoh: halaman laporan rusak Serial Number (`/laporan/<token>`, 2026-11-14). Kernel REST (`http/rest.ts`) mewajibkan sesi sebelum membaca apa pun, jadi rute tanpa sesi TIDAK masuk `API_ROUTES`: pakai sub-aplikasi Hono sendiri di `/api/public` (`server/src/modules/<modul>/public-routes.ts`, dipasang di `app.ts` sebelum fallback statis; otomatis di luar OpenAPI). Resepnya:
- Token bertanda tangan HMAC dengan kunci TURUNAN `SESSION_SECRET` (label tujuan khusus, supaya tak dapat dipakai membuat sesi; tanpa variabel `.env` baru), berkedaluwarsa, dibandingkan tetap-waktu; semua kegagalan (salah, kedaluwarsa, data tak ada, berkas bukan milik) = satu 404 problem+json yang sama.
- Batas laju kegagalan per IP lewat `rate_limits` + `limiterAddress`; `Cache-Control: no-store` dan `Referrer-Policy: no-referrer`; DTO publik daftar putih (tanpa surel, stok, atau data mentah); jangan mencatat token di log. Token tetap muncul di log akses nginx, jadi tautan harus hanya-baca.
- PELAJARAN: token yang memuat titik (`v1.<id>.<exp>.<sig>`) dianggap "berkas" oleh `server/src/http/static.ts` (segmen terakhir bertitik = 404) dan oleh denylist service worker `web/src/app/pwa/server-paths.ts`, sehingga tautan 404 di produksi dan di PWA terpasang. Awalan rute kliennya harus dikecualikan di KEDUA tempat (kini `/laporan/`; tes `static.test.ts` dan `scripts/pwa-server-paths.test.ts` menjaga keduanya sejalan), atau pilih format token tanpa titik.
- Halaman webnya route di luar layout `_app` (tanpa guard login); bila pengguna login dan berizin, DTO membawa penanda (mis. `viewerCanOpen`) agar klien mengalihkan ke halaman biasa. Token tidak pernah menambah izin.

## Soft delete (model yang punya Hapus)
Model baru yang punya Hapus/Pulihkan (spek `docs/superpowers/specs/2026-11-20-soft-delete-design.md`) wajib:
1. Masuk `SOFT_DELETE_TABLES` (`server/src/core/soft-delete.ts`).
2. Migrasi baru (expand-only, idempoten): kolom `deleted_at VARCHAR(30) NOT NULL DEFAULT ''` dan `deleted_by VARCHAR(254) NOT NULL DEFAULT ''`, serta indeks unik `<nama>_live` yang memuat `deleted_at` di samping indeks lama. Contoh: `server/migrations/0027_soft_delete.sql`. Jangan menyunting migrasi yang sudah diterapkan.
3. Setiap `FROM`/`JOIN` ke tabel itu di repo memakai `liveWhere(alias)`. Tes penjaga `server/src/core/soft-delete-guard.test.ts` gagal bila ada yang tak disaring dan tak terdaftar di `SOFT_DELETE_PENDING`/`SOFT_DELETE_EXEMPT` (`soft-delete-pending.ts`). `bun run qc guard:soft-delete` memeriksa tanpa DB, `--explain <berkas:baris>` menjelaskan satu temuan, dan `--prune`/`--update`/`--add` merawat daftarnya (`bun run qc help guard:soft-delete`).
4. Pemetaan galat duplikat memakai `mapDuplicateError` (yang sudah sadar `_live`), dan pembanding `DbError.key` memakai `baseIndexName` (`server/src/core/index-names.ts`).
5. Hapus dan pulihkan lewat `softDeleteStmt`/`restoreStmt` (anak ikut induk: `softDeleteWithChildren`/`restoreWithChildren`), bukan `DELETE`.
6. Status, Hapus, dan Pulihkan (tunggal dan batch) memakai pola perencana `server/src/core/record-batch.ts` (contoh lengkap: `server/src/modules/item/service.ts` dan `brand/service.ts`):
   - `load<X>ForAction(env, id, actor, state 'live'|'any', message)`: memuat record, menilai hak (di luar hak = `NOT_FOUND`; record terhapus tanpa hak Pulihkan juga `NOT_FOUND`, bukan `FORBIDDEN`), dan boleh menyediakan pemuat ringan untuk aksi yang hanya mengembalikan `{ id }`.
   - `plan<X>Status|Remove|Restore(...)` mengembalikan `{ stmts, dto }` atau `{ unchanged }` (hapus ulang/pulihkan yang sudah hidup = sukses tanpa audit). Pernyataan pertama: penjaga kunci induk (mis. `brandKeyGuardStmt`), lalu `versionGuardStmt(db, tabel, id, updatedAt, 'live'|'deleted')` (FOR UPDATE + CAS), `softDeleteStmt`/`restoreStmt`, `stampStmt` (naikkan `updated_at`), penjaga turunan (kunci nama, penghitung), lalu audit. Urutan kunci baris harus seragam di semua perencana (induk dulu, lalu record).
   - `runRecordBatch(env, ids, planner, { conflicts, stale, verify? })` menulis SEMUA id dalam satu `batch()` lewat `runCas` (atomik; galat perencana pertama menurut urutan masukan membatalkan seluruhnya; tulis diurut menurut id mengurangi deadlock; himpunan berbeda yang berbagi merk masih dapat saling menunggu, dan itu diulang `runCas`); `runSingleRecord` membungkus rute tunggal. `verify` memeriksa tabrakan LINTAS record dalam permintaan yang sama (mis. kunci nama pada pulihkan batch).
   - Rute batch didaftarkan SEBELUM rute `/{id}/...` di `API_ROUTES` (jalur statis `/…/batch/*` lebih dulu).

## Mengubah kontrak yang merusak
Kontrak API harus tetap kompatibel mundur (keputusan pemilik 2026-11-20; kebijakan lengkap di `CLAUDE.md`, bagian "Kebijakan versi API"). Bila bentuk input/output sebuah rute berubah secara merusak:
1. Tambah id `<idDasar>@2` di `ApiContract` (`shared/contract.ts`, tipe input/output v2) dan entri `API_ROUTES` (`shared/api.ts`) dengan path yang sama. Id v1 TETAP ada dan tidak diubah.
2. Naikkan `latest` kelompok itu di `API_GROUP_VERSIONS` (`shared/api-versions.ts`). Tes `api-versions` menjaga kelompok dan versinya tidak melebihi tabel rute.
3. Tulis validator + handler v2 di `server/src/modules/<modul>/`, dengan layanan yang sama. Handler v1 menjadi adaptor tipis (ubah input v1 → panggil layanan → ubah hasil ke bentuk v1); jangan menambah logika baru ke handler v1.
4. Tambah fixture permintaan/respons v1 di `<modul>/<rute>.v1.contract.test.ts` agar bentuk lama tetap teruji.
5. Pada rute v2 PERTAMA: pasang pemanggilan `pickApi` di lapisan compat modul (`web/src/modules/<modul>/compat.ts`) sebelum `toRequestParts`; `api()` sendiri belum memanggilnya.
6. Perbarui potret: `bun run api:snapshot`, lalu `bun run api:snapshot --check` harus lulus; potret harus ikut di-commit. `release:prepare server` membuat ulang potret itu sendiri saat merilis dan menjalankan pagar penghapusan (lihat di bawah).

### Menghapus rute atau versi lama (fase 3, 2026-11-20)
Menghapus id dari `API_ROUTES` tidak boleh sekali jalan. Urutannya:
1. **Tandai deprecated.** Tambahkan nomor versi lama ke `deprecated` kelompoknya di `API_GROUP_VERSIONS` (`shared/api-versions.ts`), jalankan `bun run api:snapshot`, dan rilis. Sejak itu rute versi itu menjawab dengan header `Deprecation: true`, `/api/ping` mengumumkannya, dan klien web yang masih memakainya menampilkan spanduk "perlu diperbarui".
2. **Tunggu >= 24 jam** sejak rilis yang menandai (antrean offline hidup 24 jam; ditegakkan `release:prepare server`; di mode `langsung` pemilik menjaganya manual).
3. **Hapus.** Hapus id dari `ApiContract` dan `API_ROUTES`, tambahkan `{ id, verb, path, removedIn: 'server-vX.Y.Z' }` ke `RETIRED_ROUTES` (verb dan path disalin dari potret terakhir yang memuat rute itu). Server kemudian menjawab rute itu dengan 426 `CLIENT_OUTDATED` (sebelum `authorize`, tanpa sesi) dan klien lama memuat ulang (web) atau menampilkan layar penahan (desktop).
4. **Naikkan `MIN_CLIENT.desktop`** (`shared/api-versions.ts`) HANYA bila installer desktop lama masih memakai versi yang dihapus dan installer yang cukup baru sudah terbit. Nilai yang terlalu tinggi mengunci pengguna dari seluruh bagian yang butuh API (layar "Perlu pembaruan") sampai diturunkan lewat PR; Country Lock tetap jalan. Nilai ini juga menentukan versi yang tampil di halaman `/desktop`.

Rute yang dipakai antrean offline (`web/public/sync-sw.js` memakai `/api/v1` tetap) tak boleh dihapus atau dinaikkan sebelum skrip itu diajari versi.

Larangan: menghapus id dari `API_ROUTES` tanpa urutan di atas. Tes `shared/api-snapshot.test.ts` (potret berkas = subset kontrak sekarang, bentuk `RETIRED_ROUTES`) dan `scripts/api-removal-check.ts` menolaknya.

## Sumber daya sinkron
Tidak ada lagi. Sinkron QC Desktop (`/api/v1/sync/*`) dihapus pada 2026-11-08; QC Desktop baru (Electron) dirancang di `docs/superpowers/plans/2026-11-06-qc-desktop-country-lock-fase-0-1.md`. Modul baru cukup mengikuti resep REST di atas.
