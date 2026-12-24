# Barang Masuk (gerbang tipe Serial Number) Implementation Plan

> **Catatan revisi 2026-12-18 (setelah review akhir, keputusan pemilik):** rencana ini ditulis sebelum revisi. Yang berubah: pemetaan SKU manual TIDAK disimpan (tabel `arrival_sku_map` dan rute `mapSku`/`unmapSku` dihapus; klien membawa `skuMap` pada `checkSkus`/`importRows`), gerbang dipasang di EMPAT jalur (ditambah `serials.update/updateBatch` bila Item/nomor berubah), tanggal kedatangan masa depan diizinkan, Serial 2 placeholder (`-`, `N/A`) dianggap kosong, kartu Kedatangan tetap tampil penuh, dan rute baru `arrivals.itemOptions` (membawa `canEdit` hasil server). Sumber kebenaran: spek, bukan rencana ini.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Impor file kedatangan barang menjadi entry "Barang Masuk" yang dipakai server sebagai gerbang tipe pada pencatatan serial (Catat Serial, Lapor Rusak serial baru, Catat Serial Gudang), plus tampilan entry dan keterangan "Kedatangan" di detail serial.

**Architecture:** Modul ber-BU baru `arrival` (tabel sendiri; tabel `serials` tidak diubah). File dibaca di browser (SheetJS), user memilih kolom, lalu baris rapi dikirim bertahap ke server. Server adalah satu-satunya penentu `item_id` dari SKU (`resolveSkus`, dipakai rute pemeriksaan DAN penyimpanan), dan satu fungsi gerbang (`findArrivalMismatches`) dipanggil tiga jalur tulis serial.

**Tech Stack:** Bun + Hono + MariaDB (server), React + TanStack (web), SheetJS CE `0.20.3` dari tarball CDN resminya (versi npm `0.18.5` punya kerentanan yang diketahui; Context7 `/websites/sheetjs`), Tiptap lewat `WysiwygEditor` mode `note`.

**Spec:** `docs/superpowers/specs/2026-12-18-barang-masuk-design.md` (mockup: `docs/superpowers/specs/mockups/2026-12-18-barang-masuk-mockup*.html`). Penyempurnaan atas spek 5.2 langkah 4: pemeriksaan SKU memanggil server (`arrivals.checkSkus`), bukan mencocokkan di browser, agar hasil pemeriksaan dan penyimpanan memakai satu resolver (dicatat di Task 13).

## Global Constraints

- Pencocokan kunci tipe memakai `normalizeModelKey` (`shared/items.ts`): `+`, `++`, dan desimal dibedakan.
- Kode negara dibuang dari AKHIR SKU, hanya `EU`, `US`, `UK`, `AU`, `JP`, `BR`, `CN`, tanpa membedakan huruf besar/kecil, pemisah di depannya `-`, spasi, atau `(KODE)`; tidak dibuang bila sisanya kosong; `-B`, `-LW` tetap.
- `po_number` opsional maks. 100 karakter (input manual, bukan dari file); catatan Markdown maks. 5.000 karakter; Brand, BU, dan tanggal kedatangan (tanggal WIB `YYYY-MM-DD`) wajib.
- Tanpa batas jumlah baris per entry. Potongan pengiriman hanya cara angkut (JSON server maks. 2 MB per permintaan; rancang ≤ 500 baris per potongan).
- Rujukan sebuah serial = baris entry hidup + aktif terbaru (`arrived_on`, lalu `created_at`, lalu `id`, menurun). Serial tak ada di entry mana pun = lolos.
- Pesan penolakan selalu menyebut tipe seharusnya, nomor entry, dan Carton ID (tanpa catatan, No PO, customer, atau serial lain), tanpa memeriksa BU entry:
  `Serial {serial} tercatat datang sebagai {tipe} (Barang Masuk {nomor}, karton {carton}), sedangkan yang dipilih {dipilih}. Periksa kembali tipe yang dipilih.`
- Serial berpasangan: tiap nomor diperiksa sendiri; baris serial 2 di file disimpan sebagai baris sendiri dengan SKU dan karton yang sama.
- Aturan proyek (CLAUDE.md): ID `newId()`; kolom `deleted_at`/`deleted_by` ber-`liveWhere`; migrasi expand-only idempoten; field relasi `LinkField`; tanpa `<select>` dan tanpa `<input type="file">` baru (pakai `FilePicker`/`FileDropZone`); halaman memakai `ListPage`/`ViewPage`/`FormPage`; teks UI santai; `bun run api:snapshot` setelah mengubah kontrak; fragmen changelog baru di `server/changelog.d/` DAN `desktop/changelog.d/` (perubahan `web/` dan `shared/` dihitung keduanya); commit per task (`feat(arrival): ...`); jangan menjalankan `bun run db:seed`.

## Review Focus

Masing-masing punya tes di task pemiliknya (ditandai dalam kurung).
1. Serial pair: nomor 2 unit diketik pada kolom nomor 1 (atau sebaliknya) harus tetap tertangkap bila salah tipe (Task 6).
2. Serial yang ada di dua entry bertipe berbeda: entry terbaru menang; menghapus entry terbaru mengembalikan rujukan ke entry sebelumnya (Task 5, 6).
3. Impor terputus di tengah atau potongan dikirim ulang: entry `draft` tidak memengaruhi gerbang, kiriman ulang tidak menggandakan baris, `finish` menolak bila jumlah baris tidak cocok (Task 4).
4. Variasi SKU: `-eu`, `(EU)`, ` EU`, spasi ganda, SKU yang seluruhnya kode negara (`EU`), dan MAC bertanda baca (`a8:9c:6c:44:85:fc`) harus menghasilkan kunci dan serial ternormalisasi yang benar (Task 2, 4).
5. Hak: pencatat tanpa izin `arrival` tetap kena gerbang; pemetaan SKU ke Item milik Brand/BU lain atau Item terhapus ditolak; entry BU lain tidak bocor lewat daftar, detail, atau baris serial (Task 5, 6).
6. File besar (≥ 5.000 baris) tidak membuat gerbang lambat: pencarian serial memakai indeks dan dipecah per 500 serial (Task 6).

---

### Task 1: Izin `arrival`, skema, dan pendaftaran tabel

