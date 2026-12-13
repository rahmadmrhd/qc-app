# Country Lock fase 3: jaringan komputer, rencana kerja

> **Untuk pekerja agen:** gunakan `superpowers:subagent-driven-development` atau `superpowers:executing-plans`. Langkah memakai kotak centang. Kerjakan berurutan; tiap tugas diakhiri komit lokal (tanpa push).

**Tujuan:** desktop memeriksa adapter Ethernet komputer menurut bundel Country Lock, menambahkan IP bundel (satu UAC, hanya setelah tombol), dan menahan inject sampai jaringan sesuai.

**Arsitektur:** logika murni di `countrylock/src/network/`; pelaksana PowerShell + layanan keadaan di proses utama (`desktop/src/main/network/`); jembatan v14 `bridge.network`; kartu status di halaman Country Lock; `excludeIp` Multi diturunkan dari bundel.

**Tech stack:** TypeScript, Electron 45 (proses utama Node), vitest (desktop/web), `bun:test` (countrylock), React + TanStack, zod.

**Spek:** `docs/superpowers/specs/2026-12-06-country-lock-jaringan-fase-3-design.md` (rancangan; keputusan pemilik 30-33) dan induknya `2026-11-28-country-lock-sync-bundel-design.md` §5.4, §5.8.

## Global Constraints

- Tambah saja: tidak pernah menghapus atau mengubah alamat lain di adapter; tanpa gateway, DNS, rute (N1). `fix-prefix` memakai `Set-NetIPAddress` di tempat.
- UAC hanya dari `network.apply()` yang dipanggil tombol; tidak ada UAC otomatis (N4).
- Skrip berhak admin dikirim sebagai `-EncodedCommand`; **tidak ada berkas skrip dan tidak ada berkas keluaran** dari proses admin (A2). Hasil = kode keluar + pembacaan ulang `readNetwork`.
- Argumen divalidasi di proses utama **sebelum** menyentuh proses OS; nama adapter tidak pernah disisipkan ke teks skrip (adapter dirujuk lewat `InterfaceIndex` dan MAC tervalidasi).
- Pilihan adapter disimpan sebagai MAC (`settings.json` kunci `ethernetAdapterMac`, `string | null`).
- Pemeriksaan berkala 60 dtk; satu pemeriksaan pada satu waktu; kegagalan baca berkala tidak mengubah verdict terakhir.
- `BRIDGE_VERSION` 14, `NETWORK_BRIDGE_VERSION` 14, `UI_MIN_BRIDGE_VERSION` tetap 12; jembatan lama = kartu tidak tampil dan tidak ada gerbang.
- `multiStart` tetap menerima `excludeIp` opsional dan mengabaikannya; UI baru tidak mengirimnya.
- Teks UI santai, bahasa Indonesia; pilihan adapter memakai `Select` (bukan `<select>`, bukan `LinkField`).
- Semua penegak (Multi, `injectRun`, renderer) membaca `NetworkStatus.held` (`string | null`), tidak menghitung sendiri.
- Tes menghapus folder sementara hanya lewat `removeTempDir` (`server/test-support/safe-rm.ts`).

## Review Focus

- Bentuk keluaran PowerShell 5.1: satu objek vs larik (`ConvertTo-Json`), adapter tanpa alamat, MAC berformat `AA-BB-...`, status selain Up/Disconnected.
- Kabel tercabut: semua alamat `Deprecated` (nilai 3) padahal benar; jangan dibaca sebagai alamat salah.
- Adapter dengan banyak alamat (enam alamat statis); alamat bundel sudah ada dengan awalan lain; alamat bundel di adapter lain yang Up.
- Race: `apply` selesai lalu `check` periodik bertabrakan; dua `check` bersamaan; bundel berganti saat `apply` jalan.
- Argumen jahat: IP `1.2.3.4; calc`, awalan 0/33/`24 `, indeks negatif, MAC tak sah, nama adapter berisi tanda kutip.
- Pintasan hanya berlaku saat `unavailable`; hilang saat verdict lain.

