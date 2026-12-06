# Country Lock desktop: ruang kerja dua kolom dan penampil web perangkat, rencana implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Halaman Country Lock menjadi ruang kerja dua kolom (kontrol kiri, pemantauan kanan) pada layar lebar, dengan penampil halaman admin perangkat tertanam (`WebContentsView` terisolasi) di kolom kanan.

**Architecture:** Potongan A (web saja): komponen `WorkbenchLayout` dengan container query, `MultiPanel` dipecah lewat render prop, kartu "Hasil inject" dengan `lastResult` di hook. Potongan B: logika murni di `countrylock/src/device-web/`, penjaga dan host di `desktop/src/main/device-web/` (tampilan Electron di balik antarmuka yang dapat diganti fake), jembatan v16 `bridge.deviceWeb`, panel + hook di web.

**Tech Stack:** TypeScript, Bun (`bun:test` untuk `countrylock/`), vitest (`desktop/`, `web/`), Electron `WebContentsView`, React, Tailwind v4 container queries.

**Spec:** `docs/superpowers/specs/2026-12-07-country-lock-ruang-kerja-design.md` (induk: `2026-11-28-country-lock-sync-bundel-design.md` §9 butir 46-48).

## Global Constraints

- Halaman perangkat tidak dipercaya: `WebContentsView` memakai partisi `device-web` (**tanpa** awalan `persist:`), `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, **tanpa preload**; `webviewTag` tetap `false`. Sandi bundel tidak pernah disuntikkan ke halaman; tidak ada otomasi DOM.
- URL penampil **hanya** dari proses utama: `{ kind: 'single', brandId } | { kind: 'multi', mac }` dari renderer, URL = `deviceWebUrl(profile.web, profile.driver, ip)` dengan IP dari bundel aktif (single) atau snapshot Multi. Renderer tak pernah mengirim URL atau IP.
- `isViewableDeviceIp(ip)`: IPv4 sah (`isIpv4` dari `@countrylock/multi/lease`), oktet pertama bukan 0, 127, atau ≥ 224. `deviceWebUrl`: ganti `{ip}`, hasil harus `http`/`https`, tanpa userinfo, `hostname` persis sama dengan IP; templat kosong jatuh ke `https://{ip}/` (Ubiquiti) atau `http://{ip}/` (Mikrotik); selain itu `null`.
- Penguncian: `setWindowOpenHandler` tolak; `will-navigate`/`will-redirect` hanya host sama (http/https); `webRequest.onBeforeRequest` batalkan host lain (izinkan `data:`, `blob:`, `about:blank`); izin ditolak; `will-download` dibatalkan; peristiwa `login` dibatalkan; `setProxy({ mode: 'direct' })`; sertifikat: `setCertificateVerifyProc` mengembalikan `0` hanya bila `hostname` sama persis dengan host yang dilihat, selain itu `-3` (verifikasi bawaan).
- Letak: renderer mengirim `getBoundingClientRect()` bulat dalam piksel CSS; proses utama mengalikan `getZoomFactor()` jendela utama (→ DIP) lalu menjepit ke area konten jendela; minimum penampil 320 × 200 (di bawah itu disembunyikan).
- Penampil tak pernah di dalam area gulir. Satu tampilan sekaligus. Ditutup oleh proses utama saat: navigasi bingkai utama, `render-process-gone`/`destroyed`, mode berganti, bundel berganti, keluar. Setiap sembunyi/tutup memanggil `mainWindow.webContents.focus()`. Tak dibuka (dan disembunyikan) selama inject tunggal berjalan atau baris Multi itu `injecting`.
- Jembatan: `BRIDGE_VERSION` 16, `DEVICE_WEB_BRIDGE_VERSION` 16, event `qc:deviceweb:changed`; `UI_MIN_BRIDGE_VERSION` tetap 12; jembatan lama = panel tak tampil.
- Tata letak: dua kolom lewat container query pada lebar kerja ≥ 80 rem (1280 px), kolom `minmax(0,5fr)` : `minmax(0,6fr)`; di bawahnya satu kolom dengan urutan seperti sekarang. Kartu Koneksi dan Perangkat/Multi di kiri; kanan: penampil (atas, tinggi tetap ±55% kolom, minimum 320 px) lalu daftar pemantauan (gulir sendiri). Kolom kanan sticky di bawah `--headroom-offset`.
- UI Indonesia santai; tanpa `<select>` bawaan; komponen dari `@/components/ui/*`. Tes: `countrylock` = `bun run --cwd countrylock test` (bukan `bun test countrylock`), `desktop`/`web` = `bunx vitest run <jalur>` dari foldernya, hanya berkas yang disentuh. Biome dan typecheck bersih sebelum komit. Komit gaya `tipe(area): ringkasan` dengan trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; `git add` eksplisit, tak pernah push.
- Perubahan `web/` dan `shared/` dihitung server DAN desktop: dua fragmen changelog baru (`server/changelog.d/` dan `desktop/changelog.d/`, `<yyyymmdd>-<slug>.md`).