**Files:**
- Modify: `shared/permissions.ts`, `shared/business-units.ts`, `server/src/core/soft-delete.ts`, `server/scripts/seed-data.ts` (`RESET_TABLES`), `web/src/test/make-me.ts`, `shared/assignments.test.ts` (peta modul di tes)
- Create: `server/migrations/20261218100000_barang_masuk.sql`
- Test: `shared/permissions.test.ts` (tambah kasus), `server/scripts/seed.test.ts`, `server/src/core/soft-delete-guard.test.ts` (harus tetap hijau)

**Interfaces:**
- Produces: `ModuleKey` bertambah `'arrival'` (levels `['none','view','edit']`, label `Barang Masuk`, hint view: melihat Barang Masuk pada BU penugasan; edit: mengimpor, mengubah, menghapus, memulihkan entry dan pemetaan SKU), `BU_MODULES` bertambah `'arrival'`. Tabel `arrival_entries`, `arrival_rows`, `arrival_sku_map`.

- [ ] **Step 1: Tulis tes yang gagal.** Tambah di tes izin: `MODULES` memuat `'arrival'`, `BU_MODULES` memuat `'arrival'`, `MODULE_LEVELS.arrival` = `['none','view','edit']`, `MODULE_LABELS.arrival` = `'Barang Masuk'`. Jalankan `bun run --cwd shared test` (atau tes root yang memuat `shared/*.test.ts`); harapan: FAIL.
- [ ] **Step 2: Implementasi izin.** Tambah kunci `arrival` di semua peta bertipe `Record<ModuleKey, ...>` (`MODULE_LABELS`, level, `MODULE_LEVEL_HINTS`), `BU_MODULES`, dan `make-me.ts` / peta di tes yang mengetik `BuPermissionMap`. Typecheck (`bun run qc check:fast`) menunjukkan semua tempat yang harus diisi.
- [ ] **Step 3: Tulis migrasi** `20261218100000_barang_masuk.sql`, semuanya `CREATE TABLE IF NOT EXISTS`, expand-only:
  - `arrival_entries(id CHAR(26) PK, number VARCHAR(40) NOT NULL DEFAULT '', status VARCHAR(10) NOT NULL DEFAULT 'draft', import_client_id VARCHAR(40) NOT NULL, arrived_on CHAR(10) NOT NULL, po_number VARCHAR(100) NOT NULL DEFAULT '', brand_id CHAR(26) NOT NULL, bu_id CHAR(26) NOT NULL, note TEXT NOT NULL, file_name VARCHAR(255) NOT NULL DEFAULT '', row_count INT NOT NULL DEFAULT 0, created_at/created_by/updated_at (pola kolom entitas lain), deleted_at VARCHAR(30) NOT NULL DEFAULT '', deleted_by VARCHAR(254) NOT NULL DEFAULT '')`; indeks unik `arrival_entries_import_live (import_client_id, deleted_at)`, indeks `arrival_entries_number (number)`, `arrival_entries_bu (bu_id, arrived_on)`.
  - `arrival_rows(id CHAR(26) PK, entry_id CHAR(26) NOT NULL, serial VARCHAR(64) NOT NULL, sku VARCHAR(100) NOT NULL, item_id CHAR(26) NOT NULL, carton_id VARCHAR(64) NOT NULL DEFAULT '', seq INT NOT NULL, chunk_index INT NOT NULL DEFAULT 0)`; indeks `arrival_rows_serial (serial)`, unik `arrival_rows_entry_serial (entry_id, serial)`, `arrival_rows_entry_item (entry_id, item_id, seq)`.
  - `arrival_sku_map(brand_id CHAR(26) NOT NULL, sku_key VARCHAR(100) NOT NULL, item_id CHAR(26) NOT NULL, created_at VARCHAR(30) NOT NULL, created_by VARCHAR(254) NOT NULL, PRIMARY KEY (brand_id, sku_key))`.
  Samakan panjang/tipe kolom id dan `created_*` dengan tabel serupa (lihat `warehouse_dispatches` di `0040_serial_keluar_gudang.sql`).
- [ ] **Step 4: Daftarkan tabel.** Tambah `'arrival_entries'` ke `SOFT_DELETE_TABLES`, ketiga tabel ke `RESET_TABLES`. Jalankan `bun run --cwd server test scripts/seed.test.ts src/core/soft-delete-guard.test.ts` (butuh MariaDB tes); harapan: PASS.
- [ ] **Step 5: Commit** `feat(arrival): izin Barang Masuk dan skema tabel`

### Task 2: Logika murni dan kontrak API

**Files:**
- Create: `shared/arrival.ts`, `shared/arrival.test.ts`
- Modify: `shared/contract.ts`, `shared/api.ts`, `shared/api.test.ts` (`EXAMPLES`), `shared/audit.ts` (`ActivityKind` + `ACTION_KINDS` untuk `arrival.*`)
- Generate: `shared/api-contract.snapshot.json` (`bun run api:snapshot`)

**Interfaces:**
- Produces (`shared/arrival.ts`):
  - `COUNTRY_CODES: readonly ['EU','US','UK','AU','JP','BR','CN']`
  - `stripCountryCode(sku: string): string`; `skuKeyOf(sku: string): string` (= `normalizeModelKey(stripCountryCode(sku))`)
  - `ARRIVAL_LIMITS = { poMax: 100, noteMax: 5000, skuMax: 100, cartonMax: 64, chunkRows: 500 } as const`
  - `interface ArrivalMismatch { itemName: string; entryNumber: string; cartonId: string }`
  - `arrivalMismatchMessage(serial: string, chosenItemName: string, mismatch: ArrivalMismatch): string` (teks persis di Global Constraints)
  - `arrivalEntryNumber(buCode: string, now: Date, seq: number): string` → `BM/<kode>/<YYMM>-<NNNN>` (WIB, `NNNN` 4 digit)
