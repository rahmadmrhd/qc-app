# OCR Scan 1: Kamera Komputer — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Operator Country Lock desktop membaca username dan password dari stiker lewat webcam, masuk antrean kredensial, dan dicoba otomatis, termasuk kemungkinan lain untuk huruf mirip.

**Architecture:** Logika murni (format label, huruf mirip, kandidat, aturan kolam) di `countrylock/src/`. OCR berjalan di Web Worker di renderer. Proses utama tetap pemilik kolam kredensial dan urutan percobaan. Aset model ikut installer, tidak ikut manifest pembaruan UI.

**Tech Stack:** Electron, React, `ppu-paddle-ocr@6.12.0` (`ppu-paddle-ocr/web`), `onnxruntime-web` 1.x, Vite, zod, vitest, `bun:test`.

**Spec:** `docs/superpowers/specs/2027-01-01-country-lock-ocr-stiker-design.md` (disetujui pemilik 2027-01-01). Baca bersama rencana ini.

**Cakupan:** hanya PR 1. Bagian ponsel (rute `/ocr-scan`, SSE, QR) direncanakan sesudah Gerbang 1 di ponsel, karena hasilnya dapat mengubah model dan ukuran gambar. Di PR ini pilihan sumber **Ponsel** tidak ditampilkan.

## Eksekusi [keputusan pemilik 2027-01-01]

- Implementer: `delegate_task` ke `antigravity_2` / `antigravity_3`, model `gemini-helium`. Habis usage keduanya: `antigravity`, model `gemini-4-neon`.
- Tanpa review per task. Satu review akhir putaran (kode + skill `security-audit`) atas seluruh perubahan.
- Child dilarang commit, push, dan men-spawn agent. Commit per task oleh sesi utama.
- Urutan: Task 1 → 2. Task 3 dan 4 boleh paralel dengan Task 1-2. Task 5 → 6 → 7 berurutan, satu child. Task 8 → 9 sesudah 7. Task 10 terakhir.

## Global Constraints

Child tidak membaca `CLAUDE.md` otomatis; baca bagian Country Lock dan desktop di `CLAUDE.md` akar, dan patuhi:

- Worktree `D:\Project\.wt\qc\ocr-stiker`, branch `feat/country-lock-ocr-stiker`. Bun: `export PATH="$HOME/.bun/bin:$PATH"`.
- Repositori **publik**: tanpa foto stiker asli, sandi, token, nomor seri, atau MAC nyata.
- Password tidak pernah ke log, galat, `localStorage`, database, atau nama tes.
- Logika Country Lock di `countrylock/src/` (murni, tanpa `node:*`/DOM), bukan `shared/`.
- Jembatan: `BRIDGE_VERSION` 31 → **32**, konstanta `OCR_BRIDGE_VERSION = 32`; `UI_MIN_BRIDGE_VERSION` tetap 12. Jembatan < 32 = saklar OCR tidak tampil.
- Anggaran build: potongan JS ≤ 600 KB gzip, pra-cache ≤ 5,5 MB.
- Tanpa unduhan dari Hugging Face atau CDN saat aplikasi berjalan.
- UI memakai kit yang ada: `Select` (bukan `<select>`), `FormDialog`, `ActionButton`, `Badge`, token warna `-text`.
- Teks UI bahasa Indonesia santai. Nama fitur di layar: **OCR Scan**.
- Komentar di `desktop/src/main/credentials/pool.ts` yang melarang menyentuh `engine.ts` (N2) digantikan spek ini; perbarui komentarnya.

## Review Focus

- Perangkat baru memakai IP yang sama dengan perangkat sebelumnya: password yang ditolak perangkat lama tetap dicoba pada perangkat baru (Task 9).
- Keadaan baris berubah (`trying` → `rejected`): mode Tunggal tidak mengulang daftar login dari awal (Task 9).
- Alternatif berhasil saat entri sedang "dipegang": password baris tetap terganti sebelum inject memakainya (Task 6, 7).
- Password alternatif muncul di keluaran SSH: tersamarkan `***` (Task 6).
- Stiker yang sama tetap di depan webcam sesudah ditolak: tidak ada percobaan login baru (Task 5).

