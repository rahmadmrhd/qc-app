# Country Lock Workbench Implementation Plan

> **Untuk agen pelaksana:** gunakan `superpowers:subagent-driven-development` dengan tata cara di bagian "Eksekusi" (aturan pemilik: satu putaran = implementasi tanpa review per task → satu review akhir → putaran perbaikan). Langkah memakai kotak centang (`- [ ]`).

**Tujuan:** Mengubah halaman Country Lock menjadi ruang kerja gaya editor: panel kontrol, editor (penampil + tabel Multi), panel bawah, bilah status; ukuran dapat diatur dan diingat per akun; menumpang di navbar web; antrean kredensial bersama untuk mode Tunggal dan Multi.

**Arsitektur:** Web: `HeaderSlot` di `AppShell` (navbar tunggal), `staticData.bleed` (tanpa padding), `react-resizable-panels` untuk daerah, hook susunan tersimpan per akun, komponen baru di `web/src/modules/countrylock/components/workbench/`. Desktop/countrylock: kolam kredensial bersama di proses utama + jembatan v17 (kredensial opsional pada `device.readInfo`/`inject.run`), `minWidth/minHeight` jendela.

**Tech stack:** React 19, Tailwind 4 (container query), TanStack Router, `react-resizable-panels` (via shadcn `resizable`), vitest + testing-library (web, desktop), `bun:test` (countrylock), Electron 45.

**Spek:** `docs/superpowers/specs/2026-12-07-country-lock-workbench-design.md` (DITULIS ULANG 2026-12-07 setelah putaran revisi mockup lanjutan "Sudah sesuai"; butir 50-67 di `2026-11-28-country-lock-sync-bundel-design.md` §9, termasuk butir 55 yang DIGANTIKAN butir 60). Mockup disetujui: `Prototipe2.dc.html` (prototipe final; menggantikan `Prototipe.dc.html` dari putaran pertama).

## Status (2026-12-07, sebelum tulis ulang rencana ini)

Task 1, 2, 3, 4, 10, 11, 12 **SUDAH SELESAI dan di-commit** di cabang ini (belum dipush/PR): `fa8a57e2, 0ceee4a6, 2878520a, ed804325, 7a778cd3, e0cc5348, f635567e, 7f1d9415, 55f5acc1`. Langkah-langkahnya TIDAK ditulis ulang di bawah — lihat §3a dokumen desain untuk bentuk persis yang sudah ada (field, tipe, nama berkas). Task 5, 6, 7, 8, 9, 13 BELUM dimulai sama sekali: ditulis ulang total di bawah, nomornya dipertahankan sama (aman, karena belum ada commit yang merujuknya; 5=panel kontrol, 6=editor, 7=panel bawah, 8=bilah status/palet/pintasan, 9=integrasi, 13=kredensial Tunggal — sama seperti maksud semula). Tiga task BARU dibutuhkan setelah putaran revisi mockup lanjutan, nomornya dipilih agar tidak bertabrakan dengan yang sudah ada: **Task 14** (showWeb: lipat tata letak di `layout-prefs.ts`/`workbench-frame.tsx`/`nav-controls.tsx` yang SUDAH di-commit), **Task 15** (perluas `CredentialStore` + jembatan dengan `list/update/remove`), **Task 16** (tahap `verifying` di `InjectProgressDto` + `inject-runner.ts`). Task 14 lama (dokumen/changelog) menjadi **Task 17** (nomor baru, isi diperbarui) karena sekarang bergantung pada Task 14-16 baru juga.

## Global Constraints

- Semua teks UI dan komentar: Bahasa Indonesia santai; istilah teknis tetap Inggris (Inject, Scan, Draft, bundel). Label BU memakai `formatBuLabel`.
- Perintah uji: web `bun run --cwd web test <jalur>`; typecheck `bun run --cwd web typecheck`; countrylock `bun run --cwd countrylock test` (JANGAN `bun test countrylock`) dan `bun run --cwd countrylock typecheck`; desktop `bun run --cwd desktop test <jalur>` dan `bun run --cwd desktop typecheck`; lint `bun run lint` (Biome). Bun ada di `~/.bun/bin`.
- Berkas dibuat/diedit hanya dengan alat Write/Edit (bukan PowerShell/Python): akhir baris harus LF (`git ls-files --eol` → `w/lf`).
- Warna hanya token semantik (`text-success-text`, `bg-primary`, dst.); dilarang palet mentah Tailwind (`scripts/no-raw-palette.test.ts`). Tombol memakai `Button color × variant` atau `ActionButton`. Dilarang `<select>`/`NativeSelect`; pilihan relasi memakai `LinkField`/`LinkMultiField`. Tabel Multi WAJIB memakai kit `DataTable` (`web/src/components/data-table/`: `DataTable`, `useRowSelection`, `RowActions`/`RowAction.submenu`, `BulkBar`, `useBulkAction`) — bukan tabel ad-hoc.
- Penampil: batas keamanan butir 46/49 tidak berubah (IPv4 privat, tanpa preload, sertifikat tak valid hanya untuk host yang dilihat). **Tidak ada teks tentang sertifikat di UI penampil.**
- **Sandi antrean kredensial BOLEH ditampilkan apa adanya di renderer** (anti-tujuan A4 DIBATALKAN 2026-12-07, disetujui pemilik produk langsung — ini membalik keputusan "disamarkan" yang sempat tercatat beberapa saat sebelumnya di hari yang sama; lihat spek induk butir 63 versi "Diubah 2026-12-07"): kanal `credentialList` membawa `{id, username, password}[]` — sandi IKUT terkirim; dialog "Ubah" di web menampilkan nilai username/password yang tersimpan (bukan dimulai kosong). Ini mengikuti presedens yang sudah diterima pemilik di butir 42 (sandi router lewat HTTP polos) — aplikasi lokal untuk satu operator.
- Jembatan: `CREDENTIALS_BRIDGE_VERSION` TETAP 17 (bridge ini belum pernah dipush/dirilis — kanal baru boleh ditambah di tempat tanpa menaikkan nomor versi); `BRIDGE_VERSION`/`UI_MIN_BRIDGE_VERSION` tidak berubah dari yang sudah di-commit (17/12).
- Kunci `localStorage` susunan: `qc.countrylock.layout:<email lower-case | anon>`; JSON `{ v: 1, ..., showWeb: boolean }` (bidang baru ditambah ke `v:1` yang sudah ada, TIDAK menaikkan ke `v:2`); parsing defensif per bidang (ikuti pola `boolOr` yang sudah ada di `layout-prefs.ts`).
- Pintasan yang SUDAH ADA (jangan ditambah untuk Panel web atau pengalih interface — lihat Review Focus 9 dan 10): `Ctrl+Shift+P` palet, `Ctrl+J` panel bawah, `Ctrl+Shift+J` perbesar panel bawah, `Ctrl+Alt+B` panel kontrol, `Ctrl+Alt+V` Fokus penampil, `Ctrl+Alt+M` ganti mode, `Ctrl+Enter` Inject. `Ctrl+B` milik sidebar web (tidak disentuh).
- Rentang lebar ruang kerja: `wide` ≥ 1100, `mid` 900-1099, `small` < 900 px. Jendela desktop `minWidth 800`, `minHeight 560` (sudah di-commit).
- Aksesibilitas: tombol ikon punya `aria-label` + tooltip; pembatas panel dapat difokus dan digeser panah; tab memakai `role="tablist"`/`tab`.
- **Mesin Multi (`countrylock/src/multi/engine.ts`) TIDAK DISENTUH oleh tahap `verifying`/SN-lebih-awal (Task 16, N2).** Hanya `inject-runner.ts` (jalur Tunggal) yang berubah.
- Fragmen changelog baru (dua berkas: `server/changelog.d/` dan `desktop/changelog.d/`, `<yyyymmdd>-<slug>.md`) pada Task 17; satu butir per baris `tipe(area): ringkasan`.

## Review Focus

Masukan yang tidak dituliskan spek tetapi pasti dialami pengguna; tiap butir punya tes di task pemiliknya.

1. Data susunan di `localStorage` rusak, berversi tak dikenal, atau berisi ukuran di luar batas → susunan bawaan, tanpa galat. SELESAI di Task 2 (sudah di-commit); `showWeb` ikut aturan yang sama (Task 14).
2. Ganti mode saat inject berjalan → ditolak dengan toast, mode tidak berubah. SELESAI (Task 4, sudah di-commit).
3. Semua kredensial ditolak / kolam kosong / entri kedaluwarsa (30 menit) → galat kredensial seperti sekarang. SELESAI untuk alur dasar (Task 11/12, sudah di-commit); `remove`/`update` BARU (Task 15) harus berfungsi benar atas entri ber-id yang MASIH ADA dan TIDAK sedang dipegang (`held`) — sandi BOLEH tampil di `credentialList`/dialog Ubah (A4 dibatalkan 2026-12-07), fokus tesnya adalah pada logika `held`/id-tak-ada, bukan lagi pada menyembunyikan sandi.
4. Jembatan lama (sebelum kanal baru Task 15 ada) dengan UI baru → daftar kredensial menampilkan catatan "perlu pembaruan aplikasi", bukan daftar kosong yang membingungkan (Task 5, 9).
5. Perangkat Multi tanpa log/serial/negara (belum dibaca) → Data perangkat menampilkan "—"/pesan kosong, bukan "undefined" (Task 7).
6. **Menyembunyikan Panel web harus benar-benar melipat tata letak (region hilang, ruang diberikan ke panel lain), BUKAN overlay yang menimpa penampil berukuran tetap** — ditolak pemilik eksplisit pada draf pertama fitur ini (Task 14, 9).
7. **Menampilkan Panel web lagi setelah disembunyikan TIDAK memuat ulang halaman perangkat**: proses utama dipanggil `deviceWeb.setVisible(false)`, bukan `deviceWeb.close()` (Task 6; dibuktikan lewat mock IPC yang menghitung panggilan, lalu wajib diuji ulang di perangkat nyata, Task 17).
8. **Tahap `verifying` yang gagal SETELAH SN diketahui tidak menghapus baris Draft Serial** — ditandai `needsRecheck`, bukan didiamkan atau dibuang (Task 7, 9, 16). Tahap yang gagal SEBELUM SN diketahui tidak membuat baris apa pun.
9. Baris Global Constraints menegaskan: TIDAK ADA pintasan baru untuk toggle Panel web (hanya menu Layout + palet) karena `Ctrl+Alt+V` sudah dipakai preset "Fokus penampil" (Task 14, 8).
10. Pengalih interface (port router) TIDAK diimplementasikan — tidak ada task untuk itu di rencana ini (lihat spek §5.13); jangan menambahkannya tanpa keputusan pemilik baru.