## Review Focus

- Penampil tak pernah memuat URL di luar IP perangkat tervalidasi: `brandId` tak dikenal, IP loopback/multicast, templat profil yang mengarah ke host lain, dan MAC tak ada di snapshot semuanya ditolak (Task B1, B3).
- Sertifikat tak valid hanya untuk host yang dilihat; permintaan subsumber, pengalihan, `window.open`, unduhan, izin, dan `login` ke host lain/sembarang ditolak (Task B2).
- Konversi zoom: pada `zoomFactor` 1,2^n (n dari -3 sampai +3) kotak yang dikirim renderer menghasilkan DIP yang benar dan terjepit (Task B1, B2).
- Z-order dan fokus: setiap jenis lapisan (modal Radix, alertdialog, daftar combobox, menu, popover) menyembunyikan penampil; saat hilang tampil lagi; fokus kembali ke jendela utama saat sembunyi/tutup (Task B2, B4).
- Siklus hidup: UI dimuat ulang, bundel berganti, mode berganti, atau inject berjalan pada perangkat itu menutup/menyembunyikan tampilan tanpa sisa (Task B2, B3, B4).

---

### Task A1: `WorkbenchLayout` dan lebar rute

**Files:**
- Create: `web/src/modules/countrylock/components/workbench-layout.tsx`
- Modify: `web/src/routes/country-lock.tsx` (`staticData.pageWidth: 'full'`; hilangkan pembungkus `flex justify-center` pada cabang `withShell` agar konten selebar `<main>`)
- Test: `web/src/modules/countrylock/components/workbench-layout.test.tsx`

**Interfaces:**
- Produces: `WorkbenchLayout({ controls, monitoring }: { controls: ReactNode; monitoring: ReactNode })`.

Perilaku: pembungkus `@container/ws`; grid satu kolom bawaan (`controls` lalu `monitoring`), pada `@min-[80rem]/ws:` dua kolom `grid-cols-[minmax(0,5fr)_minmax(0,6fr)]` dengan `gap-4`; kolom kanan `@min-[80rem]/ws:sticky @min-[80rem]/ws:top-(--headroom-offset)` bertinggi `calc(100dvh - var(--headroom-offset) - 2 * var(--main-pad))` dan `min-h-0`; kolom kiri tak sticky.

- [ ] **Step 1: Tes.** Render `WorkbenchLayout` dengan dua anak bertanda; `data-slot="workbench"` memuat `data-slot="workbench-controls"` lebih dulu lalu `data-slot="workbench-monitoring"` (urutan DOM = urutan satu kolom); kelas pembungkus memuat `@container/ws` dan kelas dua kolom `@min-[80rem]/ws:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]`; kolom kanan memuat kelas `sticky` bersyarat container query (bukan `sticky` tanpa syarat). Tes rute (`web/src/routes/country-lock.test.tsx` bila ada, atau `route-meta-coverage.test.ts`): `pageWidth` rute = `'full'`.
- [ ] **Step 2:** `cd web && bunx vitest run src/modules/countrylock/components/workbench-layout.test.tsx` → FAIL.
- [ ] **Step 3:** Implementasi komponen dan ubah rute; pastikan `route-meta-coverage.test.ts` tetap lulus.
- [ ] **Step 4:** PASS + `bunx biome check` + `bunx tsc --noEmit` di `web`. **Step 5: Komit** `feat(web): kerangka ruang kerja dua kolom Country Lock (A1)`.

