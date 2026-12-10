# Country Lock desktop fase 5a: klien router hanya-baca, rencana implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Desktop memeriksa router jump bundel aktif lewat REST (versi, board, identitas, device-mode, penanda `qc-state`), mendengar MNDP bila router tak terjangkau, dan menampilkan hasilnya di kartu "Router" tanpa menulis apa pun ke router dan tanpa menahan inject.

**Architecture:** Logika murni di `countrylock/src/router/` (tipe, penanda, versi, pengurai MNDP, penilai), pelaksana di `desktop/src/main/router/` (klien REST, pendengar MNDP, layanan berpola `network/service.ts`), jembatan v15 `bridge.router`, kartu + hook di `web/src/modules/countrylock/` meniru `network-card.tsx` dan `use-network.ts`.

**Tech Stack:** TypeScript, Bun (`bun:test` untuk `countrylock/`), vitest (`desktop/`, `web/`), Electron main (`fetch` global Node, `node:dgram`), React.

**Spec:** `docs/superpowers/specs/2026-12-06-country-lock-router-fase-5a-design.md` (induk: `2026-11-28-country-lock-sync-bundel-design.md` §5.5, §5.7, §5.11, §9 butir 38-41).

## Global Constraints

- 5a **tidak menulis apa pun ke router** dan **tidak menahan inject** (`RouterStatus` tanpa `held`).
- Sandi router hanya di proses utama (header `Authorization` satu permintaan); tak pernah di `RouterStatus`, log, atau pesan galat. Sandi kosong sah (`Basic base64("user:")`).
- HTTP: `fetch` global Node (bukan `net.fetch`), `redirect: 'manual'` (3xx = `bad-response`), `cache: 'no-store'`, `AbortSignal.timeout(4000)`, badan maks. 256 KiB, hanya `GET` pada empat jalur tetap: `/rest/system/resource`, `/rest/system/identity`, `/rest/system/device-mode`, `/rest/system/script`. Host = `router.ip` bundel, divalidasi `isIpv4` (`@countrylock/multi/lease`).
- Nilai REST berupa **string** (`"true"`, `"22000629"`); id berkas `**...` tak relevan di 5a.
- Penanda: objek `/system/script` bernama `qc-state`, `source` JSON `{v:1, bundle:int, routerHash:64 heks huruf kecil, mode:teks<=32, at:ISO UTC}`; dicari dengan membaca daftar lalu menyaring di kode (bukan `?name=`).
- MNDP: UDP 5678, jendela dengar 65 detik, siaran router tiap 30 detik; paket dikelompokkan menurut `softwareId` (cadangan `identity|board`), hanya `platform === "MikroTik"`; soket **selalu** ditutup.
- Jembatan: `BRIDGE_VERSION` 15, `ROUTER_BRIDGE_VERSION` 15, event `qc:router:changed`, kanal `qc:router:status|check`; `UI_MIN_BRIDGE_VERSION` tetap 12; jembatan lama = kartu tak tampil.
- Pemeriksaan: satu per satu; hanya bundel berganti atau verdict jaringan berubah yang membatalkan yang berjalan; pemicu lain diabaikan saat sibuk; berkala 60 dtk dihitung sejak selesai; "jaringan siap" = `NetworkStatus.verdict.kind === 'ok'` atau `NetworkStatus.bypassed === true` (verdict `unavailable` yang dipintas); otomatis dilewati saat inject/Multi berjalan dan saat jendela tak terlihat.
- Teks UI Indonesia santai, kalimat penilai persis seperti di spek §5.1 dan §5.4.
- Tes: `countrylock/` = `bun test countrylock/src/router`; `desktop/` = `bunx vitest run <jalur>` dari folder `desktop`; `web/` = `bunx vitest run <jalur>` dari folder `web`. Biome (`bunx biome check <jalur>`) dan `bun run --cwd desktop typecheck` bersih sebelum tiap komit. Komit gaya `tipe(area): ringkasan`.
- Perubahan `web/` dan `shared/` dihitung server DAN desktop: wajib dua fragmen changelog baru (`server/changelog.d/` dan `desktop/changelog.d/`, `<yyyymmdd>-<slug>.md`, satu butir per baris `tipe(area): ringkasan` maks. 200 karakter).

## Review Focus