## Peta berkas

| Berkas | Tanggung jawab | Status |
|---|---|---|
| `web/src/app/shell/header-slot.tsx` | Konteks + `HeaderSlotProvider/Target/HeaderSlot` | SELESAI |
| `web/src/app/route-meta.ts` | opsi `bleed` + `bleedOf` | SELESAI |
| `web/src/modules/countrylock/lib/layout-prefs.ts` | tipe, bawaan, preset, parse/simpan susunan | SELESAI; **Task 14 menambah `showWeb`** |
| `web/src/modules/countrylock/use-workbench-layout.ts` | hook susunan per akun | SELESAI; **Task 14 memperluas `setFlag` untuk `showWeb`** |
| `.../workbench/workbench-frame.tsx` | daerah + `react-resizable-panels` + rentang lebar | SELESAI; **Task 14 menambah lipat editor (`showWeb`) + keadaan kosong** |
| `.../workbench/nav-controls.tsx` | `ModeSwitch`, `LayoutMenu` (3 centang), tombol palet | SELESAI; **Task 14 menambah baris centang ke-4 "Panel web"** |
| `countrylock/src/credentials/pool.ts` | logika murni kolam kredensial | SELESAI (`add/entries/touch/touchMany/prune/retain/count/clear`); **Task 15 menambah `remove`/`update`** |
| `countrylock/src/bridge-channels.ts`, `bridge-contract.ts` | jembatan v17 (`credentialAdd/Status`) | SELESAI; **Task 15 menambah `credentialList/Update/Remove`**; **Task 16 menambah tahap `verifying` + `info` di `InjectProgressDto`** |
| `desktop/src/main/credentials/pool.ts`, `ipc.ts`, preload, `fake-bridge.ts` | kolam bersama proses utama + jembatan | SELESAI untuk add/status; **Task 15 menambah list/update/remove** |
| `desktop/src/main/inject-runner.ts`, `device/info.ts` | jalur inject Tunggal | belum disentuh; **Task 16 menambah baca-ulang info + tahap `verifying`** |
| `.../workbench/control-panel.tsx`, `single-device-form.tsx`, `credential-section.tsx` | panel kontrol (Koneksi, Perangkat target/Konfigurasi batch, Kredensial tambahan sebagai DAFTAR) | **BARU — Task 5 (rewrite)** |
| `.../workbench/editor-area.tsx`, `multi-device-table.tsx` | editor: penampil + tabel Multi gaya `DataTable` (checkbox, dropdown aksi, klik baris = pilih) | **BARU — Task 6 (rewrite, menggantikan model sub-tab)** |
| `.../workbench/bottom-panel.tsx`, `result-panel.tsx`, `log-panel.tsx`, `draft-table.tsx`, `device-data-panel.tsx` | panel bawah: Hasil inject (dengan `verifying`/needsRecheck), Log (per baris terpilih), Draft Serial, **Data perangkat (tab baru)** | **BARU — Task 7 (rewrite)** |
| `.../workbench/status-bar.tsx`, `command-palette.tsx`, `commands.ts`, `use-workbench-shortcuts.ts` | status (termasuk Data Item + bundel), palet (+ toggle Panel web), pintasan | **BARU — Task 8 (rewrite)** |
| `web/src/modules/countrylock/use-credentials.ts` | hook kredensial Tunggal: `list/add/update/remove` + wiring "Isi kredensial…" dan tahap `verifying` | **BARU — Task 13 (rewrite)** |

---

### Task 1: HeaderSlot dan opsi `bleed` (web, cangkang)

**Files:**
- Create: `web/src/app/shell/header-slot.tsx`, `web/src/app/shell/header-slot.test.tsx`
- Modify: `web/src/app/shell/app-shell.tsx` (header + `<main>`), `web/src/app/route-meta.ts` (`StaticDataRouteOption.bleed?: boolean`, `bleedOf(matches): boolean`), `web/src/routes/country-lock.tsx` (`staticData: { pageWidth: 'full', bleed: true }`, header ringan memakai target dan `<main>` tanpa padding), `web/src/app/shell/app-shell.test.tsx`, `web/src/routes/country-lock.test.tsx`

**Interfaces:**
- Produces: `HeaderSlotProvider({ children })`, `HeaderSlotTarget({ className? })` (merender `<div data-slot="header-slot" className="contents">` dan mendaftarkan elemennya ke konteks), `HeaderSlot({ children })` (portal ke target; `null` bila target belum ada), `bleedOf(matches): boolean`.

- [ ] **Step 1: Tes gagal.** `header-slot.test.tsx`: (a) `HeaderSlot` tanpa `HeaderSlotTarget` tidak merender apa pun dan tidak melempar; (b) dengan Provider + Target, isi `HeaderSlot` muncul di dalam `[data-slot="header-slot"]`; (c) setelah `HeaderSlot` di-unmount isinya hilang. Di `app-shell.test.tsx`: header memuat `[data-slot="header-slot"]` setelah breadcrumb; rute ber-`bleed` membuat `<main>` bertanda kelas `p-0` dan `[--main-pad:0px]` (bukan `p-[var(--main-pad)]`). Di `country-lock.test.tsx`: tanpa sesi, header ringan memuat `[data-slot="header-slot"]` dan `<main>` tanpa `p-4`.
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/app/shell/header-slot.test.tsx` → gagal (modul belum ada).
- [ ] **Step 3: Implementasi** `header-slot.tsx` (state target lewat `useState<HTMLElement|null>` di Provider; `createPortal`). `app-shell.tsx`: bungkus dengan `HeaderSlotProvider` (hanya bila belum ada Provider di atasnya), sisipkan `<HeaderSlotTarget />` setelah `AppBreadcrumb` di cabang non-ponsel, turunkan kelas `<main>` dari `bleedOf(matches)` (bleed: `flex-1 p-0 [--main-pad:0px]`, tanpa `pb-[calc(...)]`). `route-meta.ts`: tambah opsi + `bleedOf` (pola `pageWidthOf`). `routes/country-lock.tsx`: bungkus cabang tanpa shell dengan `HeaderSlotProvider`, header ringan memuat `<HeaderSlotTarget />` antara merek dan kelompok kanan, `<main className="min-w-0 flex-1 p-0 [--main-pad:0px]">`; tambah `bleed: true` ke `staticData`.
- [ ] **Step 4: Jalankan** tiga berkas tes di atas + `route-meta-coverage.test.ts` → lulus. `bun run --cwd web typecheck` bersih.
- [ ] **Step 5: Commit** `feat(web): slot header dan opsi bleed untuk halaman tanpa padding`.

### Task 2: Susunan tersimpan per akun (web, logika murni + hook)

**Files:**
- Create: `web/src/modules/countrylock/lib/layout-prefs.ts` (+`layout-prefs.test.ts`), `web/src/modules/countrylock/use-workbench-layout.ts` (+`use-workbench-layout.test.tsx`)
- Modify: `web/src/modules/countrylock/lib/workbench-prefs.ts` (kunci lama hanya dibaca untuk migrasi) dan `use-viewer-fold.ts` bila masih dipakai sampai T9

**Interfaces:**
- Produces:
  ```ts
  export type PresetName = 'Standar' | 'Fokus penampil' | 'Ringkas' | 'Kustom';
  export interface LayoutPrefs { v: 1; preset: PresetName; showPanel: boolean; showBottom: boolean; showStatus: boolean;
    sizes: { panel: number; bottom: number; multi: number }; bottomTab: 'hasil' | 'log' | 'draft' }
  export const DEFAULT_LAYOUT: LayoutPrefs;
  export const PRESETS: Record<'Standar' | 'Fokus penampil' | 'Ringkas', Partial<LayoutPrefs>>;
  export function layoutKey(email: string | null): string;          // 'qc.countrylock.layout:<email lower | anon>'
  export function parseLayoutPrefs(raw: unknown): LayoutPrefs;       // defensif per bidang
  export function loadLayout(email: string | null): LayoutPrefs;
  export function saveLayout(email: string | null, prefs: LayoutPrefs): void;  // try/catch
  export function useWorkbenchLayout(email: string | null): { prefs: LayoutPrefs; applyPreset(name: Exclude<PresetName,'Kustom'>): void;
    setFlag(key: 'showPanel' | 'showBottom' | 'showStatus', value: boolean): void; setSizes(patch: Partial<LayoutPrefs['sizes']>): void;
    setBottomTab(tab: LayoutPrefs['bottomTab']): void; reset(): void };
  ```
  Ukuran dalam piksel: panel 240-480 (bawaan 300), bottom 90-420 (bawaan 230), multi = rasio tabel (0,4-0,8; bawaan 0,58).

- [ ] **Step 1: Tes gagal** (`layout-prefs.test.ts`): `parseLayoutPrefs(null|'x'|{}|{v:2}|{v:1,sizes:{panel:9999}})` mengembalikan `DEFAULT_LAYOUT` (bidang rusak dijepit/jatuh ke bawaan; tidak melempar); preset `Fokus penampil` menghasilkan `showPanel:false, bottom 110`; `layoutKey('A@B.com')` = `qc.countrylock.layout:a@b.com` dan `layoutKey(null)` = `...:anon`; dua akun menyimpan susunan berbeda dan tidak saling membaca; mengubah satu bidang dari preset membuat `preset: 'Kustom'`; migrasi: kunci lama `qc.countrylock.workbench` `{viewerOpen:false}` tidak merusak parse (diabaikan). Hook: `applyPreset('Ringkas')` menulis ke `localStorage`; render ulang dengan email berbeda memuat susunan akun itu.
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/countrylock/lib/layout-prefs.test.ts` → gagal.
- [ ] **Step 3: Implementasi** sesuai Interfaces; hook memakai `useState(() => loadLayout(email))` + efek memuat ulang saat `email` berubah, setiap mutasi memanggil `saveLayout`.
- [ ] **Step 4: Jalankan** kedua tes → lulus; typecheck bersih.
- [ ] **Step 5: Commit** `feat(countrylock): susunan ruang kerja tersimpan per akun`.

