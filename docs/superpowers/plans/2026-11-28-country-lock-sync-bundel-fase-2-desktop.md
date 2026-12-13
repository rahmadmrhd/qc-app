# Country Lock Sync Bundel, Fase 2: Sinkron Komputer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplikasi desktop mengunduh, memverifikasi, menyimpan, dan memakai bundel Country Lock dari server (manifest + berkas), lalu membuang seluruh jalur lama (pemilih folder paket, `packageDir`, `config.QC` dari disk, `parseConfig`, `LoadedPackage`).

**Architecture:** Mesin sinkron di proses utama (pola `catalog-sync` + `ui-bundle`) menulis ke penyimpanan beralamat-isi `<userData>/countrylock/` (`blobs/<sha256>`, `manifests/<nomor>.json`, `state.json`). `BundleSession` memuat bundel aktif (pengaturan + skrip) untuk inject dan mode Multi; pergantian bundel hanya saat tidak ada inject/Multi berjalan. Status sinkron mengalir ke web lewat jembatan v12 (dialog terkunci + indikator header). `planInject` dan konsumen lain memakai `ClSettings` + `ClManifest.firmwares`, bukan `CountryLockConfig`.

**Tech Stack:** Electron 45 (Node 24, `node:fs`, `node:crypto`, `fetch`), vitest (desktop), `bun:test` (countrylock, shared, server), React 19 + TanStack (web), zod (kontrak jembatan).

**Spec:** `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md` (§5.3, §5.9, §5.10 butir 3-7, §7 fase 2). Peta kode: laporan agen pemeta (ringkas di bagian "Rulings" di bawah).

## Global Constraints

- Server sudah siap (Fase 1): `GET /api/desktop/countrylock/manifest` (ETag `"<nomor>-<16 hex computerHash>"` berkutip, 304, `cache-control: no-store`) dan `GET /api/desktop/countrylock/files/<sha256>` (`application/octet-stream`, `accept-ranges: bytes`, satu rentang `bytes=a-b|a-|-N` → 206 + `content-range`, tak sah → 416). Autentikasi: header `Authorization: Bearer <token>` dengan token = `CATALOG_TOKEN` build-time (`desktop/src/main/catalog/catalog-token.ts`; `null` = sinkron nonaktif). Semua penolakan = 404 seragam (token salah, belum ada bundel terbit, rute mati tak dapat dibedakan). 429 + `Retry-After` (detik) bila melewati 600 permintaan sah/10 menit/IP; 404 berulang dibatasi 20/10 menit.
- Bentuk manifest (`shared/countrylock-bundle.ts` `ClManifest`): `schema: 2` (Fase 1b: profil per Merk; skema 1 tak ada lagi), `minApp: string`, `number`, `computerHash`, `routerHash`, `files[] {path, role: 'settings'|'script'|'router', sha256, size}`, `firmwares[] {brandId, code, label, scriptPath: string|null}` (id Merk; tanpa `brand` dan tanpa `parallel`: paralel kini milik Tipe, lihat Ruling 10). `settings.json` = satu entri `files` (jalur `SETTINGS_PATH`, role `settings`), diunduh seperti berkas lain. Batas: `CL_TEXT_MAX_BYTES` 200 KiB, `CL_BINARY_MAX_BYTES` 64 MiB, `CL_FILES_MAX` 400, `CL_PATH_MAX` 200.
- sha256 berkas teks dihitung atas byte UTF-8 persis seperti disajikan server: desktop menyimpan byte apa adanya dan tidak pernah mendekode-enkode ulang sebelum verifikasi. `computerHash`/`routerHash` hanya label buram bagi desktop (verifikasi = sha256 per berkas); jangan dihitung ulang.
- Desktop yang `app.getVersion()` < `minApp` (lewat `compareVersions` di `shared/desktop-release.ts`) atau `schema` ≠ 2: tolak bundel itu, tetap pakai bundel aktif, status `APP_TOO_OLD` (spek §5.10 butir 7). Tanpa masa peralihan (butir 4): jalur lama dibuang sekali jalan; tidak ada dua pembaca konfigurasi.
- Token tidak pernah ke renderer, log, atau galat; fetch memakai `credentials: 'omit'`. Renderer menerima DTO tanpa `router.password` (pola `toPackageDto` lama). Pesan galat untuk pengguna tanpa "config.QC" dan tanpa jalur lokal.
- Tes yang membuat folder sementara memakai `mkdtemp` + `removeTempDirSync` (`desktop/test-support/safe-rm.ts`); dilarang `rm`/`rmSync` rekursif langsung (dijaga `scripts/no-raw-recursive-rm.test.ts`).
- Kanal jembatan baru: tambah di `BRIDGE_CHANNELS` dan `BRIDGE_ARGS` (`countrylock/src/bridge-channels.ts`, `bridge-contract.ts`), handler `desktop/src/main/ipc.ts`, `desktop/src/preload/index.ts`, `web/src/modules/countrylock/fake-bridge.ts`; `ipc.test.ts` mewajibkan handler = `BRIDGE_CHANNELS`. Setiap perubahan desktop membawa fragmen `desktop/changelog.d/<yyyymmdd>-<slug>.md` (satu butir `tipe(area): ringkasan` ≤ 200 karakter).
- Bahasa teks UI santai dan umum; "Serial Number" ditulis lengkap pada judul. Komponen web wajib kit (`ListPage`/dialog kit, `Alert color`, `ActionButton`); dilarang `<select>` dan `<input type="file">` baru.
- Verifikasi akhir per tugas: tes terarah paket yang disentuh. Tugas 5-7 memutus kompilasi paket lain sampai serah-terima berikutnya selesai (lihat catatan tiap tugas); `bun run check` penuh hanya di akhir Tugas 8.

## Rulings (keputusan perancang; butir yang butuh pemilik ada di daftar "Menunggu persetujuan" di akhir, disetujui 2026-12-03)