- Produces (`shared/contract.ts`): DTO `ArrivalSummaryDto`, `ArrivalDto` (ringkasan + `groups: ArrivalGroupDto[]` = `{ itemId, itemName, count, recordedCount }` urut `itemName`), `ArrivalRowDto` (`id, serial, sku, itemId, itemName, cartonId, serialId: string | null`), `ArrivalSkuCheckDto` (`sku, key, status: 'match'|'warn'|'mapped'|'missing', itemId: string|null, itemName: string|null, suggestions: {itemId: string; name: string}[]`), `SerialArrivalDto` (`entryId, number, arrivedOn, poNumber, brandName, buLabel, cartonId, sku, canOpen: boolean, others: {entryId, number, arrivedOn, itemName}[]`); ID rute (semua v1): `arrivals.list` GET `/arrivals`, `arrivals.get` GET `/arrivals/{id}`, `arrivals.rows` GET `/arrivals/{id}/rows` (query `itemId,q,cursor,limit`), `arrivals.checkSkus` POST `/arrivals/check-skus` (`{brandId,buId,skus:string[]}`), `arrivals.mapSku` PUT `/arrivals/sku-map` (`{brandId,sku,itemId}` → `ArrivalSkuCheckDto`), `arrivals.unmapSku` DELETE `/arrivals/sku-map` (query `brandId,sku`), `arrivals.importStart` POST `/arrivals/imports` (`{clientId,arrivedOn,poNumber,brandId,buId,note,fileName}` → `{entryId}`), `arrivals.importRows` POST `/arrivals/imports/{id}/rows` (`{chunkIndex,rows:{serial,serial2?,sku,cartonId}[]}` → `{accepted:number, duplicates:number, invalid:number}`), `arrivals.importFinish` POST `/arrivals/imports/{id}/finish` (`{rowCount}` → `ArrivalDto`), `arrivals.update` PUT `/arrivals/{id}` (`If-Match` `updatedAt`; `{arrivedOn,poNumber,note}`), `arrivals.remove` DELETE `/arrivals/{id}`, `arrivals.restore` POST `/arrivals/{id}/restore`. `SerialDto` bertambah field opsional `arrival?: SerialArrivalDto | null`.

- [ ] **Step 1: Tulis tes `shared/arrival.test.ts`:**
  - `stripCountryCode`: `'U-PoE-EU'`→`'U-PoE'`, `'POE-24-12W(EU)'`→`'POE-24-12W'`, `'POE-24-12W-G EU'`→`'POE-24-12W-G'`, `'USW-Pro-Max-16-eu'`→`'USW-Pro-Max-16'`, `'U-PoE+-EU'`→`'U-PoE+'`, `'U7-PRO-XG-B'` tetap, `'RD-5G30-LW'` tetap, `'AF-5G30-S45'` tetap, `'EU'` tetap, `'X  EU'` (spasi ganda)→`'X'`.
  - `skuKeyOf('U-PoE+-EU') !== skuKeyOf('U-PoE-EU')` dan `skuKeyOf('U-PoE-EU') === skuKeyOf('u-poe')`.
  - `arrivalMismatchMessage('BP26060403945','U7-Pro-XG',{itemName:'RD-5G30-LW',entryNumber:'BM/UNF/2612-0003',cartonId:'CZ2607901218'})` sama persis dengan kalimat di Global Constraints.
  - `arrivalEntryNumber('UNF', new Date('2026-12-18T05:00:00Z'), 3)` = `'BM/UNF/2612-0003'`.
  Jalankan tesnya; harapan: FAIL (modul belum ada).
- [ ] **Step 2: Implementasi `shared/arrival.ts`** sesuai signature di atas. Pembuangan kode negara: satu regex berjangkar akhir string atas `COUNTRY_CODES` (pemisah `[-\s]+` atau `\(KODE\)`), bukan perulangan; tanpa API runtime/DOM (aturan `shared/`).
- [ ] **Step 3: Tambah kontrak** DTO dan semua ID rute di atas ke `shared/contract.ts` (`ApiContract`) dan `shared/api.ts` (`API_ROUTES`: `ifMatch`/`etag` pada `arrivals.update`, `create` tidak dipakai; `status: 200` pada rute POST non-pembuatan), kategori audit `arrival` di `shared/audit.ts`. Tambah contoh di `EXAMPLES` (`shared/api.test.ts`).
- [ ] **Step 4: Jalankan** `bun run api:snapshot` lalu `bun run --cwd shared test` dan `bun run qc check:fast`; harapan: PASS (rute belum terdaftar di server membuat typecheck server gagal, itu diselesaikan Task 3-5: pakai `RouteTable` parsial untuk sementara dengan menaruh stub di Task 3, jangan menonaktifkan penjaga).
- [ ] **Step 5: Commit** `feat(arrival): logika murni dan kontrak API Barang Masuk`

### Task 3: Resolver SKU, saran, dan pemetaan

**Files:**
- Create: `server/src/modules/arrival/resolve.ts`, `server/src/modules/arrival/access.ts`, `server/src/modules/arrival/map.ts`, `server/src/modules/arrival/validate.ts`
- Test: `server/src/modules/arrival/resolve.test.ts`, `server/src/modules/arrival/map.test.ts`

**Interfaces:**
- Consumes: `skuKeyOf`, `ArrivalSkuCheckDto` (Task 2); pola izin `server/src/modules/serialwh/access.ts`.
- Produces:
  - `access.ts`: `arrivalBuIds(user: UserContext, level: 'view'|'edit'): string[]`, `canArrival(user, buId, level): boolean`, `assertArrivalBu(user, buId, level, message?): void` (di luar hak = `NOT_FOUND`).
  - `resolve.ts`: `resolveSkus(env: Env, input: { brandId: string; buId: string; skus: readonly string[] }): Promise<ArrivalSkuCheckDto[]>` urut sama dengan masukan, SKU duplikat setelah dibersihkan digabung (`key` unik di hasil). Urutan penentuan: (1) `arrival_sku_map` Brand itu → `mapped`; (2) kunci `model` Item hidup milik Brand dan BU itu (`items.key`/kolom kunci tipe; lihat `item/repo.ts`) → `match` bila teks `model` sama persis dengan SKU bersih, `warn` bila beda penulisan; kunci alias (`item_alias_keys`) → `match`; (3) `missing` dengan `suggestions` maks. 5 (kunci tanpa pemisah berawalan sama, atau `editDistance` kecil dari `shared/suggest.ts`). Item terhapus tak pernah dicocokkan; Item nonaktif dihitung.
  - `map.ts`: `mapSku(env, user, input: {brandId, sku, itemId}): Promise<ArrivalSkuCheckDto>` (butuh `arrival: edit` pada sedikitnya satu BU Item; Item harus hidup dan milik `brandId`; `INSERT ... ON DUPLICATE KEY UPDATE`), `unmapSku(env, user, input: {brandId, sku}): Promise<void>` (idempoten).

