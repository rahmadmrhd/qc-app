# Laporan Rusak Banyak Unit (Satu LP, Banyak Serial Number) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-step. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mengubah alur Lapor Rusak agar satu nomor LP (`LP/<kode BU>/YYMM-iiii`) memuat banyak unit Serial Number (maks. 100 unit tidak-dikeluarkan) dengan tetap menjaga mesin alur per unit (`shared/serial-flow.ts`), riwayat append-only (`serial_events`), kompatibilitas laporan lama, dan rollback yang aman.

**Architecture:** Pendekatan 1 (tabel induk `serial_reports` + kejadian LP append-only `serial_report_events`; tabel `serial_cases` yang ada tetap menjadi "unit dalam LP" dengan kolom baru `report_id`, `unit_note`, `unit_photo_ids`, `removed_at`, `removed_by`, `removed_reason`). Status terbuka/selesai LP selalu **diturunkan** dari anak `serial_cases` yang hidup (`closed_on = ''`), tidak pernah disimpan. Foto dipisahkan dari Markdown catatan (`owner_type = 'serialreport'` maks. 10 di level LP; `owner_type = 'serial'` maks. 5 per baris/kejadian), dan dikumpulkan dalam satu galeri ber-badge `Tipe · Serial`.

**Tech Stack:** Bun + Hono + MariaDB 11.8 (`server/`), React + TanStack Router + TanStack Query + Tiptap (`web/`), kontrak bersama (`shared/`), pengujian `bun:test` dan Vitest.

**Spec & Mockup:**
- Spec: `docs/superpowers/specs/2026-12-16-laporan-rusak-banyak-unit-design.md` (disetujui pemilik produk 2026-12-16).
- Mockup: `docs/superpowers/specs/mockups/2026-12-16-laporan-rusak-banyak-unit-mockup.html`.
- Panduan tunggal proyek: `CLAUDE.md`.

---

## Global Constraints

1. **Expand-only & rollback safe:** Migrasi dibuat lewat `bun run qc make:migration laporan_rusak_banyak_unit`, idempoten (`IF NOT EXISTS`), `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin`, tanpa `DROP`/`RENAME`/`CHANGE`/`PREPARE`/`SET @var`. Kolom lama `serial_cases` tetap terisi (`number` unit = `<LP>#<urutan>` pada LP banyak unit, tetap `<LP>` pada LP tunggal).
2. **`serial_cases` & `serial_events` invariants (`events-append-only.test.ts`):**
   - `serial_events` dan `serial_report_events` strictly append-only (ZERO `UPDATE`/`DELETE`/`REPLACE`/`TRUNCATE`/`ON DUPLICATE KEY UPDATE`).
   - `serial_cases` NEVER deleted, and **ALL `UPDATE serial_cases`** statements MUST live ONLY inside `server/src/modules/serial/case-repo.ts`.
3. **Soft-delete & index guards:**
   - Semua kueri pembaca `serials`, `items`, `brands`, `locations`, `business_units` menyertakan `${liveWhere('<alias>')}` inline di literal SQL (atau entri `SOFT_DELETE_EXEMPT` beralasan jelas); sinkronkan indeks pergeseran bila perlu dengan `bun run qc guard:soft-delete --update`.
   - Semua nama indeks unik di peta retry/konflik (`serial_reports_number`, `serial_reports_client_id`, `serial_report_events_client_id`) wajib ada persis di migrasi (`index-names.test.ts`).
4. **API contract, versioning & body limit (`api.test.ts`, `api-snapshot.test.ts`, `body.test.ts`):**
   - Tambahkan `serialReports: { latest: 1, deprecated: [] }` di `shared/api-versions.ts`.
   - Jalur statis (`/serial-reports/{id}/units/remove`) didaftarkan SEBELUM jalur berparameter (`/serial-reports/{id}/units/{caseId}`).
   - Tambahkan entri `EXAMPLES` di `shared/api.test.ts`, entri terburuk `WORST` di `server/src/http/body.test.ts`, dan perbarui `shared/api-contract.snapshot.json` lewat `bun run api:snapshot`.
   - Batas `SERIAL_REPORT_LIMITS`: `unitsMax = 100`, `reportPhotosMax = 10`, `unitPhotosMax = 5`, `unitNoteMax = 2000` (menjaga payload terburuk 100 unit tetap jauh di bawah batas 2 MB & margin 2× `body.test.ts`), `removeReasonMax = 500`. Catatan global & catatan aksi massal tetap `SERIAL_LIMITS.messageMax = 5000`.
