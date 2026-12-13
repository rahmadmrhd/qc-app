# Admin Country Lock: halaman Berkas, editor, unggah, dan terbit — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Delapan perbaikan admin Country Lock yang disetujui pemilik produk pada 2026-12-05.

**Architecture:** Aturan "berkas yang ikut bundel" menjadi satu fungsi murni di `shared/` yang dipakai server (terbit) dan web (tampilan). Pindah dan hapus massal memakai rute baru; rencananya menyusun letak tiap sasaran berurutan di keadaan dalam memori, lalu menghitung dampak sekali dari keadaan asli. Sisanya perubahan web.

**Tech Stack:** Bun, Hono, MariaDB, React, TanStack, shadcn, CodeMirror 6 (+ `@codemirror/search`).

**Spec:** `docs/superpowers/specs/2026-12-05-country-lock-berkas-ui-design.md`

**Cara mengerjakan (sudah ditetapkan pemilik produk):** semua task dikerjakan sesi ini tanpa review per task; sesudahnya satu review independen oleh subagent **Opus** beserta skill `security-audit`.

## Global Constraints

- Kontrak API hanya ditambah; `clOps.preview` dan `clOps.apply` tidak berubah bentuk maupun perilaku (kecuali tambahan peringatan).
- Tanpa migrasi basis data. Tanpa perubahan manifest bundel dan desktop.
- Warna hanya dari token tema (`-text` untuk teks dan garis); kontras AA terang dan gelap.
- Pilihan memakai kit yang ada (`useRowSelection`, `useRangeSelect`, `useLongPressSelect`, `BulkBar`); tanpa `<select>` bawaan; tanpa `<input type="file">` baru.
- Teks UI Indonesia dengan kata umum; "Router jump" tidak pernah disebut "temp" saja.
- `shared/` tetap murni.
- Tiap potongan JS ≤ 600 KB gzip.
- Komit lokal saja; tanpa push dan PR tanpa izin. Jangan menyentuh server dev port 3000, dan jangan `bun run build` di worktree lain.

## Review Focus

1. Berkas teks Router jump saling merujuk melingkar tanpa skrip yang memakainya: keduanya tidak ikut, dan penelusuran berhenti (Task 1).
2. Pindah massal ke dalam folder yang ikut dipilih, atau satu penghalang di antara banyak sasaran: tidak ada satu pun yang berubah (Task 7).
3. Satu kiriman unggah gagal di antara yang dilewati: dialog tetap terbuka, baris dilewati hilang, baris gagal tetap ada (Task 9).
4. Baris skrip sangat panjang di pratinjau: diff tidak membekukan halaman (Task 6).
5. Ctrl+S ditekan dua kali cepat: hanya satu revisi (Task 10).

---

### Task 0: Periksa lingkungan

**Files:** tidak ada yang diubah.

- [ ] **Step 1:** `bun install` di worktree ini bila `node_modules` belum lengkap.
- [ ] **Step 2:** `bun run qc list` — pastikan perintah `check:fast` ada; catat bila namanya lain.
- [ ] **Step 3:** pastikan `server/.env.test` ada dan basis data tes terjangkau: `bun run --cwd server test src/modules/countrylock`. Expected: PASS sebelum ada perubahan. Bila basis data tidak terjangkau, hentikan dan beri tahu pemilik sebelum Task 2.
- [ ] **Step 4:** `bun test shared/countrylock-bundle.test.ts` dan `bun run --cwd web test countrylock-admin` (atau bentuk yang ditunjukkan `web/package.json`). Expected: PASS.

### Task 1: Fungsi murni isi bundel

**Files:**
- Modify: `shared/countrylock-bundle.ts` (`validateDraft`, `routerUsedBy`)
- Test: `shared/countrylock-bundle.test.ts`