---

### Tugas 1: Keputusan murni `countrylock/src/network/`

**Files:** Create `countrylock/src/network/{types.ts,adapters.ts,verdict.ts,index.ts}`; Test `countrylock/src/network/{adapters.test.ts,verdict.test.ts}`.

**Interfaces (Produces):**
```ts
export type AddressState = 'tentative' | 'duplicate' | 'deprecated' | 'preferred' | 'other';
export type AdapterStatus = 'up' | 'disconnected' | 'disabled' | 'not-present' | 'other';
export interface NetAddress { ip: string; prefixLength: number; state: AddressState }
export interface NetAdapter { mac: string; name: string; index: number; status: AdapterStatus;
  hardware: boolean; wired: boolean; carriesDefaultRoute: boolean; addresses: NetAddress[] }
export interface NetworkSnapshot { adapters: NetAdapter[] }
export interface ExpectedNetwork { computerIp: string; prefixLength: number; routerIp: string }
export type NetworkVerdictKind = 'no-bundle' | 'checking' | 'bundle-inconsistent' | 'no-adapter'
  | 'choose-adapter' | 'cable' | 'adapter-off' | 'conflict' | 'ok' | 'needs-fix' | 'unavailable';
export interface AdapterChoice { mac: string; name: string; carriesInternet: boolean }
export interface NetworkVerdict { kind: NetworkVerdictKind; adapterMac: string | null;
  adapterName: string | null; fix: 'add' | 'fix-prefix' | null; message: string; choices: AdapterChoice[] }
export function sameSegment(a: string, b: string, prefixLength: number): boolean
export function wiredCandidates(s: NetworkSnapshot): NetAdapter[]           // hardware && wired
export function pickAdapter(s: NetworkSnapshot, savedMac: string | null):
  { adapter: NetAdapter | null; choices: AdapterChoice[]; needsChoice: boolean }
export function judgeNetwork(input: { snapshot: NetworkSnapshot | null; expected: ExpectedNetwork | null;
  savedMac: string | null; pending: boolean; readFailed: boolean }): NetworkVerdict
export function networkHoldOf(verdict: NetworkVerdict, bypassed: boolean): string | null
// Dipakai proses utama (layanan) dan renderer (jembatan), jadi didefinisikan di sini:
export interface NetworkStatus { verdict: NetworkVerdict; held: string | null; bypassed: boolean; checkedAt: number | null; busy: boolean;
  expected: { computerIp: string; prefixLength: number } | null; planText: string | null } // planText: kalimat konfirmasi UAC bila verdict.fix != null
```

- [ ] **Step 1 (tes dulu):** `adapters.test.ts`: `sameSegment` (/24 sama dan beda, /16, /32, /1, IP tak sah = false); `pickAdapter`: satu kandidat bukan pembawa internet terpilih otomatis, MAC tersimpan menang bila ada, MAC tersimpan hilang jatuh ke heuristik, dua kandidat tanpa pilihan = `needsChoice`, hanya satu kandidat tetapi pembawa internet = `needsChoice` dengan `carriesInternet: true`, tanpa kandidat = `adapter: null` + `choices: []`; adapter Wi-Fi/virtual (`wired` atau `hardware` salah) tidak pernah kandidat.
- [ ] **Step 2 (tes dulu):** `verdict.test.ts` tabel keputusan, satu tes per butir §5.1 (urutan prioritas) termasuk: `expected: null` → `no-bundle` (hold `null`); `pending: true` → `checking` (hold "Memeriksa jaringan komputer…"); routerIp di luar segmen → `bundle-inconsistent`; keadaan nyata (adapter `Ethernet` Disconnected dengan enam alamat berkeadaan `deprecated`) → `cable`; status `disabled` → `adapter-off`; alamat bundel `duplicate` → `conflict`; alamat bundel di adapter **lain** berstatus up → `conflict` menyebut nama adapter itu; alamat bundel `preferred` awalan sama → `ok`; belum ada → `needs-fix`/`add`; ada awalan beda → `needs-fix`/`fix-prefix`; `tentative` padahal up → `needs-fix` tanpa tombol (`fix: null`, pesan "menunggu Windows"); `readFailed: true` → `unavailable`. `networkHoldOf`: `ok`/`no-bundle` = `null`; `unavailable` + `bypassed` = `null`; `needs-fix` + `bypassed` tetap beralasan; setiap verdict lain = kalimat Indonesia santai berisi apa yang harus dilakukan operator.
- [ ] **Step 3:** jalankan `bun run --cwd countrylock test src/network` → GAGAL (modul belum ada).
- [ ] **Step 4:** implementasikan sesuai signature; reuse validator IPv4 yang sudah ada (cari `isIpv4` yang diekspor; bila hanya privat di `shared/countrylock-bundle.ts`, ekspor dari sana). Prioritas penilaian persis §5.1 rancangan. Pesan: kalimat pendek, santai.
- [ ] **Step 5:** tes lulus; `bun run --cwd countrylock test` lulus penuh; komit `feat(countrylock): keputusan murni jaringan komputer`.