- Bundel berganti saat pencarian MNDP berjalan: pencarian dibatalkan, soket tertutup, hasil lama tak menimpa (Task 6).
- `router.ip` di bundel kosong atau bukan IPv4 sah: klien menolak tanpa permintaan jaringan, verdict `unavailable` (Task 4, 6).
- Dua perangkat MikroTik terdengar, salah satunya beralamat `router.ip` pada paket interface kedua: dianggap `rest-off`, bukan `found-elsewhere` (Task 2, 3).
- Port 5678 sudah dipakai proses lain: bind gagal menghasilkan `not-found` dengan petunjuk firewall, bukan crash atau soket bocor (Task 5).
- Sandi sentinel acak tak muncul di status, log, atau galat pada semua skenario gagal (Task 4, 6).

---

### Task 1: Tipe, penanda, dan versi RouterOS (murni)

**Files:**
- Create: `countrylock/src/router/types.ts`, `countrylock/src/router/marker.ts`, `countrylock/src/router/version.ts`, `countrylock/src/router/index.ts`
- Test: `countrylock/src/router/marker.test.ts`, `countrylock/src/router/version.test.ts`

**Interfaces:**
- Produces (`types.ts`, dipakai semua task berikut):
  - `type RouterProbeOutcome = 'unreachable' | 'auth-failed' | 'not-v7' | 'bad-response' | 'unavailable'`
  - `interface RouterFacts { version: string; board: string; identity: string | null; deviceMode: Record<string, string> | null; marker: { readable: boolean; source: string | null } }` (`marker.readable === false` = daftar skrip gagal dibaca; `readable` dengan `source === null` = objek `qc-state` tak ada; `source` = teks `source` objeknya)
  - `type RouterProbe = { ok: true; facts: RouterFacts } | { ok: false; outcome: RouterProbeOutcome }`
  - `type MarkerState = 'none' | 'unreadable' | 'out-of-sync' | 'in-sync'`
  - `interface RouterMarker { v: 1; bundle: number; routerHash: string; mode: string; at: string }`
  - `interface MndpDevice { key: string; identity: string; board: string; version: string; addresses: string[] }`
  - `interface MndpSearch { listening: boolean; devices: MndpDevice[] }`
  - `type RouterVerdictKind = 'no-bundle' | 'waiting-network' | 'checking' | 'searching' | 'found-elsewhere' | 'rest-off' | 'not-found' | 'auth-failed' | 'not-v7' | 'bad-response' | 'device-restricted' | 'unavailable' | 'ok'`
  - `interface RouterStatus { verdict: { kind: RouterVerdictKind; message: string }; router: { version: string; board: string; identity: string | null; marker: MarkerState; deviceModeKnown: boolean; flagged: boolean } | null; found: { identity: string; board: string; addresses: string[] }[]; checkedAt: number | null; busy: boolean }`
- Produces (`marker.ts`): `MARKER_SCRIPT_NAME = 'qc-state'`; `parseMarker(source: string): RouterMarker | null`; `markerState(marker: RouterFacts['marker'], bundleRouterHash: string): MarkerState`.
- Produces (`version.ts`): `routerMajor(version: string): number | null` (dari `"7.22.2 (stable)"` ambil bilangan sebelum titik pertama; tak terbaca = `null`).

- [ ] **Step 1: Tes `marker.test.ts`.** `parseMarker` menerima `'{"v":1,"bundle":3,"routerHash":"<64 a>","mode":"single","at":"2026-12-06T10:00:00.000Z"}'` dan mengembalikan objeknya; mengembalikan `null` untuk JSON rusak, `v: 2`, `routerHash` huruf besar atau 63 karakter, `bundle` pecahan/negatif, `mode` > 32 karakter, `at` bukan ISO; bidang ekstra diabaikan. `markerState({readable:true, source:null}, h)` = `'none'`; `({readable:false, source:null}, h)` = `'unreadable'`; `source` berisi teks rusak = `'unreadable'`; hash beda = `'out-of-sync'`; hash sama = `'in-sync'`; sebuah skrip yang `source`-nya kebetulan berisi kata `unreadable` tetap diperlakukan sebagai teks rusak (bukan sentinel).
- [ ] **Step 2: Tes `version.test.ts`.** `routerMajor('7.22.2 (stable)') === 7`, `'6.48.6 (long-term)' === 6`, `'7.13'` = 7, `''`/`'abc'`/`'x.1'` = `null`.
- [ ] **Step 3: Jalankan, pastikan gagal.** `bun test countrylock/src/router` → FAIL (modul belum ada).
- [ ] **Step 4: Implementasi** `types.ts` (hanya tipe, persis di atas), `marker.ts`, `version.ts`, `index.ts` (re-export; pola `countrylock/src/network/index.ts`: `export type * from './types'`). `parseMarker` memakai `JSON.parse` dalam try; tanpa dependensi.
- [ ] **Step 5: Jalankan tes** → PASS; `bunx biome check countrylock/src/router`.
- [ ] **Step 6: Komit** `feat(countrylock): tipe, penanda qc-state, dan versi RouterOS (fase 5a)`.

