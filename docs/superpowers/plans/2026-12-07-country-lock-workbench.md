# Country Lock Workbench Implementation Plan

> **Untuk agen pelaksana:** gunakan `superpowers:subagent-driven-development` dengan tata cara di bagian "Eksekusi" (aturan pemilik: satu putaran = implementasi tanpa review per task → satu review akhir → putaran perbaikan). Langkah memakai kotak centang (`- [ ]`).

**Tujuan:** Mengubah halaman Country Lock menjadi ruang kerja gaya editor: panel kontrol, editor (penampil + tabel Multi), panel bawah, bilah status; ukuran dapat diatur dan diingat per akun; menumpang di navbar web; antrean kredensial bersama untuk mode Tunggal dan Multi.

**Arsitektur:** Web: `HeaderSlot` di `AppShell` (navbar tunggal), `staticData.bleed` (tanpa padding), `react-resizable-panels` untuk daerah, hook susunan tersimpan per akun, komponen baru di `web/src/modules/countrylock/components/workbench/`. Desktop/countrylock: kolam kredensial bersama di proses utama + jembatan v17 (kredensial opsional pada `device.readInfo`/`inject.run`), `minWidth/minHeight` jendela.

**Tech stack:** React 19, Tailwind 4 (container query), TanStack Router, `react-resizable-panels` (via shadcn `resizable`), vitest + testing-library (web, desktop), `bun:test` (countrylock), Electron 45.

**Spek:** `docs/superpowers/specs/2026-12-07-country-lock-workbench-design.md` (butir 50-59 di `2026-11-28-country-lock-sync-bundel-design.md` §9). Mockup disetujui: kanvas artefak "Ruang Kerja Country Lock (gaya VSCode)" (papan Prototipe interaktif dan Peta kontrol = acuan perilaku dan ukuran).

## Global Constraints

- Semua teks UI dan komentar: Bahasa Indonesia santai; istilah teknis tetap Inggris (Inject, Scan, Draft, bundel). Label BU memakai `formatBuLabel`.
- Perintah uji: web `bun run --cwd web test <jalur>`; typecheck `bun run --cwd web typecheck`; countrylock `bun run --cwd countrylock test` (JANGAN `bun test countrylock`) dan `bun run --cwd countrylock typecheck`; desktop `bun run --cwd desktop test <jalur>` dan `bun run --cwd desktop typecheck`; lint `bun run lint` (Biome). Bun ada di `~/.bun/bin`.
- Berkas dibuat/diedit hanya dengan alat Write/Edit (bukan PowerShell/Python): akhir baris harus LF (`git ls-files --eol` → `w/lf`).
- Warna hanya token semantik (`text-success-text`, `bg-primary`, dst.); dilarang palet mentah Tailwind (`scripts/no-raw-palette.test.ts`). Tombol memakai `Button color × variant` atau `ActionButton`. Dilarang `<select>`/`NativeSelect`; pilihan relasi memakai `LinkField`/`LinkMultiField` (komponen Merk/Tipe/BU/Lokasi yang ada dipakai ulang, tidak ditulis ulang).
- Penampil: batas keamanan butir 46/49 tidak berubah (IPv4 privat, tanpa preload, sertifikat tak valid hanya untuk host yang dilihat). **Tidak ada teks tentang sertifikat di UI penampil.**
- Jembatan: `BRIDGE_VERSION` 16 → 17; `UI_MIN_BRIDGE_VERSION` TETAP 12; fitur baru memakai `supported` (`bridge.version >= N`) dan jatuh ke perilaku lama bila jembatan lebih rendah.
- Kunci `localStorage` susunan: `qc.countrylock.layout:<email lower-case | anon>`; JSON `{ v: 1, ... }`; parsing defensif per bidang.
- Pintasan: `Ctrl+Shift+P` palet, `Ctrl+J` panel bawah, `Ctrl+Shift+J` perbesar panel bawah, `Ctrl+Alt+B` panel kontrol, `Ctrl+Alt+V` Fokus penampil, `Ctrl+Alt+M` ganti mode, `Ctrl+Enter` Inject. `Ctrl+B` milik sidebar web (tidak disentuh). Kombinasi ber-Alt diabaikan bila `event.getModifierState('AltGraph')`.
- Rentang lebar ruang kerja: `wide` ≥ 1100, `mid` 900-1099, `small` < 900 px. Jendela desktop `minWidth 800`, `minHeight 560`.
- Aksesibilitas: tombol ikon punya `aria-label` + tooltip; pembatas panel dapat difokus dan digeser panah; sub-tab memakai `role="tablist"`/`tab`.
- Fragmen changelog baru (dua berkas: `server/changelog.d/` dan `desktop/changelog.d/`, `<yyyymmdd>-<slug>.md`) pada task terakhir; satu butir per baris `tipe(area): ringkasan`.

