# Country Lock Sync Bundel, Fase 1b: Identitas Merk, Paralel per Tipe, Admin Berkas Pohon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Memperbaiki hasil Fase 1 sesuai masukan pemilik: merk dikenali lewat id Merk (profil + driver), paralel melekat pada Tipe, halaman Berkas berupa tabel berkelompok (Komputer / Router jump) dengan tambah dan ganti berkas per folder, panel rujukan dan peringatan di editor skrip, dan menu admin menjadi section sendiri.

**Architecture:** `settings.json` skema 2 (`profiles[]` berkunci `brandId`), manifest skema 2, kolom `cl_firmwares.brand` berubah makna menjadi id Merk (`MODIFY` ke `VARCHAR(100)`), kolom baru `items.parallel_inject`, rute opsi Merk untuk admin, fungsi murni bersama `analyzeScript`/`scriptIssues` di `shared/`, pohon berkas virtual (awalan jalur) dibangun di web.

**Tech Stack:** Bun + Hono + MariaDB (server), `bun:test`, React 19 + TanStack + kit CRUD (web), vitest (web), zod.

**Spec:** `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md` (§5.1-5.2 dan §9 butir 10-16 = keputusan pemilik 2026-11-28 untuk Fase 1b). Peta kode: laporan pemetaan agen (kendala di bagian "Rulings").

## Global Constraints

- Migrasi: `server/migrations/0047_country_lock_fase_1b.sql`, expand-only dan idempoten (`IF NOT EXISTS`/`MODIFY`), TANPA `DROP`/`RENAME`/`CHANGE`, tanpa DML (pemeriksa dump pemulihan menolak DML dan `SET @var`); pengisian ulang data lewat fungsi startup idempoten (pola `seedCountryLockFirmwares` di `server/src/modules/countrylock/seed.ts`, dipanggil `server/src/server.ts`). Daftar migrasi/indeks di `server/src/core/migrate.test.ts` ikut diperbarui.
- ID Merk adalah `VARCHAR(100)` (`brands.id`): tanpa regex ULID di parser shared; `brandId` = string tak kosong, maks. 100 karakter.
- `settings.json` skema 2: `{ schema: 2, router: {ip, username, password, interfaceBridge}, network: {computerIp, prefixLength}, profiles: ClProfile[] }`; `ClProfile = { brandId, driver: 'mikrotik'|'ubiquiti', username, password, web, modes: {single: ClMode, multi: ClMode} }`; `ClMode` dan aturan IP/bridge tak berubah dari skema 1; tanpa `label`; `brandId` kembar = galat. Manifest `schema: 2`, `firmwares[] = {brandId, code, label, scriptPath}` (tanpa `brand`, tanpa `parallel`).
- Potret kontrak `shared/api-contract.snapshot.json` hanya mencatat bentuk rute: jangan hapus/ganti query yang ada (`clFirmwares.options` tetap menerima `brand`; tambah `brandId` aditif); rute baru boleh. Jalankan `bun run api:snapshot` setelah mengubah rute. Contoh input per rute di `shared/api.test.ts` diperbarui manual.
- `countryLockBrandOf` dan tipe `ClBrand` TIDAK dihapus (jalur desktop lama sampai Fase 2 memakainya): `ClBrand` menjadi alias `@deprecated` dari `ClDriver`; jangan menyentuh `countrylock/src/config.ts`, `inject-plan.ts`, atau `desktop/src/main/*`.
- Aturan web: field relasi wajib `LinkField`/`LinkMultiField` (Merk di form firmware dan profil, Merk di halaman impor); enum/daftar tetap `Select`; dilarang `<select>` HTML dan `<input type="file">` baru (pakai `FilePicker`); halaman memakai kit (`ListPage`/`ViewPage`/`FormPage`/`FormDialogShell`); teks status memakai token `*-text`; teks UI santai dan umum, "Serial Number" lengkap pada judul. Tes memilih opsi lewat `pickLink`/`pickSelect` (`web/src/test/link-field.ts`).
- Soft-delete guard (`server/src/core/soft-delete-guard.test.ts`): kueri baru ke tabel ber-soft-delete memakai `${liveWhere('alias')}` di literal kueri; entri `SOFT_DELETE_EXEMPT` yang basi (`countrylock/repo.ts#brands@1/@2`, `soft-delete-pending.ts` baris 45-50) dihapus bila kueri `countItemsUsingFirmware`/`firmwareUseCounts` tak lagi JOIN `brands`.
- Tes server lewat runner (`bun run --cwd server test <path>`; batas waktu 30 dtk; tunnel DB wajib hidup), per folder/berkas, bukan `bun test` langsung dan bukan run penuh. Tes web `bun run --cwd web test <path>`; shared `bun test shared/<berkas>`.
- Fragmen changelog `server/changelog.d/20261128-country-lock-fase-1b.md` (butir `tipe(area): ringkasan` ≤ 200 karakter) dan `desktop/changelog.d/` TIDAK diperlukan (desktop tak berubah).

## Rulings (keputusan perancang; pemilik dapat membalik)

