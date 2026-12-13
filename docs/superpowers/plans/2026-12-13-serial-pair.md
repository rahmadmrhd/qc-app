# Serial Pair (P1 Catat Serial QC + P2 Keluar Gudang) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Satu unit Serial Number dapat memiliki dua nomor serial (tipe yang dijual berpasangan) dalam satu catatan, di Catat Serial QC, dialog kamera, Lapor Rusak, daftar/detail, dan Keluar Gudang.

**Architecture:** Tabel anak `serial_numbers (serial_id, slot, serial, deleted_at, deleted_by)` memuat SEMUA nomor unit dengan satu indeks unik `(serial, deleted_at)`; `serials.serial` tetap cermin slot 1 sehingga kode lama tetap berlaku. `items.serial_count` (1|2) menentukan tipe pair. Semua pencarian nomor lewat satu fungsi `loadSerialRowByNumber`. Pemecah teks tempelan murni baru (`splitSerialPairInput`) dipakai semua kolom scan. UI: kolom Serial tetap satu; Catat Serial menampilkan dua field berjejer, Keluar Gudang dua serial bertumpuk.

**Tech Stack:** Bun + Hono + MariaDB (`server/`), React + TanStack (`web/`), kontrak murni (`shared/`), Electron (`desktop/`), tes `bun:test` dan vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-tipe-serupa-serial-pair-aturan-stiker-design.md` (Bagian 3, 4, "Keputusan perancang"). Mockup: `mockup-serial-pair.html` (disetujui pemilik 2026-12-13). Baca juga `CLAUDE.md` akar (bagian Serial Number, Keluar Gudang, soft delete, aturan frontend, kebijakan versi API, changelog).

## Global Constraints

- Cabang kerja dibuat dari `origin/dev` TERBARU setelah PR Bagian 1 dan 2 (kunci tipe, aturan stiker) ter-merge, atau dari cabang `feat/aturan-stiker-per-tipe` bila belum; `shared/items.ts` dan `sticker_types` disentuh cabang itu, jangan diubah di sini.
- Migrasi baru lewat `bun run qc make:migration <nama>` (nama berstempel waktu), expand-only, idempoten, tanpa `PREPARE`/`SET @var`; DDL non-transaksional.
- Kolom SQL baru `NOT NULL DEFAULT` dengan `deleted_at VARCHAR(30) NOT NULL DEFAULT ''` dan `deleted_by VARCHAR(254) NOT NULL DEFAULT ''` untuk tabel ber-soft-delete; daftarkan di `SOFT_DELETE_TABLES` (`server/src/core/soft-delete.ts`); semua `FROM`/`JOIN` tabel itu memakai `liveWhere` (dijaga `soft-delete-guard.test.ts`).
- ID baris = `newId()` (ULID); jangan `crypto.randomUUID()` untuk kolom `id`.
- DTO dan input kontrak hanya ditambah secara aditif (opsional); tidak ada id rute `@2`. Perbarui potret: `bun run api:snapshot`.
- Teks UI Indonesia santai; istilah "Serial Number" lengkap pada judul; label BU lewat `formatBuLabel`; field relasi `LinkField`; jangan `<select>`; lampiran lewat `FileDialog`.
- Batas bawaan: `items.serial_count` hanya 1 atau 2; nomor kedua TIDAK boleh sama dengan nomor pertama; tiap nomor unik se-sistem pada catatan hidup.
- Satu fungsi pencarian nomor di server: `loadSerialRowByNumber(db, serial)`; `loadSerialRowBySerial` dihapus (semua pemanggil diganti).
- Stok stiker dipotong SEKALI per unit (bukan per nomor).
- Fragmen changelog BARU di `server/changelog.d/` DAN `desktop/changelog.d/` (`20261213-serial-pair.md`, format `feat(serial): ...` maks. 200 karakter per butir); validasi `bun run changelog validate server|desktop`.
- Tes server terarah (per berkas/folder), butuh MariaDB tes (tunnel `127.0.0.1:33063`); jangan jalankan seluruh suite, jangan mematikan server dev pengguna, jangan `db:seed`.
- Pesan komit gaya `tipe(area): ringkasan`, diakhiri `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

Masukan atau kondisi yang tidak ditebak spek tetapi paling mungkin menggigit; tiap baris punya tes di tugas pemiliknya.

