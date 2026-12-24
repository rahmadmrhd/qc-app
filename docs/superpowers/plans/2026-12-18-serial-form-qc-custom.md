# Form QC Custom untuk Serial Number — Rencana Implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admin membuat form QC custom, menautkannya ke Tipe, dan pencatatan Serial Number pada Tipe berform menghasilkan hasil terstruktur + PDF (QR, foto bukti, Cetak/Unduh) + halaman publik bertoken, juga di desktop offline.

**Architecture:** Form = lapisan di atas alur Serial yang ada. Definisi disimpan sebagai versi immutable (`qc_form_versions`); hasil per unit di `serial_qc_results` (jawaban + versi + verdict + token publik). PDF dibuat di server oleh job latar `serial_qc_pdf` (pola `serial_proof`), diunggah ke Drive. Halaman publik di sub-aplikasi `/api/public` (pola laporan rusak). Mockup visual: worktree `D:\Project\qc-wt\serial-form-mockup` (tidak dikomit; acuan tampilan).

**Tech Stack:** Bun + Hono + MariaDB, `pdf-lib` (baru di server), `uqr` (QR), React + TanStack + kit UI proyek, Electron (katalog offline).

**Spec:** `docs/superpowers/specs/2026-12-17-serial-form-qc-custom-design.md` (keputusan 1–14 dan bagian 8 = acuan nilai persis).

## Global Constraints

- Batas builder: maks. **60 isian**, **30 opsi** per isian, label **200**, teks bantuan **500**, teks panjang **2000** karakter. Jenis isian: teks pendek, teks panjang, angka, pilihan tunggal, pilihan banyak, Lulus/Gagal per butir, tanggal, judul seksi. Tiap isian punya `key` ULID stabil (`newId()`).
- 1 form → banyak Tipe; 1 Tipe → maks. 1 form (`items.qc_form_id` NULLABLE). Tidak ada pencocokan nama include/exclude. Memilih Tipe milik form lain = dipindahkan (dengan peringatan di UI).
- Versi form immutable; hasil lama tidak berubah; cek ulang memakai versi terbaru, jawaban lama terbawa lewat `key`. Versi usang saat simpan **diterima** (disimpan dengan versi yang dikirim).
- Form hanya catatan hasil; status serial TIDAK diturunkan dari jawaban. Verdict `Lolos|Tidak lolos` dipilih pengguna; "Tidak lolos" wajib `failNote`; laporan rusak dibuat lewat alur banyak-unit yang ada saat Simpan draft.
- Tipe pair: SATU form per unit (satu baris `serials`), satu PDF memuat kedua SN.
- Foto: Tipe wajib foto = foto wajib (`proofMinimumOf`); selain itu opsional. Halaman publik menampilkan foto bukti.
- Token publik: acak 128-bit (kolom `public_token` unik), **tanpa kedaluwarsa**, dapat dicabut; 404 seragam, batas laju kegagalan 20/10 menit per IP (`rate_limits`), `no-store`, `no-referrer`, `noindex`, DTO daftar putih (tanpa stok, surel, catatan internal).
- Modul izin global baru `qcform` (`none|view|edit|manage`); mencatat hasil memakai `serial: edit`. Keluar Gudang (`serialwh`) TIDAK memakai form (pilihan perancang; konfirmasi pemilik masih tertunda).
- Migrasi: nama berstempel waktu `20261218090000_qc_form.sql`, expand-only, idempoten (`IF NOT EXISTS`). Kontrak API aditif (tanpa id `@2`); jalankan `bun run api:snapshot`. ID baris = `newId()`; model baru ber-soft-delete wajib masuk `SOFT_DELETE_TABLES` dan kueri pakai `liveWhere`.
- UI: kata umum bahasa Indonesia; field relasi `LinkField`/`LinkMultiField`; lampiran foto lewat `FileDialog`/`useBackgroundUploads`; tombol aksi `ActionButton`; kerangka halaman kit (`ListPage`/`ViewPage`/`FormPage`).
- Tiap perubahan `web/` dan `shared/` butuh fragmen changelog baru di `server/changelog.d/` DAN `desktop/changelog.d/` (`<yyyymmdd>-<slug>.md`). Commit per task (semantic) + trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Jangan `git add -A`.

## Review Focus