**Interfaces — Produces:**
```ts
export const NOT_IN_BUNDLE_CODE = 'NOT_IN_BUNDLE';
export interface ClBundleMembership {
  included: ReadonlySet<string>; // jalur persis
  excluded: { path: string; role: ClFileRole; reason: string }[]; // urut jalur
}
export function bundleMembership(
  files: readonly ClDraftFile[], firmwares: readonly ClFirmwareRef[],
): ClBundleMembership;
```
Aturan (spek §5.8): `settings.json` selalu ikut; skrip yang `pathKey`-nya sama dengan `scriptPath` sebuah firmware; berkas router yang jalur persisnya dirujuk skrip ikut atau berkas teks router ikut, berantai dengan daftar yang sudah dikunjungi. Alasan: skrip = `belum dipasang ke firmware mana pun`; router = `tidak dirujuk skrip atau berkas router yang ikut bundel`.

`routerUsedBy` (tanda tangan tetap) menelusuri rantai yang sama per firmware, sehingga berkas router yang ikut selalu punya daftar tak kosong.

`validateDraft`:

| Temuan | Berkas ikut | Berkas tidak ikut |
|---|---|---|
| `INVALID_PATH`, temuan `scriptIssues`, `sendableIssues` | seperti sekarang | `warning` |
| `DUPLICATE_PATH_CASE` | `error` bila kedua berkas ikut | selain itu `warning` |
| `FILE_FOLDER_CLASH` | `error` bila berkas dan sedikitnya satu isi "folder"-nya ikut | selain itu `warning` |
| `TEMP_REF_MISSING` dari berkas teks router yang ikut | `warning`, pesan `Berkas router merujuk /temp/<ref> tetapi berkas router itu tidak ada`, ber-`ref` | tidak diperiksa |
| `NOT_IN_BUNDLE` (`warning`, pesan `Tidak ikut bundel: <alasan>`) | — | satu per berkas |

`ORPHAN_ROUTER_FILE` dihapus. Temuan firmware dan pengaturan tidak berubah.

- [ ] **Step 1: Tes gagal** (tambahkan, dan ganti tes `ORPHAN_ROUTER_FILE`):
```ts
test('skrip tanpa firmware dan berkas yang hanya dirujuknya tidak ikut', () => {
  // firmware -> 'a.rsc' (merujuk /temp/MT/x.cfg); 'MT/x.cfg' teks merujuk /temp/y.npk; 'lain.rsc' merujuk /temp/z.npk
  expect([...bundleMembership(files, [FIRMWARE]).included].sort())
    .toEqual(['MT/x.cfg', 'a.rsc', 'settings.json', 'y.npk']);
  expect(bundleMembership(files, [FIRMWARE]).excluded.map((f) => f.path)).toEqual(['lain.rsc', 'z.npk']);
});
test('rujukan router melingkar tanpa skrip tidak ikut dan tidak menggantung', ...); // a.cfg <-> b.cfg
test('rujukan melingkar yang dipakai skrip ikut sekali', ...);
test('kesalahan skrip yang tidak ikut menjadi peringatan', ...); // {tidakAda} dan /temp/hilang: severity 'warning'
test('rujukan hilang di berkas teks router yang ikut hanya peringatan', ...);
test('bentrok huruf besar/kecil antara yang ikut dan tidak = peringatan', ...);
test('routerUsedBy mengikuti rantai lewat berkas teks router', ...); // used.get('y.npk') -> ['AC']
```
- [ ] **Step 2:** `bun test shared/countrylock-bundle.test.ts` — FAIL.
- [ ] **Step 3:** implementasi. Periksa dulu `server/src/modules/jobs/sheets-export.ts` (muncul di pencarian `ORPHAN_ROUTER_FILE|belum dirujuk`) dan sesuaikan bila bergantung.
- [ ] **Step 4:** tes PASS.
- [ ] **Step 5:** komit `feat(countrylock): aturan berkas yang ikut bundel`.

### Task 2: Server menerbitkan hanya berkas yang ikut