1. Tempelan Excel tak rapi: baris `A<TAB>B<TAB>C` (tiga sel), tab di ujung baris, CRLF, baris kosong di tengah, sel kosong di tengah (`A<TAB><TAB>B`), sel bertanda kutip. Harapan: baris bermasalah ditolak utuh dan dilaporkan; baris sah tetap masuk (Tugas 1).
2. SN 1 dan SN 2 sama, atau berbeda hanya format MAC (`AA:BB:..` lawan `AABB..`). Harapan: ditolak sebagai sama setelah normalisasi (Tugas 1, 3).
3. Dua penyimpanan serentak dengan nomor yang sama (satu sebagai SN 1 unit A, satu sebagai SN 2 unit B). Harapan: tepat satu berhasil, yang lain `duplicate`/`CONFLICT` tanpa unit setengah jadi (Tugas 3).
4. Pulihkan unit terhapus saat salah satu nomornya kini dipakai unit hidup lain. Harapan: `CONFLICT` generik, unit tetap terhapus (Tugas 2).
5. Klien lama (tab web lama atau Country Lock desktop) mengirim baris item pair tanpa `serial2`. Harapan: baris ditolak jelas ("Item ini berpasangan: isi serial ke-2"), bukan tersimpan sebagai unit satu nomor; draf desktop tetap terbaca (Tugas 3, 7).

---

### Task 1: Kontrak dan fungsi murni pair (shared)

Model: Sonnet.

**Files:**
- Modify: `shared/serials.ts` (+ `shared/serials.test.ts`), `shared/contract.ts`, `shared/serial-file.ts` (+ tesnya), `shared/serial-public.ts`

**Interfaces:**
- Produces (`shared/serials.ts`):
  - `export const SERIAL_PER_UNIT_MAX = 2;`
  - `export type SerialPairMode = 'pairwise' | 'columns';`
  - `export interface PairUnit { serial: string; serial2?: string; explicit: boolean }` (`explicit` = berasal dari baris dua sel).
  - `export interface PairSplitResult { units: PairUnit[]; duplicates: number; rejected: { line: string; reason: 'too_many_cells' | 'same_serial' | 'invalid' }[]; warnings: ('two_columns_not_pair')[]; truncated: boolean }`
  - `export function splitSerialPairInput(text: string, serialCount: 1 | 2, max?: number): PairSplitResult`
  - `export function serialsOf(unit: { serial: string; serial2?: string | null }): string[]` (nomor tak kosong, urut slot).
  - `export function nextPairSlot(rows: readonly { serial: string; serial2?: string }[], mode: SerialPairMode, columnPhase: 1 | 2): { row: number; slot: 1 | 2 } | null` (slot kosong berikutnya menurut mode; `null` bila semua lengkap dan perlu baris baru).
- Produces (`shared/contract.ts`), semua opsional/aditif: `ItemDto.serialCount`, `SaveItemInput.serialCount?: 1 | 2`, `SerialRowInput.serial2?: string`, `SerialSummaryDto.serial2?: string`, `SerialExistingDto.serials: string[]`, update input `serial2?`; `SerialPublicReportDto` memuat `serial2?`.
- `.qcsn` (`shared/serial-file.ts`): baris menerima `serial2?` opsional; versi berkas tetap 1; berkas lama tetap terbaca.

- [ ] **Step 1: Tes `splitSerialPairInput`** (`shared/serials.test.ts`): `'V25102109790\tV25102109791\r\nV25102109792\tV25102109793'` dengan `serialCount 2` menghasilkan dua `units` `explicit:true` berurutan; `'A\tB\tC'` = `rejected[0].reason 'too_many_cells'` dan tak ada unit; `'A\tA'` = `same_serial`; `'AA:BB:CC:DD:EE:FF\tAABBCCDDEEFF'` = `same_serial`; `'A\t'` dan `'A'` = satu unit `explicit:false`; tab ujung dan baris kosong diabaikan; sel kosong di tengah (`A\t\tB`) = `invalid`; `serialCount 1` dengan `'A\tB'` = dua unit `explicit:false` tanpa `serial2` plus `warnings ['two_columns_not_pair']`; duplikat antar baris dihitung `duplicates` dan seluruh baris pasangan dibuang bila salah satu nomornya duplikat; `max` memotong dan `truncated:true`.
- [ ] **Step 2: Tes `nextPairSlot`**: `pairwise` mengisi (row0,1)(row0,2)(row1,1)...; `columns` fase 1 hanya slot 1 semua baris, fase 2 slot 2 dari baris pertama; semua lengkap = `null`.
- [ ] **Step 3: Jalankan** `bun test shared/serials.test.ts` → gagal (fungsi belum ada).
- [ ] **Step 4: Implementasi** fungsi di atas; pemecahan sel hanya per TAB (bukan spasi atau koma); setiap sel dinormalisasi `normalizeSerial` dan divalidasi `serialProblem`; `splitSerialInput` lama TIDAK berubah.
- [ ] **Step 5: Kontrak dan `.qcsn`**: tambah field aditif di `shared/contract.ts`, `shared/serial-file.ts` (parser menolak `serial2` yang sama dengan `serial`), `shared/serial-public.ts`; tes `shared/serial-file.test.ts` untuk berkas dengan dan tanpa `serial2`.
- [ ] **Step 6: Jalankan** `bun test shared/serials.test.ts shared/serial-file.test.ts` dan typecheck → hijau. **Komit** `feat(shared): kontrak dan pemecah tempelan serial pair`.