- Form diubah (v4→v5) saat draft berisi hasil v4 belum tersimpan: harus tersimpan sebagai v4 tanpa galat (versi usang diterima).
- Jawaban dengan `key` yang sudah dihapus dari versi baru / tipe jawaban berubah (angka→teks): carry-over membuang diam-diam, tak pernah salah-isi.
- PDF dibuat sebelum foto bukti selesai diunggah (`failed`/`processing`): job menunggu `done|failed`, tidak membuat PDF tanpa foto lalu berhenti.
- Token tertukar/dipakai ulang: token tak dikenal, cacat, atau milik hasil terhapus soft → 404 seragam; hasil Tipe yang kemudian dilepas dari form tetap terbaca.
- Teks pengguna berisi karakter kontrol / pengatur arah / `<`/`&` masuk PDF dan halaman publik: dibersihkan (`stripControlChars`), PDF tak gagal, halaman tak menjalankan markup.
- Pair: kedua SN tampil di PDF/halaman; mengubah form pada unit pair tidak menggandakan hasil.

---

### Task 1: Model form murni di `shared/qc-form.ts`

**Files:**
- Create: `shared/qc-form.ts`, `shared/qc-form.test.ts`

**Interfaces:**
- Produces: `QC_FORM_LIMITS` (nilai Global Constraints); `type QcFieldType = 'section'|'text'|'textarea'|'number'|'select'|'multi'|'passfail'|'date'`; `interface QcFormField { key: string; type: QcFieldType; label: string; help: string; required: boolean; unit: string; options: string[] }`; `validateQcFields(fields: readonly QcFormField[]): string | null` (pesan galat atau null); `type QcAnswers = Record<string, string | string[]>`; `validateQcAnswers(fields, answers, verdict: 'pass'|'fail'): string | null` (wajib terisi untuk `required` non-section; angka numerik; opsi ∈ options; `passfail` ∈ `Lulus|Gagal`; teks ≤ 2000); `carryAnswers(previous: QcAnswers, previousFields: readonly QcFormField[], nextFields: readonly QcFormField[]): { answers: QcAnswers; dropped: string[] }` (cocok `key`, tipe sama; opsi tak lagi ada dibuang).

- [ ] **Step 1: Tulis tes gagal** di `shared/qc-form.test.ts`: batas 61 isian ditolak; opsi ke-31 ditolak; `key` ganda ditolak; section tak boleh `required`; `validateQcAnswers` menolak `required` kosong dan angka `'abc'`; `carryAnswers` membawa jawaban `key` sama, membuang yang tipenya berubah (`dropped` memuat key) dan opsi `select` yang sudah tak ada.
- [ ] **Step 2: Jalankan** `bun test shared/qc-form.test.ts` — Expected: FAIL (modul belum ada).
- [ ] **Step 3: Implementasikan** fungsi-fungsi di atas, murni (tanpa DOM/runtime API; impor relatif).
- [ ] **Step 4: Jalankan tes** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(shared): model dan validasi form QC` (berkas: dua berkas di atas).

### Task 2: Migrasi tabel dan modul izin `qcform`

**Files:**
- Create: `server/migrations/20261218090000_qc_form.sql`
- Modify: `shared/permissions.ts` (MODULES, MODULE_LABELS, tingkat izin, baris peta di sekitar baris 13/30/60/125 seperti `countrylock`), `shared/assignments.ts:12` (`SHARED_MODULES` + `qcform`), `server/src/core/soft-delete.ts` (`SOFT_DELETE_TABLES` + `qc_forms`), tes izin yang ada (`shared/assignments.test.ts`, tes kesepakatan modul)

**Interfaces:**
- Produces tabel: `qc_forms(id, name, description, status, current_version_id, created/updated_at/by, deleted_at, deleted_by)` dengan indeks unik nama `qc_forms_name_live (name, deleted_at)`; `qc_form_versions(id, form_id, version INT, fields_json LONGTEXT, created_at, created_by)` unik `(form_id, version)`; kolom `items.qc_form_id VARCHAR(100) NULL` + indeks; `serial_qc_results(id, serial_id, event_id, form_id, version_id, answers_json, verdict ENUM('pass','fail'), fail_note, public_token CHAR(22) UNIQUE, pdf_state VARCHAR(16) DEFAULT 'pending', pdf_file_id, pdf_error, revoked_at, created_at, created_by, deleted_at, deleted_by)` dengan indeks `(serial_id, created_at)`.

- [ ] **Step 1: Tulis tes gagal**: tes izin (`modul qcform ada di MODULES, none/view/edit/manage, termasuk SHARED_MODULES`), tes `migration` bahwa tabel dan kolom ada (pola tes migrasi yang ada, mis. `laporan-migration.test.ts`).
- [ ] **Step 2: Jalankan** `bun run --cwd server test src/modules/serial/qc-form-migration.test.ts` dan `bun test shared/assignments.test.ts` — Expected: FAIL.
- [ ] **Step 3: Tulis migrasi** (idempoten; tanpa `DROP`) dan daftarkan modul `qcform`; perbarui label "Form QC". Jalankan `bun run db:seed` TIDAK (mengosongkan qc_dev).
- [ ] **Step 4: Jalankan tes yang sama + `bun run --cwd server test src/core/soft-delete-guard.test.ts`** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): tabel form QC dan modul izin qcform`.