## Review Focus

Masukan yang tidak dituliskan spek tetapi pasti dialami pengguna; tiap butir punya tes di task pemiliknya.

1. Data susunan di `localStorage` rusak, berversi tak dikenal, atau berisi ukuran di luar batas → susunan bawaan, tanpa galat (T2).
2. Akun berganti atau belum login → kunci susunan per akun/anon tidak bocor antar akun (T2).
3. Ganti mode saat inject berjalan → ditolak dengan toast, mode tidak berubah (T4).
4. Pembatas diseret melewati area penampil → penampil disembunyikan selama seret dan tampil lagi saat lepas, tanpa seretan putus (T6).
5. Jendela dikecilkan saat panel kontrol melayang terbuka atau sub-tab bukan "Halaman web" → penampil tetap tersembunyi, tidak bocor di atas panel (T3, T6).
6. Semua kredensial ditolak / kolam kosong / entri kedaluwarsa (30 menit) → galat kredensial seperti sekarang, tanpa membuka sandi di renderer (T11, T12).
7. Jembatan lama (v15/v16) dengan UI baru → ruang kerja tetap berjalan; Tunggal memakai alur kredensial lama, penampil/antrean tampil "perlu pembaruan aplikasi" (T9, T13).
8. Perangkat Multi tanpa log/serial/negara (belum dibaca) → Data perangkat dan Riwayat menampilkan "—"/pesan kosong, bukan "undefined" (T7).

## Peta berkas

| Berkas | Tanggung jawab |
|---|---|
| `web/src/app/shell/header-slot.tsx` | Konteks + `HeaderSlotProvider/Target/HeaderSlot` |
| `web/src/app/route-meta.ts` | opsi `bleed` + `bleedOf` |
| `web/src/modules/countrylock/lib/layout-prefs.ts` | tipe, bawaan, preset, parse/simpan susunan |
| `web/src/modules/countrylock/use-workbench-layout.ts` | hook susunan per akun |
| `web/src/modules/countrylock/components/workbench/workbench-frame.tsx` | daerah + `react-resizable-panels` + rentang lebar |
| `.../workbench/nav-controls.tsx` | `ModeSwitch`, `LayoutMenu`, tombol palet (di navbar via HeaderSlot) |
| `.../workbench/control-panel.tsx`, `single-device-form.tsx`, `credential-section.tsx` | panel kontrol |
| `.../workbench/editor-area.tsx`, `device-content.tsx`, `device-data.ts(x)`, `device-history.tsx` | editor + sub-tab perangkat |
| `.../workbench/bottom-panel.tsx`, `result-panel.tsx`, `log-panel.tsx`, `draft-table.tsx` | panel bawah |
| `.../workbench/status-bar.tsx`, `command-palette.tsx`, `commands.ts`, `use-workbench-shortcuts.ts` | status, palet, pintasan |
| `countrylock/src/credentials/pool.ts` | logika murni kolam kredensial (dipindah dari `multi/credentials.ts`) |
| `desktop/src/main/credentials/pool.ts` | kolam bersama di proses utama |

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
- Produces:
  ```ts
  export function ControlSection(p: { id: string; title: string; open: boolean; onToggle(): void; badge?: ReactNode; action?: ReactNode; children: ReactNode }): JSX.Element; // tombol judul dengan aria-expanded
  export function CredentialSection(p: { count: number; supported: boolean; unsupportedNote?: string; onAdd(c: { username: string; password: string }): void;
    open: boolean; onToggle(): void }): JSX.Element;   // reuse validasi MultiCredentialPanel (128/256, tanpa karakter kontrol)
  export function ControlPanel(p: { sections: { connection: ReactNode; target: ReactNode; targetTitle: string; credentials: ReactNode };
    footer: ReactNode; onHide(): void }): JSX.Element;   // footer = tombol Inject/Inject All + Auto Inject, selalu terlihat
  export function SingleDeviceForm(p: UseCountryLockForm & {...}): JSX.Element;  // builder menurunkan props dari JSX inline yang diekstrak
  ```