### Task 2: Pengurai dan pengelompok MNDP (murni)

**Files:**
- Create: `countrylock/src/router/mndp.ts`; ekspor di `index.ts`
- Test: `countrylock/src/router/mndp.test.ts`

**Interfaces:**
- Consumes: `MndpDevice` (Task 1).
- Produces: `interface MndpPacket { mac?: string; identity?: string; version?: string; platform?: string; uptimeSeconds?: number; softwareId?: string; board?: string; interfaceName?: string; ipv4?: string; truncated: boolean; unknownTypes: number[] }`; `parseMndp(packet: Uint8Array): MndpPacket` (tidak pernah melempar); `groupMndpDevices(packets: MndpPacket[]): MndpDevice[]`.

Porting (bukan impor) dari `desktop/scripts/spike/mndp.ts` fungsi `parseMndp` (header 4 byte, lalu TLV `type uint16 BE`, `len uint16 BE`; tipe 1 MAC 6 byte, 5 identity, 7 versi, 8 platform, 10 uptime uint32 **LE**, 11 softwareId, 12 board, 16 nama interface, 17 IPv4 4 byte; lainnya masuk `unknownTypes`; nilai teks dibuang `\0` ekor); ganti `Buffer` dengan `Uint8Array` + `DataView` supaya murni.

- [ ] **Step 1: Tes `mndp.test.ts` dengan paket nyata.** Fixture heks (paket dari router uji, 2026-12-06): `000000070001000664d15440099500050011436f756e747279204c6f636b202d20303300070023372e32322e322028737461626c652920323032362d30342d32322030383a30333a3537000800084d696b726f54696b000a0004fd3e0100000b00094a3646472d58525939000c00085242383530477832000e00010000100010427269646765416c6c2f65746865723500110004c0a858020012000100`. Harapan: `mac '64:d1:54:40:09:95'`, `identity 'Country Lock - 03'`, `version '7.22.2 (stable) 2026-04-22 08:03:57'`, `platform 'MikroTik'`, `uptimeSeconds 81661`, `softwareId 'J6FG-XRY9'`, `board 'RB850Gx2'`, `interfaceName 'BridgeAll/ether5'`, `ipv4 '192.168.88.2'`, `unknownTypes [18]`, `truncated false`. Tes lain: paket kosong/3 byte = `truncated true` tanpa melempar; TLV yang panjangnya melewati akhir paket = `truncated true` dengan bidang sebelumnya tetap terbaca; baris uptime LE (heks `fd3e0100` = 81661).
- [ ] **Step 2: Tes `groupMndpDevices`.** (a) tiga paket ber-`softwareId` sama dengan `ipv4` berbeda → satu `MndpDevice` dengan tiga `addresses` unik terurut; (b) dua `softwareId` berbeda → dua perangkat; (c) tanpa `softwareId` dikelompokkan menurut `identity|board`; (d) paket ber-`platform` bukan "MikroTik" atau tanpa `ipv4` dibuang; (e) `addresses` memuat `router.ip` pada paket interface kedua tetap menghasilkan satu perangkat (pembanding `router.ip` dilakukan penilai, Task 3).
- [ ] **Step 3: Jalankan** → FAIL; **Step 4: implementasi** `parseMndp` dan `groupMndpDevices` (`key` = `softwareId` atau `identity|board`); **Step 5:** PASS + Biome; **Step 6: Komit** `feat(countrylock): pengurai dan pengelompok MNDP (fase 5a)`.

### Task 3: Penilai verdict router (murni)

**Files:**
- Create: `countrylock/src/router/verdict.ts`; ekspor di `index.ts`
- Test: `countrylock/src/router/verdict.test.ts`