1. **Penyimpanan beralamat-isi.** Berkas disimpan `blobs/<sha256>` (dedup antarversi, nama Windows tak pernah berasal dari jalur manifest sehingga bebas bentrok huruf besar/kecil, ADS, nama cadangan, batas 260 karakter). Yang dipertahankan: bundel aktif + sebelumnya (+ `ready` bila ada); sisanya dibuang `prune`. Tanpa batas ukuran total tambahan (batas per berkas sudah dijaga server dan pengurai).
2. **Pergantian.** Sinkron yang sukses menulis `state.ready = <nomor>`; `BundleSession.refresh()` mempromosikan `ready` → `active` (aktif lama → `previous`) hanya bila `isBusy()` false (inject/Multi/prepare tidak berjalan). `ensure()` memanggil `refresh()` lebih dulu. Satu batch tak pernah memegang dua bundel.
3. **Pemulihan.** Saat memuat, bundel aktif divalidasi (manifest sah, sha256 `settings.json` dan tiap skrip yang dirujuk firmware cocok, `settings.json` lolos `parseSettingsFile`, ukuran berkas router cocok). Gagal → `previous` dicoba, lalu `null` (status `CORRUPT` bila ada data tetapi tak satu pun sah, selain itu `NO_BUNDLE`). Firmware dengan `scriptPath: null` atau skrip tak ada → inject firmware itu ditolak `BundleError('SCRIPT_MISSING')`, bundelnya tetap sah. [Diubah keputusan pemilik 2026-12-03, spek §9 butir 19 dan 23; gagal menulis atau membuang berkas saat memuat diperlakukan sama] "Gagal" di sini berarti berkas hilang atau terbukti salah; berkas yang tak terbaca (galat selain ENOENT) menghasilkan `DISK` tanpa mencoba `previous`, tanpa menulis state, dan tanpa menghapus apa pun.
4. **`prepareBridge` dibuang.** Skema baru tak punya `interfaceComp`/`interfaceList` (spek §5.2) dan spek menggantikan "Siapkan bridge" dengan klien REST (fase 5/6). Kanal `multiPrepareBridge`, `ensureBridgePorts`, `multi/bridge-plan.ts`, dan tombol/dialognya dihapus; sampai fase 5 operator menyiapkan bridge Multi manual di router. Rotasi bridge mode tunggal memakai `interfaceCount = 0` (indeks tetap 0; rotasi baru dibangun di fase 5/6, spek §5.10 butir 5). `multi/lease.ts` tetap (dipakai pemindaian).
5. **Alat impor admin.** Pengurai `config.QC` lama dipindah sebagai salinan privat ke `web/src/modules/countrylock-admin/lib/legacy-config.ts` (alat impor wajib hidup sampai bundel v1 terbit, spek §5.10 butir 4); `countrylock/src/config.ts` dan `bridgeInterfaces` dihapus.
6. **Pemicu sinkron.** Halaman Country Lock dibuka (jarak minimum 30 detik antar-permintaan untuk hemat jatah 429), jendela fokus (jarak ≥ 10 menit), tiap jam, dan tombol manual. Satu sinkron berjalan pada satu waktu (promise dibagi). `Retry-After` dihormati: selama ditahan pemicu otomatis tak mengirim apa pun dan status memuat waktu tunggu.
7. **Kepercayaan manifest** = TLS + token (spek tak mewajibkan tanda tangan). Dicatat sebagai risiko di spek; tanda tangan Ed25519 dapat ditambah kapan saja lewat kenaikan `schema`.
8. **Build tanpa token.** `CATALOG_TOKEN === null` = sinkron `disabled`; tanpa bundel tersimpan Country Lock menampilkan alasan "Sinkron nonaktif pada build ini". Build rilis (`desktop dist`) menolak berjalan tanpa `CATALOG_TOKEN` (pola `--require-public-key`).
10. **Skema 2 (Fase 1b, keputusan pemilik 2026-11-28).** Manifest dan `settings.json` berskema 2: `profiles[]` `{brandId, driver, username, password, web, modes}` dikunci ke id Merk (bukan nama), `driver` (`mikrotik`|`ubiquiti`) memilih cara inject, firmware membawa `brandId` tanpa `parallel`, dan paralel melekat pada Tipe (`items.parallel_inject`, katalog desktop membawa `parallelInject` dan `brandId`). Pembaca desktop hanya menerima skema 2; bundel skema 1 lama tak dapat diaktifkan ulang di server dan dilaporkan `APP_TOO_OLD`/`unsupported-schema` bila sampai ke desktop. Spek bundel §9 butir 10-16.
9. **Kontrak jembatan.** `BUNDLE_BRIDGE_VERSION = 12`, `BRIDGE_VERSION` 11 → 12, `UI_MIN_BRIDGE_VERSION` 8 → 12 (UI baru tidak punya `package.*`; `ui-bundle` menolak manifest UI ber-`minBridge` lebih tinggi dan membuang bundel UI yang ditulis di bridgeVersion lain).
10. **Fixture.** `countrylock/fixtures/country-lock2` tetap (golden renderer skrip, uji alat impor); tes desktop/web tidak lagi memuatnya sebagai "folder paket" tetapi lewat pembangun bundel palsu `desktop/test-support/make-bundle.ts`.

## Review Focus

1. Unduhan terputus di tengah, server menjawab 200 (bukan 206) pada permintaan `Range`, ukuran akhir/sha256 tak cocok → `.part` dibuang/dilanjutkan dengan benar, bundel aktif lama tak berubah, tak ada status "ok" palsu.
2. Berkas teks ber-CRLF, BOM, atau non-ASCII: sha256 dihitung atas byte persis; skrip yang dimuat ke inject sama byte-per-byte dengan yang diverifikasi.
3. Sinkron selesai saat inject atau mode Multi berjalan: bundel tidak berganti sampai semuanya selesai; `ensure()` pada inject berikutnya memakai bundel baru.
4. 429 + `Retry-After`, 404 ambigu (token/belum ada bundel), server mati saat pertama kali: pesan status tepat, tak ada badai permintaan saat fokus jendela berulang, bundel aktif tetap dipakai.
5. Manifest tak sah (jalur ganda, `settings.json` ganda/hilang, `scriptPath` tak ada di `files`, `sha256` bukan 64 hex, ukuran di atas batas, `minApp` lebih tinggi dari aplikasi, `schema` ≠ 2): ditolak tanpa menyentuh bundel aktif.

---

### Task 1: Pengurai manifest ketat di `shared/` (+ tes kesepakatan dengan server)

**Files:**
- Create: `shared/countrylock-manifest.ts`, `shared/countrylock-manifest.test.ts`
- Create: `server/src/modules/countrylock/manifest-contract.test.ts`

**Interfaces:**
- Produces:
  - `export const SUPPORTED_MANIFEST_SCHEMA = 1`
  - `export type ManifestParseResult = { ok: true; manifest: ClManifest } | { ok: false; reason: 'unsupported-schema' | 'invalid'; error: string }`
  - `export function parseClManifest(source: string): ManifestParseResult`
  - `export function manifestNeedsNewerApp(minApp: string, appVersion: string): boolean` (true bila `compareVersions(appVersion, minApp) < 0`; `minApp` tak sah = true)
- Consumes: `ClManifest`, `validateClPath`, `pathKey`, `SETTINGS_PATH`, `CL_*` dari `shared/countrylock-bundle.ts`; `compareVersions` dari `shared/desktop-release.ts`.