- [ ] **Step 1: Tulis tes `resolve.test.ts`** (MariaDB tes via `createTestEnv`): brand `Ubiquiti`, BU `UNF`, Item `USW PRO MAX 16`, Item `LBE-5AC-Gen2`, Item `U-PoE`, Item terhapus `OLD-1`. Assert: `resolveSkus(..., ['LBE-5AC-Gen2-EU'])` → `status 'match'`, `itemName 'LBE-5AC-Gen2'`; `['USW-Pro-Max-16-EU']` → `'warn'` dengan `itemName 'USW PRO MAX 16'`; `['U-PoE+-EU']` → `'missing'` dengan saran memuat `'U-PoE'`; `['OLD-1']` → `'missing'`; setelah `mapSku` `U-PoE+` → `U-PoE`, hasil `'mapped'`; Item milik Brand lain tidak dicocokkan.
- [ ] **Step 2: Tulis tes `map.test.ts`:** `mapSku` ke Item brand lain → `VALIDATION`; ke Item terhapus → `VALIDATION`; pengguna tanpa `arrival: edit` → `FORBIDDEN`/`NOT_FOUND` sesuai pola modul; `unmapSku` dua kali tidak melempar.
- [ ] **Step 3: Implementasi** `access.ts`, `resolve.ts`, `map.ts`, `validate.ts` (validator `checkSkus`/`mapSku`/`unmapSku`: `skus` maks. 500 per permintaan, tiap SKU 1..`skuMax`).
- [ ] **Step 4: Jalankan** `bun run --cwd server test src/modules/arrival`; harapan: PASS.
- [ ] **Step 5: Commit** `feat(arrival): resolver SKU, saran tipe mirip, dan pemetaan per Brand`

### Task 4: Protokol impor bertahap

**Files:**
- Create: `server/src/modules/arrival/number.ts`, `server/src/modules/arrival/import.ts`, `server/src/modules/arrival/sweep.ts`
- Modify: `server/src/jobs/runner.ts` (`schedulerTick` memanggil `sweepDraftArrivals`)
- Test: `server/src/modules/arrival/import.test.ts`, `server/src/modules/arrival/sweep.test.ts`

**Interfaces:**
- Consumes: `resolveSkus`, `assertArrivalBu` (Task 3), `arrivalEntryNumber` (Task 2), `normalizeSerial` (`shared/serials.ts`).
- Produces: `importStart(env, user, input): Promise<{ entryId: string }>` (idempoten lewat `clientId` = `import_client_id`; hak `arrival: edit` pada `buId`; Brand dan BU harus hidup), `importRows(env, user, entryId, input): Promise<{ accepted: number; duplicates: number; invalid: number }>`, `importFinish(env, user, entryId, input: { rowCount: number }): Promise<ArrivalDto>`, `sweepDraftArrivals(env): Promise<number>` (hapus permanen entry `draft` berumur > 24 jam beserta baris dan kembalikan jumlahnya). Nomor entry dipesan saat `finish` lewat penghitung CAS `counters` kunci `arr:<kode BU>:<YYMM>` (pola `serialwh/number.ts`).

- [ ] **Step 1: Tulis tes `import.test.ts`:**
  - Alur normal: start → dua potongan → finish; assert entry `status 'active'`, `number` berformat `BM/UNF/YYMM-0001`, `row_count` sesuai, nomor kedua entry di bulan sama = `...-0002`.
  - Normalisasi: baris `{serial:'a8:9c:6c:44:85:fc', sku:'LBE-5AC-Gen2-EU'}` tersimpan `serial 'A89C6C4485FC'`, `sku 'LBE-5AC-Gen2'`.
  - `serial2` menghasilkan dua baris dengan SKU/karton sama.
  - Serial ganda dalam entry (juga lintas potongan) → `duplicates` bertambah, baris pertama dipakai.
  - Serial tak sah (kosong/karakter kontrol/terlalu panjang) → `invalid`.
  - Kirim ulang potongan yang sama (`chunkIndex` sama) → tidak menggandakan baris (hasil sama, `accepted` sama).
  - SKU `missing` pada potongan mana pun → `VALIDATION` pada field `rows` yang menyebut SKU bersihnya, tanpa baris tersimpan dari potongan itu.
  - `finish` dengan `rowCount` ≠ jumlah baris tersimpan → `CONFLICT`; `finish` dua kali → mengembalikan entry yang sama tanpa menaikkan nomor.
  - Entry `draft` tidak muncul di `findArrivalMismatches` (diuji Task 6) dan `importRows` ke entry milik pengguna lain / BU di luar hak → `NOT_FOUND`.
  - Entri 5.000 baris (dua belas potongan 500) selesai < 30 dtk (batas waktu tes).
- [ ] **Step 2: Tulis tes `sweep.test.ts`:** entry `draft` berumur 25 jam dihapus beserta barisnya; entry `draft` 1 jam dan entry `active` tidak.
- [ ] **Step 3: Implementasi** `number.ts`, `import.ts` (penyisipan per potongan dalam satu `batch()`, `seq` melanjutkan dari jumlah baris tersimpan; idempotensi: tiap baris menyimpan `chunk_index`, sehingga baris yang `(entry_id, serial)`-nya sudah ada dengan `chunk_index` SAMA dihitung `accepted` tanpa ditulis ulang (kiriman ulang), sedangkan `chunk_index` berbeda dihitung `duplicates`), `sweep.ts`, dan pasang sapuan di `schedulerTick`.
- [ ] **Step 4: Jalankan** `bun run --cwd server test src/modules/arrival`; harapan: PASS.
- [ ] **Step 5: Commit** `feat(arrival): protokol impor bertahap dan sapuan draf`

### Task 5: Baca, ubah, hapus, dan rute REST