---

### Task 1: Aset OCR dan pembacaan di Web Worker (bukti teknis)

**Files:**
- Create: `web/ocr-assets/` (`PP-OCRv6_tiny_det.ort`, `PP-OCRv6_small_rec.ort`, `ppocrv6_dict.txt`, `LICENSE` Apache-2.0, `SUMBER.md` berisi asal dan sha256)
- Create: `countrylock/src/ocr/assets.ts`, `web/ocr-assets-plugin.ts`
- Create: `web/src/modules/countrylock/ocr/ocr.worker.ts`, `web/src/modules/countrylock/ocr/ocr-engine.ts`
- Modify: `web/vite.config.ts`, `web/package.json` (tambah `ppu-paddle-ocr@6.12.0` persis, `onnxruntime-web`)
- Test: `web/src/modules/countrylock/ocr/assets.test.ts`, `ocr-engine.test.ts`

Model disalin dari `C:\Users\Rahmad Maulana\AppData\Local\Temp\claude\c94f3347aa7c234d\7f8f5a25-8ae2-49eb-b777-6507bb9e06ad\scratchpad\ocr-uji\m\`. Bila folder itu sudah tidak ada, unduh sekali lewat pustaka (cache `~/.cache/ppu-paddle-ocr`) dan catat URL di `SUMBER.md`.

**Interfaces:**
- Produces:
```ts
// countrylock/src/ocr/assets.ts
export const OCR_ASSET_VERSION = '1-ort<versi onnxruntime-web>';
export const OCR_BASE_PATH = `/ocr/${OCR_ASSET_VERSION}/`;
export const OCR_FILES = { detection: 'PP-OCRv6_tiny_det.ort', recognition: 'PP-OCRv6_small_rec.ort', dictionary: 'ppocrv6_dict.txt' } as const;
export interface OcrWord { text: string; x: number; y: number; width: number; height: number; confidence: number }
// ocr-engine.ts
export interface OcrEngine { recognize(image: ImageBitmap): Promise<OcrWord[]>; dispose(): void }
export type OcrLoadError = 'outdated' | 'failed';
export function createOcrEngine(onProgress?: (loaded: number, total: number) => void): Promise<OcrEngine>; // menolak dengan OcrLoadError
```
Plugin Vite menyajikan `OCR_BASE_PATH` (berkas `web/ocr-assets/` + `.wasm`/`.mjs` dari `onnxruntime-web/dist`) di dev lewat middleware dan di build lewat `emitFile`. `ort.env.wasm.wasmPaths = OCR_BASE_PATH`, `numThreads = 1`. 404 pada berkas versi itu = `'outdated'`; galat lain = `'failed'`.

- [ ] **Step 1: Tes gagal.** `assets.test.ts`: `OCR_ASSET_VERSION` memuat `version` dari `onnxruntime-web/package.json`; ketiga berkas `OCR_FILES` ada di `web/ocr-assets/`. `ocr-engine.test.ts` (worker palsu): jawaban 404 → menolak `'outdated'`; galat lain → `'failed'`; `recognize` mengembalikan `OcrWord[]` dari pesan worker.
- [ ] **Step 2:** `bun run --cwd web test src/modules/countrylock/ocr` → FAIL.
- [ ] **Step 3:** Implementasi. Worker memakai `PaddleOcrService` dari `ppu-paddle-ocr/web` dengan ketiga berkas diberikan sebagai `ArrayBuffer`, lalu memetakan hasil `recognize` ke `OcrWord[]`. Bila pustaka tidak jalan di worker, ganti isi `ocr.worker.ts` dengan `onnxruntime-web` langsung (antarmuka `OcrEngine` tetap) dan laporkan.
- [ ] **Step 4:** Tes → PASS.
- [ ] **Step 5: Bukti nyata.** `bun run build`, lalu dengan halaman uji sementara (tidak di-commit) baca gambar teks buatan di Chrome dan di `electron .` (`app://qc`). Lulus = teks terbaca di keduanya tanpa galat CSP di console. Laporkan waktu per gambar. **Bila gagal, berhenti dan laporkan sebelum task lain yang bergantung.**
- [ ] **Step 6: Commit** `feat(ocr): aset model dan pembacaan di Web Worker`