### Task 3: Modul server `qcform` (CRUD, versi, penautan Tipe)

**Files:**
- Create: `server/src/modules/qcform/{repo,service,validate,routes}.ts`, `server/src/modules/qcform/{service,rest}.test.ts`
- Modify: `shared/contract.ts` (DTO + input), `shared/api.ts` (`API_ROUTES`), `server/src/core/router.ts`/tabel rute modul (daftarkan `routes.ts` sesuai pola modul lain), `shared/api-contract.snapshot.json` (`bun run api:snapshot`)

**Interfaces:**
- Produces rute: `qcForms.list` (GET `/qc-forms`, `qcform: view`), `qcForms.get` (GET `/qc-forms/{id}`; memuat `fields` versi terbaru + `tipeIds`), `qcForms.save` (PUT `/qc-forms/{id}` dan create; `ifMatch` `updated_at`; input `{ name, description, fields: QcFormField[], itemIds: string[], expectedUpdatedAt? }`; setiap simpan yang mengubah `fields` membuat versi baru; hanya ganti `itemIds`/nama = tanpa versi baru), `qcForms.setStatus`, `qcForms.remove`/`restore` (hapus hanya bila nonaktif), `qcForms.itemOptions` (pencarian Tipe dengan `qcFormName` bila sudah berform lain). DTO: `QcFormDto { id; name; description; status; version: number; fields; itemIds; resultCount; updatedAt; … }`.
- Consumes: `validateQcFields` (Task 1).