**Files:**
- Create: `server/src/modules/arrival/service.ts`, `server/src/modules/arrival/repo.ts`, `server/src/modules/arrival/audit.ts`, `server/src/modules/arrival/routes.ts`, `server/src/modules/arrival/rest.test.ts`
- Modify: `server/src/routes.ts` (`realRoutes()`), `server/src/modules/activity/service.ts` (gerbang baca kind `arrival`), `server/src/http/body.test.ts` (`WORST`)
- Test: `server/src/modules/arrival/service.test.ts`

**Interfaces:**
- Consumes: semua dari Task 2-4.
- Produces: `arrivalRoutes(): Pick<RouteTable, ArrivalMethod>` untuk 13 ID di Task 2. `listArrivals(env, user, input)`, `getArrival(env, user, id)`, `listArrivalRows(env, user, id, input)`, `updateArrival(env, user, id, input, expectedUpdatedAt)`, `removeArrival`, `restoreArrival`. `ArrivalRowDto.serialId` = id serial hidup bernomor sama yang boleh dibaca pengguna (pakai `readableSerialSql`/`canReadSerial` dari modul serial), selain itu `null`.

- [ ] **Step 1: Tulis tes `service.test.ts`:**
  - `listArrivals` hanya memuat entry `active` pada BU yang boleh dibaca; BU lain tak tampil; `status:'deleted'` hanya bagi pemegang `edit`.
  - `getArrival.groups` urut menurut `itemName` dan memuat `count` dan `recordedCount` (jumlah baris yang punya serial tercatat).
  - `listArrivalRows` dengan `itemId` + kursor memberi halaman stabil; `q` mencocokkan serial atau karton.
  - `ArrivalRowDto.serialId` terisi untuk serial tercatat di BU yang boleh dibaca, `null` untuk BU yang tidak.
  - `updateArrival` dengan `updatedAt` usang → 412 (`staleError`); Brand/BU tidak dapat diubah (field tak ada di input).
  - `removeArrival` lalu `restoreArrival`; menghapus entry terbaru mengembalikan rujukan (asersi gerbang di Task 6).
  - Audit `arrival.import`, `arrival.update`, `arrival.delete`, `arrival.restore` tertulis dan terbaca lewat `activity.list` kind `arrival`.
- [ ] **Step 2: Tulis `rest.test.ts`** lewat `restClient`/`restCall` untuk satu rute tiap kelompok (list, get, rows, importStart, checkSkus) termasuk `FORBIDDEN` tanpa izin; tambah muatan terburuk `arrivals.importRows` (500 baris ber-SKU/karton panjang) ke `WORST` di `body.test.ts` dan pastikan < 2 MB.
- [ ] **Step 3: Implementasi** repo, service, audit, routes (izin rute `{ module: 'arrival', level: 'view'|'edit' }` global; pembatasan BU di handler seperti `serialwh`), daftarkan di `server/src/routes.ts`.
- [ ] **Step 4: Jalankan** `bun run --cwd server test src/modules/arrival src/routes.test.ts src/http/body.test.ts` dan `bun run api:snapshot --check`; harapan: PASS.
- [ ] **Step 5: Commit** `feat(arrival): daftar, detail, ubah, hapus, dan rute REST Barang Masuk`

### Task 6: Gerbang tipe di tiga jalur tulis serial

**Files:**
- Create: `server/src/modules/arrival/gate.ts`
- Modify: `server/src/modules/serial/service.ts` (`createSerialOnce` + `SerialLookupMemo`), `server/src/modules/serial/report.ts` (`reportNewSerial`), `server/src/modules/serialwh/submit.ts` (jalur serial per potongan)
- Test: `server/src/modules/arrival/gate.test.ts`, `server/src/modules/serial/arrival-gate.test.ts`, `server/src/modules/serialwh/arrival-gate.test.ts`

**Interfaces:**
- Consumes: `arrivalMismatchMessage`, `ArrivalMismatch` (Task 2).
- Produces: `findArrivalMismatches(db: Preparer, checks: readonly { serial: string; itemId: string }[]): Promise<Map<string, ArrivalMismatch>>` (kunci peta = serial ternormalisasi; hanya serial yang rujukannya berbeda Item; masukan dipecah per 500 serial; hanya entry `status 'active'` dan `liveWhere`; rujukan terbaru menurut Global Constraints). Wiring: di `createSerialOnce` panggil SETELAH pemeriksaan kiriman ulang (`findSerialByClientId`, supaya kiriman ulang tak ditolak) dan SEBELUM `recheckExistingSerial`, untuk `row.serial` dan `row.serial2`; ditolak = `failRow(row, arrivalMismatchMessage(...))`. `reportNewSerial`: `validationError('itemId', pesan)`. `serialwh submit`: serial yang salah tipe masuk daftar dilewati dengan alasan yang sama persis dengan pesan di atas (lihat bagaimana `SKIP_REASONS.otherType` sampai ke klien; perluas tipe alasan menjadi string bila perlu) dan tidak membatalkan potongan.

- [ ] **Step 1: Tulis `gate.test.ts`:** (a) serial tak ada di entry mana pun → peta kosong; (b) tipe sama → kosong; (c) tipe beda → `{itemName:'RD-5G30-LW', entryNumber:'BM/UNF/2612-0003', cartonId:'CZ2607901218'}`; (d) dua entry bertipe berbeda: yang `arrived_on` lebih baru menang; (e) entry terbaru dihapus → rujukan kembali ke entry lama; (f) entry `draft` diabaikan; (g) 1.200 serial sekaligus memberi hasil benar tanpa melewati batas parameter.
- [ ] **Step 2: Tulis tes jalur serial** (`arrival-gate.test.ts`) lewat `serials.saveBatch`: baris baru bertipe salah → `result 'invalid'` dengan pesan persis; serial di luar entry → tersimpan; serial pair dengan nomor 2 di entry bertipe lain → `invalid`; nomor 2 diketik di kolom nomor 1 → `invalid`; Cek ulang pada serial yang sudah tercatat tetapi Item baris ≠ rujukan → `invalid`; kiriman ulang `clientId` yang sudah tersimpan tetap `idempotent`; pencatat tanpa izin `arrival` tetap ditolak dan pesannya tidak memuat apa pun selain tiga data di Global Constraints. Tes `serials.reportNew`: `VALIDATION` pada `itemId`.
- [ ] **Step 3: Tulis tes Gudang** (`serialwh/arrival-gate.test.ts`): serial salah tipe dilewati dengan alasan persis, serial lain di potongan yang sama tetap tersimpan.
- [ ] **Step 4: Implementasi** `gate.ts` dan sambungkan ketiga jalur; tambah metode memo bila perlu agar satu baris tidak memicu dua kueri.
- [ ] **Step 5: Jalankan** `bun run --cwd server test src/modules/arrival src/modules/serial src/modules/serialwh`; harapan: PASS (tes serial/WH lama tetap hijau).
- [ ] **Step 6: Commit** `feat(arrival): gerbang tipe pada Catat Serial, Lapor Rusak, dan Catat Serial Gudang`