---

### Task 2: Skema, backfill, dan data Item

Model: Sonnet.

**Files:**
- Create: migrasi `bun run qc make:migration serial_pair` (SQL), `server/src/modules/serial/numbers.ts` (+ `numbers.test.ts`)
- Modify: `server/src/modules/serial/repo.ts` (`loadSerialRowByNumber`), `server/src/core/soft-delete.ts` (`SOFT_DELETE_TABLES`), `server/src/modules/serial/soft-delete.ts`, `server/src/modules/serial/bu-history.ts` (pola `ensure...`), `server/src/server.ts` (panggil backfill), modul item (`server/src/modules/item/{repo,service,validate}.ts`, tesnya), `web/src/modules/item/components/item-form.tsx` (+ schema/controller)

**Interfaces:**
- Produces: tabel `serial_numbers (serial_id VARCHAR(26), slot TINYINT, serial VARCHAR(64), deleted_at, deleted_by, PRIMARY KEY (serial_id, slot))`; kolom `items.serial_count TINYINT NOT NULL DEFAULT 1`.
- Produces: `export async function ensureSerialNumbersIndex(db: Db): Promise<'created' | 'exists' | 'duplicates'>` dan `export async function backfillSerialNumbers(db: Db): Promise<number>` di `numbers.ts` (idempoten; indeks unik `serial_numbers_live (serial, deleted_at)` dibuat bersyarat seperti `ensureSerialUniqueIndex`, bukan di migrasi).
- Produces: `export async function loadSerialRowByNumber(db: Preparer, serial: string): Promise<SerialRow | null>` di `repo.ts` (mencari lewat `serial_numbers` slot mana pun, hanya yang hidup, urutan `SERIAL_PICK_ORDER_SQL`); `loadSerialRowBySerial` dihapus dan semua pemakai (`recheck-entry.ts`, `report.ts`, tesnya, dst.) diganti.

- [ ] **Step 1: Tes `numbers.test.ts`**: backfill mengisi slot 1 dari `serials.serial` semua catatan (termasuk terhapus, `deleted_at` ikut), idempoten (dua kali = jumlah sama), tidak mengubah `updated_at`; `loadSerialRowByNumber` menemukan serial lewat nomor slot 2; indeks gagal dibuat bila ada ganda dan hasil `'duplicates'`.
- [ ] **Step 2: Tes soft delete/pulihkan** (`server/src/modules/serial/soft-delete.test.ts` atau berkas tesnya): hapus unit menandai baris `serial_numbers` bersama induknya; pulihkan menolak (`CONFLICT` generik, unit tetap terhapus) bila SALAH SATU nomor dipakai unit hidup lain; pulihkan normal bila bebas.
- [ ] **Step 3: Tes Item**: `items.save` menerima `serialCount` 1|2 dan menolak nilai lain; menurunkan 2→1 ditolak `CONFLICT` selama ada unit hidup yang sudah punya dua nomor; `ItemDto.serialCount` terisi (bawaan 1).
- [ ] **Step 4: Jalankan** tes di atas → gagal.
- [ ] **Step 5: Implementasi** migrasi (tabel + kolom, `IF NOT EXISTS`), `numbers.ts`, `loadSerialRowByNumber`, pendaftaran tabel di `SOFT_DELETE_TABLES` dan `softDeleteWithChildren`/`restoreWithChildren`, backfill dipanggil `createServer` setelah migrasi (galat dicatat, start tidak gagal), validasi dan dto item, field "Serial per unit" (`Select` dua opsi: "1 serial" dan "2 serial (pasangan)") di form Item.
- [ ] **Step 6: Jalankan** `bun run --cwd server test src/modules/serial src/modules/item` (terarah), `bun test server/src/core/soft-delete-guard.test.ts`, dan tes web item → hijau. **Komit** `feat(serial): skema serial_numbers dan serial_count item`.