### Task 3: Kerangka daerah dan rentang lebar (web)

**Files:**
- Modify: `web/package.json` + `bun.lock` (tambah `react-resizable-panels`; jalankan dari `web/`: `bunx --bun shadcn@latest add resizable`, yang membuat `web/src/components/ui/resizable.tsx`; pin versi tepat)
- Create: `.../workbench/workbench-frame.tsx` (+`.test.tsx`), `.../workbench/use-workbench-range.ts` (+`.test.ts`)

**Interfaces:**
- Consumes: `LayoutPrefs`, `useWorkbenchLayout` (T2).
- Produces:
  ```ts
  export type WorkbenchRange = 'wide' | 'mid' | 'small';
  export function rangeOf(width: number): WorkbenchRange;            // >=1100 wide, >=900 mid, else small
  export function useWorkbenchRange(ref: RefObject<HTMLElement | null>): WorkbenchRange;  // ResizeObserver
  export interface WorkbenchFrameProps { layout: ReturnType<typeof useWorkbenchLayout>; panelOpenMobile: boolean; onPanelOpenMobileChange(open: boolean): void;
    controls: ReactNode; editor: ReactNode; bottom: ReactNode; status: ReactNode; multi: boolean; editorLeft?: ReactNode;
    onDraggingChange(dragging: boolean): void; range?: WorkbenchRange; }
  export function WorkbenchFrame(props: WorkbenchFrameProps): JSX.Element;
  ```
  `WorkbenchFrame` memegang `ref` ruang kerja, tinggi penuh (`h-full`), `data-slot`: `workbench`, `workbench-panel`, `workbench-editor`, `workbench-bottom`, `workbench-status`, `workbench-sash`.