1. **Indeks unik lama `cl_firmwares_code_live (brand, code, removed_at)` dipertahankan**: kolom `brand` dilebarkan (`MODIFY brand VARCHAR(100) NOT NULL DEFAULT ''`) dan menyimpan id Merk, sehingga keunikan otomatis per Merk. Nilai lama 'mikrotik'/'ubiquiti' diisi ulang ke id Merk saat start oleh `backfillFirmwareBrands()` (cocokkan `brands.key`, hanya Merk hidup; tak ditemukan = tetap, tampil sebagai "Merk belum dipetakan"). Tanpa kolom `brand_id` dan tanpa migrasi contract. Konsekuensi (dikoreksi setelah review akhir): Fase 1 (0046) sudah di `dev`/staging dan `deploy.sh` dapat kembali otomatis ke image Fase 1 bila image baru gagal health check; image itu menjalankan `firmwareExists('mikrotik', code)` pada baris yang kini berisi id Merk (selalu tidak ada), jadi simpan item yang mengirim `firmware` ditolak `VALIDATION`, sedangkan simpan tanpa field `firmware` dan pemulihan item MENGOSONGKAN firmware tanpa pesan (kehilangan data). Arahan: perbaiki ke depan, jangan rollback image ke Fase 1.
2. **Upgrade `settings.json` skema 1 → 2** oleh `upgradeCountryLockSettings()` (startup, idempoten): revisi baru berpenulis `system` hanya bila draf terbaru masih skema 1 dan setidaknya satu Merk bisa dipetakan lewat `brands.key`. Bundel terbit lama tak diubah; `reactivateClBundle` menolak bundel berskema 1 dengan `CONFLICT` ("Bundel ini memakai skema lama; salin isinya ke draf").
3. **`brands.remove`** menolak Merk yang punya firmware hidup atau profil di draf (`CONFLICT`, pesan generik tanpa nama Merk lain).
4. **Lencana peringatan per berkas** dihitung di klien dari `clBundles.draft.issues` (`path`), ditambah analisis langsung untuk berkas yang sedang dibuka; tanpa field `issueCount` di server.
5. **Folder kosong tidak ada** (virtual): "Tambah berkas di sini" mengisi awalan jalur; tak ada aksi "Folder baru".
6. **Alias `/temp`**: area "Router jump", subjudul "Dikirim ke folder transfer /temp di router jump saat inject"; tiap berkas router menampilkan tujuan `/temp/<nama dasar>`.
7. **Paralel**: satu centang per Tipe (`items.parallel_inject`), bukan per mode.

## Review Focus

1. Mengganti nama Merk, menonaktifkan, atau menghapus-lunak Merk: firmware, profil, item, validasi terbit, dan bundel tetap konsisten (pesan jelas, tak ada penolakan diam-diam atau pengosongan firmware item).
2. Start server pada data Fase 1 (draf skema 1, firmware berkode enum lama, Merk 'mikrotik'/'ubiquiti' ada atau tidak ada) dua kali berturut-turut: tidak ada revisi ganda, tidak ada galat, Merk hilang = dilewati.
3. Pohon berkas: berkas lawan folder (`a` dan `a/b`), nama dasar router kembar di folder berbeda, jalur beda huruf besar/kecil, berkas di akar, 400 berkas, `settings.json`.
4. Skrip: rujukan `/temp/x` dengan `x` ada di subfolder area router, teks editor belum tersimpan vs versi server, skrip tanpa rujukan.
5. Item: Country lock dilepas mengosongkan `parallelInject` dan firmware; permintaan lama tanpa `parallelInject` tidak menimpa nilai tersimpan; katalog desktop untuk item lama tetap valid.

---

### Task 1: Kontrak bersama: skema 2, driver, `analyzeScript`, validasi, manifest 2

**Files:**
- Modify: `shared/countrylock-bundle.ts`, `shared/countrylock-bundle.test.ts`, `shared/contract.ts` (hanya tipe yang bergantung pada `ClBrand`/`ClFirmwareRef`/`ClManifest`; DTO/rute diubah di Task 2-4)

**Interfaces:**
- Produces:
  - `export type ClDriver = 'mikrotik' | 'ubiquiti'`; `export type ClBrand = ClDriver` (`@deprecated`, dipakai jalur desktop lama); `countryLockBrandOf(name): ClDriver | null` tak berubah.
  - `export interface ClProfile { brandId: string; driver: ClDriver; username: string; password: string; web: string; modes: { single: ClMode; multi: ClMode } }`; `ClSettings { schema: 2; router; network; profiles: ClProfile[] }`; `ClBrandSettings` dihapus.
  - `parseSettingsFile(source)`: hanya skema 2; skema 1 menghasilkan `{ok:false, error: 'Pengaturan masih berskema lama; simpan ulang lewat halaman Pengaturan'}`; galat untuk `brandId` kosong/>100/kembar dan `driver` di luar enum.
  - `export function readRouterNetwork(source: string): { router: ClSettings['router']; network: ClSettings['network'] } | null` (menerima skema 1 dan 2; dipakai pembanding `ADDRESS_CHANGED`).
  - `export function upgradeSettingsV1(source: string, brandIdByDriver: Partial<Record<ClDriver, string>>): { ok: true; settings: ClSettings } | { ok: false; error: string }` (profil hanya untuk driver yang punya id Merk; `label` dibuang; nilai lain disalin).
  - `export function driverOf(settings: ClSettings, brandId: string): ClDriver | null`.
  - `export interface ScriptAnalysis { placeholders: { name: string; known: boolean }[]; tempRefs: string[]; arpFlushGlobal: boolean }`; `export function analyzeScript(text: string): ScriptAnalysis`; `export function scriptIssues(path: string, analysis: ScriptAnalysis, routerBaseNames: ReadonlySet<string>): ClIssue[]` (menghasilkan persis `PLACEHOLDER_UNKNOWN`, `TEMP_REF_MISSING`, `ARP_FLUSH_GLOBAL` dengan pesan yang sama seperti `validateDraft` hari ini).
  - `ClFirmwareRef { brandId: string; code: string; scriptPath: string | null }`.
  - `validateDraft(files, firmwares, previous?, brands?: ReadonlyMap<string, string>)`: memanggil `scriptIssues` untuk tiap skrip; kode baru: `FILE_FOLDER_CLASH` (error: satu jalur adalah awalan folder dari jalur lain, mis. `a` dan `a/b`, tak peka huruf besar/kecil), `PROFILE_DUPLICATE` (error), `FIRMWARE_PROFILE_MISSING` (error: firmware ber-`brandId` tanpa profil), `PROFILE_BRAND_UNKNOWN` (error, hanya bila `brands` diberikan dan id tak ada di peta); pesan firmware memakai nama Merk dari `brands` bila ada, selain itu id; `settings.json` berskema 1 = `SETTINGS_INVALID` dengan pesan parser. `ClPreviousBundle` hanya `{ router; network }`.
  - `ClManifest { schema: 2; minApp; number; computerHash; routerHash; files[]; firmwares: { brandId: string; code: string; label: string; scriptPath: string | null }[] }`; `canonicalHashInput` tak berubah.