---

### Task 3: Penulisan server (catat, ubah, cek ulang, lapor)

Model: Sonnet.

**Files:**
- Modify: `server/src/modules/serial/{service.ts,validate.ts,new-serial.ts,recheck-entry.ts,report.ts,repo.ts}` dan tes tiap berkas; `server/src/modules/sticker/serial-listener.ts` (hanya verifikasi, tidak berubah bila stok sudah per catatan)

**Interfaces:**
- Consumes: `serialsOf`, `SerialRowInput.serial2`, `loadSerialRowByNumber`, `items.serial_count`.
- Produces: `serials.saveBatch` baris menerima `serial2?`; aturan: item `serial_count 2` pada pencatatan BARU wajib `serial2` ("Item ini berpasangan: isi serial ke-2"), item `serial_count 1` menolak `serial2`; kedua nomor dinormalisasi dan tidak boleh sama; masing-masing tidak boleh dipakai catatan hidup lain (pesan menyebut nomor yang bentrok); hasil `duplicate` bila salah satu nomor sudah ada pada unit yang SAMA atau lain (pesan berbeda); `serials.update/updateBatch` boleh mengisi atau mengganti nomor ke-2, unit berpasangan tidak boleh kembali satu nomor; `serials.reportNew` pada item pair wajib `serial2`; cek ulang lewat nomor mana pun menemukan unit dan TIDAK mewajibkan nomor ke-2; dua nomor dari dua unit berbeda pada satu baris = galat "Dua nomor ini milik unit berbeda". Penyisipan unit menulis `serials` dan semua baris `serial_numbers` dalam SATU `batch()`.

- [ ] **Step 1: Tes** (di tes layanan serial): simpan pair lengkap = satu catatan, dua baris `serial_numbers`, stok stiker terpotong sekali; baris tanpa `serial2` pada item pair = `invalid` dengan pesan di atas; `serial2` sama dengan `serial` (juga beda format MAC) = `invalid`; nomor SN 2 sudah dipakai unit hidup lain = `duplicate` menyebut nomor itu; dua `saveBatch` serentak (`Promise.all`) yang berbagi satu nomor = tepat satu `created`, tanpa unit setengah jadi; kirim ulang dengan `clientId` sama idempoten; `update` mengisi nomor ke-2 pada unit lama satu nomor; `update` menghapus nomor ke-2 ditolak; `recheck` lewat nomor SN 2 menemukan unit; `reportNew` pair tanpa `serial2` ditolak.
- [ ] **Step 2: Jalankan** tes → gagal.
- [ ] **Step 3: Implementasi** di `service.ts`/`new-serial.ts`/`recheck-entry.ts`/`report.ts`/`validate.ts`; pemetaan galat unik `serial_numbers_live` ke `SERIAL_CONFLICTS` (`mapDuplicateError`); kunci unik menjaga serentak.
- [ ] **Step 4: Jalankan** `bun run --cwd server test src/modules/serial` → hijau. **Komit** `feat(serial): simpan, ubah, cek ulang, dan lapor untuk serial pair`.

---

### Task 4: Pembacaan server (daftar, detail, laporan, publik, surel)

Model: Sonnet.

**Files:**
- Modify: `server/src/modules/serial/{service.ts,repo.ts,case-list.ts,alert-job.ts,public-routes.ts,proof/stamp.ts}`, `server/src/modules/notification/serial-proof.ts`, tes terkait

**Interfaces:**
- Consumes: `SerialSummaryDto.serial2`, `SerialExistingDto.serials`.
- Produces: `serials.list` (filter awalan `query` dan tempelan `serials`) mencocokkan nomor MANA PUN; `SerialSummaryDto/SerialDto.serial2` terisi; `lookup`/`lookupMany` mengembalikan `serials: string[]` dan memetakan setiap nomor ke unit yang sama; daftar Laporan, linimasa, surel "Serial Number rusak", halaman publik (`SerialPublicReportDto.serial2`), cap foto bukti ("SN: A / B"), dan notifikasi `serialProofFailed` menampilkan "SN1 / SN2".

