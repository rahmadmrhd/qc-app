# OCR Scan 2: Ponsel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ponsel membaca stiker dan hasilnya masuk antrean kredensial di komputer, dengan antrean yang sama tampil di keduanya.

**Architecture:** Server hanya penerus di memori: aliran SSE untuk komputer dan ponsel, POST untuk kirim. Komputer (renderer halaman Country Lock) sumber kebenaran antrean. Bukti sambungan QR bertanda tangan, tanpa tabel.

**Tech Stack:** Hono, SSE dibaca `fetch` + stream, `createLinkSigner`, `uqr` (gambar QR), `barcode-engine` yang ada (baca QR), Electron jembatan v33.

**Spec:** `docs/superpowers/specs/2027-01-01-country-lock-ocr-stiker-design.md` §3, §6, §7, §9. Baca bersama rencana ini.

**Cabang:** `feat/ocr-scan-ponsel`, **bertumpuk di atas PR #260** (belum di-merge). PR 2 dibuka sesudah #260 masuk `dev`, atau bertumpuk di atasnya.

## Perubahan spek yang butuh persetujuan pemilik
1. §7: jembatan **v33** (`OCR_LINK_BRIDGE_VERSION`), bukan v32. v32 sudah ada di `dev` dan menolak asal selain `ocr-computer`. Desktop v32: kamera komputer tetap jalan, sumber Ponsel tidak tampil.
2. §6.2: komputer menyimpan nomor urut sambungan (**epoch**). "Putuskan ponsel" menggantinya, sehingga bukti lama tidak berlaku lagi, juga sesudah server restart.
3. §6.3: potret membawa **id sesi antrean**. Ubah/hapus dari sesi lama ditolak, karena nomor baris dipakai ulang sesudah aplikasi dibuka ulang.
4. §6.4: potret yang melebihi 64 KB dipotong; ponsel menulis "N baris lain hanya di komputer".

## Global Constraints
- Worktree `D:\Project\.wt\qc\ocr-stiker`. Bun: `export PATH="$HOME/.bun/bin:$PATH"`. Baca bagian Country Lock, desktop, dan Kabel REST di `CLAUDE.md` akar.
- Repo **publik**: tanpa sandi, token, nomor seri, atau MAC nyata.
- Password tidak ke log, galat, database, audit, `localStorage`, `sessionStorage`, atau nama tes. Server tidak menyimpan isi pesan.
- `BRIDGE_VERSION` 32 → 33; `UI_MIN_BRIDGE_VERSION` tetap 12.
- Izin `countrylock: view` diperiksa tiap permintaan dan berkala pada aliran.
- Batas: pesan 64 KB (byte), username 128, password 256 tanpa karakter kontrol, 100 baris, 20 pesan/detik per sambungan. Kode QR 2 menit sekali pakai. Bukti 12 jam. Komputer offline sesudah aliran hilang 10 detik. Detak 5 detik.
- UI memakai kit yang ada. Teks bahasa Indonesia santai.
- Child dilarang commit, push, dan men-spawn agent.

## Review Focus
- Akun lain mendaftarkan id komputer yang sama: tidak menerima perintah ponsel pemilik (Task 3).
- Server restart: ponsel beda akun tersambung lagi dengan bukti; sesudah "Putuskan" tidak (Task 3).
- Perintah dikirim ulang sesudah baris dihapus: tidak menambah lagi (Task 5).
- Halaman komputer dimuat ulang: ponsel tidak melihatnya online terus (Task 1, 3).
- Login Google lebih dari 2 menit: ponsel menulis "Kode habis, scan QR lagi", bukan halaman kosong (Task 6).

---

### Task 1: Bukti SSE lewat `app://qc`
**Files:** Create `desktop/scripts/spike/sse-proxy.ts` (dibuang sesudah bukti dicatat).
Electron nyata memakai `createApiProxy` asli, token palsu, dan server SSE kecil di localhost. Renderer membaca `app://qc/api/v1/x` dengan `fetch` + reader.
- [ ] Bingkai tiba satu per satu (selang 1 detik), tidak menumpuk di akhir.
- [ ] `AbortController.abort()` → server melihat koneksi putus ≤ 10 detik.
- [ ] `location.reload()` → sama.
- [ ] Catat hasil di spek §10. Bila salah satu gagal: **berhenti, lapor pemilik** (alternatif: aliran lewat proses utama seperti notifikasi).