**Interfaces:**
- Consumes: semua tipe Task 1, `markerState`, `routerMajor`.
- Produces:
  - `REQUIRED_DEVICE_FEATURES: readonly string[] = ['fetch']`
  - `interface JudgeRouterInput { hasBundle: boolean; networkReady: boolean; pending: boolean; searching: boolean; routerIp: string; bundleRouterHash: string; probe: RouterProbe | null; search: MndpSearch | null }`
  - `judgeRouter(input: JudgeRouterInput): { kind: RouterVerdictKind; message: string; marker: MarkerState | null; found: MndpDevice[] }`

Urutan penilaian = spek §5.1 (yang pertama cocok menang): `no-bundle` → `waiting-network` → `checking` (`pending` atau `probe === null` tanpa `searching`) → `searching` → hasil probe (`ok: false`): `unreachable` dengan `search` ⇒ perangkat ber-`addresses` memuat `routerIp` = `rest-off`; ada perangkat lain = `found-elsewhere`; `search` kosong atau `listening: false` = `not-found`; `auth-failed`, `not-v7`, `bad-response`, `unavailable` langsung; `ok: true`: `routerMajor(facts.version) < 7` = `not-v7`, fitur wajib bernilai `"false"` di `deviceMode` = `device-restricted`, selain itu `ok` dengan `marker = markerState(...)`. Pesan: kalimat spek §5.1 dan §5.4 (mis. `waiting-network`: "Menunggu jaringan komputer sesuai (lihat kartu Jaringan)"; `auth-failed`: "Kredensial router ditolak atau tak punya izin. Lihat label pada perangkat."; `found-elsewhere` menyebut maksimal 3 perangkat beserta alamat dan "+N lainnya"; `not-found` menyebut kabel, daya, dan Windows Firewall untuk UDP 5678; `bad-response` menyebut "mungkin RouterOS 6 atau perangkat lain"). `deviceMode === null` atau kunci tak ada = tidak dibatasi.

- [ ] **Step 1: Tes `verdict.test.ts`.** Satu tes per verdict dan prioritasnya (mis. `networkReady: false` mengalahkan probe sukses; `pending` mengalahkan `searching`); `rest-off` bila perangkat kedua beralamat `[ '192.168.1.5', routerIp ]`; `found-elsewhere` dengan 4 perangkat memuat "+1 lainnya"; `device-restricted` bila `deviceMode.fetch === 'false'`, `ok` bila kunci `fetch` tak ada atau `deviceMode: null`; versi `"6.48.6"` pada probe sukses = `not-v7`; `ok` membawa `marker` benar untuk tiga keadaan.
- [ ] **Step 2:** FAIL → **Step 3:** implementasi (fungsi murni, tanpa efek) → **Step 4:** PASS + Biome → **Step 5: Komit** `feat(countrylock): penilai verdict router (fase 5a)`.

### Task 4: Klien REST router

**Files:**
- Create: `desktop/src/main/router/rest-client.ts`, `desktop/test-support/fake-router-rest.ts`
- Test: `desktop/src/main/router/rest-client.test.ts`

**Interfaces:**
- Consumes: `RouterProbe`, `RouterFacts` (Task 1), `isIpv4`.
- Produces: `probeRouter(options: { host: string; username: string; password: string; fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<RouterProbe>` (tidak pernah melempar; semua kegagalan menjadi `{ ok:false, outcome }`).
- Test-support: `startFakeRouterRest(handler?): Promise<{ port: number; requests: {method:string; path:string; authorization:string|undefined}[]; close(): Promise<void> }>` server `node:http` di `127.0.0.1` port acak yang menyajikan jawaban RouterOS tiruan (`system/resource` `{version:"7.22.2 (stable)", "board-name":"RB850Gx2"}`, `identity` `{name:"Country Lock - 03"}`, `device-mode` string-bool, `script` larik dengan/tanpa `qc-state`), dengan sakelar untuk 401, 403, 404, 302, 500, badan non-JSON, badan > 256 KiB, dan jawaban lambat. `probeRouter` menerima `port` lewat opsi `port?: number` (bawaan 80) untuk tes.

Logika (spek §5.2): `host` bukan IPv4 → `{ok:false, outcome:'unavailable'}` tanpa permintaan; `resource` dulu: galat jaringan/batas waktu = `unreachable`; 401/403 = `auth-failed`; 404 = `not-v7`; 3xx atau 200 non-JSON atau bentuk salah (`version`/`board-name` bukan string) atau badan > 256 KiB = `bad-response`; 5xx = `unavailable`. Lulus → `identity`, `device-mode`, `script` serentak; kegagalan sendiri-sendiri = parsial (`identity: null`, `deviceMode: null`, `marker: {readable:false, source:null}`). `marker.source` = `source` objek bernama `qc-state` (daftar disaring di kode) atau `null` bila objeknya tak ada. Judul versi/board/identitas dipotong 100 karakter.

