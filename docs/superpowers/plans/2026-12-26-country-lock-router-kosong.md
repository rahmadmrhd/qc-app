# Setup Router Jump Kosong (IPv6, cadangan MAC-Telnet) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Router jump tanpa konfigurasi dan tanpa alamat IP dapat disiapkan dari dialog setup yang ada sampai terbaca di alamat bundel.

**Architecture:** MNDP menemukan router kosong. Satu script satu baris (bridge, alamat, port) dikirim lewat REST di IPv6 link-local, atau lewat MAC-Telnet bila IPv6 mati. Sesudah router punya IPv4, alur `createSetupService` yang ada melanjutkan. Logika murni di `countrylock/`, I/O di `desktop/src/main/router/`.

**Tech Stack:** TypeScript, Electron (Node 24: `node:dgram`, `node:http`, `node:crypto`, `BigInt`), `bun test` (countrylock), Vitest (desktop dan web). Tanpa dependensi baru.

**Spec:** `docs/superpowers/specs/2026-12-26-country-lock-router-kosong-design.md`

## Global Constraints

- **Lisensi.** EC-SRP5 dan MAC-Telnet ditulis hanya dari spek §5.6 dan `https://github.com/MarginResearch/mikrotik_authentication` (Apache-2.0; `src/elliptic_curves.py`, `src/mactelnet.py`, `src/encryption.py`), dengan atribusi. **Dilarang membaca** `D:\Project\qc-backup\mactelnet-spike-*`, folder `mt` dan `mt-ref` di scratchpad sesi mana pun, dan `haakonnessjoen/MAC-Telnet` (GPL). Brief setiap implementer harus memuat larangan ini.
- Repo PUBLIK: tak ada sandi, nomor seri, atau MAC router nyata di kode, fixture, atau dokumen.
- Sandi label dan sandi bundel tak pernah masuk hasil, log, atau pesan galat.
- `BRIDGE_VERSION` = 24; `UI_MIN_BRIDGE_VERSION` tetap 12.
- Tanpa kanal jembatan baru.
- Tak ada konfigurasi ditulis sebelum device-mode `advanced` (`setupDeviceModeOf` = `ready`).
- Teks UI Bahasa Indonesia santai. Commit semantik per task.
- Review di akhir putaran saja: dua reviewer paralel plus `security-audit` atas diff (CLAUDE.md pengguna).

## Review Focus

1. Satu router kosong terdengar beberapa kali atau dari beberapa MAC: harus dihitung satu router, kecuali IPv6 link-local-nya berbeda (keputusan pemilik 2026-12-27, spek §5.1) (Task 1).
2. Router setengah jadi yang sudah punya `router.ip`: harus tetap ditemukan dan dilanjutkan, bukan "tak terjangkau" (Task 1, Task 7).
3. Sandi label bersimbol atau non-ASCII: login MAC-Telnet harus tetap benar (Task 2).
4. Adapter Ethernet belum terpilih atau tanpa IPv4: alasan jelas, bukan crash atau kirim ke jaringan lain (Task 7).
5. Paket MAC-Telnet hilang atau berulang: perintah tak terkirim dua kali, soket tertutup (Task 4).

---

### Task 1: Aturan murni (penemuan, syarat kosong, script)

**Files:**
- Modify: `countrylock/src/router/mndp.ts`, `countrylock/src/router/setup-plan.ts`, `countrylock/src/router/index.ts`
- Create: `countrylock/src/router/blank.ts`
- Test: `mndp.test.ts`, `setup-plan.test.ts`, `blank.test.ts` (semua di `countrylock/src/router/`)