- [ ] **Step 1: Tes gagal.** `rangeOf` : 1100→wide, 1099→mid, 900→mid, 899→small. Frame: `showPanel=false` tidak merender `[data-slot="workbench-panel"]`; `showBottom=false` tanpa panel bawah dan tanpa pembatas horizontal; `showStatus=false` tanpa status; rentang `mid` merender panel kontrol sebagai lapisan melayang hanya bila `panelOpenMobile` (dengan penutup latar `[data-slot="workbench-scrim"]` yang menutup panel saat diklik); rentang `small` + `multi` menampilkan `editorLeft` sebagai bar tab "Perangkat | Penampil" (`role="tablist"`); pembatas punya `role="separator"` dan dapat difokus; `onDraggingChange(true)` dipanggil saat seretan mulai dan `(false)` saat selesai (simulasikan lewat callback `onDragging` pustaka).
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/countrylock/components/workbench` → gagal.
- [ ] **Step 3: Implementasi.** Kelompok `PanelGroup` horizontal `[panel kontrol | tengah]`, vertikal `[editor | bawah]`; ukuran dari `layout.prefs.sizes` (piksel→persen via lebar container), `onLayout` memanggil `layout.setSizes` (di-throttle); dua klik pada `PanelResizeHandle` mengembalikan bawaan; panel kontrol dan bawah `collapsible` mengikuti flag. Tinggi: kontainer `h-full` (tinggi disuplai induk di T9).
- [ ] **Step 4: Jalankan** tes → lulus; `bun run --cwd web typecheck`; `bun run lint`.
- [ ] **Step 5: Commit** `feat(countrylock): kerangka ruang kerja dengan daerah yang dapat diubah ukuran`.

### Task 4: Kontrol navbar: mode, layout, palet (web)

**Files:**
- Create: `.../workbench/nav-controls.tsx` (+`.test.tsx`)

**Interfaces:**
- Consumes: `HeaderSlot` (T1), `useWorkbenchLayout` (T2).
- Produces:
  ```ts
  export interface NavControlsProps { mode: 'single' | 'multi'; onModeChange(mode: 'single' | 'multi'): void; modeLocked: boolean;
    lockedMessage: string; layout: ReturnType<typeof useWorkbenchLayout>; range: WorkbenchRange; onOpenPalette(): void;
    onSaveLayout(): void; notify(message: string): void }
  export function NavControls(props: NavControlsProps): JSX.Element;   // dirender di dalam <HeaderSlot>
  ```
  `ModeSwitch` = `role="group"` dua `button aria-pressed`; `LayoutMenu` = `DropdownMenu` (radio preset, centang Panel kontrol/Panel bawah/Bilah status, "Simpan susunan saat ini…", "Atur ulang ke bawaan"); label kontrol disembunyikan pada rentang `small` (hanya ikon + `aria-label`).

- [ ] **Step 1: Tes gagal.** Klik "Multi" memanggil `onModeChange('multi')`; dengan `modeLocked` klik "Multi" **tidak** memanggil `onModeChange` dan memanggil `notify(lockedMessage)`; menu Layout: memilih "Fokus penampil" memanggil `layout.applyPreset`, mencentang "Panel bawah" memanggil `layout.setFlag('showBottom', false)`; tombol menu menampilkan `Layout: <preset>`; pada `range='small'` teks "Tunggal"/"Multi" tidak dirender tetapi `aria-label` ada; menu tidak memuat butir pengganti mode.
- [ ] **Step 2-4:** jalankan (gagal) → implementasi memakai `ui/dropdown-menu` dan `Button color/variant` → jalankan (lulus).
- [ ] **Step 5: Commit** `feat(countrylock): tombol mode, menu layout, dan palet di navbar`.

### Task 5: Panel kontrol (web)

**Files:**
- Create: `.../workbench/control-panel.tsx`, `.../workbench/single-device-form.tsx`, `.../workbench/credential-section.tsx` (+ tes masing-masing)
- Modify: `web/src/modules/countrylock/components/country-lock-page.tsx` (hanya mengekstrak `deviceCard` baris 228-411 ke `single-device-form.tsx`; perilaku sama)

**Interfaces:**
- Consumes: `useCredentials` dari Task 13 (`list/add/update/remove`, lihat Interfaces Task 13) — dikerjakan setelah Task 15 (kanal jembatan) ada; `ConnectionCard`/`MultiForm` yang ada (dipindah tanpa ubah perilaku).
- Produces:
  ```ts
  export function ControlSection(p: { id: string; title: string; open: boolean; onToggle(): void; badge?: ReactNode; action?: ReactNode; children: ReactNode }): JSX.Element; // tombol judul dengan aria-expanded
  export interface CredentialRow { id: number; username: string; password: string }
  export function CredentialSection(p: { rows: readonly CredentialRow[]; supported: boolean; unsupportedNote?: string;
    onAdd(c: { username: string; password: string }): void; onUpdate(id: number, c: { username: string; password: string }): void;
    onRemove(id: number): void; open: boolean; onToggle(): void }): JSX.Element;
  // Daftar baris `{id, username, password}` — SANDI TAMPIL APA ADANYA (A4 dibatalkan 2026-12-07, butir 63 "Diubah").
  // Tombol "Tambah" membuka dialog KOSONG; tombol "Ubah" per baris membuka dialog TERISI username/password baris itu.
  // Simpan dialog memanggil onAdd (mode tambah) atau onUpdate(id, ...) (mode ubah, id dari baris yang diklik).
  export function ControlPanel(p: { sections: { connection: ReactNode; target: ReactNode; targetTitle: string; credentials: ReactNode };
    footer: ReactNode; onHide(): void }): JSX.Element;   // footer = tombol Inject/Inject All + Auto Inject, selalu terlihat
  export function SingleDeviceForm(p: UseCountryLockForm & {...}): JSX.Element;  // builder menurunkan props dari JSX inline yang diekstrak
  ```

- [ ] **Step 1: Tes gagal.** `ControlSection`: klik judul memanggil `onToggle`, isi tersembunyi saat `open=false`, `aria-expanded` benar. `CredentialSection`: merender satu baris per `rows[]` dengan `username` DAN `password` terlihat apa adanya (sandi BOLEH tampil — A4 dibatalkan 2026-12-07); klik "Ubah" pada baris membuka dialog dengan field username/password **TERISI** nilai baris itu (bukan kosong); klik "Tambah" membuka dialog kosong; menyimpan dialog mode tambah memanggil `onAdd`, mode ubah memanggil `onUpdate(id, ...)` dengan `id` baris yang diklik; klik Hapus memanggil `onRemove(id)`; username kosong atau >128 atau karakter kontrol menonaktifkan tombol Simpan dialog; `supported=false` menampilkan `unsupportedNote` dan menyembunyikan daftar/tombol; badge menampilkan "N antrean" dari `rows.length`. `ControlPanel`: `footer` ada di luar area gulir (selalu terlihat), tombol sembunyikan memanggil `onHide`. `SingleDeviceForm`: tes yang ada di `country-lock-page.test.tsx` untuk kartu Perangkat dipindahkan (Merk/Tipe/Firmware/BU/Lokasi, badge ping, Auto Inject) dan tetap lulus.
- [ ] **Step 2-4:** gagal → implementasi → lulus.
- [ ] **Step 5: Commit** `feat(countrylock): panel kontrol dengan daftar kredensial tambahan`.

### Task 6: Editor dan tabel perangkat Multi (web, penampil)

**Files:**
- Create: `.../workbench/editor-area.tsx`, `.../workbench/multi-device-table.tsx` (+ tes)
- Modify: `web/src/modules/countrylock/components/device-web-panel.tsx` (+`device-web-panel.test.tsx`, `device-web-overlays.test.tsx`); hapus `multi-device-table.tsx` LAMA (tabel ad-hoc tanpa checkbox) dan tesnya bila berkas berbeda nama dari yang Create di atas

**Interfaces:**
- Consumes: `useRowSelection`, `RowActions`, `RowAction.submenu`, `BulkBar`, `useBulkAction` dari kit `web/src/components/data-table/`; `useCredentials` (Task 13) untuk tombol "Isi kredensial…"; `layout.setFlag('showWeb', ...)` dan `layout.prefs.showWeb` dari Task 14 (untuk tombol mata — jalur toggle KETIGA, lihat butir 67/68).
- Produces:
  ```ts
  export function EditorArea(p: { multi: boolean; showPanelButton: boolean; onShowPanel(): void; showWeb: boolean;
    onToggleWeb(): void; selected?: ReactNode; deviceTable?: ReactNode; web: ReactNode }): JSX.Element;
  // Editor TIDAK lagi punya sub-tab per perangkat (G6/butir 60: Data perangkat dan Riwayat dipindah ke panel bawah, Task 7).
  // TOOLBAR TIPIS PERMANEN (butir 68) di atas isi, SELALU dirender (Tunggal MAUPUN Multi): kiri = tombol "Tampilkan panel
  // kontrol" (hanya saat `showPanelButton`), kanan = tombol ikon mata "Tampilkan atau sembunyikan panel web" (SELALU
  // tampil, memanggil `onToggleWeb`; `aria-pressed`/judul berbeda menurut `showWeb`). Di bawah toolbar: Tunggal = `web`
  // saja; Multi = `deviceTable` (kiri) + `web` (kanan, baris terpilih), split horizontal (reuse `prefs.sizes.multi`).
  export interface MultiRow { mac: string; ip: string; model: string; serial: string; status: string; credentialsExhausted: boolean }
  export function MultiDeviceTable(p: { rows: readonly MultiRow[]; selectedMac: string | null; onSelectRow(mac: string): void;
    selection: ReturnType<typeof useRowSelection>; onBulk: { inject(macs: string[]): void; stop(macs: string[]): void; remove(macs: string[]): void };
    rowActions(row: MultiRow): RowAction[]; onFillCredential(mac: string): void }): JSX.Element;
  ```
  `DeviceWebPanel` mendapat prop `forcedHidden?: 'drag' | 'panel-overlay' | 'web-off'` (`'web-off'` = `showWeb===false`, dipasang proses utama via `setVisible(false)`, BUKAN `close()` — Review Focus 6/7) yang menggabung ke aturan sembunyi yang ada (`hiddenReason`); bilah alamat memakai ikon netral (tanpa gembok/peringatan).

- [ ] **Step 1: Tes gagal.** `EditorArea`: toolbar SELALU dirender terlepas dari `multi`; `showPanelButton=true` merender tombol "Tampilkan panel kontrol" sebagai elemen PERTAMA toolbar (sebelum tombol mata); tombol mata SELALU ada (assert `aria-label` cocok `/panel web/i`) dan klik memanggil `onToggleWeb`; `showWeb=false` memberi tombol mata `aria-pressed="false"`/judul "Tampilkan panel web", `showWeb=true` sebaliknya; Tunggal (`multi=false`) tidak merender `deviceTable` sama sekali; Multi merender `deviceTable` lalu `web` DI BAWAH toolbar. `DeviceWebPanel`: `forcedHidden='web-off'` menyembunyikan tampilan DAN memanggil `bridge.deviceWeb.setVisible(false)` — TIDAK memanggil `bridge.deviceWeb.close` (assert via mock, dibedakan dari pemanggilan `close`); kembali ke `forcedHidden=undefined` memanggil `setVisible(true)` TANPA `reload` (assert `reload` tidak terpanggil — "tanpa memuat ulang"); tidak ada teks yang cocok `/sertifikat|certificate|TLS/i`. `MultiDeviceTable`: kolom checkbox paling kiri (header `aria-label` "Pilih semua"); TANPA kolom "Lihat" — klik badan baris (bukan checkbox/sel Aksi) memanggil `onSelectRow(mac)`; sel Aksi berisi SATU `RowActions` dropdown per baris, isinya dari `rowActions(row)`; baris berbaris `credentialsExhausted=true` menampilkan badge "Ditolak" dan tombol inline "Isi kredensial…" yang memanggil `onFillCredential(mac)`; mencentang 2 baris lalu klik aksi massal memanggil `onBulk.*` dengan kedua mac; serial kosong tampil "—" (tidak pernah "undefined").
- [ ] **Step 2-4:** gagal → implementasi (kit `DataTable`/`RowActions`/`BulkBar`, bukan tabel ad-hoc) → lulus; tes lama `device-web-*` diperbarui seperlunya, tetap hijau.
- [ ] **Step 5: Commit** `feat(countrylock): editor dengan toolbar, toggle panel web, dan tabel perangkat Multi gaya DataTable`.

### Task 7: Panel bawah (web)

**Files:**
- Create: `.../workbench/bottom-panel.tsx`, `.../workbench/result-panel.tsx`, `.../workbench/log-panel.tsx`, `.../workbench/draft-table.tsx`, `.../workbench/device-data-panel.tsx`, `.../workbench/device-data.ts`, `.../workbench/merge-logs.ts` (+ tes)
- Hapus (di Task 9, setelah tidak dipakai): `inject-progress-dialog.tsx` beserta tesnya

**Interfaces:**
- Consumes: `InjectProgressDto` dengan tahap `verifying` + `info` dari Task 16.
- Produces:
  ```ts
  export interface DeviceDataRow { label: string; value: string }
  export function deviceDataRows(input: { address: string; model?: string; serial?: string; country?: string; firmware?: string;
    status: string; inDraft: boolean; lastActivity?: string; credentialSource?: string }): DeviceDataRow[]; // nilai kosong → '—'
  export function deviceDataFromMulti(d: MultiRow): DeviceDataRow[];
  export function deviceDataFromSingle(info: DeviceInfo | null, last: InjectLastResult | null, address: string, inDraft: boolean): DeviceDataRow[];
  export function DeviceDataPanel(p: { rows: readonly DeviceDataRow[] }): JSX.Element;    // tab "Data perangkat" (BARU, butir 60)
  export interface LogLine { time: string; source: string; text: string }
  export function mergeDeviceLogs(devices: readonly Pick<MultiDeviceDto, 'ip' | 'log'>[], limit?: number): LogLine[];
  export function BottomPanel(p: { tab: 'hasil'|'log'|'draft'|'data'; onTab(t): void; counts: { log: number; draft: number };
    maximized: boolean; onToggleMax(): void; onClose(): void; result: ReactNode; log: ReactNode; draft: ReactNode; data: ReactNode }): JSX.Element;
  export function ResultPanel(p: { mode: 'single'|'multi'; progress: InjectProgressDto | null; last: InjectLastResult | null;
    counts?: MultiCounts; message?: string; onCancel(): void }): JSX.Element;      // menggantikan InjectProgressDialog
  export interface DraftRow { id: string; serial: string; type: string; source: string; needsRecheck?: boolean }
  export function DraftTable(p: { rows: readonly DraftRow[]; canRecord: boolean; onRecord(): void }): JSX.Element;
  ```
  `PROGRESS_LABELS`: `connecting→'Terhubung'`, `sending→'Kirim skrip'`, `running→'Kirim skrip'`, `verifying→'Simpan ke SN · Verifikasi'` (satu label menutupi dua aksi — SN sudah dicatat saat tahap ini mulai, lihat Task 9).

- [ ] **Step 1: Tes gagal.** `mergeDeviceLogs`: urut waktu dari baris `[HH:MM:SS]`, `source` = alamat perangkat, memotong di `limit`, baris tanpa awalan waktu tidak melempar. `deviceDataRows`: bidang `undefined`/`''` → `'—'`. `ResultPanel` Tunggal: `progress.stage='verifying'` menampilkan tahap "Simpan ke SN · Verifikasi" sebagai tahap aktif (bukan sudah selesai); hasil sukses menampilkan Model/Serial/Negara/Alamat dari `last`; hasil `failed` dengan `last.info` TERISI menampilkan pesan DAN keterangan "Serial sudah tercatat, perlu dicek ulang" (bukan hanya "gagal" polos); hasil `failed` TANPA `last.info` hanya menampilkan pesan gagal biasa; tidak ada `role="dialog"`. `DraftTable`: baris `needsRecheck=true` menampilkan badge "Perlu dicek ulang" berwarna beda dari status centang biasa (token semantik, bukan palet mentah); tombol "Catat Serial Number" hanya bila `canRecord`. `BottomPanel`: empat tab (`hasil`, `log`, `draft`, `data`) menampilkan hitungan pada `log`/`draft`; `maximized` menandai wadah; tombol tutup memanggil `onClose`. `DeviceDataPanel`: merender tiap `rows[]` sebagai baris berlabel.
- [ ] **Step 2-4:** gagal → implementasi → lulus.
- [ ] **Step 5: Commit** `feat(countrylock): panel bawah dengan tab Data perangkat dan tahap verifikasi`.

### Task 8: Bilah status, palet perintah, pintasan (web)

**Files:**
- Create: `.../workbench/status-bar.tsx`, `.../workbench/command-palette.tsx`, `.../workbench/commands.ts`, `.../workbench/use-workbench-shortcuts.ts` (+ tes)
- Modify: `web/src/modules/countrylock/components/catalog-sync-button.tsx` (relabel "Katalog" → "Data Item" di teks yang terlihat; tidak ada perubahan perilaku sinkron)

**Interfaces:**
- Consumes: `layout.setFlag('showWeb', ...)` dari Task 14 (untuk perintah palet "Tampilkan atau sembunyikan panel web", TANPA pintasan khusus — Review Focus 9).
- Produces:
  ```ts
  export interface WorkbenchCommand { id: string; label: string; hint?: string; run(): void }
  export function buildCommands(a: { inject(): void; injectAll(): void; setMode(m: 'single'|'multi'): void; togglePanel(): void;
    toggleBottom(): void; toggleWeb(): void; applyPreset(p: 'Standar'|'Fokus penampil'|'Ringkas'): void; syncBundle(): void;
    syncCatalog(): void; recheckNetwork(): void; multiAvailable: boolean }): WorkbenchCommand[];
  export function filterCommands(cmds: readonly WorkbenchCommand[], query: string): WorkbenchCommand[];
  export function CommandPalette(p: { open: boolean; onOpenChange(o: boolean): void; commands: readonly WorkbenchCommand[] }): JSX.Element;
  export function shortcutAction(e: Pick<KeyboardEvent,'key'|'ctrlKey'|'metaKey'|'shiftKey'|'altKey'> & { getModifierState(k: string): boolean }): ShortcutId | null;
  export function useWorkbenchShortcuts(handlers: Partial<Record<ShortcutId, () => void>>, enabled: boolean): void;
  export function StatusBar(p: { network: {tone; label}; router: {tone; label}; modeLabel: string; layoutLabel: string;
    multiCounts?: MultiCounts; dataItemLabel: string; bundleLabel?: string; onSyncDataItem(): void; onItem(id: string): void }): JSX.Element;
  // "Data Item" (bukan "Katalog", butir 61): status bar adalah SATU-SATUNYA tempat sinkron Data Item/bundel; tombol
  // `CatalogSyncButton` yang sebelumnya inline di badan halaman (country-lock-page.tsx baris ~470) DIHAPUS dari sana (Task 9).
  ```
  `ShortcutId = 'palette'|'bottom'|'bottomMax'|'panel'|'focusViewer'|'mode'|'inject'` (TIDAK bertambah untuk Panel web — tidak ada `ShortcutId` baru di task ini, Review Focus 9).

- [ ] **Step 1: Tes gagal.** `shortcutAction`: ketujuh kombinasi yang ada tetap bekerja (Ctrl+Shift+P→palette, dst., `Ctrl+B`→`null`, AltGraph→`null`, kunci polos→`null`); TIDAK ADA kombinasi baru untuk `toggleWeb` (dicek lewat daftar lengkap `ShortcutId`, memastikan tidak membengkak tanpa sengaja). `buildCommands`: daftar memuat butir baru "Tampilkan atau sembunyikan panel web" dengan `hint: undefined`, memanggil `toggleWeb`; tanpa `multiAvailable` tidak memuat butir Multi. `filterCommands('inj')` → Inject dan Inject All. `CommandPalette`: mengetik memfilter, klik butir memanggil `run` lalu menutup. `StatusBar`: merender `dataItemLabel` dengan teks yang TIDAK mengandung "Katalog" (assert `queryByText(/katalog/i)` null), klik area Data Item memanggil `onSyncDataItem`.
- [ ] **Step 2-4:** gagal → implementasi (listener `keydown` tunggal di `window`, bersih saat unmount) → lulus.
- [ ] **Step 5: Commit** `feat(countrylock): palet perintah, pintasan, dan bilah status berlabel Data Item`.

### Task 9: Rakit ulang `CountryLockPage` (web, integrasi)

**Files:**
- Modify: `web/src/modules/countrylock/components/country-lock-page.tsx` (+`country-lock-page.test.tsx`), `multi-panel.tsx` (+tes), `web/src/routes/country-lock.tsx` (+tes), `web/src/modules/countrylock/use-country-lock.ts` (menambah penanganan tahap `verifying`/`needsRecheck` dan penulisan Draft Serial lebih awal — lihat Step 3), `scripts/page-frame.test.ts` (periksa `ROUTE_EXCEPTIONS`: `/country-lock` tetap dikecualikan dengan alasan)
- Create: `web/src/modules/countrylock/use-workbench-height.ts` (+tes)
- Hapus: `workbench-layout.tsx` (+tes), `inject-progress-dialog.tsx` (+tes), tombol `CatalogSyncButton` inline dari badan halaman (pindah ke `StatusBar`, Task 8), komponen tak terpakai bila tidak ada pemakai lain

**Interfaces:**
- Consumes: semua dari Task 5-8, 13, 14, 16 (`InjectProgressDto.stage==='verifying'`/`info`); `useCountryLock`, `useMulti`, `useDeviceWeb`, `useOverlayOpen`, `useDraftRows`, `useCatalog`.
- Produces: `useWorkbenchHeight(): string` (nilai CSS `calc(100dvh - 3.5rem - <jumlah tinggi [data-app-banner]>px)`).
- **Logika SN-lebih-awal (butir 64, di `use-country-lock.ts` atau hook turunannya)**: pada event `onProgress` dengan `stage==='verifying'` DAN `info` terisi → panggil `draft.addRow({ serial: info.serial, type: ..., source: 'countrylock' })` SEKALI (idempoten per `req.id`, bukan dipanggil ulang pada event `verifying` kedua yang sama); pada hasil akhir `failed` dengan `info` terisi (gagal SAAT/SETELAH verifikasi) → `draft.markNeedsRecheck(serial)` pada baris yang SUDAH ditambahkan di atas (TIDAK menghapusnya); pada `failed` TANPA `info` → tidak melakukan apa pun pada draft (baris tidak pernah ditambahkan).

- [ ] **Step 1: Tes gagal** (menulis ulang tes halaman): (a) tanpa `HeadroomBar`; judul "Country Lock" di breadcrumb web; (b) `HeaderSlot` memuat `ModeSwitch`, `LayoutMenu` (4 centang termasuk "Panel web"), tombol palet; (c) mode Tunggal: panel kontrol memuat "Perangkat target", "Kredensial tambahan" (daftar, bukan jumlah); (d) Multi: "Konfigurasi batch" dan `MultiDeviceTable` ber-checkbox; (e) inject Tunggal berjalan → ganti mode ditolak dengan toast (Review Focus 2, regresi); (f) inject Tunggal berjalan → **tidak ada** `role="dialog"`, panel bawah tab "Hasil inject" menampilkan progres termasuk tahap `verifying`; (g) event `verifying` dengan `info` → baris baru muncul di tab "Draft Serial" SEBELUM hasil akhir diterima (Review Focus 8); (h) `failed` sesudahnya dengan `info` masih ada → baris itu bertanda "Perlu dicek ulang", TIDAK hilang; (i) overlay (menu Layout terbuka) memanggil `deviceWeb.setVisible(false)`; (j) menonaktifkan "Panel web" dari menu Layout membuat `[data-slot="workbench-editor"]` TIDAK ADA di DOM pada Tunggal dan `[data-slot="workbench-bottom"]` mengisi 100% tinggi kolom tengah (Review Focus 6, uji lipat sungguhan bukan `display` CSS semata); (k) Panel web DAN Panel bawah nonaktif sekaligus di Tunggal → status kosong dengan dua tombol pulihkan; (l) jembatan tanpa kanal `credentialList` (lebih lama dari Task 15) → bagian Kredensial tambahan menampilkan catatan "perlu pembaruan aplikasi" (Review Focus 4); (m) jendela `small` (lebar kontainer 800) → Multi menampilkan tab "Perangkat | Penampil" bergantian; (n) `useWorkbenchHeight` menambah tinggi spanduk `[data-app-banner]`; (o) tombol `CatalogSyncButton` TIDAK ADA lagi inline di badan halaman (hanya di `StatusBar`); (p) klik tombol ikon mata di toolbar editor (Task 6) menghasilkan efek yang SAMA dengan mencentang/mengosongkan "Panel web" di menu Layout (keduanya memanggil `layout.setFlag('showWeb', ...)` yang sama) — butir 67/68, jalur toggle ketiga.
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/countrylock src/routes/country-lock.test.tsx` → gagal.
- [ ] **Step 3: Implementasi.** Susun: `HeaderSlot` (NavControls) + `WorkbenchFrame` (tinggi `useWorkbenchHeight`, prop `showWeb` dari Task 14) dengan `controls=ControlPanel`, `editor=EditorArea` (diberi `showWeb={layout.prefs.showWeb}` dan `onToggleWeb={() => layout.setFlag('showWeb', !layout.prefs.showWeb)}` — SAMA dengan yang dipanggil kotak centang menu Layout dan perintah palet, butir 67/68), `bottom=BottomPanel`, `status=StatusBar`; `forcedHidden` penampil diturunkan dari `{drag, panelOverlay, webOff}`; `mode` tetap `useState`; email susunan dari `getSession().email`; logika SN-lebih-awal (lihat Interfaces) ditambahkan ke `use-country-lock.ts` tanpa mengubah bentuk `lastResult`/`progress` yang sudah dikonsumsi di tempat lain selain menambah `info`. Preset "Fokus penampil" tetap melipat sidebar aplikasi seperti sudah dirancang di Task 2 (`PRESETS['Fokus penampil'].collapseAppSidebar`); preset TIDAK menyentuh `showWeb` (bawaan `true` di semua preset, konsisten dengan `PRESETS` sebagai `Partial<LayoutPrefs>`).
- [ ] **Step 4: Jalankan** seluruh `bun run --cwd web test src/modules/countrylock src/routes src/app` + `bun run --cwd web typecheck` + `bun run lint` → hijau.
- [ ] **Step 5: Commit** `feat(countrylock): halaman Country Lock menjadi ruang kerja gaya editor`.