- [ ] **Step 1: Tes**: daftar berfilter `serials: 'SN2'` menemukan unit pair; awalan nomor ke-2 menemukan unit; `lookupMany([SN1, SN2])` memetakan keduanya ke satu `id`; surel dan DTO publik memuat kedua nomor dan tetap tanpa stok dan alamat surel; teks cap foto memuat kedua nomor dan tetap muat (ukuran cap tak meluap).
- [ ] **Step 2: Jalankan** tes → gagal. **Step 3: Implementasi**. **Step 4: Jalankan** `bun run --cwd server test src/modules/serial src/modules/notification` dan `bun run api:snapshot` → hijau. **Komit** `feat(serial): tampilkan dan cari serial pair di server`.

---

### Task 5: Draf web, pengisian slot, dan mode scan

Model: Sonnet.

**Files:**
- Modify: `web/src/modules/serial/lib/{draft.ts,draft-store.ts,qcsn.ts,scan-table.ts,camera-payload.ts}`, `web/src/modules/serial/components/serial-scan-input.tsx`, `web/src/modules/serial/queries.ts` (+ tes `lib/*.test.ts`)
- Create: `web/src/modules/serial/lib/pair-mode.ts` (+ tes)

**Interfaces:**
- Consumes: `splitSerialPairInput`, `nextPairSlot`, `SerialPairMode`.
- Produces: `StagingRow.serial2?: string`; `export function addSerialsPair(rows: readonly StagingRow[], text: string, defaults: Defaults, serialCount: 1 | 2, mode: SerialPairMode, columnPhase: 1 | 2, newId: () => string, nowIso: () => string): { rows: StagingRow[]; report: AddReport & { warnings: string[] } }` (baris dua sel = unit lengkap baru; baris satu sel mengisi slot menurut `nextPairSlot`); `export function usePairMode(): { mode: SerialPairMode; setMode(m): void; columnPhase: 1 | 2; startColumn2(): void }` di `pair-mode.ts` (mode disimpan `localStorage` per pengguna, kunci `qc.serial.pairmode:<email>`); hitungan `incompleteCount(rows, serialCount)`; draf lama tanpa `serial2` tetap terbaca (`parseDraftRows`).