**Files:**
- Modify: `server/src/modules/countrylock/bundle-service.ts` (`computeDraft`), `server/src/modules/countrylock/operation-plan.ts` (`addEffects`)
- Test: `bundle-service.test.ts`, `operation-plan.test.ts`

**Interfaces — Consumes:** `bundleMembership`.

- `computeDraft`: `manifestFiles` (dan dengan itu hash, `changed`, isi bundel) hanya berkas `included`; `dto.files` tetap semua berkas draf. `reactivateClBundle` tidak berubah.
- `addEffects`: untuk berkas teks yang tetap berperan router dan merujuk jalur yang hilang atau berganti: hapus saja → `Berkas router <jalur> merujuk /temp/<ref> yang akan dihapus`; selain itu → `Berkas router <jalur> masih merujuk /temp/<ref>; ubah manual`. Isinya tidak ditulis ulang.

- [ ] **Step 1: Tes gagal:** terbit dengan satu skrip tanpa firmware yang berisi `{tidakAda}` berhasil dan manifest tak memuatnya; menyunting berkas yang tidak ikut membuat `changed === false`; berkas yang pernah terbit lalu dilepas dari rujukan tidak ada di manifest baru; pindah berkas router yang dirujuk berkas teks router memberi peringatan di atas dan `rewrites` tidak memuat berkas router itu.
- [ ] **Step 2:** `bun run --cwd server test src/modules/countrylock` — FAIL pada tes baru.
- [ ] **Step 3:** implementasi.
- [ ] **Step 4:** PASS (termasuk `manifest-contract.test.ts` dan `public-routes.test.ts`).
- [ ] **Step 5:** komit `change(countrylock): bundel hanya memuat berkas yang dipakai`.

### Task 3: Tampilan berkas yang tidak ikut

**Files:**
- Modify: `components/publish-dialog.tsx`, `components/files-page.tsx` (`hintOf`), `components/used-by.tsx`, `components/script-panel.tsx` (atau berkas tempat `ScriptPanel` berada) di `web/src/modules/countrylock-admin/`
- Test: `publish-dialog.test.tsx`, `files-page.test.tsx`, `file-editor-page.test.tsx`

Daftar berkas tidak ikut = `draft.issues` berkode `NOT_IN_BUNDLE` (tanpa perubahan kontrak).

- Dialog Terbitkan: baris "Isi bundel: `<n>` berkas, `<m>` firmware" (n tanpa yang tidak ikut); bagian berjudul **Tidak ikut bundel** berisi jalur dan alasan; temuan `NOT_IN_BUNDLE` tidak diulang di daftar peringatan; `routerRefsOf` hanya atas berkas yang ikut; deskripsi dialog: "Bundel memuat revisi terbaru berkas yang dipakai firmware beserta rujukannya, dan tidak dapat diubah setelah terbit."
- Baris berkas router tanpa pemakai: `<tujuan> · tidak ikut bundel`. `UsedBy` kosong: "Tidak ikut bundel: belum dirujuk skrip atau berkas router yang dipakai".
- Panel skrip: bila path-nya `NOT_IN_BUNDLE` di draf, temuan langsung dari teks tampil sebagai peringatan.

- [ ] **Step 1:** tes gagal untuk tiga butir di atas (termasuk: berkas router yang tidak ikut dan ada di bundel terbit terakhir tampil `Dihapus: /temp/<jalur>` di daftar kerja).
- [ ] **Step 2:** jalankan tes web modul — FAIL.
- [ ] **Step 3:** implementasi.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** komit `feat(countrylock): dialog terbit menampilkan berkas yang tidak ikut`.

### Task 4: "akar area" menjadi "/"

**Files:** `components/{operation-dialog,destination-picker,folder-field,upload-move-dialog,upload-dialog}.tsx` dan tesnya.