- [ ] **Step 1: Tulis tes gagal `shared/countrylock-manifest.test.ts`** (`bun:test`). Kasus tolak (masing-masing `ok: false`, `reason: 'invalid'` kecuali dicatat): bukan JSON; `schema: 1` atau `schema: 3` (`reason: 'unsupported-schema'`, dicek SEBELUM bidang lain); `number` bukan bilangan bulat ≥ 1; `computerHash`/`routerHash` bukan 64 hex huruf kecil; `files` kosong; `path` gagal `validateClPath`; dua jalur dengan `pathKey` sama; peran di luar `settings|script|router`; `sha256` bukan 64 hex huruf kecil; `size` negatif/bukan bilangan bulat atau di atas batas peran (teks 200 KiB untuk `settings`/`script`, 64 MiB untuk `router`); `settings.json` ganda atau hilang atau berperan selain `settings`; `files.length > CL_FILES_MAX`; `firmwares[].scriptPath` non-null yang tak ada di `files` berperan `script`; kode firmware ganda dalam satu Merk (`brandId`); `brandId` kosong atau lebih dari `BRAND_ID_MAX` (100) karakter; bidang `parallel` pada firmware tidak dikenal dan diabaikan. Kasus terima: manifest minimal sah (satu `settings`, satu firmware `scriptPath: null`) dan manifest lengkap (`schema: 2`, `brandId` id Merk). Kasus `manifestNeedsNewerApp`: `('0.0.0','0.1.0')` false, `('1.2.0','1.1.9')` true, `('x','1.0.0')` true.
- [ ] **Step 2:** Jalankan `bun test shared/countrylock-manifest.test.ts`; harapan: gagal (modul belum ada).
- [ ] **Step 3: Implement** `parseClManifest` dan `manifestNeedsNewerApp` di `shared/countrylock-manifest.ts` (murni, tanpa API runtime/DOM, impor relatif). Pesan galat berbahasa Indonesia, menyebut bidang yang salah, tanpa mengutip isi.
- [ ] **Step 4:** Ulangi tes; harapan: lulus.
- [ ] **Step 5: Tulis tes kesepakatan server `manifest-contract.test.ts`** (pola `server/src/modules/desktop/catalog.test.ts`; baca `public-routes.test.ts` untuk cara membuat draf dan menerbitkan bundel di harness): terbitkan bundel nyata (satu `settings.json` sah, satu skrip, satu berkas router, satu firmware per Merk, `settings.json` skema 2 dengan satu profil per Merk) lewat `bundle-service`, ambil `manifestJson` yang disajikan rute `/manifest`, dan pastikan `parseClManifest(json).ok === true` serta `files`/`firmwares` sama dengan isi bundel. Jalankan `bun run --cwd server test src/modules/countrylock/manifest-contract.test.ts` (runner, bukan `bun test` langsung); harapan lulus.
- [ ] **Step 6: Commit** `feat(countrylock): pengurai manifest ketat untuk desktop`.

---

### Task 2: Penyimpanan bundel lokal beralamat-isi

**Files:**
- Create: `countrylock/src/bundle-types.ts` (tipe status/DTO bersama desktop dan web)
- Create: `desktop/src/main/bundle/bundle-store.ts`, `desktop/src/main/bundle/bundle-store.test.ts`

**Interfaces:**
- Produces (`bundle-types.ts`):
  - `export type BundleSyncError = 'UNAVAILABLE' | 'REJECTED' | 'NO_BUNDLE' | 'APP_TOO_OLD' | 'CORRUPT' | 'RATE_LIMITED' | 'INVALID'`
  - `export type BundlePhase = 'manifest' | 'download' | 'verify' | 'activate'`
  - `export interface BundleStatus { state: 'disabled' | 'idle' | 'syncing' | 'ok' | 'error'; phase: BundlePhase | null; progress: { done: number; total: number } | null; activeNumber: number | null; readyNumber: number | null; syncedAt: string | null; error: BundleSyncError | null; retryAfterSeconds: number | null }`
  - `export interface BundleDto { number: number; computerHash: string; routerHash: string; settings: ClSettings; firmwares: ClManifest['firmwares']; routerFileCount: number }` (di DTO `settings.router.password` selalu `''`)
- Produces (`bundle-store.ts`):
  - `export interface BundleState { active: number | null; previous: number | null; ready: number | null; etag: string | null; syncedAt: string | null }`
  - `export interface BundleStore { readState(): BundleState; writeState(state: BundleState): void; readManifest(number: number): ClManifest | null; writeManifest(manifest: ClManifest): void; hasBlob(sha256: string, size: number): boolean; readBlob(sha256: string): Buffer | null; partSize(sha256: string): number; partPath(sha256: string): string; commitPart(sha256: string, size: number): void; removePart(sha256: string): void; prune(keepNumbers: number[]): void }`
  - `export function createBundleStore(dir: string): BundleStore`
- Consumes: `parseClManifest` (Task 1).

- [ ] **Step 1: Tulis tes gagal `bundle-store.test.ts`** (vitest, `mkdtemp`/`removeTempDirSync`): `readState` pada folder kosong = semua `null`; state rusak/berisi nilai tak sah (nomor negatif, etag bukan string) = bawaan; `writeState` lalu `readState` konsisten; `writeManifest` + `readManifest` kembali sama, manifest tersimpan yang tak lolos `parseClManifest` dibaca sebagai `null`; `sha256` yang bukan 64 hex huruf kecil ditolak semua metode blob (`hasBlob` false, `readBlob` null, `partPath` melempar) sehingga jalur tak pernah dibangun dari input mentah; `commitPart` memindahkan `.part` ke `blobs/<sha256>` hanya bila ukuran persis `size` (selain itu melempar dan `.part` tetap); `hasBlob(sha, salahUkuran)` false; `prune([5])` menghapus manifest selain nomor 5 dan blob yang tak dirujuk manifest tersisa serta semua `.part` yatim; tulis `state.json` dan manifest atomik (berkas sementara + rename; tidak ada `*.tmp` tertinggal).
- [ ] **Step 2:** `bun run --cwd desktop test src/main/bundle/bundle-store.test.ts`; harapan gagal.
- [ ] **Step 3: Implement** (`createBundleStore(dir)`): pola `catalog-store.ts` (tulis ke `.tmp` lalu `renameSync`, jalur selalu dibangun dari nomor/sha terverifikasi, `mkdirSync recursive`); tata letak `state.json`, `manifests/<nomor>.json`, `blobs/<sha256>`, `blobs/<sha256>.part`. `prune` membaca manifest tersisa untuk himpunan sha256 yang dijaga.
- [ ] **Step 4:** Ulangi tes; harapan lulus.
- [ ] **Step 5: Commit** `feat(desktop): penyimpanan bundel Country Lock beralamat-isi`.

---

### Task 3: Mesin sinkron bundel

**Files:**
- Create: `desktop/src/main/bundle/bundle-sync.ts`, `desktop/src/main/bundle/bundle-sync.test.ts`

**Interfaces:**
- Produces:
  - `export interface BundleSyncDeps { serverUrl: () => string; token: string | null; appVersion: string; store: BundleStore; onStatus: (status: BundleStatus) => void; fetchImpl?: typeof fetch; now?: () => number; minIntervalMs?: number }`
  - `export interface BundleSync { refresh(options?: { force?: boolean }): Promise<BundleStatus>; status(): BundleStatus }`
  - `export function createBundleSync(deps: BundleSyncDeps): BundleSync`