- [ ] **Step 1: Tes** (vitest, server HTTP palsu): sukses penuh (fakta benar, empat `GET`, header `Authorization` = `Basic ` + base64 `admin:rahasia`); sandi kosong mengirim `admin:`; 401 dan 403 = `auth-failed`; 404 = `not-v7`; 302 **tidak diikuti** (`requests` tak memuat permintaan kedua) dan = `bad-response`; badan `<html>` = `bad-response`; badan 300 KiB = `bad-response`; 500 = `unavailable`; port tertutup = `unreachable`; jawaban lambat melewati `timeoutMs` = `unreachable`; `host` `'abc'` = `unavailable` tanpa permintaan; `script` gagal 403 → `ok` dengan `marker.readable false`; `identity` 500 → `identity null`; objek `qc-state` ada → `marker.source` berisi `source`-nya, tidak ada → `readable true, source null`; **sentinel**: sandi acak panjang tak muncul di `JSON.stringify(hasil)` pada semua skenario di atas.
- [ ] **Step 2:** FAIL → **Step 3:** implementasi (`fetch` global, `redirect:'manual'`, `cache:'no-store'`, `AbortSignal.timeout`, baca badan bertahap dengan batas 256 KiB) → **Step 4:** PASS, `bun run --cwd desktop typecheck`, Biome → **Step 5: Komit** `feat(desktop): klien REST router hanya-baca (fase 5a)`.

### Task 5: Pendengar MNDP

**Files:**
- Create: `desktop/src/main/router/mndp-listener.ts`
- Test: `desktop/src/main/router/mndp-listener.test.ts`

**Interfaces:**
- Consumes: `parseMndp`, `groupMndpDevices`, `MndpSearch` (Task 1-2).
- Produces: `listenMndp(options: { seconds: number; signal?: AbortSignal; port?: number; bind?: string }): Promise<MndpSearch>` (tidak pernah melempar; `port` bawaan 5678, `bind` bawaan `0.0.0.0`; `listening: false` bila bind gagal).

- [ ] **Step 1: Tes** (vitest, soket UDP nyata di loopback, port acak untuk `bind`): paket nyata (heks fixture Task 2) dikirim ke port → `devices` berisi satu perangkat beralamat `192.168.88.2`; jendela habis tanpa paket → `{listening:true, devices:[]}`; `signal.abort()` menutup lebih awal dan mengembalikan hasil sejauh itu; bind gagal (port sedang dipegang soket lain dengan `reuseAddr:false`) → `listening:false`; soket **tertutup** pada ketiga jalur (verifikasi dengan membuka ulang bind pada port yang sama sesudahnya); maksimal 200 paket (kelebihan dibuang).
- [ ] **Step 2:** FAIL → **Step 3:** implementasi: `createSocket({type:'udp4', reuseAddr:true})`, `try/finally` menutup soket, pengatur waktu dibersihkan saat abort → **Step 4:** PASS + Biome → **Step 5: Komit** `feat(desktop): pendengar MNDP (fase 5a)`.

### Task 6: Layanan router

**Files:**
- Create: `desktop/src/main/router/service.ts`
- Test: `desktop/src/main/router/service.test.ts`

**Interfaces:**
- Consumes: `judgeRouter`, tipe (Task 1-3), `probeRouter` (Task 4), `listenMndp` (Task 5).
- Produces:
  ```ts
  export interface RouterServiceDeps {
    probe: typeof probeRouter;
    listen: typeof listenMndp;
    /** null = tak ada bundel aktif. */
    bundle: () => { routerIp: string; username: string; password: string; routerHash: string } | null;
    /** true bila verdict jaringan ok atau unavailable yang dipintas. */
    networkReady: () => boolean;
    /** true saat inject tunggal atau Multi berjalan. */
    injecting: () => boolean;
    windowVisible: () => boolean;
    now: () => number;
    periodMs?: number;   // 60_000
    searchSeconds?: number; // 65
  }
  export interface RouterService {
    status(): RouterStatus;
    check(): Promise<RouterStatus>;      // pemicu manual/halaman: diabaikan bila sibuk
    bundleChanged(): void;               // membatalkan yang berjalan
    networkChanged(): void;              // membatalkan yang berjalan dan memeriksa bila siap
    onChange(cb: (s: RouterStatus) => void): () => void;
    start(): void; stop(): void;
  }
  export function createRouterService(deps: RouterServiceDeps): RouterService
  ```