Teks (spek §5.3): baris area pemilih → catatan `/` (nama aksesibel `Komputer (/)`); field Folder: pilihan dan placeholder `/`; pindah di daftar unggah `/`; Ganti nama `Di / (Komputer)`; keterangan seret `… ke / (Router jump)`.

- [ ] **Step 1:** ubah harapan tes (`operation-dialog.test`, `script-draft-dialog.test`, `upload-dialog.test`) — FAIL.
- [ ] **Step 2:** ubah teks; `grep -ri "akar area" web/src` hanya boleh menyisakan komentar dan nama tes.
- [ ] **Step 3:** PASS; komit `change(countrylock): akar area ditulis sebagai garis miring`.

### Task 5: Lencana peringatan bertooltip

**Files:**
- Create: `web/src/modules/countrylock-admin/components/issue-badge.tsx`, `issue-badge.test.tsx`
- Modify: `components/files-page.tsx` (`issuesByPath` menyimpan `ClIssue[]`)

**Interfaces — Produces:** `IssueBadge({ path, issues }: { path: string; issues: readonly ClIssue[] })`.

Pemicu berupa tombol (`data-no-open`, nama aksesibel `<n> peringatan untuk <path>`) bertampilan lencana; warna `destructive` bila ada kesalahan. Isi `TooltipContent`: satu baris per temuan, kesalahan dulu, tiap baris diawali "Kesalahan:" atau "Peringatan:". `open` dikendalikan sendiri agar ketukan membuka dan menutup: Radix menutup tooltip pada `pointerdown` dan `click`, jadi keduanya `preventDefault`.

- [ ] **Step 1: Tes gagal:** fokus keyboard menampilkan daftar; klik membuka lalu klik lagi menutup; urutan kesalahan sebelum peringatan; di halaman, mengetuk lencana tidak memanggil buka berkas; tak ada atribut `title`.
- [ ] **Step 2-4:** FAIL → implementasi → PASS.
- [ ] **Step 5:** komit `feat(countrylock): lencana peringatan berkas memakai tooltip`.

### Task 6: Diff berwarna per kata di pratinjau

**Files:**
- Create: `web/src/modules/countrylock-admin/lib/word-diff.ts` (+ tes), `components/change-diff.tsx`
- Modify: `components/operation-preview.tsx`, `operation-dialog.test.tsx`

**Interfaces — Produces:**
```ts
export interface DiffSegment { text: string; changed: boolean }
export const WORD_DIFF_MAX_CELLS = 40_000;
export function diffWords(before: string, after: string): { before: DiffSegment[]; after: DiffSegment[] };
// komponen
ChangeDiff({ caption, before, after, note }: { caption: string; before: string; after: string; note?: string })
```
Token: `/[\p{L}\p{N}_]+|[^\p{L}\p{N}_]/gu`. Pangkas awalan dan akhiran yang sama; LCS pada bagian tengah bila hasil kali panjangnya ≤ `WORD_DIFF_MAX_CELLS`, selain itu seluruh bagian tengah ditandai berubah. Segmen bersebelahan yang setanda digabung.

Tampilan: baris lama `<del>` bertanda "−" berlatar `bg-destructive-text/10`, baris baru `<ins>` bertanda "+" berlatar `bg-success-text/10`; segmen berubah `<mark>` pekat (`bg-destructive text-destructive-foreground`, `bg-success text-success-foreground`); `break-all`. Skrip: judul jalur, `caption` "Baris N". Firmware: `caption` = label, baris `Skrip: <lama>` dan `Skrip: <baru>` atau `Skrip: (dikosongkan)`; `note` "Dikosongkan karena pindah ke Router jump" diturunkan dari `moves` seperti sekarang.