### Task 7: Keterangan "Kedatangan" di detail serial

**Files:**
- Modify: `server/src/modules/serial/service.ts` (`loadSerialDto`/`toDto` mengisi `arrival`), `server/src/modules/arrival/repo.ts` (kueri `latestArrivalOfSerial`)
- Test: `server/src/modules/serial/arrival-dto.test.ts`

**Interfaces:**
- Consumes: `SerialArrivalDto` (Task 2). Produces: `serials.get` mengembalikan `arrival` (entry terbaru yang memuat serial itu, nomor 1 atau 2; `canOpen` = pengguna punya `arrival: view` pada BU entry; `others` = entry lain, terbaru dulu, maks. 10). Tanpa entry = `arrival: null`.

- [ ] **Step 1: Tulis tes:** serial di satu entry → `arrival.number`, `cartonId`, `sku`, `poNumber`, `brandName`, `buLabel` (format `formatBuLabel`) terisi dan `others: []`; serial di dua entry → yang terbaru tampil dan yang lama di `others`; pengguna tanpa `arrival: view` → `canOpen false` tetapi data ringkas tetap ada; serial di nol entry → `null`; nomor ke-2 serial pair menemukan entry yang sama.
- [ ] **Step 2: Implementasi** kueri dan pengisian DTO; jalankan `bun run --cwd server test src/modules/serial`; harapan: PASS.
- [ ] **Step 3: Commit** `feat(arrival): keterangan kedatangan pada detail serial`

### Task 8: Kerangka web, menu, dan halaman Daftar

**Files:**
- Create: `web/src/modules/arrival/queries.ts`, `web/src/modules/arrival/keys.ts`, `web/src/modules/arrival/lib/link-access.ts` (atau tambah di `web/src/lib/link-access.ts`: `arrivalLinkAccess`), `web/src/modules/arrival/components/arrivals-table.tsx`, `web/src/routes/_app/serial/barang-masuk/index.tsx`
- Modify: `web/src/app/navigation.ts` (butir "Barang Masuk" di grup Serial Number, `permission: { module: 'arrival', level: 'view' }`, `alsoActiveOn` untuk `/serial/barang-masuk/*`, dan tambah `/serial/barang-masuk` ke `excludes` butir "Daftar"), `web/src/app/module-links.ts`, `web/src/app/route-meta-coverage.test.ts` (`ROUTE_KINDS`), `web/src/modules/guide/catalog/module-coverage.test.ts` (`MODULES_WITHOUT_GUIDE_YET`), `web/src/modules/activity/activity-wiring.test.ts`, `web/src/lib/filter-limits.test.ts` (daftar berkas filter jamak)
- Test: `web/src/modules/arrival/components/arrivals-table.test.tsx`, `web/src/routes/_app/serial/barang-masuk/-index.test.tsx`

**Interfaces:**
- Produces: `arrivalsQueryOptions(filter)`, `arrivalQueryOptions(id)`, `arrivalRowsQueryOptions(id, filter)` (infinite), `useRemoveArrival`, `useRestoreArrival`; route `/serial/barang-masuk` (search param jamak `brandIds`, `buIds`, `q`, `status`); kunci cache `['arrival', ...]` (tidak masuk `query-persist`).

- [ ] **Step 1: Tulis tes** tabel dan halaman: kolom `No Entry` (tautan ke `/serial/barang-masuk/$entryId`), `Tanggal`, `No PO` (`—` bila kosong), `Brand`, `BU` (`formatBuLabel`), `Serial`, `Tipe`, `Dibuat oleh`; klik baris membuka detail (`rowTo`); tombol "Impor Barang Masuk" hanya bagi `arrival: edit` (di ponsel `createAction` = FAB); filter Brand/BU memakai `LinkMultiField`, tampilan Terhapus hanya bagi `arrival: edit`; ponsel (< 768 px) merender kartu.
- [ ] **Step 2: Implementasi** query/mutation, tabel `DataTable` + `ListPage` + `FilterBar`, rute tipis dengan `requirePermission(context.queryClient, 'arrival', 'view')` dan `staticData` (`crumb` tidak diperlukan karena butir menu), butir menu, entri `ROUTE_KINDS`.
- [ ] **Step 3: Jalankan** tes web terkait dan `bun run qc check:fast`; harapan: PASS. Jalankan `bun run qc sync` agar `routeTree.gen.ts` terbarui.
- [ ] **Step 4: Commit** `feat(arrival): menu dan halaman daftar Barang Masuk`

### Task 9: Impor, langkah 1: baca file dan pilih kolom

**Files:**
- Modify: `web/package.json` (dependensi `xlsx` dari tarball CDN)
- Create: `web/src/modules/arrival/lib/read-sheet.ts`, `web/src/modules/arrival/lib/column-guess.ts`, `web/src/modules/arrival/components/import-columns-step.tsx`, `web/src/routes/_app/serial/barang-masuk/import.tsx`
- Test: `web/src/modules/arrival/lib/read-sheet.test.ts`, `web/src/modules/arrival/lib/column-guess.test.ts`, `web/src/modules/arrival/components/import-columns-step.test.tsx`

**Interfaces:**
- Produces:
  - `readSheet(file: File): Promise<{ sheetName: string; header: string[]; rows: string[][] }>` (memuat `xlsx` dengan `import()` malas; `.xls`, `.xlsx`, `.csv`; semua sel dipaksa string dan dipangkas spasinya; baris kosong dibuang).
  - `type ColumnRole = 'serial' | 'sku' | 'carton' | 'serial2' | 'ignore'`
  - `guessColumns(header: string[]): ColumnRole[]` (nama kolom mengandung `mac`/`serial`→serial, `sku`/`type`/`model`→sku, `carton`→carton; sisanya `ignore`; peran unik tidak diberikan dua kali)
  - `mappingProblem(roles: ColumnRole[]): string | null` (`null` bila `serial`, `sku`, dan `carton` masing-masing tepat satu).
  - `ImportColumnsStep` props `{ sheet; roles; onRolesChange; onNext }`.