- Consumes: `MultiForm`, `ConnectionCard` yang ada (dipindah tanpa ubah perilaku).

- [ ] **Step 1: Tes gagal.** `ControlSection`: klik judul memanggil `onToggle`, isi tersembunyi saat `open=false`, `aria-expanded` benar. `CredentialSection`: sandi tidak pernah dirender kembali (nilai input dikosongkan setelah tambah; tidak ada teks sandi di DOM), tombol tambah nonaktif sampai keduanya terisi, username >128 atau karakter kontrol ditolak, `supported=false` menampilkan `unsupportedNote` dan menonaktifkan input, badge menampilkan "N antrean". `ControlPanel`: `footer` ada di luar area gulir (selalu terlihat), tombol sembunyikan memanggil `onHide`. `SingleDeviceForm`: tes yang ada di `country-lock-page.test.tsx` untuk kartu Perangkat dipindahkan (Merk/Tipe/Firmware/BU/Lokasi, badge ping, Auto Inject) dan tetap lulus.
- [ ] **Step 2-4:** gagal → implementasi → lulus.
- [ ] **Step 5: Commit** `feat(countrylock): panel kontrol berbagian dengan antrean kredensial`.

### Task 6: Editor dan sub-tab perangkat (web, penampil)

**Files:**
- Create: `.../workbench/editor-area.tsx`, `.../workbench/device-content.tsx`, `.../workbench/device-data.ts`, `.../workbench/device-history.tsx`, `.../workbench/device-data.tsx` (+ tes)
- Modify: `web/src/modules/countrylock/components/device-web-panel.tsx` (+`device-web-panel.test.tsx`, `device-web-overlays.test.tsx`), `multi-device-table.tsx` (+tes)

**Interfaces:**
- Produces:
  ```ts
  export interface DeviceDataRow { label: string; value: string }
  export function deviceDataRows(input: { address: string; model?: string; serial?: string; country?: string; firmware?: string;
    status: string; inDraft: boolean; lastActivity?: string; credentialSource?: string }): DeviceDataRow[]; // nilai kosong → '—'
  export function deviceDataFromMulti(d: MultiDeviceDto, unrecorded: ReadonlySet<string>): DeviceDataRow[];
  export function deviceDataFromSingle(info: DeviceInfo | null, last: InjectLastResult | null, address: string, inDraft: boolean): DeviceDataRow[];
  export type DeviceSub = 'web' | 'log' | 'data';
  export function DeviceContent(p: { sub: DeviceSub; onSubChange(s: DeviceSub): void; web: ReactNode; logLines: readonly string[]; data: readonly DeviceDataRow[] }): JSX.Element;
  export function EditorArea(p: { multi: boolean; showPanelButton: boolean; onShowPanel(): void; tabs: EditorTab[]; activeTabId: string; onTab(id: string): void;
    onCloseTab(id: string): void; deviceTable?: ReactNode; deviceContent: ReactNode; split: number; onSplit(n: number): void }): JSX.Element;
  ```
  `DeviceWebPanel` mendapat prop `forcedHidden?: 'drag' | 'sub-tab' | 'panel-overlay'` yang menggabung ke aturan sembunyi yang ada (`hiddenReason`); bilah alamat memakai ikon netral (tanpa gembok/peringatan).