- [ ] **Step 1: Tes gagal:**
```ts
expect(diffWords('/temp/ac.npk', '/temp/MIKROTIK/ac.npk').after).toEqual([
  { text: '/temp/', changed: false }, { text: 'MIKROTIK/', changed: true }, { text: 'ac.npk', changed: false },
]);
const two = diffWords('a=/temp/x b=/temp/y', 'a=/temp/m/x b=/temp/m/y').after;
expect(two.filter((s) => s.changed).map((s) => s.text)).toEqual(['m/', 'm/']);
// 50.000 token berbeda di tengah: selesai, satu segmen berubah di tiap sisi
```
dan di dialog: `<ins>` memuat `<mark>` berisi `MIKROTIK/`; firmware dikosongkan menampilkan `(dikosongkan)` beserta alasannya.
- [ ] **Step 2-4:** FAIL → implementasi → PASS.
- [ ] **Step 5:** komit `feat(countrylock): dampak skrip dan firmware tampil sebagai diff berwarna`.

### Task 7: Pindah dan hapus massal di server

**Files:**
- Modify: `shared/countrylock-operations.ts`, `shared/contract.ts`, `shared/api.ts`, `shared/api.test.ts`, `server/src/modules/countrylock/{operation-plan,operations-service,routes}.ts`, `server/src/http/body.test.ts`, `shared/api-contract.snapshot.json` (lewat `bun run api:snapshot`)
- Test: `operation-plan.test.ts`, `operations-service.test.ts`

**Interfaces — Produces:**
```ts
export const CL_BATCH_TARGETS_MAX = CL_FILES_MAX + CL_FOLDERS_MAX;
export function operationTargetKey(target: ClOperationTarget): string; // 'file:<id>' | 'folder:<area>:<pathKey>'
export type ClBatchOperation =
  | { type: 'move'; targets: ClOperationTarget[]; toArea: ClArea; toFolder: string /* '' = / */;
      onFolderClash?: Record<string /* operationTargetKey */, 'merge' | 'rename'>;
      onFileClash?: Record<string /* id berkas */, ClFileClashChoice>;
      createFolders?: { area: ClArea; path: string }[] }
  | { type: 'delete'; targets: ClOperationTarget[] };
export interface ClBatchPreviewDto extends Omit<ClOperationPreviewDto, 'folderClash'> {
  folderClashes: (NonNullable<ClOperationPreviewDto['folderClash']> & { key: string; from: string })[];
  skipped: { area: ClArea; path: string }[];
}
export interface ApplyClBatchInput { operation: ClBatchOperation; token: string }
// ApiContract / API_ROUTES
'clOps.previewBatch'  POST /countrylock/operations/batch/preview   (countrylock: edit)
'clOps.applyBatch'    POST /countrylock/operations/batch           -> ApplyClOperationResult
// server
planClBatch(state: ClPlanState, operation: ClBatchOperation): ClBatchPlan; // ClPlan dengan preview massal
batchToken(state: ClPlanState, operation: ClBatchOperation): Promise<string>; // sasaran dan pilihan diurut
previewClBatch(env, operation); applyClBatch(env, input, actor);
```

Susunan `planClBatch` (tidak ada salinan kedua aturan satu sasaran):
1. Kenali tiap sasaran pada keadaan asli (`NOT_FOUND` bila hilang), buang yang kembar dan yang berada di bawah folder terpilih, urut jalur. Memuat `settings.json` = penghalang.
2. Hapus: gabungkan semua berkas dan folder, lalu satu kali jalur hapus yang ada.
3. Pindah: sasaran yang induknya sudah folder tujuan (area sama, tak peka huruf) masuk `skipped`. Lainnya diproses berurutan oleh perencana letak `planMove` yang kini menerima konteks `{ protectedIds, claimedKeys }` dan **tidak** menghitung dampak; hasilnya diterapkan ke salinan keadaan (folder baru ber-id sementara) agar sasaran berikutnya melihatnya. Sasaran yang tertahan (bentrok belum dipilih atau penghalang) tidak diterapkan, tetapi nama yang dimintanya masuk `claimedKeys`.
4. Bentrok dengan berkas di `protectedIds` atau nama di `claimedKeys`: `canOverwrite: false`, alasan `Nama ini dipakai berkas lain yang ikut dipindah`.
5. Ada penghalang (diawali jalur sasarannya) atau `unresolved > 0` = semua daftar perubahan kosong, bentrok dan `skipped` tetap dikirim.
6. Selain itu: selisih keadaan asli lawan keadaan akhir menjadi `fileUpdates`, `fileRemovals`, folder; lalu `addEffects` **sekali** atas keadaan asli dengan gabungan perubahan (`oldFolder` menjadi daftar akar). Satu skrip mendapat satu revisi.