5. **Audit target completeness (`audit-target.test.ts`):** Semua `writeAudit` entitas menyertakan `targetId`. Daftarkan `'serialReport'` pada `AuditTargetKind` (`Exclude<AuditTargetKind, 'serial' | 'serialReport'>` pada `ActivityKind`) dan petakan tautannya di `web/src/modules/access/lib/audit-link.ts`.
6. **Frontend & UI guards:**
   - DILARANG `<select>`, `<option>`, `ui/select`, atau `<input type="file">`: selalu pakai `Select`/`MultiSelect`/`LinkField` serta `FileDialog` + `useBackgroundUploads` + `createImageFileSource`.
   - Pakai kit `FormPage`, `ViewPage`, `ListPage`; `staticData` lengkap (`crumb`, `pageWidth`, `locationAware`); `replace: true` untuk navigasi search; `leaveBlocker` pada `useBlocker`; token semantik tema (tanpa palette mentah); ukuran chunk JS <= 600 KB gzip.
7. **Changelog & Dokumentasi:** Fragmen baru di `server/changelog.d/20261217-laporan-rusak-banyak-unit.md` dan `desktop/changelog.d/20261217-laporan-rusak-banyak-unit.md`; perbarui `CLAUDE.md` dan `web/src/modules/guide/catalog/serial.ts`.

---

## Review Focus

Kondisi tepi berisiko tinggi yang wajib diuji langsung:
1. **Re-report / serial lahir-dari-laporan dikeluarkan lalu dipulihkan atau dicatat ulang:** Memulihkan (`serial: manage`) serial yang lahir dari laporan (`recorded` dengan `source = 'report'`) dan terhapus karena dikeluarkan dari LP wajib ditolak (`CONFLICT`), sedangkan mencatat ulang nomor serial yang sama tetap diizinkan (Tugas 2, 3, 8).
2. **Penghapusan biasa pada unit aktif LP terbuka & unit terakhir LP:** `serials.remove` / `serials.removeBatch` wajib menolak dengan pesan menyebut nomor LP; mengeluarkan unit aktif terakhir LP atau unit yang sudah pernah dikirim ke servis (`send` ber-`case_id`) wajib ditolak (`CONFLICT`) (Tugas 2, 3, 8).
3. **Aksi massal bertabel Update Servis campuran & satu gagal = semua batal:** Unit campuran `at_service` (custody `transit` -> auto-receive + stage), `diagnosis`, dan `service_repair` dalam 1 batch dengan tahap berbeda-beda antar baris (termasuk sebagian `done` dan sebagian `broken`); baris `broken` wajib punya catatan baris ATAU catatan global; jika satu baris stale/gagal/mengandung foto milik orang lain, seluruh batch batal; semua baris `broken` memicu TEPAT SATU surel batch (Tugas 3, 4).
4. **Kebocoran data lintas BU, IDOR berkas `serialreport`, dan rute publik:** `lookupMany` hanya membuka status/custody/LP untuk BU terbaca; `files.get` & `planAttachFiles` menolak `serialreport` di luar `serialBuIds` atau klaim lintas pemilik dengan error generik; `/api/public/serial-reports/:token/files/:fileId` hanya melayani foto LP ini dan foto unit tidak-dikeluarkan yang hidup di LP ini (Tugas 2, 4).
5. **Backfill idempoten pasca-rollback & ketersambungan tautan lama:** `backfillSerialReports` mengisi LP induk untuk kasus yang ditulis oleh image lama tanpa menimpa LP yang sudah ada; `/serial/reports/$caseId` dan token publik `v1` tetap membuka LP induk secara mulus (Tugas 2, 3, 4, 7).

---

### Task 1: Kontrak shared, batas LP, helper mention `@`, dan tabel rute