### Task 2: Penyajian aset: server, desktop, manifest, penjaga

**Files:**
- Modify: `server/src/http/static.ts`, `desktop/src/main/app-protocol.ts`, `desktop/src/main/index.ts` (`createAppHandler`), `scripts/build-ui-manifest.ts`, `scripts/verify-dist.ts`, `desktop/scripts/verify-pack.ts`
- Test: `server/src/http/static.test.ts`, `desktop/src/main/app-protocol.test.ts`, `scripts/ui-manifest.test.ts`, `scripts/verify-dist.test.ts`

**Interfaces:**
- Consumes: `OCR_BASE_PATH`.
- Produces: `createAppHandler(rootOf, proxy, catalogFiles, ocrRoot?: string)`.

- [ ] **Step 1: Tes gagal.**
  - static: `/ocr/x/a.wasm` → `cache-control: public, max-age=31536000, immutable`, `content-type: application/wasm`; berkas tak ada → 404.
  - app-protocol: dengan `ocrRoot` berbeda dari `rootOf`, `app://qc/ocr/x/a.wasm` dibaca dari `ocrRoot`, `Content-Type: application/wasm`; tak ada → 404 (bukan `index.html`); `/ocr/x/a.ort` → `application/octet-stream`.
  - manifest: `buildUiManifest` tidak memuat jalur berawalan `ocr/`.
- [ ] **Step 2:** Jalankan ketiganya → FAIL.
- [ ] **Step 3:** Implementasi. `ocrRoot` = `ui-baseline` terkemas (saat pengembangan `server/dist`). `verify-dist`: gagal bila `assets/` memuat `.wasm` ONNX (`ort-*.wasm`) atau `ocr/<versi>/` tidak lengkap. `verify-pack`: `resources/ui-baseline/ocr/<versi>/` lengkap.
- [ ] **Step 4:** Tes → PASS; `bun run build` → `verify-dist` OK.
- [ ] **Step 5: Commit** `feat(ocr): sajikan aset OCR dari installer dan server, di luar manifest UI`

### Task 3: Format label

**Files:**
- Create: `countrylock/src/ocr/label-format.ts`, `countrylock/src/ocr/label-format.test.ts`

**Interfaces:**
- Consumes: `OcrWord`.
- Produces:
```ts
export type Charset = 'upper' | 'mixed';
export interface LabelFormat { username: string; password: string; charset: Charset }
export const DEFAULT_LABEL_FORMAT: LabelFormat; // '{username|user}', '{password|pass|pw}', 'upper'
export function labelFormatProblem(format: LabelFormat): string | null;
export function readLabel(words: readonly OcrWord[], format: LabelFormat): { username: string; password: string } | null;
```

- [ ] **Step 1: Tes gagal.** Helper `row(y, ...teks)` membuat `OcrWord` berderet. Kasus dan hasil:

| Baris stiker | Format | Hasil |
|---|---|---|
| `User: admin` / `Password: Ab3xQ` | bawaan | `admin` / `AB3XQ` |
| sama | charset `mixed` | `admin` / `Ab3xQ` |
| `USERNAME` di atas `admin` (nilai tepat di bawah label) / `pw=K9#z!` | mixed | `admin` / `K9#z!` |
| satu kata `Password:XY12` + `User.root` | bawaan | `root` / `XY12` |
| `PASSWORD XY12` | username `root` | `root` / `XY12` |
| `Passport: 123` | username `root` | `null` |
| `User: Password: XY12` (username kosong) | bawaan | `null` |
| `Password: XY12` saja | bawaan | `null` |