### Task A2: `lastResult` dan kartu "Hasil inject"

**Files:**
- Modify: `web/src/modules/countrylock/use-country-lock.ts`
- Create: `web/src/modules/countrylock/components/inject-result-card.tsx`
- Test: `web/src/modules/countrylock/use-country-lock.test.tsx` (tambah), `web/src/modules/countrylock/components/inject-result-card.test.tsx`

**Interfaces:**
- Produces: `CountryLockState.lastResult: { outcome: 'success' | 'failed' | 'cancelled'; at: number; message: string } | null` (diisi di titik yang sama dengan `setProgress` akhir pada handler inject, sekitar `use-country-lock.ts:482-531`; `at = Date.now()`; `message` sudah lewat `safeLine`), dan `InjectResultCard({ result, info }: { result: CountryLockState['lastResult']; info: DeviceInfo | null })`.

Kartu: judul "Hasil inject", status berupa teks ("Berhasil", "Gagal", "Dibatalkan") dengan ikon dan warna penegas, waktu `formatStamp`, pesan, dan bila ada `info`: Model, Serial, Negara, Alamat. Tanpa hasil: keterangan "Belum ada inject pada sesi ini".

- [ ] **Step 1: Tes.** Hook: setelah inject sukses/gagal/dibatalkan `lastResult` terisi dengan outcome, `at` > 0, dan pesan tanpa rahasia (sandi tersamar); sebelum inject `null`. Kartu: tiga status berteks, pesan tampil, info tampil bila ada, keadaan kosong.
- [ ] **Step 2:** `cd web && bunx vitest run src/modules/countrylock/use-country-lock.test.tsx src/modules/countrylock/components/inject-result-card.test.tsx` → FAIL. **Step 3:** implementasi. **Step 4:** PASS + Biome + typecheck. **Step 5: Komit** `feat(web): hasil inject terakhir dan kartu Hasil inject (A2)`.

### Task A3: Susun ulang halaman menjadi ruang kerja

**Files:**
- Modify: `web/src/modules/countrylock/components/multi-panel.tsx`, `multi-device-table.tsx` (hanya bila perlu), `country-lock-page.tsx`
- Test: `web/src/modules/countrylock/components/multi-panel.test.tsx` (tambah), `country-lock-page.test.tsx` (sesuaikan)

**Interfaces:**
- Consumes: `WorkbenchLayout` (A1), `InjectResultCard` dan `lastResult` (A2).
- Produces: `MultiPanel` menerima prop opsional `children?: (parts: { controls: ReactNode; monitoring: ReactNode }) => ReactNode`. Tanpa `children`, ia merender `controls` lalu `monitoring` berurutan (perilaku lama; semua tes yang ada tetap lulus). `controls` = kartu form Multi (Merk sampai Kredensial tambahan); `monitoring` = bagian "Perangkat Multi" (ringkasan status dan `MultiDeviceTable`).

`country-lock-page.tsx`: di dalam cabang `bundle` bukan-null, bungkus dengan `WorkbenchLayout`: `controls` = `ConnectionCard` + (kartu Perangkat bila mode tunggal; di mode Multi, bagian `controls` dari `MultiPanel`); `monitoring` = (mode tunggal: `InjectResultCard`; mode Multi: bagian `monitoring` dari `MultiPanel`) + `DraftSummary`. Peringatan "Sinkron bundel belum berhasil" tetap di atas kedua kolom. Slot penampil (Task B4) disiapkan sebagai komentar penanda di atas `monitoring`, bukan komponen kosong.

- [ ] **Step 1: Tes.** `MultiPanel` dengan `children` menerima kedua bagian dan tidak merender sendiri; tanpa `children` perilaku lama; halaman mode tunggal memuat `InjectResultCard` di kolom `workbench-monitoring` dan kartu Perangkat di `workbench-controls`; mode Multi: form di `controls`, "Perangkat Multi" di `monitoring`; `DraftSummary` di `monitoring`; ConnectionCard di `controls` pada kedua mode.
- [ ] **Step 2:** `cd web && bunx vitest run src/modules/countrylock` → FAIL pada tes baru. **Step 3:** implementasi. **Step 4:** seluruh `src/modules/countrylock` PASS + Biome + typecheck. **Step 5: Komit** `feat(web): halaman Country Lock menjadi ruang kerja dua kolom (A3)`.