`applyClBatch` memakai urutan kunci, penjaga token, penulis, dan audit yang sama dengan `applyClOperation` (jadikan satu fungsi bersama). Validator: `targets` 1..`CL_BATCH_TARGETS_MAX`; `toFolder` teks ≤ `CL_PATH_MAX`, boleh kosong; peta pilihan dibatasi jumlah yang sama; `createFolders` ≤ 50.

- [ ] **Step 1: Tes gagal** (`operation-plan.test.ts`):
```ts
test('dua berkas dipindah: satu revisi per skrip memuat kedua jalur baru', ...); // plan.rewrites.length === 1
test('sasaran yang sudah di tujuan dilewati; semuanya dilewati = tanpa perubahan', ...);
test('dua nama sama ke satu tujuan: yang kedua tidak dapat Timpa; Nama otomatis memberi -2', ...);
test('dua folder bernama sama: bentrok kedua berkunci sasarannya; Gabungkan menggabung isi', ...);
test('folder dan isinya dipilih bersama: isinya tidak diproses dua kali', ...);
test('tujuan di dalam folder terpilih: penghalang, dan sasaran lain pun tidak berubah', ...); // fileUpdates: []
test('hapus massal: skrip firmware dikosongkan, pekerjaan router satu daftar', ...);
```
serta di `operations-service.test.ts`: terapkan massal menulis audit per berkas; token basi = galat basi tanpa perubahan; `countrylock: view` = `FORBIDDEN`; tubuh tak sah = `VALIDATION`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** implementasi; daftarkan rute; tambah dua entri terburuk di `body.test.ts` dan `api.test.ts`.
- [ ] **Step 4:** `bun run api:snapshot`; `bun run --cwd server test src/modules/countrylock`, `bun run --cwd server test src/http`, `bun test shared` PASS (tes pratinjau satu sasaran tidak berubah).
- [ ] **Step 5:** komit `feat(countrylock): rute pindah dan hapus massal berkas`.

### Task 8: Pemilihan dan dialog massal

**Files:**
- Create: `web/src/modules/countrylock-admin/lib/file-selection.ts` (+ tes), `components/batch-operation-dialog.tsx` (+ tes)
- Modify: `components/{files-page,file-tree-list,destination-picker,operation-preview,operation-dialog}.tsx`, `queries.ts`

**Interfaces — Consumes:** Task 7. **Produces:**
```ts
export function targetOfRow(row: TreeRow): ClOperationTarget | null; // null: area, settings.json
export function selectableKeys(files, folders): string[];             // dari pohon penuh tanpa lipatan/cari
export function isCovered(row: TreeRow, selected: ReadonlySet<string>): boolean; // di bawah folder terpilih
export function selectedSubjects(selected, files, folders): { target: ClOperationTarget; area: FileArea; path: string }[];
usePreviewClBatch(operation: ClBatchOperation | null); useApplyClBatch();
DestinationPicker: props `subjects` menggantikan `target`/`area`/`path`
OperationPreview: menerima `folderClashes: (ClashDto & { key: string })[]` dan `onFolderChoice(key, choice)`
```
- `FilesPage`: `useRowSelection(needle)` + `usePruneSelection(selection, selectableKeys(...), keduanya termuat)`; `ListPage.bulkBar` = `BulkBar` berisi Pindah dan Hapus.
- `FileTreeList`: kotak centang (desktop selalu; ponsel hanya di mode pilih), `useRangeSelect` atas baris tampil yang dapat dipilih, `useLongPressSelect` dan `useRegisterSelectMode` di dalam komponen ini; baris tercakup tampil tercentang dan terkunci; lembar ⋯ baris yang dapat dipilih memuat **Pilih**.
- Pemilih tujuan: folder terpilih dan turunannya terkunci; Komputer terkunci bila ada biner; "lokasi sekarang" hanya bila semua sasaran sudah di sana.
- Dialog: judul `Pindahkan <n> pilihan` / `Hapus <n> pilihan`; pratinjau menambah bagian **Dilewati (sudah di tujuan)**; semua dilewati = tombol terapkan mati; sukses mengosongkan pilihan dan menampilkan `<n> berkas dipindahkan` / `dihapus`.