### Tugas 2: Pelaksana PowerShell `desktop/src/main/network/{powershell,read,apply}.ts`

**Files:** Create `desktop/src/main/network/{powershell.ts,read.ts,apply.ts}`; Test `{read,apply}.test.ts`; fixture `desktop/src/main/network/fixtures/*.json` (disanitasi: MAC palsu).

**Interfaces:**
```ts
export type PowerShellRunner = (script: string, opts: { timeoutMs: number }) => Promise<string>; // stdout
export const defaultRunner: PowerShellRunner; // execFile('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command', script], { windowsHide: true, timeout, encoding: 'utf8' }); shell:false
export function parseSnapshot(stdout: string): NetworkSnapshot;           // lempar ReadError bila bukan JSON/bentuk salah
export async function readNetwork(run?: PowerShellRunner): Promise<NetworkSnapshot>;
export interface ApplyArgs { ip: string; prefixLength: number; interfaceIndex: number; mac: string; mode: 'add' | 'fix-prefix' }
export type ApplyResult = { ok: true } | { ok: false; reason: 'cancelled' | 'invalid' | 'adapter-changed' | 'conflict' | 'failed' };
export function validateApplyArgs(a: ApplyArgs): string | null;          // pesan galat atau null
export function buildAdminScript(a: ApplyArgs): string;                    // teks skrip tetap + argumen tervalidasi
export async function applyIp(a: ApplyArgs, run?: PowerShellRunner): Promise<ApplyResult>;
```
Skrip baca (tetap, tanpa interpolasi): `Get-NetAdapter` semua adapter (bukan `-Physical`; tandai `hardware` dari `HardwareInterface`, `wired` dari `MediaType -eq '802.3'`), `Get-NetIPAddress -AddressFamily IPv4`, `Get-NetRoute -DestinationPrefix 0.0.0.0/0` → satu objek JSON `{ adapters:[...] }` dengan `@(...)`; `Status` dipetakan ke `AdapterStatus`, `AddressState` angka (1 tentative, 2 duplicate, 3 deprecated, 4 preferred) dipetakan ke `AddressState`. Skrip admin: validasi ulang argumen, cek MAC di indeks itu, `New-NetIPAddress`/`Set-NetIPAddress`, tunggu ≤ 6 dtk lepas dari Tentative, rollback bila Duplicate, kode keluar 0/2/3/4/5; dibungkus oleh `Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList` (`-EncodedCommand` = UTF-16LE base64) lalu `exit $p.ExitCode`; penolakan UAC (`Start-Process` melempar) → kode keluar khusus 9 = `cancelled`.