- [ ] **Step 1: Tulis tes gagal** (`rest.test.ts` via `restClient`): buat form → `version === 1`; ubah `fields` → `version === 2` dan versi 1 tak berubah; ubah hanya nama → tetap v2; `itemIds` yang sudah milik form lain dipindahkan (form lama kehilangan item); item tanpa hak BU ditolak `NOT_FOUND`; `qcform: view` saja ditolak menyimpan (`FORBIDDEN`); nama ganda hidup → `CONFLICT` generik; 61 isian → `VALIDATION`; hapus form yang masih dipakai hasil → soft delete tapi hasil tetap terbaca.
- [ ] **Step 2: Jalankan** `bun run --cwd server test src/modules/qcform` — Expected: FAIL.
- [ ] **Step 3: Implementasikan** repo/service/validate/routes. Penautan atomik dalam satu `batch()` (klaim `items.qc_form_id` dengan CAS pada baris item), audit `qcform.create|update|delete`, cakupan BU item mengikuti `canActOnAllBus` (tulis butuh level pada SEMUA BU item).
- [ ] **Step 4: Jalankan tes modul + `bun test shared/api.test.ts` + `bun run api:snapshot`** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(qcform): CRUD form QC, versi immutable, dan penautan Tipe`.

### Task 4: Penautan dari sisi Tipe (Item) dan DTO item

**Files:**
- Modify: `shared/contract.ts` (`ItemDto.qcFormId?`/`qcFormName?`, `SaveItemInput.qcFormId?`), `server/src/modules/item/service.ts` + `repo.ts` (baca/tulis, `resolveItemQcForm` mirip `resolveItemFirmware`), `web/src/modules/item/components/item-form.tsx` (field `LinkField` "Form QC"), `web/src/modules/item/queries.ts`/lib terkait; tes `server/src/modules/item/*.test.ts`, `web/.../item-form.test.tsx`

**Interfaces:**
- Consumes: tabel `qc_forms` (Task 2).
- Produces: `items.save` menerima `qcFormId?: string | null` (tak dikirim = tak diubah; `null`/`''` = lepas; id harus form HIDUP aktif, selain itu `VALIDATION` "Form QC tidak ditemukan"); `ItemDto.qcFormId`, `ItemDto.qcFormName`.

- [ ] **Step 1: Tulis tes gagal**: server — simpan item dengan `qcFormId` valid, id form terhapus ditolak, tidak dikirim = tak berubah, form terhapus tampil di item lama dengan `qcFormName` + penanda; web — field "Form QC" memakai `pickLink`, peringatan bila form itu sudah dipakai Tipe lain tidak perlu (satu form banyak Tipe).
- [ ] **Step 2–4:** jalankan tes item server+web (`bun run --cwd server test src/modules/item`, `bun run --cwd web test item-form`), implementasikan, ulangi sampai PASS.
- [ ] **Step 5: Commit** `feat(item): tautan Form QC dari sisi Tipe`.

### Task 5: Simpan hasil form di `serials.saveBatch` dan cek ulang

**Files:**
- Create: `server/src/modules/serial/qc-result.ts`, `server/src/modules/serial/qc-result.test.ts`
- Modify: `shared/contract.ts` (`SerialRowInput.qcForm?: { versionId: string; answers: QcAnswers; verdict: 'pass'|'fail'; failNote: string }`, `SerialDto.qcResult?`, `SerialEventDto.qcResultId?`), `server/src/modules/serial/service.ts` (`saveSerialBatch`, `createSerialOnce`), `server/src/modules/serial/recheck-entry.ts`, `server/src/modules/serial/validate.ts`

**Interfaces:**
- Consumes: `validateQcAnswers` (Task 1), tabel Task 2.
- Produces: `qcResultStmts(env, ctx: { serialId; eventId; row: SerialRowInput; actor }): { stmts: DbStatement[]; resultId: string; token: string }` — token = 16 byte acak `crypto.getRandomValues` → base64url (22 karakter); dipanggil di batch yang sama dengan kejadian `recorded`/cek ulang. Aturan: item berform → `qcForm` WAJIB (selain `.qcsn` impor dengan versi beda: wajib diisi ulang di klien); item tanpa form → `qcForm` ditolak `VALIDATION`; `versionId` harus versi milik form item itu (versi lama diterima); `verdict 'fail'` wajib `failNote` non-kosong (maks. 1000); satu hasil per unit (pair = satu baris). `result` baris: `created`/`rechecked` seperti biasa.

- [ ] **Step 1: Tulis tes gagal** (`qc-result.test.ts`): simpan baris item berform tanpa `qcForm` → `invalid`; dengan `qcForm` v lama (versi terbaru sudah v2) → `created` dan `version_id` v lama tersimpan; `fail` tanpa `failNote` → `invalid`; item tanpa form dengan `qcForm` → `invalid`; cek ulang pada serial existing membuat hasil BARU (hasil lama utuh) dan idempoten lewat `clientId`; pair → satu `serial_qc_results`; hasil memakai token unik; wajib-foto tetap ditegakkan.
- [ ] **Step 2: Jalankan** `bun run --cwd server test src/modules/serial/qc-result.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implementasikan** `qcResultStmts` dan sambungkan ke jalur simpan serta `recheck-entry.ts`; peristiwa `recorded`/`recheck` memuat `data.qcResultId`. Verdict TIDAK mengubah status serial.
- [ ] **Step 4: Jalankan tes serial terkait** (`src/modules/serial`) — Expected: PASS tanpa regresi.
- [ ] **Step 5: Commit** `feat(serial): simpan hasil form QC pada catat dan cek ulang`.

### Task 6: Job PDF `serial_qc_pdf`

**Files:**
- Create: `server/src/modules/serial/qc-pdf/{render,job,repo}.ts`, `server/src/modules/serial/qc-pdf/{render,job}.test.ts`
- Modify: `server/package.json` (`pdf-lib` + `@pdf-lib/fontkit` + `uqr`), `server/src/modules/jobs/consumer.ts` (daftarkan jenis `serial_qc_pdf`, sebagaimana `serial_proof` di baris ±61), `server/src/modules/serial/qc-result.ts` (pasang job di batch simpan), `server/src/modules/files` (pemilik berkas `serialqc`), `server/src/core/google/drive.ts` bila perlu folder

**Interfaces:**
- Produces: `serialQcPdfJobStmt(env, resultId): DbStatement`; `renderQcPdf(input: QcPdfInput): Promise<Uint8Array>` dengan `QcPdfInput { formName; version; fields; answers; verdict; failNote; serials: string[] /*1 atau 2 SN*/; itemLabel; buLabel; locationLabel; testDate; actor; publicUrl; photos: { bytes: Uint8Array; mime: string; label: string }[] }`; job: menunggu semua foto bukti entri `done|failed` (jika masih `processing`, lepas lease dan coba lagi), render, unggah ke Drive, set `pdf_state='ready'`+`pdf_file_id`, gagal permanen → `pdf_state='failed'`+`pdf_error` (dibersihkan `redactSecrets`). Rute regenerasi di Task 7.
- Consumes: hasil Task 5 (token, `answers_json`), foto bukti (`serial_proof_photos` `done`).

- [ ] **Step 1: Tulis tes gagal**: `renderQcPdf` mengembalikan PDF valid (`%PDF`) dengan 1 halaman untuk contoh Spek 8 (11 isian), memuat teks SN, nama form, QR (periksa lewat `PDFDocument.load` jumlah halaman ≥ 1 dan stream gambar); teks dengan `\u202e`, `<script>`, emoji tidak membuat render gagal; pair memuat kedua SN; tabel jawaban panjang melompat ke halaman ke-2; job: foto `processing` → belum membuat PDF (step ditunda), foto `failed` → PDF dibuat tanpa foto itu; job idempoten (dijalankan dua kali = satu berkas).
- [ ] **Step 2: Jalankan** `bun run --cwd server test src/modules/serial/qc-pdf` — Expected: FAIL.
- [ ] **Step 3: Implementasikan** tata letak A4 sesuai `/mockup/pdf` (header judul+versi+verdict, tabel ringkasan, QR di kanan, jawaban per seksi, lampiran foto 2 kolom; font Helvetica bawaan, karakter non-Latin ditangani `stripControlChars` + penggantian). Folder Drive = subfolder bawah `GOOGLE_ROOT_FOLDER_ID` bernama `qc-forms` (dibuat otomatis, pola `ensureDriveFolder`).
- [ ] **Step 4: Jalankan tes** — Expected: PASS; cek manual hasil PDF dibuka di pembaca PDF (satu berkas contoh di scratchpad).
- [ ] **Step 5: Commit** `feat(serial): job PDF hasil form QC`.

### Task 7: Rute hasil, unduh/cetak, buat ulang, cabut, dan halaman publik (server)

**Files:**
- Create: `server/src/modules/serial/qc-public-routes.ts` (+ `.test.ts`), `server/src/modules/serial/qc-result-routes.ts` (+ `rest.test.ts`)
- Modify: `shared/contract.ts` (`SerialQcResultDto`, `SerialQcPublicDto` di `shared/serial-public.ts` atau berkas baru `shared/serial-qc-public.ts`), `shared/api.ts`, `server/src/app.ts` (pasang sub-aplikasi sebelum fallback statis), `server/src/http/static.ts` + `web/src/app/pwa/server-paths.ts` (awalan `/hasil-qc/`; pagar `scripts/pwa-server-paths.test.ts`), `deploy/nginx/qc.conf.example` (samarkan token `/hasil-qc/` dan `/api/public/qc-results/`)

**Interfaces:**
- Produces rute publik: `GET /api/public/qc-results/<token>` → `SerialQcPublicDto { formName; version; fields; answers; verdict; serials: string[]; itemLabel; testDate; actorName; photos: { id; label }[]; openUrl? }`; `GET .../<token>/files/<fileId>` (foto, hanya milik hasil itu). Rute REST (sesi): `serialQcResults.get` (GET `/serial-qc-results/{id}`, hak baca serial), `serialQcResults.pdf` (unduh berkas, `Content-Disposition: attachment`), `serialQcResults.regenerate` (`serial: edit`; token TETAP), `serialQcResults.revoke` (`serial: manage` pada semua BU riwayat; isi `revoked_at`).
- Consumes: token + `pdf_file_id` (Task 5, 6).

- [ ] **Step 1: Tulis tes gagal**: token valid → 200 DTO tanpa stok/surel/catatan internal; token acak/cacat/terhapus-soft/dicabut → 404 problem+json identik; 21 kegagalan beruntun per IP → 429/pembatasan; header `no-store`, `no-referrer`, `X-Robots-Tag: noindex`; foto hanya dari hasil itu; `regenerate` tidak mengganti token dan memasang job baru; `revoke` membuat tautan 404; pembuka login berhak: `openUrl` hanya bila sesi punya hak baca (di sisi klien sebenarnya diputuskan lewat `serialQcResults.get`).
- [ ] **Step 2: Jalankan** `bun run --cwd server test src/modules/serial/qc-public-routes.test.ts` dll. — Expected: FAIL.
- [ ] **Step 3: Implementasikan** meniru `public-routes.ts` laporan rusak (pembatas `rate_limits` `qc-result:<ip>`, DTO daftar putih, teks lewat `stripControlChars`).
- [ ] **Step 4: Jalankan tes + `bun test scripts/pwa-server-paths.test.ts` + `bun run api:snapshot`** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(serial): halaman publik, unduh, dan pengelolaan tautan hasil form QC`.