### Task B1: Logika murni penampil (`countrylock/src/device-web/`)

**Files:**
- Create: `countrylock/src/device-web/types.ts`, `url.ts`, `bounds.ts`, `index.ts`
- Test: `countrylock/src/device-web/url.test.ts`, `bounds.test.ts`

**Interfaces (Produces, dipakai B2-B4):**
- `types.ts`: `type DeviceWebTarget = { kind: 'single'; brandId: string } | { kind: 'multi'; mac: string }`; `type DeviceWebState = 'idle' | 'loading' | 'loaded' | 'failed'`; `interface DeviceWebStatus { state: DeviceWebState; host: string | null; visible: boolean; error: string | null }`; `interface Rect { x: number; y: number; width: number; height: number }`.
- `url.ts`: `isViewableDeviceIp(ip: string): boolean`; `deviceWebUrl(template: string, driver: 'mikrotik' | 'ubiquiti', ip: string): string | null`.
- `bounds.ts`: `VIEWER_MIN = { width: 320, height: 200 }`; `toDip(rect: Rect, zoomFactor: number): Rect` (kalikan lalu `Math.round`); `clampRect(rect: Rect, content: { width: number; height: number }): Rect | null` (jepit ke dalam konten, `null` bila lebar atau tinggi hasil < 1); `isUsableRect(rect: Rect): boolean` (≥ `VIEWER_MIN`).

- [ ] **Step 1: Tes `url.test.ts`.** `isViewableDeviceIp`: `192.168.88.50` true; `127.0.0.1`, `0.1.2.3`, `224.0.0.1`, `255.255.255.255`, `999.1.1.1`, `abc`, `192.168.1.1/24`, `''` false. `deviceWebUrl`: `('https://{ip}/','ubiquiti','192.168.88.50')` = `'https://192.168.88.50/'`; Mikrotik `'http://{ip}/webfig/#Wireless.WiFi_Interfaces.1'` menghasilkan URL dengan `{ip}` terganti; port khusus `'https://{ip}:8443/'` diizinkan; templat kosong → `https://192.168.88.50/` (ubiquiti) dan `http://192.168.88.50/` (mikrotik); `'http://evil.example/{ip}'`, `'http://{ip}@evil.example/'`, `'javascript:{ip}'`, `'ftp://{ip}/'`, `'http://user:pw@{ip}/'`, dan templat tanpa `{ip}` = `null`; IP tak sah = `null`.
- [ ] **Step 2: Tes `bounds.test.ts`.** `toDip` pada faktor 1, 1,2, 1,2^-3 (= 0,5787...), 1,2^3 (= 1,728) membulatkan benar; `clampRect` menjepit kotak yang melewati konten, mengembalikan `null` untuk lebar/tinggi ≤ 0 setelah jepit; `isUsableRect` batas tepat 320 × 200 true dan 319 × 200 false.
- [ ] **Step 3:** `bun run --cwd countrylock test` hanya berkas ini (`bun test countrylock/src/device-web` boleh dipakai di sini karena foldernya spesifik) → FAIL. **Step 4:** implementasi (`new URL` dalam try; bandingkan `hostname` dengan IP). **Step 5:** PASS + Biome. **Step 6: Komit** `feat(countrylock): logika murni penampil web perangkat (B1)`.

### Task B2: Penjaga dan host penampil (`desktop/src/main/device-web/`)

**Files:**
- Create: `desktop/src/main/device-web/guards.ts`, `host.ts`, `electron-view.ts`
- Test: `desktop/src/main/device-web/guards.test.ts`, `host.test.ts`, `electron-view.test.ts` (membaca sumber, pola `network/wiring.test.ts`)