**Interfaces:**
- Produces:
```ts
// mndp.ts: MndpPacket.ipv6?: string  (TLV 15, 16 byte; hanya fe80::/10; bentuk `fe80::…` huruf kecil)
export interface BlankCandidate { key: string; mac: string; board: string; version: string; port: string | null; ipv6: string | null }
export function blankCandidates(packets: MndpPacket[], routerIp: string): BlankCandidate[]
// setup-plan.ts
export interface SetupGoal { ip; address; bridge; password; factoryEligible: boolean }
// blank.ts
export interface BlankFacts {
  version: string; board: string; serial: string; deviceMode: Record<string, string> | null;
  /** Objek non-dinamis. */
  counts: Record<BlankObject, number>;
  bridgeName: string | null;              // nama bridge pertama
  address: { address: string; interface: string } | null; // alamat IPv4 pertama
  userName: string | null;                // user pertama
}
export type BlankObject = 'bridge'|'vlan'|'address'|'route'|'dhcpServer'|'dhcpClient'|'dhcpNetwork'|'pool'|'filter'|'nat'|'pppSecret'|'script'|'scheduler'|'user';
export function isBlank(facts: BlankFacts, goal: SetupGoal): boolean
export function blankSetupScript(goal: SetupGoal, computerPort: string): string | null
export function blankFactsCommand(): string
export function parseBlankFacts(output: string): BlankFacts | null
export function terminalExecute(script: string): string   // `/execute script="…"`
```

- [ ] **Step 1: Tulis tes**

`blankCandidates`:
- paket `platform: 'MikroTik'` tanpa `ipv4` masuk; `port` = TLV 16; platform lain tidak.
- paket dengan `ipv4 === routerIp` masuk (setengah jadi); `ipv4` lain tidak.
- dua paket ber-`softwareId` sama dengan MAC berbeda = satu kandidat, kecuali dua IPv6 berbeda (keputusan 2026-12-27). Tanpa `softwareId`, kunci = MAC.

`setupGoalOf`:
- bundel `10.0.0.2/24` dengan komputer `10.0.0.1` sekarang sah, `factoryEligible: false`.
- bundel `192.168.88.2/24`: `factoryEligible: true`.
- akun bukan `admin`, komputer beda subnet dari `router.ip`, bridge di luar profil: tetap `null`. Tes lama yang mengharap `null` hanya karena segmen diubah.

`isBlank`:
- semua `counts` 0 kecuali `user: 1`, `userName: 'admin'`, `serial` terisi, versi `7.x` = `true`.
- tiap `BlankObject` selain `user` bernilai 1 (satu kasus per objek) = `false`; `user: 2` = `false`; versi `6.x` = `false`; `serial: ''` = `false`.
- sisa setup sendiri: `bridge: 1` dan `bridgeName === goal.bridge`, dengan `address: 0`, atau `address: 1` berisi `{ address: goal.address, interface: goal.bridge }` = `true`. Nama atau alamat lain = `false`.

`blankSetupScript`:
- satu baris; memuat bridge `goal.bridge`, `goal.address`, dan port komputer di perintah **terakhir**.
- tiap tambah diawali pemeriksaan `[:len [... find ...]] = 0`; penambahan port lain di dalam `:do { … } on-error={}`.
- `computerPort` atau `goal.bridge` yang tak lolos `^[a-zA-Z0-9-]{1,32}$`, atau `address` bukan `IPv4/prefix`, = `null`.

`terminalExecute`: `\` menjadi `\\`, `"` menjadi `\"`, `$` menjadi `\$`; hasil satu baris.

`blankFactsCommand` dan `parseBlankFacts`:
- perintah **tidak** memuat literal `QC|` (disusun dari potongan), supaya gema terminal tak terurai.
- `parseBlankFacts` hanya menerima baris yang **diawali** `QC|`, berakhiran `|END`, dengan jumlah bidang persis; baris gema, baris terpotong, angka bukan bilangan bulat, atau bidang kurang = `null`.
- contoh baris sah menghasilkan `BlankFacts` yang sama persis (assert objek utuh).

Perintah menghitung `:len [... find where !dynamic]` untuk `route` (`static`), `address`, `filter`, `nat`.

- [ ] **Step 2: `bun run --cwd countrylock test src/router`** — Expected: FAIL (fungsi belum ada)
- [ ] **Step 3: Implementasi** sesuai signature di atas; `sanitizeMndpText` dipakai untuk teks dari router.
- [ ] **Step 4: `bun run --cwd countrylock test src/router && bun run --cwd countrylock typecheck`** — Expected: PASS
- [ ] **Step 5: Commit** `feat(countrylock): penemuan, syarat, dan script router kosong`

---

### Task 2: Paket MAC-Telnet dan EC-SRP5 (murni)

**Files:**
- Create: `countrylock/src/router/mactelnet/{packet.ts,srp.ts,NOTICE,srp.test.ts,packet.test.ts,vectors.json}`