### Task 10: Ukuran minimal jendela (desktop)

**Files:** Modify `desktop/src/main/window.ts`; Create/Modify `desktop/src/main/window.test.ts` bila tes konfigurasi mudah; `desktop/changelog.d` di Task 17.

- [ ] **Step 1: Tes gagal**: konfigurasi `BrowserWindow` yang dibangun `createMainWindow` memuat `minWidth: 800` dan `minHeight: 560` (ekspor konstanta `WINDOW_MIN = { width: 800, height: 560 }` agar dapat diuji tanpa Electron).
- [ ] **Step 2-4:** gagal → tambah opsi dan konstanta di `window.ts:21-34` → `bun run --cwd desktop test src/main` hijau + typecheck.
- [ ] **Step 5: Commit** `feat(desktop): ukuran minimal jendela 800x560`.

### Task 11: Kolam kredensial murni + antarmuka di mesin Multi (countrylock)

**Files:**
- Create: `countrylock/src/credentials/pool.ts` (+`pool.test.ts`), `countrylock/src/credentials/index.ts`
- Modify: `countrylock/src/multi/credentials.ts` (re-ekspor dari `credentials/`), `countrylock/src/multi/engine.ts` (memakai `CredentialStore`)

**Interfaces:**
- Produces:
  ```ts
  export const CREDENTIAL_TTL_MS = 30 * 60_000;
  export interface QueuedCredential { id: number; usedAt: number; username: string; password: string }
  export interface CredentialStore { add(c: { username: string; password: string }, now: number): number; entries(): readonly QueuedCredential[];
    touch(id: number, now: number): void; prune(heldIds: ReadonlySet<number>, now: number): void; count(): number; clear(): void }
  export function createCredentialStore(): CredentialStore;     // implementasi dari fungsi murni yang ada
  export function candidateCredentials(base: { username: string; password: string } | null, store: CredentialStore): Array<{ id: number; username: string; password: string }>; // id 0 = bawaan, lalu antrean
  ```
  Perilaku `addCredential/pruneCredentials/credentialById/credentialSource/nextCredentialId` tidak berubah (diekspor ulang).

