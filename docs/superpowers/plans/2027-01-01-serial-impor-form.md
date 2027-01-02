# Rencana Implementasi Halaman Impor Serial Number

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/serial/import` mirip Impor Barang Masuk, isi berkas bisa diedit seperti spreadsheet, dan Simpan ditahan sampai tiap masalah diputuskan.

**Architecture:** Aturan baris ada di fungsi murni `web/src/modules/serial/lib/` (edit sel → ekstraksi → tipe → nomor final → cek ganda → pratinjau). Komponen hanya menampilkan dan mengumpulkan keputusan. Satu rute server baca baru: `serials.typeCheck`.

**Tech Stack:** React 19, Vite 8, TanStack Query, `@revolist/react-datagrid` 4.35.0, Bun + Hono + MariaDB.

**Spec:** `docs/superpowers/specs/2027-01-01-serial-impor-form-design.md` (wajib dibaca bersama rencana ini).

## Global Constraints

- Satu dependensi baru saja: `@revolist/react-datagrid` versi persis `4.35.0`. Dimuat malas; masuk `globIgnores` di `web/src/app/pwa/pwa-config.ts` seperti `xlsx`; potongan ≤ 600 KB gzip; tanpa `eval`.
- Tidak ada `<select>` bawaan (`scripts/no-native-select.test.ts`); pakai `Select` di `web/src/components/select.tsx`.
- Teks UI bahasa Indonesia; warna hanya token semantik (`text-*-text`).
- Maks. 10.000 baris per berkas; pratinjau dan simpan per 200 baris; hasil 100 baris per muat.
- Tanggal masa depan ditolak. `mode: 'import'`, `clientId` per baris stabil saat diulang.
- Kunci keputusan dan Abaikan = `rowKey` (tab + nomor baris Excel), **bukan** `clientId`. Bertahan saat pindah langkah.
- `ColumnMapping` dan Impor Barang Masuk tidak diubah.
- Commit per task, semantic, diakhiri `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`. Tanpa push sebelum review akhir.

## Review Focus

1. Dua baris ganda, yang pertama diabaikan: yang kedua tidak lagi ganda (tes di Task 2).
2. Tipe diganti dari 1 ke 2 serial sesudah ada keputusan: keputusan SN lama tidak dipakai, SN 2 ikut dinilai (Task 2).
3. Judul kolom kembar, atau urutan kolom berbeda antar tab: edit tetap kena sel yang benar (Task 2).
4. Centang header diubah sesudah ada edit: konfirmasi, lalu edit tetap menempel pada baris Excel yang sama atau dibuang (Task 4).
5. Koneksi putus di tengah Simpan lalu "Coba lagi": tidak ada baris ganda, baris yang diabaikan tetap tidak dikirim (Task 6).

---

## Persiapan

- [ ] `bun install` di root worktree.
- [ ] Siapkan DB tes (`server/.env.test`, atau `bun run qc db:up`). Bila tidak bisa, **lapor ke pemilik**; Task 3 dan `bun run check` tidak boleh dilewati.
- [ ] `bun run --cwd web test src/modules/serial` hijau sebelum mulai.

---

### Task 1: Gerbang RevoGrid (buktikan dulu)

**Files:**
- Modify: `web/package.json`, `web/src/app/pwa/pwa-config.ts`
- Create: `web/src/modules/serial/components/import-grid.tsx`

**Interfaces — Produces:**
```ts
export interface GridColumn { key: string; title: string; role: SheetRole; mono: boolean }
export interface GridRow {
  key: string;                       // rowKey
  excelRow: number;
  cells: Record<string, string>;     // per GridColumn.key
  issue?: string;
  badCells: readonly string[];       // GridColumn.key
  ignored: boolean;
}
export interface ImportGridProps {
  columns: readonly GridColumn[];
  rows: readonly GridRow[];          // sudah disaring pemanggil
  onEdit: (changes: { rowKey: string; column: string; value: string }[]) => void;
  onRole: (column: string, role: SheetRole) => void;
  onToggleIgnore: (rowKey: string) => void;
  onAsIs: (rowKey: string) => void;
}
export default function ImportGrid(props: ImportGridProps): JSX.Element
```

- [ ] Pasang dependensi; `ImportGrid` dimuat lewat `React.lazy`. Kolom nomor baris (baca saja, menempel kiri), header berisi `Select` proyek, sel berwarna lewat `cellProperties`, kolom "Pemeriksaan" berisi alasan + tombol.
- [ ] Filter baris dilakukan dengan menyaring `source`, bukan `trimmedRows`.
- [ ] `bun run build`. Lulus bila: build dan `verify-dist` hijau, potongan grid terpisah dan tidak ada di pra-cache.
- [ ] Buktikan di browser hasil build (buka dengan alat preview; minta izin pemilik bila perlu browser): header `Select` terbuka dan tidak terpotong; Enter di sel tidak men-submit `<form>`; tempel 2x2; tempel saat tersaring tidak mengubah baris tersembunyi; 10.000 baris lancar; mode gelap.
- [ ] **Bila ada yang gagal, berhenti dan tanyakan pemilik.** Jangan membuat grid sendiri.
- [ ] Commit `feat(serial): tabel seperti spreadsheet untuk impor`.

---

### Task 2: Logika murni (edit, ekstraksi, nomor final, keputusan)

**Files:**
- Create: `web/src/modules/serial/lib/sheet-edits.ts`, `sheet-edits.test.ts`, `import-units.ts`, `import-units.test.ts`
- Modify: `lib/sheet-import.ts`, `lib/sheet-book.ts`, `lib/import-save.ts` (dan tesnya), `components/import-page.tsx` (penyesuaian tipe saja)
- Cek pemakai dulu: `rg "sheet-import|import-verify|typedSeconds|importRejection" web/src`

**Interfaces — Produces:**
```ts
// sheet-edits.ts
export const rowKeyOf: (tab: string, excelRow: number) => string;
export type CellEdits = Readonly<Record<string, string>>; // `${rowKey}\u0000${kolomAsli}`
export const editKeyOf: (rowKey: string, absoluteColumn: number) => string;
export function applyEdits(sheet: ParsedSheet, edits: CellEdits): ParsedSheet; // teks diganti, numericMeta sel dibuang