- Consumes: `BundleStore`, `BundleStatus` (Task 2); `parseClManifest`, `manifestNeedsNewerApp` (Task 1).
- Semantik: `token === null` → status `disabled`, tanpa fetch. Satu sinkron berbagi satu promise. `force` melewati jarak minimum `minIntervalMs` (bawaan 30_000, `force` = tombol manual) tetapi TIDAK melewati penahanan `Retry-After`. Urutan fase: `manifest` (GET dengan `If-None-Match: "<etag>"` bila ada; 304 + semua blob bundel aktif utuh = `ok` tanpa kerja lain; 304 tetapi blob hilang = unduh ulang) → `download` (3 pekerja paralel; tiap blob ke `.part`, sha256 inkremental, lanjutkan dengan `Range: bytes=<ukuran .part>-` bila `.part` ada; respons 200 pada permintaan Range = mulai dari nol; 206 harus ber-`content-range` dengan awal yang diminta, selain itu buang `.part` dan ulang dari nol sekali; blob yang sudah utuh dilewati) → `verify` (ukuran dan sha256 akhir cocok, `commitPart`; tak cocok = buang `.part`, galat `CORRUPT`) → `activate` (`writeManifest`, `writeState({...state, ready: number, etag, syncedAt})`, prune). Pemetaan status: jaringan/5xx/timeout (20 dtk manifest, 60 dtk per bagian berkas) = `UNAVAILABLE`; 429 = `RATE_LIMITED` dengan `retryAfterSeconds` dari header (tak ada/tak sah = 600) dan penahanan sampai waktu itu; manifest 404/401/403 = `REJECTED` (bundel tersimpan tetap dipakai); `/files/` 404 di tengah sinkron = `UNAVAILABLE` ("bundel berubah", sinkron berikutnya mengambil manifest baru); manifest tak lolos pengurai = `INVALID`; `unsupported-schema` atau `manifestNeedsNewerApp` = `APP_TOO_OLD`. Galat apa pun TIDAK mengubah `state.active`/`ready` yang sudah ada. Manifest dibatasi 512 KiB, aliran berkas dibaca bertahap (tidak menahan seluruh berkas di memori).

- [ ] **Step 1: Tulis tes gagal `bundle-sync.test.ts`** (vitest; pola `catalog-sync.test.ts`: `fetchImpl` palsu mencatat `calls` {url, header}, `mkdtemp`, `now` terkendali, `onStatus` ditangkap; berkas disajikan `ReadableStream` agar bisa dipotong/dilempar di tengah). Tes: (a) token null → `disabled`, nol panggilan; (b) bundel pertama sukses: urutan fase manifest→download→verify→activate, `state.ready` = nomor, `etag` tersimpan, header `Authorization: Bearer <token>` dan `credentials: 'omit'` pada semua panggilan, token tak muncul di status/galat; (c) 304 dengan blob utuh = `ok`, tanpa unduhan; 304 dengan satu blob hilang = diunduh ulang; (d) sha256 tak cocok → `CORRUPT`, `.part` dibuang, `state` tak berubah; (e) aliran putus di tengah → `UNAVAILABLE`, `.part` tertinggal; sinkron berikutnya mengirim `Range: bytes=<n>-`, menerima 206 dengan `content-range` benar, hasil utuh dan verifikasi lulus; (f) server menjawab 200 untuk permintaan Range → mulai dari nol, hasil benar; 206 dengan `content-range` awal salah → ulang dari nol sekali; (g) 429 dengan `Retry-After: 120` → `RATE_LIMITED`, `retryAfterSeconds` 120, panggilan `refresh({force:true})` sebelum 120 dtk tidak mengirim apa pun; setelahnya jalan; (h) jarak minimum: dua `refresh()` dalam 30 dtk = satu pemanggilan jaringan, `force` melewatinya; (i) dua `refresh()` bersamaan berbagi satu proses; (j) manifest 404, 401, dan 403 = `REJECTED`, dengan atau tanpa bundel tersimpan, `state.active`/`ready` tidak berubah; (k) `schema: 2` dan `minApp: '99.0.0'` = `APP_TOO_OLD`, bundel aktif tetap; manifest tak sah = `INVALID`; (l) berkas besar (mis. 3 MiB acak) tidak pernah ditahan utuh: tes memeriksa penulisan ke `.part` bertahap lewat `fetchImpl` yang mengalirkan potongan 64 KiB (cukup memastikan hasil sha256 benar untuk aliran multi-potongan); (m) teks ber-CRLF, BOM, dan karakter non-ASCII lulus verifikasi karena byte persis; (n) `/files/` 404 di tengah → `UNAVAILABLE`, state tak berubah.
- [ ] **Step 2:** `bun run --cwd desktop test src/main/bundle/bundle-sync.test.ts`; harapan gagal.
- [ ] **Step 3: Implement** `createBundleSync` di `bundle-sync.ts` (SHA-256 inkremental dengan `createHash`; tulis dengan `createWriteStream` atau `appendFile` bertahap ke `partPath`; tak ada `Buffer.concat` atas seluruh berkas). `status()` mengembalikan salinan; `onStatus` dipanggil pada tiap perubahan fase/kemajuan (kemajuan = jumlah blob selesai dari total yang perlu diunduh).
- [ ] **Step 4:** Ulangi tes; harapan lulus.
- [ ] **Step 5: Commit** `feat(desktop): mesin sinkron bundel Country Lock`.

---

### Task 4: `BundleSession` (pemuat bundel aktif) + pembangun bundel untuk tes

**Files:**
- Create: `desktop/src/main/bundle/bundle-session.ts`, `desktop/src/main/bundle/bundle-session.test.ts`
- Create: `desktop/test-support/make-bundle.ts`

**Interfaces:**
- Produces (`bundle-session.ts`):
  - `export type BundleErrorCode = 'NO_BUNDLE' | 'CORRUPT' | 'SCRIPT_MISSING'`
  - `export class BundleError extends Error { readonly code: BundleErrorCode }`
  - `export interface LoadedBundle { number: number; manifest: ClManifest; settings: ClSettings; firmwares: ClManifest['firmwares']; scripts: ReadonlyMap<string, string> /* kunci = path manifest */ }`
  - `export interface BundleSession { ensure(): LoadedBundle; peek(): LoadedBundle | null; refresh(): LoadedBundle | null }`
  - `export function createBundleSession(deps: { store: BundleStore; isBusy: () => boolean }): BundleSession`
  - `export function toBundleDto(bundle: LoadedBundle): BundleDto` (mengosongkan `settings.router.password`)