**Interfaces:**
- Consumes: tipe dan fungsi B1.
- Produces (`guards.ts`): `navigationAllowed(url: string, host: string): boolean` (http/https dan `hostname === host`); `requestAllowed(url: string, host: string): boolean` (sama, ditambah skema `data:`, `blob:`, dan `about:blank`); `certAccepted(hostname: string, host: string): boolean` (kesamaan persis).
- Produces (`host.ts`):
  ```ts
  export interface DeviceWebView {
    load(url: string): Promise<void>; reload(): void;
    setBounds(rect: Rect): void; setVisible(visible: boolean): void;
    destroy(): void;
    onEvent(cb: (e: { type: 'loading' | 'loaded' | 'failed' | 'gone'; error?: string }) => void): void;
  }
  export interface DeviceWebHostDeps {
    createView(host: string): DeviceWebView;
    resolve(target: DeviceWebTarget): { url: string; host: string } | null;
    zoomFactor(): number; contentSize(): { width: number; height: number };
    focusMain(): void; emit(status: DeviceWebStatus): void;
    blocked(target: DeviceWebTarget): boolean; // inject berjalan pada perangkat itu
  }
  export interface DeviceWebHost {
    open(target: DeviceWebTarget): Promise<DeviceWebStatus>; reload(): DeviceWebStatus; close(): DeviceWebStatus;
    setBounds(rect: Rect): void; setVisible(visible: boolean): void; status(): DeviceWebStatus;
    closeFor(reason: 'navigation' | 'crash' | 'mode' | 'bundle' | 'quit'): void;
  }
  export function createDeviceWebHost(deps: DeviceWebHostDeps): DeviceWebHost
  ```
- `electron-view.ts`: `createElectronDeviceView(win: BrowserWindow, host: string): DeviceWebView` membuat partisi `device-web`, memasang semua penguncian (Global Constraints) memakai fungsi `guards.ts`, `new WebContentsView({ webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false } })` tanpa `preload`, `win.contentView.addChildView`; `destroy` melepas tampilan, menutup `webContents`, dan `session.clearStorageData()`. Logika di sini sengaja tipis (hanya merakit pemanggilan).

Perilaku host: `open` menutup tampilan lama lebih dulu (satu sekaligus), menolak bila `resolve` = `null` atau `blocked` (status `failed` dengan galat generik, tanpa memuat), membuat tampilan, memuat URL, dan meneruskan peristiwa ke `emit`; `setBounds` menerapkan `toDip` (dengan `zoomFactor()`) lalu `clampRect` (`contentSize()`), dan menyembunyikan bila `null` atau `!isUsableRect`; `setVisible(false)` dan `close`/`closeFor` memanggil `focusMain()`; `closeFor` idempoten; peristiwa `gone` menutup.

- [ ] **Step 1: Tes `guards.test.ts`.** Navigasi: host sama http dan https = true (pengalihan http→https), host lain, `file:`, `javascript:`, `app:` = false; subhost mirip (`192.168.88.50.evil.com`, `192.168.88.5`) = false. `requestAllowed`: `data:`/`blob:`/`about:blank` true, `https://8.8.8.8/` false. `certAccepted`: persis sama true, host lain false.
- [ ] **Step 2: Tes `host.test.ts`** (fake `DeviceWebView` merekam panggilan): satu tampilan sekaligus (open kedua menghancurkan yang pertama); `resolve` null dan `blocked` ditolak tanpa `createView`; `setBounds` pada zoom 1,2^-3...1,2^3 mengirim DIP benar dan terjepit; ukuran di bawah minimum menyembunyikan; `setVisible(false)`/`close` memanggil `focusMain`; `closeFor` untuk kelima alasan menghancurkan dan idempoten; peristiwa `loading/loaded/failed` memperbarui status dan `emit` hanya saat berubah; galat `failed` tanpa isi halaman.
- [ ] **Step 3: Tes `electron-view.test.ts`** (sumber): memuat `partition: 'device-web'` tanpa `persist:`, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `setProxy`, `mode: 'direct'`, `setCertificateVerifyProc`, `will-download`, `login`, `setWindowOpenHandler`, `onBeforeRequest`, `setPermissionRequestHandler`; **tidak** memuat `preload` atau `persist:`.
- [ ] **Step 4:** `cd desktop && bunx vitest run src/main/device-web` → FAIL. **Step 5:** implementasi; `bun run --cwd desktop typecheck` + Biome. **Step 6:** PASS. **Step 7: Komit** `feat(desktop): host dan penjaga penampil web perangkat (B2)`.