- [ ] **Step 1: Tes gagal** (`pool.test.ts`): `candidateCredentials` mengembalikan bawaan (id 0) lalu entri antrean urut; entri kedaluwarsa (`usedAt` + 30 menit) dibuang oleh `prune` kecuali `held`; `touch` memperpanjang; `add` memberi id berurutan mulai 1; `count()` menghitung hanya yang berlaku. **Seluruh tes mesin** (`countrylock/src/multi/engine*.test.ts`, 1300+ baris) dijalankan tanpa perubahan setelah refaktor.
- [ ] **Step 2: Jalankan** `bun run --cwd countrylock test` → tes baru gagal, tes mesin hijau (baseline).
- [ ] **Step 3: Implementasi.** Pindahkan logika; `engine.ts` menyimpan `store: CredentialStore` (bawaan `createCredentialStore()`, dapat disuntik lewat `ports.credentialStore?`) menggantikan `let queue` (baris ~319, 602, 1432, 1530) tanpa mengubah urutan coba/`markUsed`.
- [ ] **Step 4: Jalankan** `bun run --cwd countrylock test` dan typecheck → semua hijau.
- [ ] **Step 5: Commit** `refactor(countrylock): kolam kredensial dengan antarmuka CredentialStore`.

### Task 12: Kolam bersama di proses utama + jembatan v17 (desktop + countrylock kontrak)

**Files:**
- Modify: `countrylock/src/bridge-channels.ts` (`BRIDGE_VERSION` 17, `CREDENTIALS_BRIDGE_VERSION = 17`, kanal `credentialAdd`, `credentialStatus`, event `CREDENTIALS_CHANGE_EVENT = 'qc:credentials:changed'`), `countrylock/src/bridge-contract.ts` (`QcBridge.credentials`, skema `CredentialAddSchema` = `MultiCredentialSchema`, `CredentialStatusDto { count: number }`, `DeviceRequestSchema`/`InjectRequestSchema`: `target.username/password` opsional; `BRIDGE_ARGS` baru), `countrylock/src/bridge-contract.test.ts` (angka 16→17, jumlah kanal)
- Create: `desktop/src/main/credentials/pool.ts` (+test)
- Modify: `desktop/src/main/ipc.ts` (+`ipc.test.ts`), `desktop/src/main/index.ts` (membangun kolam, meneruskannya ke `registerIpc` dan ke host Multi sebagai `credentialStore`, event ke renderer), `desktop/src/preload/index.ts`, `web/src/modules/countrylock/fake-bridge.ts`, `desktop/src/main/device/info.ts` dan jalur `runInjectDetailed` (menerima daftar kandidat)

**Interfaces:**
- Consumes: `CredentialStore`, `candidateCredentials` (T11).
- Produces: `QcBridge.credentials: { add(c): Promise<void>; status(): Promise<{ count: number }>; onChange(cb: (s: { count: number }) => void): () => void }`; perilaku: `device.readInfo`/`inject.run` tanpa kredensial → proses utama menyusun kandidat (`base` dari profil Merk pada bundel aktif lewat `brand`, lalu kolam), mencoba berurutan; `PERMISSION_DENIED` (`res.ok || res.error !== 'PERMISSION_DENIED'`) = lanjut ke kandidat berikut; sukses/gagal selain itu = berhenti; kredensial yang berhasil di-`touch`. Dengan `target.username/password` hadir (jembatan lama) perilaku lama persis. Sandi disamarkan di log/galat memakai daftar `secrets` kandidat.

- [ ] **Step 1: Tes gagal.** Kontrak: `BRIDGE_VERSION === 17`; `BRIDGE_ARGS` memuat kanal baru; `DeviceRequestSchema` menerima `target` tanpa kredensial dan tetap menolak username >128/karakter kontrol bila ada; `credentialAdd` menolak sandi >256. Proses utama (`ipc.test.ts`): `credentialAdd` menambah ke kolam dan memancarkan event berisi `count` saja (tidak memuat sandi); `device.readInfo` tanpa kredensial dengan bawaan salah + antrean benar → sukses setelah kandidat kedua dan antrean di-`touch`; semua kandidat `PERMISSION_DENIED` → hasil galat kredensial (`isCredentialFailure`) tanpa membocorkan sandi; kolam kosong dan bawaan benar → sukses; kolam yang sama terlihat oleh `multi.addCredential` (menambah lewat salah satu jalur terlihat di `credentialStatus`); entri kedaluwarsa tidak dicoba (jam disuntik). Penyamaran: sandi kandidat tidak muncul di pesan progres.
- [ ] **Step 2: Jalankan** `bun run --cwd countrylock test` dan `bun run --cwd desktop test src/main` → gagal.
- [ ] **Step 3: Implementasi** sesuai Interfaces; host Multi menerima kolam yang sama lewat `ports`/`deps` (`credentialStore`), `multi.addCredential` menulis ke kolam bersama.
- [ ] **Step 4: Jalankan** kedua suite + kedua typecheck + `bun run lint` → hijau.
- [ ] **Step 5: Commit** `feat(desktop): kolam kredensial bersama dan jembatan v17`.

### Task 13: Antrean kredensial untuk mode Tunggal (web)

**Files:**
- Create: `web/src/modules/countrylock/use-credentials.ts` (+`.test.tsx`)
- Modify: `web/src/modules/countrylock/use-country-lock.ts` (+`use-country-lock.test.tsx`), wiring `CredentialSection` (Task 5) dan `MultiDeviceTable` (Task 6) di `country-lock-page.tsx`, `credential-dialog.tsx` (tetap untuk jembatan tanpa kanal kredensial opsional)

**Interfaces:**
- Consumes: kanal `credentialAdd/Status/List/Update/Remove` dari Task 15.
- Produces:
  ```ts
  export function useCredentials(bridge): {
    supported: boolean;                      // bridge punya kanal credentials (deteksi keberadaan `bridge.credentials`, bukan nomor versi — Global Constraints)
    rows: readonly { id: number; username: string; password: string }[];  // sandi apa adanya, A4 dibatalkan 2026-12-07
    add(c: { username: string; password: string }): Promise<void>;
    update(id: number, c: { username: string; password: string }): Promise<void>;
    remove(id: number): Promise<void>;
  };
  ```
  Baca `credentialList()` awal + `onChange` (memanggil ulang `credentialList`, event tetap tanpa muatan). Perilaku `useCountryLock`: bila `credentials.supported`, `bridge.device.readInfo` dan `bridge.inject.run` dipanggil **tanpa** `username/password`; kegagalan kredensial (`credentialsExhausted`-setara untuk Tunggal) → pesan "Kredensial ditolak. Tambah kredensial tambahan di panel kontrol." DAN sebuah `onFillCredential` yang membuka bagian Kredensial tambahan terfokus (dipakai juga oleh tombol inline "Isi kredensial…" di Task 6 untuk Multi, dan oleh bagian setara di Tunggal); menambah/mengubah kredensial memicu pemeriksaan ulang perangkat (panggil ulang `readInfo`). Bila tidak didukung: alur lama utuh (`CredentialDialog`).

- [ ] **Step 1: Tes gagal.** Hook: `supported` false bila `bridge.credentials` tidak ada; `rows` mengikuti `credentialList()` + `onChange` termasuk bidang `password` apa adanya; `add/update/remove` memanggil kanal yang sesuai dengan argumen yang benar. `useCountryLock` + bridge dengan kanal kredensial: panggilan `readInfo` tidak membawa `username`/`password`; `credentialPrompt` tetap `null` saat `PERMISSION_DENIED`; setelah `credentials.add`/`update`, `readInfo` dicoba lagi (Review Focus "Isi kredensial…"). Bridge tanpa kanal kredensial: perilaku lama (tes yang ada tetap lulus).
- [ ] **Step 2-4:** gagal → implementasi → `bun run --cwd web test src/modules/countrylock` hijau.
- [ ] **Step 5: Commit** `feat(countrylock): antrean kredensial tambahan untuk mode Tunggal`.

### Task 14: Panel web — lipat tata letak, checkbox Layout, keadaan kosong (web)

