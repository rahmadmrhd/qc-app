# Admin Country Lock: nama, folder, jalur router, pindah dan rename (rencana 2 dari 2)

> **Untuk agen pelaksana:** ikuti bagian "Cara menjalankan" di akhir dokumen (aturan pemilik: dua putaran, tanpa review per task, tiap putaran ditutup satu review independen dan putaran perbaikan). Langkah ditandai checkbox (`- [ ]`).

**Goal:** Berkas dan folder Country Lock dikelola seperti di komputer: nama tervalidasi, folder tersimpan, susunan router jump sama dengan web, dan pindah/rename/hapus memperbaiki rujukannya secara atomik.

**Architecture:** Aturan nama dan pencocokan rujukan hidup di `shared/` (murni, dipakai server dan web). Folder menjadi tabel `cl_folders`. Pindah, rename, dan hapus lewat dua rute (`pratinjau`, `terapkan`): satu fungsi murni menyusun rencana perubahan, penerapan menjalankannya dalam satu transaksi dengan kunci baris dan penanda usang.

**Tech Stack:** Bun + Hono + MariaDB (server), React + TanStack (web), Bun test dan Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-country-lock-profil-folder-design.md` (§5, §6, §6.1, §7, §12; urutan §11 butir 3).

## Sebelum mulai

- [ ] [PR 196](https://github.com/rahmadmrhd/qc-app/pull/196) (balapan penerbitan bundel) sudah ter-merge ke `dev`. Ia mengubah `bundle-service.ts` dan `repo.ts` yang juga diubah di sini.
- [ ] Rencana 1 (`2026-12-04-country-lock-profil-menu.md`) sudah selesai: `ScriptDraftDialog` dan menu berkas dari sana dipakai di sini.
- [ ] `git fetch origin`, lalu pindah ke dasar `origin/dev` terbaru. Nomor baris di rencana ini diambil SEBELUM PR 196 dan rencana 1: cari menurut nama fungsi.

## Global Constraints

- Tiap bagian jalur hanya boleh berisi `A-Z a-z`, angka, titik, `_`, dan `-`, ditambah larangan yang sudah ada (nama cadangan Windows, akhiran titik, panjang 200).
- Aturan nama baru adalah fungsi TERPISAH dari `validateClPath` (dipakai pembaca manifest desktop; jangan diperketat). Berlaku saat membuat, unggah, rename, pindah, impor, dan saat Terbitkan; berkas lama yang melanggar tetap terbaca dan isinya tetap bisa diubah.
- Komputer dan Router jump berbagi satu ruang nama berkas; folder disimpan per area. Folder tidak boleh berjalur sama dengan berkas mana pun. Dalam satu area dua folder tidak boleh beda hanya huruf besar/kecil.
- Jalur router = jalur web: `MIKROTIK/x.npk` ke `/temp/MIKROTIK/x.npk`. Rujukan dicocokkan jalur lengkap, peka huruf besar/kecil.
- `settings.json` tidak dapat dipindah, diganti nama, atau dihapus. Tidak ada timpa atau gabung folder. Bundel terbit tidak berubah dan tetap bisa diunduh. Bentuk manifest tidak berubah.
- Id dan riwayat revisi berkas tetap setelah pindah/rename.
- Centang di dialog Terbitkan dan Aktifkan ulang, verbatim: `Sudah saya siapkan di router`.
- Field Folder = `LinkField` + baris "Tambah folder"; kosong = akar area.
- Migrasi expand-only, dibuat dengan `bun run qc make:migration <nama>` (nama `YYYYMMDDHHMMSS_nama.sql`), idempoten. Tabel baru didaftarkan di `server/scripts/seed-data.ts`. Rute lama tetap kompatibel.
- Izin `countrylock: edit`; setiap perubahan tercatat di audit ber-`targetId`, labelnya di `web/src/modules/access/lib/audit-actions.ts`.
- Rute baru: kontrak, `API_ROUTES`, `API_GROUP_VERSIONS`, `api.test.ts`, `body.test.ts` (muatan terbesar), `routes.ts` termasuk union `CountryLockMethod`; lalu `bun run qc sync`.
- Teks UI Bahasa Indonesia dengan kata umum. Server dev (port 3000) jangan dimatikan. Jangan push atau membuat PR tanpa izin pemilik.
- Periksa: `bun run qc check:fast`; server (butuh MariaDB tes) `QC_TEST_SHARDS=1 bun run --cwd server test src/modules/countrylock`; web `bun run --cwd web test src/modules/countrylock-admin`; shared `bun run --cwd shared test`.

## Review Focus

1. Skrip disunting di tab lain selagi pratinjau terbuka: penerapan ditolak sebagai usang, tidak ada satu pun yang berubah (Task B2).
2. Rujukan yang mirip, misalnya `/temp/a.npk.bak` saat `a.npk` diganti nama: tidak ikut diubah (Task B1).
3. Skrip menyusun jalur dari variabel (`/temp/MIKROTIK/$f`) saat folder diganti nama: skripnya disebut di peringatan dan teksnya tidak diubah (Task B1).
4. Daftar perubahan router gagal dimuat di dialog Terbitkan: tombol tetap nonaktif, bukan dianggap tanpa perubahan (Task A7).
5. Editor punya perubahan belum disimpan saat pengguna mau rename, pindah, atau hapus: aksinya nonaktif dengan alasan, isian tidak hilang (Task B4).

---

# Putaran A: nama, jalur router, folder

Selama putaran B belum masuk, nama lama yang melanggar masih bisa diterbitkan: penolakan `INVALID_PATH` untuk aturan baru sengaja dipasang di Task B3, bersamaan dengan aksi Ganti nama yang dibutuhkan untuk memperbaikinya.

### Task A1: Teks bundel terbit disajikan menurut isinya

Harus masuk sebelum ada rute rename: sekarang `public-routes.ts` mencari teks lewat `JOIN cl_files f ON f.path = b.path`, sehingga rename membuat bundel terbit tak bisa diunduh.

**Files:**
- Modify: `server/src/modules/countrylock/public-routes.ts:100-105`
- Create: migrasi `cl_revisi_sha`
- Test: `server/src/modules/countrylock/public-routes.test.ts`

- [ ] **Step 1: Tes (gagal dulu):**

```ts
test('teks bundel terbit tetap terunduh setelah jalur berkasnya berubah', async () => {
  const { scriptSha } = await publishBundle();
  await env.DB.prepare('UPDATE cl_files SET path = ?, path_key = ? WHERE path = ?')
    .bind('mikrotik/lain.rsc', 'mikrotik/lain.rsc', 'mikrotik/AC.rsc')
    .run();
  const res = await get(`/files/${scriptSha}`, auth);
  expect(res.status).toBe(200);
  expect(new TextDecoder().decode(await readBytes(res))).toBe(SCRIPT);
});
```

- [ ] **Step 2: Jalankan** `bun run --cwd server test src/modules/countrylock/public-routes.test.ts`, GAGAL (404).
- [ ] **Step 3: Implementasi.** Query: `SELECT text_body AS body FROM cl_revisions WHERE sha256 = ? AND text_body IS NOT NULL LIMIT 1` (pemeriksaan "dirujuk bundel" di atasnya tetap). Migrasi: `CREATE INDEX IF NOT EXISTS cl_revisions_sha ON cl_revisions (sha256);`
- [ ] **Step 4: Jalankan** tes yang sama, LULUS.
- [ ] **Step 5: Commit** `fix(countrylock): unduhan teks bundel tak bergantung pada jalur berkas`

### Task A2: Aturan nama baru

**Files:**
- Modify: `shared/countrylock-bundle.ts` (di bawah `validateClPath`)
- Modify: `server/src/modules/countrylock/files-service.ts` (cabang berkas baru `saveClFile`), `upload-service.ts` (`startClUpload` bila belum ada berkas hidup di jalur itu), `import-service.ts` (hanya berkas yang akan DIBUAT)
- Modify: `web/src/modules/countrylock-admin/components/add-file-dialog.tsx`, `binary-upload.tsx` (hanya bila tanpa `fixedPath`), `script-draft-dialog.tsx`
- Create: `server/test-support/countrylock-files.ts`
- Test: `shared/countrylock-bundle.test.ts`, `files-service.test.ts`, `upload-service.test.ts`, `import-service.test.ts`, `add-file-dialog.test.tsx`

**Interfaces:**
- Produces:
  - `CL_NAME_MESSAGE = 'Nama hanya boleh berisi huruf (A-Z), angka, titik, garis bawah (_), dan tanda hubung (-)'`
  - `validateNewClPath(path: string): string | null` (hasil `validateClPath` dulu, lalu `CL_NAME_MESSAGE` bila ada bagian di luar `^[A-Za-z0-9._-]+$`)
  - `sanitizeClPath(path: string): string` (tiap karakter di luar `A-Za-z0-9._/-` menjadi `-`)
  - `seedClFile(env: TestEnv, file: { path: string; role: ClFileRole; text: string }): Promise<string>` (menyisipkan berkas lama tanpa validasi, mengembalikan id)

- [ ] **Step 1: Tes shared (gagal dulu):**

```ts
test.each(['a b.rsc', 'a"b.rsc', "a'b", 'a(1).npk', 'a;b', 'a,b', 'é.rsc', 'dir x/a.rsc', '$a'])(
  'validateNewClPath menolak %s', (path) => expect(validateNewClPath(path)).not.toBeNull(),
);
test('aturan lama tetap berlaku dan pembaca manifest tidak diperketat', () => {
  expect(validateNewClPath('MIKROTIK/customblock-ac_v2.npk')).toBeNull();
  expect(validateNewClPath('CON.txt')).toBe(validateClPath('CON.txt'));
  expect(validateClPath('a b.rsc')).toBeNull();
});
test('sanitizeClPath', () => expect(sanitizeClPath('dir x/a (1).rsc')).toBe('dir-x/a--1-.rsc'));
```

- [ ] **Step 2: Tes server (gagal dulu):** berkas baru, sesi unggah baru, dan impor berkas baru bernama `a b.rsc` = `VALIDATION`; berkas lama (lewat `seedClFile`) masih bisa disimpan ulang isinya, diunggah gantinya, dan impor ulangnya tetap `skipped`.
- [ ] **Step 3: Jalankan** tes shared dan server countrylock, GAGAL.
- [ ] **Step 4: Implementasi.** `validate.ts` (tanpa keadaan) tetap memakai `validateClPath`; aturan baru dipasang di service, tempat diketahui apakah berkasnya baru. Web memakai `validateNewClPath` untuk nama yang diketik atau diunggah.
- [ ] **Step 5: Jalankan** tes shared, server countrylock, dan web countrylock-admin, LULUS.
- [ ] **Step 6: Commit** `feat(countrylock): validasi nama berkas baru`

### Task A3: Rujukan dicocokkan jalur lengkap

**Files:**
- Modify: `shared/countrylock-bundle.ts` (`scriptIssues`, `validateDraft`, `routerUsedBy`; hapus `DUPLICATE_ROUTER_NAME`), `shared/contract.ts:2038-2042` (komentar `usedBy`)
- Modify: web `lib/labels.ts` (`tempTargetOf`, `AREA_HINTS`), `lib/file-tree.ts` (hapus `routerNameProblem`), `components/script-panel.tsx`, `add-file-dialog.tsx`, `publish-dialog.tsx:18-21`, `used-by.tsx`
- Test: `shared/countrylock-bundle.test.ts`, `server/.../bundle-service.test.ts:112-243`, `lib/file-tree.test.ts`, `script-panel.test.tsx`, `publish-dialog.test.tsx:131-144`

**Interfaces:**
- Produces: `scriptIssues(path: string, analysis: ScriptAnalysis, routerPaths: ReadonlySet<string>): ClIssue[]`; `tempTargetOf(path: string): string` = `` `/temp/${path}` ``; `AddFileDialog` menerima `folder` dan `initialName` dari rujukan.

- [ ] **Step 1: Tes (gagal dulu):**
  - `'dua berkas router bernama sama di folder berbeda sah'`.
  - `'rujukan nama pendek ke berkas di dalam folder = TEMP_REF_MISSING; jalur lengkap sah'`.
  - `'berkas router di akar tetap sah dirujuk /temp/<nama>'`.
  - `'rujukan peka huruf besar/kecil'`.
  - `'routerUsedBy dan ORPHAN_ROUTER_FILE memakai jalur lengkap'`.
  - web: `'Unggah pada rujukan MIKROTIK/x.npk membuka dialog dengan folder MIKROTIK dan nama x.npk'`.
- [ ] **Step 2: Jalankan** tes shared dan web, GAGAL.
- [ ] **Step 3: Implementasi** menurut antarmuka di atas.
- [ ] **Step 4: Jalankan** tes shared, server countrylock, web countrylock-admin, LULUS.
- [ ] **Step 5: Commit** `change(countrylock): rujukan /temp memakai jalur lengkap`

### Task A4: Folder tersimpan (server)

**Files:**
- Create: migrasi `cl_folder`, `server/src/modules/countrylock/folders-service.ts`, `folders-service.test.ts`
- Modify: `repo.ts`, `files-service.ts`, `upload-service.ts`, `import-service.ts`, `routes.ts`, `server/src/server.ts` (blok `options.prepare`), `server/scripts/seed-data.ts`, `shared/countrylock-bundle.ts`, `shared/contract.ts`, `shared/api.ts`, `shared/api-versions.ts`, audit labels

Skema (gaya `0046`): `cl_folders(id CHAR(26) PK, area VARCHAR(10), path VARCHAR(200), path_key VARCHAR(200), created_at, updated_at, UNIQUE cl_folders_area_path (area, path_key))`. Tanpa `removed_at`: folder yang dihapus hilang permanen.

**Interfaces:**
- Produces:
  - shared: `type ClArea = 'computer' | 'router'`; `areaOfRole(role: ClFileRole): ClArea`; `parentFolders(path: string): string[]` (`'a/b/c'` ke `['a','a/b']`); `applyFolderCasing(path: string, folders: readonly string[]): string` (bagian induk ditulis mengikuti folder yang sudah ada)
  - kontrak: `ClFolderDto { id: string; area: ClArea; path: string; updatedAt: string }`, `CreateClFolderInput { area: ClArea; path: string }`
  - rute: `clFolders.list` `GET /countrylock/folders`; `clFolders.create` `POST /countrylock/folders` (201)
  - repo: `listFolders(db)`, `ensureFolderStmts(db, area, folders, now)` (sisip bila belum ada), `folderCasingGuardStmts(db, area, folders)` (setiap folder harus ada dengan penulisan persis, selain itu `CAS_FAIL_SQL`), `folderFileGuardStmts(db, paths)` (folder baru tak boleh sama jalur dengan berkas hidup, dan berkas baru tak boleh sama jalur dengan folder area mana pun)
  - service: `listClFolders(env)`, `createClFolder(env, input, actor)`, `backfillClFolders(env): Promise<{ inserted: number }>`

- [ ] **Step 1: Tes (gagal dulu):**
  - `'membuat A/B ikut membuat A'`; `'folder yang sama, beda huruf, ditolak CONFLICT'`; `'nama folder a b ditolak VALIDATION'` (`createClFolder` memakai `validateNewClPath`).
  - `'berkas baru memakai penulisan folder yang ada'`: ada folder `MIKROTIK`, simpan `mikrotik/x.rsc`, hasil `path` = `MIKROTIK/x.rsc`. Sama untuk unggah dan impor (termasuk `scriptPath` firmware hasil impor).
  - `'folder tak boleh sama jalur dengan berkas, area mana pun'`, dan sebaliknya.
  - `'jalur folder yang sama boleh ada di dua area'`.
  - `'folder tetap ada setelah berkas terakhirnya dihapus'`.
  - `'backfill membuat folder dari berkas lama dan idempoten'` (`seedClFile` `a/b/c.rsc`: `inserted` 2 lalu 0).
  - `'dua pembuatan serentak Os/x dan os/y tidak menghasilkan dua penulisan'` (`Promise.all`; boleh salah satu gagal usang; setiap berkas hidup memakai penulisan folder yang tersimpan).
  - rute: `countrylock: view` = `FORBIDDEN`; audit `countrylock.folder_create`.
- [ ] **Step 2: Jalankan** `QC_TEST_SHARDS=1 bun run --cwd server test src/modules/countrylock`, GAGAL.
- [ ] **Step 3: Implementasi.** Setiap jalur pembuatan berkas (simpan baru, selesai unggah, impor) menerapkan `applyFolderCasing`, memasang `ensureFolderStmts` dan kedua penjaga di `batch()` yang sama. `cl_folders_area_path` masuk `CL_CONFLICTS` (`'Folder sudah ada'`). `backfillClFolders` dipanggil di `server.ts` dalam `try/catch` seperti backfill lain. Bila `soft-delete-guard` gagal karena posisi bergeser: `bun run qc guard:soft-delete --update`.
- [ ] **Step 4: Jalankan** tes server countrylock, `seed.test.ts`, `migrate.test.ts`, tes shared, `bun run qc sync`, `bun run qc check:fast`, LULUS.
- [ ] **Step 5: Commit** `feat(countrylock): folder tersimpan di server`

### Task A5: Folder di web

**Files:**
- Modify: `web/src/components/combobox.tsx:53` (`onCreate?: (query: string) => void`; pemanggil lama tak berubah)
- Create: `components/folder-field.tsx`, `components/new-folder-dialog.tsx`
- Modify: `queries.ts`, `lib/file-tree.ts` (hapus `folderSuggestions`), `files-page.tsx`, `add-file-dialog.tsx`, `binary-upload.tsx`, `script-draft-dialog.tsx`
- Test: `lib/file-tree.test.ts`, `files-page.test.tsx`, `add-file-dialog.test.tsx`

**Interfaces:**
- Consumes: Task A4.
- Produces: `clKeys.folders`, `foldersQueryOptions()`, `useCreateClFolder()`; `FolderField({ area, value, onChange, disabled }: { area: ClArea; value: string; onChange: (path: string) => void; disabled?: boolean })`; `NewFolderDialog({ open, onOpenChange, area, initialPath, onCreated }: { ...; initialPath: string; onCreated: (folder: ClFolderDto) => void })`; `buildFileTree(files, folders: readonly ClFolderDto[], collapsed, needle)`; `pathProblem(files, folders, path)`.

- [ ] **Step 1: Tes (gagal dulu):** `'pohon menampilkan folder kosong di areanya'`; `'Folder baru di area dan di folder memanggil clFolders.create dengan jalur induk'`; `'field Folder: pilih yang ada; mengetik yang belum ada lalu Tambah folder membuat dan memilihnya'`; `'Folder kosong = akar area'`.
- [ ] **Step 2: Jalankan** tes web countrylock-admin, GAGAL.
- [ ] **Step 3: Implementasi.** `FolderField` = `LinkField` `localFilter` atas folder area itu, `createLabel="folder"`, teks kosong "Akar area"; dialog folder baru di luar `<form>` induk. Mutasi berkas ikut menginvalidasi `clKeys.folders`.
- [ ] **Step 4: Jalankan** tes web countrylock-admin, tes `src/components`, `bun run qc check:fast`, LULUS.
- [ ] **Step 5: Commit** `feat(countrylock): folder di halaman Berkas dan dialog`

### Task A6: Impor menyesuaikan nama

**Files:**
- Modify: `lib/parse-legacy-config.ts:204-290`, `components/import-page.tsx:86-195, 346-375`
- Test: `lib/parse-legacy-config.test.ts`, `import-page.test.tsx`

**Interfaces:**
- Produces: `parseLegacyConfig(configText, files, brandIds, existingPaths: ReadonlySet<string> = new Set())`; hasilnya menambah `renames: { from: string; to: string }[]` dan `blockers: string[]`.

Aturan: jalur yang sudah ada di server persis sama dibiarkan. Selain itu disesuaikan dengan `sanitizeClPath`. Bila hasil penyesuaian bertabrakan dengan hasil lain atau dengan berkas yang ada, atau masih tidak lolos `validateNewClPath`, masuk `blockers` dan impor ditahan.

- [ ] **Step 1: Tes (gagal dulu):** `'nama bermasalah disesuaikan dan firmware mengikuti'` (`MIKROTIK/a b.rsc` ke `MIKROTIK/a-b.rsc`, `renames` dan `scriptPath`); `'tabrakan a b.rsc dengan a-b.rsc menahan impor'`; `'berkas lama bernama persis sama tidak disesuaikan'`; halaman: daftar `lama → baru` tampil dan tombol impor nonaktif selama ada `blockers`.
- [ ] **Step 2: Jalankan** kedua berkas tes, GAGAL.
- [ ] **Step 3: Implementasi.**
- [ ] **Step 4: Jalankan** tes web countrylock-admin, LULUS.
- [ ] **Step 5: Commit** `feat(countrylock): impor menyesuaikan nama berkas`

### Task A7: Daftar kerja router di Terbitkan dan Aktifkan ulang

**Files:**
- Create: migrasi `cl_bundle_file_id` (`ALTER TABLE cl_bundle_files ADD COLUMN IF NOT EXISTS file_id CHAR(26) NOT NULL DEFAULT '';`)
- Create: `web/src/modules/countrylock-admin/components/router-checklist.tsx`
- Modify: `repo.ts` (`insertBundleFilesStmt`), `bundle-service.ts` (`computeDraft`, `writeBundle`, `reactivateClBundle`, `clBundleDetail`), `server.ts`, `shared/contract.ts`, `shared/countrylock-bundle.ts`, `publish-dialog.tsx`, `bundle-view.tsx`
- Test: `shared/countrylock-bundle.test.ts`, `bundle-service.test.ts`, `publish-dialog.test.tsx`, `bundles-page.test.tsx`

**Interfaces:**
- Produces:
  - `interface ClRouterFileRef { fileId: string; path: string; sha256: string }`
  - `type ClRouterChange = { kind: 'added' | 'replaced' | 'removed'; path: string } | { kind: 'moved'; path: string; from: string }`
  - `routerChanges(previous: readonly ClRouterFileRef[] | null, next: readonly ClRouterFileRef[]): ClRouterChange[]` (cocokkan menurut `fileId` bila keduanya terisi, sisanya menurut `path`; pindah sekaligus isi berubah menghasilkan dua butir; urut `path` dengan perbandingan biasa)
  - `ClBundleDetailDto.files[].fileId?: string`
  - `backfillBundleFileIds(env): Promise<{ updated: number }>` (isi `file_id` kosong dari revisi ber-sha256 sama pada berkas berjalur sama; dipanggil saat start)
  - `RouterChecklist({ changes, checked, onCheckedChange }: { changes: ClRouterChange[]; checked: boolean; onCheckedChange: (checked: boolean) => void })`

- [ ] **Step 1: Tes shared (gagal dulu):**

```ts
test('routerChanges membedakan pindah, ganti isi, hapus, dan tambah', () => {
  const previous = [
    { fileId: '1', path: 'a.npk', sha256: 'x' },
    { fileId: '2', path: 'b.cfg', sha256: 'y' },
    { fileId: '3', path: 'c.bin', sha256: 'z' },
  ];
  const next = [
    { fileId: '1', path: 'MIKROTIK/a.npk', sha256: 'x' },
    { fileId: '2', path: 'b.cfg', sha256: 'y2' },
    { fileId: '4', path: 'd.bin', sha256: 'q' },
  ];
  expect(routerChanges(previous, next)).toEqual([
    { kind: 'moved', from: 'a.npk', path: 'MIKROTIK/a.npk' },
    { kind: 'replaced', path: 'b.cfg' },
    { kind: 'removed', path: 'c.bin' },
    { kind: 'added', path: 'd.bin' },
  ]);
  expect(routerChanges(null, next).map((c) => c.kind)).toEqual(['added', 'added', 'added']);
});
```

- [ ] **Step 2: Tes server (gagal dulu):** `'bundel terbit dan aktif ulang menyimpan file_id'`; `'backfill mengisi file_id bundel lama dan idempoten'`.
- [ ] **Step 3: Tes web (gagal dulu):** `'perubahan berkas router tampil dan Terbitkan nonaktif sampai dicentang "Sudah saya siapkan di router"'`; `'tanpa perubahan router tidak ada daftar dan centang'`; `'belum ada bundel: semua tampil sebagai ditambah'`; `'gagal memuat bundel terakhir: Terbitkan nonaktif, ada Coba lagi'`; Aktifkan ulang membandingkan bundel yang dipilih dengan bundel terakhir.
- [ ] **Step 4: Jalankan** ketiganya, GAGAL.
- [ ] **Step 5: Implementasi.** Hanya berkas `role === 'router'`. Bundel pembanding = nomor tertinggi (disegarkan saat dialog dibuka). Teks butir: `Ditambah: /temp/x`, `Pindah/ganti nama: /temp/a → /temp/b`, `Isi diganti: /temp/x`, `Dihapus: /temp/x`. Di bawah daftar: `Urutan aman: salin dulu ke tempat baru di router (yang lama dibiarkan), terbitkan, lalu hapus yang lama setelah semua komputer memakai bundel baru.` Server tidak menolak klien yang tidak mencentang.
- [ ] **Step 6: Jalankan** tes shared, server countrylock, web countrylock-admin, `bun run qc check:fast`, LULUS.
- [ ] **Step 7: Commit** `feat(countrylock): konfirmasi perubahan berkas router sebelum terbit`

### Task A8: Dokumen dan pemeriksaan putaran A

- [ ] **Step 1:** Spek bundel: UBAH §9 butir 14 (jalur router = jalur web; `DUPLICATE_ROUTER_NAME` tidak ada lagi; folder tersimpan) dan tambahkan catatan fase 5 spek §6 ke §5.8. Sebut tanggal 2026-12-04, disetujui pemilik produk, dan alasannya. `CLAUDE.md` butir "Bundel Country Lock". `docs/e2e-checklist-desktop.md` bagian L: skrip merujuk berkas di folder; uji `scp` (Ubiquiti) dan `/tool fetch src-path` (Mikrotik) dari dalam folder di satu perangkat sebelum berkas router dipindah ke folder pada pemakaian nyata.
- [ ] **Step 2:** `bun run qc make:changelog both -m "feat(countrylock): folder tersimpan dan susunan router mengikuti web"`, validasi kedua komponen.
- [ ] **Step 3:** `bun run qc sync --check`, `bun run qc check:fast`, tes shared, web, server countrylock, desktop; semuanya LULUS.
- [ ] **Step 4: Commit** `docs(countrylock): folder dan jalur router`
- [ ] **Step 5:** Review putaran A (lihat "Cara menjalankan").

---

# Putaran B: pindah, rename, hapus

### Task B1: Rencana operasi (fungsi murni)

**Files:**
- Modify: `shared/countrylock-bundle.ts`, `shared/contract.ts`
- Create: `server/src/modules/countrylock/operation-plan.ts`, `operation-plan.test.ts`

**Interfaces:**
- Produces (shared):

```ts
export interface ClRewriteLine { line: number; before: string; after: string }
export function rewriteTempRefs(text: string, moves: ReadonlyMap<string, string>): { text: string; lines: ClRewriteLine[] };