- Produces (`make-bundle.ts`): `export function makeBundle(store: BundleStore, options?: { number?: number; scripts?: Record<string, string>; settings?: Partial<ClSettings>; routerFiles?: Record<string, Uint8Array>; firmwares?: ClManifest['firmwares'] }): ClManifest` — menulis blob (sha256 dihitung) + manifest ke store, TANPA menulis `state.json`; bawaan memakai dua skrip dari `countrylock/fixtures/country-lock2` dan `settings.json` sah skema 2 (dua profil: satu `driver: 'mikrotik'` dan satu `driver: 'ubiquiti'`, `brandId` konstanta uji; nilai dari fixture `config.QC` bila mudah, selain itu konstanta uji); `export function activateBundle(store: BundleStore, number: number): void` menulis `state.active`.
- Consumes: `BundleStore` (Task 2), `parseSettingsFile`, `parseClManifest`.
- Semantik: `ensure()` = `refresh()` lalu bundel atau `BundleError('NO_BUNDLE')`. `refresh()`: bila `!isBusy()` dan `state.ready !== null` → promosikan (`previous = active`, `active = ready`, `ready = null`, `writeState`); lalu muat `active` dari disk dengan validasi Ruling 3 (hasil dicache per nomor bundel; cache dibuang saat promosi); gagal memuat → pulihkan ke `previous` (tulis state), gagal lagi → `null` dan `BundleError('CORRUPT')` dari `ensure()` bila ada data tetapi tak sah. Saat `isBusy()` true, `refresh()` tidak mempromosikan dan mengembalikan bundel yang sedang dipegang.

- [ ] **Step 1: Tulis tes gagal `bundle-session.test.ts`**: tanpa state → `peek()` null, `ensure()` melempar `NO_BUNDLE`; bundel sah → `ensure()` mengembalikan `settings` terurai dan `scripts` (isi sama persis dengan byte yang ditulis, uji CRLF/non-ASCII); `toBundleDto` mengosongkan password router; `ready` dipromosikan saat tidak sibuk dan DITAHAN saat `isBusy()` true (bundel lama tetap dikembalikan, lalu baru berganti setelah `isBusy` false); blob skrip rusak (isi diubah, ukuran tetap) pada aktif → pulih ke `previous`; keduanya rusak → `CORRUPT`; `settings.json` tak lolos `parseSettingsFile` → dianggap rusak; blob router hilang → rusak; firmware `scriptPath: null` → bundel sah tetapi `scripts` tak memuat kuncinya; `BundleError.code` terjaga.
- [ ] **Step 2:** `bun run --cwd desktop test src/main/bundle/bundle-session.test.ts`; harapan gagal.
- [ ] **Step 3: Implement** `bundle-session.ts` dan `make-bundle.ts` (membaca fixture lewat `node:fs` dengan jalur dari `import.meta`/`__dirname` seperti tes lama `local-folder.test.ts`).
- [ ] **Step 4:** Ulangi tes; harapan lulus.
- [ ] **Step 5: Commit** `feat(desktop): sesi bundel aktif dengan pemulihan dan pergantian tertunda`.

---

### Task 5: Paket `countrylock/`: inject-plan memakai bundel, kontrak jembatan v12, buang `config.ts`

Catatan: setelah tugas ini hanya paket `countrylock/` yang hijau; `desktop/` dan `web/` baru kompilasi lagi setelah Tugas 6 dan 7 (ruling serah-terima berurutan).

**Files:**
- Modify: `countrylock/src/inject-plan.ts`, `countrylock/src/inject-plan.test.ts`
- Modify: `countrylock/src/bridge-channels.ts`, `countrylock/src/bridge-contract.ts`, `countrylock/src/bridge-contract.test.ts`, `countrylock/src/ui-manifest.ts`
- Delete: `countrylock/src/config.ts`, `countrylock/src/config.test.ts`, `countrylock/src/multi/bridge-plan.ts`, `countrylock/src/multi/bridge-plan.test.ts`
- Modify: `web/src/modules/countrylock-admin/lib/parse-legacy-config.ts` (+ buat `legacy-config.ts` privat)

**Interfaces:**
- Produces (`inject-plan.ts`): `planInject(input: { settings: ClSettings; firmwares: ClManifest['firmwares']; scripts: ReadonlyMap<string, string>; profile: ClProfile; mode: 'single' | 'multi'; firmwareCode: string; target: { ip: string; username: string; password: string }; sshKey: string }): InjectPlan` (bentuk `InjectPlan`/`PlanError` kode tak berubah selain pesan tanpa "config.QC"). Perilaku: `profile` = elemen `settings.profiles` menurut `brandId` (cara inject dipilih `profile.driver`, bukan nama Merk); `modeConfig = profile.modes[mode]`; `viaServer = mode==='single' && modeConfig.connectVia==='Server'` memilih SSH ke `settings.router.{ip,username,password}`; nilai `ipServer = modeConfig.ipServer`, `usernameServer/passwordServer = settings.router.*`; firmware dicari di `firmwares` menurut `brandId` + `code`; skrip dicari lewat `scripts.get(firmware.scriptPath)` (`scriptPath` null atau tak ada = `PlanError('SCRIPT_MISSING')`). `scriptKey` dihapus.
- Produces (kontrak jembatan v12): di `bridge-channels.ts` hapus `packageLoad`, `packageChooseDir`, `multiPrepareBridge`; tambah `bundleGet: 'qc:bundle:get'`, `bundleSync: 'qc:bundle:sync'`, `bundleStatus: 'qc:bundle:status'`, `export const BUNDLE_CHANGE_EVENT = 'qc:bundle:changed'`, `export const BUNDLE_BRIDGE_VERSION = 12`; `BRIDGE_VERSION = 12`. Di `bridge-contract.ts`: hapus `PackageDto` dan `QcBridge.package`/`multi.prepareBridge`; re-ekspor `BundleStatus`, `BundleDto` dari `bundle-types.ts`; `QcBridge.bundle: { get(): Promise<BundleDto | null>; sync(): Promise<BundleStatus>; status(): Promise<BundleStatus>; onChange(listener: (status: BundleStatus) => void): () => void }`; `BRIDGE_ARGS.bundleGet/bundleSync/bundleStatus = z.tuple([])`. `ui-manifest.ts`: `UI_MIN_BRIDGE_VERSION = 12`.
- Produces (admin): `legacy-config.ts` memuat salinan privat `parseConfig`, `ConfigError`, `BrandConfig`, `CountryLockConfig` dari `config.ts` (dipindah apa adanya tanpa `bridgeInterfaces`); `parse-legacy-config.ts` mengimpor dari sana.