- [ ] **Step 1 (tes dulu) `read.test.ts`:** fixture (a) komputer nyata tersanitasi: `Ethernet` Disconnected dengan enam alamat `state` 3 + Wi-Fi pembawa rute default; (b) satu adapter dan satu alamat (`ConvertTo-Json` menghasilkan **objek**, bukan larik) tetap menjadi larik; (c) adapter tanpa alamat; (d) status `Disabled`/`Not Present`; (e) stdout bukan JSON / kosong → `ReadError`; (f) runner melempar (ENOENT, timeout) → `ReadError`.
- [ ] **Step 2 (tes dulu) `apply.test.ts`:** `validateApplyArgs` menolak `1.2.3.4; calc`, `"1.2.3"`, awalan 0/33/1.5, indeks negatif/pecahan, MAC `zz`, dan **runner tidak dipanggil** bila argumen tak sah; `buildAdminScript` hanya memuat nilai tervalidasi dan tidak memuat nama adapter; pemetaan kode keluar 0→ok, 2→invalid, 3→adapter-changed, 4→failed, 5→conflict, 9→cancelled, runner melempar → failed; keluaran pembungkus memuat `-Verb RunAs` dan `-EncodedCommand` dan **bukan** `-File`.
- [ ] **Step 3:** jalankan tes → GAGAL. **Step 4:** implementasikan; `defaultRunner` mengikuti pola `device/ping.ts` (array argumen, tanpa shell). **Step 5:** `bun run --cwd desktop test src/main/network` lulus; komit `feat(desktop): pelaksana PowerShell untuk jaringan komputer`.

### Tugas 3: Layanan jaringan `desktop/src/main/network/service.ts` + pengaturan lokal

**Files:** Create `service.ts`, `service.test.ts`; Modify `desktop/src/main/settings.ts` (+ `settings.test.ts`).

**Interfaces:**
```ts
// NetworkStatus: diimpor dari countrylock/src/network (tugas 1)
export interface NetworkService { status(): NetworkStatus; check(): Promise<NetworkStatus>; apply(): Promise<{ result: ApplyResult | { ok: false; reason: 'not-needed' | 'busy' }; status: NetworkStatus }>;
  setAdapter(mac: string | null): Promise<NetworkStatus>; bypass(): NetworkStatus; heldReason(): string | null;
  onChange(cb: (s: NetworkStatus) => void): () => void; bundleChanged(): void; start(): void; stop(): void }
export function createNetworkService(deps: { readNetwork: () => Promise<NetworkSnapshot>; applyIp: typeof applyIp;
  ping: (host: string) => Promise<boolean>; settings: { get(): Settings; set(p: Partial<Settings>): void };
  expected: () => ExpectedNetwork | null; now: () => number; periodMs?: number /* 60000 */ }): NetworkService
```
Settings: tambah `ethernetAdapterMac: string | null` di `Settings`, `DEFAULTS`, `sanitize` (hanya `^[0-9A-F]{2}(-[0-9A-F]{2}){5}$` huruf besar, selain itu `null`).

- [ ] **Step 1 (tes dulu) `settings.test.ts`:** kunci baru lolos `sanitize` bila sah, nilai lain → `null`, kunci tak dikenal tetap dibuang.
- [ ] **Step 2 (tes dulu) `service.test.ts`** (runner, ping, jam, timer palsu): awal `checking`+`held` terisi; `expected()` null → `no-bundle` dan `held` null; `bundleChanged()` kembali ke `checking` lalu memeriksa; `check()` ganda bersamaan = satu pemanggilan baca (satu-per-waktu); pembacaan berkala yang **gagal** tidak mengubah verdict sukses terakhir, tetapi gagal pada pembacaan **pertama** → `unavailable`; `apply()` hanya jalan saat `fix != null` (selain itu `not-needed`), ping bundel IP dijawab → verdict `conflict` tanpa memanggil `applyIp`; sukses → baca ulang dan verdict `ok`; `cancelled`/`conflict`/`failed` → verdict dibaca ulang, hasil dikembalikan; `apply()` saat busy → `busy`; `setAdapter` menyimpan ke settings dan memeriksa ulang; `bypass()` hanya berpengaruh saat verdict `unavailable` (di verdict lain tidak mengubah `held`) dan dibuang saat pembacaan sukses berikutnya; event `onChange` hanya saat status berubah; `stop()` membersihkan timer; bundel berganti saat `apply` jalan → verdict diperiksa ulang setelahnya.
- [ ] **Step 3-5:** implementasikan; jalankan tes desktop terkait; komit `feat(desktop): layanan keadaan jaringan komputer`.