**Files:**
- Modify: `web/src/modules/countrylock/lib/layout-prefs.ts` (+test yang sudah ada), `web/src/modules/countrylock/use-workbench-layout.ts` (+test), `.../workbench/workbench-frame.tsx` (+test), `.../workbench/nav-controls.tsx` (+test)
- Create: `.../workbench/empty-workbench.tsx` (+test) — status kosong Tunggal (§5.3 keputusan perancang (g))

**Interfaces:**
- Produces: `LayoutPrefs.showWeb: boolean` (bawaan `true`, ditambah ke `DEFAULT_LAYOUT`, `parseLayoutPrefs` via `boolOr`, TANPA menaikkan `v`); `useWorkbenchLayout().setFlag` menerima `'showWeb'` sebagai union keempat (sama fungsi, tipe union diperluas); `WorkbenchFrameProps.showWeb: boolean` + `editorEmpty?: ReactNode` (dirender menggantikan region `editor`+`bottom` bila KEDUANYA `showWeb===false` dan `showBottom===false` pada mode Tunggal — `WorkbenchFrameProps.multi: boolean` yang sudah ada menentukan cabang ini); `EmptyWorkbench(p: { onShowWeb(): void; onShowBottom(): void }): JSX.Element` (teks "Semua panel tersembunyi" + dua tombol).
- Konsumen: Task 8 (checkbox ke-4 "Panel web" di `LayoutMenu`, array `[key,text,hint]` yang sudah ada di `nav-controls.tsx` diperluas satu baris `['showWeb', 'Panel web', null]`), Task 9 (merakit `showWeb`/`editorEmpty` ke `WorkbenchFrame`).

- [ ] **Step 1: Tes gagal.** `layout-prefs.test.ts` (tambahan): `DEFAULT_LAYOUT.showWeb === true`; `parseLayoutPrefs({v:1, showWeb: 'x'})` → `showWeb: true` (bawaan, bidang rusak); `parseLayoutPrefs({v:1})` (tanpa `showWeb` sama sekali, mensimulasikan data lama bila pernah ada) → `showWeb: true`. `use-workbench-layout.test.tsx`: `setFlag('showWeb', false)` menulis ke `localStorage` dan preset tidak menimpanya (preset tidak menyebut `showWeb`). `workbench-frame.test.tsx`: `showWeb=false` pada `multi=false` → `[data-slot="workbench-editor"]` TIDAK ADA di DOM dan `[data-slot="workbench-bottom"]` (bila `showBottom=true`) mengisi 100% tinggi kolom tengah (assert lewat `style`/kelas yang menunjukkan ukuran penuh, BUKAN sekadar kelas `hidden` pada elemen yang tetap berukuran sama — Review Focus 6); `showWeb=false` dan `showBottom=false` sekaligus pada `multi=false` → `editorEmpty` dirender menggantikan keduanya; `showWeb=false` pada `multi=true` TIDAK menyembunyikan `[data-slot="workbench-editor"]` (yang dilipat ada DI DALAM `editor`, dikerjakan Task 6, bukan di sini — frame hanya meneruskan `showWeb` sebagai prop ke `editor` lewat context/prop drilling, tidak memaksa apa pun untuk Multi). `nav-controls.test.tsx`: menu Layout menampilkan EMPAT kotak centang (Panel kontrol, Panel bawah, Panel web, Bilah status) dalam urutan itu; mencentang/mengosongkan "Panel web" memanggil `layout.setFlag('showWeb', ...)`.
- [ ] **Step 2: Jalankan** suite yang disebutkan → gagal.
- [ ] **Step 3: Implementasi.** `layout-prefs.ts`: tambah bidang + bawaan + parsing (pola `boolOr` yang sudah ada untuk 3 bidang lain). `workbench-frame.tsx`: pada Tunggal, `showWeb=false` membuat `ResizablePanel id="wb-editor"` tidak dirender (bukan `defaultSize={0}` — region harus hilang dari pohon layout, konsisten dengan cara `showBottom` sudah menghilangkan `wb-bottom` sama sekali) dan bungkus `center` dengan cabang: bila `!showWeb && !showBottom` (dan `!multi`) → render `editorEmpty` saja; selain itu render kombinasi region yang tampil seperti biasa. `nav-controls.tsx`: tambah baris keempat ke array checkbox yang sudah ada.
- [ ] **Step 4: Jalankan** keempat suite + typecheck + lint → hijau.
- [ ] **Step 5: Commit** `feat(countrylock): panel web dapat dilipat dari menu Layout`.

### Task 15: Perluas kolam kredensial dan jembatan (list/ubah/hapus) (countrylock + desktop)

**Files:**
- Modify: `countrylock/src/credentials/pool.ts` (+`pool.test.ts`), `countrylock/src/bridge-channels.ts`, `countrylock/src/bridge-contract.ts` (+`bridge-contract.test.ts`), `desktop/src/main/ipc.ts` (+`ipc.test.ts`), `desktop/src/preload/index.ts`, `web/src/modules/countrylock/fake-bridge.ts`

**Interfaces:**
- Consumes: `CredentialStore` yang sudah ada (Task 11, `add/entries/touch/touchMany/prune/retain/count/clear`).
- Produces:
  ```ts
  // pool.ts (murni) — tambahan pada CredentialStore dan fungsi murni pendampingnya:
  export function removeCredential(queue: readonly QueuedCredential[], id: number, held: ReadonlySet<number>): QueuedCredential[]; // sama bila id tak ada atau dipegang
  export function updateCredential(queue: readonly QueuedCredential[], id: number, cred: Credential, now: number, held: ReadonlySet<number>): QueuedCredential[]; // sama bila id tak ada, dipegang, atau cred kosong
  // CredentialStore bertambah:
  remove(id: number, held?: ReadonlySet<number>): boolean;   // false bila id tak ada atau dipegang
  update(id: number, c: Credential, now: number, held?: ReadonlySet<number>): boolean;  // false bila id tak ada, dipegang, atau c kosong
  ```
  Jembatan (`BRIDGE_CHANNELS`, TETAP `CREDENTIALS_BRIDGE_VERSION = 17` — belum pernah dipush/dirilis, lihat Global Constraints): `credentialList: 'qc:credentials:list'` → `{ id: number; username: string; password: string }[]` (**sandi IKUT terkirim** — A4 dibatalkan 2026-12-07, lihat Global Constraints); `credentialUpdate: 'qc:credentials:update'` ← `{ id: number; username: string; password: string }` → `boolean`; `credentialRemove: 'qc:credentials:remove'` ← `id: number` → `boolean`. `QcBridge.credentials` bertambah `list()`, `update(id, c)`, `remove(id)`. Skema zod `CredentialListDto`, `CredentialUpdateSchema` (sama batas dengan `MultiCredentialSchema`: username <=128 tanpa karakter kontrol, password <=256).

- [ ] **Step 1: Tes gagal.** `pool.test.ts`: `removeCredential` membuang entri ber-id, TIDAK mengubah `nextId`/urutan lain, mengembalikan array SAMA (referensi) bila id tak ada atau `held.has(id)`; `updateCredential` mengganti `username`/`password` entri ber-id (menyegarkan `usedAt`), mengembalikan array SAMA bila id tak ada, dipegang, atau `cred` kosong; `CredentialStore.remove/update` meneruskan ke fungsi murni di atas dengan benar. `bridge-contract.test.ts`: `BRIDGE_ARGS` memuat tiga kanal baru; `CredentialUpdateSchema` menolak username >128/karakter kontrol dan password >256, sama seperti `MultiCredentialSchema`. `ipc.test.ts`: `credentialList` mengembalikan `{id, username, password}[]` dengan `password` SAMA dengan nilai tersimpan di kolam (sandi BOLEH terkirim, A4 dibatalkan); `credentialUpdate` pada id yang sedang `held` (dipegang mesin Multi, disuntik lewat fixture) mengembalikan `false` dan TIDAK mengubah kolam; `credentialRemove` pada id yang ada mengembalikan `true` dan entrinya hilang dari `credentialList` berikutnya; event `qc:credentials:changed` terpancar pada ketiga operasi baru (tanpa muatan, sama seperti yang sudah ada).
- [ ] **Step 2: Jalankan** `bun run --cwd countrylock test` dan `bun run --cwd desktop test src/main` → gagal.
- [ ] **Step 3: Implementasi** sesuai Interfaces; `ipc.ts` meneruskan ke `CredentialStore` yang sama yang sudah dipakai `credentialAdd`/`credentialStatus` dan mesin Multi (Task 12).
- [ ] **Step 4: Jalankan** kedua suite + kedua typecheck + `bun run lint` → hijau.
- [ ] **Step 5: Commit** `feat(countrylock): daftar, ubah, dan hapus kredensial tambahan`.

### Task 16: Tahap verifikasi dan pencatatan SN lebih awal (countrylock + desktop, Tunggal saja)

**Files:**
- Modify: `countrylock/src/bridge-contract.ts` (+`bridge-contract.test.ts`), `desktop/src/main/inject-runner.ts` (+`inject-runner.test.ts`)