// sheet-import.ts — SheetRow ganti serial/serial2 menjadi:
//   key: string; first: string; second: string;  (ternormalisasi, boleh '')
//   firstMac: boolean;  (12 heksadesimal dengan huruf A-F atau pemisah MAC)
// SheetProblem ganti menjadi { key, tab, excelRow, column: 'serial'|'date'|'note', kind: ProblemKind, reason, value }
export type ProblemKind = 'scientific'|'precision'|'two_numbers'|'bad_serial'|'bad_date'|'long_note'|'duplicate';
// extractSheetRows menerima tambahan: ignored: ReadonlySet<string>; asIs: ReadonlySet<string>
// SheetExtract tambahan: blank: string[] (rowKey tanpa SN 1 dan SN 2)

// import-units.ts
export interface Decision { typed2?: string; swap?: 'swapped'|'as-is'; keepRecorded?: true }
export type Hold =
  'no_item'|'missing2'|'same'|'bad2'|'swap'|'recorded2'|'duplicate'|'refused'|'choose';
export interface Unit {
  serial: string; serial2?: string;
  dropped2?: string;     // SN 2 yang diabaikan (Tipe 1 serial)
  from2: boolean;        // serial diambil dari SN 2
  hold: Hold | null;
}
export function resolveUnit(
  row: Pick<SheetRow,'first'|'second'|'firstMac'>,
  serialCount: 1|2|undefined,          // undefined = tipe belum ada
  decision: Decision,
): Unit;
export function markDuplicates<T extends { key: string; testDate: string }>(
  rows: readonly (T & Unit)[],
): ReadonlySet<string>;                // rowKey kemunculan ke-2 dst.
export function recordedProbes(units: readonly (Unit & { testDate: string })[]):
  { serial: string; testDate: string }[];   // unik per nomor dropped2
```

- [ ] Tulis tes dulu. Kasus wajib:

```ts
const u = (first: string, second: string, n: 1|2, d: Decision = {}, firstMac = false) =>
  resolveUnit({ first, second, firstMac }, n, d);