`labelFormatProblem`: password `admin` (tanpa `{}`) → pesan; `{}` kosong → pesan; `{pass` → pesan; bawaan → `null`. Nilai > 128 (username) atau > 256 (password) atau berkarakter kontrol → `readLabel` `null`.
- [ ] **Step 2:** `bun run --cwd countrylock test src/ocr/label-format` → FAIL.
- [ ] **Step 3:** Implementasi. Kata dikelompokkan menjadi baris menurut tumpang tindih vertikal ≥ 50%, urut `x`, digabung spasi. Label dicari sebagai kata utuh tanpa peduli huruf besar, label terpanjang dulu untuk kedua isian. Nilai = token pertama sesudah pemisah `[:=.\-\s]*`; kosong → token pertama baris tepat di bawah yang tumpang tindih horizontal; token yang berupa label = kosong. `upper` hanya mengubah password.
- [ ] **Step 4:** Tes → PASS.
- [ ] **Step 5: Commit** `feat(ocr): penguraian label stiker menurut format`

### Task 4: Huruf mirip dan hitungan kandidat

**Files:**
- Create: `countrylock/src/ocr/similar.ts`, `candidates.ts`, dan `*.test.ts`

**Interfaces:**
- Consumes: `Charset`.
- Produces:
```ts
export const ALTERNATIVES_MAX = 3;
export function sameUpToSimilar(a: string, b: string, charset: Charset): boolean;
export function isSimilarChar(c: string, charset: Charset): boolean; // untuk garis bawah di UI
export function buildAlternatives(password: string, charset: Charset, seen: readonly string[], rejected: ReadonlySet<string>): string[];
export const READINGS_NEEDED = 5;
export const CANDIDATE_IDLE_MS = 5000;
export const CANDIDATES_SHOWN = 3;
export interface Candidate { username: string; password: string; count: number }
export interface Accepted { username: string; password: string; seen: string[] } // seen: password lain username sama, urut count
export function createCandidateTracker(): {
  read(pair: { username: string; password: string }, now: number): Accepted | null;
  pick(pair: { username: string; password: string }): Accepted;
  list(): Candidate[];           // urut count, maks. CANDIDATES_SHOWN
  msLeft(now: number): number;
  expire(now: number): boolean;  // true bila daftar dikosongkan
  reset(): void;
};
```
Kelompok `upper` berurutan `0O`, `1I`, `8B`, `5S`, `2Z`. `mixed`: `0oO`, `1Il`, `8B`, `5Ss`, `2Zz`, `9g`.

- [ ] **Step 1: Tes gagal.**
```ts
expect(buildAlternatives('A0B1', 'upper', [], new Set())).toEqual(['AOB1', 'A0BI', 'A081']);
expect(buildAlternatives('A0B1', 'upper', ['A081', 'ZZZZ'], new Set())).toEqual(['A081', 'AOB1', 'A0BI']);
expect(buildAlternatives('A0B1', 'upper', [], new Set(['AOB1']))).toEqual(['A0BI', 'A081']);
expect(buildAlternatives('XYW', 'upper', [], new Set())).toEqual([]);
expect(sameUpToSimilar('aIb', 'alb', 'mixed')).toBe(true);
expect(sameUpToSimilar('aIb', 'alb', 'upper')).toBe(false);
```
Tracker: bacaan ke-5 pasangan sama mengembalikan `Accepted` dan mengosongkan daftar; ke-1 sampai ke-4 `null`; `expire` pada `now + 5000` mengosongkan, pada `now + 4999` tidak; `msLeft` daftar kosong = 0.
- [ ] **Step 2:** `bun run --cwd countrylock test src/ocr` → FAIL.
- [ ] **Step 3:** Implementasi. Urutan alternatif: `seen` yang mirip (urutan masukan), lalu satu huruf ditukar menurut urutan kelompok lalu posisi kiri ke kanan; tanpa duplikat, tanpa `password` sendiri, tanpa `rejected`; potong di `ALTERNATIVES_MAX`.
- [ ] **Step 4:** Tes → PASS.
- [ ] **Step 5: Commit** `feat(ocr): alternatif huruf mirip dan hitungan kandidat`