**Files:**
- Modify: `shared/files.ts`, `shared/serials.ts`, `shared/audit.ts`, `shared/serial-public.ts`, `shared/contract.ts`, `shared/api.ts`, `shared/api-versions.ts`, `shared/api.test.ts`
- Create: `shared/serial-mentions.ts`, `shared/serial-mentions.test.ts`

- [ ] Tambah `'serialreport'` pada `FileOwnerType` di `shared/files.ts`.
- [ ] Tambah `'removed_from_report'` ke `SERIAL_EVENT_TYPES` & `SERIAL_HISTORY_GROUPS.checks`, serta ekspor `SERIAL_REPORT_LIMITS`, `SERIAL_REPORT_EVENT_TYPES`, `SERVICE_BATCH_STAGES`, dan `serialReportUnitNumber` di `shared/serials.ts`.
- [ ] Buat `shared/serial-mentions.ts` + `shared/serial-mentions.test.ts` untuk `filterMentionCandidates`, `extractMentionTokens`, `findUnknownMentions`, dan `splitTextWithMentions` (pencocokan SN 1 / SN 2 + tipe/merk Item dengan spasi maupun tanpa spasi; mengabaikan email & blok kode).
- [ ] Perbarui `shared/audit.ts` (`'serialReport'` pada `AuditTargetKind`, `serialreport: 'serialReport'` di `PREFIX_KINDS`).
- [ ] Perbarui `shared/serial-public.ts` & `shared/contract.ts` dengan DTO dan tipe input `serialReports.*` serta field aditif `serialSummaryDto`, `serialCaseDto`, `serialExistingDto`, `serialCaseListInput/Row`, `serialReportNewInput`, dan `serialActInput`.
- [ ] Daftarkan 10 rute `serialReports.*` di `shared/api.ts` (urutkan jalur statis sebelum `{caseId}`), tambah `serialReports` di `shared/api-versions.ts`, dan lengkapi `EXAMPLES` di `shared/api.test.ts`.
- [ ] Jalankan `bun test shared/` & `bun run --cwd shared typecheck` -> hijau.

---

### Task 2: Migrasi DB, repositori, backfill, izin berkas `serialreport`, pelindung hapus-lunak, dan dashboard

**Files:**
- Create: migrasi lewat `bun run qc make:migration laporan_rusak_banyak_unit`, `server/src/modules/serial/report-repo.ts`
- Modify: `server/src/modules/serial/case-repo.ts`, `server/src/modules/serial/repo.ts`, `server/src/modules/serial/service.ts`, `server/src/modules/serial/report.ts`, `server/src/modules/serial/act.ts`, `server/src/modules/serial/recheck-entry.ts`, `server/src/modules/serial/soft-delete.ts`, `server/src/modules/serial/events-append-only.test.ts`, `server/src/modules/files/service.ts`, `server/src/modules/dashboard/widgets/report.ts`, `server/src/server.ts`, `server/src/core/soft-delete-pending.ts` (jika perlu sinkronisasi `@n`)

- [ ] Buat migrasi tabel `serial_reports`, `serial_report_events`, kolom baru `serial_cases` (`report_id`, `unit_note`, `unit_photo_ids`, `removed_at`, `removed_by`, `removed_reason`), dan indeks `serial_cases_report_closed (report_id, closed_on)`.
- [ ] Perbarui `case-repo.ts` (satu-satunya tempat `UPDATE serial_cases`) untuk `reserveCaseNumber` lintas `serial_reports` + `serial_cases`, insert/update `unit_note`/`unit_photo_ids`/`report_id`, dan `markCaseRemovedStmt`.
- [ ] Buat `report-repo.ts` dengan statement `serial_reports` + `serial_report_events` + `backfillSerialReports`, dan panggil `backfillSerialReports` di `server.ts`.
- [ ] Perbarui `files/service.ts` (`readFile` dan `planAttachFiles`) untuk `'serialreport'` beserta penjaga CAS & isolasi lintas pemilik.
- [ ] Perbarui `serial/report.ts` dan `serial/act.ts` agar pembuatan kasus baru (1 unit) ikut membuat induk `serial_reports` serta mendukung opsional `photoIds` di `report_failure`, `service_diagnosis`, `declare_broken`.
- [ ] Perbarui `serial/soft-delete.ts` (tolak hapus serial aktif pada LP terbuka dengan menyebut nomor LP; tolak pulihkan serial lahir-dari-laporan yang dihapus karena dikeluarkan dari LP) dan `dashboard/widgets/report.ts` (`AND c.removed_at = ''`).
- [ ] Perbarui `recheck-entry.ts` (`lookupSerialsMany` menyertakan `custody`, `openCaseId`, `openReportId`, `openReportNumber` hanya untuk BU terbaca).
- [ ] Tambah tes migrasi, backfill idempoten, `files/service`, `soft-delete`, dan `dashboard/widgets/report`; jalankan guard `events-append-only.test.ts`, `soft-delete-guard.test.ts`, `index-names.test.ts`.