- [ ] **Step 1: Tulis tes gagal** di `shared/countrylock-bundle.test.ts`: (a) `parseSettingsFile` menerima profil sah, menolak skema 1 (pesan di atas), `brandId` kosong/101 karakter/kembar, `driver` 'x', mode tanpa `ipServer`; `readRouterNetwork` membaca skema 1 dan 2 dan `null` untuk sampah; (b) `upgradeSettingsV1` dari JSON skema 1 sah dengan kedua id → dua profil bernilai sama persis kecuali `label`; hanya satu id → satu profil; tanpa id → `profiles: []`; skema 1 rusak → `ok:false`; (c) `analyzeScript`: placeholder dikenal/tak dikenal (`{ipTarget}` vs `{xyz}`), rujukan `/temp/a.cfg` dan `src-path=/temp/b.npk`, `/ip arp remove [find]` (global) vs `/ip arp remove [find address=1.2.3.4]`; **paritas**: untuk skrip uji yang sama, himpunan `(code, path, message)` dari `scriptIssues(path, analyzeScript(text), names)` sama persis dengan isu skrip yang dikeluarkan `validateDraft`; (d) `validateDraft`: `FILE_FOLDER_CLASH` untuk `A` dan `a/b.txt` (juga `x/y` dan `X/y/z`), tidak untuk `x/y` dan `x/yy`; `FIRMWARE_PROFILE_MISSING`; `PROFILE_BRAND_UNKNOWN` dengan dan tanpa peta; `SETTINGS_INVALID` untuk skema 1; semua kasus lama (`TEMP_REF_MISSING`, `DUPLICATE_ROUTER_NAME`, dst.) tetap lulus setelah literal `ClFirmwareRef`/fixture diubah ke `brandId`.
- [ ] **Step 2:** `bun test shared/countrylock-bundle.test.ts`; harapan gagal.
- [ ] **Step 3: Implement** di `shared/countrylock-bundle.ts` (murni, impor relatif): refaktor ketiga pemeriksaan skrip dari `validateDraft` menjadi `analyzeScript` + `scriptIssues` (ekspor `flushesArpGlobally` tak perlu); sisa sesuai Interfaces. Pesan galat berbahasa Indonesia, menyebut bidang, tanpa mengutip isi. `shared/contract.ts`: perbarui impor/tipe yang rusak seminimal mungkin agar `shared` typecheck (bentuk DTO final menyusul di Task 2-3).
- [ ] **Step 4:** Ulangi tes; harapan lulus. `bun run --cwd shared typecheck` bila ada, selain itu abaikan; paket server/web boleh belum kompilasi sampai Task 2-5.
- [ ] **Step 5: Commit** `feat(countrylock): skema pengaturan 2 berbasis profil Merk dan analisis skrip bersama`.

Catatan serah-terima: setelah tugas ini hanya `shared/` yang hijau; `server/` kompilasi lagi setelah Task 2-3, `web/` setelah Task 5.

---

### Task 2: Server: identitas Merk pada firmware dan item, rute opsi Merk

**Files:**
- Create: `server/migrations/0047_country_lock_fase_1b.sql`, `server/src/modules/countrylock/brand-backfill.ts` (+ `.test.ts`), `server/src/modules/countrylock/brand-options.ts` (+ `.test.ts`)
- Modify: `server/src/modules/countrylock/{repo,firmware-service,seed,usage,routes,validate}.ts` (+ tes `repo.test.ts`, `firmware-service.test.ts`), `server/src/modules/item/service.ts` (+ `server/src/modules/item/firmware.test.ts`), `server/src/modules/brand/service.ts` (+ tes), `server/src/server.ts`, `server/src/core/migrate.test.ts`, `server/src/core/soft-delete-pending.ts`, `shared/contract.ts`, `shared/api.ts`, `shared/api.test.ts`, `shared/api-contract.snapshot.json`, `server/scripts/seed-data.ts` bila memuat firmware