### Task 5: Aturan kolam

**Files:**
- Modify: `countrylock/src/credentials/pool.ts`, `index.ts`; `desktop/src/main/credentials/pool.ts` (bungkus dan teruskan operasi baru, `notify(true)` bila keadaan berubah)
- Create: `countrylock/src/credentials/attempt-memory.ts`
- Test: `countrylock/src/credentials/pool.test.ts`, `attempt-memory.test.ts`, `desktop/src/main/credentials/pool.test.ts`

**Interfaces:**
- Consumes: `sameUpToSimilar`, `buildAlternatives`, `Charset`.
- Produces:
```ts
export type CredentialSource = 'manual' | 'ocr-computer';
export type RowState = 'waiting' | 'trying' | 'rejected' | 'success';
// tambahan QueuedCredential, semua opsional:
//   source, alternatives: string[], rejected: string[], state: RowState, altIndex: number, successSerial: string, original: string, charset: Charset
export interface ScanEntry { username: string; password: string; seen: string[]; charset: Charset; source: 'ocr-computer' }
export type ScanOutcome = 'added' | 'replaced' | 'exists' | 'already-rejected' | 'invalid';
// CredentialStore bertambah:
addScan(entry: ScanEntry, now: number): { outcome: ScanOutcome; id: number };
report(id: number, password: string, result: 'trying' | 'rejected' | 'success' | 'released', serial?: string): boolean;
nextAlternative(tried: ReadonlySet<string>): { id: number; username: string; password: string; index: number; total: number } | null;
// attempt-memory.ts
export const ALTERNATIVE_ATTEMPTS_MAX = 6;
export interface AttemptMemory { rejected: Set<string>; alternatives: number }
export const createAttemptMemory: () => AttemptMemory;
export const pairKey: (c: { username: string; password: string }) => string; // `${username}\u0000${password}`
```

Aturan (spek §3.5, §5):
- Alternatif **bukan** entri ber-ID; disimpan di baris induk. `candidates`, `list`, `count` tidak berubah jumlahnya.
- `addScan`: baris sama = username sama dan `sameUpToSimilar`. Belum ditolak → `exists`; bila password beda, ia menjadi `alternatives[0]` (kecuali baris `success`). `rejected` dan password ada di `rejected` → `already-rejected`, baris tak berubah. `rejected` dan password baru → `replaced` dengan **ID baru** (mesin memakai kursor ID naik), `rejected` lama dibawa, alternatif dibuat ulang.
- `report('success')` dengan password alternatif: password baris = alternatif, `original` = password lama, alternatif dikosongkan. **Tanpa** pemeriksaan `held`. Sukses password utama juga mengosongkan alternatif.
- `state` `rejected` hanya bila password utama **dan** semua alternatif ada di `rejected`, dan belum pernah `success`. `success` tidak pernah turun. `released` mengembalikan `trying` ke `waiting`.
- `nextAlternative`: putaran `k = 0..2`, tiap putaran semua baris belum `success` urut ID; lewati pasangan di `tried`.
- `update` manual membuang `alternatives`, `original`, `rejected`, `state`.

- [ ] **Step 1: Tes gagal**, satu per butir di atas. Wajib: sesudah `report(id,'A0','rejected')` pada semua password, `addScan` password `A0` yang sama → `already-rejected` dan `state` tetap `rejected`; `nextAlternative` dua baris memberi alternatif pertama baris 1, pertama baris 2, baru kedua baris 1.
- [ ] **Step 2:** `bun run --cwd countrylock test src/credentials` → FAIL.
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** Tes countrylock dan `bun run --cwd desktop test src/main/credentials` → PASS.
- [ ] **Step 5: Commit** `feat(countrylock): aturan kolam untuk hasil scan dan huruf mirip`

### Task 6: Mesin Multi