export type ClOperationTarget = { kind: 'file'; id: string } | { kind: 'folder'; area: ClArea; path: string };
export type ClOperation =
  | { type: 'move'; target: ClOperationTarget; toArea: ClArea; toPath: string } // rename = move
  | { type: 'delete'; target: ClOperationTarget };
export interface ClOperationPreviewDto {
  token: string;
  moves: { fileId: string; from: string; fromArea: ClArea; to: string; toArea: ClArea }[];
  removed: { fileId: string; path: string; area: ClArea }[];
  scripts: { path: string; lines: ClRewriteLine[] }[];
  firmwares: { id: string; label: string; from: string; to: string | null }[];
  routerWork: ClRouterChange[];
  warnings: string[];
  blockers: string[];
}
```

- Produces (server):

```ts
export interface ClPlanState {
  files: { id: string; path: string; role: ClFileRole; kind: 'text' | 'binary'; headRev: number; text: string | null }[];
  folders: { id: string; area: ClArea; path: string }[];
  firmwares: { id: string; label: string; scriptPath: string | null; updatedAt: string }[];
}
export interface ClPlan {
  preview: Omit<ClOperationPreviewDto, 'token'>;
  fileUpdates: { id: string; path: string; role: ClFileRole }[];
  fileRemovals: string[];
  rewrites: { fileId: string; text: string; message: string }[];
  firmwareUpdates: { id: string; scriptPath: string | null }[];
  folderRemovals: string[];
  folderCreates: { area: ClArea; path: string }[];
}
export function planClOperation(state: ClPlanState, operation: ClOperation): ClPlan;
export function planToken(state: ClPlanState, operation: ClOperation): Promise<string>;
```

Penghalang (teks persis): `settings.json tidak dapat dipindah, diganti nama, atau dihapus`; `Sudah ada berkas atau folder bernama <jalur>`; `Folder tidak dapat dipindah ke dalam dirinya sendiri`; `<jalur>: area Komputer hanya berisi teks`; `<jalur>: <pesan validateNewClPath>`; `<jalur>: skrip melebihi 200 KB setelah rujukannya diubah`. Bila ada satu penghalang, semua daftar perubahan di `ClPlan` kosong.

Peringatan: `Skrip firmware <label> dikosongkan karena <jalur> pindah ke Router jump`; `Skrip firmware <label> dikosongkan`; `Skrip <p> masih merujuk /temp/<lama>; ubah manual`; `Skrip <p> merujuk /temp/<lama> yang akan dihapus`; bila ada berkas router pindah atau dihapus: `Jalur yang disusun skrip lewat variabel tidak dapat dideteksi.` dan, untuk tiap skrip yang memuat rujukan berawalan folder lama (atau memuat `$`) tanpa berkas yang cocok, `Periksa skrip <p>: memuat /temp/<rujukan> tanpa berkas yang cocok`.

- [ ] **Step 1: Tes `rewriteTempRefs` (gagal dulu):**

```ts
test('hanya rujukan yang persis cocok yang diganti', () => {
  const moves = new Map([['a.npk', 'MIKROTIK/a.npk']]);
  const input = '/file print file=/temp/a.npk\n:put "/temp/a.npk.bak" /disk/temp/a.npk /temp/A.npk\n# unggah /temp/a.npk.';
  const out = rewriteTempRefs(input, moves);
  expect(out.text).toBe('/file print file=/temp/MIKROTIK/a.npk\n:put "/temp/a.npk.bak" /disk/temp/a.npk /temp/A.npk\n# unggah /temp/MIKROTIK/a.npk.');
  expect(out.lines.map((l) => l.line)).toEqual([1, 3]);
});
test('dua berkas bertukar rujukan sekaligus tidak saling menimpa', () => {
  const out = rewriteTempRefs('/temp/a /temp/b', new Map([['a', 'b'], ['b', 'c']]));
  expect(out.text).toBe('/temp/b /temp/c');
});
```

- [ ] **Step 2: Tes `planClOperation` (gagal dulu)**, tanpa basis data:
  - rename berkas router: `moves`, `scripts[].lines`, `routerWork` `moved`, `rewrites` dengan pesan menyebut `/temp/<lama> → /temp/<baru>` (maks. 200 karakter).
  - rename skrip: firmware mengikuti.
  - skrip Komputer ke Router jump: peran `router`, firmware dikosongkan + peringatan.
  - teks Router jump ke Komputer: peran `script`, skrip perujuk diberi peringatan, tanpa penulisan ulang.
  - biner Router jump ke Komputer: penghalang.
  - folder dengan subfolder kosong ikut pindah; ke dalam dirinya sendiri ditolak; satu isi yang terhalang menggagalkan semuanya.
  - rename folder hanya huruf besar/kecil (`mikrotik` ke `MIKROTIK`): tanpa penghalang; berkas, folder, dan rujukan ikut.
  - skrip memuat `"/temp/MIKROTIK/$f"` saat folder diganti nama: peringatan menyebut skrip itu, teksnya tidak berubah.
  - hapus folder: berkas dihapus, subfolder hilang, firmware dikosongkan, perujuk router diperingatkan.
  - target dipakai berkas atau folder lain (berkas: area mana pun) = penghalang; `settings.json` = penghalang.
  - `planToken` berubah bila `headRev`, jalur, peran, folder, atau `scriptPath` firmware berubah.
- [ ] **Step 3: Jalankan** `bun run --cwd shared test` dan `QC_TEST_SHARDS=1 bun run --cwd server test src/modules/countrylock/operation-plan.test.ts`, GAGAL.
- [ ] **Step 4: Implementasi.** `rewriteTempRefs` memakai `TEMP_REF_PATTERN` yang sama dengan `extractTempRefs` (titik di akhir dipertahankan), satu kali jalan. Folder induk tujuan mengikuti `applyFolderCasing` terhadap folder selain yang sedang dipindah. `planToken` = sha256 JSON kanonik dari keadaan (tanpa teks) dan operasinya.
- [ ] **Step 5: Jalankan** keduanya, LULUS.
- [ ] **Step 6: Commit** `feat(countrylock): susun rencana pindah, rename, dan hapus`

### Task B2: Penerapan atomik

**Files:**
- Create: `server/src/modules/countrylock/operations-service.ts`, `operations-service.test.ts`
- Modify: `repo.ts` (`FILES_FP_EXPR` memuat `f.path` dan `f.role`), `routes.ts`, kontrak, `shared/api.ts`, `shared/api-versions.ts` (grup `clOps`), audit labels

**Interfaces:**
- Consumes: Task B1.
- Produces: `previewClOperation(env, operation): Promise<ClOperationPreviewDto>`; `applyClOperation(env, input: { operation: ClOperation; token: string }, actor): Promise<{ moved: number; removed: number; rewritten: number }>`; rute `clOps.preview` `POST /countrylock/operations/preview` dan `clOps.apply` `POST /countrylock/operations`.

- [ ] **Step 1: Tes (gagal dulu):**
  - `'rename berkas router: id tetap, riwayat berlanjut, skrip dapat revisi baru'`.
  - `'skrip disunting setelah pratinjau: ditolak CONFLICT dan tidak ada yang berubah'`.
  - `'operasi berpenghalang ditolak VALIDATION tanpa perubahan'`.
  - `'dua penerapan serentak dengan penanda sama: tepat satu berhasil'`.
  - `'bundel terbit sebelum rename tetap sama dan teksnya terunduh'`.
  - `'rename murni mengubah sidik jari draf'` (penerbitan serentak tidak boleh menulis jalur lama).
  - rute: `countrylock: view` = `FORBIDDEN`; audit `countrylock.file_move`, `file_remove`, `folder_move`, `folder_remove` ber-`targetId`.
- [ ] **Step 2: Jalankan** tes itu, GAGAL.
- [ ] **Step 3: Implementasi.** `env.DB.transaction`: pernyataan pertama menaikkan penghitung `clpath`; lalu baca berkas hidup, folder, dan firmware dengan `FOR UPDATE`; hitung `planToken`, beda = `staleError('Data berubah sejak pratinjau. Periksa pratinjau yang baru.')`; ada penghalang = `VALIDATION`. Urutan tulis: hapus baris folder lama, sisip folder baru, perbarui berkas, tandai terhapus, revisi skrip, firmware, audit.
- [ ] **Step 4: Jalankan** tes server countrylock, tes shared, `bun run qc sync`, `bun run qc check:fast`, LULUS.
- [ ] **Step 5: Commit** `feat(countrylock): rute pratinjau dan penerapan operasi berkas`

### Task B3: Penjaga untuk penulis lain

**Files:**
- Create: migrasi `cl_upload_target` (`ALTER TABLE cl_uploads ADD COLUMN IF NOT EXISTS target_file_id CHAR(26) NOT NULL DEFAULT '';`)
- Modify: `repo.ts` (`advanceHeadStmt`), `files-service.ts` (`saveClFile`, `revertClFile`, `removeClFile`), `firmware-service.ts` (`saveClFirmware`), `upload-service.ts`, `shared/contract.ts` (`StartClUploadInput.replaceFileId?: string`), `shared/api.test.ts`, `shared/countrylock-bundle.ts` (`validateDraft`), web `binary-upload.tsx` dan pemanggil "Ganti berkas"
- Test: `files-service.test.ts`, `firmware-service.test.ts`, `upload-service.test.ts`, `shared/countrylock-bundle.test.ts`

**Interfaces:**
- Produces: `advanceHeadStmt(db, fileId, expected, next, now, path)` (juga menjaga `path`); `UPLOAD_TARGET_GONE = 'Berkas yang akan diganti sudah dipindah atau dihapus'`.

- [ ] **Step 1: Tes (gagal dulu):**
  - `'simpan dari editor usang setelah rename ditolak, tidak membuat berkas di jalur lama'`.
  - `'selesai unggah ganti setelah berkasnya dipindah ditolak, tidak membuat berkas baru'`, juga mulai unggah dengan `replaceFileId` yang jalurnya sudah berbeda.
  - `'menyimpan firmware yang skripnya baru dipindah ditolak'`.
  - `'hapus berkas skrip mengosongkan skrip firmware'` (lewat rute lama `clFiles.remove`).
  - `'validateDraft: nama lama yang melanggar = INVALID_PATH dengan saran Ganti nama'`.
- [ ] **Step 2: Jalankan**, GAGAL.
- [ ] **Step 3: Implementasi.** `saveClFirmware` memasang penjaga `FOR UPDATE` bahwa skrip masih hidup di jalur itu. `startClUpload` mencatat `target_file_id`; `finishClUpload` menolak bila target hilang atau jalurnya berbeda dan menandai sesi `aborted`. `removeClFile` mengosongkan `script_path` firmware penunjuk dalam `batch()` yang sama (spek §7.5) berikut auditnya. Pesan `INVALID_PATH`: alasan dari `validateNewClPath` diikuti `. Gunakan aksi Ganti nama.`
- [ ] **Step 4: Jalankan** tes server countrylock, shared, web countrylock-admin, LULUS.
- [ ] **Step 5: Commit** `fix(countrylock): penulis lain menghormati pindah dan rename`

### Task B4: Dialog dan aksi di web

**Files:**
- Create: `web/src/modules/countrylock-admin/components/operation-dialog.tsx`, `operation-dialog.test.tsx`
- Modify: `queries.ts`, `files-page.tsx`, `file-editor-page.tsx`

**Interfaces:**
- Consumes: Task A5 (`FolderField`), Task B2.
- Produces: `usePreviewClOperation()`, `useApplyClOperation()` (menginvalidasi berkas, folder, firmware, draf); `type OperationIntent = { type: 'rename' | 'move' | 'delete'; target: ClOperationTarget; area: ClArea; path: string }`; `OperationDialog({ intent, onOpenChange, onDone }: { intent: OperationIntent | null; onOpenChange: (open: boolean) => void; onDone: () => void })`.

- [ ] **Step 1: Tes (gagal dulu):**
  - `'rename: isi nama, pratinjau menampilkan lama → baru, baris skrip, firmware, dan Kerjakan di router'`.
  - `'pindah: pilih area dan folder'`.
  - `'tanpa dampak: konfirmasi singkat'`.
  - `'ada penghalang: tombol terapkan nonaktif'`.
  - `'penerapan usang: pratinjau dihitung ulang dan pesannya tampil'`.
  - `'berkas dan folder punya aksi Ganti nama, Pindah, Hapus; settings.json tidak'`.
  - editor: `'selagi ada perubahan belum disimpan, aksi itu nonaktif dengan alasan'`.
- [ ] **Step 2: Jalankan**, GAGAL.
- [ ] **Step 3: Implementasi.** Dua langkah dalam satu dialog (isian, lalu pratinjau; hapus langsung pratinjau), `size="full-on-phone"`. Rename mengisi nama saja (folder induk tetap); pindah mengisi area (`Select`) dan folder (`FolderField`, dikosongkan saat area berganti) dengan nama tetap; `toPath` = folder tujuan + `/` + nama. `routerWork` tampil di bawah judul `Kerjakan di router`. Hapus lewat dialog ini, menggantikan `ConfirmDeleteDialog` lama di Berkas dan editor.
- [ ] **Step 4: Jalankan** `bun run --cwd web test src/modules/countrylock-admin` dan `bun run qc check:fast`, LULUS.
- [ ] **Step 5: Commit** `feat(countrylock): pindah, rename, dan hapus berkas serta folder`

### Task B5: Dokumen dan pemeriksaan putaran B

- [ ] **Step 1:** `CLAUDE.md` butir "Bundel Country Lock" (operasi, `clFiles.remove` mengosongkan skrip firmware). Spek bundel: UBAH butir yang bertentangan dengan §7 (hapus berkas, pesan `INVALID_PATH`). `docs/e2e-checklist-desktop.md` bagian L: rename berkas router lalu terbitkan dan inject.
- [ ] **Step 2:** `bun run qc make:changelog both -m "feat(countrylock): pindah, rename, dan hapus berkas serta folder"`, validasi kedua komponen.
- [ ] **Step 3:** `bun run qc sync --check`, `bun run qc check:fast`, seluruh tes shared, web, server countrylock, desktop; LULUS.
- [ ] **Step 4: Commit** `docs(countrylock): pindah dan rename berkas`
- [ ] **Step 5:** Review putaran B.

---

## Cara menjalankan (sesuai aturan pemilik)

Dua putaran (A lalu B), masing-masing: implementasi tanpa review per task (Task A1-A7 dan B1-B4 Sonnet, A8 dan B5 Haiku; subagent tidak boleh membuat subagent lain), satu review independen atas seluruh perubahan putaran (kesesuaian spek + skill `security-audit`, fokus: otorisasi rute baru, validasi jalur, balapan, dan unduhan publik), putaran perbaikan oleh implementer yang sama, lalu satu review atas diff perbaikan.