**Interfaces:**
- Produces:
```ts
// srp.ts
export interface SrpKeys { priv: bigint; pub: Uint8Array /* 33 */ }
export function srpKeys(random: Uint8Array /* 32 */): SrpKeys
export function srpProof(keys: SrpKeys, serverKey: Uint8Array /* 33 */, salt: Uint8Array /* 16 */, user: string, password: string): Uint8Array /* 32 */
// packet.ts
export const enum PacketType { Start = 0, Data = 1, Ack = 2, End = 255 }
export const enum ControlType { BeginAuth = 0, Salt = 1, Password = 2, Username = 3, TermType = 4, Width = 5, Height = 6, EndAuth = 9 }
export function encodePacket(p: { type: PacketType; srcMac: Uint8Array; dstMac: Uint8Array; sessionKey: number; counter: number; payload?: Uint8Array }): Uint8Array
export function decodePacket(bytes: Uint8Array, expect: { srcMac: Uint8Array; dstMac: Uint8Array; sessionKey: number }): { type: PacketType; counter: number; payload: Uint8Array } | null   // arah server ke klien
export function control(type: ControlType, data?: Uint8Array): Uint8Array
export function splitPayload(payload: Uint8Array): { controls: { type: number; data: Uint8Array }[]; text: Uint8Array }
```

- [ ] **Step 1: Buat vektor dari rujukan Apache.** Unduh `src/elliptic_curves.py` dan `src/encryption.py` ke folder baru di scratchpad, pasang `ecdsa` di venv di sana, jalankan skrip vektor dari folder **lain** dengan `python -I`. Tiga kasus: sandi kosong, sandi ASCII, sandi `p@ss wörd#1`. Kunci privat, kunci server, dan salt tetap. Simpan masukan dan keluaran di `vectors.json`. Bila Python atau `ecdsa` tak bisa dipakai: berhenti dan laporkan.
- [ ] **Step 2: Tulis tes**
  - `srpKeys` dan `srpProof` sama persis dengan tiap vektor.
  - nama user pada validator adalah nama polos (`admin`), **tanpa** akhiran `+cte…` yang dikirim di kontrol `Username`.
  - `srpProof` melempar bila kunci server bukan titik kurva.
  - `encodePacket`: header 22 byte persis seperti spek §5.6 (assert heksadesimal satu contoh).
  - `decodePacket`: MAC atau kunci sesi beda, atau panjang < 18 = `null`.
  - `splitPayload`: dua kontrol beruntun lalu teks; panjang kontrol melebihi paket = berhenti tanpa melempar.
- [ ] **Step 3: `bun run --cwd countrylock test src/router/mactelnet`** — Expected: FAIL
- [ ] **Step 4: Implementasi.** `NOTICE` memuat sumber, lisensi Apache-2.0, dan bahwa kode ini terjemahan TypeScript; kepala `srp.ts` merujuknya.
- [ ] **Step 5: Tes dan typecheck** — Expected: PASS. **Commit** `feat(countrylock): paket MAC-Telnet dan EC-SRP5`

---

### Task 3: Transport REST link-local

**Files:**
- Create: `desktop/src/main/router/link-local-fetch.ts`, `link-local-fetch.test.ts`
- Modify: `desktop/src/main/router/rest-client.ts` (`probeRouter`, `resolveWriteCtx`)

**Interfaces:**
- Produces:
```ts
export const LINK_LOCAL_HOST: RegExp            // fe80::/10 + `%<angka>`
export const linkLocalFetch: typeof fetch        // menerima `http://[<host>%<ifIndex>]:<port><path>`
```
- `ProbeRouterOptions.host` menerima IPv4 atau link-local ber-zone. `fetchImpl` bawaan untuk link-local = `linkLocalFetch`.

- [ ] **Step 1: Tulis tes** (server `node:http` di `::1`, parser URL diuji terpisah)
  - URL diurai dengan regex, bukan `new URL` (menolak `%`).
  - pengalihan 302 tidak diikuti; status 204 = `Response` berbadan `null`; `AbortSignal` memutus permintaan; badan > 256 KiB ditolak lewat jalur `readLimited` yang ada.
  - `probeRouter` dengan `fe80::1` tanpa zone, `2001:db8::1%3`, atau `fe80::1%eth0` = `{ ok: false, detail: 'bad-address' }` tanpa memanggil `fetch`.
  - `probeRouter` dengan `fe80::1%15` memanggil `fetchImpl` dengan `http://[fe80::1%15]:80/rest/system/resource`.