### Task B3: Jembatan v16 dan sambungan proses utama

**Files:**
- Create: `desktop/src/main/device-web/target.ts`
- Modify: `countrylock/src/bridge-channels.ts`, `bridge-contract.ts` (+ `bridge-contract.test.ts`), `desktop/src/main/ipc.ts`, `desktop/src/preload/index.ts`, `desktop/src/main/multi/host.ts` (getter), `desktop/src/main/index.ts`, `web/src/modules/countrylock/fake-bridge.ts`
- Test: `desktop/src/main/device-web/target.test.ts`, `wiring.test.ts` (dalam folder yang sama), `desktop/src/main/ipc.test.ts` (tambah)

**Interfaces:**
- Produces (`target.ts`): `resolveDeviceTarget(input: { target: DeviceWebTarget; profiles: { brandId: string; driver: 'mikrotik' | 'ubiquiti'; web: string; modes: { single: { ip: string } } }[] | null; multiDevice: (mac: string) => { ip: string; brandId: string } | null }): { url: string; host: string } | null`. `profiles` = `ClSettings.profiles` bundel aktif (`null` = tak ada bundel). `single`: profil ber-`brandId` → IP = `modes.single.ip`; `multi`: `multiDevice(mac)` (IP dari snapshot, `brandId` dari konfigurasi Multi yang berjalan) → profil ber-`brandId` itu. Keduanya lalu `isViewableDeviceIp(ip)` → `deviceWebUrl(web, driver, ip)`; kegagalan di langkah mana pun = `null`.
- `MultiHost` mendapat `webTarget(mac: string): { ip: string; brandId: string } | null` (dipakai juga `openWeb`).
- Jembatan: `DEVICE_WEB_BRIDGE_VERSION = 16`, `BRIDGE_VERSION = 16`, `DEVICE_WEB_CHANGE_EVENT = 'qc:deviceweb:changed'`; kanal `deviceWebOpen|Reload|Close|SetBounds|SetVisible|Status` (`qc:deviceweb:<nama>`); `BRIDGE_ARGS`: open = tuple dengan target (zod: `{kind:'single', brandId: string 1-100}` atau `{kind:'multi', mac: bentuk MAC}`), setBounds = tuple `Rect` bilangan bulat 0..20000, setVisible = tuple boolean, sisanya tuple kosong; `QcBridge.deviceWeb { open(target); reload(); close(); setBounds(rect); setVisible(visible); status(); onChange(listener) }` (`open/reload/close/status` mengembalikan `DeviceWebStatus`).
- `index.ts`: buat `createDeviceWebHost` dengan `createView: (host) => createElectronDeviceView(mainWindow!, host)`; `resolve` memakai `resolveDeviceTarget`; `zoomFactor`/`contentSize` dari `mainWindow.webContents`/`getContentSize()`; `blocked`: inject tunggal berjalan atau baris Multi itu `injecting`; panggil `closeFor('bundle')` di tempat `network?.bundleChanged()`/`router.bundleChanged()` dipanggil, `closeFor('mode')` saat `multiStart` atau mode berganti, `closeFor('navigation')` pada `did-start-navigation` bingkai utama jendela utama (bukan in-page), `closeFor('crash')` pada `render-process-gone`, `closeFor('quit')` di jalur keluar; kirim status ke renderer dengan `DEVICE_WEB_CHANGE_EVENT`.