---

### Task 3: Layanan tulis & baca multi-unit LP + pendaftaran rute

**Files:**
- Create: `server/src/modules/serial/report-validate.ts`, `server/src/modules/serial/report-create.ts`, `server/src/modules/serial/report-manage.ts`, `server/src/modules/serial/report-batch.ts`, `server/src/modules/serial/report-read.ts`
- Create tests: `server/src/modules/serial/report-multi.test.ts`, `server/src/modules/serial/report-batch.test.ts`
- Modify: `server/src/modules/serial/validate.ts`, `server/src/modules/serial/case-list.ts`, `server/src/modules/serial/routes.ts`, `server/src/http/body.test.ts`, `shared/api-contract.snapshot.json`

- [ ] Implementasi `report-validate.ts` (tolak gambar inline `qcfile:` di catatan global/unit/batch; batas 100 unit, 10 foto LP, 5 foto unit/event, `unitNoteMax` 2.000, `removeReasonMax` 500; validasi per-row `broken`).
- [ ] Implementasi `report-create.ts` (`serialReports.create`): atomik, idempoten `clientId`, 1 nomor LP CAS, campur unit lama/baru/pair, klaim foto LP + per unit.
- [ ] Implementasi `report-manage.ts` (`update`, `updateUnit`, `note`, `addUnits`, `removeUnits`): hak `serial: edit` vs `serialservice: edit`, batas 100 unit, guard belum pernah `send` & bukan unit aktif terakhir, log `serial_report_events` + `audit_log` + `removed_from_report` / soft-delete report-born unit.
- [ ] Implementasi `report-batch.ts` (`actBatch`, `serviceBatch`): atomik lewat `runRecordBatch`, idempoten `<clientId>:<serialId>`, terima otomatis dari `transit`, per-row `stage`/`message`/`photoIds` + `batchMessage`, 1 job `serial_alert` per batch `Rusak`, stiker cek ulang per unit.
- [ ] Implementasi `report-read.ts` (`list`, `get`): daftar Per laporan + filter `status`/`statuses`/BU/search nomor LP & SN, detail LP termasuk fallback redirect legacy `caseId`, status & progress servis terakhir, `canRemove`, dan pengelompokan riwayat gabungan.
- [ ] Perbarui `case-list.ts` (`Per unit` + `reportId`/`reportNumber`/`unitNote`/`statuses`, sembunyikan unit dikeluarkan kecuali filter selesai) & daftarkan rute di `routes.ts`.
- [ ] Lengkapi `server/src/http/body.test.ts`, jalankan `bun run api:snapshot`, dan verifikasi tes server + `audit-target.test.ts` + `soft-delete-guard.test.ts` -> hijau.

---

### Task 4: Tautan publik v2/v1, rute berkas publik, dan surel batch "Serial Number rusak"

**Files:**
- Modify: `server/src/modules/serial/public-link.ts`, `server/src/modules/serial/public-routes.ts`, `server/src/modules/serial/alert-job.ts`
- Modify/Add tests: `server/src/modules/serial/public-routes.test.ts`, `server/src/modules/serial/alert-job.test.ts`