- [ ] **Step 1: Tes**: tempelan Excel dua baris menjadi dua baris draf lengkap; scan tunggal berurutan di mode `pairwise` mengisi (r1,s1)(r1,s2)(r2,s1); mode `columns` fase 1 mengisi slot 1 saja, `startColumn2()` lalu mengisi slot 2 dari baris pertama; duplikat terhadap SEMUA nomor di draf (termasuk slot 2) ditolak dan baris pair yang salah satunya duplikat ditolak utuh; `incompleteCount` menghitung baris tanpa `serial2` untuk item pair; draf lama tanpa `serial2` terbaca; ekspor lalu impor `.qcsn` mempertahankan `serial2`; mode tersimpan per pengguna.
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/serial/lib` → gagal. **Step 3: Implementasi.** **Step 4: Jalankan** lagi → hijau. **Komit** `feat(serial): draf dan mode scan serial pair`.

---

### Task 6: Antarmuka web (Catat Serial, kamera, Lapor Rusak, daftar, detail)

Model: Sonnet. Ikuti mockup disetujui dan aturan frontend CLAUDE.md.

**Files:**
- Modify: `web/src/modules/serial/components/{staging-table.tsx,staging-cards.tsx,row-edit-dialog.tsx,bulk-edit-dialog.tsx,record-page.tsx,serial-scan-input.tsx,camera-scan-dialog.tsx,scan-results-table.tsx,strict-scan-dialog.tsx,report-page.tsx,report-form.tsx,edit-serial-dialog.tsx,serial-table.tsx,timeline-section.tsx,case-detail-page.tsx,public-report-page.tsx}`, `web/src/modules/serial/lib/{labels.ts,scan-table.ts,use-load-serial-detail.ts}`, panduan `web/src/modules/guide/catalog/serial.ts` bila target `data-tour` berubah

**Interfaces:**
- Consumes: `addSerialsPair`, `usePairMode`, `SerialSummaryDto.serial2`, `SerialExistingDto.serials`.
- Produces: komponen kecil `PairSerialField` (`web/src/modules/serial/components/pair-serial-field.tsx`; props `{ serial: string; serial2: string; onChange(next): void; readOnly?: boolean; activeSlot?: 1 | 2 }`) yang dipakai tabel, kartu, dialog edit, dan dialog kamera; helper `serialLabel(dto): string` ("SN1 / SN2") di `lib/labels.ts`.

- [ ] **Step 1: Tes komponen (vitest + Testing Library)**: tabel draf item pair menampilkan DUA input di sel Serial dan tidak menambah kolom (jumlah `th` tetap); baris tak lengkap menampilkan "SN ke-2 belum diisi" dan Simpan nonaktif; petunjuk "berikutnya: baris N, SN k" mengikuti mode; pilihan mode (Berpasangan/Per kolom) tampil hanya untuk item pair, tombol "Mulai kolom SN 2" mengganti fase; tempel dua baris Excel di kolom scan menambah dua baris lengkap; dialog kamera biasa: tabel tetap tiga kolom, dua field di sel Serial Number, Simpan menghitung unit; `StrictScanDialog` item pair: langkah "Pasangan serial" (kamera tetap menyala sampai dua slot terisi) lalu "Foto bukti" dengan minimum per pasangan, cap pratinjau memuat kedua serial; `report-form` serial belum tercatat dengan Item pair memunculkan field SN 2 (SN 1 dari scan), SN 2 yang dipakai unit lain memblokir tombol dengan pesan menyebut unit pemiliknya; pencarian Lapor Rusak lewat SN 2 membuka unit; daftar/detail menampilkan "SN1 / SN2"; aksi bulk edit tidak menyentuh nomor.
- [ ] **Step 2: Jalankan** tes komponen → gagal. **Step 3: Implementasi** sesuai mockup (tanpa kolom baru; kartu ponsel menampilkan dua nomor berbaris). **Step 4: Jalankan** `bun run --cwd web test src/modules/serial` dan `bun run --cwd web typecheck`/Biome → hijau. Jalankan tes katalog panduan (`web/src/modules/guide/catalog`) bila `data-tour` disentuh. **Komit** `feat(serial): antarmuka serial pair`.

---

### Task 7: Desktop dan Country Lock

Model: Haiku (perubahan kecil dan mekanis).

**Files:**
- Modify: `web/src/modules/countrylock/lib/injected-row.ts` (+ tes), `desktop/src/main/store/{draft-store,pending-store}.ts` (+ tes), `web/src/modules/countrylock/use-draft-rows.ts` bila perlu

**Interfaces:**
- Consumes: `StagingRow.serial2?`, `incompleteCount`.
- Produces: baris draf dari inject Country Lock untuk item pair berisi `serial2` kosong dan bertanda belum lengkap (Simpan menolaknya sampai diisi); snapshot draf desktop (JSON) tetap terbaca dengan atau tanpa `serial2`.

- [ ] **Step 1: Tes**: `injectedRow` item `serial_count 2` menghasilkan baris tanpa `serial2` yang dihitung `incompleteCount`; draf desktop lama termuat tanpa galat; `serial` pada baris Country Lock tetap terkunci dan `serial2` boleh diisi.
- [ ] **Step 2: Jalankan** `bun run --cwd desktop test` (vitest) dan tes web countrylock → gagal. **Step 3: Implementasi.** **Step 4: Jalankan** lagi → hijau. **Komit** `feat(countrylock): baris inject untuk item pair belum lengkap`.
- Katalog desktop (`server/src/modules/desktop/catalog.ts`) memuat `serialCount` per Tipe (aditif; `shared/desktop-catalog.ts` parser tetap menerima katalog lama); sertakan di komit yang sama dengan tesnya.

---

### Task 8: Keluar Gudang (P2)

Model: Sonnet. Dikerjakan setelah Tugas 1-6 hijau.

**Files:**
- Create: migrasi `bun run qc make:migration wh_serial_pair` (kolom `warehouse_dispatch_serials.serial2 VARCHAR(64) NOT NULL DEFAULT ''`)
- Modify: `server/src/modules/serialwh/{scan.ts,submit.ts,repo.ts,orders.ts,stock.ts,boxes.ts,validate.ts}` (+ tes), `shared/serial-warehouse.ts`, `shared/contract.ts` (aditif), `web/src/modules/serialwh/components/{dispatch-page.tsx,dispatch-table.tsx,dispatch-box-table.tsx,scan-bar.tsx,confirm-dialog.tsx}`, `web/src/modules/serialwh/lib/{scan.ts,submit.ts}`

**Interfaces:**
- Consumes: `loadSerialRowByNumber`, `splitSerialPairInput`.
- Produces: scan nomor mana pun menemukan unit; baris scan memuat `serial2?`; unit baru dari WH untuk item pair meminta kedua nomor (serial hidup setelah selesai dengan kejadian `recorded` `data.source = 'warehouse'`, dua baris `serial_numbers`); `warehouse_dispatch_serials` menyimpan `serial2` (aditif) dan riwayat, tabel per kardus, dan salinan clipboard menampilkan keduanya (apostrof pada sel berawalan `=+-@` tetap berlaku untuk KEDUA nomor); satu baris = satu unit = satu centang; hitungan dan batas kardus menghitung UNIT; pesan galat per baris memakai id baris, bukan pencocokan teks nomor; baris dua sel di kolom scan mencari unit lewat salah satu nomor, dua nomor milik unit berbeda = galat jelas.

- [ ] **Step 1: Tes server**: scan SN 2 menemukan unit; submit unit baru pair tanpa `serial2` ditolak; submit dengan dua nomor membuat satu serial dua nomor dan stok stiker terpotong sekali; kardus dan batas per potongan menghitung unit; clipboard memberi apostrof pada nomor berawalan `=` di slot mana pun; serial pair yang sudah tercatat WH dilewati "Sudah tercatat WH" lewat nomor mana pun; idempoten per `clientId` potongan.
- [ ] **Step 2: Tes web**: tabel WH memakai satu kolom Serial Number berisi dua nomor bertumpuk dan satu checkbox per unit; tempel Excel dua kolom di kolom scan memilih/menambah unit; dialog Simpan menghitung unit.
- [ ] **Step 3: Jalankan** `bun run --cwd server test src/modules/serialwh` dan `bun run --cwd web test src/modules/serialwh` → gagal. **Step 4: Implementasi.** **Step 5: Jalankan** lagi → hijau. **Komit** `feat(serialwh): serial pair di Keluar Gudang`.

---

### Task 9: Dokumentasi, changelog, dan verifikasi akhir

Model: Haiku untuk dokumen; verifikasi oleh pengendali.

**Files:**
- Create: `server/changelog.d/20261213-serial-pair.md`, `desktop/changelog.d/20261213-serial-pair.md`
- Modify: `CLAUDE.md` (bagian Serial Number dan Keluar Gudang: aturan pair, `serial_numbers`, `loadSerialRowByNumber`, tempelan Excel, keputusan pemilik 2026-12-13), `docs/ci-cd.md` (catatan rollback image sebelum pair), `docs/e2e-checklist-desktop.md` dan checklist serial (uji perangkat: tempel Excel, kamera pair), `shared/api-contract.snapshot.json` (via `bun run api:snapshot`)

- [ ] **Step 1:** tulis fragmen changelog dan jalankan `bun run changelog validate server` serta `desktop`; pastikan berkas muncul sebagai berkas BARU di `git status`.
- [ ] **Step 2:** perbarui `CLAUDE.md`, `docs/ci-cd.md`, checklist; jalankan `bun run api:snapshot -- --check`.
- [ ] **Step 3: Verifikasi:** `bun run check` penuh (butuh tunnel; bila tertutup, laporkan dan jalankan tes terarah semua area yang disentuh). **Komit** `docs(serial): catat serial pair`.

## Self-review (dijalankan penyusun)

- Cakupan spek: Bagian 3 (skema, penulisan, pencarian, DTO, pencatatan, tempel Excel, kamera, Lapor Rusak) = Tugas 1-6; Country Lock dan katalog = Tugas 7; Bagian 4 (WH) = Tugas 8; keputusan perancang (rilis bersama, `reportNew`, cek ulang, inject, `serial_count` 2→1) tersebar di Tugas 2, 3, 7; dokumen = Tugas 9.
- Konsistensi nama: `splitSerialPairInput`, `nextPairSlot`, `addSerialsPair`, `usePairMode`, `loadSerialRowByNumber`, `serial_numbers`, `items.serial_count`, `serialCount`, `serial2` dipakai seragam.
- Proporsi: tiap tugas memuat tanda tangan dan tes, bukan badan fungsi.