Perilaku (spek §5.2): satu pemeriksaan sekaligus (`AbortController` per pemeriksaan); `check()` saat sibuk mengembalikan status tanpa memulai yang baru; `bundleChanged()`/`networkChanged()` membatalkan (termasuk pendengar MNDP) lalu memeriksa ulang bila `networkReady()`; `periodic` memanggil pemeriksaan hanya bila `bundle() !== null`, `networkReady()`, `windowVisible()`, `!injecting()` dan **tidak sibuk**; timer berkala dijadwalkan ulang `periodMs` sesudah pemeriksaan **selesai** (bukan `setInterval`); hasil pemeriksaan yang masukannya berubah selama berjalan (token pembatalan) dibuang; `probe` `unreachable` → status `searching` (diumumkan), `listen`, lalu `judgeRouter` dengan `search`; hasil lain langsung dinilai; `emit` hanya bila status (tanpa `checkedAt`) berubah; pendengar yang melempar tak mengganggu; sandi dibaca dari `bundle()` tiap pemeriksaan dan tidak disimpan; `routerIp` yang bukan IPv4 sah (`isIpv4`) dinilai `unavailable` **oleh layanan sebelum memanggil `probe`**.

- [ ] **Step 1: Tes** (vitest, `probe`/`listen` palsu terkendali, jam terkendali): verdict awal `checking` bila ada bundel dan jaringan siap, `waiting-network` bila tidak, `no-bundle` tanpa bundel; sukses → `ok` dengan fakta dan `marker`; `unreachable` → `searching` lalu `found-elsewhere`/`rest-off`/`not-found` sesuai hasil `listen`; `check()` saat sibuk **tidak** memanggil `probe` kedua; `bundleChanged()` saat `searching` membatalkan (`signal` pendengar teraborsi), hasil lama dibuang, pemeriksaan baru berjalan; `networkChanged()` dari tidak siap menjadi siap memicu pemeriksaan; berkala tidak berjalan saat `injecting()`, jendela tak terlihat, atau jaringan tak siap, dan jadwal berikutnya dihitung sejak pemeriksaan selesai (maju jam: tidak ada pemeriksaan kedua sebelum `periodMs`); `bundle().routerIp = ''` → `unavailable` tanpa memanggil `probe`; **sentinel**: sandi acak tak ada di `JSON.stringify(status())`, di argumen log, maupun di galat yang dilempar `probe`; `stop()` membatalkan dan menghentikan timer, `start()` sesudah `stop()` tak menyalakannya.
- [ ] **Step 2:** FAIL → **Step 3:** implementasi → **Step 4:** PASS, typecheck, Biome → **Step 5: Komit** `feat(desktop): layanan router dengan pencarian MNDP (fase 5a)`.

### Task 7: Jembatan v15 dan sambungan proses utama

**Files:**
- Modify: `countrylock/src/bridge-channels.ts` (`BRIDGE_VERSION` 15; `ROUTER_BRIDGE_VERSION = 15`, `ROUTER_CHANGE_EVENT = 'qc:router:changed'`, `routerStatus: 'qc:router:status'`, `routerCheck: 'qc:router:check'`), `countrylock/src/bridge-contract.ts` (tipe `QcBridge.router: { status(); check(); onChange(listener) }`, ekspor tipe `RouterStatus` dan turunan dari `./router/types`, `BRIDGE_ARGS.routerStatus: z.tuple([])`, `routerCheck: z.tuple([])`), `desktop/src/main/ipc.ts` (dua handler + `deps.router: Pick<RouterService,'status'|'check'>`), `desktop/src/preload/index.ts`, `desktop/src/main/index.ts` (buat `createRouterService`, sambungkan: `bundle: () => clBundles.peek()` → `{routerIp, username, password, routerHash}`; `networkReady: () => { const s = networkService.status(); return s.verdict.kind === 'ok' || s.bypassed; }`; `injecting: () => multiHost.isInjecting() || ipcHandle?.isSingleInjecting()`; `windowVisible: () => mainWindow?.isVisible() && !mainWindow.isMinimized()`; panggil `router.bundleChanged()` di tempat `network?.bundleChanged()`; `networkService.onChange` memanggil `router.networkChanged()`; `onChange` router → `webContents.send(ROUTER_CHANGE_EVENT, status)`; `start()` sesudah `networkService.start()`, `stop()` di jalur keluar), `web/src/modules/countrylock/fake-bridge.ts` (`router` palsu + `routerCalls`, `routerState`, `emitRouter`).
- Test: `countrylock/src/bridge-contract.test.ts` (tambah), `desktop/src/main/router/wiring.test.ts` (pola `network/wiring.test.ts`).