- [ ] **Step 1: Tes gagal:** fungsi `file-selection`; halaman: centang folder mengunci anaknya, melipat tidak membuang pilihan, mencari mengosongkan, `settings.json` tanpa kotak; dialog: mengirim `targets` dan pilihan bentrok per kunci, galat basi menghitung ulang.
- [ ] **Step 2-4:** FAIL → implementasi → PASS (tes dialog satu sasaran tetap hijau).
- [ ] **Step 5:** komit `feat(countrylock): pindah dan hapus massal di halaman Berkas`.

### Task 9: Unggah: baris Dilewati dan tutup sendiri

**Files:** `components/upload-dialog.tsx`, `upload-dialog.test.tsx`.

`save()`: keluarkan semua baris ber-aksi `skip` lewat `commit` **sebelum** perulangan, tetap memakai `queue`/`plan` yang sudah ditangkap. Sesudah perulangan, putuskan dari `stageRef.current` dan himpunan yang berhasil dalam putaran ini (bukan `runs`/`pending` yang usang): bila tidak dibatalkan, tidak ada yang gagal, tidak ada baris tersisa yang belum tersimpan, dan tidak ada folder baru yang ditolak → `toast.success('<n> berkas tersimpan')` (ditambah ` dan <k> folder` bila ada; hanya folder: `<k> folder tersimpan`) lalu `onClose()` langsung.

- [ ] **Step 1: Tes gagal:** satu baru + satu bentrok-dilewati → `onClose` terpanggil, toast `1 berkas tersimpan`; satu gagal + satu dilewati → dialog tetap, baris dilewati hilang, baris gagal ada; baris bermasalah → tetap terbuka; semua dilewati → Simpan mati; nama otomatis baris lain tidak bergeser.
- [ ] **Step 2-4:** FAIL → implementasi → PASS (sesuaikan tes lama yang mengharapkan dialog tetap terbuka).
- [ ] **Step 5:** komit `change(countrylock): unggah membuang baris dilewati dan menutup sendiri`.

### Task 10: Pintasan editor

**Files:**
- Create: `lib/cm-search.ts`, `lib/brace-fold.ts` (+ tes), `lib/editor-shortcuts.ts`, `components/code-editor-impl.test.tsx`
- Modify: `lib/cm-setup.ts`, `components/{code-editor-impl,file-editor-page,script-draft-dialog}.tsx`, `web/package.json`, `bun.lock`

**Interfaces — Produces:** `CodeEditorProps.onSave?: () => void`; `searchExtensions(): Extension[]`; `braceFold(state: EditorState, lineStart: number, lineEnd: number): { from: number; to: number } | null`; `EDITOR_SHORTCUTS: { keys: string; use: string }[]` (tabel spek §5.7).

Selain pencarian: `bracketMatching`, `highlightSelectionMatches`, `foldGutter` dan `foldKeymap`, serta `allowMultipleSelections`.