**Files:**
- Modify: `countrylock/src/multi/engine.ts`
- Test: `countrylock/src/multi/engine.test.ts` (port palsu `fakes.ts`)

**Interfaces:**
- Consumes: Task 5.
- Produces: `MultiEngine.addScanned(entry: ScanEntry): ScanOutcome`.

Perubahan:
- `DeviceRecord` bertambah `memory: AttemptMemory` dan `alternative: { id: number; password: string } | null`; direset bersama `rejectedUpTo` (sesi IP baru).
- Titik sisip alternatif: `processDevice`, sesudah antrean dan sandi tersimpan ditolak, **sebelum** `endOfQueue`. Entri utama yang baru masuk tetap didahulukan.
- Satu fungsi `currentCred(d)` menggantikan tiga pemakaian `credentialById(d.credentialId, …)`.
- Alternatif diterima: `store.report(id, pw, 'success', serial)` dulu, lalu `d.alternative = null`, sehingga inject memakai password baris yang sudah dipromosikan.
- Pasangan di `memory.rejected` tidak dikirim lagi. `memory.alternatives >= 6` → `waiting` dengan pesan `Jatah huruf mirip habis`.
- `mask()` juga menyamarkan semua `alternatives` dan `original`.
- `addCredential` menghapus `pairKey` itu dari `memory.rejected` semua perangkat. `addScanned`: `added`/`replaced`/`exists` memanggil `retryExhausted(id)`.
- Laporkan `trying`/`rejected`/`success`/`released` ke kolam di sekitar tiap pembacaan dan inject.

- [ ] **Step 1: Tes gagal:** (a) entri scan password salah, alternatif benar → perangkat `ready`, password baris berganti, `original` terisi; (b) entri utama kedua dicoba sebelum alternatif entri pertama; (c) percobaan ke-7 alternatif tidak terjadi dan pesannya `Jatah huruf mirip habis`; (d) galat `UNAVAILABLE` tidak memajukan alternatif; (e) keluaran SSH yang memuat password alternatif menjadi `***`; (f) `addScanned` `already-rejected` tidak memicu pembacaan.
- [ ] **Step 2:** `bun run --cwd countrylock test src/multi` → FAIL.
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** Seluruh tes countrylock → PASS.
- [ ] **Step 5: Commit** `feat(countrylock): Multi mencoba kemungkinan huruf mirip`

### Task 7: Jembatan v32 dan proses utama

**Files:**
- Modify: `countrylock/src/bridge-channels.ts`, `bridge-contract.ts`; `desktop/src/preload/index.ts`, `desktop/src/main/ipc.ts`, `index.ts`, `multi/host.ts`; `web/src/modules/countrylock/fake-bridge.ts`
- Test: `desktop/src/main/ipc.test.ts`, `countrylock/src/bridge-contract.test.ts`

**Interfaces:**
- Produces:
```ts
export const OCR_BRIDGE_VERSION = 32;
// kanal baru credentialAddScan: 'qc:credentials:addScan'
bridge.credentials.addScan(entry: ScanEntry): Promise<ScanOutcome>;
// CredentialListDto bertambah (opsional): source, state, serial, altIndex, altTotal, original
// DeviceRequestSchema dan InjectRequestSchema bertambah attemptSession?: z.uuid()
// DeviceInfoResult gagal bertambah hint?: 'similar-exhausted'
```

- `CredentialAddScanSchema` ketat dan terpisah: username (`UsernameSchema`), password 1-256, `seen` maks. 10 string 1-256, `charset` enum, `source` literal. `CredentialAddSchema` tidak berubah.
- `ipc.ts`: `addScan` diteruskan ke `multiHost` (berlaku juga tanpa batch). `deviceReadInfo` dan `injectRun` tanpa kredensial: urutan bawaan → antrean → diingat → `nextAlternative`; memori percobaan per `attemptSession` (tanpa field = tanpa memori; simpan maks. 32 sesi terakhir); lewati `pairKey` yang ditolak; berhenti di 6 alternatif; `holdSingleAttempt` tetap memakai id induk; `report` di sekitar tiap percobaan; alternatif berhasil dipromosikan sebelum `credential` dikembalikan. `credentialAdd` manual menghapus pasangan itu dari semua memori.