- [ ] **Step 1: Tes gagal.** `deviceDataRows`: nilai `undefined`/`''` → `'—'` (tidak pernah "undefined"); `deviceDataFromMulti` memetakan `model, serial, country, status, alreadyRegistered, credentialSource`; `DeviceContent`: tiga `tab` (`Halaman web`, `Riwayat inject (N)`, `Data perangkat`); memilih "Riwayat inject" merender baris log terbaru di atas dan, bila kosong, "Belum ada riwayat inject untuk perangkat ini."; `web` hanya di-render (diukur) saat `sub='web'` — `DeviceWebPanel` menerima `forcedHidden='sub-tab'` pada sub-tab lain dan **tidak** memanggil `bridge.deviceWeb.close` (hanya `setVisible(false)`); `forcedHidden='drag'` menyembunyikan lalu tampil lagi saat `undefined`; tidak ada teks yang cocok `/sertifikat|certificate|TLS/i` di `DeviceWebPanel`. `EditorArea`: `showPanelButton` merender tombol "Tampilkan panel kontrol" sebagai **elemen pertama** deretan tab (urutan DOM sebelum tab pertama); Multi menampilkan `deviceTable` sebelum `deviceContent`; menutup tab memanggil `onCloseTab`. `MultiDeviceTable`: header `Alamat, Tipe, Serial, Status`, status selesai menampilkan "Selesai · <negara>" dan serial "—" sebelum dibaca; aksi "Lihat" memanggil `actions.onView`.
- [ ] **Step 2-4:** gagal → implementasi (sub-tab `role="tablist"`; fungsi murni dulu) → lulus; tes lama `device-web-*` diperbarui seperlunya, tetap hijau.
- [ ] **Step 5: Commit** `feat(countrylock): editor dengan sub-tab halaman, riwayat, dan data perangkat`.

### Task 7: Panel bawah (web)

**Files:**
- Create: `.../workbench/bottom-panel.tsx`, `.../workbench/result-panel.tsx`, `.../workbench/log-panel.tsx`, `.../workbench/draft-table.tsx`, `.../workbench/merge-logs.ts` (+ tes)
- Hapus (di T9, setelah tidak dipakai): `inject-progress-dialog.tsx` beserta tesnya

**Interfaces:**
- Produces:
  ```ts
  export interface LogLine { time: string; source: string; text: string }
  export function mergeDeviceLogs(devices: readonly Pick<MultiDeviceDto, 'ip' | 'log'>[], limit?: number): LogLine[];  // urut waktu '[HH:MM:SS]', default 200 terakhir
  export function BottomPanel(p: { tab: 'hasil'|'log'|'draft'; onTab(t): void; counts: { log: number; draft: number }; maximized: boolean;
    onToggleMax(): void; onClose(): void; result: ReactNode; log: ReactNode; draft: ReactNode }): JSX.Element;
  export function ResultPanel(p: { mode: 'single'|'multi'; progress: InjectProgress | null; last: InjectLastResult | null; counts?: MultiCounts;
    message?: string; onCancel(): void }): JSX.Element;      // menggantikan InjectProgressDialog
  export function DraftTable(p: { rows: readonly StagingRow[]; canRecord: boolean; onRecord(): void }): JSX.Element;
  ```
  Builder membaca `inject-progress-dialog.tsx` dan `draft-summary.tsx` untuk tipe `InjectProgress`, `StagingRow` dan cara menurunkan tahap progres; aturan `AUTO_CLOSE_MS` tidak dipakai lagi.

- [ ] **Step 1: Tes gagal.** `mergeDeviceLogs`: dua perangkat dengan baris `[07:04:02] a`/`[07:04:01] b` → urut waktu, tiap baris membawa `source` alamat, melewati `limit`, baris tanpa awalan waktu tidak melempar. `ResultPanel` single: progres berjalan menampilkan empat tahap dengan tahap aktif dan tombol Batal (memanggil `onCancel`); hasil sukses menampilkan Model/Serial/Negara/Alamat; hasil gagal menampilkan pesan dan tidak menampilkan "undefined"; tidak ada `role="dialog"`. Multi menampilkan hitungan status dan pesan mesin. `BottomPanel`: tab menampilkan hitungan, `maximized` menandai wadah, tombol tutup memanggil `onClose`. `DraftTable`: kolom No/Serial/Tipe/Sumber, tombol "Catat Serial Number" hanya bila `canRecord`.
- [ ] **Step 2-4:** gagal → implementasi → lulus.
- [ ] **Step 5: Commit** `feat(countrylock): panel bawah hasil inject, log, dan draft serial`.

### Task 8: Bilah status, palet perintah, pintasan (web)

**Files:**
- Create: `.../workbench/status-bar.tsx`, `.../workbench/command-palette.tsx`, `.../workbench/commands.ts`, `.../workbench/use-workbench-shortcuts.ts` (+ tes)