**Interfaces:**
- Produces:
  - Migrasi 0047 (satu berkas, idempoten): `ALTER TABLE cl_firmwares MODIFY brand VARCHAR(100) NOT NULL DEFAULT ''`; `ALTER TABLE items ADD COLUMN IF NOT EXISTS parallel_inject TINYINT(1) NOT NULL DEFAULT 0` (dipakai Task 4). Tanpa DML dan tanpa penanda contract.
  - `backfillFirmwareBrands(db: Db): Promise<number>` mengisi ulang nilai `brand` 'mikrotik'|'ubiquiti' menjadi `brands.id` (Merk hidup dengan `key` itu; jika ada beberapa, yang `key`-nya sama dan hidup tertua), idempoten, mengembalikan jumlah baris berubah; dipanggil `createServer` setelah migrasi/seed, galat dicatat tanpa menggagalkan start.
  - `ClFirmwareDto { id; brandId: string; brandName: string; code; label; scriptPath; sort; updatedAt; inUseCount; unmapped?: boolean }` (tanpa `brand` enum dan `parallel`; `unmapped` = nilai `brand` bukan id Merk hidup); `SaveClFirmwareInput { id?; expectedUpdatedAt?; brandId: string; code; label; scriptPath; sort }` (kunci `parallel` dari klien lama diabaikan, bukan galat); `ListClFirmwareOptionsInput { brand?: ClDriver; brandId?: string }` (salah satu wajib; `brandId` menang; `brand` lama diterjemahkan lewat `brands.key`).
  - `firmwareExists(db, brandId, code)`, `firmwareKeyGuardStmt(db, brandId, code)`, `countItemsUsingFirmware(db, brandId, code)` (`WHERE i.brand_id = ? AND i.firmware = ?`, tanpa JOIN `brands`), `firmwareUseCounts` berkunci `"<brandId>:<code>"`; sidik jari draf (`FIRMWARES_FP_EXPR`) memakai `brand` (id) dan tanpa `parallel`.
  - `resolveItemFirmware`, penjaga komit item, dan `planItemRestore` memakai `brand.id`/`item.brandId`; `countryLockBrandOf` tak dipakai lagi di `item/service.ts`. Firmware valid bila ada baris `cl_firmwares` hidup untuk (brandId, code), tanpa syarat nama Merk.
  - `clBrands.options`: `GET /countrylock/brand-options` (`countrylock: edit`; query `query?`, `ids?` (maks. 20), `cursor?`, `limit?` (1-100, bawaan 50)) → `{ items: {id, name, status: 'active'|'inactive'}[], next: string | null }` hanya Merk hidup; pola sama dengan rute opsi lain (mis. `serials.creatorOptions`). Tipe `ClBrandOptionDto`, `ListClBrandOptionsInput`, `ListClBrandOptionsOutput` di `shared/contract.ts`.
  - `brands.remove`/`removeBatch` menolak (`CONFLICT`, "Merk masih dipakai Country Lock (firmware atau profil)") Merk yang punya firmware hidup atau dipakai `profiles[].brandId` di draf `settings.json` terbaru; keadaan sama (sudah terhapus) tetap sukses tanpa tulis.
  - Seed awal (`seedCountryLockFirmwares`): `INITIAL_FIRMWARES` tetap berkode driver; saat menyisipkan memetakan ke `brands.id` lewat `brands.key` dan MELEWATI baris bila Merk belum ada (penanda seed tak ditulis bila ada yang dilewati agar start berikutnya melengkapi); `parallel` tak ditulis lagi.

- [ ] **Step 1: Tulis tes gagal**: `brand-backfill.test.ts` (baris 'mikrotik' → id Merk hidup; Merk terhapus-lunak tak dipilih; Merk tak ada = baris tetap; panggil dua kali = nol perubahan kedua); `firmware-service.test.ts`/`repo.test.ts` (daftar/opsi/simpan/hapus berkunci `brandId`, `inUseCount` per Merk, ganti nama Merk tak mengubah apa pun, dua Merk berbeda boleh punya kode sama, `unmapped` untuk nilai lama, `parallel` dari klien lama diabaikan); `item/firmware.test.ts` (item berMerk dengan nama BUKAN 'mikrotik' tetap bisa memilih firmware miliknya; mengganti nama Merk tak mengosongkan firmware pada restore/simpan; firmware lintas Merk ditolak); `brand` tes hapus Merk ber-firmware/ber-profil = `CONFLICT`; `brand-options.test.ts` (izin `countrylock: edit`, `ids`, pencarian, Merk terhapus tak muncul, paginasi). Perbarui `migrate.test.ts` (nama 0047) dan `shared/api.test.ts` (rute baru).
- [ ] **Step 2:** Jalankan tiap berkas tes lewat runner; harapan gagal.
- [ ] **Step 3: Implement** semua di Interfaces; perbarui `shared/api.ts` (rute `clBrands.options`, query `brandId` pada `clFirmwares.options`), `bun run api:snapshot`; hapus entri `SOFT_DELETE_EXEMPT` yang basi (jalankan `soft-delete-guard.test.ts`).
- [ ] **Step 4:** Tes terarah hijau: `countrylock/{repo,firmware-service,brand-backfill,brand-options}`, `item/firmware`, `brand`, `core/migrate`, `core/soft-delete-guard`, `shared/api.test.ts`.
- [ ] **Step 5: Commit** `feat(countrylock): firmware dan item memakai id Merk, rute opsi Merk`.

---

### Task 3: Server: bundel, impor, berkas, dan katalog memakai skema 2

**Files:**
- Create: `server/src/modules/countrylock/settings-upgrade.ts` (+ `.test.ts`)
- Modify: `server/src/modules/countrylock/{bundle-service,import-service,files-service,repo,validate}.ts` (+ tes `bundle-service.test.ts`, `import-service.test.ts`, `files-service.test.ts`, `public-routes.test.ts`, `manifest-contract.test.ts` bila ada), `server/src/modules/desktop/catalog.ts` + `catalog.test.ts`, `shared/desktop-catalog.ts` (+ tes), `shared/contract.ts` (`ClBundleFirmwareDto`, `ImportClInput`), `server/src/server.ts`, `server/src/http/body.test.ts` bila perlu

**Interfaces:**
- Produces:
  - `upgradeCountryLockSettings(env: Env): Promise<'upgraded' | 'skipped' | 'none'>` (startup, idempoten): bila draf terbaru `settings.json` berskema 1 dan ≥ 1 driver terpetakan ke Merk hidup (`brands.key` = 'mikrotik'|'ubiquiti') → tulis revisi baru lewat jalur CAS yang sama dengan `saveClFile` (penulis `system`, pesan "Pengaturan diubah ke skema 2"), `'upgraded'`; tak terpetakan sama sekali = `'skipped'`; sudah skema 2 atau tak ada = `'none'`.
  - `computeDraft`: `brands` = peta id→nama Merk hidup untuk `validateDraft(..., brands)`; firmware diteruskan sebagai `{brandId,code,scriptPath}`; `previous` memakai `readRouterNetwork` atas pengaturan bundel terbit terakhir (skema 1 atau 2).
  - Penerbitan menulis manifest `schema: 2` dengan `firmwares[] {brandId, code, label, scriptPath}` terurut menurut `brandId` lalu `code`; `computeHashes` memakai urutan itu (hash berubah untuk isi sama; wajar). `reactivateClBundle` menolak bundel dengan `manifest.schema !== 2` (`CONFLICT`, "Bundel ini memakai skema lama; salin isinya ke draf"). `ClBundleFirmwareDto { brandId; brandName: string; code; label; scriptPath }` (nama Merk diselesaikan server; nama kosong bila Merk sudah terhapus).
  - `checkTextRules` untuk `settings.json`: setelah `parseSettingsFile`, tiap `profiles[].brandId` harus Merk hidup (`VALIDATION` pada field `text`, pesan generik "Merk pada profil tidak ditemukan"); `saveClFile` menolak jalur yang bentrok berkas-lawan-folder dengan berkas hidup lain (`VALIDATION` "Jalur bentrok dengan berkas atau folder lain") tak peka huruf besar/kecil.
  - `ImportClInput { settings: ClSettings (skema 2); scripts: {path, text, brandId}[]; firmwares: {brandId, code, label, scriptPath}[] }`; `importCountryLock` memetakan memakai `brandId`; `IMPORT_BRAND_MISMATCH` memakai id; Merk harus hidup.
  - Katalog desktop: `CatalogItemDto.brandId?: string` (id Merk item) diisi `catalog.ts`; `validItem` menerimanya opsional; `DESKTOP_CATALOG_VERSION` tetap 1. (`parallelInject` ditambah di Task 4.)