- [ ] **Step 1: Ubah tes dulu.** `inject-plan.test.ts`: bangun `settings`/`firmwares`/`scripts` dari fixture lewat helper tes lokal (`parseSettingsFile` atas JSON uji; `scripts` dari berkas fixture), pertahankan SEMUA kasus golden yang ada (isi skrip hasil render identik) dan tambahkan kasus `SCRIPT_MISSING` untuk `scriptPath: null`, `FIRMWARE_UNKNOWN`, dan tujuan SSH via Server memakai kredensial router. `bridge-contract.test.ts`: ubah angka (`BRIDGE_VERSION` 12, `UI_MIN_BRIDGE_VERSION` 12, kanal baru 3 + hapus 3, tes jumlah kanal multi 18 → 17 tanpa `multiPrepareBridge`); pindahkan tes `config.test.ts` yang masih relevan ke tes admin (`legacy-config.test.ts`, memakai `fixtures/country-lock2/config.QC`).
- [ ] **Step 2:** `bun test countrylock/src/inject-plan.test.ts countrylock/src/bridge-contract.test.ts` (dari akar repo, bagaimana paket ini biasa dijalankan: `bun run --cwd countrylock test`); harapan gagal.
- [ ] **Step 3: Implement** perubahan di atas; hapus empat berkas yang disebut; perbarui `countrylock/src/multi/*` bila ada impor ke `config`/`bridge-plan` (cari dengan grep sebelum menghapus). Perbarui komentar di `multi/credentials.ts` yang menyebut config.QC.
- [ ] **Step 4:** `bun run --cwd countrylock test` hijau, `bun run --cwd countrylock typecheck` (atau perintah typecheck paket itu) hijau. Tes admin impor: `bun run --cwd web test src/modules/countrylock-admin` hijau.
- [ ] **Step 5: Commit** `refactor(countrylock): inject-plan memakai pengaturan bundel dan kontrak jembatan v12`.

---

### Task 6: Proses utama desktop: konsumen bundel, jembatan, pemicu, buang jalur lama

Catatan: `web/` belum kompilasi sampai Tugas 7.

**Files:**
- Modify: `desktop/src/main/inject-runner.ts`, `desktop/src/main/multi/host.ts`, `desktop/src/main/multi/ports.ts`, `desktop/src/main/ipc.ts`, `desktop/src/main/index.ts`, `desktop/src/main/settings.ts`, `desktop/src/preload/index.ts`
- Modify: `desktop/scripts/build.ts` (build rilis menolak tanpa `CATALOG_TOKEN`)
- Delete: `desktop/src/main/package/` (semua berkas: `local-folder.ts`, `package-session.ts`, tesnya)
- Modify tes: `ipc.test.ts`, `inject-runner.test.ts`, `multi/host.test.ts`, `multi/ports.test.ts`, `settings.test.ts`, `api-proxy.test.ts`, `auth/handoff-flow.test.ts`, `auth/login-flow-loopback.test.ts`, `auth/login-flow.test.ts`, `catalog/catalog-sync.test.ts` (hanya bidang `packageDir` dibuang dari objek `Settings`)

**Interfaces:**
- Consumes: `BundleSession`, `BundleError`, `LoadedBundle`, `toBundleDto` (Task 4), `BundleSync` (Task 3), `createBundleStore` (Task 2), `planInject` baru (Task 5), `makeBundle`/`activateBundle` (Task 4, hanya tes).
- `IpcDeps`: hapus `loadPackage`, `chooseDirectory`, `packages`; tambah `bundles: BundleSession`, `bundleSync: BundleSync`. `InjectRunner`/`MultiHost`/`MultiPorts` menerima `ensureBundle: () => LoadedBundle` (menggantikan `ensurePackage`/`packages.ensure()`); `readLeases` memakai `bundle.settings.router.{ip,username,password}`; `multi/host.ts` memakai profil ber-`driver: 'ubiquiti'` dari `bundle.settings.profiles` (`{username,password}` dan `modes.multi`), firmware dari `bundle.firmwares` (`brandId` profil itu, kode terpilih) dan skrip `bundle.scripts.get(firmware.scriptPath)`; Tipe ber-`parallelInject` di katalog menentukan apakah perangkat boleh ikut Inject All paralel. `Settings` kehilangan `packageDir`.
- Handler IPC baru: `bundleGet` → `bundles.refresh()` lalu `toBundleDto(bundle)` atau `null` bila tak ada (tidak melempar); `bundleSync` → `bundleSync.refresh({ force: true })`; `bundleStatus` → `bundleSync.status()`. Galat `BundleError` ditambahkan ke daftar galat yang diteruskan apa adanya di `ipc.ts` (`handle` wrapper) dan ditangkap di `inject-runner.ts`, dengan pesan pengguna: `NO_BUNDLE` "Belum ada bundel Country Lock. Hubungkan ke server untuk menyinkronkan." ; `CORRUPT` "Bundel Country Lock di komputer ini rusak. Sinkronkan ulang."; `SCRIPT_MISSING` "Firmware ini belum punya skrip di bundel aktif." Sandi tetap disamarkan (`sanitizeProgress` yang ada).
- `index.ts`: buat `bundleStore = createBundleStore(join(userData, 'countrylock'))`, `bundles = createBundleSession({ store, isBusy: () => injectRunner.isRunning() || multiHost.isRunning() })` (nama sebenarnya mengikuti kode), `bundleSync = createBundleSync({ serverUrl: () => settings.get().serverUrl, token: CATALOG_TOKEN, appVersion: app.getVersion(), store, onStatus: kirim BUNDLE_CHANGE_EVENT ke jendela })`. Pemicu (pola `runCatalog`, `index.ts:777-787`): sekali saat jendela siap, `focus` dengan jarak ≥ 10 menit, interval 1 jam (`unref`); pemicu "halaman dibuka" ditangani renderer lewat `bundle.sync` (rate-limit di mesin). Tiga titik penyuntikan paket lama (`index.ts` 505-549, `ipc.ts` 137-142) diganti serempak oleh satu `bundles`.
- `desktop/scripts/build.ts`: pada mode rilis (`dist`) tolak bila env `CATALOG_TOKEN` kosong, pola penolakan kunci publik yang ada.

- [ ] **Step 1: Ubah tes dulu.** `inject-runner.test.ts` dan `multi/host.test.ts`/`ports.test.ts`: ganti `loadLocalPackage(fixture)` dengan `makeBundle(store)` + `createBundleSession`; pertahankan semua kasus perilaku (urutan fase inject, host key hanya bila skrip memuat `{sshKey}`, penyamaran sandi, Multi memakai kredensial router untuk lease) dan tambahkan: `NO_BUNDLE` → pesan di atas; firmware `scriptPath: null` → `SCRIPT_MISSING`; bundel dipromosikan hanya setelah inject selesai (Review Focus 3, pada tingkat `ipc`/`inject-runner` dengan `isBusy` sungguhan). `ipc.test.ts`: hapus tes `packageLoad`/`packageChooseDir`/`loadPackage`, tambah tes tiga kanal bundel (argumen divalidasi zod, sandi router tak ada di DTO, `bundleGet` tak melempar tanpa bundel) dan perbarui `handlers.keys()` = `BRIDGE_CHANNELS`. `settings.test.ts`: `packageDir` bukan lagi bidang; berkas lama yang masih memuatnya dibaca tanpa galat dan bidang itu diabaikan. Bersihkan bidang `packageDir` di tes lain yang disebut di Files.
- [ ] **Step 2:** `bun run --cwd desktop test src/main/inject-runner.test.ts src/main/multi src/main/ipc.test.ts src/main/settings.test.ts`; harapan gagal.
- [ ] **Step 3: Implement** semua perubahan di Interfaces (hapus folder `package/`, `ensureBridgePorts` dan pemanggilnya di `multi/ports.ts`/`ipc.ts`, impor `loadLocalPackage`/`createPackageSession`/`dialog.showOpenDialog` untuk folder paket); perbarui komentar yang menyebut config.QC.
- [ ] **Step 4:** `bun run --cwd desktop test` penuh dan `bun run --cwd desktop typecheck` hijau; `bun run --cwd desktop pack` tidak diperlukan.
- [ ] **Step 5: Commit** `refactor(desktop): proses utama memakai bundel server dan membuang jalur paket lokal`.