- [ ] **Step 1: Tes** `target.test.ts` (single: profil ada, IP sah, templat sah; `brandId` tak ada, IP `127.0.0.1`, templat ke host lain, bundel null = `null`; multi: MAC ada/tak ada, IP tak sah), `bridge-contract.test.ts` (versi 16, `UI_MIN_BRIDGE_VERSION` 12, kanal ada, argumen: `open` menolak target tanpa kind, `kind` tak dikenal, MAC buruk, `brandId` kosong; `setBounds` menolak pecahan, negatif, dan > 20000), `ipc.test.ts` (handler memvalidasi argumen; keluaran hanya `DeviceWebStatus` tanpa URL penuh bila memuat kredensial: asersi kunci persis `state|host|visible|error`), `wiring.test.ts` (sumber `index.ts`: host dibuat, `closeFor` dipanggil di lima titik, event dikirim).
- [ ] **Step 2:** FAIL pada kedua area (`bun test countrylock/src/bridge-contract.test.ts`; `cd desktop && bunx vitest run src/main/device-web src/main/ipc.test.ts`). **Step 3:** implementasi menurut daftar. **Step 4:** PASS + typecheck + Biome. **Step 5: Komit** `feat(desktop): jembatan v16 bridge.deviceWeb dan sambungan proses utama (B3)`.

### Task B4: Panel penampil di web

**Files:**
- Create: `web/src/modules/countrylock/use-device-web.ts`, `use-overlay-open.ts`, `components/device-web-panel.tsx`
- Modify: `fake-bridge.ts` (`deviceWeb` stub, `deviceWebCalls`, `emitDeviceWeb`), `country-lock-page.tsx` (panel di atas `monitoring`; tombol "Lihat perangkat" di kartu Perangkat dan `InjectResultCard`), `multi-device-table.tsx` dan `multi-panel.tsx` (tombol "Lihat", label "Buka web" menjadi "Buka di peramban" dengan `aria-label` `Buka di peramban ${mac}`), tes yang ada
- Test: `use-device-web.test.tsx`, `use-overlay-open.test.tsx`, `device-web-panel.test.tsx`, penyesuaian `multi-panel.test.tsx`

**Interfaces:**
- Consumes: `QcBridge.deviceWeb`, `DEVICE_WEB_BRIDGE_VERSION`, `DeviceWebStatus`, `DeviceWebTarget` (B1, B3).
- Produces: `supportsDeviceWeb(bridge): bridge is QcBridge`; `useDeviceWeb(bridge): { supported; status: DeviceWebStatus | null; open(target): Promise<void>; reload(): void; close(): void; setBounds(rect): void; setVisible(visible: boolean): void }` (pola `use-router.ts`); `useOverlayOpen(): boolean`; `DeviceWebPanel({ device: UseDeviceWeb; blocked: boolean })`.

`useOverlayOpen`: `MutationObserver` pada `document.body` (subtree, childList, attributes) yang `true` bila ada `body[data-scroll-locked]`, atau elemen `[role="dialog"]`, `[role="alertdialog"]`, `[role="listbox"]`, `[role="menu"]`, `[data-radix-popper-content-wrapper]` yang terlihat; mengembalikan `false` saat semuanya hilang.

`DeviceWebPanel`: bilah (alamat hanya-baca dari `status.host`, "Muat ulang", "Buka di peramban" memanggil jalur `multi.openWeb` hanya bila ada MAC aktif, jika tidak disembunyikan, "Tutup", tombol lipat dengan keadaan di `localStorage` `qc.countrylock.workbench`), badan = elemen kosong yang ditautkan `ref` dengan perulangan `requestAnimationFrame` membandingkan `getBoundingClientRect()` bulat dengan yang terakhir dikirim dan memanggil `setBounds` hanya bila berubah; `setVisible(false)` selama `useOverlayOpen()` atau `blocked` atau panel dilipat atau kotak < 320 × 200, dengan keterangan pengganti ("Penampil disembunyikan selama dialog terbuka", "Penampil ditunda selama inject berjalan", "Ruang terlalu kecil untuk penampil"); keadaan `failed` menampilkan "Perangkat tidak menjawab" + "Coba lagi"; keadaan `idle` menampilkan "Pilih perangkat untuk dilihat". Perulangan berhenti saat tak terlihat atau saat komponen dilepas.