- [ ] **Step 1: Tulis tes gagal**: `settings-upgrade.test.ts` (skema 1 + Merk 'mikrotik' dan 'ubiquiti' ada → skema 2 dengan dua profil bernilai sama, revisi baru berpenulis system, panggil kedua kali = `'none'` dan tidak ada revisi tambahan; hanya satu Merk → satu profil; tanpa Merk → `'skipped'` dan draf tak berubah; draf tak ada → `'none'`); `bundle-service.test.ts` (terbit menghasilkan manifest skema 2 yang lolos `shared/countrylock-manifest` bila sudah ada, selain itu cek bentuk; `FIRMWARE_PROFILE_MISSING` memblokir terbit; ganti nama Merk tak mengubah `computerHash`; `reactivate` bundel skema 1 ditolak; peringatan `ADDRESS_CHANGED` tetap muncul terhadap bundel terbit skema 1); `files-service.test.ts` (profil ber-Merk tak dikenal ditolak; berkas-lawan-folder ditolak; huruf besar/kecil); `import-service.test.ts` (impor berskema 2 dengan `brandId`, Merk mati/tak ada ditolak, idempoten); `catalog.test.ts` (item membawa `brandId`; item lama/desktop lama tetap valid); `public-routes.test.ts` (manifest yang disajikan skema 2).
- [ ] **Step 2:** Jalankan tiap berkas lewat runner; harapan gagal.
- [ ] **Step 3: Implement** semua di Interfaces; panggil `upgradeCountryLockSettings` di `createServer` setelah `backfillFirmwareBrands` (galat dicatat tanpa menggagalkan start).
- [ ] **Step 4:** Tes terarah hijau (folder `countrylock/*`, `desktop/catalog`, `shared/desktop-catalog`, `http/body`); `bun run --cwd server typecheck` hijau (kecuali bagian yang menunggu Task 4).
- [ ] **Step 5: Commit** `feat(countrylock): bundel, impor, berkas, dan katalog memakai pengaturan skema 2`.

---

### Task 4: Paralel per Tipe (server, katalog, web Item)

**Files:**
- Modify: `shared/contract.ts` (`ItemDto`, `SaveItemInput`), `server/src/modules/item/{repo,validate,service}.ts` (+ tes), `server/src/modules/jobs/sheets-export.ts` (+ tes), `server/src/modules/desktop/catalog.ts`, `shared/desktop-catalog.ts` (+ tes), `web/src/modules/access/lib/audit-actions.ts`, `web/src/modules/item/{schemas.ts,components/item-form.tsx,components/item-detail-view.tsx,lib/*controller*}` (+ tes dan fixture), `server/test-support/item-fixtures.ts`

**Interfaces:**
- Produces: `ItemDto.parallelInject: boolean`; `SaveItemInput.parallelInject?: boolean` (tak dikirim = tak diubah; selalu `false` bila `!isCountryLock`); `CatalogItemDto.parallelInject?: boolean`; label audit `parallelInject` = "Boleh inject paralel"; ekspor Sheets memuat `parallel_inject`; form Item menampilkan centang "Boleh inject paralel" hanya saat Country lock tercentang (direset ke mati saat Country lock dilepas, seperti firmware); View Item menampilkan baris "Boleh inject paralel" (`hidden: !isCountryLock`). `ItemSummaryDto` TIDAK berubah.

- [ ] **Step 1: Tulis tes gagal**: server (`item/*.test.ts`: simpan dengan `parallelInject: true` pada item Country lock tersimpan dan terbaca; pada item non-Country lock = false; permintaan tanpa field mempertahankan nilai; Country lock dilepas mengosongkannya; `itemContentEquals` memperlakukan perubahan ini sebagai perubahan isi; audit mencatat bidang), `sheets-export.test.ts` (kolom baru cocok dengan `information_schema`), `catalog.test.ts` (item membawa `parallelInject`), web (`item-form.test.tsx`: centang muncul hanya bila Country lock, terkirim di payload, hilang saat dilepas; `item-detail-view.test.tsx`; `schemas.test.ts`). Perbarui literal `ItemDto` di fixture tes yang mengharuskan (cari `boxSize:`).
- [ ] **Step 2:** Jalankan tes terarah; harapan gagal.
- [ ] **Step 3: Implement** end to end; fragmen changelog `server/changelog.d/20261128-country-lock-fase-1b.md` dibuat di sini (dua butir: `feat(countrylock): ...` identitas Merk dan paralel per Tipe).
- [ ] **Step 4:** Tes server `item/*`, `jobs/sheets-export`, `desktop/catalog`; tes web `src/modules/item`, `src/modules/access`; `bun run --cwd server typecheck`, `bun run --cwd web typecheck` untuk bagian item hijau.
- [ ] **Step 5: Commit** `feat(item): boleh inject paralel melekat pada Tipe Country lock`.

