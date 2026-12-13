# Rotasi Interface Mode Tunggal (Country Lock, fase 6 — potongan) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Operator dapat memindahkan port ethernet router jump mana yang "tersambung" ke alamat target Mode Tunggal (◀/▶, dropdown loncat, pintasan keyboard) tanpa colok-cabut kabel, lewat transaksi REST berjurnal yang tidak pernah meninggalkan router tanpa port aktif; rotasi juga berjalan otomatis setelah inject sukses.

**Architecture:** Logika murni (rencana transaksi, deteksi drift) di `countrylock/src/router/`; eksekusi REST TULIS dan penyimpanan lokal (jurnal, kandidat per-router) di `desktop/src/main/router/`, dipanggil lewat jembatan v19 `bridge.routerRotation`; baris "Interface" baru di form perangkat tunggal web, hanya saat Mode Tunggal.

**Tech Stack:** TypeScript, `node:sqlite` (`DatabaseSync`), Electron IPC (`ipcMain.handle`/`contextBridge`), zod (validasi argumen jembatan), Vitest (desktop), `bun:test` (countrylock, web), React (web).

**Spec:** `docs/superpowers/specs/2026-12-10-country-lock-router-fase-6-design.md` (induk: `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md` §5.7; perilaku lama: `docs/superpowers/specs/2026-11-06-countrylock-legacy-behavior.md` §1.6)

## Global Constraints

- A1 (spek §2): router tidak pernah tanpa SATU PUN port aktif selama transaksi (selain port komputer) — urutan WAJIB tambah-dulu-hapus-belakangan (K3 spek).
- A2: sandi router tidak pernah sampai ke renderer, log, atau pesan galat — pola sama dengan fase 5a/5b (`ProbeRouterOptions`, header `Authorization` saja).
- A3: rotasi tidak boleh berjalan dua kali bersamaan, tidak boleh berjalan bersamaan dengan operasi tulis router LAIN (manual "Terapkan" `routerSyncBackupAndApply`, silent-write C1 kredensial), DAN tidak boleh berjalan selagi inject tunggal/Multi sedang berjalan (jaringan router sedang dipakai inject) — **keputusan plan ini** (bukan di spek asli, lihat Catatan Implementer butir 2 di bawah): pakai gerbang GABUNGAN `canWriteRouter()` (task 6, dibangun atas `routerSyncBusy()` yang SUDAH ADA di `desktop/src/main/ipc.ts` — `isInjectBusy() || deps.multi.isRunning() || routerApplyInFlight || networkApplyPending || deps.network.status().busy` — lewat urutan cek-dulu-klaim-belakangan: `if (routerSyncBusy()) return false; return acquireRouterWrite();`), BUKAN predikat `acquireRouterWrite() && !isInjectBusy()` yang lebih sempit, dan BUKAN flag lokal baru.
- N2/K1 (spek §8): potongan ini TIDAK menulis penanda `qc-state` — jangan memanggil `writeMarker` dari kode baru manapun di plan ini.
- N5/K2 (spek §8): ganti Merk saat Mode Tunggal aktif diblokir dengan pesan, bukan transaksi pindah profil otomatis.
- K4 (spek §8): mekanisme pindah = hapus entri bridge-port lama (bukan port komputer) + tambah entri baru, BUKAN toggle `disabled`.
- Mekanisme REST TULIS mengikuti pola galat `rest-client.ts`/`apply-client.ts` yang sudah ada: `Outcome` union, tidak pernah `throw` ke pemanggil (`try { } catch { return { ok:false, outcome:'unavailable' } }` di titik terluar setiap fungsi publik).
- `BRIDGE_VERSION` saat ini di `main` adalah **18** (`ROUTER_SYNC_BRIDGE_VERSION` langkah 3 sudah memakainya) — spek §5.3 menyebut "v18" untuk `ROUTER_ROTATION_BRIDGE_VERSION` tetapi itu SUDAH DIPAKAI; plan ini menaikkan ke **v19** (Catatan Implementer, lihat di bawah).
- `UI_MIN_BRIDGE_VERSION` TIDAK naik (spek §5.3): jembatan lama = baris Interface tidak tampil, bukan gerbang blokir.

## Catatan Implementer (keputusan yang mengoreksi/melengkapi spek, dicatat di sini — bukan pertanyaan terbuka untuk pemilik produk, karena tidak mengubah PERILAKU yang terlihat operator)