**Interfaces:**
- Consumes: `RouterService` (Task 6), `RouterStatus` (Task 1).
- Produces: `QcBridge.router`, `ROUTER_BRIDGE_VERSION`, `ROUTER_CHANGE_EVENT` untuk Task 8.

- [ ] **Step 1: Tes kontrak.** `BRIDGE_VERSION` 15, `ROUTER_BRIDGE_VERSION` 15, `UI_MIN_BRIDGE_VERSION` tetap 12 (tes yang sudah ada tentang `BRIDGE_VERSION` disesuaikan), `routerStatus`/`routerCheck` ada di `BRIDGE_CHANNELS`, `BRIDGE_ARGS.routerStatus.parse([])` lulus dan argumen tambahan ditolak. **Tes `wiring.test.ts`** (membaca sumber `index.ts` seperti pola jaringan): `createRouterService` dibuat, `router.bundleChanged()` dipanggil bersama `network?.bundleChanged()`, `networkService.onChange` memanggil `router.networkChanged()`, `start()` dan `stop()` terpasang, `ROUTER_CHANGE_EVENT` dikirim ke renderer.
- [ ] **Step 2:** `bun test countrylock/src/bridge-contract.test.ts` dan vitest desktop terkait → FAIL.
- [ ] **Step 3: Implementasi** menurut daftar berkas di atas; handler IPC memvalidasi argumen dengan `parseArgs(BRIDGE_ARGS.routerStatus, args)` (pola `networkStatus`); preload meneruskan hanya `RouterStatus` ke listener (objek `event` Electron tidak bocor).
- [ ] **Step 4:** PASS (`countrylock`, `desktop`), `bun run --cwd desktop typecheck`, Biome → **Step 5: Komit** `feat(desktop): jembatan v15 bridge.router dan sambungan layanan router (fase 5a)`.

### Task 8: Kartu Router di web

**Files:**
- Create: `web/src/modules/countrylock/use-router.ts`, `web/src/modules/countrylock/components/router-card.tsx`
- Modify: `web/src/modules/countrylock/components/country-lock-page.tsx` (render `<RouterCard router={router} />` tepat di bawah `<NetworkCard ... />`, hook `useRouter(bridge)` di samping `useNetwork`)
- Test: `web/src/modules/countrylock/use-router.test.tsx`, `web/src/modules/countrylock/components/router-card.test.tsx`

**Interfaces:**
- Consumes: `QcBridge.router`, `ROUTER_BRIDGE_VERSION`, `RouterStatus` (Task 1, 7), `fake-bridge` (Task 7).
- Produces: `supportsRouter(bridge): bridge is QcBridge`; `useRouter(bridge): { supported: boolean; status: RouterStatus | null; check(): Promise<void> }` (pola `use-network.ts`: status awal, langganan `onChange`, penghitung `fresh`, `check()` saat dibuka dan saat jendela fokus); `RouterCard({ router }: { router: UseRouter })`.

Kartu (spek §5.4): tidak render bila `!supported` atau status `null` atau verdict `no-bundle`; baris status dengan `Alert` berwarna (`ok` → `success`; `searching`/`checking`/`waiting-network` → `info`; `found-elsewhere`/`rest-off`/`not-found`/`auth-failed`/`not-v7`/`bad-response`/`device-restricted`/`unavailable` → `warning`, teks selalu ada), rincian saat `ok` (versi, board, identitas, label penanda: "belum ada (router baru)" / "tidak terbaca" / "tidak sama dengan bundel ini" / "sama dengan bundel ini", peringatan `flagged`, catatan "device-mode tidak terbaca" bila `deviceModeKnown` false), daftar perangkat `found` saat `found-elsewhere`, tombol "Periksa lagi" dinonaktifkan saat `busy`. Jenis verdict tak dikenal = pesan "Status router belum dikenali aplikasi. Tekan Periksa lagi, atau perbarui aplikasi." (pola `network-card.tsx`). Komponen UI dari `@/components/ui/*` yang sama dengan `network-card.tsx`; tanpa `<select>`.