### Task 2: Kontrak dan logika murni
**Files:** Create `shared/ocr-link.ts`, `shared/ocr-link.test.ts`.
**Produces:**
```ts
export const OCR_LINK_LIMITS = { messageBytes: 65536, rows: 100, perSecond: 20, codeMs: 120_000, proofMs: 43_200_000, offlineMs: 10_000 } as const;
export interface OcrRow { id: number; username: string; password: string; source: 'manual'|'ocr-computer'|'ocr-phone'; state: 'waiting'|'trying'|'rejected'|'success'; altIndex?: number; altTotal?: number; original?: string; serial?: string }
export interface OcrSnapshot { session: string; mode: 'single'|'multi'; brandId: string; brandName: string; format: { username: string; password: string; charset: 'upper'|'mixed' }; source: 'computer'|'phone'; rows: OcrRow[]; more: number }
export type OcrCommand = { id: string } & (
  | { type: 'add'; username: string; password: string; seen: string[]; charset: 'upper'|'mixed'; picked: boolean }
  | { type: 'update'; session: string; rowId: number; username: string; password: string }
  | { type: 'remove'; session: string; rowId: number }
  | { type: 'format'; brandId: string; username: string; password: string; charset: 'upper'|'mixed' }
  | { type: 'camera'; open: boolean });
export type OcrReplyResult = 'ok'|'exists'|'already-rejected'|'stale'|'invalid';
export function fitSnapshot(s: OcrSnapshot): OcrSnapshot; // <= 100 baris dan <= 64 KB; sisanya dihitung di `more`
export function parseOcrCommand(raw: unknown): OcrCommand | null;
export function parseOcrSnapshot(raw: unknown): OcrSnapshot | null; // field di luar daftar dibuang
```
- [ ] Tes: 101 baris → 100 + `more: 1`; 100 baris password 256 → `JSON` ≤ 65536 byte dan `rows.length + more === 100`; field `devices` dibuang; karakter kontrol, password 257, dan tipe tak dikenal → `null`.

### Task 3: Hub dan rute server
**Files:** Create `server/src/modules/ocrlink/{hub,proof,service,routes,stream-routes,validate}.ts` + tes; Modify `shared/contract.ts`, `shared/api.ts`, `server/src/app.ts` (aliran dipasang sebelum kernel REST), pendaftaran rute, `server/src/http/body.test.ts`, shutdown di `createServer`.
**Rute** (semua `countrylock: view`):

| id | jalur | isi |
|---|---|---|
| `ocrLink.computers` | GET `/ocr-link/computers` | komputer online milik akun |
| `ocrLink.code` | POST `/ocr-link/codes` | `{computerId}` → `{code, expiresAt}` |
| `ocrLink.claim` | POST `/ocr-link/claim` | `{code}` → `{computerId, name, proof}` |
| `ocrLink.publish` | POST `/ocr-link/snapshot` | komputer → ponsel |
| `ocrLink.reply` | POST `/ocr-link/replies` | `{computerId, commandId, result}` |
| `ocrLink.command` | POST `/ocr-link/commands` | `{computerId, proof?, command}` |
| aliran | GET `/api/v1/ocr-link/computer-stream?computerId&name&epoch` | peristiwa `phone-joined`, `phone-left`, `command` |
| aliran | GET `/api/v1/ocr-link/phone-stream?computerId` (+ header `X-QC-Ocr-Proof`) | `snapshot`, `reply`, `offline`, `replaced`, `disconnected` |

- Kunci komputer = `email pemilik + computerId`. Rute komputer selalu memakai email sesi.
- Bukti: `createLinkSigner('qc:ocr-link:v1')` atas `sha256(emailPonsel \n emailPemilik \n computerId \n epoch)` heksadesimal.
- Satu ponsel per komputer; yang baru menggantikan. Epoch baru saat komputer menyambung = ponsel beda akun diputus.
- Tujuan tidak online = galat `NOT_FOUND`, tanpa antrean. Id, kode, atau bukti salah = `NOT_FOUND` seragam. Klaim gagal dibatasi lewat `rate_limits` (`ocr-code:<ip>`, 20 per 10 menit).
- Hub terpisah dari notifikasi (batas koneksi sendiri: 1 komputer per kunci, 500 total).
- [ ] Tes: isolasi antar akun (termasuk id kembar); kode sekali pakai dan kedaluwarsa; bukti akun lain ditolak; bukti lama sesudah epoch ganti ditolak, sesudah hub dikosongkan (restart) tetap sah; izin dicabut → aliran ditutup; > 64 KB dan > 20/detik ditolak; **sentinel password** tidak ada di log, galat, atau `audit_log`.