- [ ] Tambah penandatangan & verifikasi token `v2.<reportId>.<sig>` di `public-link.ts` tanpa tanggal kedaluwarsa tertanam, tetap memverifikasi token `v1`.
- [ ] Perbarui `public-routes.ts` untuk `GET /serial-reports/:token` (multi-unit LP, cek masa berlaku terbuka atau 60 hari WIB setelah penutupan unit terakhir, DTO putih tanpa email/stok/id internal) dan `GET /serial-reports/:token/files/:fileId` (melayani `serialreport` LP, `unit_photo_ids` unit hidup tak dikeluarkan, `data_json.photoIds` kejadian unit hidup tak dikeluarkan, dan pesan kejadian lama).
- [ ] Perbarui `alert-job.ts` untuk mendukung input batch multi-unit & legacy 1 unit: tata letak `email-layout.ts`, subjek tunggal vs jamak, tabel `Unit dinyatakan rusak` dengan catatan & jumlah foto unit, CTA `Buka laporan` dengan token `v2`.
- [ ] Verifikasi tes `public-routes.test.ts`, `alert-job.test.ts`, dan seluruh test suite `server/` & typecheck -> hijau.

---

### Task 5: Editor tanpa gambar + autocomplete `@` mention & sorotan Markdown

**Files:**
- Modify: `web/src/modules/markdown/wysiwyg-editor.tsx`, `web/src/modules/markdown/wysiwyg-toolbar.tsx`, `web/src/modules/markdown/markdown-view.tsx`
- Create: `web/src/modules/serial/lib/mention-extension.ts`, `web/src/modules/serial/components/mention-list.tsx`, serta tesnya.

- [ ] Tambah prop `allowImages?: boolean` pada `WysiwygEditor` & `WysiwygToolbar` sehingga catatan laporan/unit/aksi dapat menonaktifkan gambar tanpa mengunci checkbox taskList.
- [ ] Tambah prop `mentions?: { serials: ReadonlySet<string>; onMentionClick?: (serial: string) => void }` pada `MarkdownView` tanpa `rehype-raw` (aman XSS).
- [ ] Buat `mention-extension.ts` (`@tiptap/suggestion`, `allowSpaces: true`, portal `document.body`, `placement: 'auto' | 'top'`, auto-close saat kosong / Esc / newline) & `mention-list.tsx` (menampilkan `Serial` + `Item`).

---

### Task 6: Form Lapor Rusak banyak unit (`/serial/report`) & keselarasan dialog Lapor tunggal

**Files:**
- Modify: `web/src/modules/serial/keys.ts`, `web/src/modules/serial/queries.ts`, `web/src/modules/serial/components/report-page.tsx`, `web/src/modules/serial/components/act-dialog.tsx`, `web/src/routes/_app/serial/report.tsx`
- Create: `web/src/modules/serial/components/report-photo-gallery.tsx`, `web/src/modules/serial/components/unit-note-dialog.tsx`, `web/src/modules/serial/components/unit-photo-dialog.tsx`, `web/src/modules/serial/components/unit-chips-list.tsx`

- [ ] Tambah `serialReportKeys` dan hooks React Query untuk seluruh rute `serialReports.*`.
- [ ] Bangun `ReportPhotoGallery` (menggabungkan foto global LP + foto per unit dengan badge `Tipe · Serial`, sinkron hapus), `UnitNoteDialog` (`WysiwygEditor` tanpa gambar, judul `Tipe · Serial`), `UnitPhotoDialog` (maks. 5 foto), dan `UnitChipsList` (badge `Tipe · Serial` + tombol `×`).
- [ ] Bangun ulang `report-page.tsx` sesuai spek & mockup: header BU (auto-isi & terkunci saat ada >= 1 baris) + Tanggal tanpa field Lokasi; tabel scan/tempel Excel/kamera/pair dengan Lokasi per baris untuk unit baru (`lockedLocationOf`), catatan unit & tombol foto per baris, galeri foto gabungan, catatan laporan sticky-bottom dengan `@mention` menghadap atas (dan bar ringkas lipat/buka di ponsel), validasi mention tak dikenal, `leaveBlocker`, simpan atomik -> buka halaman LP.
- [ ] Selaraskan `act-dialog.tsx` (`report`, `diagnosis`, `declare_broken`) dengan catatan tanpa gambar + lampiran foto terpisah.