Jebakan yang harus ditangani:
- `searchKeymap` memetakan Ctrl+G ke "hasil berikutnya"; timpa dengan `Prec.high` menjadi ke nomor baris. Ctrl+H membuka panel dengan fokus kolom ganti.
- Radix menangkap Escape di `document` (capture). Di `code-editor-impl`, pasang pendengar `keydown` capture di `window`: bila sasarannya di dalam editor dan panel cari/baris terbuka atau kursor lebih dari satu, `preventDefault()` lalu tutup panel atau satukan kursor sendiri (CodeMirror mengabaikan event yang sudah `defaultPrevented`; panel ke-baris menangani Escape-nya sendiri).
- Mode `sh`/`rsc` tidak punya informasi lipat: `foldService` berdasarkan `{ }` (abaikan kurung di dalam string dan komentar).
- Parser RouterOS butuh `languageData.commentTokens: { line: '#' }`.
- Baca saja: `EditorState.readOnly`, konten dapat difokus (`tabindex="0"`) agar pencarian jalan, juga di `diff-view-impl`.
- Alt+klik menambah kursor lewat `EditorView.clickAddsSelectionRange`.
- Panel cari berbahasa Indonesia lewat `EditorState.phrases`; warnanya dari token tema.
- Tombol **Cari** dan **Pintasan** di atas editor.
- Ctrl+S: halaman berkas → `submit()` bila `canSave && !save.isPending`, selain itu toast alasannya (`settings.json`: "settings.json hanya dibaca"); dialog skrip → `requestSubmit()` pada form-nya.

- [ ] **Step 1:** `bun add @codemirror/search` di `web/`.
- [ ] **Step 2: Tes gagal** (memakai `EditorView` sungguhan, bukan tiruan): Ctrl+F membuka panel "Cari"; Ctrl+G membuka "Ke baris"; Ctrl+S memanggil `onSave` sekali dan `defaultPrevented`; Ctrl+/ menambah `#` pada `rsc`; Escape dengan panel terbuka di dalam `Dialog` menutup panel, dialog tetap; `braceFold` melewati `"{"`; di halaman berkas dua Ctrl+S selagi menyimpan = satu panggilan.
- [ ] **Step 3-4:** implementasi → PASS.
- [ ] **Step 5:** komit `feat(countrylock): pencarian dan pintasan di editor skrip`.

### Task 11: Dokumen dan pemeriksaan akhir

**Files:** `CLAUDE.md` (butir Bundel Country Lock), `server/changelog.d/20261205-country-lock-berkas-ui.md`, `desktop/changelog.d/20261205-country-lock-berkas-ui.md`.

Fragmen (dua berkas baru): `feat(countrylock): pindah dan hapus massal, diff dampak, tooltip peringatan, pintasan editor`; `change(countrylock): bundel hanya memuat berkas yang dipakai; terbitan pertama sesudahnya dapat terbaca ada perubahan`; `change(countrylock): unggah menutup sendiri dan akar area ditulis /`.

- [ ] **Step 1:** tulis dokumen; `bun run changelog validate server` dan `desktop`; `git status` menunjukkan keduanya berkas baru.
- [ ] **Step 2:** `bun run qc check:fast` (atau padanannya dari Task 0) dan tes server area countrylock + http. Expected: PASS.
- [ ] **Step 3:** `bun run build` di worktree ini; `verify-dist` lolos (anggaran potongan editor).
- [ ] **Step 4:** coba di peramban bila basis data dev tersedia tanpa mengganggu server port 3000; selain itu catat sebagai belum diperiksa.
- [ ] **Step 5:** komit `docs(countrylock): catatan dan changelog perbaikan halaman Berkas`.

### Sesudah semua task

Review independen oleh subagent Opus (diff `origin/dev..HEAD` + spek, tanpa kesimpulan implementer) dan skill `security-audit` terfokus pada permukaan yang berubah (rute massal, isi bundel yang disajikan). Perbaiki temuan sesuai spek; temuan di luar spek menunggu konfirmasi pemilik. Komit lokal, lalu tanyakan soal PR.