### Task 8: Web — halaman admin Form QC (daftar, builder)

**Files:**
- Create: `web/src/modules/qcform/{queries.ts,lib/*.ts}`, `web/src/modules/qcform/components/{qc-forms-page,qc-form-page,field-list,field-properties,tipe-field}.tsx` (+ tes), rute `web/src/routes/_app/qcform/{index,new,$formId/index,$formId/edit}.tsx`
- Modify: `web/src/app/navigation.ts` (butir "Form QC" di grup yang sesuai, `visible` = `qcform: view`), `web/src/modules/auth/permissions.ts`, tes `route-meta-coverage`, `page-frame`, `mobile-navigation-guard`

**Interfaces:**
- Consumes: rute `qcForms.*` (Task 3), `QcFormField` (Task 1). Acuan visual: `/mockup/forms` dan `/mockup/builder` di worktree mockup.
- Produces: komponen `QcFormPage` (FormPage bertab Umum / Isian / Tipe / Pratinjau; urut isian pakai tombol naik-turun yang dapat diakses keyboard, panduan seret sebagai tambahan), `FieldProperties`, `TipeField` (`LinkMultiField` + `Alert warning` bila ada Tipe yang dipindahkan, dihitung dari `qcForms.itemOptions`).

- [ ] **Step 1: Tulis tes gagal**: render daftar dengan `DataTable` (kolom Nama, Tipe terhubung, Versi, Isian, Hasil, Status); builder — tambah isian "Pilihan tunggal" lalu tambah opsi, simpan mengirim `fields` berurut dan `itemIds`; peringatan pemindahan tampil saat memilih Tipe milik form lain (data dari `itemOptions`); simpan ditahan bila `validateQcFields` gagal (galat per tab bertanda `hasError`); `qcform: view` saja → tombol simpan tidak ada.
- [ ] **Step 2: Jalankan** `bun run --cwd web test qcform` — Expected: FAIL.
- [ ] **Step 3: Implementasikan** halaman, rute (`staticData.crumb` wajib), navigasi, dan pratinjau memakai komponen input yang sama dengan dialog Catat (Task 9; ekstrak `QcFieldInput` ke `web/src/modules/qcform/components/field-input.tsx` dipakai bersama).
- [ ] **Step 4: Jalankan** `bun run --cwd web test` pada berkas terkait dan penjaga (`scripts/page-frame.test.ts`, `route-meta-coverage`) — Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): halaman admin Form QC`.

### Task 9: Web — alur Catat Serial berform (form → foto → stiker → hasil)

**Files:**
- Create: `web/src/modules/serial/components/qc-form-dialog.tsx` (+ tes), `web/src/modules/serial/lib/qc-form.ts`
- Modify: `web/src/modules/serial/lib/draft.ts` (`StagingRow.qcForm?`; `parseDraftRows`), `web/src/modules/serial/components/strict-scan-dialog.tsx` (jalur Tipe berform = lanjut ke form setelah scan; wajib/opsional foto menurut `proofMinimumOf`), `web/src/modules/serial/components/row-edit-dialog.tsx`, `staging-table.tsx`, `staging-cards.tsx` (kolom/kartu "Form QC"/"Hasil"), `web/src/modules/serial/queries.ts` (`serials.itemOptions` membawa `qcFormId`/`qcFormVersionId`/`fields` melalui endpoint `qcForms.definition` baru bila perlu), dialog Simpan draft (laporan rusak banyak-unit yang ada)

**Interfaces:**
- Consumes: `SerialRowInput.qcForm` (Task 5), `QcFieldInput` (Task 8), alur laporan banyak-unit (`serials.reportBatch`/sejenis, lihat `server/src/modules/serial/report-batch.ts`).
- Produces: `QcFormDialog({ item, serials: string[], definition, initial?, proofMin, onDone(qcForm) })` dengan langkah `Form QC → Foto bukti → Stiker → Hasil`; `qcForm` tersimpan di baris draft; baris `verdict:'fail'` memicu dialog laporan (catatan + foto tambahan) saat tombol Simpan semua ditekan, lalu memanggil rute laporan yang ada untuk unit-unit itu setelah `saveBatch` sukses.

- [ ] **Step 1: Tulis tes gagal**: Tipe berform tidak memakai `StrictScanDialog` lama — setelah scan langsung membuka `QcFormDialog`; tombol Lanjut ditahan sampai isian wajib terisi; Tipe wajib foto menahan lanjut sampai `proofMin` terpenuhi, selain itu foto boleh dilewati; "Tidak lolos" memunculkan `failNote` wajib; pair menampilkan dua SN dalam satu dialog; draf yang dimuat ulang (`parseDraftRows`) mempertahankan `qcForm`; Simpan draft dengan baris `fail` membuka dialog laporan dan memanggil laporan setelah simpan.
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/serial` — Expected: FAIL.
- [ ] **Step 3: Implementasikan** meniru `/mockup/catat`. Unggahan foto lewat `useProofUploads` yang ada; draf hanya menyimpan foto selesai.
- [ ] **Step 4: Jalankan tes** — Expected: PASS, termasuk `scripts/no-native-file-input.test.ts`.
- [ ] **Step 5: Commit** `feat(web): alur catat Serial Number dengan form QC`.