1. **Nomor versi jembatan**: spek ditulis 2026-12-10 sebelum langkah 3 (fase 5b) benar-benar mengambil v18. Plan ini memakai `BRIDGE_VERSION = 19` dan `ROUTER_ROTATION_BRIDGE_VERSION = 19`, mengikuti konvensi penomoran `countrylock/src/bridge-channels.ts` (komentar blok di atas `BRIDGE_VERSION`, satu baris per versi).
2. **Gerbang sibuk gabungan, bukan sekadar mutex tulis router**: sejak langkah 4 (PR #215, merge 2026-12-13), `desktop/src/main/ipc.ts` punya `IpcHandle.acquireRouterWrite()`/`releaseRouterWrite()` sebagai penjaga mutual exclusion untuk operasi tulis router (dipakai `routerSyncBackupAndApply` manual DAN silent-write kredensial `router/service.ts`). Spek §5.2 (ditulis sebelum mutex ini ada) mengusulkan flag `switching` lokal di `rotation-service.ts`. TEMUAN REVIEW PLAN (diverifikasi lewat pembacaan `ipc.ts` langsung, bukan tebakan — putaran `advisor()` kedua): mutex tulis router SENDIRIAN tidak cukup — ia tidak mencegah rotasi berjalan SELAGI inject tunggal/Multi sedang memakai jaringan router yang sama (risiko yang sudah diakui `routerSync*`, lihat komentar `isInjectBusy` di `ipc.ts`). `ipc.ts` SUDAH punya predikat gabungan yang lebih luas dan sudah terverifikasi untuk alasan yang SAMA, `routerSyncBusy()` (`isInjectBusy() || deps.multi.isRunning() || routerApplyInFlight || networkApplyPending || deps.network.status().busy`), dipakai `routerSync*`. Plan ini menambah `canWriteRouter()` (task 6) di atas `routerSyncBusy()` INI (BUKAN predikat baru yang lebih sempit seperti `acquireRouterWrite() && !isInjectBusy()`), dengan urutan WAJIB cek-dulu-klaim-belakangan: `if (routerSyncBusy()) return false; return acquireRouterWrite();` — BUKAN klaim-dulu-lepas-bila-sibuk, karena pola itu memanggil `releaseRouterWrite()` yang memicu `onRouterApplyIdle?.()` secara KELIRU pada setiap percobaan yang ditolak. Rotasi memanggil GERBANG GABUNGAN ini, bukan `acquireRouterWrite()` telanjang. Ini memperkuat A1 dan A3 sekaligus. (Task 6 Catatan butir 1 dan step 2-3 SUDAH menerapkan desain ini dengan benar, termasuk tes "penolakan tidak memicu `onRouterApplyIdle`" — bagian ini di Global Constraints/Catatan Implementer HANYA menyamakan narasinya, bukan mengubah kode.)
3. **`routerKey` = identitas router (`identity`+`board` dari `RouterFacts`), BUKAN alamat IP** — **keputusan pemilik 2026-12-13, mengikuti spek baris 48 PERSIS** ("dikunci ke identitas router ... sama dengan pengenal MNDP fase 5a"), MEMBATALKAN draf sebelumnya yang menyamakan `routerKey` dengan `routerIdentity: bundle.routerIp` di `router-credential-store.ts` (kunci kredensial itu TETAP memakai IP, tidak diubah — hanya `RotationStore`/rotasi yang beralih). Alasan pemilik: `router-credential-store.ts` menyimpan KREDENSIAL, di mana staleness murah (coba sandi salah, gagal, lanjut ke kandidat berikut); `RotationStore` menyimpan KANDIDAT dan JURNAL TRANSAKSI, di mana staleness mahal — router jump PENGGANTI di alamat default MikroTik yang sama (192.168.88.1) akan mewarisi kandidat/jurnal router LAMA bila dikunci IP, dan jurnal basi dapat membuat sistem mengira ada transaksi separuh jalan yang sebenarnya tak pernah terjadi di router itu.
   **Bentuk `routerKey`**: `${facts.identity ?? ''}::${facts.board}` (`RouterFacts.identity`/`board`, `countrylock/src/router/types.ts`, sudah dibaca `probeRouter` fase 5a — lihat `desktop/src/main/router/rest-client.ts` baris ~295-315). `identity` BOLEH kosong string (router tanpa identity diset; `board` TIDAK PERNAH kosong — kedua field itu nilai literal apa adanya dari router, TANPA normalisasi/pembersihan tambahan di sini, karena keduanya sudah melalui `clip()` di `probeRouter`).
   **Cache per-sesi, BUKAN probe ulang tiap panggilan**: `probeRouter` menambah satu round-trip REST (`GET /rest/system/identity` + `/rest/system/resource` lewat `Promise.all`), dan rotasi (`candidates`/`switchTo`/`status`) dapat dipanggil berulang kali dalam satu sesi form terbuka — memanggilnya ulang tiap kali menambah latensi tanpa manfaat (identity+board router TIDAK berubah selama sesi yang sama berjalan, kecuali operator benar-benar mencabut dan memasang router LAIN). Task 6 menambah `resolveRouterKey(options: ProbeRouterOptions): Promise<string | null>` di `index.ts` — cache di memori proses (bukan disk), kunci cache = `options.host` (alamat IP yang SEDANG dipakai menyambung, bukan `routerKey` itu sendiri — ini hanya penanda "jangan probe ulang untuk IP yang sama di sesi ini", BUKAN sumber kebenaran `routerKey`), nilai = `routerKey` hasil `probeRouter` TERAKHIR yang sukses untuk IP itu. Cache DIBUANG (bukan diperbarui) setiap kali `probeRouter` dipanggil ulang dan `identity`/`board` hasilnya BERBEDA dari yang di-cache (deteksi router diganti di IP yang sama — kejadian yang dicegah keputusan ini) ATAU saat `probeRouter` gagal (`ok: false`, apa pun `outcome`-nya — jangan memakai cache basi saat router sedang tak terjangkau; `resolveRouterKey` mengembalikan `null`, dan pemanggil (`currentRouterOptions`/`currentBundleOptions`) meneruskan `null` sebagaimana sudah ditangani kode yang ada untuk kasus gagal resolusi lain). `resolveOptions`/`currentRouterOptions`/`currentBundleOptions` (task 6 step 8) SEKARANG `async` (mengandung `await resolveRouterKey(...)`), dan kelima handler IPC yang memanggilnya (task 6 step 6) WAJIB `await` hasilnya sebelum memanggil `rotationService.*` — perubahan ini MENGUBAH signature `IpcDeps.currentRouterOptions`/`currentBundleOptions` dari sinkron (`(): ... | null`) menjadi `Promise<... | null>`; task 6 step 4 (tes) dan step 6 (implementasi) WAJIB memakai `await`/`mockResolvedValue` bukan `mockReturnValue`.
4. **`clearArp`** (spek §9, diserahkan ke builder): pola GET-lalu-DELETE-per-entri yang sudah ada di `checkPoolNotReferenced`/`findPoolByName` (`apply-client.ts`) diikuti: `GET /rest/ip/arp`, untuk setiap entri dengan `.id` sah (`ROUTER_ID_PATTERN`, `rest-client.ts`) kirim `DELETE /rest/ip/arp/<id>`, berhenti pada kegagalan pertama. Daftar kosong = sukses tanpa DELETE apa pun. Builder MASIH wajib memverifikasi bentuk jawaban `/rest/ip/arp` di router nyata (spek §9) — bila bentuknya ternyata beda, task 2 mencatatnya sebagai temuan, bukan menebak lebih jauh.

## Review Focus

- `listBridgePorts` mengembalikan entri dari SEMUA bridge di router (`BridgeAll`, `BridgeMikrotik`, `BridgeNet`, `UBNTSingle`, dst — spek §3), tetapi rotasi HANYA boleh menyentuh entri di bridge profil aktif (`profile.modes.single.interfaceBridge`). Tanpa filter ini, `planSwitch`/`detectDrift` akan menghapus port milik bridge LAIN yang tidak ada hubungannya dengan Country Lock. Task 1 menguji ini secara eksplisit (fixture dengan entri di beberapa bridge, hanya entri `bridgeName` yang boleh masuk `remove`/dihitung drift).
- Transaksi gagal TEPAT setelah `addBridgePort` tujuan sukses tetapi SEBELUM `removeBridgePort` entri lama selesai (mis. koneksi putus di tengah): jurnal harus TETAP ADA sehingga rekonsiliasi berikutnya melihat "setengah jadi" (dua port aktif), bukan diam-diam dianggap selesai. Task 4 menguji ini secara eksplisit (klien REST palsu yang gagal pada langkah tertentu).
- Operator menekan ◀/▶ dua kali berurutan cepat (double-click/double-tap) sebelum transaksi pertama selesai, ATAU inject tunggal/Multi sedang berjalan saat operator menekan ◀/▶: kedua kasus harus DITOLAK `busy` (A3, dan A1 secara tak langsung — jangan menulis port saat jaringan router sedang dipakai inject), bukan diantrekan atau menimpa jurnal/sesi yang sedang berjalan. Task 4 dan task 6 menguji gerbang sibuk gabungan ini; task 7 menguji sisi UI (tombol nonaktif, tapi tetap bergantung pada gerbang sisi proses utama karena renderer tak tepercaya).
- Interface yang DIPILIH operator sebagai kandidat (G2) kebetulan SAMA dengan port komputer yang terdeteksi otomatis (G3): port komputer tidak pernah masuk pilihan kandidat yang ditawarkan maupun daftar `remove`, walau operator secara eksplisit mencoba memilihnya lewat checklist. Task 1 (`planSwitch`) dan task 7 (checklist kandidat) keduanya menguji ini.
- Rotasi otomatis pasca-inject sukses (G6) terjadi saat kandidat HANYA SATU interface (tidak ada "berikutnya" yang beda), NOL interface (belum dikonfirmasi operator untuk router ini), ATAU inject yang sukses itu adalah sesi MODE MULTI (bukan Mode Tunggal): ketiganya harus menjadi no-op yang aman, bukan error, transaksi kosong yang tetap menulis jurnal, atau — untuk kasus Multi — rotasi yang sama sekali tidak relevan (G6 spesifik Mode Tunggal, spek §1-§2). Task 8 menguji ketiganya.
- Checklist kandidat untuk router yang BARU DILIHAT (kunci identitas belum ada di penyimpanan lokal) harus menampilkan SEMUA interface selain port komputer sebagai usulan awal, TANPA menyimpannya sampai operator mengonfirmasi — merefresh halaman sebelum konfirmasi tidak boleh diam-diam menganggap usulan itu sudah dipilih. Task 3 menguji ini di level penyimpanan, task 7 di level UI.

---

## Task 1: Logika murni rencana transaksi dan deteksi drift

**Files:**
- Modify: `countrylock/src/router/types.ts` (tambah `RouterInterface`, `BridgePortEntry`, `InterfaceRotationState`, `RotationJournal`, `RotationResult`, `RotationStatus`)
- Create: `countrylock/src/router/rotation-plan.ts`
- Create: `countrylock/src/router/rotation-plan.test.ts`
- Modify: `countrylock/src/router/index.ts` (ekspor baru)

**Interfaces:**
- Produces: `RotationStep = { op: 'add'; interface: string; bridge: string } | { op: 'remove'; interface: string; id: string; bridge: string } | { op: 'clear-arp' }` (tipe baru di `rotation-plan.ts`, diekspor); `planSwitch(target: string, current: BridgePortEntry[], computerPort: string, bridgeName: string): RotationStep[]` — **hanya memproses entri `current` dengan `bridge === bridgeName`, entri bridge lain diabaikan**; `detectDrift(entries: BridgePortEntry[], intendedPort: string | null, computerPort: string, bridgeName: string): 'none' | 'half' | 'diverged'` — sama, hanya menghitung entri `bridgeName`; `RotationJournal { from: string; to: string; bridge: string; startedAt: string }`; `RotationResult = { ok: true; active: string } | { ok: false; outcome: 'busy' | 'unreachable' | 'verify-failed' }` (TANPA `'blocked-merk-change'` — itu gerbang UI murni, lihat task 7, bukan hasil `switchTo`); `RotationStatus { activePort: string | null; switching: boolean; drift: 'none' | 'half' | 'diverged'; journal: RotationJournal | null }`.
- Consumes: `BridgePortEntry { id: string; bridge: string; interface: string }` dan `RouterInterface { name: string; running: boolean; mac: string; type: string }` (ditambahkan ke `types.ts`, dipakai task 2 dan seterusnya).

- [ ] **Step 1: Tambah tipe ke `types.ts`**

Tambahkan tepat setelah `RouterInventory` (akhir berkas). `RotationResult`/`RotationStatus` didefinisikan DI SINI (bukan di task 5) karena keduanya dipakai bersama proses utama (task 4) dan renderer (task 7, lewat jembatan) — satu-satunya tempat tipe lintas-proses semacam ini boleh hidup adalah `countrylock/` (CLAUDE.md: "jangan menaruh logika Country Lock di `shared/`"; keduanya memang bukan logika stiker/dasbor, jadi `countrylock/` tetap benar, BUKAN `shared/`):

```ts
export interface RouterInterface {
  name: string;
  running: boolean;
  mac: string;
  type: string;
  /** Nama bridge yang MEMILIKI interface ini SAAT INI, atau `null` bila belum jadi port bridge apa pun. Diisi
   *  task 4 (`interfaces()`) dengan menyilangkan hasil `listInterfaces` (task 2, tak tahu bridge) dengan
   *  `listBridgePorts` (task 2) -- BUKAN field RouterOS langsung. Dipakai dialog kandidat (task 7) untuk
   *  mengecualikan interface yang sudah jadi port bridge LAIN dari daftar yang dapat dicentang (temuan review
   *  plan: mencentang interface semacam itu akan ditolak RouterOS saat `addBridgePort`, hasilnya `unreachable`
   *  yang menyesatkan -- lihat task 7 step 15). */
  bridge: string | null;
}

export interface BridgePortEntry {
  id: string;
  bridge: string;
  interface: string;
}

export interface InterfaceRotationState {
  candidates: string[];
  computerPort: string | null;
  activePort: string | null;
  drift: 'none' | 'half' | 'diverged';
}

export interface RotationJournal {
  from: string;
  to: string;
  bridge: string;
  startedAt: string;
}

export type RotationResult =
  | { ok: true; active: string }
  | { ok: false; outcome: 'busy' | 'unreachable' | 'verify-failed' };

export interface RotationStatus {
  activePort: string | null;
  switching: boolean;
  drift: 'none' | 'half' | 'diverged';
  journal: RotationJournal | null;
}
```

(`RotationJournal` tidak lagi punya berkas sendiri `rotation-journal.ts` — langsung di `types.ts` bersama tipe lain, konsisten dengan `RouterMarker`/`RouterStatus` yang juga di sana, bukan di berkas terpisah per tipe.)

- [ ] **Step 2: Tulis tes gagal untuk `planSwitch` — urutan tambah-sebelum-hapus (A1) DAN filter bridge (review focus)**

```ts
import { planSwitch } from './rotation-plan';

test('planSwitch: tambah tujuan sebelum hapus yang lama, hanya di bridge yang sama', () => {
  const current = [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
    { id: '*3', bridge: 'UBNTSingle', interface: 'ether1' }, // bridge LAIN -- tak boleh disentuh
  ];
  const steps = planSwitch('ether3', current, 'ether5', 'BridgeAll');
  expect(steps[0]).toEqual({ op: 'add', interface: 'ether3', bridge: 'BridgeAll' });
  expect(steps.slice(1, -1)).toEqual([
    { op: 'remove', interface: 'ether2', id: '*1', bridge: 'BridgeAll' },
  ]);
  expect(steps.at(-1)).toEqual({ op: 'clear-arp' });
  // ether1/UBNTSingle tidak pernah muncul di rencana sama sekali:
  expect(steps.some((s) => s.op !== 'clear-arp' && s.interface === 'ether1')).toBe(false);
});
```

- [ ] **Step 3: Jalankan tes, pastikan gagal** (fungsi belum ada)

Run: `bun test countrylock/src/router/rotation-plan.test.ts`
Expected: FAIL — `planSwitch` tidak ditemukan.

- [ ] **Step 4: Implementasikan `planSwitch` di `rotation-plan.ts`**

```ts
import type { BridgePortEntry } from './types';

export type RotationStep =
  | { op: 'add'; interface: string; bridge: string }
  | { op: 'remove'; interface: string; id: string; bridge: string }
  | { op: 'clear-arp' };

export function planSwitch(
  target: string,
  current: BridgePortEntry[],
  computerPort: string,
  bridgeName: string,
): RotationStep[] {
  // ...
}
```

Logika: SARING `current` ke `bridgeName` TERLEBIH DAHULU (`current.filter(e => e.bridge === bridgeName)`) — entri bridge lain (mis. `UBNTSingle`, `BridgeMikrotik`) tidak pernah dilihat sama sekali oleh langkah berikutnya. `alreadyActive = saringan.some(e => e.interface === target)` — **`add` tujuan HANYA bila `!alreadyActive`** (PERBAIKAN REVIEW PLAN, putaran `advisor()` kelima: draf sebelumnya menulis "add selalu, walau sudah ada — dicek idempoten oleh pelaksana lewat REST", tetapi `addBridgePort` (task 2) HANYA `PUT /rest/interface/bridge/port` TANPA pengecekan duplikat apa pun — RouterOS menolak PUT bridge-port untuk pasangan (bridge, interface) yang SUDAH ada sebagai baris lain, jadi "idempoten lewat REST" itu premis yang salah; penyaringan HARUS terjadi di `planSwitch`, bukan diserahkan ke pelaksana); lalu `remove` untuk setiap entri hasil saring yang `interface !== computerPort && interface !== target`; lalu, **HANYA bila ada minimal satu langkah `add`/`remove`**, satu `clear-arp` di akhir. Bila `alreadyActive` DAN tak ada entri lain untuk dihapus (router sudah tepat di `target`, tak ada yang perlu diubah sama sekali) → kembalikan `[]` KOSONG TOTAL (tanpa `clear-arp` — tak ada perubahan topologi, tak ada ARP basi yang perlu dibuang; task 4 menafsirkan `[]` sebagai sukses seketika tanpa menulis jurnal, lihat task 4 step 4). Port komputer dan `target` TIDAK PERNAH masuk daftar `remove` (test step 2 mengunci ini).

- [ ] **Step 5: Jalankan tes, pastikan lulus**

Run: `bun test countrylock/src/router/rotation-plan.test.ts`
Expected: PASS

- [ ] **Step 6: Tambah tes `planSwitch` — kandidat kosong/satu banyak, port komputer tak pernah masuk remove walau dicoba sebagai target**

```ts
test('planSwitch: tak ada entri lain untuk dihapus', () => {
  const current = [{ id: '*1', bridge: 'BridgeAll', interface: 'ether5' }]; // hanya port komputer
  const steps = planSwitch('ether3', current, 'ether5', 'BridgeAll');
  expect(steps).toEqual([
    { op: 'add', interface: 'ether3', bridge: 'BridgeAll' },
    { op: 'clear-arp' },
  ]);
});

test('planSwitch: port komputer tidak pernah masuk remove', () => {
  const current = [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
  ];
  const steps = planSwitch('ether3', current, 'ether5', 'BridgeAll');
  expect(steps.some((s) => s.op === 'remove' && s.interface === 'ether5')).toBe(false);
});

test('planSwitch: target SUDAH aktif, tanpa entri lain -> rencana KOSONG TOTAL (temuan review plan, putaran advisor() kelima: tanpa ini, add akan ditolak RouterOS sebagai duplikat)', () => {
  const current = [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether3' }, // target SUDAH aktif
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
  ];
  const steps = planSwitch('ether3', current, 'ether5', 'BridgeAll');
  expect(steps).toEqual([]);
});

test('planSwitch: target sudah aktif TAPI ada entri duplikat lain di bridge yang sama (drift) -> tetap remove duplikatnya, tanpa add', () => {
  const current = [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether3' }, // target SUDAH aktif
    { id: '*2', bridge: 'BridgeAll', interface: 'ether2' }, // entri duplikat tersisa dari transaksi gagal sebelumnya
    { id: '*3', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
  ];
  const steps = planSwitch('ether3', current, 'ether5', 'BridgeAll');
  expect(steps).toEqual([
    { op: 'remove', interface: 'ether2', id: '*2', bridge: 'BridgeAll' },
    { op: 'clear-arp' },
  ]);
});
```

Run: `bun test countrylock/src/router/rotation-plan.test.ts` — Expected: PASS (tanpa ubah implementasi bila step 4 benar; bila gagal, perbaiki `planSwitch`).

- [ ] **Step 7: Tulis tes `detectDrift` — tabel rekonsiliasi §5.7 spek induk (sama tujuan, setengah jadi, menyimpang) DAN filter bridge**

```ts
import { detectDrift } from './rotation-plan';

test('detectDrift: none — tepat satu port non-komputer aktif dan cocok niat', () => {
  const entries = [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether3' },
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
  ];
  expect(detectDrift(entries, 'ether3', 'ether5', 'BridgeAll')).toBe('none');
});

test('detectDrift: half — lebih dari satu port non-komputer aktif', () => {
  const entries = [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
    { id: '*2', bridge: 'BridgeAll', interface: 'ether3' },
    { id: '*3', bridge: 'BridgeAll', interface: 'ether5' },
  ];
  expect(detectDrift(entries, 'ether3', 'ether5', 'BridgeAll')).toBe('half');
});

test('detectDrift: diverged — tepat satu tetapi bukan yang diniatkan', () => {
  const entries = [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
  ];
  expect(detectDrift(entries, 'ether3', 'ether5', 'BridgeAll')).toBe('diverged');
});

test('detectDrift: none bila intendedPort null dan tepat satu port non-komputer aktif', () => {
  const entries = [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
  ];
  expect(detectDrift(entries, null, 'ether5', 'BridgeAll')).toBe('none');
});

test('detectDrift: entri di bridge lain tidak dihitung sama sekali', () => {
  const entries = [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether3' },
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
    { id: '*3', bridge: 'UBNTSingle', interface: 'ether1' },
    { id: '*4', bridge: 'BridgeMikrotik', interface: 'ether7' },
  ];
  // Dua entri bridge lain tidak membuat hasil 'half' -- keduanya diabaikan sepenuhnya.
  expect(detectDrift(entries, 'ether3', 'ether5', 'BridgeAll')).toBe('none');
});
```

- [ ] **Step 8: Implementasikan `detectDrift`**

```ts
export function detectDrift(
  entries: BridgePortEntry[],
  intendedPort: string | null,
  computerPort: string,
  bridgeName: string,
): 'none' | 'half' | 'diverged' {
  // ...
}
```

SARING `entries` ke `bridgeName` TERLEBIH DAHULU, sama seperti `planSwitch`. Lalu hitung `nonComputer = filtered.filter(e => e.interface !== computerPort)`. `nonComputer.length > 1` → `'half'`. `nonComputer.length === 0` → perlakukan sebagai `'diverged'` (tak ada port aktif sama sekali, kasus di luar tabel §5.7 tetapi harus tertangkap, bukan `undefined`). `nonComputer.length === 1`: `'none'` bila `intendedPort === null || nonComputer[0].interface === intendedPort`, selain itu `'diverged'`.

- [ ] **Step 9: Jalankan seluruh tes file, pastikan lulus**

Run: `bun test countrylock/src/router/rotation-plan.test.ts`
Expected: PASS (semua test di atas)

- [ ] **Step 10: Ekspor tipe dan fungsi baru dari `index.ts`**

Tambahkan ke `countrylock/src/router/index.ts`:
```ts
export type { RotationStep } from './rotation-plan';
export { detectDrift, planSwitch } from './rotation-plan';
```
(`RouterInterface`/`BridgePortEntry`/`InterfaceRotationState`/`RotationJournal`/`RotationResult`/`RotationStatus` sudah ikut `export type * from './types'` yang ada.)

- [ ] **Step 11: Jalankan seluruh tes `countrylock/`**

Run: `bun run --cwd countrylock test`
Expected: PASS (semua tes lama + baru)

- [ ] **Step 12: Commit**

```bash
git add countrylock/src/router/
git commit -m "feat(countrylock): rencana transaksi rotasi interface dan deteksi drift (fase 6 potongan, murni)"
```

---

## Task 2: Klien REST TULIS untuk interface dan bridge-port

**Files:**
- Modify: `desktop/src/main/router/rest-client.ts` (tambah `listInterfaces`, `listBridgePorts`, `addBridgePort`, `removeBridgePort`, `clearArp`, konstanta `PATH_INTERFACES`, `PATH_ARP`, `SAFE_INTERFACE_NAME`)
- Modify: `desktop/src/main/router/rest-client.test.ts`
- Modify: `desktop/test-support/fake-router-rest.ts` (terima `GET /rest/interface`, `GET`/`POST`/`DELETE` `/rest/interface/bridge/port`, `GET`/`DELETE` `/rest/ip/arp`)

**Interfaces:**
- Consumes: `ProbeRouterOptions`, `Outcome`, `sendRouterRequest`, `validObjectId` (semua sudah ada di `rest-client.ts`); `PATH_BRIDGE_PORTS` (sudah ada, dari `inventory-client.ts` — IMPOR, jangan duplikasi literal `/rest/interface/bridge/port`).
- Produces: `listInterfaces(options: ProbeRouterOptions): Promise<{ ok: true; interfaces: RouterInterface[] } | { ok: false; outcome: Outcome }>`; `listBridgePorts(options: ProbeRouterOptions): Promise<{ ok: true; ports: BridgePortEntry[] } | { ok: false; outcome: Outcome }>`; `addBridgePort(options: ProbeRouterOptions, input: { bridge: string; interface: string }): Promise<{ ok: true } | { ok: false; outcome: Outcome }>`; `removeBridgePort(options: ProbeRouterOptions, id: string): Promise<{ ok: true } | { ok: false; outcome: Outcome }>`; `clearArp(options: ProbeRouterOptions): Promise<{ ok: true } | { ok: false; outcome: Outcome }>`. Dipakai task 4.

- [ ] **Step 1: Baca `desktop/test-support/fake-router-rest.ts` dan `rest-client.test.ts` yang ada untuk pola server palsu dan gaya tes**

Tanpa kode — pahami bagaimana `probeRouter`/`readRouterInventory` diuji (rute palsu, bentuk jawaban, simulasi 401/404/timeout) sebelum menambah rute baru.

- [ ] **Step 2: Tulis tes gagal untuk `listInterfaces`**

```ts
test('listInterfaces: mengembalikan daftar dari /rest/interface, bridge selalu null (RouterOS tak tahu keanggotaan bridge di koleksi ini)', async () => {
  const server = createFakeRouterRest({
    interfaces: [{ name: 'ether5', running: true, 'mac-address': '00:11:22:33:44:55', type: 'ether' }],
  });
  const result = await listInterfaces({ host: server.host, port: server.port, username: 'admin', password: '', fetchImpl: server.fetch });
  expect(result).toEqual({ ok: true, interfaces: [{ name: 'ether5', running: true, mac: '00:11:22:33:44:55', type: 'ether', bridge: null }] });
});
```

(Sesuaikan bentuk `createFakeRouterRest`/nama field RouterOS persis dengan yang sudah dipakai `inventory-client.test.ts` untuk `bridges`/`addresses`, mis. `running` boolean vs string "true"/"false" — ikuti konvensi longgar `fieldValue` yang sudah ada di `apply-client.ts`.)

- [ ] **Step 3: Jalankan, pastikan gagal**

Run: `bun run --cwd desktop test -- rest-client`
Expected: FAIL — `listInterfaces` tidak ditemukan.

- [ ] **Step 4: Implementasikan `listInterfaces`, `PATH_INTERFACES`**

```ts
export const PATH_INTERFACES = '/rest/interface';

export async function listInterfaces(
  options: ProbeRouterOptions,
): Promise<{ ok: true; interfaces: RouterInterface[] } | { ok: false; outcome: Outcome }> {
  // GET PATH_INTERFACES, map tiap entri ke { name, running, mac: entry['mac-address'], type, bridge: null } --
  // `bridge` SELALU null di sini (koleksi /rest/interface sendiri tak membawa keanggotaan bridge; pemanggil
  // task 4 yang mengisinya lewat listBridgePorts, lihat RouterInterface.bridge di types.ts); badan bukan array
  // -> { ok:false, outcome:'bad-response' } (gagal tertutup, sama dengan pola findPoolByName/readBridgePortBridges).
}
```

- [ ] **Step 5: Jalankan, pastikan lulus**

Run: `bun run --cwd desktop test -- rest-client`
Expected: PASS

- [ ] **Step 6: Tulis tes gagal untuk `listBridgePorts`**

```ts
test('listBridgePorts: mengembalikan daftar dari /rest/interface/bridge/port', async () => {
  const server = createFakeRouterRest({
    bridgePorts: [{ '.id': '*1', bridge: 'BridgeAll', interface: 'ether2' }],
  });
  const result = await listBridgePorts({ host: server.host, port: server.port, username: 'admin', password: '', fetchImpl: server.fetch });
  expect(result).toEqual({ ok: true, ports: [{ id: '*1', bridge: 'BridgeAll', interface: 'ether2' }] });
});
```

- [ ] **Step 7: Jalankan, pastikan gagal**

Run: `bun run --cwd desktop test -- rest-client`
Expected: FAIL

- [ ] **Step 8: Implementasikan `listBridgePorts` (GET `PATH_BRIDGE_PORTS`, impor dari `inventory-client.ts`)**

```ts
import { PATH_BRIDGE_PORTS } from './inventory-client';

export async function listBridgePorts(
  options: ProbeRouterOptions,
): Promise<{ ok: true; ports: BridgePortEntry[] } | { ok: false; outcome: Outcome }> {
  // GET PATH_BRIDGE_PORTS, map `.id` lewat validObjectId (lewati entri dengan id tak sah, gagal tertutup per-entri
  // bukan per-panggilan — sama dengan pola readBridgePortBridges yang sudah ada).
}
```

- [ ] **Step 9: Jalankan, pastikan lulus**

Run: `bun run --cwd desktop test -- rest-client`
Expected: PASS

- [ ] **Step 10: Tulis tes gagal untuk `addBridgePort`, `removeBridgePort` — sukses dan validasi nama**

```ts
test('addBridgePort: PUT ke /rest/interface/bridge/port', async () => {
  const server = createFakeRouterRest({});
  const result = await addBridgePort(
    { host: server.host, port: server.port, username: 'admin', password: '', fetchImpl: server.fetch },
    { bridge: 'BridgeAll', interface: 'ether3' },
  );
  expect(result).toEqual({ ok: true });
  expect(server.requests.at(-1)).toMatchObject({ method: 'PUT', path: PATH_BRIDGE_PORTS, body: { bridge: 'BridgeAll', interface: 'ether3' } });
});

test('addBridgePort: menolak nama interface tak aman tanpa mengirim permintaan', async () => {
  const server = createFakeRouterRest({});
  const result = await addBridgePort(
    { host: server.host, port: server.port, username: 'admin', password: '', fetchImpl: server.fetch },
    { bridge: 'BridgeAll', interface: 'ether3; DROP' },
  );
  expect(result).toEqual({ ok: false, outcome: 'bad-response' });
  expect(server.requests).toEqual([]);
});

test('removeBridgePort: DELETE ke /rest/interface/bridge/port/<id>', async () => {
  const server = createFakeRouterRest({});
  const result = await removeBridgePort(
    { host: server.host, port: server.port, username: 'admin', password: '', fetchImpl: server.fetch },
    '*1',
  );
  expect(result).toEqual({ ok: true });
  expect(server.requests.at(-1)).toMatchObject({ method: 'DELETE', path: `${PATH_BRIDGE_PORTS}/*1` });
});

test('removeBridgePort: menolak id tak sah tanpa mengirim permintaan', async () => {
  const server = createFakeRouterRest({});
  const result = await removeBridgePort(
    { host: server.host, port: server.port, username: 'admin', password: '', fetchImpl: server.fetch },
    'not-an-id',
  );
  expect(result).toEqual({ ok: false, outcome: 'bad-response' });
  expect(server.requests).toEqual([]);
});
```

- [ ] **Step 11: Jalankan, pastikan gagal**

Run: `bun run --cwd desktop test -- rest-client`
Expected: FAIL

- [ ] **Step 12: Implementasikan `addBridgePort`, `removeBridgePort`, `SAFE_INTERFACE_NAME`**

```ts
export const SAFE_INTERFACE_NAME = /^[a-zA-Z0-9-]{1,32}$/;

export async function addBridgePort(
  options: ProbeRouterOptions,
  input: { bridge: string; interface: string },
): Promise<{ ok: true } | { ok: false; outcome: Outcome }> {
  // Validasi input.bridge DAN input.interface dengan SAFE_INTERFACE_NAME SEBELUM membangun permintaan apa pun
  // (tak sah -> {ok:false, outcome:'bad-response'}, TANPA mengirim). PUT PATH_BRIDGE_PORTS {bridge, interface}.
  // Sukses = status 2xx apa pun (expectWriteOk, sama dengan apply-client.ts), bukan kode eksak.
}

export async function removeBridgePort(
  options: ProbeRouterOptions,
  id: string,
): Promise<{ ok: true } | { ok: false; outcome: Outcome }> {
  // Validasi id dengan ROUTER_ID_PATTERN (sudah ada) SEBELUM membangun URL. DELETE `${PATH_BRIDGE_PORTS}/${id}`.
}
```

Catatan: `expectWriteOk`/`sendRouterRequest`/`ROUTER_ID_PATTERN` sudah diekspor `rest-client.ts`; pakai langsung, jangan menulis ulang logika status 2xx.

- [ ] **Step 13: Jalankan, pastikan lulus**

Run: `bun run --cwd desktop test -- rest-client`
Expected: PASS

- [ ] **Step 14: Tulis tes gagal untuk `clearArp` — daftar kosong, satu entri, berhenti pada kegagalan pertama**

```ts
test('clearArp: tanpa entri = sukses tanpa DELETE', async () => {
  const server = createFakeRouterRest({ arp: [] });
  const result = await clearArp({ host: server.host, port: server.port, username: 'admin', password: '', fetchImpl: server.fetch });
  expect(result).toEqual({ ok: true });
  expect(server.requests.filter((r) => r.method === 'DELETE')).toEqual([]);
});

test('clearArp: menghapus setiap entri lewat .id', async () => {
  const server = createFakeRouterRest({ arp: [{ '.id': '*7' }, { '.id': '*8' }] });
  const result = await clearArp({ host: server.host, port: server.port, username: 'admin', password: '', fetchImpl: server.fetch });
  expect(result).toEqual({ ok: true });
  const deletes = server.requests.filter((r) => r.method === 'DELETE').map((r) => r.path);
  expect(deletes).toEqual(['/rest/ip/arp/*7', '/rest/ip/arp/*8']);
});

test('clearArp: berhenti pada kegagalan DELETE pertama', async () => {
  const server = createFakeRouterRest({ arp: [{ '.id': '*7' }, { '.id': '*8' }], failDeleteArp: '*7' });
  const result = await clearArp({ host: server.host, port: server.port, username: 'admin', password: '', fetchImpl: server.fetch });
  expect(result.ok).toBe(false);
  const deletes = server.requests.filter((r) => r.method === 'DELETE').map((r) => r.path);
  expect(deletes).toEqual(['/rest/ip/arp/*7']); // *8 tak pernah dicoba
});
```

- [ ] **Step 15: Jalankan, pastikan gagal**

Run: `bun run --cwd desktop test -- rest-client`
Expected: FAIL

- [ ] **Step 16: Implementasikan `clearArp`, `PATH_ARP` (lihat Catatan Implementer butir 3 di atas untuk pola persisnya)**

```ts
export const PATH_ARP = '/rest/ip/arp';

export async function clearArp(
  options: ProbeRouterOptions,
): Promise<{ ok: true } | { ok: false; outcome: Outcome }> {
  // GET PATH_ARP; bukan array -> {ok:false, outcome:'bad-response'}. Untuk tiap entri dengan .id sah
  // (validObjectId), DELETE berurutan (tak paralel); berhenti pada kegagalan DELETE pertama.
}
```

- [ ] **Step 17: Jalankan, pastikan lulus**

Run: `bun run --cwd desktop test -- rest-client`
Expected: PASS

- [ ] **Step 18: Perluas `fake-router-rest.ts` untuk mendukung opsi `interfaces`, `bridgePorts`, `arp`, `failDeleteArp` dipakai di atas** (bila belum didukung test helper yang ada — cek dulu sebelum menulis ulang)

- [ ] **Step 19: Tulis tes gagal untuk `listBridgeHosts` — deteksi port komputer (G3, spek §9 [Spike/Builder]: bentuk jawaban `/rest/interface/bridge/host` belum diverifikasi di router nyata — tes ini memakai bentuk YANG DIASUMSIKAN dari dokumentasi RouterOS; builder WAJIB membandingkan dengan router nyata sebelum fitur ini dianggap selesai, lihat task 9 bagian checklist E2E)**

```ts
test('listBridgeHosts: mengembalikan daftar dari /rest/interface/bridge/host', async () => {
  const server = createFakeRouterRest({
    bridgeHosts: [{ bridge: 'BridgeAll', 'mac-address': 'AA:BB:CC:DD:EE:FF', 'on-interface': 'ether5' }],
  });
  const result = await listBridgeHosts({ host: server.host, port: server.port, username: 'admin', password: '', fetchImpl: server.fetch });
  expect(result).toEqual({ ok: true, hosts: [{ bridge: 'BridgeAll', mac: 'AA:BB:CC:DD:EE:FF', interface: 'ether5' }] });
});
```

- [ ] **Step 20: Jalankan, pastikan gagal**

Run: `bun run --cwd desktop test -- rest-client`
Expected: FAIL

- [ ] **Step 21: Implementasikan `listBridgeHosts`, `PATH_BRIDGE_HOST`**

```ts
export const PATH_BRIDGE_HOST = '/rest/interface/bridge/host';

export async function listBridgeHosts(
  options: ProbeRouterOptions,
): Promise<{ ok: true; hosts: Array<{ bridge: string; mac: string; interface: string }> } | { ok: false; outcome: Outcome }> {
  // GET PATH_BRIDGE_HOST, map tiap entri ke { bridge, mac: entry['mac-address'], interface: entry['on-interface'] };
  // badan bukan array -> {ok:false, outcome:'bad-response'} (gagal tertutup, pola sama dengan listInterfaces).
}
```

- [ ] **Step 22: Jalankan, pastikan lulus**

Run: `bun run --cwd desktop test -- rest-client`
Expected: PASS

- [ ] **Step 23: Jalankan seluruh tes desktop**

Run: `bun run --cwd desktop test`
Expected: PASS (semua tes lama + baru)

- [ ] **Step 24: Commit**

```bash
git add desktop/src/main/router/rest-client.ts desktop/src/main/router/rest-client.test.ts desktop/test-support/fake-router-rest.ts
git commit -m "feat(countrylock): klien REST tulis interface/bridge-port/ARP dan deteksi port komputer untuk rotasi (fase 6 potongan)"
```

---

## Task 3: Penyimpanan lokal pilihan kandidat DAN jurnal transaksi per router

**Files:**
- Create: `desktop/src/main/router/rotation-store.ts`
- Create: `desktop/src/main/router/rotation-store.test.ts`

**Interfaces:**
- Produces: `RotationStore { candidates: { get(routerKey: string): string[] | null; set(routerKey: string, candidates: string[]): void }; journal: { get(routerKey: string): RotationJournal | null; set(routerKey: string, journal: RotationJournal): void; clear(routerKey: string): void }; close(): void }`; `openRotationStore(file: string): RotationStore`. SATU berkas SQLite, DUA tabel (`router_interface_candidates`, `router_rotation_journal`) — digabung dalam satu store karena keduanya dikunci `routerKey` yang sama dan dibuka/ditutup bersamaan oleh `index.ts` (pola yang sama dengan `openDraftStore` yang juga satu berkas untuk satu keperluan terkait).
- Consumes: `RotationJournal` (task 1, `@countrylock/router`); pola `openDraftStore` (`store/draft-store.ts`): `node:sqlite` `DatabaseSync`, `PRAGMA busy_timeout`/`journal_mode = WAL`.

**Catatan penting (temuan review plan — jurnal HARUS bertahan lewat restart):** jurnal transaksi (task 4) tidak boleh hanya hidup di memori — bila aplikasi crash atau restart tepat di tengah transaksi (setelah `add` sukses tetapi sebelum `remove` selesai), rekonsiliasi saat halaman dibuka BERIKUTNYA (bahkan setelah restart) harus tetap melihat jurnal itu dan melaporkan `drift`. Ini sebabnya jurnal masuk `rotation-store.ts` yang sama (SQLite, bertahan di disk), BUKAN variabel di memori proses `rotation-service.ts` seperti draf awal plan ini sebelum diperbaiki.

- [ ] **Step 1: Baca `desktop/src/main/store/draft-store.ts` penuh untuk pola persis (pragma, penanganan galat berkas rusak, `close`)**

- [ ] **Step 2: Tulis tes gagal — `candidates.get` mengembalikan `null` untuk router belum dikenal, `set` lalu `get` mengembalikan nilai yang sama**

```ts
test('candidates.get: null untuk router yang belum pernah disimpan', () => {
  const store = openRotationStore(tmpFile());
  expect(store.candidates.get('192.168.88.1')).toBeNull();
  store.close();
});

test('candidates.set lalu get: mengembalikan daftar yang sama', () => {
  const store = openRotationStore(tmpFile());
  store.candidates.set('192.168.88.1', ['ether2', 'ether3', 'ether4']);
  expect(store.candidates.get('192.168.88.1')).toEqual(['ether2', 'ether3', 'ether4']);
  store.close();
});

test('candidates.set menimpa nilai sebelumnya untuk kunci yang sama', () => {
  const store = openRotationStore(tmpFile());
  store.candidates.set('192.168.88.1', ['ether2']);
  store.candidates.set('192.168.88.1', ['ether3', 'ether4']);
  expect(store.candidates.get('192.168.88.1')).toEqual(['ether3', 'ether4']);
  store.close();
});

test('kunci router berbeda tersimpan terpisah', () => {
  const store = openRotationStore(tmpFile());
  store.candidates.set('192.168.88.1', ['ether2']);
  store.candidates.set('192.168.88.2', ['ether3']);
  expect(store.candidates.get('192.168.88.1')).toEqual(['ether2']);
  expect(store.candidates.get('192.168.88.2')).toEqual(['ether3']);
  store.close();
});
```

(`tmpFile()` = helper lokal file di direktori sementara tes, pola sama dengan `draft-store.test.ts` yang sudah ada — baca berkas itu untuk helper persisnya, jangan menulis ulang. `routerKey` di store ini SEPENUHNYA string opak — store TIDAK tahu dan TIDAK peduli bentuknya (IP, identitas, atau apa pun); contoh di atas memakai literal IP hanya demi keterbacaan tes, bukan kontrak. Bentuk SEBENARNYA — identitas router `identity::board`, BUKAN alamat IP — diputuskan pemilik 2026-12-13 dan didokumentasikan di Catatan Implementer butir 3 (bukan butir 4, yang soal `clearArp`); task 4/6 yang mengisi nilai `routerKey` dengan bentuk itu, bukan task ini.)

- [ ] **Step 3: Jalankan, pastikan gagal**

Run: `bun run --cwd desktop test -- rotation-store`
Expected: FAIL — modul tidak ditemukan.

- [ ] **Step 4: Implementasikan `rotation-store.ts` — bagian `candidates`**

```ts
import { DatabaseSync } from 'node:sqlite';
import type { RotationJournal } from '@countrylock/router';

export interface RotationStore {
  candidates: { get(routerKey: string): string[] | null; set(routerKey: string, candidates: string[]): void };
  journal: {
    get(routerKey: string): RotationJournal | null;
    set(routerKey: string, journal: RotationJournal): void;
    clear(routerKey: string): void;
  };
  close(): void;
}

const BUSY_TIMEOUT_MS = 5000;

export function openRotationStore(file: string): RotationStore {
  // Pola PERSIS openDraftStore: DatabaseSync, PRAGMA busy_timeout, PRAGMA journal_mode = WAL,
  // CREATE TABLE IF NOT EXISTS router_interface_candidates (
  //   router_key TEXT PRIMARY KEY NOT NULL,
  //   json TEXT NOT NULL,
  //   updated_at TEXT NOT NULL
  // ).
  // candidates.get: SELECT json WHERE router_key = ?, JSON.parse, bukan array -> null (gagal tertutup, bukan throw).
  // candidates.set: INSERT ... ON CONFLICT(router_key) DO UPDATE (atau DELETE+INSERT dalam satu statement) -- SATU
  // baris per router_key, isi SELURUHNYA diganti (bukan digabung dengan daftar lama).
}
```

- [ ] **Step 5: Jalankan, pastikan lulus**

Run: `bun run --cwd desktop test -- rotation-store`
Expected: PASS

- [ ] **Step 6: Tambah tes — baris tersimpan dengan JSON rusak tidak melempar, diperlakukan sebagai belum pernah disimpan**

```ts
test('candidates: JSON tersimpan rusak diperlakukan sebagai belum ada, bukan melempar', () => {
  const file = tmpFile();
  const store = openRotationStore(file);
  store.close();
  // Tulis baris rusak langsung lewat koneksi SQLite baru, lalu buka ulang via openRotationStore dan
  // pastikan candidates.get() mengembalikan null tanpa melempar.
});
```

- [ ] **Step 7: Tulis tes gagal — bagian `journal`: `get` null untuk router belum dikenal, `set` lalu `get` mengembalikan nilai sama, `clear` menghapusnya, DAN bertahan lewat buka-tutup ulang berkas yang sama (persistensi lintas restart — review focus)**

```ts
test('journal.get: null untuk router tanpa transaksi berjalan', () => {
  const store = openRotationStore(tmpFile());
  expect(store.journal.get('192.168.88.1')).toBeNull();
  store.close();
});

test('journal.set lalu get: mengembalikan nilai sama', () => {
  const store = openRotationStore(tmpFile());
  const entry = { from: 'ether2', to: 'ether3', bridge: 'BridgeAll', startedAt: '2026-12-13T00:00:00.000Z' };
  store.journal.set('192.168.88.1', entry);
  expect(store.journal.get('192.168.88.1')).toEqual(entry);
  store.close();
});

test('journal.clear: menghapus jurnal', () => {
  const store = openRotationStore(tmpFile());
  store.journal.set('192.168.88.1', { from: 'ether2', to: 'ether3', bridge: 'BridgeAll', startedAt: '2026-12-13T00:00:00.000Z' });
  store.journal.clear('192.168.88.1');
  expect(store.journal.get('192.168.88.1')).toBeNull();
  store.close();
});

test('journal bertahan lewat buka-tutup ulang berkas yang sama (simulasi restart aplikasi)', () => {
  const file = tmpFile();
  const entry = { from: 'ether2', to: 'ether3', bridge: 'BridgeAll', startedAt: '2026-12-13T00:00:00.000Z' };
  const first = openRotationStore(file);
  first.journal.set('192.168.88.1', entry);
  first.close();
  const second = openRotationStore(file); // berkas yang SAMA, instance BARU -- mensimulasikan restart
  expect(second.journal.get('192.168.88.1')).toEqual(entry);
  second.close();
});
```

- [ ] **Step 8: Implementasikan bagian `journal` — tabel `router_rotation_journal (router_key TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL, updated_at TEXT NOT NULL)`, pola `get`/`set` sama dengan `candidates`, `clear` = `DELETE FROM router_rotation_journal WHERE router_key = ?`**

- [ ] **Step 9: Jalankan seluruh tes desktop**

Run: `bun run --cwd desktop test`
Expected: PASS

- [ ] **Step 10: Commit**

```bash
git add desktop/src/main/router/rotation-store.ts desktop/src/main/router/rotation-store.test.ts
git commit -m "feat(countrylock): penyimpanan lokal kandidat interface dan jurnal rotasi per router, persisten (fase 6 potongan)"
```

---

## Task 4: Layanan rotasi (transaksi berjurnal, gerbang sibuk gabungan)

**Files:**
- Create: `desktop/src/main/router/rotation-service.ts`
- Create: `desktop/src/main/router/rotation-service.test.ts`

**Interfaces:**
- Consumes: `planSwitch`, `detectDrift`, `RotationStep`, `RotationJournal`, `RotationResult`, `RotationStatus`, `RouterInterface` (task 1, `@countrylock/router`); `listInterfaces`, `listBridgePorts`, `addBridgePort`, `removeBridgePort`, `clearArp`, `listBridgeHosts` (task 2); `RotationStore` (task 3, mencakup `candidates` DAN `journal`, dikunci STRING OPAK — bukan dua store terpisah, dan tak peduli makna string kuncinya, lihat Catatan butir 4).
- Produces: `RotationServiceDeps { rest: { listInterfaces; listBridgePorts; addBridgePort; removeBridgePort; clearArp; listBridgeHosts }; store: RotationStore; tryAcquire(): boolean; release(): void; computerPort(options: ProbeRouterOptions): Promise<string | null> }` (TANPA `bridgeName` — lihat Catatan butir 4, kini parameter PER PANGGILAN bukan dependensi konstruksi); `createRotationService(deps: RotationServiceDeps): { interfaces(options: ProbeRouterOptions): Promise<RouterInterface[]>; switchTo(options: ProbeRouterOptions, routerKey: string, bridgeName: string, target: string): Promise<RotationResult>; status(options: ProbeRouterOptions, routerKey: string, bridgeName: string): Promise<RotationStatus>; candidates(options: ProbeRouterOptions, routerKey: string, bridgeName: string): Promise<{ computerPort: string | null; selected: string[] }>; setCandidates(routerKey: string, bridgeName: string, selected: string[]): void }`.

**Catatan penting (temuan review plan — LIMA perbaikan dari draf plan sebelumnya, ditemukan lewat empat putaran `advisor()`):**
1. `switchTo` dan `status` SEKARANG KEDUANYA menerima `options: ProbeRouterOptions` dan `routerKey: string` sebagai parameter (bukan disuntik sekali saat `createRotationService` dipanggil) — kredensial router dapat berubah antar panggilan (rotasi kredensial langkah 4 dapat mengganti sandi kapan saja), jadi options harus diresolusi FRESH tiap panggilan oleh pemanggil (task 6), persis seperti pola `routerSync*` yang sudah ada di `ipc.ts` yang juga menerima `options` tiap panggilan, bukan sekali di awal.
2. `tryAcquire()`/`release()` MENGGANTIKAN `acquireRouterWrite()`/`releaseRouterWrite()` yang disebut draf plan sebelumnya. TEMUAN REVIEW PLAN (diverifikasi lewat pembacaan `ipc.ts` langsung, bukan tebakan): predikat sibuk yang BENAR untuk rotasi BUKAN `acquireRouterWrite() && !isInjectBusy()` (draf sebelumnya) — `ipc.ts` SUDAH punya predikat gabungan yang lebih luas dan sudah terverifikasi, `routerSyncBusy()` (`isInjectBusy() || deps.multi.isRunning() || routerApplyInFlight || networkApplyPending || deps.network.status().busy`), dipakai `routerSync*` (langkah 3) untuk alasan yang SAMA. `tryAcquire()` (task 6) WAJIB dibangun di atasnya, bukan predikat baru yang lebih sempit.
3. **`status()` SEBAIKNYA membersihkan jurnal basi saat router SUDAH SAMA dengan tujuan jurnal** (`journal.to === activePort` setelah `listBridgePorts` dibaca ulang) — kasus rekonsiliasi "sama dengan tujuan" (lawan dari "diverged"/"half" yang sudah diuji step 12-13): transaksi SEBENARNYA sudah berhasil (mis. verifikasi langkah terakhir `switchTo` gagal karena jaringan terputus SESAAT SETELAH router benar-benar berpindah), jadi jurnal yang tersisa adalah informasi BASI, bukan drift nyata. Tambahkan langkah ini ke `status()` (step 13-15 di bawah): bila `detectDrift` hasilnya `'none'` DAN `journal` ada, hapus jurnal sebelum mengembalikan `{ ..., journal: null }`.
4. **`bridgeName` BUKAN dependensi konstruksi (`deps.bridgeName()`) — SEKARANG parameter PER PANGGILAN pada `switchTo`/`status`/`candidates`/`setCandidates`.** TEMUAN REVIEW PLAN (putaran `advisor()` ketiga): bridge Mode Tunggal bergantung Merk mana yang aktif (`ClProfile.modes.single.interfaceBridge`, `shared/countrylock-bundle.ts`), dan proses utama hanya tahu Merk mana lewat `brandId` yang dikirim RENDERER per panggilan (task 6, dari `currentBundleOptions(brandId)`) — jadi `bridgeName` tak dapat disuntik SEKALI saat `createRotationService` dibangun di `index.ts` (berbeda Merk pada bundel yang sama bisa punya `interfaceBridge` berbeda). Konsekuensi untuk store (task 3): kunci penyimpanan candidate/journal adalah STRING OPAK yang dibentuk layanan ini sebagai `` `${routerKey}:${bridgeName}` `` (BUKAN `routerKey` saja) — supaya dua Merk dengan bridge Mode Tunggal berbeda pada router yang SAMA tidak saling menimpa daftar kandidat atau jurnal satu sama lain. Task 3 TIDAK PERLU diubah (store-nya sudah menerima string kunci apa pun, tanpa tahu atau peduli maknanya) — hanya cara task 4 MEMANGGIL store yang berubah.
5. **`interfaces()` WAJIB memanggil `rest.listInterfaces` (task 2) — draf plan sebelumnya hanya memanggil `rest.listBridgePorts` + `rest.listBridgeHosts`, yang TIDAK PERNAH memuat interface yang belum jadi port bridge apa pun (mis. `ether3` bebas, justru kandidat rotasi yang paling relevan) DAN tidak membawa `running`/`type` yang `RouterInterface` butuhkan.** TEMUAN REVIEW PLAN (putaran `advisor()` keempat): `listInterfaces` SUDAH ADA di task 2 (mengembalikan persis bentuk `RouterInterface` minus `bridge`, lihat Produces task 2) tetapi draf sebelumnya lupa menyertakannya di `RotationServiceDeps.rest` task ini. `rest.listBridgeHosts` TETAP dipakai, tapi HANYA di dalam `computerPort()` (resolusi MAC adaptor Ethernet komputer lewat tabel host bridge, task 6 step 8) — BUKAN di `interfaces()`, yang sumber MAC/nama/status-nya adalah `/rest/interface` sendiri, sebuah konsep BERBEDA dari tabel host/ARP.

- [ ] **Step 0: Tambahkan helper privat `storeKey(routerKey: string, bridgeName: string): string { return `${routerKey}:${bridgeName}`; }` di `rotation-service.ts` — dipakai SEMUA pemanggilan `store.journal.*`/`store.candidates.*` di task ini, GANTI setiap `routerKey` telanjang di langkah-langkah di bawah dengan `storeKey(routerKey, bridgeName)`.**

- [ ] **Step 1: Baca `desktop/src/main/router/service.ts` dan `desktop/src/main/router/credential-rotation.ts` penuh untuk pola "layanan yang disuntik dependensi" dan transaksi multi-langkah yang sudah ada di modul ini**

- [ ] **Step 2: Tulis tes gagal — transaksi sukses penuh: jurnal ditulis, add, remove (hanya bridge yang sama), clear-arp, verifikasi, jurnal dihapus**

```ts
test('switchTo: transaksi sukses menulis jurnal lalu menghapusnya setelah verifikasi', async () => {
  const fakeRest = createFakeRotationRest({ ports: [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
  ] });
  const store = openRotationStore(tmpFile()); // store NYATA (task 3), berkas sementara -- bukan tiruan di memori
  const deps = { rest: fakeRest, store, tryAcquire: () => true, release: vi.fn(), computerPort: async () => 'ether5' };
  const service = createRotationService(deps);
  const result = await service.switchTo({ host: '192.168.88.1', username: 'admin', password: '' }, '192.168.88.1', 'BridgeAll', 'ether3');
  expect(result).toEqual({ ok: true, active: 'ether3' });
  expect(store.journal.get('192.168.88.1:BridgeAll')).toBeNull(); // kunci GABUNGAN routerKey:bridgeName (Catatan butir 4) -- jurnal dihapus setelah verifikasi
  expect(deps.release).toHaveBeenCalledTimes(1);
  store.close();
});

test('switchTo: target SUDAH aktif -> sukses seketika TANPA menulis jurnal dan TANPA memanggil addBridgePort/removeBridgePort (temuan review plan, putaran advisor() kelima)', async () => {
  const fakeRest = createFakeRotationRest({ ports: [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether3' }, // target SUDAH aktif
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
  ] });
  const store = openRotationStore(tmpFile());
  const deps = { rest: fakeRest, store, tryAcquire: () => true, release: vi.fn(), computerPort: async () => 'ether5' };
  const service = createRotationService(deps);
  const result = await service.switchTo({ host: '192.168.88.1', username: 'admin', password: '' }, '192.168.88.1', 'BridgeAll', 'ether3');
  expect(result).toEqual({ ok: true, active: 'ether3' });
  expect(store.journal.get('192.168.88.1:BridgeAll')).toBeNull(); // tak pernah ditulis sama sekali, bukan ditulis-lalu-dihapus
  expect(fakeRest.addCount()).toBe(0); // signature persis helper diputuskan implementer (step 2), penghitung panggilan add/remove perlu ditambahkan ke createFakeRotationRest bila belum ada
  expect(fakeRest.removeCount()).toBe(0);
  expect(deps.release).toHaveBeenCalledTimes(1);
  store.close();
});
```

(`createFakeRotationRest` = test double LOKAL berkas ini yang mengimplementasikan keempat method `rest`, signature persisnya diputuskan implementer mengikuti kebutuhan tes di task ini. `openRotationStore`/`tmpFile` dari task 3 — pakai STORE NYATA di berkas sementara untuk tiap tes, bukan tiruan di memori, karena perilaku persistensi store itulah yang diuji task 3 dan HARUS tetap benar saat dipakai lewat layanan ini.)

- [ ] **Step 3: Jalankan, pastikan gagal**

Run: `bun run --cwd desktop test -- rotation-service`
Expected: FAIL

- [ ] **Step 4: Implementasikan `createRotationService` — jalur sukses**

Urutan PERSIS spek §5.2 (`key = storeKey(routerKey, bridgeName)`, Step 0): (1) `deps.tryAcquire()` — gagal (`false`) → kembalikan `{ ok:false, outcome:'busy' }` SEGERA, tanpa menyentuh REST; (2) `deps.computerPort(options)` — `null` → `{ ok:false, outcome:'unreachable' }` (tanpa port komputer yang diketahui, transaksi tak dapat dijalankan dengan aman), lepas `tryAcquire` lewat `finally` sejak titik ini; (3) `rest.listBridgePorts(options)` gagal → `{ ok:false, outcome:'unreachable' }`; (4) `plan = planSwitch(target, ports, computerPort, bridgeName)` (task 1) — **bila `plan.length === 0` (target SUDAH aktif, tak ada yang perlu diubah; task 1 Step 6), LOMPAT LANGSUNG ke `{ ok: true, active: target }` TANPA menulis jurnal sama sekali** (PERBAIKAN REVIEW PLAN, putaran `advisor()` kelima — draf sebelumnya menulis jurnal SEBELUM memanggil `planSwitch`, lalu menjalankan rencana yang bisa jadi kosong; urutan di sini membalik keduanya supaya jurnal TIDAK PERNAH ditulis untuk transaksi yang sebenarnya tidak melakukan apa-apa); (5) (`plan.length > 0`) tulis `RotationJournal { from: <port non-komputer SAAT INI di bridgeName, dari hasil langkah 3>, to: target, bridge: bridgeName, startedAt: <ISO sekarang> }` ke `store.journal.set(key, ...)`; (6) jalankan tiap `RotationStep` di `plan` secara BERURUTAN lewat `rest.addBridgePort`/`removeBridgePort`/`clearArp` — gagal di langkah mana pun → `{ ok:false, outcome:'unreachable' }`, jurnal TETAP ADA (lihat step 10); (7) `rest.listBridgePorts(options)` ulang untuk verifikasi, `detectDrift(ports, target, computerPort, bridgeName)` (task 1) HARUS `'none'` → sukses, selain itu `{ ok:false, outcome:'verify-failed' }` (jurnal TETAP ADA); (8) hapus jurnal (`store.journal.clear(key)`); (9) `deps.release()` di `finally` (SELALU, apa pun hasil langkah 2-8).

- [ ] **Step 5: Jalankan, pastikan lulus**

Run: `bun run --cwd desktop test -- rotation-service`
Expected: PASS

- [ ] **Step 6: Tulis tes gagal — `tryAcquire` mengembalikan `false` (dipegang jalur tulis router lain ATAU inject berjalan — keduanya diuji lewat test double `tryAcquire` yang SAMA, karena layanan ini tidak tahu/tidak perlu tahu ALASAN gerbang menolak)**

```ts
test('switchTo: tryAcquire false -> busy tanpa menyentuh REST', async () => {
  const fakeRest = createFakeRotationRest({ ports: [] });
  const store = openRotationStore(tmpFile());
  const deps = { rest: fakeRest, store, tryAcquire: () => false, release: vi.fn(), computerPort: async () => 'ether5' };
  const service = createRotationService(deps);
  const result = await service.switchTo({ host: '192.168.88.1', username: 'admin', password: '' }, '192.168.88.1', 'BridgeAll', 'ether3');
  expect(result).toEqual({ ok: false, outcome: 'busy' });
  expect(fakeRest.requestCount()).toBe(0);
  expect(deps.release).not.toHaveBeenCalled(); // tak pernah acquire -> tak pernah release
  store.close();
});
```

- [ ] **Step 7: Jalankan, pastikan lulus (implementasi step 4 sudah menangani ini bila urutan benar)**

Run: `bun run --cwd desktop test -- rotation-service`
Expected: PASS

- [ ] **Step 8: Tulis tes gagal — panggilan ganda selagi transaksi berjalan ditolak `busy` (A3) lewat `tryAcquire` yang STATEFUL (meniru perilaku `acquireRouterWrite` nyata: `true` sekali, lalu `false` sampai `release` dipanggil)**

```ts
test('switchTo: panggilan kedua selagi transaksi pertama berjalan ditolak busy', async () => {
  const fakeRest = createSlowFakeRotationRest({ ports: [] }); // menunda addBridgePort sampai diizinkan lanjut
  const store = openRotationStore(tmpFile());
  let acquired = false;
  const deps = {
    rest: fakeRest, store,
    tryAcquire: () => { if (acquired) return false; acquired = true; return true; },
    release: () => { acquired = false; },
    computerPort: async () => 'ether5',
  };
  const service = createRotationService(deps);
  const first = service.switchTo({ host: '192.168.88.1', username: 'admin', password: '' }, '192.168.88.1', 'BridgeAll', 'ether3'); // belum resolve
  const second = await service.switchTo({ host: '192.168.88.1', username: 'admin', password: '' }, '192.168.88.1', 'BridgeAll', 'ether4');
  expect(second).toEqual({ ok: false, outcome: 'busy' });
  fakeRest.release();
  await first;
  store.close();
});
```

- [ ] **Step 9: Jalankan, pastikan lulus**

Run: `bun run --cwd desktop test -- rotation-service`
Expected: PASS

- [ ] **Step 10: Tulis tes gagal — kegagalan di langkah `removeBridgePort` menyisakan jurnal (A1, review focus)**

```ts
test('switchTo: gagal di tengah (remove gagal) menyisakan jurnal', async () => {
  const fakeRest = createFakeRotationRest({ ports: [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
  ], failRemove: true });
  const store = openRotationStore(tmpFile());
  const deps = { rest: fakeRest, store, tryAcquire: () => true, release: vi.fn(), computerPort: async () => 'ether5' };
  const service = createRotationService(deps);
  const result = await service.switchTo({ host: '192.168.88.1', username: 'admin', password: '' }, '192.168.88.1', 'BridgeAll', 'ether3');
  expect(result.ok).toBe(false);
  expect(store.journal.get('192.168.88.1:BridgeAll')).toEqual({ from: 'ether2', to: 'ether3', bridge: 'BridgeAll', startedAt: expect.any(String) });
  store.close();
});
```

- [ ] **Step 11: Jalankan, pastikan lulus**

Run: `bun run --cwd desktop test -- rotation-service`
Expected: PASS

- [ ] **Step 12: Tulis tes gagal — `status()` melaporkan `drift` dari jurnal basi (rekonsiliasi saat halaman dibuka, lewat store NYATA agar persistensi task 3 ikut teruji di jalur ini)**

```ts
test('status: jurnal basi tersisa dari transaksi gagal sebelumnya dilaporkan sebagai drift', async () => {
  const store = openRotationStore(tmpFile());
  store.journal.set('192.168.88.1:BridgeAll', { from: 'ether2', to: 'ether3', bridge: 'BridgeAll', startedAt: '2026-12-13T00:00:00.000Z' });
  const fakeRest = createFakeRotationRest({ ports: [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
  ] });
  const deps = { rest: fakeRest, store, tryAcquire: () => true, release: vi.fn(), computerPort: async () => 'ether5' };
  const service = createRotationService(deps);
  const status = await service.status({ host: '192.168.88.1', username: 'admin', password: '' }, '192.168.88.1', 'BridgeAll');
  expect(status.journal).not.toBeNull();
  expect(status.drift).toBe('diverged'); // masih di 'ether2' (from), bukan 'ether3' (to)
  store.close();
});
```

- [ ] **Step 13: Jalankan, pastikan lulus (implementasi `status()` memanggil `rest.listBridgePorts` + `detectDrift` dengan `intendedPort = journal?.to ?? null`; `status()` TIDAK melewati `tryAcquire` — membaca status tidak menulis apa pun, jadi tidak butuh mutex)**

Run: `bun run --cwd desktop test -- rotation-service`
Expected: PASS

- [ ] **Step 14: Tulis tes gagal — `status()` membersihkan jurnal basi yang router-nya SUDAH sama dengan tujuan jurnal (Catatan penting butir 3 di atas)**

```ts
test('status: jurnal yang router-nya sudah sampai di tujuan dibersihkan, bukan dilaporkan drift', async () => {
  const store = openRotationStore(tmpFile());
  store.journal.set('192.168.88.1:BridgeAll', { from: 'ether2', to: 'ether3', bridge: 'BridgeAll', startedAt: '2026-12-13T00:00:00.000Z' });
  const fakeRest = createFakeRotationRest({ ports: [
    { id: '*1', bridge: 'BridgeAll', interface: 'ether3' }, // SUDAH di 'ether3' (tujuan jurnal), bukan 'ether2' (asal)
    { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
  ] });
  const deps = { rest: fakeRest, store, tryAcquire: () => true, release: vi.fn(), computerPort: async () => 'ether5' };
  const service = createRotationService(deps);
  const status = await service.status({ host: '192.168.88.1', username: 'admin', password: '' }, '192.168.88.1', 'BridgeAll');
  expect(status.drift).toBe('none');
  expect(status.journal).toBeNull();
  expect(store.journal.get('192.168.88.1:BridgeAll')).toBeNull(); // dibersihkan, bukan sekadar disembunyikan dari hasil
  store.close();
});
```

- [ ] **Step 15: Jalankan, pastikan gagal lalu implementasikan (bila `detectDrift(...) === 'none'` DAN jurnal ada, panggil `store.journal.clear(key)` sebelum mengembalikan `journal: null`) sampai lulus**

Run: `bun run --cwd desktop test -- rotation-service`
Expected: FAIL kemudian PASS

- [ ] **Step 16: Implementasikan `interfaces(options)`, `candidates(options, routerKey, bridgeName)`/`setCandidates(routerKey, bridgeName, selected)`**

`interfaces(options)` — panggil `rest.listInterfaces(options)` (task 2, sumber nama/`running`/`mac`/`type`) DAN `rest.listBridgePorts(options)` (task 2, sumber keanggotaan bridge), susun `Map<string, string>` nama-interface→bridge dari hasil `listBridgePorts`, lalu kembalikan daftar `RouterInterface[]` (task 1) dari `listInterfaces` dengan field `bridge` diisi dari map itu (tak ketemu di map = `null`, belum jadi port bridge apa pun); SALAH SATU dari kedua REST gagal → kembalikan `[]` (sesuai pola `Outcome`-tanpa-`throw`, TANPA membuat varian error baru — pemanggil UI (task 7) sudah menangani daftar kosong sebagai "belum dapat memuat"); TANPA `bridgeName` (daftar interface tak bergantung Merk, lihat Catatan task 5 butir 2) dan TANPA `rest.listBridgeHosts` (itu HANYA untuk `computerPort()`, lihat Catatan butir 5). `candidates(options, routerKey, bridgeName)` delegasi ke `store.candidates.get(storeKey(routerKey, bridgeName))` untuk daftar tersimpan, DAN memanggil `deps.computerPort(options)` fresh untuk `computerPort` (BUKAN nilai lama tersimpan — konsisten dengan `switchTo`/`status` yang selalu membaca router fresh, prinsip "router sumber kebenaran"). `setCandidates(routerKey, bridgeName, selected)` — delegasi tipis ke `store.candidates.set(storeKey(routerKey, bridgeName), selected)`, TANPA `options` (murni tulis ke store lokal, tak menyentuh router).

Tanpa tes baru untuk `setCandidates` (delegasi lurus); untuk `interfaces`/`candidates`, tambahkan tes gagal singkat bila implementer menilai perlu (opsional — kedua fungsi ini delegasi tipis tanpa logika transaksi, tak masuk Review Focus).

- [ ] **Step 17: Jalankan seluruh tes desktop**

Run: `bun run --cwd desktop test`
Expected: PASS

- [ ] **Step 18: Commit**

```bash
git add desktop/src/main/router/rotation-service.ts desktop/src/main/router/rotation-service.test.ts
git commit -m "feat(countrylock): layanan rotasi interface berjurnal dengan gerbang sibuk gabungan (fase 6 potongan)"
```

---

## Task 5: Jembatan v19 — kanal, kontrak, preload, fake-bridge

**Files:**
- Modify: `countrylock/src/bridge-channels.ts` (`BRIDGE_VERSION = 19`, `ROUTER_ROTATION_BRIDGE_VERSION = 19`, kanal `routerRotation*`)
- Modify: `countrylock/src/bridge-contract.ts` (`BRIDGE_ARGS.routerRotation*`, skema zod)
- Modify: `countrylock/src/bridge-contract.test.ts`
- Modify: `desktop/src/preload/index.ts` (`window.qcBridge.routerRotation`)
- Modify: `web/src/modules/countrylock/fake-bridge.ts`

**Interfaces:**
- Consumes: `RotationResult`, `RotationStatus` — SUDAH didefinisikan `countrylock/src/router/types.ts` oleh task 1 (bukan di `desktop/`), diimpor `bridge-contract.ts` dari `@countrylock/router` seperti `ApplyPlanResult`; keduanya plain object JSON-aman, jadi tak butuh transformasi apa pun untuk lewat jembatan.
- Produces: kanal `qc:routerRotation:interfaces|candidates|setCandidates|switchTo|status`, didaftarkan di `BRIDGE_CHANNELS`; bentuk `window.qcBridge.routerRotation` yang dipakai task 6 (preload) dan task 7 (`useRouterRotation`) — DEKLARASI EKSPLISIT (temuan review plan, putaran `advisor()` keempat: draf sebelumnya hanya menyuruh "ikuti pola yang sudah ada" tanpa signature persis):
```ts
interface QcBridgeRouterRotation {
  interfaces(): Promise<RouterInterface[]>;
  candidates(brandId: string): Promise<{ computerPort: string | null; selected: string[] }>;
  setCandidates(brandId: string, selected: string[]): Promise<void>;
  switchTo(brandId: string, target: string): Promise<RotationResult>;
  status(brandId: string): Promise<RotationStatus | null>; // null = tak ada bundel/brandId aktif (task 6 Catatan butir 2), BUKAN status drift palsu
}
```
`interfaces()` TANPA argumen (tak bergantung Merk, lihat task 6 Catatan butir 2); `candidates`/`setCandidates`/`switchTo`/`status` SEMUA menerima `brandId: string` sebagai argumen PERTAMA.

- [ ] **Step 1: Baca blok komentar versi di `bridge-channels.ts` (baris 4-16) dan pola kanal `routerSync*`/`router*` yang sudah ada sebagai contoh persis**

- [ ] **Step 2: Tambah baris versi baru ke komentar `BRIDGE_VERSION`, naikkan nilainya**

```ts
/**
 * ...(baris lama tetap)... v19: `routerRotation` (rotasi interface Mode Tunggal, fase 6 potongan): pindah port
 * aktif ke router jump tanpa colok-cabut kabel; di jembatan lama baris Interface tidak tampil, `UI_MIN_BRIDGE_VERSION`
 * tidak naik.
 */
export const BRIDGE_VERSION = 19;
```

- [ ] **Step 3: Tambah konstanta dan kanal**

```ts
// Rotasi interface Mode Tunggal (jembatan v19, `ROUTER_ROTATION_BRIDGE_VERSION`). Grup kanal "routerRotation"
// terpisah dari "router" (hanya-baca, v15) dan "routerSync" (terapkan selisih, v18).
export const ROUTER_ROTATION_BRIDGE_VERSION = 19;
```
dan di `BRIDGE_CHANNELS`:
```ts
routerRotationInterfaces: 'qc:routerRotation:interfaces',
routerRotationCandidates: 'qc:routerRotation:candidates',
routerRotationSetCandidates: 'qc:routerRotation:setCandidates',
routerRotationSwitchTo: 'qc:routerRotation:switchTo',
routerRotationStatus: 'qc:routerRotation:status',
```

**Catatan (temuan review plan — DUA perbaikan):**
1. **Renderer TIDAK PERNAH mengirim `ProbeRouterOptions`/kredensial lewat jembatan** (sandi tak boleh sampai ke renderer sama sekali, A2) — proses utama (task 6) sudah tahu kredensial dari bundel/kredensial store sendiri.
2. **Renderer WAJIB mengirim `brandId`** (id Merk yang sedang dipilih di form perangkat tunggal) pada SEMUA kanal `routerRotation*` kecuali `interfaces` (yang hanya baca daftar interface router, tak bergantung Merk). TEMUAN REVIEW PLAN: draf sebelumnya mengasumsikan proses utama tahu "profil/bridge AKTIF saat itu" sendiri — DIVERIFIKASI SALAH lewat pembacaan kode (`desktop/src/main/inject-runner.ts` `findProfile(bundle, driver, brandId?)`): proses utama TIDAK menyimpan state "profil aktif" di mana pun; setiap panggilan `inject.run` menerima `brandId` dari renderer PER PANGGILAN, bukan dari state tersimpan. `ClProfile.modes.single.interfaceBridge` (`shared/countrylock-bundle.ts`) ADA dan bentuknya benar, tetapi proses utama butuh `brandId` untuk tahu `ClProfile` MANA yang harus dibaca — jadi `routerKey` (identitas router — `identity::board` hasil `probeRouter`, BUKAN `bundle.settings.router.ip`, keputusan pemilik 2026-12-13 di Catatan Implementer butir 3) TETAP diresolusi proses utama sendiri TANPA `brandId` (sama untuk semua Merk pada router yang sama), tetapi `bridgeName` (bridge Mode Tunggal Merk tertentu) WAJIB diresolusi dari `brandId` yang dikirim renderer, lookup `bundle.settings.profiles.find(p => p.brandId === brandId)?.modes.single.interfaceBridge`.

- [ ] **Step 4: Tulis tes gagal `bridge-contract.test.ts` — `BRIDGE_ARGS.routerRotationSwitchTo` menolak nama interface tak sah DAN `brandId` tak sah**

```ts
test('BRIDGE_ARGS.routerRotationSwitchTo menolak nama interface dengan karakter tak sah', () => {
  expect(() => BRIDGE_ARGS.routerRotationSwitchTo.parse(['brand-1', 'ether3; DROP'])).toThrow();
});

test('BRIDGE_ARGS.routerRotationSwitchTo menolak brandId lebih dari BRAND_ID_MAX karakter', () => {
  expect(() => BRIDGE_ARGS.routerRotationSwitchTo.parse(['x'.repeat(101), 'ether3'])).toThrow();
});

test('BRIDGE_ARGS.routerRotationSetCandidates menolak daftar lebih dari batas wajar', () => {
  const tooMany = Array.from({ length: 65 }, (_, i) => `ether${i}`);
  expect(() => BRIDGE_ARGS.routerRotationSetCandidates.parse(['brand-1', tooMany])).toThrow();
});
```

- [ ] **Step 5: Jalankan, pastikan gagal**

Run: `bun run --cwd countrylock test -- bridge-contract`
Expected: FAIL

- [ ] **Step 6: Implementasikan skema zod di `BRIDGE_ARGS`**

```ts
const InterfaceNameSchema = z.string().regex(/^[a-zA-Z0-9-]{1,32}$/);
// BRAND_ID_MAX = 100, sama dengan `shared/countrylock-bundle.ts` -- impor konstanta itu, jangan menyalin angka.
const BrandIdSchema = z.string().min(1).max(BRAND_ID_MAX);

// ...
routerRotationInterfaces: z.tuple([]), // tanpa brandId -- daftar interface tak bergantung Merk
routerRotationCandidates: z.tuple([BrandIdSchema]),
routerRotationSetCandidates: z.tuple([BrandIdSchema, z.array(InterfaceNameSchema).max(64)]),
routerRotationSwitchTo: z.tuple([BrandIdSchema, InterfaceNameSchema]),
routerRotationStatus: z.tuple([BrandIdSchema]),
```

(Batas 64 pada `setCandidates` adalah pilihan implementer — router jump wajar punya puluhan port fisik maksimal, bukan ratusan; sesuaikan bila router uji nyata punya lebih.)

- [ ] **Step 7: Jalankan, pastikan lulus**

Run: `bun run --cwd countrylock test -- bridge-contract`
Expected: PASS

- [ ] **Step 8: Tambah properti `routerRotation` ke `IpcDeps`/kontrak jembatan yang dipakai `preload/index.ts` dan `fake-bridge.ts`, mengikuti pola `router`/`routerSync` yang sudah ada di kedua berkas**

Tanpa tes baru (pola mekanis, diperiksa lewat tes integrasi task 6).

- [ ] **Step 9: Jalankan seluruh tes countrylock dan desktop**

Run: `bun run --cwd countrylock test && bun run --cwd desktop test`
Expected: PASS

- [ ] **Step 10: Commit**

```bash
git add countrylock/src/bridge-channels.ts countrylock/src/bridge-contract.ts countrylock/src/bridge-contract.test.ts desktop/src/preload/index.ts web/src/modules/countrylock/fake-bridge.ts
git commit -m "feat(countrylock): jembatan v19 routerRotation (fase 6 potongan)"
```

---

## Task 6: Wiring `ipc.ts`/`index.ts` — handler, gerbang sibuk gabungan, resolusi opsi/identitas/bridge nyata

**PENTING (temuan review plan): task ini TIDAK LAGI memuat rotasi otomatis pasca-inject (G6) — draf plan sebelumnya menaruhnya di sini DAN di task 8 sekaligus, berisiko dijalankan dua kali atau di tempat yang tidak tahu mode (Single/Multi) maupun kandidat lokal. G6 SEKARANG SEPENUHNYA di task 8 (renderer, `use-country-lock.ts`, lewat `bridge.routerRotation.switchTo`), sesuai spek §5.2: proses utama hanya menyediakan layanan rotasi; RENDERER yang memutuskan KAPAN memanggilnya, karena hanya renderer yang tahu mode sesi (Single/Multi) dan index kandidat yang sedang berjalan.**

**Files:**
- Modify: `desktop/src/main/ipc.ts` (daftarkan handler `routerRotation*`, tambahkan `rotationService` ke `IpcDeps`)
- Modify: `desktop/src/main/ipc.test.ts` (atau berkas tes `wiring.test.ts` yang sudah ada — cek konvensi)
- Modify: `desktop/src/main/index.ts` (buat `createRotationService` dengan dependensi NYATA: gerbang gabungan, resolusi opsi/kredensial, deteksi port komputer, nama bridge profil aktif)

**Interfaces:**
- Consumes: `createRotationService` (task 4); `routerSyncBusy()`, `acquireRouterWrite`/`releaseRouterWrite` (SUDAH ADA, `ipc.ts` — lihat Catatan di bawah); `listBridgeHosts` (task 2, untuk deteksi port komputer); `routerSyncOptionsFromBundle`, `createRouterCredentialStore`/`routerCredentials`, `macKey` (SUDAH ADA — `router-sync.ts`/`router-credential-store.ts`/`network/service.ts`).
- Produces: handler `ipcMain.handle(BRIDGE_CHANNELS.routerRotation*, ...)`.

**Catatan penting (temuan review plan — DUA perbaikan, keduanya diverifikasi lewat pembacaan kode langsung sebelum ditulis, bukan tebakan):**
1. **`canWriteRouter()` dibangun di atas `routerSyncBusy()` yang SUDAH ADA** (closure lokal `registerIpc`, `ipc.ts` baris ~379: `isInjectBusy() || deps.multi.isRunning() || routerApplyInFlight || networkApplyPending || deps.network.status().busy`), BUKAN predikat baru yang hanya memeriksa `isInjectBusy()`. `routerSyncBusy()` BELUM diekspos ke `IpcHandle` — task ini menambahkannya sebagai method baru. Urutan WAJIB cek-dulu-klaim-belakangan: `function canWriteRouter(): boolean { if (routerSyncBusy()) return false; return acquireRouterWrite(); }` — BUKAN klaim-dulu-lepas-bila-sibuk (itu akan memanggil `releaseRouterWrite()` yang memicu `deps.onRouterApplyIdle?.()` secara KELIRU pada setiap percobaan yang ditolak, lihat komentar method itu di `ipc.ts` baris ~317).
2. **Proses utama TIDAK TAHU profil/Merk mana yang aktif** — diverifikasi lewat `desktop/src/main/inject-runner.ts`: `findProfile(bundle, driver, brandId?)` menerima `brandId` PER PANGGILAN dari renderer, proses utama TIDAK menyimpan "profil aktif" di state mana pun. Jadi `brandId` WAJIB dikirim renderer lewat jembatan (task 5) pada setiap panggilan `routerRotation*` kecuali `interfaces`; task ini (`currentBundleOptions(brandId)`) melakukan lookup `bundle.settings.profiles.find((p) => p.brandId === brandId)?.modes.single.interfaceBridge` dan meneruskan HASILNYA sebagai argumen `bridgeName: string` eksplisit ke `rotationService.switchTo`/`status`/`candidates`/`setCandidates` (task 4 TIDAK lagi punya dependensi konstruksi `deps.bridgeName()` — `bridgeName` sekarang parameter panggilan biasa, persis seperti `options`/`routerKey`; lihat task 4 Catatan butir 4). `routerKey` (identitas ROUTER, bukan Merk) diresolusi TANPA `brandId` (sama untuk semua Merk pada bundel yang sama) — TAPI resolusinya BUKAN lagi sekadar membaca `bundle.settings.router.ip` apa adanya: sejak keputusan pemilik 2026-12-13 (Catatan Implementer butir 3) `routerKey` adalah identitas router (`identity::board` dari `probeRouter`), dan `bundle.settings.router.ip` hanya dipakai sebagai ALAMAT untuk menyambung (`options.host`) serta kunci cache `resolveRouterKey` (task 6 step 8) — bukan lagi nilai `routerKey` itu sendiri.

- [ ] **Step 1: Baca bagian `ipc.ts` yang mendaftarkan handler `routerSync*` (sekitar baris 350-500, cari lewat `grep -n "routerSync" desktop/src/main/ipc.ts`) sebagai pola persis pendaftaran handler baru, dan baca ulang `routerSyncBusy`/`isInjectBusy`/`acquireRouterWrite`/`releaseRouterWrite` (sekitar baris 280-400) yang sudah dibaca penuh saat menyusun plan ini**

- [ ] **Step 2: Ekspos `canWriteRouter(): boolean` di `IpcHandle`, dibangun di atas `routerSyncBusy()` (Catatan butir 1 di atas). Tes gagal dulu:**

```ts
test('canWriteRouter: menolak saat inject berjalan, tanpa mengklaim mutex tulis router', () => {
  const handle = registerIpc({ ...baseDeps(), multi: { isInjecting: () => true, isRunning: () => true, ... } });
  expect(handle.canWriteRouter()).toBe(false);
  expect(handle.acquireRouterWrite()).toBe(true); // TIDAK terklaim oleh canWriteRouter -- ditolak SEBELUM mencoba klaim
});

test('canWriteRouter: menolak saat mutex tulis router sudah dipegang jalur lain', () => {
  const handle = registerIpc(baseDeps());
  handle.acquireRouterWrite(); // simulasikan routerSync manual sedang berjalan
  expect(handle.canWriteRouter()).toBe(false);
});

test('canWriteRouter: menerima saat semua kosong, lalu mengklaim (acquireRouterWrite berikutnya gagal)', () => {
  const handle = registerIpc(baseDeps());
  expect(handle.canWriteRouter()).toBe(true);
  expect(handle.acquireRouterWrite()).toBe(false); // sudah terklaim oleh canWriteRouter di atas
});

test('canWriteRouter: penolakan TIDAK memicu onRouterApplyIdle (beda dari klaim-lalu-lepas)', () => {
  const onRouterApplyIdle = vi.fn();
  const handle = registerIpc({ ...baseDeps(), onRouterApplyIdle, multi: { isInjecting: () => true, ... } });
  handle.canWriteRouter();
  expect(onRouterApplyIdle).not.toHaveBeenCalled();
});
```

- [ ] **Step 3: Jalankan, pastikan gagal, lalu implementasikan `canWriteRouter` persis sesuai Catatan butir 1 (cek `routerSyncBusy()` dulu, klaim belakangan — TANPA pernah memanggil `releaseRouterWrite()` pada percobaan yang ditolak), jalankan lagi sampai lulus**

Run: `bun run --cwd desktop test -- ipc`
Expected: FAIL kemudian PASS

- [ ] **Step 4: Tulis tes gagal — handler `routerRotationSwitchTo` menerima `brandId` dari renderer, meresolusi `bridgeName`/`options`/`routerKey` lewat `currentBundleOptions(brandId)`, dan meneruskan hasilnya**

```ts
test('routerRotationSwitchTo: meresolusi options/routerKey/bridgeName dari bundel + brandId, meneruskan hasil switchTo', async () => {
  const rotationService = { switchTo: vi.fn().mockResolvedValue({ ok: true, active: 'ether3' }) };
  const handle = registerIpc({ ...baseDeps(), rotationService, currentBundleOptions: vi.fn().mockResolvedValue({ options: { host: '192.168.88.1', username: 'admin', password: 'rahasia' }, routerKey: 'MikroTik::RB760iGS', bridgeName: 'BridgeAll' }) }); // routerKey = identitas (keputusan pemilik 2026-12-13, Catatan Implementer butir 3), BUKAN IP
  const result = await invokeHandler(BRIDGE_CHANNELS.routerRotationSwitchTo, ['merk-1', 'ether3']);
  expect(result).toEqual({ ok: true, active: 'ether3' });
  expect(handle.currentBundleOptions).toHaveBeenCalledWith('merk-1');
  expect(rotationService.switchTo).toHaveBeenCalledWith({ host: '192.168.88.1', username: 'admin', password: 'rahasia' }, 'MikroTik::RB760iGS', 'BridgeAll', 'ether3');
});

test('routerRotationSwitchTo: brandId tak dikenal atau tanpa bundel aktif -> unreachable tanpa memanggil switchTo', async () => {
  const rotationService = { switchTo: vi.fn() };
  const handle = registerIpc({ ...baseDeps(), rotationService, currentBundleOptions: vi.fn().mockResolvedValue(null) });
  const result = await invokeHandler(BRIDGE_CHANNELS.routerRotationSwitchTo, ['merk-tak-dikenal', 'ether3']);
  expect(result).toEqual({ ok: false, outcome: 'unreachable' });
  expect(rotationService.switchTo).not.toHaveBeenCalled();
});

test('routerRotationStatus: tanpa bundel/brandId aktif -> null (BUKAN status drift palsu)', async () => {
  const handle = registerIpc({ ...baseDeps(), rotationService: { status: vi.fn() }, currentBundleOptions: vi.fn().mockResolvedValue(null) });
  const result = await invokeHandler(BRIDGE_CHANNELS.routerRotationStatus, ['merk-1']);
  expect(result).toBeNull();
});
```

(`baseDeps()`/`invokeHandler` = helper tes yang SUDAH ADA di `ipc.test.ts`/`wiring.test.ts` — baca dan pakai ulang, jangan menulis helper baru yang menduplikasi. `currentBundleOptions` adalah dependensi BARU task ini, lihat step 6; signaturenya `(brandId: string) => Promise<{ options: ProbeRouterOptions; routerKey: string; bridgeName: string } | null>` — ASYNC (keputusan pemilik 2026-12-13, Catatan Implementer butir 3: resolusi `routerKey` butuh `probeRouter` identitas+board, bukan sekadar baca field bundel) — menyatukan resolusi options+routerKey+bridgeName dalam SATU panggilan karena ketiganya butuh `bundle` dan `brandId` yang sama.)

- [ ] **Step 5: Jalankan, pastikan gagal**

Run: `bun run --cwd desktop test -- ipc`
Expected: FAIL

- [ ] **Step 6: Implementasikan pendaftaran handler dan `currentBundleOptions(brandId)` di `registerIpc`/`IpcDeps`. `RotationStatus | null` (bukan status drift palsu) pada kondisi tanpa bundel — tipe balik `null` SUDAH dideklarasikan task 5 (`QcBridgeRouterRotation.status`), tinggal diikuti di sini.**

```ts
// IpcDeps baru:
rotationService: { interfaces(options): ...; switchTo(options, routerKey, bridgeName, target): ...; status(options, routerKey, bridgeName): ...; candidates(options, routerKey, bridgeName): ...; setCandidates(routerKey, bridgeName, selected): void };
// Meresolusi options REST (tanpa Merk) untuk `interfaces`. ASYNC (keputusan pemilik 2026-12-13, Catatan
// Implementer butir 3): tanpa routerKey, jadi TANPA probeRouter identitas -- tetap sinkron secara LOGIKA,
// dibungkus Promise hanya untuk konsisten dengan currentBundleOptions di bawah (satu bentuk await di kedua
// handler).
currentRouterOptions(): Promise<ProbeRouterOptions | null>;
// Meresolusi options REST + routerKey (identitas, lihat Catatan Implementer butir 3 -- BUKAN IP) + bridgeName
// Mode Tunggal UNTUK Merk brandId tertentu, dari bundel Country Lock yang SEDANG AKTIF -- null bila tak ada
// bundel aktif, brandId tak cocok profil mana pun, ATAU probeRouter identitas gagal (router tak terjangkau).
// ASYNC karena resolusi routerKey butuh probeRouter (lewat resolveRouterKey, task 6 step 8) -- SATU fungsi,
// dipakai SEMUA handler routerRotation* kecuali `interfaces`.
currentBundleOptions(brandId: string): Promise<{ options: ProbeRouterOptions; routerKey: string; bridgeName: string } | null>;
```

```ts
ipcMain.handle(BRIDGE_CHANNELS.routerRotationInterfaces, async () => {
  const options = await deps.currentRouterOptions();
  return options ? deps.rotationService.interfaces(options) : [];
});
ipcMain.handle(BRIDGE_CHANNELS.routerRotationCandidates, async (_e, brandId) => {
  const ctx = await deps.currentBundleOptions(brandId);
  return ctx ? deps.rotationService.candidates(ctx.options, ctx.routerKey, ctx.bridgeName) : { computerPort: null, selected: [] };
});
ipcMain.handle(BRIDGE_CHANNELS.routerRotationSetCandidates, async (_e, brandId, selected) => {
  const ctx = await deps.currentBundleOptions(brandId);
  if (ctx) deps.rotationService.setCandidates(ctx.routerKey, ctx.bridgeName, selected);
});
ipcMain.handle(BRIDGE_CHANNELS.routerRotationSwitchTo, async (_e, brandId, target) => {
  const ctx = await deps.currentBundleOptions(brandId);
  if (!ctx) return { ok: false, outcome: 'unreachable' };
  return deps.rotationService.switchTo(ctx.options, ctx.routerKey, ctx.bridgeName, target);
});
ipcMain.handle(BRIDGE_CHANNELS.routerRotationStatus, async (_e, brandId) => {
  const ctx = await deps.currentBundleOptions(brandId);
  return ctx ? deps.rotationService.status(ctx.options, ctx.routerKey, ctx.bridgeName) : null;
});
```

`currentRouterOptions()` (baru, dipakai HANYA `interfaces`) dan `currentBundleOptions(brandId)` berbagi logika resolusi `options` dari bundel+credential store (step 8) — faktorkan ke satu fungsi privat `resolveOptions(loaded)` di `index.ts` yang dipakai keduanya, agar logikanya tak digandakan.

- [ ] **Step 7: Jalankan, pastikan lulus**

Run: `bun run --cwd desktop test -- ipc`
Expected: PASS

- [ ] **Step 8: Di `index.ts`, rakit `createRotationService` dengan dependensi NYATA (bukan tes double) — baca `desktop/src/main/index.ts` baris ~700-740 (konteks `routerSyncOptionsOf`/`credentialStore: routerCredentials` yang sudah ada) sebagai pola persis:**

```ts
const rotationService = createRotationService({
  rest: { listInterfaces, listBridgePorts, addBridgePort, removeBridgePort, clearArp, listBridgeHosts }, // task 2
  store: openRotationStore(join(userData, 'router-rotation.db')), // task 3 -- `.db` (SQLite nyata lewat
    // node:sqlite, pola SAMA dengan draft-store.ts/router-credential-store.ts, BUKAN `.json`); SATU instance
    // untuk umur proses, dua instance pada berkas yang sama saling menimpa.
  tryAcquire: () => ipcHandle?.canWriteRouter() ?? false, // task 6 step 2 -- ipcHandle belum ada saat opsi ini
    // dibangun, hanya saat FUNGSI ini dipanggil belakangan (pola SAMA dengan `injecting`/`routerApplyInFlight`
    // di atasnya yang juga memakai `ipcHandle?.` dengan alasan yang sama).
  release: () => ipcHandle?.releaseRouterWrite(),
  computerPort: async (options) => {
    // G3: baca listBridgeHosts(options) (task 2), bandingkan tiap entri dengan MAC adaptor Ethernet AKTIF
    // komputer dari `deps.network.status()` (field `confirmed.adapterMac`/`snapshot.adapters[].mac`, SUDAH
    // dibaca fase 3 -- JANGAN membaca ulang MAC dari OS di sini). Cocokkan lewat `macKey()` (SUDAH ADA,
    // `network/service.ts`/modul MAC-nya -- pakai fungsi normalisasi yang SAMA, jangan menulis ulang logika
    // bandingkan-MAC sendiri). Tak ketemu/gagal baca/tanpa adaptor terkonfirmasi -> null.
  },
  // TANPA `bridgeName` di sini -- task 4 Catatan butir 4: `bridgeName` kini parameter PER PANGGILAN pada
  // switchTo/status/candidates/setCandidates (resolusinya butuh brandId per panggilan, lihat
  // currentBundleOptions di bawah), bukan dependensi konstruksi.
});
```

```ts
// routerCredentials (sudah ada, baris ~365) dipakai di sini juga: currentBundleOptions mengambil sandi TERBARU
// yang terbukti bekerja dari credential store (kunci `bundle.routerIp`, SAMA dengan credential-rotation.ts),
// bukan sandi statis bundel -- langkah 4 (sudah merge) dapat merotasi sandi kapan saja; memakai sandi bundel
// statis akan membuat switchTo 401 setelah rotasi kredensial terjadi. Dibagi dua fungsi (step 6):
// `currentRouterOptions` (tanpa Merk, untuk `interfaces`) dan `currentBundleOptions(brandId)` (dengan bridge
// Merk tertentu, untuk sisanya) -- keduanya memanggil `resolveOptions(loaded)` yang sama agar logika sandi
// tak digandakan.
//
// `resolveRouterKey` (keputusan pemilik 2026-12-13, Catatan Implementer butir 3): routerKey = identitas router
// (`identity`+`board` dari probeRouter), BUKAN alamat IP -- cache di memori proses per `options.host` supaya
// `candidates`/`switchTo`/`status` berulang dalam satu sesi TIDAK memicu probeRouter berulang. Cache dibuang
// (bukan diperbarui) bila identity/board hasil probe baru BERBEDA dari yang di-cache (router diganti di IP yang
// sama) atau bila probe gagal (`ok: false`) -- kembalikan `null` bila probe gagal, JANGAN memakai cache basi.
const routerKeyCache = new Map<string, string>(); // kunci = options.host, nilai = routerKey (identity::board) TERAKHIR yang sukses
const resolveRouterKey = async (options: ProbeRouterOptions): Promise<string | null> => {
  const probe = await probeRouter(options); // task 2, SUDAH ADA (`desktop/src/main/router/rest-client.ts`)
  if (!probe.ok) {
    routerKeyCache.delete(options.host); // jangan pakai cache basi saat router tak terjangkau
    return null;
  }
  const key = `${probe.facts.identity ?? ''}::${probe.facts.board}`;
  routerKeyCache.set(options.host, key); // menimpa cache lama jika router diganti di IP yang sama
  return key;
};
const resolveOptions = async (loaded: LoadedBundle): Promise<{ options: ProbeRouterOptions; routerKey: string } | null> => {
  const base = routerSyncOptionsFromBundle(loaded);
  const known = routerCredentials.get(loaded.settings.router.ip);
  const options = known ? { ...base, password: known.password } : base;
  const routerKey = await resolveRouterKey(options);
  return routerKey ? { options, routerKey } : null;
};
const currentRouterOptions = async (): Promise<ProbeRouterOptions | null> => {
  const loaded = clBundles.peek();
  if (!loaded) return null;
  const resolved = await resolveOptions(loaded);
  return resolved ? resolved.options : null;
};
const currentBundleOptions = async (brandId: string): Promise<{ options: ProbeRouterOptions; routerKey: string; bridgeName: string } | null> => {
  const loaded = clBundles.peek();
  if (!loaded) return null;
  const profile = loaded.settings.profiles.find((p) => p.brandId === brandId);
  if (!profile) return null;
  const resolved = await resolveOptions(loaded);
  return resolved ? { ...resolved, bridgeName: profile.modes.single.interfaceBridge } : null;
};
```

- [ ] **Step 9: Jalankan seluruh tes desktop**

Run: `bun run --cwd desktop test`
Expected: PASS

- [ ] **Step 10: Commit**

```bash
git add desktop/src/main/ipc.ts desktop/src/main/ipc.test.ts desktop/src/main/index.ts
git commit -m "feat(countrylock): wiring handler rotasi, gerbang sibuk gabungan routerSyncBusy, resolusi bridge per Merk (fase 6 potongan)"
```

---

## Task 7: UI baris Interface di form perangkat tunggal

**PENTING (temuan review plan, putaran `advisor()` keempat): `useRouterRotation` dipanggil TEPAT SATU KALI, di `use-country-lock.ts` — BUKAN di dalam `single-device-form.tsx`.** Draf plan sebelumnya memanggilnya di komponen form, DAN task 8 memanggilnya lagi di `use-country-lock.ts` untuk G6 — dua instance hook yang independen berarti DUA `switching` state yang tak sinkron (gerbang Auto Inject task 8 tak pernah melihat klik manual ◀/▶ dari form, dan sebaliknya), plus permintaan jaringan dobel. Satu pemilik (`useCountryLock`, pola SAMA dengan `useMulti`/`useDraftRows` yang sudah ada — hook besar memanggil hook kecil sekali, mengekspos hasilnya sebagai field, komponen bawahnya menerima field itu sebagai PROPS) menyelesaikan ini. Task INI yang membuat hook `useRouterRotation` dan MEMASANGNYA ke `use-country-lock.ts` sebagai field `routerRotation` (step 8 baru di bawah); task 8 (nanti) HANYA menambah logika G6 di atas field yang SAMA, tanpa panggilan hook baru.

**Files:**
- Create: `web/src/modules/countrylock/use-router-rotation.ts`
- Create: `web/src/modules/countrylock/use-router-rotation.test.tsx`
- Create: `web/src/modules/countrylock/components/workbench/rotation-candidates-dialog.tsx`
- Modify: `web/src/modules/countrylock/use-country-lock.ts` (tambah field `routerRotation`, step 8 baru — HANYA pemasangan, G6 belum ada, lihat task 8)
- Modify: `web/src/modules/countrylock/use-country-lock.test.tsx`
- Modify: `web/src/modules/countrylock/components/country-lock-page.tsx` (teruskan `routerRotation` dari `useCountryLock` ke `SingleDeviceForm` sebagai props)
- Modify: `web/src/modules/countrylock/components/workbench/single-device-form.tsx` (baris Interface, hanya `only-single`; MENERIMA hasil rotasi lewat PROPS, bukan memanggil hook sendiri)
- Modify: `web/src/modules/countrylock/components/workbench/single-device-form.test.tsx`
- Modify: `web/src/modules/countrylock/lib/command-palette.ts` (atau berkas command palette yang relevan — cek lokasi persis sebelum menulis)

**Interfaces:**
- Consumes: `window.qcBridge.routerRotation` (task 5), `isDesktop`/`getBridge` (`web/src/lib/platform.ts`); `brandId: string | null` (state YANG SUDAH ADA di `use-country-lock.ts`, `useState<string | null>(null)` baris ~252 — Merk yang sedang dipilih; field Merk `single-device-form.tsx` SUDAH `disabled={state.injecting || ...}`, jadi `brandId` TAK BERUBAH selama inject berjalan — pada saat inject sukses, `brandId` SAAT ITU tetap Merk yang baru diinject, tanpa perlu closure/snapshot terpisah di task 8).
- Produces: `useRouterRotation(bridge, brandId: string | null): { status: RotationStatus | null; interfaces: RouterInterface[]; candidates: string[]; switchTo(target: string): Promise<RotationResult>; setCandidates(selected: string[]): void; switching: boolean }` — `brandId` (id Merk yang sedang dipilih form perangkat tunggal, lihat Catatan task 5/6 "renderer WAJIB mengirim `brandId`") diteruskan hook ke SEMUA panggilan kanal kecuali `interfaces` (lihat task 6 Catatan butir 2 — proses utama tak tahu profil aktif tanpa `brandId`); `null` = belum ada Merk terpilih, hook tidak memanggil kanal apa pun selain `interfaces` dan `status`/`candidates` tetap `null`/`[]`. `switchTo` dipakai BERSAMA oleh task 7 (klik manual ◀/▶/dropdown) dan task 8 (rotasi otomatis pasca-inject sukses), jadi harus mengembalikan `RotationResult` ke pemanggilnya (bukan `Promise<void>`) supaya task 8 dapat memutuskan apa yang dilakukan bila gagal. `useCountryLock(...).routerRotation` (field baru, step 8 bawah) = hasil PERSIS `useRouterRotation(bridge, brandId)` dipanggil di dalam `useCountryLock`, diteruskan apa adanya — dikonsumsi task 8 (G6) DAN `country-lock-page.tsx` (props ke `SingleDeviceForm`).

- [ ] **Step 1: Baca `web/src/modules/countrylock/use-router.ts` (hook fase 5a hanya-baca yang sudah ada) sebagai pola hook bridge yang sudah ada — status, `onChange`, polling bila jembatan lama**

- [ ] **Step 2: Tulis tes gagal — `useRouterRotation` dengan jembatan < v19 mengembalikan `status: null`, tidak memanggil kanal rotasi**

```tsx
test('useRouterRotation: jembatan lama -> status null, tanpa panggilan kanal', () => {
  const bridge = createFakeBridge({ version: 15 }); // < ROUTER_ROTATION_BRIDGE_VERSION
  const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
  expect(result.current.status).toBeNull();
});

test('useRouterRotation: tanpa brandId -> status/candidates kosong, tanpa panggilan kanal selain interfaces', () => {
  const bridge = createFakeBridge({ version: 19 });
  const { result } = renderHook(() => useRouterRotation(bridge, null));
  expect(result.current.status).toBeNull();
  expect(result.current.candidates).toEqual([]);
  expect(bridge.routerRotation.status).not.toHaveBeenCalled();
});

test('useRouterRotation: setelah switchTo sukses, status.activePort diperbarui SEKETIKA tanpa menunggu polling/onChange (temuan review plan, putaran advisor() keempat -- dasar perbaikan off-by-one task 8)', async () => {
  const bridge = createFakeBridge({ version: 19 });
  bridge.routerRotation.status.mockResolvedValue({ activePort: 'ether2', drift: 'none', journal: null });
  bridge.routerRotation.switchTo.mockResolvedValue({ ok: true, active: 'ether3' });
  const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
  await act(async () => {
    await result.current.switchTo('ether3');
  });
  expect(result.current.status?.activePort).toBe('ether3'); // bukan 'ether2' yang lama -- tanpa panggilan ulang bridge.routerRotation.status
});
```

- [ ] **Step 3: Jalankan, pastikan gagal**

Run: `bun run --cwd web test -- use-router-rotation`
Expected: FAIL

- [ ] **Step 4: Implementasikan `useRouterRotation` — cek versi jembatan, panggil `routerRotation.interfaces()` tanpa syarat, `routerRotation.status(brandId)`/`candidates(brandId)` HANYA bila `brandId` tak kosong, `switchTo(target)` memanggil `routerRotation.switchTo(brandId, target)` (no-op/`{ok:false,outcome:'unreachable'}` bila `brandId` kosong) + `switching` state lokal selama promise berjalan**

**Catatan (temuan review plan, putaran `advisor()` keempat): pada hasil `switchTo` berupa `{ok:true, active}`, PERBARUI `status` lokal (`setStatus(prev => prev ? { ...prev, activePort: active } : prev)`) SEBELUM `switching` diset `false`** — tanpa ini, `status.activePort` tetap menunjuk posisi LAMA sampai polling/`onChange` berikutnya menyegarkannya, dan task 8 (G6, yang menghitung `candidates.indexOf(status?.activePort ?? '')` SETELAH `switchTo` barunya sendiri selesai) akan terus menghitung dari posisi lama dan menargetkan ULANG interface yang SAMA tiap kali inject sukses, bukan maju ke kandidat berikutnya. Pembaruan optimistis ini aman karena `active` datang dari `RotationResult` yang sudah LULUS verifikasi `detectDrift === 'none'` di layanan (task 4 step 4-6) — bukan tebakan.

- [ ] **Step 5: Jalankan, pastikan lulus**

Run: `bun run --cwd web test -- use-router-rotation`
Expected: PASS

- [ ] **Step 6: Tambah tes — `switchTo` mencegah panggilan ganda selagi `switching` true (cermin sisi klien dari A3)**

```tsx
test('switchTo: panggilan kedua selagi switching diabaikan di sisi klien', async () => {
  const bridge = createFakeBridge({ version: 19, switchToDelayMs: 50 });
  const { result } = renderHook(() => useRouterRotation(bridge, 'merk-1'));
  act(() => { result.current.switchTo('ether3'); });
  act(() => { result.current.switchTo('ether4'); }); // diabaikan, switching sudah true
  expect(bridge.routerRotation.switchTo).toHaveBeenCalledTimes(1);
  expect(bridge.routerRotation.switchTo).toHaveBeenCalledWith('merk-1', 'ether3');
});
```

- [ ] **Step 7: Jalankan, pastikan lulus**

Run: `bun run --cwd web test -- use-router-rotation`
Expected: PASS

- [ ] **Step 8: Pasang `useRouterRotation(bridge, brandId)` SATU KALI di `use-country-lock.ts` (`brandId` dari state yang sudah ada, baris ~252) sebagai field `routerRotation` pada hasil `useCountryLock`; teruskan `routerRotation` dari `country-lock-page.tsx` ke `SingleDeviceForm` sebagai props (`status`, `interfaces`, `candidates`, `switchTo`, `setCandidates`, `switching`) — TANPA tes baru (delegasi lurus, pola yang sama dipakai `useMulti`/`useDraftRows`; perilaku barunya BARU teruji lewat `propsWithRotation` di `single-device-form.test.tsx`, step selanjutnya)**

- [ ] **Step 9: Baca `single-device-form.tsx` penuh (termasuk baris Firmware, prop `onlySingle`/kondisi mode tunggal) sebelum menyisipkan baris baru**

- [ ] **Step 10: Tulis tes gagal `single-device-form.test.tsx` — baris Interface tampil hanya di Mode Tunggal, tersembunyi di jembatan < v19**

```tsx
test('baris Interface tampil di Mode Tunggal dengan jembatan v19', () => {
  render(<SingleDeviceForm {...propsWithRotation({ bridgeVersion: 19 })} />);
  expect(screen.getByLabelText('Interface sebelumnya')).toBeInTheDocument();
});

test('baris Interface tersembunyi di jembatan lama', () => {
  render(<SingleDeviceForm {...propsWithRotation({ bridgeVersion: 15 })} />);
  expect(screen.queryByLabelText('Interface sebelumnya')).not.toBeInTheDocument();
});
```

- [ ] **Step 11: Jalankan, pastikan gagal**

Run: `bun run --cwd web test -- single-device-form`
Expected: FAIL

- [ ] **Step 12: Implementasikan baris Interface — tombol ◀ (`aria-label="Interface sebelumnya"`), label tengah (interface aktif, klik membuka dropdown "Loncat ke interface" berisi kandidat), tombol ▶ (`aria-label="Interface berikutnya"`), baris kedua "Target `{ip}` (tetap) · {model} · {status}"**

- [ ] **Step 13: Jalankan, pastikan lulus**

Run: `bun run --cwd web test -- single-device-form`
Expected: PASS

- [ ] **Step 14: Tambah tes — tombol ◀/▶/dropdown/Inject nonaktif saat `switching: true`; banner drift tampil saat `drift !== 'none'`**

```tsx
test('tombol interface dan Inject nonaktif saat switching', () => {
  render(<SingleDeviceForm {...propsWithRotation({ switching: true })} />);
  expect(screen.getByLabelText('Interface sebelumnya')).toBeDisabled();
  expect(screen.getByLabelText('Interface berikutnya')).toBeDisabled();
});

test('banner drift tampil saat drift setengah jadi', () => {
  render(<SingleDeviceForm {...propsWithRotation({ drift: 'half' })} />);
  expect(screen.getByRole('status')).toHaveTextContent(/lebih dari satu/i); // teks persis diputuskan implementer
});
```

- [ ] **Step 15: Jalankan, pastikan lulus**

Run: `bun run --cwd web test -- single-device-form`
Expected: PASS

- [ ] **Step 16: Buat `rotation-candidates-dialog.tsx` — props `{ interfaces: RouterInterface[]; computerPort: string; bridgeName: string; savedCandidates: string[] | null; onSave(selected: string[]): void }` — checklist SEMUA interface (dari `interfaces()`), port komputer ditandai dan tak dapat dicentang, tombol Simpan memanggil `setCandidates`**

**Catatan (temuan review plan, wajib diterapkan — diperjelas putaran `advisor()` kelima): interface yang SUDAH menjadi port BRIDGE LAIN (bukan `bridgeName` Mode Tunggal profil ini) JUGA ditandai dan tak dapat dicentang**, sama seperti port komputer — bukan hanya disembunyikan (operator perlu tetap melihat bahwa interface itu ADA, dengan alasan kenapa tak dapat dipilih; mis. label kecil "Dipakai bridge lain"). Tanpa ini, operator dapat mencentang interface yang sudah terpasang di bridge lain, `planSwitch` (task 1) akan mencoba `addBridgePort` yang DITOLAK RouterOS (satu interface hanya boleh jadi port SATU bridge), dan hasilnya `{ok:false, outcome:'unreachable'}` yang MENYESATKAN (seolah router tak terjangkau, padahal sebabnya konfigurasi yang tak valid). `interfaces()` (task 4/6) SUDAH mengembalikan field `bridge: string | null` di tiap `RouterInterface` (task 1) — dialog ini membandingkan `interface.bridge` terhadap `bridgeName` PROFIL AKTIF (`profileOf(bundle, brandId).modes.single.interfaceBridge`, dibaca renderer, DITERUSKAN ke dialog sebagai prop `bridgeName: string` — BUKAN dibaca ulang lewat `listBridgePorts` terpisah, hedge itu DIHAPUS): `interface.bridge === bridgeName` → dapat dicentang (termasuk port komputer, yang tetap ditandai terpisah); `interface.bridge !== null && interface.bridge !== bridgeName` → dinonaktifkan berlabel "Dipakai bridge lain"; `interface.bridge === null` → dapat dicentang (belum jadi anggota bridge apa pun). Tambahkan tes: baris dengan `bridge: 'UBNTSingle'` saat `bridgeName='BridgeAll'` dirender `disabled` dengan teks "Dipakai bridge lain".

- [ ] **Step 17: Tulis tes gagal — router baru dilihat (kandidat belum tersimpan) menampilkan semua interface SELAIN port komputer SUDAH tercentang sebagai usulan, belum tersimpan sampai disimpan (review focus)**

```tsx
test('router baru: semua interface selain port komputer tercentang sebagai usulan awal', () => {
  render(<RotationCandidatesDialog interfaces={[...]} computerPort="ether5" bridgeName="BridgeAll" savedCandidates={null} onSave={vi.fn()} />);
  expect(screen.getByLabelText('ether2')).toBeChecked();
  expect(screen.queryByLabelText('ether5')).not.toBeInTheDocument(); // port komputer tak ditawarkan sama sekali
});

test('menutup dialog tanpa menekan Simpan tidak memanggil onSave', () => {
  const onSave = vi.fn();
  render(<RotationCandidatesDialog interfaces={[...]} computerPort="ether5" bridgeName="BridgeAll" savedCandidates={null} onSave={onSave} />);
  fireEvent.click(screen.getByRole('button', { name: /batal/i }));
  expect(onSave).not.toHaveBeenCalled();
});

test('interface milik bridge LAIN dinonaktifkan berlabel "Dipakai bridge lain" (temuan review plan, putaran advisor() kelima)', () => {
  const interfaces = [
    { name: 'ether2', running: true, mac: '', type: 'ether', bridge: 'BridgeAll' },
    { name: 'ether1', running: true, mac: '', type: 'ether', bridge: 'UBNTSingle' }, // bridge LAIN
  ];
  render(<RotationCandidatesDialog interfaces={interfaces} computerPort="ether5" bridgeName="BridgeAll" savedCandidates={null} onSave={vi.fn()} />);
  expect(screen.getByLabelText('ether1')).toBeDisabled();
  expect(screen.getByText('Dipakai bridge lain')).toBeInTheDocument();
  expect(screen.getByLabelText('ether2')).not.toBeDisabled();
});
```

- [ ] **Step 18: Jalankan, pastikan gagal lalu implementasikan sampai lulus**

Run: `bun run --cwd web test -- rotation-candidates-dialog`
Expected: FAIL kemudian PASS

- [ ] **Step 19: Tambah dua entri command palette "Interface: sebelumnya"/"berikutnya" dan pintasan `Ctrl+Alt+[`/`Ctrl+Alt+]` (baca pola command palette yang sudah ada sebelum menambah)**

**KEPUTUSAN PEMILIK (K2, spek §8, 2026-12-13): bacaan (B).** K2 teks PERSIS (spek `2026-12-10-country-lock-router-fase-6-design.md` baris 102): *"K2. Ganti Merk sambil Mode Tunggal aktif diblokir, bukan transaksi otomatis pindah profil bridge/DHCP. Pilihan perancang 2026-12-10 (pemilik dapat mengubah) — §5.7 tidak membahas skenario ini secara eksplisit; diambil pilihan yang paling sederhana dan paling kecil risikonya untuk potongan pertama."* Pemilik memilih bacaan **(B)**: **blokir Merk HANYA bila Merk BARU punya `modes.single.interfaceBridge` yang BERBEDA dari bridge Merk SAAT INI, DAN `status.activePort` sudah terisi** (belum pernah rotasi = tak ada bridge yang "sedang dipakai" untuk dilindungi, Merk bebas diganti) — menolak bacaan (A) (mengunci Merk permanen begitu rotasi pertama terjadi) dan (C) (memblokir sepanjang sesi Mode Tunggal terlepas dari bridge/activePort, yang tak didukung jelas oleh kalimat trade-off K2 sendiri). Perbandingan bridge memakai `profileOf(bundle, brandId).modes.single.interfaceBridge` untuk KEDUA Merk (saat ini dan kandidat baru) — murni perbandingan dua lookup profil, TANPA perlu membaca `RouterInterface.bridge` dari `interfaces()` sama sekali.

- [ ] **Step 20: Tulis tes gagal — K2 bacaan (B): dropdown Merk NONAKTIF dengan pesan HANYA bila Merk kandidat berbeda bridge DARI Merk saat ini DAN `status.activePort` terisi; Merk SE-BRIDGE tetap bisa dipilih**

```tsx
test('Merk nonaktif dengan pesan saat kandidat beda bridge dari Merk saat ini, dan activePort sudah terisi', () => {
  render(<SingleDeviceForm {...propsWithRotation({ activePort: 'ether3', currentBridge: 'BridgeAll', brandChoices: [{ id: 'm1', bridge: 'BridgeAll' }, { id: 'm2', bridge: 'UBNTSingle' }] })} />);
  expect(screen.getByLabelText('Merk')).not.toBeDisabled(); // elemen tetap aktif...
  fireEvent.click(screen.getByLabelText('Merk'));
  expect(screen.getByRole('option', { name: /m2/i })).toHaveAttribute('aria-disabled', 'true'); // ...tapi opsi beda-bridge dinonaktifkan per-opsi, bukan seluruh dropdown (opsi se-bridge lain, bila ada, tetap pilihable)
  expect(screen.getByText(/beda interface|bridge lain|ubah interface dulu/i)).toBeInTheDocument(); // teks persis diputuskan implementer, nada santai sesuai CLAUDE.md
});

test('Merk se-bridge dengan Merk saat ini tetap dapat dipilih walau activePort terisi', () => {
  render(<SingleDeviceForm {...propsWithRotation({ activePort: 'ether3', currentBridge: 'BridgeAll', brandChoices: [{ id: 'm1', bridge: 'BridgeAll' }, { id: 'm3', bridge: 'BridgeAll' }] })} />);
  fireEvent.click(screen.getByLabelText('Merk'));
  expect(screen.getByRole('option', { name: /m3/i })).not.toHaveAttribute('aria-disabled', 'true');
});

test('semua Merk tetap dapat dipilih bila activePort belum pernah ditetapkan (null)', () => {
  render(<SingleDeviceForm {...propsWithRotation({ activePort: null, currentBridge: 'BridgeAll', brandChoices: [{ id: 'm1', bridge: 'BridgeAll' }, { id: 'm2', bridge: 'UBNTSingle' }] })} />);
  fireEvent.click(screen.getByLabelText('Merk'));
  expect(screen.getByRole('option', { name: /m2/i })).not.toHaveAttribute('aria-disabled', 'true');
});
```

- [ ] **Step 21: Jalankan, pastikan gagal lalu implementasikan gerbang K2 bacaan (B) di `single-device-form.tsx`: per OPSI Merk di dropdown (bukan seluruh elemen Merk) — opsi dinonaktifkan bila `profileOf(bundle, opsi.id).modes.single.interfaceBridge !== profileOf(bundle, brandId saat ini).modes.single.interfaceBridge && status?.activePort != null`, dengan keterangan singkat di opsi itu. BUKAN penolakan di level service — K2 murni gerbang UI, `RotationResult` tidak punya outcome untuk ini, lihat Catatan task 4 — sampai lulus**

Run: `bun run --cwd web test -- single-device-form`
Expected: FAIL kemudian PASS

- [ ] **Step 22: Tulis tes gagal — pesan "Perangkat di interface ini sudah selesai diinject" (spek §5.4) tampil saat `completedInterfaces` (prop baru, `Set<string>` dari task 8) memuat interface yang sedang aktif**

```tsx
test('pesan sudah diinject tampil untuk interface yang sudah tercatat sukses', () => {
  render(<SingleDeviceForm {...propsWithRotation({ activePort: 'ether3', completedInterfaces: new Set(['ether3']) })} />);
  expect(screen.getByText(/sudah selesai diinject/i)).toBeInTheDocument();
});

test('pesan sudah diinject TIDAK tampil untuk interface yang belum tercatat', () => {
  render(<SingleDeviceForm {...propsWithRotation({ activePort: 'ether4', completedInterfaces: new Set(['ether3']) })} />);
  expect(screen.queryByText(/sudah selesai diinject/i)).not.toBeInTheDocument();
});
```

- [ ] **Step 23: Jalankan, pastikan gagal lalu implementasikan sampai lulus (tombol Inject TETAP aktif — pesan ini hanya informatif, operator boleh tetap menginject ulang bila memang mau, spek §5.4 tidak memintanya diblokir)**

Run: `bun run --cwd web test -- single-device-form`
Expected: FAIL kemudian PASS

- [ ] **Step 24: Jalankan seluruh tes web modul countrylock**

Run: `bun run --cwd web test -- --run countrylock`
Expected: PASS

- [ ] **Step 25: Commit**

```bash
git add web/src/modules/countrylock/
git commit -m "feat(countrylock): baris Interface Mode Tunggal, dialog kandidat, blokir ganti Merk, pintasan (fase 6 potongan)"
```

---

## Task 8: Rotasi otomatis pasca-inject sukses (G6) — SATU-SATUNYA pemilik, di renderer, dan penanda "sudah diinject" per sesi

**PENTING (temuan review plan): INI adalah satu-satunya tempat G6 (rotasi otomatis pasca-inject) diimplementasikan — task 6 TIDAK LAGI memuatnya (lihat catatan di awal task 6). Alasan: hanya `use-country-lock.ts` (renderer) yang tahu (a) mode sesi saat ini (Single/Multi — G6 spesifik Single, Multi TIDAK PERNAH memicu rotasi), dan (b) daftar kandidat lokal operator untuk router ini. Proses utama (task 4/6) hanya ekspos layanan `switchTo`/`status`; KAPAN memanggilnya adalah keputusan renderer.**

**Files:**
- Modify: `web/src/modules/countrylock/use-country-lock.ts` (`runInject`, blok `if (outcome === 'success') { ... }` sekitar baris 699 — KOREKSI REVIEW PLAN, putaran `advisor()` keempat: BUKAN titik `apply({...})`/`reduceSession(..., { interfaceCount: 0 })` yang dipanggil di `bridge.inject.onProgress` sekitar baris 318 seperti draf plan sebelumnya menyebut — itu reducer GENERIK yang jalan untuk SETIAP event progres `sending`/`verifying`/dst, bukan khusus sukses akhir, dan JANGAN disentuh; G6 ditambahkan di blok `outcome === 'success'` `runInject`, SETELAH `await bridge.inject.run(...)` resolve — lihat Catatan timing G6 di bawah)
- Modify: `web/src/modules/countrylock/use-country-lock.test.tsx`

**Interfaces:**
- Consumes: `useRouterRotation(bridge, brandId)` (task 7: `status`, `candidates`, `switchTo`, `switching`) dipanggil DI SINI dengan `brandId` Merk yang BARU SAJA berhasil diinject (state yang sudah dimiliki `use-country-lock.ts` untuk memanggil `inject.run` — bukan Merk yang sedang dipilih di form SAAT INI, karena operator dapat mengganti Merk di form sebelum promise inject selesai; `brandId` dibawa lewat closure/hasil event sukses inject itu sendiri, bukan dibaca ulang dari state form); `nextBridgeIndex` (SUDAH ADA, `countrylock/src/inject-plan.ts` — dipakai HANYA untuk memilih indeks target DI DALAM larik kandidat lokal, bukan sebagai status tepercaya router: indeks SAAT INI dihitung `candidates.indexOf(status?.activePort ?? '')`, bukan dibaca dari `bridgeIndex` lokal `session-machine.ts` — konsisten dengan prinsip "router sumber kebenaran tunggal" §4 spek).
- Produces: `completedInterfaces: Set<string>` (state baru hook ini, direset saat sesi Country Lock dimulai ulang — bukan disimpan ke disk; dikonsumsi task 7 untuk pesan "sudah selesai diinject"), diteruskan ke `SingleDeviceForm` sebagai prop `completedInterfaces`.

**Catatan: `bridgeIndex`/`nextBridgeIndex` di `session-machine.ts` TIDAK DIHAPUS** (tetap ada untuk kompatibilitas tipe dan karena `nextBridgeIndex` masih dipakai, lihat Interfaces di atas) **tetapi TIDAK LAGI DIPAKAI untuk memutuskan interface mana yang sedang aktif** — itu sekarang SELALU dibaca dari `status.activePort` (hasil `GET` router, lewat `useRouterRotation`), bukan dari `state.bridgeIndex` yang hanya penghitung lokal tanpa efek nyata sebelum fase 6 ini. Ini keputusan implementer (plan ini), bukan permintaan pemilik — tidak mengubah perilaku yang terlihat operator, murni memperbaiki ke mana kebenaran "interface aktif" diambil.

- [ ] **Step 1: Baca `runInject` penuh di `use-country-lock.ts` (sekitar baris 615-710, terutama blok `if (outcome === 'success') { ... }` sekitar baris 699, SETELAH `await bridge.inject.run(...)` pada baris 661-673 resolve) DAN `session-machine.ts` penuh (reducer `ping-router` yang mereset `bridgeIndex: 0`, dan titik yang memanggil `nextBridgeIndex`) untuk memastikan perubahan di task ini tidak merusak reducer lain yang masih membaca `bridgeIndex` untuk keperluan selain rotasi (bila ada)**

**Catatan timing G6 (temuan review plan, putaran `advisor()` keempat, diverifikasi lewat pembacaan `ipc.ts` langsung): G6 WAJIB dipicu di blok `outcome === 'success'`, SETELAH `await bridge.inject.run(...)` resolve — TIDAK di `bridge.inject.onProgress` manapun (event progres bisa datang SELAGI `running.delete(req.id)` di proses utama belum dipanggil). Ini otomatis aman karena bentuk `finally { running.delete(req.id); ... }` pada handler `inject.run` (`ipc.ts` baris ~1083-1086) membungkus SELURUH badan fungsi async itu: promise yang ditunggu renderer (`await bridge.inject.run(...)`) baru resolve SETELAH `finally` itu selesai (semantik JS: `finally` jalan sebelum promise fungsi async yang memuatnya settle) — jadi `running.delete(req.id)` SELALU sudah terjadi di proses utama pada saat baris 699 `use-country-lock.ts` dieksekusi, dan `isInjectBusy()`/`routerSyncBusy()` yang dibaca `tryAcquire`/`canWriteRouter` tak akan salah menganggap inject INI masih berjalan. Jangan memicu G6 dari titik lain yang lebih awal.**

- [ ] **Step 2: Tulis tes gagal — inject tunggal sukses dengan mode Single DAN >1 kandidat memanggil `routerRotation.switchTo` dengan kandidat BERIKUTNYA (dihitung dari `status.activePort` saat ini, bukan index 0 statis)**

```tsx
test('inject tunggal sukses, Single mode, 3 kandidat: switchTo dipanggil dengan kandidat berikutnya', async () => {
  const bridge = createFakeBridge({
    routerRotation: { candidates: ['ether2', 'ether3', 'ether4'], status: { activePort: 'ether2', switching: false, drift: 'none', journal: null } },
  });
  const { result } = renderHook(() => useCountryLock(bridge));
  // ...picu inject tunggal sukses lewat jalur yang sudah diuji use-country-lock.test.tsx yang ada, mode Single...
  await waitFor(() => expect(bridge.routerRotation.switchTo).toHaveBeenCalledWith('ether3')); // index 1, bukan index 0 ('ether2')
});
```

- [ ] **Step 3: Jalankan, pastikan gagal**

Run: `bun run --cwd web test -- use-country-lock`
Expected: FAIL

- [ ] **Step 4: Implementasikan — di dalam blok `if (outcome === 'success')` `runInject` (lihat step 1), DI-AWAIT (lihat Catatan di bawah), TANPA pengecekan `mode === 'single'` (lihat Catatan item 6 di bawah): bila `candidates.length > 1`: `currentIndex = candidates.indexOf(status?.activePort ?? '')`, lalu (PERBAIKAN REVIEW PLAN — bukan `nextBridgeIndex(0, ...)` untuk kasus tak ketemu, lihat catatan di bawah) `targetIndex = currentIndex === -1 ? 0 : nextBridgeIndex(currentIndex, candidates.length, true)`, `await routerRotation.switchTo(candidates[targetIndex])` — hasil `{ok:false}` (apa pun `outcome`-nya) HANYA menambah satu baris log/toast informatif (mis. "Rotasi otomatis gagal, interface tetap di posisi semula — pindah manual lewat ◀/▶ bila perlu") dan TIDAK menggagalkan `runInject` itu sendiri (inject SUDAH sukses; G6 murni langkah tambahan sesudahnya, kegagalannya tidak membatalkan apa pun yang sudah tercatat). JANGAN menyentuh `apply({...})`/`reduceSession` manapun — keduanya reducer event progres yang TIDAK BERHUBUNGAN dengan G6 (lihat Files di atas).**

**Catatan await (temuan review plan, putaran `advisor()` kelima): G6 WAJIB di-`await` DI DALAM blok `outcome === 'success'`, SEBELUM `injecting` dikembalikan `false`** (pola PERSIS yang sudah ada di blok ini sendiri, komentar baris 700-701: "`injecting` tetap menyala sampai pencatatan selesai agar pembacaan serial berikutnya ... sudah melihat draft terbaru" — `await draftRef.current.addInjected(...)` di baris 719 adalah contoh yang SAMA). Tanpa `await`, `switchTo`-nya G6 berjalan di latar SAAT `injecting` SUDAH `false` secara React state, dan Auto Inject (`injectBlocker`, yang MEMANG sudah memeriksa `state.injecting`) dapat membaca `injecting: false` dan mencoba menginject device BERIKUTNYA SELAGI rotasi G6 masih menulis port router — persis kondisi yang gerbang `canWriteRouter()` (task 6) seharusnya mencegah TAPI yang justru akan menolak inject berikutnya itu dengan galat yang membingungkan (K12). Menunggu G6 sampai selesai sebelum `injecting` mati menutup jendela race ini sepenuhnya, karena gerbang yang sudah ada (`state.injecting`) otomatis ikut menahan.

**Catatan item 6 (temuan review plan, putaran `advisor()` kelima, diverifikasi lewat pembacaan kode langsung): TIDAK ADA field `mode` di `use-country-lock.ts`/`session-machine.ts`.** `mode` (`'single' | 'multi'`) adalah state TERPISAH di `country-lock-page.tsx` (`useState<'single' | 'multi'>('single')`, baris ~162), BUKAN bagian dari `useCountryLock()`. `runInject` (tempat G6 hidup) adalah fungsi KHUSUS alur Single Device Form — sesi Mode Multi punya alur inject-nya SENDIRI lewat `useMulti`/`use-multi.ts` yang TIDAK PERNAH memanggil `runInject`. Jadi G6 TIDAK PERNAH berjalan untuk sesi Multi BUKAN karena pengecekan runtime `mode === 'single'` (yang memang tak ada apa pun untuk diperiksa di titik ini), melainkan KARENA STRUKTUR KODE: `routerRotation.switchTo` hanya dipanggil dari dalam `runInject`, dan Multi tidak pernah menjalankan `runInject`. Konsekuensi: step 8 di bawah ("sesi Mode Multi sukses TIDAK PERNAH memicu rotasi") TIDAK BISA diuji lewat `useCountryLock`/`runInject` sama sekali (Multi tak pernah masuk ke sana) — lihat perbaikan step 8.

**Catatan off-by-one (temuan review plan):** bila `status.activePort` tak ditemukan di `candidates` (`currentIndex === -1` — belum pernah dirotasi untuk router ini, atau daftar kandidat baru saja diubah operator), tujuan rotasi WAJIB langsung `candidates[0]` (mulai dari awal daftar), BUKAN `nextBridgeIndex(0, candidates.length, true)` (yang akan melompat ke `candidates[1]`, seolah-olah kita SUDAH berada di index 0 dan tinggal maju satu — padahal kita TIDAK tahu posisi kita sama sekali). Jangan menyamakan "tak ketemu" dengan "ketemu di index 0" sebelum memanggil `nextBridgeIndex`.

**Catatan gerbang `switching` (temuan review plan, non-blocking tapi wajib diterapkan):** Auto Inject (pemicu otomatis berbasis lease DHCP, sudah ada sejak fase Multi) WAJIB ditahan selama `switching === true` (hasil `useRouterRotation`) — pola SAMA dengan `activeBlock` yang sudah menahan inject selama `prepareBridge` router berjalan (lihat CLAUDE.md bullet Multi-Device, "`injectBlocker`"). Tanpa ini, Auto Inject dapat mencoba menginject PERSIS saat rotasi sedang menulis port router, dan penolakan `routerSyncBusy()`/`canWriteRouter()` di sisi lain (K12/K14, task 6) akan membuat inject itu gagal dengan pesan yang membingungkan operator (seolah router tak terjangkau, padahal hanya rotasi sendiri yang sedang berjalan). Tambahkan `switching` ke kondisi gerbang Auto Inject yang sudah ada di `use-country-lock.ts`/`session-machine.ts`.

- [ ] **Step 5: Jalankan, pastikan lulus**

Run: `bun run --cwd web test -- use-country-lock`
Expected: PASS

- [ ] **Step 6: Tambah tes — kandidat kosong atau satu interface = no-op aman (review focus), DAN dua inject berurutan maju ke kandidat BERBEDA tiap kali (temuan review plan, putaran `advisor() `kelima — ini yang sebenarnya membuktikan perbaikan update optimis `activePort` task 7 step 4 bekerja, bukan hanya hook-nya sendiri)**

```tsx
test('inject tunggal sukses dengan 0 atau 1 kandidat: tidak memanggil switchTo', async () => {
  const bridge = createFakeBridge({ routerRotation: { candidates: [], status: { activePort: null, switching: false, drift: 'none', journal: null } } });
  const { result } = renderHook(() => useCountryLock(bridge));
  // ...picu inject tunggal sukses mode Single...
  expect(bridge.routerRotation.switchTo).not.toHaveBeenCalled();
});

test('dua inject tunggal sukses berurutan maju ke kandidat BERBEDA tiap kali (bukan menargetkan ulang interface yang sama)', async () => {
  const bridge = createFakeBridge({
    routerRotation: { candidates: ['ether2', 'ether3', 'ether4'], status: { activePort: 'ether2', switching: false, drift: 'none', journal: null } },
  });
  bridge.routerRotation.switchTo.mockImplementation(async (_brandId, target) => {
    bridge.routerRotation.status.mockResolvedValue({ activePort: target, switching: false, drift: 'none', journal: null });
    return { ok: true, active: target };
  });
  const { result } = renderHook(() => useCountryLock(bridge));
  // ...picu inject tunggal sukses PERTAMA, mode Single...
  await waitFor(() => expect(bridge.routerRotation.switchTo).toHaveBeenNthCalledWith(1, 'ether3'));
  // ...picu inject tunggal sukses KEDUA (device berikutnya), mode Single...
  await waitFor(() => expect(bridge.routerRotation.switchTo).toHaveBeenNthCalledWith(2, 'ether4')); // BUKAN 'ether3' lagi -- gagal tanpa perbaikan update optimis task 7 step 4
});
```

- [ ] **Step 7: Jalankan, pastikan lulus**

Run: `bun run --cwd web test -- use-country-lock`
Expected: PASS

- [ ] **Step 8 (DIKOREKSI, putaran `advisor()` kelima — bukan tes runtime lagi, lihat Catatan item 6 di step 4): sesi MODE MULTI sukses TIDAK PERNAH memicu rotasi — dijamin STRUKTUR KODE, bukan gerbang runtime `mode === 'single'` (yang TIDAK ADA field-nya di scope ini, lihat step 4). Verifikasi dengan `grep -rn "routerRotation.switchTo" web/src/modules/countrylock/` SETELAH task ini selesai: SATU-SATUNYA kemunculan harus di dalam `runInject` (`use-country-lock.ts`); `use-multi.ts`/`useMulti` TIDAK BOLEH memunculkan hasil apa pun. Bila muncul di luar `runInject`, itu bug — perbaiki sebelum lanjut.**

- [ ] **Step 9: Jalankan grep di atas, pastikan hanya SATU kemunculan di `runInject`**

Run: `grep -rn "routerRotation.switchTo" web/src/modules/countrylock/`
Expected: tepat satu baris, di dalam fungsi `runInject` milik `use-country-lock.ts`

- [ ] **Step 10: Tulis tes gagal — `completedInterfaces` bertambah berisi interface yang sedang aktif setiap inject tunggal sukses (spek §5.4, "Perangkat di interface ini sudah selesai diinject")**

```tsx
test('completedInterfaces bertambah setelah inject tunggal sukses', () => {
  const bridge = createFakeBridge({ routerRotation: { candidates: [], status: { activePort: 'ether3', switching: false, drift: 'none', journal: null } } });
  const { result } = renderHook(() => useCountryLock(bridge));
  // ...picu inject tunggal sukses...
  expect(result.current.completedInterfaces.has('ether3')).toBe(true);
});

test('completedInterfaces kosong di awal sesi baru', () => {
  const bridge = createFakeBridge({});
  const { result } = renderHook(() => useCountryLock(bridge));
  expect(result.current.completedInterfaces.size).toBe(0);
});
```

- [ ] **Step 11: Jalankan, pastikan gagal lalu implementasikan `completedInterfaces` (state `Set<string>` lokal hook, `useState`, ditambah SETIAP inject tunggal sukses dengan `status.activePort` SAAT ITU — sebelum rotasi langkah 4 berjalan, karena pesan ini soal interface yang BARU SELESAI diinject, bukan yang akan dituju) sampai lulus**

Run: `bun run --cwd web test -- use-country-lock`
Expected: PASS

- [ ] **Step 12: Teruskan `completedInterfaces` ke `SingleDeviceForm` lewat `web/src/modules/countrylock/components/country-lock-page.tsx`** (berkas yang SAMA dengan yang sudah diubah task 7 step 8 untuk meneruskan `routerRotation` — tambahkan satu prop lagi di titik yang sama, bukan titik baru)

- [ ] **Step 13: Jalankan seluruh tes web dan countrylock**

Run: `bun run --cwd web test && bun run --cwd countrylock test`
Expected: PASS

- [ ] **Step 14: Commit**

```bash
git add web/src/modules/countrylock/use-country-lock.ts web/src/modules/countrylock/use-country-lock.test.tsx
git commit -m "feat(countrylock): rotasi otomatis pasca-inject sukses (G6) di renderer, hanya Mode Tunggal, penanda sudah-diinject per sesi (fase 6 potongan)"
```

---

## Task 9: Dokumentasi, changelog, checklist E2E

**Files:**
- Modify: `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md` §5.7 (catatan: potongan rotasi interface dikerjakan, tautan ke plan ini)
- Modify: `docs/superpowers/specs/2026-12-10-country-lock-router-fase-6-design.md` §7 (tandai dikerjakan, catat koreksi versi jembatan v18→v19 dan mutex bersama — lihat Catatan Implementer di atas)
- Modify: `CLAUDE.md` (satu butir baru "Rotasi interface Mode Tunggal (fase 6, potongan)", ringkas: file, jembatan v19, mutex bersama)
- Modify: `docs/e2e-checklist-desktop.md` (bagian baru, gerbang spek §6: urutan tambah-dulu-hapus di router nyata, bentuk jawaban `/rest/interface/bridge/host`, `clearArp` lewat REST, rotasi otomatis pasca-inject di Ubiquiti nyata)
- Create: `desktop/changelog.d/20261213-country-lock-router-rotasi-interface-tunggal.md`
- Create: `server/changelog.d/20261213-country-lock-router-rotasi-interface-tunggal.md`

**Catatan (temuan review plan — tak ada `web/changelog.d/`, aturan sudah jelas di CLAUDE.md):** "WAJIB setiap membuat PR ke `dev` yang mengubah kode: sertakan fragmen changelog BARU di `server/changelog.d/` dan/atau `desktop/changelog.d/`... perubahan `web/` dan `shared/` dihitung KEDUANYA (server dan desktop), jadi butuh satu fragmen di tiap komponen." Task 7 dan 8 mengubah `web/src/modules/countrylock/`, jadi butuh fragmen di KEDUA `server/changelog.d/` DAN `desktop/changelog.d/` — tidak ada folder `web/changelog.d/` untuk dicek, dan tidak ada ambiguitas di sini.

- [ ] **Step 1: Tulis fragmen changelog desktop DAN server** — isi SAMA di kedua berkas, baris gaya commit: `feat(countrylock): rotasi interface Mode Tunggal tanpa colok-cabut kabel (fase 6 potongan)`

- [ ] **Step 2: Jalankan validasi changelog**

Run: `bun run changelog validate desktop && bun run changelog validate server`
Expected: tanpa galat.

- [ ] **Step 3: Update §5.7 spek induk dan §7 spek fase-6 — tambahkan paragraf singkat: "Dikerjakan 2026-12-13, lihat `docs/superpowers/plans/2026-12-13-country-lock-router-rotasi-interface-tunggal.md`; jembatan v19 (bukan v18 seperti draf awal — v18 sudah dipakai langkah 3); gerbang sibuk gabungan `canWriteRouter()` (mutex tulis router + `isInjectBusy()`) menggantikan flag lokal yang diusulkan draf awal; G6 (rotasi otomatis pasca-inject) sepenuhnya di renderer (`use-country-lock.ts`), bukan proses utama."**

- [ ] **Step 4: Tambah butir CLAUDE.md** (ringkas, ikuti gaya butir Country Lock lain yang sudah ada — padat, menyebut file dan keputusan penting, bukan menyalin isi plan)

- [ ] **Step 5: Tambah bagian baru `docs/e2e-checklist-desktop.md`** — daftar periksa: (a) urutan tambah-dulu-hapus-belakangan benar-benar tidak memutus akses sesaat pun di router nyata; (b) bentuk jawaban `/rest/interface/bridge/host` untuk deteksi port komputer (G3, masih [Spike/Builder] di spek); (c) `clearArp` berfungsi lewat REST sesuai pola task 2; (d) rotasi otomatis pasca-inject sukses di perangkat Ubiquiti nyata, Mode Tunggal; (e) checklist kandidat untuk router baru; (f) mencoba memutar interface SAAT inject berjalan harus ditolak `busy`, bukan diam-diam menunggu atau menulis router di tengah inject.

- [ ] **Step 6: Commit**

```bash
git add docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md docs/superpowers/specs/2026-12-10-country-lock-router-fase-6-design.md CLAUDE.md docs/e2e-checklist-desktop.md desktop/changelog.d/ server/changelog.d/
git commit -m "docs(countrylock): catat rotasi interface Mode Tunggal selesai, checklist E2E, changelog (fase 6 potongan)"
```

---

## Final: Jalankan seluruh test suite yang relevan sekali lagi

Run: `bun run --cwd countrylock test && bun run --cwd desktop test && bun run --cwd desktop typecheck && bun run --cwd web test -- --run countrylock`
Expected: PASS semua.

Lanjutkan dengan **superpowers:finishing-a-development-branch** setelah final review whole-branch (subagent-driven-development) atau verifikasi manual (native) selesai.