---

### Task 7: Halaman detail LP (`/serial/reports/$caseId`), dialog aksi massal/kelola, dan daftar/publik/guard hapus

**Files:**
- Modify: `web/src/modules/serial/components/case-detail-page.tsx`, `web/src/routes/_app/serial/reports/$caseId.tsx`, `web/src/modules/serial/components/case-list-page.tsx`, `web/src/routes/_app/serial/reports/index.tsx`, `web/src/modules/serial/components/public-report-page.tsx`, `web/src/modules/serial/components/serial-detail-page.tsx`, `web/src/modules/serial/components/serial-list-page.tsx`, `web/src/modules/serial/components/case-card.tsx`, `web/src/routes/_app/serial/$serialId/index.tsx`
- Create: `report-service-batch-dialog.tsx`, `report-qc-batch-dialog.tsx`, `report-add-units-dialog.tsx`, `report-remove-units-dialog.tsx`, `report-edit-dialog.tsx`, `report-note-dialog.tsx`

- [ ] Implementasi `case-detail-page.tsx` dengan pengalihan `$caseId` lama, ringkasan LP & hasil, catatan global editable (**Ubah** bagi QC & Servis saat terbuka) dengan sorotan `@mention` yang menggulir ke unit, galeri foto gabungan, tabel unit + aksi cepat per baris + ringkasan progress servis terakhir + catatan/foto per baris + pemilihan campuran servis, `BulkBar`, dan linimasa gabungan terkelompok.
- [ ] Implementasi keenam dialog LP: `ReportServiceBatchDialog` (tabel Update Servis campuran dengan pengisi cepat, per-row tahap/catatan/foto maks. 5/`×`, serta catatan global + `@mention`), `ReportQcBatchDialog` (`UnitChipsList` + `×`, stiker terkelompok per `(Item, BU)` pada cek ulang), `ReportAddUnitsDialog`, `ReportRemoveUnitsDialog` (`UnitChipsList` + konsekuensi + alasan wajib + tolak unit terakhir), `ReportEditDialog`, dan `ReportNoteDialog`.
- [ ] Implementasi sakelar `Per laporan / Per unit` + filter multi-select `Status unit` di `case-list-page.tsx`.
- [ ] Perbarui `public-report-page.tsx` untuk LP banyak unit, galeri foto ber-badge `Tipe · Serial`, catatan/foto per unit, dan linimasa gabungan.
- [ ] Perbarui `serial-detail-page.tsx`, `serial-list-page.tsx`, `case-card.tsx`, and `$serialId/index.tsx` (tautan ke LP induk + konfirmasi & penolakan jelas saat menghapus serial aktif di LP terbuka).

---

### Task 8: Tautan audit, panduan, changelog, dokumentasi, verifikasi browser, dan putaran review

**Files:**
- Modify: `web/src/modules/access/lib/audit-link.ts`, `web/src/modules/access/lib/audit-actions.ts`, `web/src/modules/guide/catalog/serial.ts`, `CLAUDE.md`
- Create: `server/changelog.d/20261217-laporan-rusak-banyak-unit.md`, `desktop/changelog.d/20261217-laporan-rusak-banyak-unit.md`, serta tes Vitest komponen/lib baru

- [ ] Perbarui `audit-link.ts`, `audit-actions.ts`, panduan tur `serial.ts`, `CLAUDE.md`, dan buat kedua fragmen changelog.
- [ ] Tulis tes Vitest menyeluruh untuk helper mention, form Lapor Rusak banyak unit, detail LP, dialog Update Servis bertabel, dialog QC/keluarkan unit, sakelar daftar, halaman publik, dan peringatan hapus serial aktif.
- [ ] Jalankan penuh `bun run check`, `bun run build`, `bun run api:snapshot -- --check`, dan `bun run changelog validate server|desktop`.
- [ ] Jalankan verifikasi browser end-to-end dengan `preview_*` terhadap server dev lokal.
- [ ] Jalankan 2 subagent review independen (Code Reviewer + Security Reviewer), perbaiki seluruh temuan sah beserta tes regresinya, dan verifikasi ulang `bun run check` + `bun run build`.