### Task 10: Web — cek ulang (nilai terbawa) dan `.qcsn` membawa form

**Files:**
- Modify: `shared/serial-file.ts` (`QCSN_VERSION` tetap 1; field opsional aditif `qcForm?: { formId; version; answers; verdict; failNote }` per baris), `shared/serial-file.test.ts`, `web/src/modules/serial/lib/qcsn.ts` (ekspor/impor), `web/src/modules/serial/components/import-export-bar.tsx` (dialog peringatan versi), `web/src/modules/serial/components/recheck-*`/`act-dialog.tsx` (cek ulang memakai `QcFormDialog` dengan `initial` dari `carryAnswers`), `server/src/modules/serial/service.ts` (`serials.get` memuat jawaban hasil terakhir untuk nilai awal; `SerialDto.qcResult` ringkas)

**Interfaces:**
- Consumes: `carryAnswers` (Task 1), `QcFormDialog` (Task 9).
- Produces: `parseQcsn` mengembalikan `qcForm` per baris tanpa menolak file lama; impor: baris dengan `version` ≠ versi terbaru form item → jawaban dikosongkan, baris ditandai `needsFormRefill`, simpan draft diblokir sampai terisi ulang; peringatan memuat jumlah baris.

- [ ] **Step 1: Tulis tes gagal**: `.qcsn` v1 lama tanpa `qcForm` tetap valid; ekspor memuat `qcForm`; impor versi sama membawa jawaban; impor versi beda menampilkan peringatan (jumlah baris) dan menandai baris; cek ulang membuka form v-terbaru dengan nilai awal dari hasil terakhir (kunci cocok), isian baru kosong, `dropped` diumumkan dalam `Alert`.
- [ ] **Step 2–4:** jalankan `bun test shared/serial-file.test.ts` dan `bun run --cwd web test src/modules/serial`; implementasikan; ulangi sampai PASS.
- [ ] **Step 5: Commit** `feat(serial): cek ulang membawa nilai form dan .qcsn memuat form QC`.