- [ ] **Step 2: `bun run --cwd desktop test src/main/router/link-local-fetch.test.ts`** — FAIL
- [ ] **Step 3: Implementasi** dengan `node:http.request({ host, port, path, method, headers, signal })`, `Readable.toWeb` untuk badan.
- [ ] **Step 4: Tes berkas baru, `rest-client.test.ts`, dan `bun run --cwd desktop typecheck`** — PASS
- [ ] **Step 5: Commit** `feat(desktop): REST router lewat IPv6 link-local`

---

### Task 4: Klien MAC-Telnet

**Files:**
- Create: `desktop/src/main/router/mactelnet-client.ts`, `mactelnet-client.test.ts`, `desktop/test-support/fake-mactelnet.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces:
```ts
export interface MacTelnetRequest {
  bindAddress: string; srcMac: string; dstMac: string; user: string; password: string;
  command: string;
  /** Baris hasil yang ditunggu; tanpa ini sukses = perintah di-ACK. */
  expect?: (output: string) => boolean;
  timeoutMs?: number;                              // bawaan 20000, total
  target?: { address: string; port: number };      // bawaan 255.255.255.255:20561
}
export type MacTelnetResult =
  | { ok: true; output: string }
  | { ok: false; outcome: 'unreachable' | 'auth-failed' | 'bad-response' };