- [ ] **Step 1: Tes gagal:** alternatif berhasil di `deviceReadInfo` → hasil `ok`, `credentials.list` menampilkan password alternatif dan `original`; panggilan kedua dengan `attemptSession` sama tidak mengirim ulang pasangan yang ditolak, dengan sesi berbeda mengirim lagi; maksimal 6 alternatif dengan `hint`; `injectRun` memakai urutan yang sama; `addScan` dengan field asing ditolak.
- [ ] **Step 2:** `bun run --cwd desktop test src/main/ipc` → FAIL.
- [ ] **Step 3:** Implementasi, `BRIDGE_VERSION = 32`, fake bridge mengikuti.
- [ ] **Step 4:** `bun run --cwd desktop test`, `bun run --cwd desktop typecheck`, `bun run --cwd countrylock test` → PASS.
- [ ] **Step 5: Commit** `feat(desktop): jembatan v32 untuk hasil scan OCR`

### Task 8: Panel Kamera OCR

**Files:**
- Create: `web/src/modules/countrylock/ocr/ocr-prefs.ts`, `use-ocr-scan.ts`, `components/ocr/ocr-camera-panel.tsx`, `components/ocr/label-format-dialog.tsx`, dan tesnya
- Modify: `components/country-lock-page.tsx`

**Interfaces:**
- Consumes: `createOcrEngine`, `readLabel`, `createCandidateTracker`, `bridge.credentials.addScan`, `useCameraStream` (`web/src/components/camera/use-camera-stream.ts`, ikuti pemakaian di kamera foto).
- Produces:
```ts
export interface OcrPrefs { enabled: boolean; cameraId: string; rotate: 0 | 90 | 180 | 270 }
export function useOcrPrefs(): [OcrPrefs, (patch: Partial<OcrPrefs>) => void]; // localStorage qc.countrylock.ocr
export function loadLabelFormat(brandId: string): LabelFormat;                  // qc.countrylock.ocr.format
export function saveLabelFormat(brandId: string, format: LabelFormat): void;
```

Catatan Task 1: pra-cache tinggal sekitar 230 KB dari 5,5 MB. Begitu `ocr-engine.ts` diimpor rute Country Lock, tambahkan `assets/ocr.worker-*.js` ke `globIgnores` di `web/src/app/pwa/pwa-config.ts`.

Perilaku: satu gambar pada satu waktu, selalu gambar terbaru, sesuai rotasi; mesin dibuat hanya saat panel pertama dibuka. Panel berada di area tengah, berdampingan dengan panel web dan tetap tampil saat panel web disembunyikan, di Tunggal dan Multi; tidak boleh tertutup `WebContentsView` (wilayah tata letak terpisah, ukuran panel web dikirim ulang). Isi: pilih kamera (`Select`), putar, zoom, status, maks. 3 kandidat `n/5` dengan hitung mundur, ketuk = `pick`. Tombol X mematikan OCR. Status: `Belum ada teks`, `Label tidak cocok dengan format`, `Sedang membaca`, `Sudah ada di antrean`, `Sudah dicoba, ditolak`, `Perbarui aplikasi desktop`, `Kamera atau model gagal dimuat` + **Coba lagi**.

- [ ] **Step 1: Tes gagal** (mesin dan kamera palsu): 5 bacaan sama → `addScan` sekali dengan `source: 'ocr-computer'`; format per Merk tersimpan dan terbaca setelah ganti Merk; `localStorage` tidak memuat password sesudah scan; `'outdated'` → teks perbarui; panel dilepas → kamera berhenti dan `dispose` terpanggil.
- [ ] **Step 2:** `bun run --cwd web test src/modules/countrylock` → FAIL.
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** Tes → PASS, `bun run typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(countrylock): panel kamera OCR Scan`