### Task 11: Web — detail Serial (hasil, Cetak/Unduh) dan halaman publik

**Files:**
- Create: `web/src/modules/serial/components/qc-result-section.tsx`, `web/src/modules/serial/components/public-qc-page.tsx` (+ tes), rute `web/src/routes/hasil-qc.$token.tsx`
- Modify: halaman detail Serial (`web/src/routes/_app/serial/$serialId/index.tsx` / komponennya) untuk aksi Cetak/Unduh PDF/Buat ulang PDF/Cabut tautan; `web/src/app/parent-chain.ts` (awalan `/hasil-qc/`), tes terkait

**Interfaces:**
- Consumes: rute Task 7. Acuan visual: `/mockup/detail` dan `/mockup-publik`.
- Produces: aksi `ViewPage` — Cetak (membuka PDF di jendela cetak `window.print()` pada iframe/blob), Unduh PDF, Buat ulang PDF, Cabut tautan publik (konfirmasi); status PDF `pending|ready|failed` dengan polling ringan; halaman publik di luar `_app` (pola `laporan.$token.tsx`), pembuka berizin dialihkan `replace` ke detail Serial.

- [ ] **Step 1: Tulis tes gagal**: bagian hasil menampilkan tabel jawaban, QR tidak dirender di web (QR hanya di PDF; web menampilkan tombol salin tautan), status PDF `failed` menampilkan tombol Buat ulang; halaman publik: 404/429 satu pesan seragam; tak ada tautan ke data internal; aksi Cabut hanya bagi `serial: manage`.
- [ ] **Step 2–4:** jalankan `bun run --cwd web test hasil-qc qc-result`; implementasikan; PASS.
- [ ] **Step 5: Commit** `feat(web): detail hasil form QC dan halaman publik`.

### Task 12: Desktop — katalog offline membawa definisi form

**Files:**
- Modify: `shared/desktop-catalog.ts` (+ `parseDesktopCatalog`: `qcForms: { id; name; version; versionId; fields }[]` aditif; `CatalogItemDto.qcFormId`), `server/src/modules/desktop/catalog.ts` + `catalog.test.ts` (item `isCountryLock` aktif + definisi form HIDUP yang dipakainya; ETag ikut berubah), `desktop/src/main/catalog/catalog-store.ts` (simpan), `web/src/modules/countrylock/use-catalog.ts` + `components/record-dialog.tsx` (Catat memakai `QcFormDialog` dengan definisi lokal), `docs/e2e-checklist-desktop.md`

**Interfaces:**
- Consumes: `QcFormField` (Task 1), `QcFormDialog` (Task 9).
- Produces: potret katalog menyertakan `qcForms` hanya untuk Tipe di katalog; draf desktop (`DraftRow.qcForm`) bertahan di `draft.db` (snapshot JSON, `DRAFT_MAX_BYTES` dicek ulang); bila definisi form di server sudah naik versi saat unggah, simpan tetap diterima (aturan versi usang). `BRIDGE_VERSION` TIDAK naik (tanpa kanal baru).