export function runMacTelnet(request: MacTelnetRequest): Promise<MacTelnetResult>
```

- [ ] **Step 1: Tulis server palsu** di `127.0.0.1` memakai `packet.ts` dan sisi server EC-SRP5 (rujukan `src/winbox_server.py`; hanya untuk tes). Opsi: `password`, `echo`, `license`, `changePassword`, `drop` (paket ke-n hilang), `duplicate`, `silentAfterLogin`.
- [ ] **Step 2: Tulis tes**
  - login benar, perintah diterima server tepat **sekali**, `output` memuat baris jawaban.
  - gema aktif: `expect` berbasis `parseBlankFacts` tidak terpenuhi oleh gema saja.
  - sandi salah: server mengirim `EndAuth` **lalu** teks `Login failed` dan `End` = `auth-failed`; tak ada perintah terkirim.
  - pertanyaan lisensi (`[Y/n]:`) dijawab `n`; permintaan ganti sandi (`new password>`) dijawab `\x03`; perintah baru dikirim sesudah prompt `] > `.
  - paket hilang = dikirim ulang dengan penghitung sama; paket ganda = tak diproses dua kali.
  - server diam = `unreachable` dalam `timeoutMs`; soket tertutup di semua jalur.
  - hasil gagal tidak memuat teks router maupun sandi (`JSON.stringify(result)`).
- [ ] **Step 3: `bun run --cwd desktop test src/main/router/mactelnet-client.test.ts`** — FAIL
- [ ] **Step 4: Implementasi.** Urutan dan format di spek §5.6; akhiran user `+cte4098w512h`; kirim ulang maks. 8 kali; keluaran dibersihkan dari escape ANSI, dibatasi 64 KiB.
- [ ] **Step 5: Tes dan typecheck** — PASS. **Commit** `feat(desktop): klien MAC-Telnet minimum`

---

### Task 5: GERBANG uji router nyata (sesi utama, bukan subagent)

**Files:** skrip sementara di scratchpad (tak dikomit); Modify: spek §3.

- [ ] **Step 1: Minta persetujuan eksplisit pemilik** untuk me-reset router jump (`no-defaults`). Tanpa jawaban "ya", berhenti.
- [ ] **Step 2: Cadangkan** (`backup` dan `export`), unduh ke `D:\Project\qc-backup\`, catat keadaan device-mode dan sandi.
- [ ] **Step 3: Jalur MAC-Telnet:** dengan modul Task 1, 2, 4, baca `blankFactsCommand`, kirim `terminalExecute(blankSetupScript(...))`. Expected: router menjawab REST di `router.ip` dengan nomor seri sama.
- [ ] **Step 4: Reset lagi, jalur IPv6:** `POST /rest/execute` dengan script yang sama lewat Task 3. Expected sama.
- [ ] **Step 5: Catat** nilai TLV 16 sebelum dan sesudah port masuk bridge, dan apakah job selesai walau sesi terputus.
- [ ] **Step 6: Pulihkan router** dari cadangan; pastikan ekspor sama.
- [ ] **Step 7: Perbarui spek §3** (tanpa MAC/serial), commit `docs(countrylock): hasil uji script router kosong`.

**Hard stop:** salah satu jalur gagal = tanyakan pemilik sebelum Task 6 (spek §7).

---

### Task 6: Penemuan MNDP dan data adapter

**Files:**
- Modify: `desktop/src/main/router/mndp-listener.ts` (+ test), `desktop/src/main/network/service.ts` (+ test)

**Interfaces:**
- Produces:
```ts
export function discoverBlank(options: { bindAddress: string; routerIp: string; seconds?: number; port?: number; signal?: AbortSignal }): Promise<BlankCandidate[]>
// NetworkService
adapter(): { mac: string; index: number; ip: string } | null
```

- [ ] **Step 1: Tulis tes**
  - `discoverBlank` mengirim 4 byte nol (siaran) begitu soket terikat, mendengar bawaan 6 detik, menerima paket tanpa TLV IPv4, dan mengembalikan `blankCandidates`. Paket ber-`ipv4` yang beda dari alamat pengirim tetap dibuang.
  - `listenMndp` (kartu Router) perilakunya tak berubah: tes lama tetap hijau.
  - `adapter()`: adapter terpilih (`pickAdapter`) berstatus `up` dengan IPv4; `ip` = `computerIp` bundel bila ada, selain itu alamat `preferred` pertama. Belum ada snapshot, perlu memilih, putus, atau tanpa IPv4 = `null`.
- [ ] **Step 2: Jalankan kedua berkas tes** — FAIL
- [ ] **Step 3: Implementasi.** Soket penemuan diikat ke `bindAddress`.
- [ ] **Step 4: Tes dan typecheck** — PASS. **Commit** `feat(desktop): temukan router kosong lewat MNDP`

---

### Task 7: Jalur kosong di layanan setup

**Files:**
- Create: `desktop/src/main/router/blank-setup.ts`, `blank-setup.test.ts`
- Modify: `setup-service.ts` (+ test), `desktop/src/main/index.ts`, `countrylock/src/router/setup-plan.ts` (jenis hasil), `desktop/test-support/fake-router-rest.ts` (koleksi tambahan dan `/rest/execute`)

**Interfaces:**
- Consumes: Task 1, 3, 4, 6.
- Produces:
```ts
export type RouterSetupInspection =
  | { ok: true; board: string; version: string; serial: string; deviceMode: SetupDeviceMode;
      kind: 'factory' | 'blank'; via?: 'ipv6' | 'mactelnet'; port?: string }
  | { ok: false; reason: RouterSetupFailure };