**Interfaces:**
- Consumes: `deps.readDeviceInfo` yang sudah dipakai `device.readInfo` (`desktop/src/main/device/info.ts`) — DIPAKAI ULANG, bukan fungsi baca baru.
- Produces:
  ```ts
  // bridge-contract.ts
  export interface InjectProgressDto {
    stage: 'connecting' | 'sending' | 'running' | 'verifying' | 'completed' | 'failed' | 'cancelled';  // 'verifying' BARU
    message: string;
    info?: { model: string; serial: string; country: string };  // BARU, terisi mulai stage 'verifying'
  }
  export interface InjectResult { ok: boolean; stage: 'completed' | 'failed' | 'cancelled'; message: string; info?: InjectProgressDto['info'] }
  ```
  `inject-runner.ts` `run()`: SETELAH `deps.runInject` sukses (`outcome.ok === true`, yang SEBELUMNYA langsung mengembalikan `stage:'completed'`) → emit SATU progress event `{ stage: 'verifying', message: 'Memverifikasi perangkat…', info: undefined }` (SN belum diketahui sebelum baca-ulang), lalu panggil `deps.readDeviceInfo(req.target)` SATU KALI; sukses dan `model`/`serial` tidak kosong → emit `{ stage: 'verifying', info: { model, serial, country } }` (SN kini diketahui — titik pencatatan Draft Serial di Task 9) lalu kembalikan `{ ok: true, stage: 'completed', message, info }`; baca-ulang gagal atau model/serial kosong → kembalikan `{ ok: false, stage: 'failed', message: 'Perangkat tidak menjawab setelah skrip berjalan', info: undefined }` — **TIDAK membawa `info` terisi** karena baca-ulang sendiri tidak pernah berhasil mengisinya (konsisten dengan aturan "`info` terisi hanya bila SN pernah benar-benar terbaca", yang membedakan "gagal sebelum SN diketahui" dari "gagal setelah SN diketahui" di Task 9 — di sini keduanya SAMA, galat baca-ulang berarti SN TIDAK PERNAH diketahui, sehingga TIDAK ada baris draft tercatat). Galat SEBELUM `runInject` (gagal konek/kirim skrip, jalur `failed()` yang sudah ada) tidak berubah: tetap `info: undefined`.
  Catatan penting yang membedakan dari ringkasan di spek §5.6: "gagal setelah SN diketahui" HANYA dapat terjadi bila baca-ulang verifikasi itu sendiri SUKSES membaca model/serial, lalu langkah lain (belum ada di implementasi ini) menyatakan gagal — pada bentuk minimal Task 16, baca-ulang yang gagal berarti SN tidak pernah dicatat sama sekali (desainnya disederhanakan: tidak ada "verifikasi berhasil baca tapi tetap gagal" di level ini). **Builder: bila ingin tahap `verifying` benar-benar dapat gagal SETELAH `info` terisi (sesuai teks spek), tambahkan pemeriksaan kedua setelah baca-ulang sukses (misalnya: serial baru tidak sama dengan serial yang diharapkan) dan emit `info` SEBELUM pemeriksaan itu, baru kembalikan `failed` dengan `info` tetap terisi bila pemeriksaan itu gagal — rinciannya diserahkan ke builder karena spek legacy tidak mendefinisikan pemeriksaan "benar-benar terverifikasi" selain perangkat menjawab.**

- [ ] **Step 1: Tes gagal.** `bridge-contract.test.ts`: `InjectProgressDto.stage` menerima `'verifying'`; skema (bila ada validasi runtime untuk event ini) menerima `info` opsional. `inject-runner.test.ts`: `runInject` sukses lalu `readDeviceInfo` sukses → urutan event `connecting→sending/running→verifying(tanpa info)→verifying(dengan info)`, hasil akhir `{ok:true, stage:'completed', info: {...}}`; `runInject` sukses lalu `readDeviceInfo` gagal (`PERMISSION_DENIED`/`UNAVAILABLE`) → hasil akhir `{ok:false, stage:'failed', info: undefined}` (TANPA info — SN tidak pernah tercatat); `runInject` gagal (sebelum pernah mencapai baca-ulang) → hasil akhir `{ok:false, stage:'failed', info: undefined}`, SAMA seperti sebelumnya (regresi, tes lama tetap lulus); sandi tetap disamarkan di SEMUA pesan progres termasuk tahap `verifying` baru.
- [ ] **Step 2: Jalankan** `bun run --cwd countrylock test` dan `bun run --cwd desktop test src/main/inject-runner.test.ts` → gagal.
- [ ] **Step 3: Implementasi** sesuai Interfaces.
- [ ] **Step 4: Jalankan** kedua suite + typecheck + lint → hijau. Tes mesin Multi (`countrylock/src/multi/engine*.test.ts`) TIDAK disentuh, jalankan sebagai baseline tanpa perubahan hasil (N2).
- [ ] **Step 5: Commit** `feat(desktop): tahap verifikasi dan info perangkat setelah inject Tunggal`.

### Task 17: Dokumen, checklist, changelog

**Files:**
- Modify: `docs/e2e-checklist-desktop.md` (bagian **P** baru), `CLAUDE.md` (ganti butir "ruang kerja dua kolom" dengan ringkasan ruang kerja ini: `HeaderSlot`, `staticData.bleed`, susunan per akun termasuk `showWeb`, tab Data perangkat bersama di panel bawah — bukan sub-tab per perangkat, tabel Multi gaya `DataTable`, jembatan v17 diperluas (list/ubah/hapus kredensial, tahap `verifying`), status bar berlabel Data Item, Ctrl+B milik sidebar, penampil tanpa teks sertifikat), `docs/superpowers/specs/2026-11-19-desktop-multi-device-design.md` (L4.6: catatan "berlaku juga mode Tunggal dan tampil sebagai daftar username, 2026-12-07, butir 53/63")
- Create: `server/changelog.d/20261207-workbench-country-lock.md`, `desktop/changelog.d/20261207-workbench-country-lock.md` (satu butir per baris, contoh: `feat(countrylock): ruang kerja gaya editor dengan susunan yang dapat diatur`, `feat(countrylock): panel web dapat disembunyikan dari tata letak`, `feat(countrylock): daftar, ubah, dan hapus kredensial tambahan`, `feat(desktop): tahap verifikasi dan info perangkat setelah inject Tunggal`, `feat(desktop): ukuran minimal jendela 800x560`)

- [ ] **Step 1:** Checklist P (perangkat nyata): seret pembatas melintasi penampil (tidak putus), preset dan ingatan per akun termasuk Panel web (dua akun bergantian), jendela 800×560 dan 1024, Multi dengan tabel `DataTable` + tab Data perangkat, Tunggal dengan daftar kredensial (tambah/ubah/hapus, kredensial bawaan salah + antrean benar), **Panel web disembunyikan lalu ditampilkan lagi TANPA memuat ulang halaman perangkat** (Review Focus 7, kritis), tahap `verifying` pada perangkat nyata yang berhenti menjawab setelah skrip (SN tercatat lalu ditandai "Perlu dicek ulang"), pintasan (mati saat fokus di penampil), DPI tinggi, tidak ada teks sertifikat, sidebar aplikasi rel/melayang, tema terang.
- [ ] **Step 2:** `bun run changelog validate server` dan `bun run changelog validate desktop`; pastikan berkas baru muncul di `git status` sebagai berkas baru.
- [ ] **Step 3:** Jalankan penuh: `bun run --cwd countrylock test`, `bun run --cwd desktop test`, `bun run --cwd web test`, tiga typecheck, `bun run lint`. Hijau.
- [ ] **Step 4: Commit** `docs(countrylock): checklist P, CLAUDE.md, dan changelog ruang kerja`.

---

## Eksekusi

Aturan pemilik (CLAUDE.md pengguna) menggantikan pola review-per-task bawaan skill:

1. **Implementasi** (satu putaran, tanpa review per task). Subagent dengan model eksplisit dan konteks bersama (`SendMessage`, bukan agen baru per task): **Sonnet** untuk Task 5-9, 13, 14, 15, 16 (penilaian, integrasi lintas berkas, tes, dan Task 15/16 menyentuh invarian keamanan A4 serta kontrak jembatan); **Haiku** untuk Task 17 (dokumen). Task 1, 2, 3, 4, 10, 11, 12 SUDAH SELESAI, tidak dikerjakan ulang. Urutan: **Task 14** (showWeb) dan **Task 15** (kredensial list/ubah/hapus) dapat berjalan lebih dulu, tidak saling bergantung → **Task 16** (tahap verifikasi) tidak bergantung pada 14/15, dapat paralel dengan keduanya → **Task 5** (panel kontrol, butuh Task 15) dan **Task 6** (editor+tabel Multi, butuh Task 15 untuk tombol "Isi kredensial…") setelah Task 15 → **Task 7** (panel bawah, butuh Task 16 untuk tahap verifikasi) setelah Task 16 → **Task 8** (status bar/palet, butuh Task 14 untuk perintah toggle Panel web) setelah Task 14 → **Task 13** (wiring kredensial Tunggal, butuh Task 15) setelah Task 15, sebelum atau sejalan dengan Task 5 → **Task 9** (integrasi) PALING TERAKHIR, setelah Task 5, 6, 7, 8, 13, 14 semuanya selesai → **Task 17** (dokumen) setelah Task 9. Subagent tidak men-spawn subagent. Jangan push dan jangan buat PR sebelum pemilik menyatakan uji selesai.
2. **Review akhir putaran**: satu reviewer independen (agen baru, tanpa konteks implementer; diberi diff dan spek) mencakup (a) kesesuaian dengan spek (termasuk dokumen desain yang ditulis ulang 2026-12-07 dan butir 60-67 di spek induk) dan Review Focus, regresi mesin Multi dan jalur Tunggal; dan (b) **security review memakai skill `security-audit`** terfokus pada perubahan: kanal kredensial BARU (`credentialList/Update/Remove`) — **PENTING**: sandi BOLEH dan DIMAKSUDKAN mengalir ke renderer lewat kanal ini (anti-tujuan A4 DIBATALKAN pemilik produk 2026-12-07, butir 63 "Diubah" di spek induk; reviewer JANGAN menandai ini sebagai temuan keamanan — periksa HANYA bahwa itu memang kemauan yang tercatat, bukan kebocoran tak disengaja di luar kanal yang dimaksud), kolam kredensial dan jembatan v17 (kandidat urut, TTL, operasi `remove`/`update` menghormati `held`), `HeaderSlot` (portal), kunci `localStorage` per akun (tidak bocor antar akun), penampil (tidak ada jalur baru ke host lain, `setVisible` tidak membuang sesi).
3. **Putaran perbaikan**: temuan sesuai spek dikerjakan implementer yang sama; temuan di luar spek menunggu konfirmasi pemilik dan keputusannya dicatat di spek terkait; lalu satu review atas diff perbaikan.