---

### Task 7: Web: status sinkron, dialog terkunci, indikator header, buang UI folder paket

**Files:**
- Create: `web/src/modules/countrylock/use-bundle.ts`, `web/src/modules/countrylock/components/bundle-sync-dialog.tsx`, `web/src/modules/countrylock/components/bundle-empty-state.tsx`, `web/src/app/bundle-sync-store.ts`, `web/src/app/shell/bundle-sync-chip.tsx` (+ tes tiap berkas)
- Modify: `web/src/modules/countrylock/use-country-lock.ts`, `components/country-lock-page.tsx`, `components/multi-panel.tsx`, `components/multi-form.tsx`, `lib/type-firmware.ts`, `fake-bridge.ts`, `web/src/app/shell/app-shell.tsx`, `web/src/routes/country-lock.tsx`
- Modify tes: `country-lock-page.test.tsx`, `multi-panel.test.tsx`, `lib/type-firmware.test.ts`, `use-multi.test.tsx`, dan tes yang memakai `fake-bridge.ts` (`catalog-use.test.tsx`, `country-lock-catat.test.tsx`, `record-dialog.test.tsx`)

**Interfaces:**
- Produces: `supportsBundle(bridge: QcBridge | null): boolean` (versi ≥ `BUNDLE_BRIDGE_VERSION` dan `bridge.bundle` ada; pola `supportsCatalog`); `useBundle(bridge): { bundle: BundleDto | null; status: BundleStatus | null; loading: boolean; sync: () => void }` (muat `bridge.bundle.get()` + `status()`; berlangganan `onChange`; setiap perubahan `activeNumber` memuat ulang `get()`; panggil `bridge.bundle.sync()` SEKALI saat halaman dipasang); `useBundleSyncStatus()` dari `bundle-sync-store.ts` (`useSyncExternalStore`, pola `ui-update-store.ts`; `startBundleSyncWatch()` dipanggil di `main.tsx`/titik boot yang sama dengan `startUiUpdateWatch`, hanya bila `supportsBundle`; menyimpan `status` terakhir dan penanda `backgrounded`); `BundleSyncChip` (chip + Popover, ikon berputar, `role="status"`, null bila tidak `syncing`; dipasang di header `app-shell.tsx` samping `OutboxChip` DAN di header ringan `routes/country-lock.tsx`); `BundleSyncDialog` (`AlertDialog` TERKUNCI: tanpa tombol batal, `onOpenChange` tidak menutup; memuat fase ("Memeriksa bundel", "Mengunduh n dari m berkas", "Memverifikasi", "Mengaktifkan") dan tombol "Jalankan di background" yang menyetel `backgrounded=true`; terbuka otomatis saat `state === 'syncing'` dan `phase !== 'manifest'` dan belum `backgrounded`; `backgrounded` direset saat halaman Country Lock dipasang, jadi kembali ke halaman memunculkan dialog lagi bila sinkron masih berjalan); `BundleEmptyState` (pengganti kartu "Belum ada paket skrip"): pesan menurut `status.error` (`UNAVAILABLE` "Tidak dapat menghubungi server, coba lagi", `REJECTED`/`NO_BUNDLE` "Server belum punya bundel Country Lock untuk komputer ini, atau akses ditolak; hubungi admin", `APP_TOO_OLD` ajakan perbarui dengan tombol `bridge.app.update()` bila jembatan ≥ 10, `RATE_LIMITED` "Terlalu banyak permintaan, coba lagi sekitar N detik", `CORRUPT` "Bundel di komputer ini rusak", `state === 'disabled'` "Sinkron nonaktif pada build ini") + tombol "Sinkronkan sekarang".
- Perubahan: `useCountryLock` memuat `bundle` (BundleDto) menggantikan `pkg`; `defaultCredentials` dari profil `bundle.settings.profiles` menurut `brandId` Tipe (katalog membawa `brandId` dan `parallelInject` per Tipe); IP router untuk ping dari `bundle.settings.router.ip`; `single.ip` dari `profile.modes.single.ip`; `interfaceCount = 0` (Ruling 4); aksi `chooseDir` dan impor `bridgeInterfaces` dihapus. `country-lock-page.tsx`: hapus tombol "Ganti folder paket", kartu "Pilih folder paket", alert `pkg.missing`/`pkg.warnings`, ikon `FolderOpen`, dan teks "config.QC"; `multiAvailable` selalu benar bila ada bundel; tampilkan nomor bundel aktif di baris judul bersama `CatalogSyncButton` yang ada (tombol katalog tidak diubah). `multi-panel.tsx`: hapus `bridgeSetupText`, dialog dan tombol "Siapkan bridge". `type-firmware.ts`: `resolveTypeApplication(item, bundle: Pick<BundleDto, 'firmwares'> | null)`; firmware dari `bundle.firmwares` menurut `brandId` Tipe + `item.firmware`; pesan bila tak ada = "Firmware ini belum ada di bundel aktif."; `scriptPath: null` diperlakukan sebagai tak tersedia. `fake-bridge.ts`: `FakeOverrides.bundle`, helper `createFakeBundle()` (pengganti `createFakePackage`), `emitBundle(status)`.

- [ ] **Step 1: Tulis/ubah tes dulu.** `use-bundle.test.tsx`: memuat bundel + status, `sync` dipanggil sekali saat pasang, `onChange` memicu muat ulang saat `activeNumber` berubah, jembatan < 12 = `supportsBundle` false dan tidak ada panggilan. `bundle-sync-dialog.test.tsx`: terbuka otomatis hanya untuk `syncing` dengan fase ≠ `manifest`, tidak dapat ditutup lewat Esc/klik luar, "Jalankan di background" menutupnya dan chip header muncul, memasang ulang halaman membukanya lagi bila masih `syncing`, tidak terbuka untuk fase `manifest`. `bundle-empty-state.test.tsx`: satu pesan per kode galat. `country-lock-page.test.tsx`: tidak ada lagi teks "folder paket"/"config.QC"; tanpa bundel tampil `BundleEmptyState`; dengan bundel form inject berfungsi dengan data `createFakeBundle`. `type-firmware.test.ts`: firmware di bundel → terkunci; tak ada → alasan; `scriptPath: null` → tak tersedia. `multi-panel.test.tsx`: tombol "Siapkan bridge" tidak ada.
- [ ] **Step 2:** `bun run --cwd web test src/modules/countrylock src/app`; harapan gagal.
- [ ] **Step 3: Implement** semua perubahan di Interfaces.
- [ ] **Step 4:** `bun run --cwd web test src/modules/countrylock src/app`, `bun run --cwd web typecheck`, dan `bun run --cwd web lint` (Biome) hijau. Verifikasi visual (Browser pane, halaman `/country-lock` dengan `createFakeBridge`) hanya bila dev server berjalan; jangan menghentikan atau memulai ulang server dev milik pengguna.
- [ ] **Step 5: Commit** `feat(web): status sinkron bundel Country Lock, dialog terkunci, dan buang UI folder paket`.