**Interfaces:**
- Produces:
  ```ts
  export interface WorkbenchCommand { id: string; label: string; hint?: string; run(): void }
  export function buildCommands(a: { inject(): void; injectAll(): void; setMode(m: 'single'|'multi'): void; togglePanel(): void;
    toggleBottom(): void; applyPreset(p: 'Standar'|'Fokus penampil'|'Ringkas'): void; syncBundle(): void; syncCatalog(): void; recheckNetwork(): void;
    multiAvailable: boolean }): WorkbenchCommand[];
  export function filterCommands(cmds: readonly WorkbenchCommand[], query: string): WorkbenchCommand[];  // tidak peka huruf, cocok di label
  export function CommandPalette(p: { open: boolean; onOpenChange(o: boolean): void; commands: readonly WorkbenchCommand[] }): JSX.Element; // ui/command di dialog
  export function shortcutAction(e: Pick<KeyboardEvent,'key'|'ctrlKey'|'metaKey'|'shiftKey'|'altKey'> & { getModifierState(k: string): boolean }): ShortcutId | null;
  export function useWorkbenchShortcuts(handlers: Partial<Record<ShortcutId, () => void>>, enabled: boolean): void;
  export function StatusBar(p: { network: {tone; label}; router: {tone; label}; modeLabel: string; layoutLabel: string; multiCounts?: MultiCounts; catalogLabel?: string; bundleLabel?: string; onItem(id: string): void }): JSX.Element;
  ```
  `ShortcutId = 'palette'|'bottom'|'bottomMax'|'panel'|'focusViewer'|'mode'|'inject'`.

- [ ] **Step 1: Tes gagal.** `shortcutAction`: Ctrl+Shift+P→palette; Ctrl+J→bottom; Ctrl+Shift+J→bottomMax; Ctrl+Alt+B→panel; Ctrl+Alt+V→focusViewer; Ctrl+Alt+M→mode; Ctrl+Enter→inject; `Ctrl+B` → `null` (milik sidebar); Ctrl+Alt+B dengan `getModifierState('AltGraph')` true → `null`; kunci polos → `null`. `useWorkbenchShortcuts`: handler dipanggil saat `enabled`, tidak saat `false`, `Ctrl+Enter` diabaikan bila target `INPUT/TEXTAREA`. `filterCommands('inj')` mengembalikan Inject dan Inject All; kueri tanpa hasil → `[]`. `CommandPalette`: mengetik memfilter, klik butir memanggil `run` lalu menutup. `buildCommands` tanpa `multiAvailable` tidak memuat butir Multi.
- [ ] **Step 2-4:** gagal → implementasi (listener `keydown` tunggal di `window`, bersih saat unmount) → lulus.
- [ ] **Step 5: Commit** `feat(countrylock): palet perintah, pintasan, dan bilah status`.

### Task 9: Rakit ulang `CountryLockPage` (web, integrasi)

**Files:**
- Modify: `web/src/modules/countrylock/components/country-lock-page.tsx` (+`country-lock-page.test.tsx`), `multi-panel.tsx` (+tes), `web/src/routes/country-lock.tsx` (+tes), `web/src/modules/countrylock/use-country-lock.ts` bila perlu (hanya menambah keluaran, tidak mengubah perilaku), `scripts/page-frame.test.ts` (periksa `ROUTE_EXCEPTIONS`: `/country-lock` tetap dikecualikan dengan alasan)
- Create: `web/src/modules/countrylock/use-workbench-height.ts` (+tes)
- Hapus: `workbench-layout.tsx` (+tes), `inject-progress-dialog.tsx` (+tes), komponen tak terpakai (`MonitoringList`, kartu hasil lama) bila tidak ada pemakai lain

**Interfaces:**
- Consumes: semua dari T1-T8; `useCountryLock`, `useMulti`, `useDeviceWeb`, `useOverlayOpen`, `useDraftRows`, `useCatalog`.
- Produces: `useWorkbenchHeight(): string` (nilai CSS `calc(100dvh - 3.5rem - <jumlah tinggi [data-app-banner]>px)`; pola `useAppBannerHeight`/`useViewportFit` di `web/src/lib/viewport-fit.ts`).