// RouterSetupFailure + 'not-blank' | 'many-blank' | 'no-adapter' | 'mactelnet-failed'
export interface SetupServiceDeps {
  blank?: {
    adapter(): { mac: string; index: number; ip: string } | null;
    discover(bindAddress: string, routerIp: string): Promise<BlankCandidate[]>;
    macTelnet: typeof runMacTelnet;
  };
}
```

- [ ] **Step 1: Tulis tes**
  - jalur kosong dicoba **hanya** bila kedua probe IPv4 `unreachable`; `auth-failed` dan `address-in-use` tak memanggil `discover`.
  - `factoryEligible: false` dan router pabrik menjawab di `192.168.88.1` = `unsupported-bundle`, tanpa tulisan.
  - 0 kandidat = `unreachable`; 2 = `many-blank`; `adapter()` null = `no-adapter`; `port` null atau tak aman = `not-blank` tanpa tulisan.
  - kandidat ber-IPv6 dan REST menjawab = `via: 'ipv6'`; REST `unreachable` atau tanpa IPv6 = `via: 'mactelnet'`; REST `auth-failed` = `auth-failed` (tanpa MAC-Telnet).
  - baca REST: daftar apa pun tak terbaca = `unreachable`; panjang daftar **mentah** dipakai (entri ber-`.id` tak sah tetap dihitung), entri `dynamic` dikecualikan.
  - konfigurasi asing = `not-blank`, nol tulisan di kedua jalur.
  - `run`: penemuan diulang; serial beda = `other-router`; device-mode belum `ready` = `device-mode`; script terkirim sekali; jawaban hilang lalu router menjawab di `router.ip` = lanjut; tak menjawab = `moved-unreachable`; sandi diganti terakhir.
  - dipotong sesudah bridge atau alamat dibuat, `run` ulang selesai (lewat jalur kosong atau jalur IPv4).
  - `enableAdvanced` jalur kosong memakai penjaga `device-mode-pending`/`device-mode-attempts` yang sama di kedua pengantar.
  - sandi label tak ada di hasil mana pun.
- [ ] **Step 2: `bun run --cwd desktop test src/main/router`** — FAIL
- [ ] **Step 3: Implementasi.** `blank-setup.ts` memuat temukan, baca, kirim; `setup-service.ts` memanggilnya. `sendAdvanced` menerima fungsi pengirim agar penjaganya satu. `index.ts` memasang `blank` dari `networkService.adapter`, `discoverBlank`, `runMacTelnet`. Host link-local = `${ipv6}%${index}`; `bindAddress` = `adapter.ip`.
- [ ] **Step 4: Tes dan typecheck** — PASS. **Commit** `feat(desktop): setup router kosong lewat IPv6 atau MAC-Telnet`

---

### Task 8: Jembatan v24 dan dialog

**Files:**
- Modify: `countrylock/src/bridge-channels.ts`, `countrylock/src/bridge-contract.ts`, `web/src/modules/countrylock/components/router-setup-dialog.tsx` (+ test), `web/src/modules/countrylock/fake-bridge.ts`

**Interfaces:**
- Produces: `BRIDGE_VERSION = 24`, `ROUTER_BLANK_BRIDGE_VERSION = 24`. Preload dan IPC tak berubah.

- [ ] **Step 1: Tulis tes dialog**
  - jembatan >= 24: panduan menyebut "Router tanpa konfigurasi boleh di port mana pun"; < 24 teks lama.
  - hasil `kind: 'blank'` menampilkan "Jalur" (`IPv6` atau `MAC-Telnet`) dan "Port komputer"; teks tindakan: "Router diberi bridge dan alamat bundel, lalu sandi admin diganti dengan sandi bundel."
  - empat alasan baru tampil: `not-blank` "Router ini sudah punya konfigurasi, jadi tidak diubah. Reset router dulu."; `many-blank` "Ada lebih dari satu router kosong. Sisakan satu, dan cabut kabel router yang lain (termasuk kabel kedua)."; `no-adapter` "Adapter Ethernet belum siap. Bereskan kartu Jaringan dulu."; `mactelnet-failed` "Router terlihat tetapi tidak menjawab MAC-Telnet. Cek kabel, lalu coba lagi."
- [ ] **Step 2: `bun run --cwd web test router-setup-dialog`** — FAIL
- [ ] **Step 3: Implementasi**; judul dialog menjadi "Siapkan router baru" untuk jembatan >= 24.
- [ ] **Step 4: `bun run check`** — PASS
- [ ] **Step 5: Commit** `feat(web): dialog setup router kosong`

---

### Task 9: Dokumen dan uji lewat aplikasi

**Files:**
- Modify: `docs/superpowers/specs/2026-12-26-country-lock-router-mode-dan-setup-design.md` §4, `2026-11-28-country-lock-sync-bundel-design.md` §5.5 butir 3 dan §7 butir 7, `CLAUDE.md`, `docs/e2e-checklist-desktop.md`
- Create: `desktop/changelog.d/20261226-router-kosong.md` dan `server/changelog.d/20261226-router-kosong.md` (perubahan `web/` dihitung keduanya)

- [ ] **Step 1:** Selaraskan spek, `CLAUDE.md`, dan checklist (dua baris tabel spek §3 lewat aplikasi terpasang, termasuk Windows Firewall).
- [ ] **Step 2:** `bun run changelog validate desktop` dan `bun run changelog validate server` — PASS
- [ ] **Step 3:** Commit `docs(countrylock): setup router kosong`