- [ ] **Step 1: Pasang dependensi:** `bun add --cwd web https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`; periksa `web/package.json` dan `bun.lock` berubah hanya untuk `xlsx`.
- [ ] **Step 2: Tulis tes:** `readSheet` membaca fixture kecil `.xlsx` dan `.csv` (dibuat di tes lewat `xlsx` sendiri) dan memberi `header`/`rows` string; `guessColumns(['MAC_ID','SKU_NO','CARTON_ID','CUSTOMER'])` = `['serial','sku','carton','ignore']`; `mappingProblem(['serial','sku','ignore'])` memuat kata "Carton ID"; komponen: pratinjau 5 baris pertama dan menampilkan ringkasan (`N baris`), tombol "Lanjut" nonaktif sampai tiga peran terpilih, peran dipilih lewat `Select` kit (bukan `<select>`).
- [ ] **Step 3: Implementasi** lib dan komponen (pilih berkas lewat `FilePicker`/`FileDropZone`, kolom ponsel sebagai kartu per kolom seperti mockup ponsel), rute `/serial/barang-masuk/import` (`requirePermission(..., 'arrival', 'edit')`) dengan state langkah di komponen induk `ImportPage`.
- [ ] **Step 4: Jalankan** tes web terkait, `bun run qc check:fast`, lalu `bun run build` dan pastikan `verify-dist` lolos (potongan `xlsx` termuat malas dan ≤ 600 KB gzip per potongan; bila lebih, pecah lewat import dinamis terpisah); harapan: PASS.
- [ ] **Step 5: Commit** `feat(arrival): impor langkah 1, baca file dan pilih kolom`

### Task 10: Impor, langkah 2: data entry, pemeriksaan SKU, dan simpan

**Files:**
- Create: `web/src/modules/arrival/components/import-entry-step.tsx`, `web/src/modules/arrival/components/sku-check-table.tsx`, `web/src/modules/arrival/lib/use-sku-check.ts`, `web/src/modules/arrival/lib/rename-item.ts`, `web/src/modules/arrival/lib/run-import.ts`
- Modify: `web/src/modules/item/components/item-form-dialog.tsx` dan `web/src/modules/item/lib/use-item-form-controller.ts` (prop `initialValues?: { brandId: string; model: string; businessUnitIds: string[] }`), `web/src/lib/link-access.ts`
- Test: `web/src/modules/arrival/components/sku-check-table.test.tsx`, `web/src/modules/arrival/lib/run-import.test.ts`, `web/src/modules/arrival/components/import-entry-step.test.tsx`

**Interfaces:**
- Consumes: `arrivals.checkSkus`, `mapSku`, `unmapSku`, `importStart/Rows/Finish` (Task 2); `ColumnRole` (Task 9).
- Produces:
  - `useSkuCheck({ brandId, buId, skus })` → `{ results: ArrivalSkuCheckDto[]; refresh(): void; isLoading }` (satu panggilan `checkSkus`, dipicu ulang setelah petakan/lepas/ganti nama/buat tipe).
  - `renameItemModel(itemId: string, model: string): Promise<void>` (memuat Item lewat query yang ada lalu `items.save` dengan hanya `model` yang berubah; galat versi usang ditampilkan lewat `describeError`).
  - `runImport(input: { header: ImportHeader; rows: ParsedRow[]; onProgress(done: number, total: number): void; signal: AbortSignal }): Promise<ArrivalDto>`; `clientId` dibuat sekali per percobaan dan dipakai ulang saat mengulang; potongan `ARRIVAL_LIMITS.chunkRows`.

- [ ] **Step 1: Tulis tes `sku-check-table.test.tsx`:** status `missing` memunculkan lencana "Belum ada", saran tipe mirip paling atas, tombol "Pilih tipe yang ada" (satu klik pada saran memanggil `mapSku`) dan "Buat tipe" (membuka `ItemFormDialog` terisi Brand, BU, dan tipe = SKU bersih); `warn` menampilkan "Beda penulisan" dan tombol "Samakan nama" yang meminta konfirmasi (teks memuat "seluruh aplikasi") sebelum memanggil `renameItemModel(itemId, sku bersih)`; `mapped` menampilkan "Dipetakan ke {tipe}" dan tombol "Lepas" (memanggil `unmapSku`); tombol aksi nonaktif dengan alasan terlihat bila pengguna tanpa `item: edit` pada semua BU Item; kartu di ponsel.
- [ ] **Step 2: Tulis tes `run-import.test.ts`** (rute dipalsukan): 1.250 baris → tiga potongan 500/500/250 berurutan lalu `finish({ rowCount: 1250 })`; progres dipanggil naik; gagal di potongan kedua lalu coba ulang memakai `clientId` dan `chunkIndex` yang sama; `AbortSignal` menghentikan sebelum potongan berikutnya.
- [ ] **Step 3: Tulis tes `import-entry-step.test.tsx`:** Simpan nonaktif selama masih ada SKU `missing` (alasan "Selesaikan N SKU yang belum ada tipenya"); field wajib bertanda `required`; Brand dan BU memakai `LinkField`; catatan memakai `WysiwygEditor mode="note"`; No PO opsional; berpindah halaman saat impor berjalan atau draf terisi diminta konfirmasi (`useUnsavedChanges`); sukses berpindah ke `/serial/barang-masuk/$entryId` dengan `replace`.
- [ ] **Step 4: Implementasi** komponen, hook, dan `runImport`; perluas `ItemFormDialog` dengan `initialValues` (terkunci untuk Brand dan BU yang diberikan, tipe dapat diubah) tanpa mengubah perilaku pemakai lain (tes `item-form-dialog` lama tetap hijau).
- [ ] **Step 5: Jalankan** tes web terkait dan `bun run qc check:fast`; harapan: PASS.
- [ ] **Step 6: Commit** `feat(arrival): impor langkah 2, pemeriksaan SKU, tombol cepat, dan simpan`