---

### Task 5: Web admin: profil Merk, form firmware, impor, dan opsi firmware di Item

**Files:**
- Modify: `web/src/modules/countrylock-admin/{lib/labels.ts,lib/default-settings.ts,lib/parse-legacy-config.ts,queries.ts}`, `components/{settings-form,firmware-form-dialog,firmware-page,bundle-view,import-page}.tsx` (+ tes masing-masing), `web/src/modules/item/{queries.ts,components/item-form.tsx,components/item-detail-view.tsx,lib/*controller*}` (+ tes), `web/src/modules/countrylock/lib/type-firmware.ts` hanya bila impor tipe berubah (nama fungsi tetap)
- Create: `web/src/modules/countrylock-admin/components/brand-field.tsx` (+ tes)

**Interfaces:**
- Consumes: `clBrands.options`, `ClFirmwareDto`/`SaveClFirmwareInput` baru, `ClSettings` skema 2, `clFirmwares.options` dengan `brandId` (Task 1-3).
- Produces: `BrandField` = `LinkField` Merk Country Lock (opsi dari `clBrands.options`, pencarian di server, `ids` untuk nama nilai terpilih; tanpa Tambah/Buka): props `{ id: string; label: string; value: string | null; onChange(id: string | null): void; exclude?: ReadonlySet<string>; disabled?: boolean; required?: boolean }`. `useClBrandOptions(query)` di `queries.ts`. Form pengaturan: tab/daftar **profil** dinamis (tambah profil: pilih Merk lewat `BrandField` + `Select` driver; hapus profil; field profil sama seperti sebelumnya tanpa `label`); `default-settings.ts` menghasilkan skema 2 dengan `profiles: []`; bila draf masih skema 1 (belum terupgrade), form menampilkan Alert info "Pengaturan masih skema lama" dan membangun isian dari `readRouterNetwork` + profil kosong tanpa menimpa sampai Simpan. Form firmware: Merk lewat `BrandField` (terkunci bila `inUseCount > 0`), TANPA checkbox paralel dan TANPA `ScriptRefs`; daftar firmware dan View bundel menampilkan nama Merk (`brandName`) dan menandai `unmapped`; kolom paralel dihapus. Halaman impor: dua `BrandField` ("Merk untuk Mikrotik", "Merk untuk Ubiquiti"; wajib diisi sebelum impor) dan `parseLegacyConfig` menghasilkan `ImportClInput` skema 2 dari pilihan itu. Item: opsi firmware per `brandId` Merk item (satu query berkunci `brandId`, bukan dua query tetap), `selectBrand` mengosongkan firmware saat `brandId` berubah; `firmwareOptionsOf`/`FirmwareOptionsByBrand` dihapus.

- [ ] **Step 1: Tulis/ubah tes gagal** (vitest): `brand-field.test.tsx` (cari, pilih, `exclude`, nama terpilih dari `ids`); `settings-form.test.tsx` (tambah/hapus profil, simpan skema 2 sah, brandId kembar ditolak, draf skema 1 menampilkan Alert dan tidak menimpa tanpa Simpan); `firmware-page.test.tsx` (Merk lewat `BrandField`, tanpa paralel, terkunci saat dipakai, `unmapped` tampil); `bundles-page.test.tsx`/bundle-view; `import-page.test.tsx` + `parse-legacy-config.test.ts` (fixture `country-lock2` + dua Merk terpilih → input skema 2 benar; Simpan nonaktif tanpa pilihan Merk); `item-form.test.tsx` (firmware per Merk, ganti Merk mengosongkan firmware).
- [ ] **Step 2:** `bun run --cwd web test src/modules/countrylock-admin src/modules/item`; harapan gagal.
- [ ] **Step 3: Implement** semua di Interfaces.
- [ ] **Step 4:** Tes web `countrylock-admin`, `item`, `countrylock`; `bun run --cwd web typecheck` dan `lint` hijau SELURUHNYA (titik ini web kembali kompilasi penuh).
- [ ] **Step 5: Commit** `feat(web): profil Merk, form firmware dan impor memakai id Merk`.

---

### Task 6: Web: section sidebar Country Lock

**Files:**
- Modify: `web/src/app/navigation.ts`, `web/src/app/navigation.test.ts`, `web/src/app/navigation-desktop.test.ts`, tes lain yang menyebut grup/label (`route-meta-coverage.test.ts` hanya bila rute berubah), `web/src/modules/guide/components/guide-banner.tsx` bila `GENERIC_CHILD_LABELS` terdampak

**Interfaces:**
- Produces: `NavGroup { label: 'Country Lock', items }` disisipkan sebelum grup "Pengaturan", berisi butir datar: "Country Lock" (`/country-lock`, izin `countrylock: view`, `opensDesktopApp`, `hideOnPhone`; dipindah dari "Operasional"), "Berkas" (`/countrylock/files`), "Pengaturan" (`/countrylock/settings`), "Firmware", "Bundel", "Impor" (semua izin `countrylock: edit`, tanpa `hideOnPhone`). Butir lima admin dihapus dari "Pengaturan > Sistem". Breadcrumb halaman admin menjadi "Country Lock > <butir> ..." tanpa induk "Sistem".