- [ ] **Step 1: Tes `use-router.test.tsx`** (pola `use-network.test.tsx`): jembatan lama (`version` 14, tanpa `router`) → `supported false` dan tak memanggil apa pun; status awal dan pembaruan dari `emitRouter`; pengumuman lebih baru tak ditimpa `status()` awal; `check()` dipanggil saat dibuka dan saat `focus`.
- [ ] **Step 2: Tes `router-card.test.tsx`**: satu kasus per verdict (teks pesan tampil; peringatan berwarna tidak hanya warna), `ok` merinci versi/board/identitas/penanda, `found-elsewhere` mendaftar perangkat, tombol nonaktif saat `busy` dan memanggil `check`, jenis tak dikenal menampilkan pesan umum, tak render bila `no-bundle`.
- [ ] **Step 3:** `cd web && bunx vitest run src/modules/countrylock` → FAIL.
- [ ] **Step 4: Implementasi** hook, kartu, dan penyambungan di halaman.
- [ ] **Step 5:** PASS (seluruh `src/modules/countrylock`), `bun run --cwd web typecheck` (atau `bunx tsc --noEmit -p web`), Biome → **Step 6: Komit** `feat(web): kartu Router di halaman Country Lock (fase 5a)`.

### Task 9: Dokumen, kit spike, dan changelog

**Files:**
- Modify: `docs/e2e-checklist-desktop.md` (bagian N baru), `CLAUDE.md` (satu butir "Klien router Country Lock (fase 5a)" setelah butir jaringan), `desktop/vitest.config.ts` (kecualikan `scripts/spike/**` dari proses `test` bawaan, bila durasinya > 15 detik atau memakai soket UDP; catat perintah `bunx vitest run scripts/spike`)
- Create: `desktop/changelog.d/20261206-klien-router-fase-5a.md`, `server/changelog.d/20261206-klien-router-fase-5a.md`
- Add ke git: `desktop/scripts/spike/` (kit spike fase 4, sudah lulus 58 tes; satu-satunya berkas yang masih untracked saat Task 9 dimulai, spek dan catatan M15 sudah di-commit lebih dulu)

**Interfaces:** tidak ada (dokumen).

- [ ] **Step 1: Checklist bagian N** (router uji RB850Gx2; kolom hasil kosong untuk pemilik): N1 terhubung (versi, board, identitas, penanda "belum ada"); N2 sandi salah → "Kredensial router ditolak"; N3 kabel dicabut → "Menunggu jaringan komputer"; N4 `www` dimatikan di router → `rest-off` setelah ±65 dtk; N5 router di IP lain → `found-elsewhere` menyebut alamatnya; N6 router mati → `not-found` dan pesan firewall; N7 aplikasi kemas: dialog Windows Firewall muncul pada pencarian pertama, dan MNDP tetap terdengar setelah dizinkan (Private); N8 inject berjalan: kartu tidak memeriksa otomatis; N9 jendela disembunyikan ke tray: tidak ada pemeriksaan/soket; N10 sandi tak tampil di mana pun (Network panel DevTools tidak ada, log proses utama bersih).
- [ ] **Step 2: CLAUDE.md** satu butir ringkas: lokasi modul (`countrylock/src/router/`, `desktop/src/main/router/`), jembatan v15, aturan 5a (tanpa gerbang, hanya-baca), penanda `qc-state`, keputusan 38-41; perbarui juga kalimat "potret/versi jembatan" bila ada angka `BRIDGE_VERSION` 14 di CLAUDE.md.
- [ ] **Step 3: Fragmen changelog** (dua berkas, isi satu baris: `feat(country-lock): kartu Router: periksa versi, kredensial, dan penanda router jump lewat REST (hanya baca)`), lalu `bun run changelog validate desktop` dan `bun run changelog validate server`; pastikan berkasnya muncul sebagai berkas baru di `git status`.
- [ ] **Step 4: Verifikasi akhir**: `bun run --cwd desktop test`, `bun test countrylock`, `cd web && bunx vitest run src/modules/countrylock`, `bun run check` bila tunnel hidup; `git status` hanya memuat berkas yang disengaja (jangan `git add -A`: folder `D:\Project\qc-backup` ada di luar repo, tetapi pastikan tak ada hasil spike di dalam repo).
- [ ] **Step 5: Komit** `docs(countrylock): checklist N, butir CLAUDE.md, dan kit spike fase 4` (dan komit terpisah `chore(changelog): fragmen fase 5a`).