- [ ] **Step 1: Tes.** `use-overlay-open`: tambah/hapus elemen `[role="dialog"]`, `[role="alertdialog"]`, `[role="listbox"]`, `[role="menu"]`, wrapper popper, dan set/hapus `data-scroll-locked` → true/false tepat waktu. `use-device-web`: jembatan lama (`version` 15) → `supported false` dan tak memanggil apa pun; status awal dan pembaruan `emitDeviceWeb`. `device-web-panel`: `setBounds` dipanggil dengan kotak bulat dan hanya saat berubah (rect distub lewat `getBoundingClientRect`), `setVisible(false)` saat overlay muncul lalu `true` saat hilang, saat `blocked`, saat dilipat, saat kotak kecil; keterangan pengganti tampil; `failed` menampilkan "Coba lagi" yang memanggil `reload`; "Tutup" memanggil `close`; perulangan berhenti setelah unmount (tak ada `setBounds` baru). Halaman: tombol "Lihat perangkat" memanggil `open({kind:'single', brandId})` dengan Merk terpilih (nonaktif tanpa Merk atau saat inject tunggal berjalan); baris Multi: "Lihat" memanggil `open({kind:'multi', mac})` dan nonaktif untuk baris `injecting`; tidak ada URL atau IP di argumen mana pun; jembatan lama tak menampilkan panel dan tombol "Lihat".
- [ ] **Step 2:** `cd web && bunx vitest run src/modules/countrylock` → FAIL pada tes baru. **Step 3:** implementasi. **Step 4:** seluruh `src/modules/countrylock` PASS + Biome + `bunx tsc --noEmit`. **Step 5: Komit** `feat(web): panel penampil web perangkat di ruang kerja (B4)`.

### Task B5: Dokumen dan changelog

**Files:**
- Modify: `docs/e2e-checklist-desktop.md` (bagian O baru), `CLAUDE.md` (satu butir "Ruang kerja dan penampil web perangkat (fase 5a-lanjutan)" setelah butir klien router)
- Create: `desktop/changelog.d/20261207-ruang-kerja-penampil-web.md`, `server/changelog.d/20261207-ruang-kerja-penampil-web.md`

- [ ] **Step 1: Checklist O** (kolom hasil kosong untuk pemilik): O1 layar lebar ≥ 1280 px menampilkan dua kolom, kolom kanan sticky; O2 layar sempit satu kolom; O3 penampil membuka halaman admin Ubiquiti (https, sertifikat swa-tanda-tangan) dan Mikrotik (http/templat profil); O4 dialog/menu/daftar pilihan di atas area penampil menyembunyikannya lalu menampilkannya lagi; O5 ubah ukuran jendela dan zoom Ctrl+/− mengikuti tanpa meleset; O6 sidebar dibuka/ditutup dan HeadroomBar bersembunyi tanpa penampil menimpa; O7 DPI tinggi; O8 perangkat mati memunculkan "Perangkat tidak menjawab"; O9 Multi dengan beberapa perangkat berpindah-pindah; O10 inject berjalan menyembunyikan penampil dan menonaktifkan "Lihat"; O11 muat ulang UI/ganti bundel menutup penampil; O12 halaman perangkat tidak dapat memuat sumber dari internet dan tidak dapat membuka jendela baru atau mengunduh; O13 cookie perangkat tidak bertahan setelah ditutup; O14 pintasan zoom/F11 saat fokus di penampil; O15 fokus papan ketik/pemindai kembali ke halaman utama setelah dialog.
- [ ] **Step 2: CLAUDE.md** satu butir ringkas (lokasi modul, jembatan v16, partisi dan penguncian, sumber URL = templat profil, aturan z-order dan tinggi tetap, keputusan 46-48, balikan butir 5 Multi-Device).
- [ ] **Step 3: Fragmen** dua berkas, satu baris: `feat(country-lock): ruang kerja dua kolom dan penampil web halaman admin perangkat di dalam aplikasi`; `bun run changelog validate desktop` dan `server`.
- [ ] **Step 4: Verifikasi:** `bun run --cwd countrylock test`, `cd desktop && bunx vitest run src/main/device-web src/main/ipc.test.ts`, `bun run --cwd desktop typecheck`, `cd web && bunx vitest run src/modules/countrylock`, Biome pada semua folder yang disentuh; `git status` hanya berkas yang disengaja.
- [ ] **Step 5: Komit** `docs(countrylock): checklist O dan butir CLAUDE.md ruang kerja (B5)` dan terpisah `chore(changelog): fragmen ruang kerja dan penampil web`.