### Task 4: Jembatan v33
**Files:** `countrylock/src/bridge-channels.ts`, `bridge-contract.ts`, `credentials/pool.ts`, `desktop/src/main/ipc.ts`, `settings.ts`, preload, `web/src/modules/countrylock/fake-bridge.ts` + tes.
**Produces:**
```ts
ocrLink?: {
  identity(): Promise<{ computerId: string; name: string; epoch: string; session: string }>;
  rotate(): Promise<void>; // epoch baru
};
```
`computerId` dan `epoch` acak, disimpan di `settings.json`; `name` = `os.hostname()`; `session` acak per proses. `ScanEntry.source` dan `CredentialSource` menerima `'ocr-phone'`.
- [ ] Tes: identitas tetap sesudah dibaca ulang; `rotate` hanya mengganti epoch; `addScan` menerima `ocr-phone` dan menolak asal lain.

### Task 5: Sisi komputer
**Files:** Create `web/src/lib/sse-fetch.ts`, `web/src/modules/countrylock/use-ocr-link.ts`, `components/ocr/ocr-phone-status.tsx` + tes; Modify `ocr/ocr-prefs.ts` (`source: 'computer'|'phone'`, bawaan `computer`), `components/country-lock-page.tsx`, `components/workbench/credential-section.tsx`.
- Pilihan sumber **Kamera komputer | Ponsel** hanya bila jembatan ≥ 33. Belum masuk/tanpa izin = Ponsel nonaktif dengan alasan.
- Sumber Ponsel: tanpa panel kamera; satu baris status, tombol QR (`uqr`, tautan `<serverUrl>/ocr-scan?code=`), tombol Putuskan (`rotate`).
- Dialog kredensial tetap tertahan untuk **kedua** sumber.
- Potret dikirim saat `phone-joined` dan tiap antrean, mode, Merk, format, atau sumber berubah.
- Perintah divalidasi ulang (`parseOcrCommand`); id yang sudah diproses dibalas sama tanpa dijalankan lagi (ingat 500 id terakhir).
- `camera open: true` memindah sumber ke Ponsel.
- Asal `ocr-phone` tampil "OCR ponsel" dengan garis bawah huruf mirip.
- [ ] Tes: id ganda `add` sesudah `remove` tidak menambah; `update` bersesi lama → `stale`; kamera ponsel dibuka → panel kamera komputer hilang; jembatan 32 → tanpa pilihan sumber.

### Task 6: Sisi ponsel, QR, dan login
**Files:** Create `web/src/modules/countrylock/use-phone-link.ts`, `components/ocr/computer-picker.tsx`, `qr-connect-dialog.tsx`, `lib/ocr-return.ts` + tes; Modify `components/ocr/ocr-scan-page.tsx`, `ocr/use-ocr-scan.ts` (asal jadi parameter), `routes/_app/ocr-scan.tsx` (search `code`), `routes/_app.tsx` / alur sesudah login.
- Belum terhubung: daftar komputer + **Scan QR di layar komputer** (pakai `barcode-engine` yang ada). Tidak ada komputer = petunjuk membuka Country Lock.
- Terhubung: nama komputer dan mode, **Ganti**, format label, antrean (tambah, ubah, hapus), **Mulai scan**. Info bingkai/ms tetap ada (Gerbang 1 masih dinilai di sini).
- Perintah belum dibalas = "Mengirim", dikirim ulang dengan id sama. Semua hanya di state; `localStorage` hanya id komputer, nama, dan bukti.
- Kembali sesudah login: hanya `code` berformat `^[A-Za-z0-9_-]{43}$` disimpan di `sessionStorage`, tujuan selalu `/ocr-scan` (bukan URL bebas). `code` dihapus dari alamat sesudah diklaim.
- Sumber komputer diambil alih: kamera ponsel ditutup, "Kamera komputer sedang dipakai" + tombol ambil alih.
- [ ] Tes: scan 5 bacaan → satu perintah `add`; putus lalu sambung → perintah belum dibalas dikirim ulang dengan id sama; `code` tidak sah diabaikan; klaim gagal → "Kode habis, scan QR lagi"; password tidak ada di storage.

### Task 7: Dokumen dan pemeriksaan akhir
- [ ] Spek §3, §6, §7, §10 (empat perubahan di atas, tanggal dan persetujuan), `CLAUDE.md`, `docs/e2e-checklist.md` (OS1–OS6 disesuaikan + butir sambungan), `docs/e2e-checklist-desktop.md`, fragmen baru `server/changelog.d/` dan `desktop/changelog.d/`.
- [ ] `typecheck`, `biome`, tes server terarah (`src/modules/ocrlink`, `src/http`), `countrylock`, `desktop`, vitest web `countrylock` + `app`, `build`.
- [ ] Review akhir: Opus (kode + `security-audit`), cross-check bila Antigravity tersedia.