expect(u('SN1','MAC1',1)).toMatchObject({ serial:'SN1', dropped2:'MAC1', from2:false, hold:null });
expect(u('','SN2',1)).toMatchObject({ serial:'SN2', from2:true, hold:null });
expect(u('SN1','',2).hold).toBe('missing2');
expect(u('SN1','SN1',2).hold).toBe('same');
expect(u('SN1','',2,{ typed2:'B2' })).toMatchObject({ serial2:'B2', hold:null });
expect(u('SN1','1.2E+11',2).hold).toBe('bad2');
expect(u('SN1','1.2E+11',1).hold).toBeNull();
expect(u('F09FC21A0042','ZX1',1,{},true).hold).toBe('swap');
expect(u('F09FC21A0042','ZX1',1,{ swap:'swapped' },true)).toMatchObject({ serial:'ZX1', dropped2:'F09FC21A0042' });
expect(u('123456789012','ZX1',1).hold).toBeNull();                 // 12 angka polos bukan MAC
expect(u('SN1','MAC1',2,{ swap:'swapped' }).serial).toBe('SN1');   // ganti tipe: keputusan 1 serial tak dipakai
```
Ditambah: `N/A` dan `-` di SN 1 = kosong; SN 2 buruk tidak membuat masalah Langkah 1; baris ganda pertama diabaikan = tidak ada `duplicate`; tanggal beda = bukan ganda; `applyEdits` pada dua tab berurutan kolom beda dan berjudul kembar; edit sel angka membuang meta sehingga teks baru terbaca; `asIs` meloloskan `two_numbers` berisi `/` tetapi tidak yang berisi baris baru.

- [ ] Jalankan: `bun run --cwd web test src/modules/serial/lib` → gagal karena fungsi belum ada.
- [ ] Implementasikan. `typedSeconds` dan `importRejection` dihapus; aturannya pindah ke `resolveUnit`/`markDuplicates` (cek "SN 2 sudah dipakai baris lain" tetap ada sebagai `duplicate`). `rejectionOf` tetap membebaskan `skip` dari `missing2`.
- [ ] Sesuaikan `import-page.tsx` seperlunya agar perilaku lama tetap jalan.
- [ ] Tes hijau, `bun run --cwd web typecheck` hijau. Commit `feat(serial): aturan baris impor menurut jumlah serial per unit`.

---

### Task 3: Rute `serials.typeCheck`

**Files:**
- Modify: `shared/contract.ts`, `shared/api.ts`, `server/src/modules/serial/{routes,validate}.ts`, `server/src/modules/arrival/resolve.ts` (ekspor `suggestItems` dan `CandidateItem`), `server/src/http/body.test.ts`, `shared/api-contract.snapshot.json`
- Create: `server/src/modules/serial/type-check.ts`, `type-check.test.ts`

**Interfaces — Produces:**
```ts
'serials.typeCheck': {
  input: { types: string[] };              // 1..200, tiap teks ≤ 200 karakter
  output: { types: SerialTypeCheckDto[] }; // urut masukan
};
export interface SerialTypeCheckDto {
  text: string;
  status: 'match'|'warn'|'multi'|'missing';
  items: { itemId: string; label: string; model: string; serialCount: 1|2; canRename: boolean }[];
  // match/warn: tepat satu; multi: semua yang cocok; missing: saran maks. 5
}
// API_ROUTES: { verb: 'POST', path: '/serials/type-check', status: 200 }, izin serial: edit
```
Aturan: cakupan = Item aktif hidup pada `writableBuIds(user)`. Cocok bila `normalizeModelKey(text)` sama dengan kunci `model`, "Merk Model", atau nama lain. `warn` hanya bila cocok lewat `model` tetapi penulisannya beda; lewat label atau nama lain = `match`. `canRename` = `canActOnAllBus(..., 'item', 'edit', buItem, deletedBuIds)`.

- [ ] Tes server: tiap status; "Ubiquiti AC Lite" = `match` (bukan `warn`); dua merk = `multi`; item BU lain tidak muncul (juga sebagai saran); tanpa `serial: edit` = 403; `canRename` false tanpa `item: edit`; 201 teks = 400.
- [ ] `bun run --cwd server test src/modules/serial/type-check` → gagal, implementasikan, hijau.
- [ ] Daftarkan muatan terbesar di `body.test.ts`; `bun run api:snapshot`.
- [ ] Commit `feat(serial): rute pemeriksaan tipe untuk impor`.

---

### Task 4: UI Langkah 1

**Files:**
- Modify: `components/import-file-step.tsx`, `components/import-page.tsx`, `lib/sheet-book.ts`
- Create: `components/import-sheet-tabs.tsx`
- Test: `components/import-page.test.tsx` (mock `./import-grid` dengan tabel sederhana yang memanggil `onEdit`/`onToggleIgnore`)

**Interfaces — Consumes:** `ImportGridProps`, `applyEdits`, `editKeyOf`, `SheetProblem`.
**Produces:** state halaman `edits: CellEdits`, `ignored: Set<string>`, `asIs: Set<string>`, `decisions: Record<string, Decision>`; `tabsOf(book, settings, edits)`.

- [ ] Tes: Lanjut nonaktif saat ada masalah dengan teks "N baris bermasalah belum diperbaiki atau diabaikan."; aktif sesudah edit atau Abaikan; "Abaikan N: <alasan>" per jenis; tab menampilkan jumlah masalah; baris tanpa serial tidak menahan; Kembali lalu Lanjut mempertahankan keputusan; ganti file atau centang header saat ada edit memunculkan konfirmasi.
- [ ] Implementasikan: `ImportGrid` menggantikan `ColumnMapping` dan daftar masalah; tab spreadsheet (centang, hari/bulan, jumlah); filter "Hanya bermasalah" (daftar baris dibekukan saat filter dinyalakan, agar baris yang baru diperbaiki tidak hilang); Alert dan lencana seperti Barang Masuk. Mengedit baris menghapus keputusan dan status abaikannya. `edits` ikut `dirty`.
- [ ] Tes hijau. Commit `feat(serial): langkah 1 impor menampilkan semua baris dan bisa diedit`.

---

### Task 5: Kartu Pemeriksaan tipe

**Files:**
- Create: `components/import-type-card.tsx` (+ tes), `components/import-default-card.tsx` (pindahan isian Default dan stiker per tipe)
- Modify: `components/import-page.tsx`, `queries.ts`

**Interfaces — Consumes:** `SerialTypeCheckDto`.
**Produces:** `serialTypeCheckQueryOptions(texts: string[])` (per 200); state `picked: Record<typeKey, PickedItem & { serialCount }>`, `ignoredTypes: Set<typeKey>`.

- [ ] Tes: tiap status tampil dengan aksinya; memilih saran membuat status "Dipetakan" dan kolom "Tipe di sistem" terisi; Lepas; Abaikan lalu dibatalkan; "(tanpa tipe)" muncul hanya bila ada baris tanpa tipe dan Tipe default kosong; "Samakan nama" nonaktif beralasan bila `canRename` false.
- [ ] Implementasikan (tabel desktop, `MobileCard` ponsel; pola `sku-check-table.tsx`). "Samakan nama" = konfirmasi lalu `renameItemModel`; "Buat tipe" = `ItemFormDialog` dengan `serialItemCreateAccess`; sesudahnya muat ulang `typeCheck`. Hapus `TYPE_MATCH_MAX` dan `serialItemMatchQueryOptions` bila tak dipakai lagi. Stepper: "Data default dan tipe". Ganti tipe menghapus keputusan baris yang terkena.
- [ ] Tes hijau. Commit `feat(serial): pemeriksaan tipe di impor`.

---

### Task 6: Hasil per serial dan Simpan

**Files:**
- Create: `components/import-result-card.tsx` (+ tes)
- Modify: `components/import-page.tsx`, `lib/import-save.ts`
- Test: `components/import-page.test.tsx`

**Interfaces — Consumes:** `resolveUnit`, `markDuplicates`, `recordedProbes`, `planImport`, `nextWave`.

Aturan:
- Baris diabaikan keluar dari cek ganda, pratinjau, `planImport`, dan payload.
- Baris ber-nomor tidak sah tidak dikirim ke pratinjau; `missing2` tetap dikirim dengan nomor yang ada.
- Probe `recordedProbes` = kueri pratinjau terpisah; `create`/`revive` = belum tercatat.
- `refuse-*`, penolakan Barang Masuk = hold `refused` (aksi: Abaikan saja). `choose` = hold sampai dipilih. `skip` tidak menahan.
- Pertahankan `distinctChunks`, `askSecond`, `frozen`, `nextWave`.

- [ ] Tes: Simpan nonaktif dengan teks "N tipe dan M serial belum diselesaikan."; label "Simpan N baris"; SN 2 ketikan tampil di bawah SN 1 dan "Ubah" membuka lagi nilainya; lencana "SN 2 diisi"/"Ditukar"/"Tetap di <BU>"/"Pindah ke <BU>"; aksi massal "Abaikan N", "Tukar N", "Pakai apa adanya N", "Tetap simpan N"; Tipe 2 serial tercatat (`skip`) tanpa SN 2 tidak menahan; galat jaringan di tengah lalu "Coba lagi" mengirim `clientId` sama dan tetap tanpa baris yang diabaikan; ringkasan akhir memisahkan tersimpan, diabaikan, ditolak, belum terkirim.
- [ ] Implementasikan; `import-page.tsx` tinggal mengatur state dan alur.
- [ ] `bun run --cwd web test src/modules/serial` hijau. Commit `feat(serial): simpan impor ditahan sampai semua masalah diputuskan`.

---

### Task 7: Dokumen, pemeriksaan penuh, review

**Files:** `server/changelog.d/20270101-serial-impor-form.md`, `desktop/changelog.d/20270101-serial-impor-form.md`, `CLAUDE.md` (butir impor), `docs/e2e-checklist.md`

- [ ] Fragmen: `feat(serial): impor Serial Number bisa diedit di tabel, tipe diperiksa, dan Simpan ditahan sampai masalah diputuskan`.
- [ ] Ubah (bukan tambah catatan) butir impor di `CLAUDE.md`; tambah butir E2E: edit sel, tempel dari Excel, ponsel nyata, desktop `app://`, berkas 10.000 baris, koneksi putus.
- [ ] `bun run check` dan `bun run build` hijau; tempel hasilnya di laporan.
- [ ] Commit `docs(serial): catat impor Serial Number baru`.
- [ ] Satu review kode dan keamanan (skill `security-audit`) oleh Claude Opus atas `git diff main...HEAD`; kerjakan semua temuan sesuai spek; di luar spek tanya pemilik.