- [ ] **Step 1: Tulis tes gagal**: `catalog.test.ts` — form hidup + dipakai item katalog masuk potret, form terhapus tidak; `parseDesktopCatalog` menerima katalog lama tanpa `qcForms`; web — record dialog desktop menampilkan form dari katalog saat offline (jembatan palsu `fake-bridge.ts`).
- [ ] **Step 2–4:** `bun run --cwd server test src/modules/desktop`, `bun run --cwd web test countrylock`, `bun run --cwd desktop test`; implementasikan; PASS.
- [ ] **Step 5: Commit** `feat(desktop): katalog offline membawa definisi form QC`.

### Task 13: Sinkronisasi dokumen, panduan, changelog, dan gerbang akhir

**Files:**
- Modify: `docs/superpowers/specs/2026-12-17-serial-form-qc-custom-design.md` (status "disetujui 2026-12-18", log keputusan), `CLAUDE.md` (bullet Form QC: tabel, rute, token publik, job PDF, modul `qcform`, potret kontrak jumlah rute), `docs/e2e-checklist.md` + `docs/e2e-checklist-desktop.md` (skenario builder, catat berform, pair, cek ulang, `.qcsn` versi beda, PDF/cetak, tautan publik, desktop offline), `docs/ci-cd.md` (perubahan `deploy/nginx/qc.conf.example` perlu disalin manual ke VPS **sebelum merge**; folder Drive `qc-forms` otomatis), `shared/guides.ts` + `web/src/modules/guide/catalog/serial.ts` (panduan `baru` 1–2 langkah "Form QC"; naikkan versi `serial-catat` TIDAK; checklist rilis panduan), fragmen `server/changelog.d/20261218-form-qc-custom.md` dan `desktop/changelog.d/20261218-form-qc-custom.md` (gaya `feat(serial): ...`, ≤ 200 karakter per baris)

- [ ] **Step 1:** Perbarui dokumen di atas; tandai di spek keputusan 12–14 sebagai terimplementasi dan catat bahwa Keluar Gudang tidak memakai form (bila pemilik mengonfirmasi, hapus tanda "belum dikonfirmasi").
- [ ] **Step 2: Gerbang lokal** — `bun run check` (butuh `bun run db:tunnel` hidup), `bun run build`, `bun run changelog validate server`, `bun run changelog validate desktop`; pastikan kedua fragmen muncul sebagai berkas BARU di `git status`. Expected: semua hijau.
- [ ] **Step 3: Review akhir** (aturan global): jalankan code review independen (spek + diff, tanpa kesimpulan implementer) dan security review memakai skill `security-audit` terfokus pada perubahan: token publik, otorisasi `qcForms.save` (hak BU item), `qcForm` pada `saveBatch` (mass assignment), HTML/PDF injection, rate limit, kebocoran DTO publik, race pada token dan job PDF. Kerjakan temuan sesuai spek; yang di luar spek tunggu konfirmasi pemilik.
- [ ] **Step 4: Cek status PR** (`git fetch`, `gh pr list --head feat/serial-custom-form --state all`) sebelum push; PR ke `dev`.
- [ ] **Step 5: Commit** `docs(serial): sinkron dokumen, panduan, dan changelog form QC`.

---

## Self-Review

- **Cakupan spek:** model data (T2), izin (T2), penautan dua arah (T3, T4), alur catat + foto + stiker + verdict + laporan (T5, T9), cek ulang + versi (T5, T10), PDF + QR + foto (T6), tautan publik tanpa kedaluwarsa + foto + pembuka login (T7, T11), Cetak/Unduh (T11), desktop offline (T12), `.qcsn` (T10), pair (T5, T6, T9), dokumen (T13).
- **Konsistensi nama:** `QcFormField`, `QcAnswers`, `validateQcFields`, `validateQcAnswers`, `carryAnswers` (T1) dipakai T3/T5/T8/T10; `qcResultStmts` (T5) dipakai T6; `serialQcPdfJobStmt` (T6); `QcFormDialog` (T9) dipakai T10 dan T12; `QcFieldInput` diekstrak di T8 dan dipakai T9.
- **Urutan:** T1 → T2 → T3 → T4/T5 → T6 → T7 → T8 → T9 → T10/T11 → T12 → T13. T8 dan T9 berbagi `QcFieldInput`; kerjakan T8 lebih dulu.
- **Catatan terbuka bagi pelaksana:** rute definisi form untuk klien pencatat (`qcForms.definition` atau perluasan `serials.itemOptions`) dipilih pelaksana di T9 selama hanya menyajikan versi terbaru milik form item itu dan tunduk pada hak `serial: view`.