- [ ] **Step 1: Tes gagal** (menulis ulang tes halaman): (a) tanpa `HeadroomBar`; judul "Country Lock" ada di breadcrumb web, bukan di halaman; (b) isi `HeaderSlot` memuat `ModeSwitch`, `LayoutMenu`, tombol palet; (c) mode default Tunggal dan panel kontrol memuat "Perangkat target", "Kredensial tambahan"; (d) klik "Multi" menampilkan "Konfigurasi batch" dan tabel perangkat; (e) selama inject Tunggal berjalan klik "Multi" tidak mengganti mode dan memunculkan toast (Review Focus 3); (f) selama inject Tunggal berjalan **tidak ada** `role="dialog"` dan panel bawah menampilkan progres; (g) overlay (menu Layout terbuka) memanggil `deviceWeb.setVisible(false)`; (h) seret pembatas (`onDraggingChange(true)`) memanggil `setVisible(false)`, lepas memanggil kembali sesuai kondisi (Review Focus 4); (i) jembatan v15 (tanpa `deviceWeb`) tidak menampilkan sub-tab "Halaman web" dan memuat catatan "perlu pembaruan aplikasi" (Review Focus 7); (j) jendela `small` (lebar kontainer 800) memunculkan tab "Perangkat | Penampil" pada Multi dan panel kontrol hanya melayang; (k) `useWorkbenchHeight` menambah tinggi spanduk `[data-app-banner]` ke pengurang.
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/countrylock src/routes/country-lock.test.tsx` → gagal.
- [ ] **Step 3: Implementasi.** Susun: `HeaderSlot` (NavControls) + `WorkbenchFrame` (tinggi `useWorkbenchHeight`) dengan `controls=ControlPanel`, `editor=EditorArea`, `bottom=BottomPanel`, `status=StatusBar`; `forcedHidden` penampil diturunkan dari `{drag, subTab, panelOverlay}`; `onDraggingChange` menyimpan state seret; `mode` tetap `useState`; email susunan dari `getSession().email`; tombol Sinkron katalog/bundel dipindah ke palet dan status (bundel tetap lewat `BundleSyncChip` navbar). Preset "Fokus penampil" juga melipat sidebar aplikasi (`useSidebar().setOpen(false)` bila ada `SidebarProvider`; tanpa shell dilewati) lewat penanda `PRESETS['Fokus penampil'].collapseAppSidebar` yang ditambahkan di T2. Hapus komponen tak terpakai dan perbarui `fake-bridge.ts` bila perlu.
- [ ] **Step 4: Jalankan** seluruh `bun run --cwd web test src/modules/countrylock src/routes src/app` + `bun run --cwd web typecheck` + `bun run lint` + `bun run --cwd web build`-setara (`bun run build` hanya bila diminta) → hijau.
- [ ] **Step 5: Commit** `feat(countrylock): halaman Country Lock menjadi ruang kerja gaya editor`.

### Task 10: Ukuran minimal jendela (desktop)

**Files:** Modify `desktop/src/main/window.ts`; Create/Modify `desktop/src/main/window.test.ts` bila tes konfigurasi mudah; `desktop/changelog.d` di Task 14.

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
- Modify: `web/src/modules/countrylock/use-country-lock.ts` (+`use-country-lock.test.tsx`), `.../workbench/credential-section.tsx` wiring di `country-lock-page.tsx`, `credential-dialog.tsx` (tetap untuk jembatan < 17)

**Interfaces:**
- Produces: `useCredentials(bridge): { supported: boolean; count: number; add(c): Promise<void> }` (`supported = bridge.version >= CREDENTIALS_BRIDGE_VERSION`; baca `status()` awal + `onChange`).
- Perilaku `useCountryLock`: bila `credentials.supported`, `bridge.device.readInfo` dan `bridge.inject.run` dipanggil **tanpa** `username/password`; `CredentialDialog` tidak pernah dibuka (kegagalan kredensial → pesan "Kredensial ditolak. Tambah kredensial tambahan di panel kontrol." dan bagian Kredensial tambahan diberi perhatian); menambah kredensial memicu pemeriksaan ulang perangkat. Bila tidak didukung: alur lama utuh.

- [ ] **Step 1: Tes gagal.** Hook: `supported` false pada jembatan v16; `add` memanggil `bridge.credentials.add`; `count` mengikuti `onChange`. `useCountryLock` + jembatan v17: panggilan `readInfo` tidak membawa `username`/`password`; `credentialPrompt` tetap `null` saat `PERMISSION_DENIED`; setelah `credentials.add`, `readInfo` dicoba lagi (Review Focus 6). Jembatan v16: perilaku lama (tes yang ada tetap lulus). Panel: `CredentialSection` menerima `supported` dan `count` dari hook.
- [ ] **Step 2-4:** gagal → implementasi → `bun run --cwd web test src/modules/countrylock` hijau.
- [ ] **Step 5: Commit** `feat(countrylock): antrean kredensial tambahan untuk mode Tunggal`.

### Task 14: Dokumen, checklist, changelog

**Files:**
- Modify: `docs/e2e-checklist-desktop.md` (bagian **P** baru), `CLAUDE.md` (ganti butir "ruang kerja dua kolom" dengan ringkasan ruang kerja ini; sebut `HeaderSlot`, `staticData.bleed`, susunan per akun, jembatan v17 dan kolam kredensial, Ctrl+B milik sidebar, penampil tanpa teks sertifikat), `docs/superpowers/specs/2026-11-19-desktop-multi-device-design.md` (L4.6: catatan "berlaku juga mode Tunggal, 2026-12-07, butir 53")
- Create: `server/changelog.d/20261207-workbench-country-lock.md`, `desktop/changelog.d/20261207-workbench-country-lock.md` (satu butir per baris, contoh: `feat(countrylock): ruang kerja gaya editor dengan susunan yang dapat diatur`, `feat(countrylock): antrean kredensial tambahan untuk mode Tunggal`, `feat(desktop): ukuran minimal jendela 800x560`)

- [ ] **Step 1:** Checklist P (perangkat nyata): seret pembatas melintasi penampil (tidak putus), preset dan ingatan per akun (dua akun bergantian), jendela 800×560 dan 1024, Multi dengan tab Riwayat/Data, Tunggal dengan kredensial bawaan salah + antrean benar, pintasan (mati saat fokus di penampil), DPI tinggi, tidak ada teks sertifikat, sidebar aplikasi rel/melayang, tema terang.
- [ ] **Step 2:** `bun run changelog validate server` dan `bun run changelog validate desktop`; pastikan berkas baru muncul di `git status` sebagai berkas baru.
- [ ] **Step 3:** Jalankan penuh: `bun run --cwd countrylock test`, `bun run --cwd desktop test`, `bun run --cwd web test`, tiga typecheck, `bun run lint`. Hijau.
- [ ] **Step 4: Commit** `docs(countrylock): checklist P, CLAUDE.md, dan changelog ruang kerja`.

---

## Eksekusi

Aturan pemilik (CLAUDE.md pengguna) menggantikan pola review-per-task bawaan skill:

1. **Implementasi** (satu putaran, tanpa review per task). Subagent dengan model eksplisit dan konteks bersama (`SendMessage`, bukan agen baru per task): **Sonnet** untuk T1-T9 dan T11-T13 (penilaian, integrasi lintas berkas, tes); **Haiku** untuk T10 dan T14 (mekanis/dokumen). Urutan: T1, T2 → T3, T4, T5, T6, T7, T8 (T3-T8 dapat berurutan tanpa saling menunggu setelah T1-T2) → T9; jalur desktop T10, T11 → T12 → T13 berurutan dan T13 setelah T5 dan T9. Subagent tidak men-spawn subagent. Jangan push dan jangan buat PR sebelum pemilik menyatakan uji selesai.
2. **Review akhir putaran**: satu reviewer independen (agen baru, tanpa konteks implementer; diberi diff dan spek) mencakup (a) kesesuaian dengan spek dan Review Focus, regresi mesin Multi dan jalur Tunggal; dan (b) **security review memakai skill `security-audit`** terfokus pada perubahan: kolam kredensial dan jembatan v17 (sandi tak ke renderer/log, kandidat urut, TTL), kanal IPC baru (validasi zod), `HeaderSlot` (portal), kunci `localStorage` per akun (tidak bocor antar akun), penampil (tidak ada jalur baru ke host lain).
3. **Putaran perbaikan**: temuan sesuai spek dikerjakan implementer yang sama; temuan di luar spek menunggu konfirmasi pemilik dan keputusannya dicatat di spek terkait; lalu satu review atas diff perbaikan.