### Task 11: Halaman detail entry dan ubah

**Files:**
- Create: `web/src/modules/arrival/components/arrival-detail-view.tsx`, `web/src/modules/arrival/components/arrival-groups.tsx`, `web/src/modules/arrival/components/arrival-form-dialog.tsx` (ubah tanggal, No PO, catatan), `web/src/routes/_app/serial/barang-masuk/$entryId/index.tsx`
- Test: `web/src/modules/arrival/components/arrival-detail-view.test.tsx`, `web/src/modules/arrival/components/arrival-groups.test.tsx`

**Interfaces:**
- Consumes: `arrivals.get/rows/update/remove/restore`, `activity.list` kind `arrival`.
- Produces: `ArrivalGroups` props `{ entryId: string; groups: ArrivalGroupDto[] }` (akordeon per tipe urut nama; baris dimuat bertahap per tipe lewat `arrivalRowsQueryOptions` dengan "Muat lebih banyak"; kolom Serial (tautan `/serial/$serialId` bila `serialId` terisi, selain itu teks), Carton ID, Pencatatan (`Tercatat`/`Belum dicatat`); kolom pencarian serial/karton).

- [ ] **Step 1: Tulis tes:** ringkasan menampilkan tanggal, No PO, Brand, BU, jumlah serial/tipe/karton dan catatan terender; grup tampil terurut `AF-5G30-S45` sebelum `LBE-M5-23`; membuka grup memuat baris dan tautan hanya pada baris ber-`serialId`; "Muat lebih banyak" menambah baris; pencarian menyaring; aksi header: Ubah (`primary`), Hapus di "Aksi lainnya" (konfirmasi `ConfirmDeleteDialog`, setelah hapus `useAfterDelete`), Pulihkan pada entry terhapus; panel samping `ViewMeta` + `ActivityLog kind="arrival"`; pembaca tanpa `edit` tidak melihat Ubah/Hapus; entry terhapus menampilkan `DeletedBanner`.
- [ ] **Step 2: Implementasi** komponen, rute `$entryId`, dialog ubah (konflik 412 menampilkan pesan kit untuk data basi), daftarkan View di `activity-wiring.test.ts` bila penjaganya meminta.
- [ ] **Step 3: Jalankan** tes web terkait dan `bun run qc check:fast`; harapan: PASS.
- [ ] **Step 4: Commit** `feat(arrival): halaman detail entry dan ubah kepala entry`

### Task 12: Bagian "Kedatangan" di detail serial dan tampilan penolakan

**Files:**
- Create: `web/src/modules/serial/components/arrival-section.tsx`
- Modify: `web/src/modules/serial/components/serial-detail-page.tsx`
- Test: `web/src/modules/serial/components/arrival-section.test.tsx`, tambahan di `serial-detail-page.test.tsx`, tambahan di tes Catat Serial yang memeriksa pesan baris `invalid`

**Interfaces:**
- Consumes: `SerialDto.arrival` (Task 7).

- [ ] **Step 1: Tulis tes:** `arrival` terisi → kartu "Kedatangan" berisi nomor entry (tautan hanya bila `canOpen`, selain itu teks), tanggal, No PO, Brand, BU, Carton ID, SKU, dan lencana "Sesuai kedatangan"; `others` tampil sebagai baris lipat "Juga tercatat di N entry lebih lama"; `arrival: null` → kartu tidak dirender; kartu satu kolom di ponsel. Tambah tes bahwa pesan penolakan gerbang pada baris `invalid` di Catat Serial tampil utuh (tidak terpotong) dan baris ditandai `destructive`, dan pada Catat Serial Gudang alasan lewati tampil.
- [ ] **Step 2: Implementasi** `ArrivalSection` dan pasang di halaman detail serial; sesuaikan komponen baris Catat Serial/Gudang hanya bila pesan terpotong atau tak tampil.
- [ ] **Step 3: Jalankan** tes web serial + `bun run qc check:fast`; harapan: PASS.
- [ ] **Step 4: Commit** `feat(arrival): kartu Kedatangan pada detail serial`

### Task 13: Dokumen, changelog, dan verifikasi akhir

**Files:**
- Modify: `CLAUDE.md` (bullet modul Barang Masuk), `docs/superpowers/specs/2026-12-18-barang-masuk-design.md` (selaraskan 5.2 langkah 4: pemeriksaan SKU lewat `arrivals.checkSkus`; status menjadi "disetujui"), `docs/e2e-checklist.md` (bagian Barang Masuk: impor `.xls`/`.xlsx`/`.csv`, peringatan/ error/ dipetakan, gerbang tiga jalur, kartu Kedatangan, ponsel), `docs/adding-a-module.md` bila ada daftar modul ber-BU
- Create: `server/changelog.d/20261218-barang-masuk.md`, `desktop/changelog.d/20261218-barang-masuk.md` (baris `feat(arrival): ...` maks. 200 karakter)

- [ ] **Step 1: Perbarui dokumen** sesuai daftar di atas; catat keputusan pemilik 2026-12-18 yang belum ada di CLAUDE.md (kode negara, pemetaan B, gerbang tiga jalur, tanpa batas baris).
- [ ] **Step 2: Fragmen changelog:** buat kedua fragmen BARU dan jalankan `bun run changelog validate server` dan `bun run changelog validate desktop`; harapan: lolos dan keduanya muncul sebagai berkas baru di `git status`.
- [ ] **Step 3: Verifikasi:** `bun run check` (butuh MariaDB tes hidup) dan `bun run build`; harapan: hijau. Jalankan ulang `bun run api:snapshot --check`.
- [ ] **Step 4: Commit** `docs(arrival): dokumen, checklist uji, dan changelog Barang Masuk`
- [ ] **Step 5: Review akhir (di luar tugas implementer):** code review + security review (skill `security-audit`) atas diff cabang, fokus pada otorisasi BU, validasi input impor, pengungkapan lintas BU lewat pesan gerbang dan `SerialArrivalDto`, mass assignment pada `arrivals.update/importStart`, dan race pada `importFinish`/nomor entry, sesuai aturan delegasi di CLAUDE.md global.