### Tugas 4: Jembatan v14, IPC, penahan Multi, `excludeIp` dari bundel

**Files:** Modify `countrylock/src/{bridge-channels.ts,bridge-contract.ts}`, `countrylock/src/multi/engine.ts`, `desktop/src/main/{ipc.ts,index.ts}`, `desktop/src/main/multi/host.ts`, `desktop/src/preload/index.ts`, `web/src/modules/countrylock/fake-bridge.ts`; Tests: `countrylock/src/bridge-contract.test.ts`, `countrylock/src/multi/engine.test.ts`, `desktop/src/main/{ipc,multi/host}.test.ts`.

**Interfaces:** kanal `networkStatus|networkCheck|networkApply|networkSetAdapter|networkBypass` (`qc:network:*`), `NETWORK_CHANGE_EVENT = 'qc:network:changed'`, `NETWORK_BRIDGE_VERSION = 14`, `BRIDGE_VERSION = 14`; `QcBridge.network: { status(); check(); apply(); setAdapter(mac: string | null); bypass(); onChange(cb) }`; `NetworkStatusDto` = `NetworkStatus` dari tugas 3 (tipe didefinisikan di `countrylock/src/network/types.ts`, bukan di desktop, supaya renderer dan proses utama berbagi). Mesin: `engine.setNetworkHold(reason: string | null)`, `activeBlock() = holdReason ?? networkReason ?? blockedReason`; `MultiHost.setNetworkHold`.

- [ ] **Step 1 (tes dulu):** `bridge-contract.test.ts`: `BRIDGE_VERSION` 14, `UI_MIN_BRIDGE_VERSION` tetap 12, kanal baru unik dan cocok regex, `networkSetAdapter` menerima MAC sah atau `null` dan menolak sisanya, kanal lain tanpa argumen menolak argumen; `multiStart` menerima **dan mengabaikan** `excludeIp` tetapi tetap menolak field tak dikenal lain. `engine.test.ts`: `setNetworkHold` menahan start dan inject baru, melepas bila `null`, "alasan sama = diam", dan prioritas `holdReason` > `networkReason` > `blockedReason`. `host.test.ts`: `start` mengisi `excludeIp` dari `expected().computerIp` (bundel) apa pun yang dikirim renderer; `setNetworkHold` diteruskan. `ipc.test.ts`: kelima kanal memvalidasi argumen; **`injectRun` ditolak (`IpcError`) bila `network.heldReason() !== null`**, jalan normal bila `null`.
- [ ] **Step 2-3:** jalankan → GAGAL; implementasikan. `index.ts`: buat `createNetworkService` (expected dari `clBundles.peek()?.settings`: `network.computerIp`, `network.prefixLength`, `router.ip`; ping dari `device/ping.ts`), `start()` setelah bundel siap, `bundleChanged()` dari hook `onStatus` bundel saat `activeNumber` berubah (lacak nilai terakhir), event `NETWORK_CHANGE_EVENT` ke `mainWindow`, teruskan `heldReason()` ke `host.setNetworkHold` tiap `onChange`, dan sertakan `network` di `registerIpc`. Preload: blok `network` mengikuti blok `bundle`. `fake-bridge.ts`: `network` + `emitNetwork` + `networkCalls` meniru `bundle`.
- [ ] **Step 4:** `bun run --cwd countrylock test`, `bun run --cwd desktop test`, typecheck lulus; komit `feat(desktop): jembatan jaringan v14, penahan Multi, excludeIp dari bundel`.

### Tugas 5: Web: hook, kartu, gerbang, hapus field `excludeIp`

**Files:** Create `web/src/modules/countrylock/use-network.ts`, `components/network-card.tsx` (+ tes keduanya); Modify `use-country-lock.ts` (`blockerOf`), `components/country-lock-page.tsx` (kartu, `startHeld`), `components/multi-form.tsx`, `lib/multi-prefs.ts`, `components/bundle-sync-dialog.tsx` (satu baris hasil jaringan di tampilan selesai) dan tes terkait.