- [ ] **Step 1: Ubah tes dulu** (`navigation.test.ts`: daftar label grup berisi 'Country Lock' pada urutan baru; pengguna `view` hanya melihat butir "Country Lock", `edit` melihat keenamnya, pengguna tanpa izin tidak melihat grupnya; "Sistem" tinggal `['Status Push','Log Audit']`; `navigation-desktop.test.ts`: daftar `hideOnPhone` tetap `['Aplikasi Desktop','Country Lock']`).
- [ ] **Step 2:** `bun run --cwd web test src/app/navigation.test.ts src/app/navigation-desktop.test.ts`; harapan gagal.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun run --cwd web test src/app` hijau; `typecheck` hijau.
- [ ] **Step 5: Commit** `feat(web): menu admin Country Lock menjadi section sendiri`.

---

### Task 7: Web: halaman Berkas berupa pohon, tambah dan ganti berkas per folder

**Files:**
- Create: `web/src/modules/countrylock-admin/lib/file-tree.ts` (+ `.test.ts`), `web/src/modules/countrylock-admin/components/add-file-dialog.tsx` (+ tes)
- Modify: `components/{files-page,new-file-dialog,binary-upload,file-editor-page,used-by}.tsx` (+ tes), `lib/labels.ts`

**Interfaces:**
- Produces (`file-tree.ts`, murni):
  - `export type FileArea = 'computer' | 'router'`; `areaOf(file: Pick<ClFileDto,'role'>): FileArea` (`settings`|`script` → `computer`, `router` → `router`).
  - `export type TreeRow = { kind: 'area'; area: FileArea; fileCount: number; open: boolean } | { kind: 'folder'; area: FileArea; folder: string; name: string; depth: number; fileCount: number; open: boolean } | { kind: 'file'; area: FileArea; folder: string; depth: number; file: ClFileDto }`
  - `export function buildFileTree(files: readonly ClFileDto[], collapsed: ReadonlySet<string>, needle: string): TreeRow[]` — dua area selalu ada (Komputer lebih dulu, lalu Router jump); folder = awalan jalur sebelum `/` terakhir (bertingkat, urut abjad; file di akar area tanpa folder; folder diurut sebelum berkas); `collapsed` berisi kunci `area` atau `area:folder`; pencarian (`needle`, tak peka huruf besar/kecil) menyaring berkas dan hanya menampilkan folder yang memuat hasil (otomatis terbuka); tahan terhadap berkas-lawan-folder (`a` dan `a/b`: keduanya tampil, tanpa melempar); `fileCount` = jumlah berkas keturunan.
  - `export function folderKey(area: FileArea, folder: string): string` (`area` atau `area:folder`).
- `labels.ts`: `AREA_LABELS` = `{ computer: 'Komputer', router: 'Router jump' }`, `AREA_HINTS` = `{ computer: 'Pengaturan dan skrip yang dijalankan di komputer ini', router: 'Berkas yang dikirim ke folder transfer /temp di router jump saat inject' }`; `ROLE_LABELS` diubah: `settings` "Pengaturan", `script` "Skrip", `router` "Berkas router jump (/temp)"; helper `tempTargetOf(path): string` = `/temp/<nama dasar>`.
- `FilesPage`: tetap `ListPage` + `DataTable`, baris bertipe `TreeRow`: baris area (judul tebal, subjudul `AREA_HINTS`, jumlah berkas, tombol ekspansi), baris folder (indentasi menurut `depth`, ikon folder, jumlah berkas, tombol ekspansi), baris berkas (nama dasar sebagai `LinkCell` ke editor, kolom Peran, kolom **Jenis** (Teks/Biner), Versi, Ukuran, Diubah, `UsedBy`; untuk berkas router tampil tujuan `/temp/<nama dasar>`; lencana jumlah peringatan dari `clBundles.draft.issues` per `path`: merah bila ada error, kuning bila hanya peringatan). `rowTo` mengembalikan `null` untuk baris area/folder; klik baris area/folder = ekspansi. Aksi baris area/folder: "Tambah berkas di sini" (bersubmenu pada area Router jump: "Berkas teks", "Unggah berkas"; area Komputer: "Skrip baru"); aksi berkas: "Ganti berkas" (hanya biner, membuka `BinaryUploadDialog` dengan `fixedPath`), "Hapus" (tidak untuk `settings`). Tombol header `createAction` "Tambah berkas" membuka `AddFileDialog` tanpa awalan; tombol header "Unggah berkas biner" dihapus (digantikan aksi per area/folder dan pilihan di dialog).
- `AddFileDialog` props `{ open; onOpenChange; area: FileArea; folder: string; mode?: 'text' | 'upload'; onCreated(file: ClFileDto): void }`: area Komputer = hanya skrip teks (peran `script`), area Router jump = pilihan mode Ketik/Unggah (peran `router`); field "Folder" (teks dengan saran folder yang ada di area itu, boleh kosong = akar) diisi awal dari `folder`; field nama; jalur akhir = `folder/nama`; memakai `validateClPath`, menolak `settings.json`, menolak nama dasar router yang sudah dipakai berkas router lain (`DUPLICATE_ROUTER_NAME`) dan jalur yang bentrok berkas-lawan-folder; untuk mode unggah memakai `uploadBinary`. `NewFileDialog` dan `BinaryUploadDialog` tetap ada sebagai pembangun (terima prop awalan `folder`; `BinaryUploadDialog` sudah punya `fixedPath` untuk ganti berkas). Halaman detail berkas biner: aksi utama "Ganti berkas" (menggantikan label "Unggah versi baru").

- [ ] **Step 1: Tulis tes gagal.** `file-tree.test.ts`: pohon dasar (settings.json dan `MIKROTIK/a.txt` di Komputer; `os.npk` dan `fw/b.npk` di Router jump), urutan dan kedalaman, `fileCount`, `collapsed`, pencarian membuka folder yang memuat hasil, kedua area selalu ada walau kosong, file lawan folder tidak melempar, 400 berkas, huruf besar/kecil. `files-page.test.tsx`: dua area dengan keterangan alias `/temp`, ekspansi/lipat, "Tambah berkas di sini" pada folder `MIKROTIK` mengisi awalan `MIKROTIK/` dan peran skrip, pada area Router jump menawarkan Berkas teks/Unggah, "Ganti berkas" hanya untuk biner, kolom Jenis, tujuan `/temp/<nama>` pada berkas router, lencana peringatan per berkas dari `draft.issues`, `settings.json` tanpa Hapus, baris area/folder tidak membuka detail. `add-file-dialog.test.tsx`: jalur gabungan, penolakan nama dasar router kembar dan bentrok folder, `settings.json` ditolak.
- [ ] **Step 2:** `bun run --cwd web test src/modules/countrylock-admin`; harapan gagal.
- [ ] **Step 3: Implement.** Perilaku `DataCards` (ponsel) untuk baris tanpa `rowTo` diverifikasi dan diperbaiki bila perlu (baris area/folder harus tetap dapat diketuk untuk ekspansi dan tidak dianggap berkas).
- [ ] **Step 4:** Tes web `countrylock-admin` hijau; `typecheck`/`lint` hijau; periksa visual di Browser pane hanya bila dev server sudah berjalan (jangan menghentikan/memulai ulang server dev pengguna).
- [ ] **Step 5: Commit** `feat(web): halaman Berkas Country Lock berupa pohon dengan area Komputer dan Router jump`.

---

### Task 8: Web: editor skrip menampilkan rujukan dan peringatan secara langsung

**Files:**
- Create: `web/src/modules/countrylock-admin/components/script-panel.tsx` (+ tes)
- Modify: `components/{file-editor-page,script-refs,firmware-form-dialog,files-page}.tsx` (+ tes `file-editor-page.test.tsx`, `firmware-page.test.tsx`)

**Interfaces:**
- Consumes: `analyzeScript`, `scriptIssues` (Task 1), `filesQueryOptions`, draf `clBundles.draft` (`issues` per `path`), `AddFileDialog`/`BinaryUploadDialog` (Task 7).
- Produces: `ScriptPanel` props `{ path: string; text: string; canEdit: boolean }` — dihitung dari `text` editor (belum tersimpan) lewat `useMemo(analyzeScript)`: daftar placeholder (tak dikenal ditandai), daftar `/temp/<nama>` yang dirujuk dengan status (ada → tautan ke berkasnya + tombol "Ganti"; belum ada → tombol "Unggah" yang membuka `BinaryUploadDialog` dengan awalan area router, nama = `<nama>`), dan daftar peringatan/galat berkas ini (gabungan `scriptIssues` langsung dan isu server berjalur sama dari draf, tanpa duplikat menurut kode+pesan, dengan Alert merah untuk error dan kuning untuk warning). Tampil di tab "Isi" editor skrip (`role === 'script'`) di bawah editor; `ScriptRefs` lama dihapus dan form firmware tidak lagi memuatnya (hanya tautan "Buka skrip" bila skrip dipilih).

- [ ] **Step 1: Tulis tes gagal**: `script-panel.test.tsx` (teks diketik → placeholder tak dikenal muncul tanpa Simpan; `/temp/x.cfg` yang belum ada → tombol Unggah, yang ada → "Ganti" dan tautan; `ARP_FLUSH_GLOBAL` muncul sebagai peringatan; isu server berjalur sama tak digandakan; berkas non-skrip tidak menampilkan panel); `file-editor-page.test.tsx` (panel hadir pada skrip, tidak pada router/settings); `firmware-page.test.tsx` (tanpa panel rujukan, tes unggah lama dihapus/diganti).
- [ ] **Step 2:** `bun run --cwd web test src/modules/countrylock-admin`; harapan gagal.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Tes web `countrylock-admin` hijau; `typecheck`/`lint` hijau.
- [ ] **Step 5: Commit** `feat(web): editor skrip Country Lock menampilkan rujukan dan peringatan langsung`.

---

### Task 9: Dokumentasi dan verifikasi akhir

**Files:**
- Modify: `CLAUDE.md` (bagian "Bundel Country Lock": skema 2, profil Merk, `parallelInject`, `clBrands.options`, jumlah rute potret kontrak, section sidebar, halaman Berkas pohon; hapus kalimat yang menyebut `parallel` per firmware dan daftar firmware tetap bila masih ada), `docs/ci-cd.md` (migrasi 0047: tidak ada langkah manual), `docs/e2e-checklist-desktop.md` bila menyebut menu lama, `docs/superpowers/plans/2026-11-28-country-lock-sync-bundel-fase-2-desktop.md` (bentuk manifest/profil skema 2: `ClSettings.profiles`, firmware `brandId` tanpa `parallel`, katalog `brandId`/`parallelInject`, `parseClManifest` skema 2; selaraskan Rulings dan tugas yang menyebut `brands.ubiquiti`)

**Interfaces:** tanpa kode.

- [ ] **Step 1:** Perbarui dokumen di Files; potret kontrak diperbarui `bun run api:snapshot` bila belum; pastikan fragmen changelog ada.
- [ ] **Step 2:** Jalankan `bun run check` (tunnel DB hidup); bila tunnel putus pada run panjang, jalankan tes server per folder lewat runner dan laporkan faktual. Harapan: hijau.
- [ ] **Step 3: Commit** `docs(countrylock): catat Fase 1b`.

---

## Self-review

- **Cakupan** terhadap keenam masukan pemilik + dua tambahan: sidebar = Task 6; rujukan di skrip = Task 8; paralel per Tipe = Task 4; peran/jenis, ganti berkas, tambah per folder, pohon, alias `/temp` = Task 7; peringatan per skrip = Task 1 + 7 + 8; ganti nama Merk dan Merk baru = Task 1-3, 5.
- **Konsistensi tipe:** `ClDriver/ClProfile/ClSettings(2)/ClManifest(2)/ClFirmwareRef` (Task 1) dipakai Task 2-5; `clBrands.options` (Task 2) dipakai `BrandField` (Task 5); `analyzeScript/scriptIssues` (Task 1) dipakai Task 7-8; `TreeRow`/`buildFileTree` (Task 7) hanya Task 7; `AddFileDialog` (Task 7) dipakai Task 8.
- **Review Focus** terpetakan: 1 → Task 2-3, 5; 2 → Task 2-3 (`brand-backfill`, `settings-upgrade`); 3 → Task 1, 3, 7; 4 → Task 1, 8; 5 → Task 4.