---

### Task 8: Dokumentasi, changelog, dan verifikasi akhir

**Files:**
- Create: `desktop/changelog.d/20261128-country-lock-sinkron-bundel.md`
- Modify: `CLAUDE.md` (baris bagian `countrylock/`, Bundel Country Lock, `desktop/` proses utama, versi jembatan 11→12), `docs/e2e-checklist-desktop.md` (A5-A7 diganti alur sinkron bundel; L9-L13; bagian L), `docs/superpowers/specs/2026-11-06-qc-desktop-country-lock-design.md` (§4.1/§4.4 mengikuti spek bundel), `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md` (catatan keputusan fase 2: bagian "Rulings" dari rencana ini + risiko kepercayaan manifest), `docs/ci-cd.md` (token `CATALOG_TOKEN` wajib pada build rilis desktop)

**Interfaces:** tanpa kode.

- [ ] **Step 1:** Fragmen changelog: dua butir, `feat(country-lock): desktop menyinkronkan bundel skrip dan pengaturan dari server` dan `change(country-lock): pemilih folder paket dan config.QC lokal dihapus`.
- [ ] **Step 2:** Perbarui dokumen di Files; di `CLAUDE.md` hapus kalimat "`countrylock/src/config.ts` dan `desktop/src/main/package/local-folder.ts` masih ada sampai fase 2", tulis `BRIDGE_VERSION` 12 dan `UI_MIN_BRIDGE_VERSION` 12, jelaskan penyimpanan `<userData>/countrylock/`, promosi `ready`, dan bahwa Multi tak lagi punya "Siapkan bridge" sampai fase 5. Di `docs/e2e-checklist-desktop.md` tulis langkah uji manual: komputer tanpa bundel + server hidup, server mati saat pertama kali, ganti bundel saat inject, 429, aplikasi lebih tua dari `minApp`.
- [ ] **Step 3:** Jalankan `bun run check` (tunnel DB harus hidup; bila tunnel putus pada run panjang, jalankan tes server per folder lewat runner dan laporkan). Harapan: hijau. Catat hasil faktual.
- [ ] **Step 4:** `bun run --cwd desktop pack` lalu `bun run --cwd desktop verify-pack` (butuh `bun run build` dulu): `--smoke` lulus; `--smoke-ui` memuat halaman Country Lock tanpa galat tak tertangkap.
- [ ] **Step 5: Commit** `docs(countrylock): catat fase 2 sinkron bundel desktop`.

---

## Self-review

- **Cakupan spek:** §5.3 (sinkron saat dibuka/fokus/berkala, staging + verifikasi sha256 + pergantian atomik, bundel sebelumnya disimpan, semua berkas termasuk router disimpan, server mati = bundel terakhir, belum ada bundel = keadaan khusus, jalur lama dibuang) = Tugas 2-4, 6; §5.9 dialog terkunci + background + indikator header = Tugas 7; §5.10 butir 3 (kredensial bundel sebelumnya) hanya penyimpanannya (`previous`; pemakaiannya fase 5); butir 4 = Tugas 5-6; butir 6 (bridge-plan dibuang) = Tugas 5; butir 7 (`schema`/`minApp`) = Tugas 1, 3, 7; butir 5 (rotasi) ditangguhkan lewat `interfaceCount = 0` (Ruling 4).
- **Konsistensi tipe:** `BundleStatus`/`BundleDto` (Tugas 2) dipakai Tugas 3, 5, 6, 7; `LoadedBundle`/`BundleSession`/`BundleError` (Tugas 4) dipakai Tugas 6; `planInject` input (Tugas 5) dipakai Tugas 6; kanal `bundleGet|bundleSync|bundleStatus` + `BUNDLE_CHANGE_EVENT` konsisten Tugas 5-7.
- **Review Focus** terpetakan: 1 → Tugas 3 (e, f, d, n), 2 → Tugas 3 (m) dan Tugas 4, 3 → Tugas 4 dan 6, 4 → Tugas 3 (g, h, j) dan Tugas 7 (`BundleEmptyState`), 5 → Tugas 1.

## Menunggu persetujuan pemilik (sebelum eksekusi): DISETUJUI 2026-12-03

Pemilik produk menyetujui kelima butir di bawah pada 2026-12-03 (spek bundel §9 butir 20). Butir 1 disetujui apa adanya (tombol dihapus sampai fase 5, alternatif tidak dipilih). Butir 5 berarti rilis desktop fase 2 ditahan sampai bundel v1 terbit. Pada tanggal yang sama pemilik juga memutuskan tiga temuan review akhir (spek §9 butir 17-19): Tipe tanpa "Boleh inject paralel" diproses satu per satu di Multi, memulai inject dikunci selama bundel diunduh, dan galat berkas lokal dilaporkan `DISK`. Setelah review atas ketiganya, pemilik memutuskan (spek §9 butir 21-23): giliran inject Multi ditahan sampai sesi tertutup, batch baru ditolak selama sesi batal belum tertutup, dan berkas bundel yang tak terbaca = `DISK` tanpa jatuh ke bundel sebelumnya. Sesudahnya pemilik juga memutuskan (spek §9 butir 24): perangkat yang sesi injectnya belum tertutup tidak diantre atau di-inject lagi.

1. **Tombol "Siapkan bridge" Multi dihapus sampai fase 5** (Ruling 4): konsekuensinya bridge Multi disiapkan manual di router selama jeda fase 2 sampai 5. Alternatif: tahan rilis desktop fase 2 sampai fase 5 siap.
2. **Rotasi bridge mode tunggal dimatikan sementara** (`interfaceCount = 0`), karena datanya (`interfaceList`) tidak ada di skema baru.
3. **Manifest tak bertanda tangan** (TLS + token, Ruling 7): tanda tangan Ed25519 bisa ditambah lewat kenaikan `schema`.
4. **Build rilis menolak tanpa `CATALOG_TOKEN`** (Ruling 8).
5. **Prasyarat rilis**: bundel versi 1 harus terbit lewat impor sekali pakai SEBELUM rilis desktop fase 2 dipasang di komputer operator (spek §5.10 butir 4).