**Interfaces:** `useNetwork(bridge): { supported: boolean; status: NetworkStatus | null; check(): Promise<void>; apply(): Promise<void>; setAdapter(mac: string | null): Promise<void>; bypass(): void }` meniru `useBundle` (penghitung `fresh`: pengumuman lebih baru tidak ditimpa `status()` awal; `supported = bridge.version >= NETWORK_BRIDGE_VERSION`).

- [ ] **Step 1 (tes dulu):** `use-network.test.tsx`: jembatan lama = `supported: false`; `status()` awal dimuat; `onChange` lebih baru tidak ditimpa hasil `status()` lambat; `check` dipanggil saat halaman dibuka dan saat jendela fokus. `network-card.test.tsx`: tidak tampil bila tak ada bundel atau tak didukung; verdict `needs-fix` menampilkan tombol "Perbaiki jaringan" yang membuka dialog berisi `planText` dan menekan "Jalankan" memanggil `apply`; `choose-adapter`/`no-adapter` menampilkan `Select` adapter (adapter pembawa internet diberi peringatan) dan memanggil `setAdapter`; `unavailable` menampilkan "Periksa lagi" **dan** "Lanjut tanpa pemeriksaan" (dialog konfirmasi lalu `bypass`); verdict lain tidak menampilkan pintasan; `cable`/`adapter-off`/`conflict`/`bundle-inconsistent` hanya pesan + "Periksa lagi". `country-lock-page.test.tsx`: tombol Inject nonaktif dengan alasan jaringan, Auto Inject tidak jalan, `startHeld` Multi benar; `multi-form.test.tsx` tidak lagi punya field IP dikecualikan dan `start` tidak mengirim `excludeIp`; `multi-prefs.test.ts` tanpa `excludeIp`.
- [ ] **Step 2-3:** jalankan → GAGAL; implementasikan. `blockerOf(draft, bundleStatus, networkStatus)` = `bundleBlockerOf(...) ?? networkStatus?.held ?? draftBlockerOf(draft)`; `startHeld` memakai gabungan yang sama. Kartu di `country-lock-page.tsx` setelah `Alert` galat sinkron, sebelum percabangan Multi/Perangkat. Teks santai.
- [ ] **Step 4:** `bun run --cwd web test src/modules/countrylock src/app/shell` dan typecheck + Biome lulus; komit `feat(web): kartu jaringan komputer dan gerbang inject`.

### Tugas 6: Dokumen, checklist, changelog

**Files:** Modify `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md`, `CLAUDE.md`, `docs/e2e-checklist-desktop.md`; Create `desktop/changelog.d/20261206-jaringan-komputer-fase-3.md` dan `server/changelog.d/20261206-jaringan-komputer-fase-3.md` (perubahan `web/` dihitung keduanya).

- [ ] **Step 1:** spek induk: §5.4 (mengganti → menambah; UAC lewat tombol; menunjuk dokumen fase 3), §5.8 (gerbang jaringan dikerjakan fase 3), §9 butir 30-33 dengan tanggal 2026-12-06, alasan, persetujuan pemilik produk, dan ubah butir yang bertentangan (bukan hanya catatan di samping).
- [ ] **Step 2:** `CLAUDE.md` bullet desktop/Country Lock: ringkas fase 3 (modul, jembatan v14, gerbang, pintasan). Checklist: perbarui L5, tambah bagian **M. Jaringan komputer** (UAC nyata, adapter nyata dengan enam alamat, kabel dicabut, adapter dimatikan, bentrok, pintasan, `-EncodedCommand` vs antivirus, Multi berjalan lalu kabel dicabut).
- [ ] **Step 3:** fragmen changelog (baris gaya commit `feat(countrylock): ...`); `bun run changelog validate server` dan `desktop`; komit `docs: jaringan komputer fase 3`.