### Task 9: Panel Kredensial dan perilaku percobaan

**Files:**
- Modify: `components/workbench/credential-section.tsx`, `components/country-lock-page.tsx`, `use-country-lock.ts`, `use-multi-credential.ts`, `use-credentials.ts`
- Test: tes yang sudah ada untuk ketiganya

**Interfaces:**
- Consumes: `useOcrPrefs`, `CredentialListDto` baru, `isSimilarChar`.

- Saklar **OCR Scan** di atas daftar (hanya jembatan ≥ 32); saat menyala tampil baris **Format label** (buka `label-format-dialog`: dua isian + "Isi password": `Huruf besar dan angka` / `Huruf besar, kecil, dan angka`).
- Baris: asal (`OCR komputer` / `Manual`), keadaan `Menunggu` / `Dicoba` / `Coba huruf mirip n/m` / `Ditolak` / `Berhasil` + SN, huruf rawan bergaris bawah `text-warning-text`, baris terkoreksi menulis `Bacaan awal: …`.
- OCR menyala: dialog kredensial tidak terbuka sendiri (`askCredential`, `requestCredentials`, `canAutoOpen` Multi); tampil pemberitahuan dengan tombol **Ketik manual**.
- Pemicu baca ulang Tunggal membandingkan tanda `rows.map(r => [r.id, r.username, r.password, r.altTotal ?? 0])`, bukan referensi `rows`.
- `attemptSession`: `crypto.randomUUID()` baru tiap perangkat terputus, berganti interface, atau berganti Merk; dikirim pada `readInfo` dan `inject.run` hanya bila jembatan ≥ 32.

- [ ] **Step 1: Tes gagal:** perubahan `state` baris saja tidak memanggil `readInfo` lagi; baris baru memanggilnya sekali; `attemptSession` berubah sesudah ping putus lalu sambung, sama selama terhubung; OCR menyala + `PERMISSION_DENIED` → tanpa dialog, tombol **Ketik manual** membukanya; jembatan 31 → tanpa saklar dan tanpa `attemptSession`.
- [ ] **Step 2:** `bun run --cwd web test src/modules/countrylock` → FAIL.
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** Tes → PASS.
- [ ] **Step 5: Commit** `feat(countrylock): keadaan antrean kredensial dan saklar OCR Scan`

### Task 10: Dokumen dan pemeriksaan akhir

**Files:**
- Modify: `CLAUDE.md` (butir OCR: "ditunda" diganti keadaan nyata; versi jembatan 32; aset OCR), `docs/superpowers/specs/2026-11-06-qc-desktop-country-lock-design.md` §6.5 dan §9, `2026-12-07-country-lock-workbench-design.md` §5.14, `2026-11-28-country-lock-sync-bundel-design.md` butir 65 dan 69, `docs/e2e-checklist-desktop.md`
- Create: `server/changelog.d/20270101-ocr-scan.md`, `desktop/changelog.d/20270101-ocr-scan.md`

- [ ] **Step 1:** Perbarui dokumen. Checklist baru memuat: stiker asli per Merk, webcam nyata, komputer tanpa internet dan tanpa login, installer, desktop lama + UI baru (saklar tak tampil), login ditolak kasus terburuk (bawaan + antrean + diingat + 6 alternatif) tidak mengunci akun Mikrotik dan Ubiquiti.
- [ ] **Step 2:** `bun run changelog validate server` dan `desktop` → OK.
- [ ] **Step 3:** `bun run check` (butuh MariaDB tes), `bun run build`, `bun run --cwd desktop pack`, `bun run --cwd desktop verify-pack` → semuanya OK.
- [ ] **Step 4: Commit** `docs(countrylock): catat OCR Scan kamera komputer`

## Sesudah PR 1

Rencana PR 2 (ponsel) ditulis sesudah Gerbang 1: pemilik mencoba pembacaan di Android dan iPhone dengan stiker asli lewat staging (butuh HTTPS untuk kamera).
