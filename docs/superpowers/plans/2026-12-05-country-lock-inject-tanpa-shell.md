# Country Lock: inject tanpa shell interaktif — rencana implementasi

> **Untuk agen pelaksana:** ikuti bagian "Cara menjalankan" di akhir dokumen (aturan pemilik: dua putaran, tanpa review per task, tiap putaran ditutup satu review independen beserta skill `security-audit` dan putaran perbaikan). Langkah ditandai checkbox (`- [ ]`). Task G (gerbang rilis) dan Task C1-C3 (bersyarat) TIDAK dijalankan agen.

**Goal:** Inject Mikrotik dan Ubiquiti dikirim satu perintah per `exec` SSH tanpa terminal, dengan prapemrosesan skrip, penilaian hasil per baris, dan pemeriksaan skrip yang sama di Terbitkan, editor skrip, dan desktop sebelum menyambung.

**Architecture:** Satu modul murni baru di `shared/` memeriksa sekaligus memecah skrip menjadi daftar perintah (lolos pemeriksaan ⇔ dapat dikirim; tidak ada dua implementasi). Server memanggilnya di `validateDraft` (Terbitkan), web memanggilnya langsung di panel editor, `countrylock/` memanggilnya sesudah render di `planInject`, dan desktop memakai daftar perintahnya. Pengirim di `desktop/src/main/ssh/inject-session.ts` ditulis ulang di atas `client.exec` (tanpa pty, stdin langsung ditutup) dengan penilai hasil murni terpisah; antarmuka `runInjectDetailed`/`InjectOutcome` hanya ditambah, sehingga mesin Multi tidak berubah.

**Tech Stack:** TypeScript, Bun test (`shared/`, `countrylock/`, `server/`), Vitest (`web/`, `desktop/`), `ssh2` (klien dan server palsu), Electron proses utama.

**Spec:** `docs/superpowers/specs/2026-12-05-country-lock-inject-tanpa-shell-design.md` (disetujui pemilik 2026-12-05). Juga dirujuk: `docs/superpowers/specs/2026-11-06-qc-desktop-country-lock-design.md` (spek desktop) §6.3, §7, §11; `docs/superpowers/specs/2026-11-06-countrylock-legacy-behavior.md` §3.6.

## Sebelum mulai

- [ ] PR halaman Berkas (`feat/country-lock-berkas-folder`) sudah ter-merge ke `dev` (spek §9). Rencana ini disusun di atas commit `c08dec70` branch itu untuk `shared/`, `server/`, dan `web/`; branch itu masih bertambah (dialog web pindah/ganti nama/hapus, BOM skrip dibuang di server, `U+2028/2029`). Setelah merge: `git fetch origin`, rebase `feat/country-lock-inject-exec` ke `origin/dev`, lalu **periksa ulang nama fungsi, nama berkas, dan nomor baris** yang disebut di sini (cari menurut nama fungsi, bukan nomor baris). Yang paling mungkin bergeser: `validateDraft`, `analyzeScript`, `scriptIssues`, `ClDraftDto`, `computeDraft` di `server/src/modules/countrylock/bundle-service.ts`, `LIVE_CODES` di `web/src/modules/countrylock-admin/components/script-panel.tsx`.
- [ ] Bila branch Berkas sudah membuang BOM skrip di server, prapemrosesan di sini tetap membuang BOM (desktop juga melindungi bundel lama).
- [ ] Pertanyaan terbuka di akhir dokumen sudah dijawab pemilik, atau pelaksana memakai rekomendasinya dan mencatatnya sebagai "menunggu konfirmasi" di laporan putaran.

## Global Constraints

- Inject Mikrotik maupun Ubiquiti tidak memakai shell interaktif; **tidak ada jalan cadangan ke shell** (spek §5.1). Tidak ada `client.shell(` di `desktop/src` (dijaga tes, Task B4).
- Satu sambungan SSH per inject; satu `exec` per perintah, berurutan; tiap `exec` tanpa pty dan stdin ditutup (`stream.end()`) segera setelah kanal terbuka.
- Berlaku untuk mode tunggal dan Multi, kedua cara inject (`driver` profil Merk).
- Batas waktu: menyambung 10 dtk, tiap baris 2 menit, total 5 menit. Keepalive SSH [Builder, ditetapkan di sini]: `keepaliveInterval` 5000 ms, `keepaliveCountMax` 3.
- Penanda Mikrotik: `<perintah>; :put "<token>"`, token `__QC_INJECT_<8 heks>__` (bentuk yang sudah dilindungi `StreamMasker`). Berhasil hanya bila ada baris stdout yang, setelah di-trim, **sama persis** dengan token. Kode keluar Mikrotik diabaikan; keluaran tidak diklasifikasi.
- Ubiquiti: berhasil hanya bila `exit` berkode 0 tanpa sinyal. Tanpa penanda.
- Baris gagal menghentikan inject. Putus dianggap sukses **hanya** saat perintah terakhir (sesudah prapemrosesan) berjalan.
- Teks perangkat hanya masuk progres; pesan hasil akhir = teks tetap + nomor baris sumber. Pesan penolakan skrip tidak pernah memuat isi baris (bisa berisi sandi sesudah render).
- Sandi (mentah dan semua bentuk escape dari `secretForms`) tidak pernah sampai ke progres, pesan hasil, pesan galat, atau laporan harness.
- Nomor baris = baris di berkas skrip sumber (1-based, termasuk baris kosong dan komentar). `renderScript` tidak menambah baris (nilai berbaris baru ditolak `CONTROL_CHARACTER`), jadi nomornya sama sebelum dan sesudah render.
- `shared/` tetap murni (tanpa API runtime); berkas tes boleh memakai `node:fs`. Modul baru di `shared/` adalah pengecualian tercatat terhadap aturan "logika Country Lock tidak di `shared/`" (spek §5.6).
- Kontrak DTO hanya ditambah (field opsional). Antarmuka `InjectOutcome` hanya ditambah; nama alasan lama tetap.
- Teks UI dan pesan Bahasa Indonesia berkata umum. Server dev (port 3000) jangan dimatikan. Jangan push atau membuat PR tanpa izin pemilik. Jangan menyambung ke perangkat nyata (hanya Task G, oleh pemilik).
- Periksa: shared `bun run --cwd shared test`; countrylock `bun run --cwd countrylock test`; server (butuh tunnel/MariaDB tes) `QC_TEST_SHARDS=1 bun run --cwd server test src/modules/countrylock`; web `bun run --cwd web test src/modules/countrylock-admin`; desktop `bun run --cwd desktop test src/main/ssh src/main/inject-runner.test.ts src/main/ipc.test.ts spike`; typecheck `bun run --cwd desktop typecheck` dan `bun run qc check:fast`. Jalankan terarah per area, bukan seluruh suite (memori mesin terbatas).

## Review Focus

1. Kata kunci dan pengalihan di luar posisi perintah tidak boleh ditolak: `echo "if x"`, `grep -q for /f`, `echo done`, dan `>>` (bukan heredoc). Tes di Task A1.
2. Aturan "berdiri sendiri" diuji dua arah: `:local x 1` ditolak tetapi `:local x 1; :put $x` lolos; `cd /x` ditolak tetapi `cd /x && ls` lolos; `A=1` ditolak tetapi `A=1 cmd` lolos. Tes di Task A1.
3. Pemeriksaan kurung dan `#` melewati teks berkutip: sandi sisipan berisi `{`, ` #`, atau `"` tidak boleh memblokir inject. Tes di Task A1 (baris mentah) dan Task B1 (sesudah render dengan nilai jahat).
4. Token penanda yang muncul di dalam teks galat (perangkat menggemakan perintah, mis. `syntax error (line 1 column 7) ... :put "__QC_INJECT_..."`) bukan sukses: hanya baris yang sama persis dengan token. Tes di Task B2 dan B4.
5. `Permission denied` dari `scp` di stderr Ubiquiti dilaporkan "baris N gagal", bukan alasan `auth` (kredensial target salah). Tes di Task B4.

---

## Struktur berkas

| Berkas | Tanggung jawab |
|---|---|
| `shared/countrylock-inject-lines.ts` (baru) | `prepareInjectScript`: normalisasi, buang baris, tolak, tempel `export`, kembalikan daftar perintah atau temuan per baris |
| `shared/countrylock-inject-lines.test.ts` (baru) | Aturan per baris + 17 skrip contoh (mentah) |
| `shared/countrylock-bundle.ts` | `validateDraft` memanggil pemeriksaan per (skrip, driver); `scriptDriversOf` |
| `shared/contract.ts` | `ClDraftDto.scriptDrivers?` |
| `server/src/modules/countrylock/bundle-service.ts` | Isi `scriptDrivers` di `computeDraft` |
| `web/src/modules/countrylock-admin/components/script-panel.tsx` | Peringatan langsung dari teks editor |
| `countrylock/src/inject-plan.ts` | Periksa skrip sesudah render; `PlanError('SCRIPT_REJECTED')` |
| `desktop/src/main/ssh/exec-outcome.ts` (baru) | Penilai murni hasil satu baris |
| `desktop/src/main/ssh/inject-session.ts` | Pengirim `exec` per baris (ditulis ulang) |
| `desktop/src/main/ssh/strategy.ts` | Dihapus |
| `desktop/src/main/ssh/no-interactive-shell.test.ts` (baru) | Penjaga: tidak ada `.shell(` di `desktop/src` |
| `desktop/src/main/inject-runner.ts` | `driver` ke pengirim, pra-periksa skrip mentah, pesan + nomor baris |
| `desktop/test-support/fake-ssh-server.ts` | Emulasi `exec` per shell; buang emulasi shell interaktif |
| `desktop/test-support/freeze-proxy.ts` (baru) | Proksi TCP yang bisa "membeku" (perangkat diam tanpa menutup) |
| `desktop/spike/hardware-spike.ts` | Cek `exec` non-merusak + mode `run-script` untuk gerbang |
| `scripts/cl-check-inject-scripts.ts` (baru) | CLI baca-saja: periksa berkas skrip hasil ekspor bundel aktif |
| Dokumen dan changelog | Task B7 |

---

## Putaran A: pemeriksaan skrip (shared, server, web)

### Task A1: Modul `prepareInjectScript` di `shared/` (Sonnet)

**Files:**
- Create: `shared/countrylock-inject-lines.ts`
- Test: `shared/countrylock-inject-lines.test.ts`

**Interfaces:**
- Consumes: `ClDriver` dari `shared/countrylock-bundle.ts`.
- Produces:

```ts
export interface InjectCommand {
  /** Nomor baris di skrip sumber (1-based). */
  sourceLine: number;
  /** Teks yang dikirim lewat `exec` (Ubiquiti: dengan awalan `export ...; `; Mikrotik: tanpa `;` di ujung, tanpa penanda). */
  send: string;
  /** Teks yang ditampilkan di progres (baris asli di-trim; tanpa awalan export, tanpa penanda). */
  display: string;
}
export type InjectLineIssueCode =
  | 'CONTINUED_LINE'       // keduanya: diakhiri `\`, atau kutip belum ditutup di akhir baris
  | 'MT_NOT_ABSOLUTE'      // Mikrotik: karakter pertama bukan `/` atau `:`
  | 'MT_VAR_ALONE'         // Mikrotik: `:local`/`:global` tanpa `;` di kedalaman kurung 0
  | 'MT_BRACES'            // Mikrotik: `{}` di luar kutip tidak seimbang
  | 'MT_TRAILING_COMMENT'  // Mikrotik: `#` di luar kutip yang didahului spasi
  | 'UB_EXPORT_DYNAMIC'    // Ubiquiti: nilai export memuat `$` atau backtick tak ter-escape di luar kutip tunggal
  | 'UB_EXPORT_FORM'       // Ubiquiti: baris yang perintah tunggalnya `export` tetapi bukan tepat satu `NAMA=nilai`
  | 'UB_STATE_ALONE'       // Ubiquiti: `cd`, `read`, atau hanya penugasan `NAMA=nilai` sebagai satu-satunya perintah
  | 'UB_OPEN_BLOCK'        // Ubiquiti: if/fi, case/esac, for|while|until/done tidak seimbang
  | 'UB_HEREDOC';          // Ubiquiti: `<<` di luar kutip
export interface InjectLineIssue { line: number; code: InjectLineIssueCode; message: string }
export type PreparedInjectScript =
  | { ok: true; commands: InjectCommand[] }
  | { ok: false; issues: InjectLineIssue[] }; // urut menurut baris; satu temuan per baris (yang pertama)
export const INJECT_LINE_MESSAGES: Record<InjectLineIssueCode, string>;
export function prepareInjectScript(text: string, driver: ClDriver): PreparedInjectScript;
/** `Skrip tidak dapat dikirim: baris <n>: <pesan>` — tidak pernah memuat isi baris. */
export function formatInjectIssue(issue: InjectLineIssue): string;
```

Aturan (spek §5.2), dipasang tepat begini:
- Pra: buang satu BOM `U+FEFF` di awal; normalkan `\r\n` dan `\r` ke `\n`. Pisah baris; nomor baris tetap mengikuti sumber.
- Buang: baris kosong/spasi saja; komentar penuh (karakter pertama selain spasi `#`, termasuk shebang).
- Mikrotik: baris yang setelah di-trim tepat `/quit` dilewati (juga di baris terakhir tanpa akhir baris).
- Pindai kutip per baris ke "salinan bertopeng" sepanjang baris yang sama: isi kutip diganti `_`. Mikrotik: kutip ganda, `\` melepas karakter berikutnya. Ubiquiti: kutip tunggal (tanpa escape di dalamnya), kutip ganda (`\` melepas), dan di luar kutip `\x` ikut ditopeng. Semua aturan `#`, `{}`, pemisah, `<<`, dan kata kunci dibaca dari salinan bertopeng.
- Ubiquiti posisi perintah: pisah salinan bertopeng pada `;`, `&&`, `||`, `|`, `(`, `)`; kata pertama tiap segmen adalah posisi perintah; bila kata itu `then`, `do`, `else`, `elif`, `!`, atau `{`, kata sesudahnya juga diperiksa. Hanya kata di posisi perintah yang dihitung untuk `UB_OPEN_BLOCK` dan `UB_STATE_ALONE`.
- Ubiquiti tempel export: baris yang perintah tunggalnya `export NAMA=nilai` (tanpa pemisah, tepat satu kata sesudah `export` di salinan bertopeng) tidak menjadi perintah; teks baris (di-trim) ditambahkan ke awalan `"<awalan><baris>; "` untuk semua perintah sesudahnya, berurutan.
- Mikrotik `send`: buang satu `;` di ujung baris bila di luar kutip (pilihan sementara sampai gerbang §7 butir 5; lihat Task C2).

- [ ] **Step 1: Tulis tes yang gagal.** `describe('prepareInjectScript')`, minimal:
  - `test('17 skrip contoh lolos tanpa temuan')`: baca `countrylock/fixtures/country-lock2/MIKROTIK/*.txt` (driver `mikrotik`) dan `UBIQUITI/*.txt` (driver `ubiquiti`) dengan `node:fs` relatif terhadap `import.meta.dir`; `expect(total).toBe(17)`; tiap hasil `ok: true`.
  - `test('Mikrotik contoh: 4 perintah, /quit dibuang walau tanpa akhir baris')`: `mikrotik-2.txt` → `sourceLine` `[1, 3, 5, 7]`; `mikrotik-hapac2.txt` dan `mikrotik-mantbox.txt` → 5 perintah; tak ada `send` yang sama dengan `/quit`.
  - `test('Ubiquiti contoh: export ditempel')`: `XW.txt` → 5 perintah, `sourceLine` `[2..6]`, tiap `send` diawali `export HOME=/var/etc/persistent; `, `display` tidak; `M.txt` → 4 perintah, perintah terakhir `display === 'cfgmtd -w -p /tmp/'`.
  - `test('CRLF dan BOM')`: `'﻿/ip a\r\n/quit'` → satu perintah `send === '/ip a'`, `sourceLine === 1`.
  - Tiap kode temuan satu tes positif dengan `line` yang benar, mis. `'/a\n:local x 1'` → `{ line: 2, code: 'MT_VAR_ALONE' }`; `'/a \\'` → `CONTINUED_LINE`; `'/a "b'` → `CONTINUED_LINE`; `'ip address print'` → `MT_NOT_ABSOLUTE`; `':if (1) do={ :put 1'` → `MT_BRACES`; `'/ip a # c'` → `MT_TRAILING_COMMENT`; `'export P=$X'` dan ``'export P=`id`'`` → `UB_EXPORT_DYNAMIC`; `'export A B'` → `UB_EXPORT_FORM`; `'cd /tmp'`, `'read x'`, `'A=1'` → `UB_STATE_ALONE`; `'if true; then echo 1'` → `UB_OPEN_BLOCK`; `'cat <<EOF'` → `UB_HEREDOC`.
  - Review Focus 1-3, sebagai tes negatif (harus lolos): `echo "if x"`, `grep -q for /f`, `echo done`, `echo a >> /f`, `if a; then if b; then c; fi; fi`, `:local x 1; :put $x`, `cd /x && ls`, `A=1 cmd`, `/user set password="a{b #c\"d"`, `echo 'it''s # {'`, `export Q='a$b'` (kutip tunggal = tetap), `'/a;'` → `send === '/a'`, `'/a ";"'` → `send` tidak berubah.
  - `test('formatInjectIssue tidak memuat isi baris')`: baris `'cd s3cr3t'` → pesan tidak memuat `s3cr3t` dan memuat `baris 1`.
- [ ] **Step 2: Jalankan, pastikan gagal.** `bun run --cwd shared test countrylock-inject-lines` → FAIL (modul tidak ada).
- [ ] **Step 3: Implementasi** di `shared/countrylock-inject-lines.ts` sesuai Interfaces dan aturan di atas. Tanpa regex tunggal raksasa: satu pemindai kutip yang mengembalikan salinan bertopeng + status kutip terbuka, lalu pemeriksa per driver.
- [ ] **Step 4: Jalankan, pastikan lulus.** Perintah sama → PASS.
- [ ] **Step 5: Commit** `feat(countrylock): pemeriksaan dan prapemrosesan skrip inject per baris`.

### Task A2: Terbitkan menolak skrip yang tak dapat dikirim (Sonnet)

**Files:**
- Modify: `shared/countrylock-bundle.ts` (`validateDraft`, helper baru), `shared/contract.ts` (`ClDraftDto`), `server/src/modules/countrylock/bundle-service.ts` (`computeDraft`)
- Test: `shared/countrylock-bundle.test.ts`, `server/src/modules/countrylock/bundle-service.test.ts`

**Interfaces:**
- Consumes: `prepareInjectScript`, `InjectLineIssue` (Task A1).
- Produces:
  - `export function scriptDriversOf(files: readonly ClDraftFile[], firmwares: readonly ClFirmwareRef[]): Record<string, ClDriver[]>` di `shared/countrylock-bundle.ts`: kunci = `pathKey(firmware.scriptPath)`, nilai = driver unik (urut `mikrotik`, `ubiquiti`) dari profil Merk tiap firmware yang memakai skrip itu; settings.json tidak ada/tak terbaca atau firmware tanpa profil = dilewati.
  - Kode temuan baru `SCRIPT_NOT_SENDABLE` (`severity: 'error'`, `path` = jalur skrip), satu temuan per baris yang ditolak, per (skrip, driver), pesan: `` `Baris ${line}: ${message} (cara inject ${'Mikrotik'|'Ubiquiti'})` ``.
  - `export function sendableIssues(path: string, text: string, drivers: readonly ClDriver[]): ClIssue[]` di `shared/countrylock-bundle.ts`: SATU pembentuk temuan `SCRIPT_NOT_SENDABLE`, dipakai `validateDraft` dan editor web (Task A3) agar pesannya tak bisa berbeda.
  - `ClDraftDto.scriptDrivers?: Record<string, ClDriver[]>` (opsional, aditif).

- [ ] **Step 1: Tes gagal (shared).** Di `describe('validateDraft')`: `test('skrip firmware Ubiquiti dengan cd berdiri sendiri = SCRIPT_NOT_SENDABLE berbaris')` → temuan berkode itu, `path` skrip, pesan memuat `Baris 2` dan `Ubiquiti`; `test('skrip tanpa firmware tidak diperiksa cara inject')`; `test('satu skrip dipakai dua driver diperiksa per driver')` (aturan Mikrotik dan Ubiquiti berbeda menghasilkan temuan masing-masing); `test('skrip contoh lolos')` (`healthy()` yang ada tetap `[]`); `scriptDriversOf` mengembalikan `{ [pathKey(path)]: ['mikrotik'] }`.
- [ ] **Step 2: Tes gagal (server).** Di `bundle-service.test.ts`: draf dengan skrip firmware berisi `cat <<EOF` → `clDraft` memuat `SCRIPT_NOT_SENDABLE` dan `scriptDrivers`, dan Terbitkan ditolak seperti galat validasi lain (ikuti pola tes `hasErrors` yang ada).
- [ ] **Step 3: Jalankan.** `bun run --cwd shared test countrylock-bundle` dan `QC_TEST_SHARDS=1 bun run --cwd server test src/modules/countrylock/bundle-service` → FAIL.
- [ ] **Step 4: Implementasi.** Di `validateDraft`, sesudah blok "Isi skrip", untuk tiap berkas skrip bertek yang punya entri di `scriptDriversOf`, tambahkan `sendableIssues(file.path, file.text, drivers)`. `computeDraft` mengisi `dto.scriptDrivers = scriptDriversOf(draftFiles, refs)`. Tanpa perubahan rute atau `API_ROUTES`.
- [ ] **Step 5: Jalankan** → PASS. **Commit** `feat(countrylock): Terbitkan menolak skrip yang tak dapat dikirim per baris`.

### Task A3: Peringatan yang sama di editor skrip (Sonnet)

**Files:**
- Modify: `web/src/modules/countrylock-admin/components/script-panel.tsx`
- Test: `web/src/modules/countrylock-admin/components/script-panel.test.tsx` (buat bila belum ada; ikuti pola tes komponen admin lain)

**Interfaces:**
- Consumes: `prepareInjectScript`, `ClDraftDto.scriptDrivers`, `pathKey`.
- Produces: tidak ada antarmuka baru; `LIVE_CODES` bertambah `SCRIPT_NOT_SENDABLE`.

- [ ] **Step 1: Tes gagal.** `test('teks editor yang tak dapat dikirim menampilkan Baris N')`: draf ter-mock `scriptDrivers: { [pathKey(path)]: ['ubiquiti'] }`, `text` berisi `cd /tmp` di baris 2 → alert galat memuat `Baris 2`; `test('temuan server basi berkode sama diabaikan')`: draf memuat `SCRIPT_NOT_SENDABLE` untuk path itu tetapi `text` sudah benar → tidak ada alert itu; `test('skrip tanpa driver tidak diberi peringatan cara inject')`.
- [ ] **Step 2: Jalankan.** `bun run --cwd web test src/modules/countrylock-admin/components/script-panel` → FAIL.
- [ ] **Step 3: Implementasi.** Di `issues` `useMemo`: drivers = `draft.data?.scriptDrivers?.[pathKey(path)] ?? []`; untuk tiap driver hasil `prepareInjectScript(text, driver)` yang `ok: false` temuan langsung = `sendableIssues(path, text, drivers)` (Task A2). `ScriptWarnings` (dialog skrip baru) tidak diubah (lihat Pertanyaan terbuka 2).
- [ ] **Step 4: Jalankan** → PASS. **Commit** `feat(countrylock-admin): editor skrip memperingatkan baris yang tak dapat dikirim`.
- [ ] **Step 5: Review putaran A** (lihat "Cara menjalankan").

---

## Putaran B: pengirim desktop

### Task B1: `planInject` memeriksa skrip sesudah render (Sonnet)

**Files:**
- Modify: `countrylock/src/inject-plan.ts`
- Test: `countrylock/src/inject-plan.test.ts`

**Interfaces:**
- Consumes: `prepareInjectScript`, `formatInjectIssue` (impor relatif `../../shared/countrylock-inject-lines`, seperti impor `countrylock-bundle` yang ada).
- Produces: `PlanErrorCode` bertambah `'SCRIPT_REJECTED'`; `InjectPlan` bertambah `commands: InjectCommand[]` (hasil pemeriksaan skrip sesudah render). `planInject` melempar `PlanError('SCRIPT_REJECTED', formatInjectIssue(issues[0]))` bila skrip tak lolos.

- [ ] **Step 1: Tes gagal.** `test('17 skrip contoh lolos sesudah render dengan nilai jahat')`: render tiap skrip contoh lewat `planInject` (pola pengaturan uji yang ada; firmware per berkas) dengan `target.password = 'a"b$c #{}'`, `router.password = "a b'c"`, `sshKey` base64 RSA 300+ karakter → tidak melempar, `commands.length` sama dengan Task A1 (Mikrotik 4/5, Ubiquiti 5/4). `test('skrip sesudah render ditolak: PlanError SCRIPT_REJECTED tanpa isi baris')`: skrip `cd {passwordTarget}` Ubiquiti dengan sandi `rahasia1` → `code === 'SCRIPT_REJECTED'`, pesan memuat `baris 1`, tidak memuat `rahasia1`.
- [ ] **Step 2: Jalankan.** `bun run --cwd countrylock test inject-plan` → FAIL.
- [ ] **Step 3: Implementasi** (panggil sesudah `renderScript`).
- [ ] **Step 4: Jalankan** → PASS. **Commit** `feat(countrylock): planInject menolak skrip yang tak dapat dikirim`.

### Task B2: Penilai hasil satu baris (Sonnet)

**Files:**
- Create: `desktop/src/main/ssh/exec-outcome.ts`
- Test: `desktop/src/main/ssh/exec-outcome.test.ts`

**Interfaces:**
- Produces:

```ts
export type LineEnd =
  | { kind: 'exit'; code: number | null; signal: string | null }
  | { kind: 'closed' }          // kanal/sambungan tertutup tanpa peristiwa exit, atau `exec` tak bisa dibuka karena sambungan tertutup
  | { kind: 'keepalive-dead' }  // ssh2 menyatakan sambungan mati lewat keepalive
  | { kind: 'timeout' };        // batas baris/total habis selagi sambungan masih menjawab
export type LineVerdict = 'ok' | 'failed' | 'dropped' | 'timeout';
export function judgeLine(input: { driver: Brand; end: LineEnd; markerSeen: boolean }): LineVerdict;
/** Baris stdout (sudah di-trim) sama persis dengan token. */
export function isMarkerLine(line: string, token: string): boolean;
```

Tabel (spek §5.3, §5.4): Mikrotik — `markerSeen` → `ok` (apa pun `end`); `exit` bersinyal → `dropped`; `exit` berkode → `failed`; `closed`/`keepalive-dead` → `dropped`; `timeout` → `timeout`. Ubiquiti — `exit` kode 0 tanpa sinyal → `ok`; `exit` bersinyal → `dropped`; `exit` berkode ≠0 → `failed`; `exit` kode `null` tanpa sinyal → `dropped`; `closed`/`keepalive-dead` → `dropped`; `timeout` → `timeout` (`markerSeen` diabaikan).

- [ ] **Step 1: Tes gagal**: `test.each` atas seluruh tabel; `isMarkerLine('  __QC_INJECT_0a1b2c3d__ ', tok) === true`; `isMarkerLine('syntax error ... :put "__QC_INJECT_0a1b2c3d__"', tok) === false` (Review Focus 4).
- [ ] **Step 2:** `bun run --cwd desktop test src/main/ssh/exec-outcome` → FAIL.
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** → PASS. **Commit** `feat(desktop): penilai hasil baris inject exec`.

### Task B3: Server SSH palsu meniru `exec`; emulasi shell dibuang (Sonnet)

**Files:**
- Modify: `desktop/test-support/fake-ssh-server.ts`
- Create: `desktop/test-support/freeze-proxy.ts`
- Test: tes yang memakai server palsu tetap lulus (`src/main/ssh/host-key.test.ts`, `src/main/device/info.test.ts`, `src/main/multi/ports.test.ts`, `spike/hardware-spike.test.ts`)

**Interfaces:**
- Produces (opsi baru `FakeSshServerOptions`):

```ts
export interface FakeExecResult {
  stdout?: string;
  stderr?: string;
  /** Bawaan 0. `null` = kirim exit bersinyal (`signal` wajib) atau, dengan `end: 'no-exit'`, tanpa exit. */
  code?: number | null;
  signal?: string;
  delayMs?: number;
  /** `normal` (exit lalu tutup), `no-exit` (tutup kanal tanpa exit), `drop` (putuskan sambungan), `hang` (tidak pernah selesai). */
  end?: 'normal' | 'no-exit' | 'drop' | 'hang';
  /** Tahan keluaran sampai klien menutup stdin (EOF). */
  waitStdinEof?: boolean;
}
exec?(command: string): FakeExecResult | undefined; // didahulukan dari emulasi bawaan
onExecRequest?(info: { command: string; ptyRequested: boolean }): void;
```
  - `FakeSshServer` bertambah `ptyRequests(): number` (jumlah permintaan pty di sesi mana pun).
  - Emulasi bawaan menurut `shell`: `routeros` — perintah berbentuk `<x>; :put "<token>"`: jalankan `<x>` lewat `execute`; keluaran berawalan `bad command name`, `syntax error`, `expected end of command`, `failure:`, atau `no such item` = tulis keluaran tanpa token; selain itu keluaran lalu `token\r\n`; selalu exit 0. Perintah lain = `execMap` lalu `execRouterOs` (perilaku sekarang). `busybox` — buang awalan `export N=v; ` (catat lingkungan), jalankan sisanya: perintah tak dikenal → stderr `sh: <kata>: not found`, kode 127; `scp` berkas tak ada → stderr, kode 1; `false` → 1; `sh -c 'exit N'` → N; `cat` → `waitStdinEof`; `sleep N` → tunda.
  - `startFreezeProxy(targetPort: number): Promise<{ port: number; freeze(): void; close(): Promise<void> }>`: proksi `node:net` yang meneruskan dua arah; `freeze()` berhenti meneruskan tanpa menutup soket (perangkat diam; keepalive klien yang memutuskan).
  - Task ini HANYA menambah. Emulasi shell interaktif (handler `shell`, `runShell`, `SENTINEL_LINE`, opsi `onLine`, `dropAfterLine`, `echoTwice`, `banner`, `shellOpenDelayMs`, `ignoreShell`, `onShellRequest`, `wrapEchoAt`, `echoChunkSize`) dibuang di Task B6, setelah semua pemakainya ditulis ulang.

- [ ] **Step 1:** Tulis tes kecil untuk server palsu di `desktop/test-support/fake-ssh-server.test.ts`: exec routeros `':put x; :put "__QC_INJECT_00000000__"'` → stdout memuat token; `'nope; :put "__QC_INJECT_00000000__"'` → tanpa token, exit 0; busybox `'export A=1; nope'` → exit 127; `ptyRequests()` naik bila klien meminta pty; proksi `freeze()` membuat klien ber-keepalive 200 ms/2 menerima galat keepalive.
- [ ] **Step 2:** `bun run --cwd desktop test test-support` → FAIL.
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** → PASS, tes host-key/device/ports/spike tetap lulus, dan `bun run --cwd desktop typecheck` lulus. **Commit** `test(desktop): server SSH palsu meniru exec per perangkat`.

### Task B4: Pengirim `exec` per baris (Sonnet)

**Files:**
- Modify: `desktop/src/main/ssh/inject-session.ts` (ditulis ulang), `desktop/src/main/ssh/inject-session.test.ts` (diganti)
- Delete: `desktop/src/main/ssh/strategy.ts`
- Create: `desktop/src/main/ssh/no-interactive-shell.test.ts`
- Modify seminimal mungkin agar tetap terkompilasi dan lulus (pemanggil `sentinel`/`strategy.ts`): `desktop/src/main/inject-runner.ts` (`sentinel: SENTINEL_BY_BRAND[req.brand]` → `driver: req.brand`), `desktop/src/main/inject-runner.test.ts` dan `desktop/src/main/ipc.test.ts` (asersi `opts.sentinel` → `opts.driver`), `desktop/spike/hardware-spike.ts` (`injectCheck` meneruskan `driver` alih-alih strategi; cek `sentinelEcho`/`sentinelPut` sementara memakai pengirim baru dengan nama lama, ditulis ulang di Task B6) dan tes spike yang terdampak

**Interfaces:**
- Consumes: `prepareInjectScript`, `formatInjectIssue` (Task A1, via `@shared/countrylock-inject-lines`); `judgeLine`, `isMarkerLine`, `LineEnd` (Task B2); `StreamMasker` (ada).
- Produces:

```ts
export interface InjectOptions {
  host: string; port?: number; username: string; password: string;
  script: string;          // skrip SUDAH dirender
  driver: Brand;           // menggantikan `sentinel`
  secrets?: readonly string[];
  timeouts?: Partial<{ connectMs: number; perLineMs: number; overallMs: number }>; // `shellMs` dibuang
  keepalive?: { intervalMs: number; countMax: number }; // bawaan { 5000, 3 }; tes memakai nilai kecil
  onProgress(p: InjectProgress): void;
  onLineSent?(lineIndex: number): void;
  /** Pengamat (harness gerbang): tanpa teks perangkat, aman dilog. */
  onLineResult?(r: { index: number; sourceLine: number; end: LineEnd; markerSeen: boolean; elapsedMs: number }): void;
  signal?: AbortSignal;
}
export type InjectReason = 'completed' | 'dropped-after-output' | 'timeout' | 'dropped' | 'auth' | 'connect'
  | 'cancelled' | 'error' | 'line-failed' | 'script-rejected';
export interface InjectOutcome { ok: boolean; reason: InjectReason; /** Baris sumber terkait (gagal, putus, batas waktu, ditolak, putus-sukses). */ line?: number }
// tetap diekspor: maskSecrets, runInjectDetailed, runInject
// dibuang: sentinelCommand, SentinelStrategy, DropPolicy, dropPolicy
```

Alur `runInjectDetailed` (yang belum ditentukan tes):
1. `prepareInjectScript(script, driver)`; gagal → `{ ok: false, reason: 'script-rejected', line }` dan progres `failed` dengan `formatInjectIssue`, **tanpa menyambung**.
2. Menyambung seperti sekarang (`tryKeyboard`, `readyTimeout`), ditambah `keepaliveInterval`/`keepaliveCountMax`. Alasan `auth`/`connect` HANYA dari fase ini.
3. Progres `sending`, lalu per perintah: emit `running` `> <display>` (lewat `maskSecrets`); `client.exec(send', cb)` tanpa opsi pty, dengan `send'` = Mikrotik `` `${send}; :put "${token}"` `` (token baru per baris), Ubiquiti `send`; di callback langsung `stream.end()`. stdout dan stderr masing-masing lewat `StreamMasker` sendiri per `exec` lalu emit `running` per baris (baris yang sama dengan token tidak ditampilkan). Deteksi penanda memakai pemecah baris terpisah atas stdout MENTAH dengan sisa baris parsial dibatasi 4096 karakter.
4. Akhir baris = peristiwa pertama di antara: `exit(code, signal)` (lalu tunggu `close` kanal agar keluaran terakhir terbaca), `close` tanpa exit, galat/penutupan klien (galat ssh2 keepalive → `keepalive-dead`, selain itu `closed`), batas waktu (`min(perLine, total)`) → `timeout`. Batal → `cancelled` (baris berikutnya tidak dikirim, `client.destroy()`).
5. `judgeLine` → `ok`: lanjut; `failed`: `{ reason: 'line-failed', line }`; `dropped`: perintah terakhir ? `{ ok: true, reason: 'dropped-after-output', line }` : `{ ok: false, reason: 'dropped', line }`; `timeout`: `{ reason: 'timeout', line }`.
6. Semua pesan galat dari ssh2 melewati `maskSecrets` sebelum emit; `finally` tetap `end()`/`destroy()` seperti sekarang.

- [ ] **Step 1: Tes gagal** (`describe('runInjectDetailed exec')`, memakai server palsu Task B3):
  - `test('tanpa pty dan stdin ditutup')`: `ptyRequests() === 0`; perintah `cat` (`waitStdinEof`) selesai jauh di bawah `perLineMs`.
  - `test('Mikrotik: penanda muncul = lanjut; tanpa penanda = line-failed baris itu, baris berikutnya tidak dikirim')`: skrip `/a\n\nnope\n/b` → `{ ok: false, reason: 'line-failed', line: 3 }`, `onExecRequest` hanya 2 kali.
  - `test('Mikrotik: token di dalam teks galat bukan sukses')`: `exec` palsu mengembalikan `syntax error ... :put "<token>"` dalam satu baris → `line-failed` (Review Focus 4).
  - `test('Ubiquiti: export ditempel ke setiap perintah dan tidak ditampilkan')`: `onExecRequest` menerima `export HOME=/x; mkdir -p /y`; progres memuat `> mkdir -p /y` dan tidak memuat `export HOME`.
  - `test('Ubiquiti: kode keluar 127 = line-failed; scp Permission denied di stderr = line-failed, bukan auth')` (Review Focus 5); stderr tampil di progres.
  - `test('putus pada perintah terakhir = sukses dropped-after-output; pada perintah lain = dropped')`: `end: 'drop'` dan `end: 'no-exit'`; juga `exit` bersinyal Ubiquiti.
  - `test('perangkat diam: keepalive memutus = putus; batas baris saat keepalive dijawab = timeout')`: lewat `freeze-proxy` dengan `keepalive { 100, 2 }`; dan `end: 'hang'` tanpa freeze dengan `perLineMs` kecil → `timeout`.
  - `test('overallMs membatasi total')`, `test('batal: cancelled, baris berikutnya tidak dikirim, tanpa pengecualian')`, `test('kredensial salah = auth; host tak terjangkau = connect')`.
  - `test('skrip ditolak sebelum menyambung')`: `cd /tmp` Ubiquiti → `script-rejected`, `line: 1`, server palsu tidak menerima sambungan.
  - `describe('sandi tidak bocor')`: sandi `a"b$c` dan `a b'c` (pakai `secretForms` sebagai `secrets`); server palsu menulis sandi dalam bentuk mentah DAN terescape ke stdout dan stderr, terbelah antar potongan; satu kasus memaksa galat ssh2 yang pesannya memuat sandi (mis. `exec` palsu menutup sambungan dengan pesan) → gabungan semua `onProgress.message` dan `JSON.stringify(outcome)` tidak memuat bentuk sandi mana pun; baris yang dikirim (`> ...`) tersamarkan.
  - Kasus galat ssh2: buat `client.on('error')` menerima galat yang pesannya memuat sandi lewat seam tes (mis. server palsu menolak `exec` sesudah sambungan siap dengan menutup kanal, ditambah `vi.spyOn(Client.prototype, 'exec')` yang memanggil callback dengan `new Error('gagal untuk <sandi>')`) → progres `failed` dan `JSON.stringify(outcome)` tidak memuat sandi. Bila seam itu tak dapat dibuat bersih, cukup kasus stdout/stderr dan catat di laporan putaran.
  - `no-interactive-shell.test.ts`: pindai semua `.ts` di `desktop/src` DAN `desktop/spike` (pakai `stripComments` dari `scripts/strip-comments.ts`) → tidak ada `.shell(`.
- [ ] **Step 2:** `bun run --cwd desktop test src/main/ssh` → FAIL.
- [ ] **Step 3:** Implementasi; hapus `strategy.ts`; komentar kepala berkas menjelaskan alur baru dan merujuk spek 2026-12-05 (komentar "menunggu spike" dihapus).
- [ ] **Step 4:** → PASS untuk `bun run --cwd desktop test src/main/ssh src/main/inject-runner.test.ts src/main/ipc.test.ts spike`, dan `bun run --cwd desktop typecheck` lulus. **Commit** `feat(desktop): inject Country Lock lewat exec per baris tanpa shell`.

### Task B5: Runner, IPC, dan pesan hasil (Sonnet)

**Files:**
- Modify: `desktop/src/main/inject-runner.ts`, `desktop/src/main/index.ts` (hanya bila tanda tangan berubah), `desktop/src/main/inject-runner.test.ts`, `desktop/src/main/ipc.test.ts`
- Mesin Multi (`countrylock/src/multi/`, `desktop/src/main/multi/`) TIDAK diubah; hanya tesnya dijalankan.

**Interfaces:**
- Consumes: `InjectOptions.driver`, `InjectOutcome.line`, `InjectReason` baru (Task B4); `PlanError('SCRIPT_REJECTED')`, `plan.commands` (Task B1); `prepareInjectScript`, `formatInjectIssue`.
- Produces: `REASON_MESSAGES` bertambah `'line-failed': 'Perangkat gagal menjalankan baris skrip'`, `'script-rejected': 'Skrip tidak dapat dikirim dengan cara inject ini'`; `'dropped-after-output'` menjadi `'Inject selesai; perangkat memutus sambungan saat baris terakhir berjalan (kemungkinan memulai ulang)'`. Pesan hasil = `REASON_MESSAGES[reason]` + (`line` ? `` ` (baris ${line})` `` : '').

- [ ] **Step 1: Tes gagal.**
  - `test('skrip mentah ditolak sebelum host key diambil')`: skrip firmware memakai `{sshKey}` dan `cd /tmp` → `fetchHostKey` dan `runInject` tidak dipanggil; `message` = `formatInjectIssue(...)`.
  - `test('driver diteruskan dari req.brand')` untuk Mikrotik dan Ubiquiti (melengkapi asersi yang diganti di Task B4).
  - `test('pesan hasil memuat nomor baris dan bukan teks perangkat')`: `runInject` palsu → `{ ok: false, reason: 'line-failed', line: 4 }` → `message === 'Perangkat gagal menjalankan baris skrip (baris 4)'`.
  - Tes Multi yang ada (`desktop/src/main/multi`, `countrylock/src/multi`) tetap lulus tanpa diubah.
- [ ] **Step 2:** `bun run --cwd desktop test src/main/inject-runner.test.ts src/main/ipc.test.ts` → FAIL.
- [ ] **Step 3:** Implementasi: pra-periksa `rawScript` dengan `prepareInjectScript(rawScript, profile.driver)` sebelum `fetchHostKey`; teruskan `driver: req.brand`; peta pesan.
- [ ] **Step 4:** → PASS; lalu `bun run --cwd desktop test src/main/multi` dan `bun run --cwd countrylock test` → PASS; `bun run --cwd desktop typecheck` lulus. **Commit** `feat(desktop): pesan hasil inject per baris dan pra-periksa skrip`.

### Task B6: Harness spike dan alat baca-saja untuk gerbang (Sonnet)

**Files:**
- Modify: `desktop/spike/hardware-spike.ts`, `desktop/spike/hardware-spike.test.ts`, `desktop/test-support/fake-ssh-server.ts` (buang emulasi shell interaktif dan opsinya, daftar di Task B3, setelah `git grep` memastikan tak ada pemakai tersisa)
- Create: `scripts/cl-check-inject-scripts.ts`, `scripts/cl-check-inject-scripts.test.ts`

**Interfaces:**
- Consumes: `runInjectDetailed` + `onLineResult` (Task B4), `prepareInjectScript`.
- Produces:
  - Cek `sentinelEcho`/`sentinelPut` diganti cek `exec` NON-MERUSAK: router `execOk` (`:delay 2s` lolos dengan penanda, ≥ 1,8 dtk), `execFailDetected` (perintah tak ada → `line-failed`), `execTrailingSemicolon` (`:put "x";` → hasil apa adanya, dicatat; bahan gerbang §7 butir 5); Ubiquiti `execOk` (`sleep 2`), `execFailDetected` (`false`), `stdinClosed` (`cat` selesai cepat), dan `scpFromRouter` lewat pengirim baru. `gateVerdict` disesuaikan (SFTP dan host key tetap).
  - Mode baru `--run-script <berkas> --driver <mikrotik|ubiquiti> --target <ip> --target-user <u>` (sandi hanya dari `SPIKE_TARGET_PASSWORD` atau `--target-empty-password`, pola yang ada): menjalankan skrip uji pemilik lewat `runInjectDetailed` dan mencetak per baris `sourceLine`, `end` (kode/sinyal/putus), `markerSeen`, `elapsedMs`, serta hasil akhir, semuanya lewat `maskSecrets`. Dipakai Task G.
  - `scripts/cl-check-inject-scripts.ts --driver <mikrotik|ubiquiti> <berkas-atau-folder...>`: baca berkas (folder = semua berkas di dalamnya), cetak `OK <berkas>` atau `<berkas>: <formatInjectIssue>` per temuan; kode keluar 1 bila ada temuan. Tidak menyambung ke mana pun.
- [ ] **Step 1: Tes gagal**: harness dengan server palsu (cek baru menghasilkan `ok`; `--run-script` mencetak baris per perintah dan tidak memuat sandi); CLI dengan berkas sementara (`removeTempDir` dari `server/test-support/safe-rm.ts`) → kode 0 untuk skrip contoh, 1 dan pesan `baris N` untuk skrip buruk.
- [ ] **Step 2:** `bun run --cwd desktop test spike` dan `bun test scripts/cl-check-inject-scripts.test.ts` → FAIL.
- [ ] **Step 3:** Implementasi.
- [ ] **Step 4:** → PASS; `bun run --cwd desktop typecheck` lulus. Tulis di lembar spike (bahan Task B7) dari mana pemilik mengambil skrip **bundel aktif** secara baca-saja: periksa (tanpa menyambung ke server produksi) apakah folder cache bundel aktif desktop di `userData` menyimpan skrip sebagai berkas biasa (lihat `desktop/src/main/bundle/`); bila ya, itu jalurnya; bila tidak, pakai halaman detail bundel aktif (`/countrylock/bundles/<nomor>`) dan cocokkan sha256 tiap skrip. **Commit** `test(desktop): harness spike exec dan pemeriksa skrip baca-saja`.

### Task B7: Dokumen dan changelog (Haiku)

**Files:**
- Modify: `docs/superpowers/specs/2026-11-06-qc-desktop-country-lock-design.md` (§6.3: hapus kalimat "Sampai pengirim barunya dibangun, kode masih memakai shell interaktif dengan penanda ..."; sebut keepalive 5000 ms × 3), `docs/superpowers/specs/2026-11-06-countrylock-legacy-behavior.md` (§3.6 butir 1: catatan koreksi — pada XW.v6.2.0 berkas terlihat antar `exec`, yang hilang hanya keadaan shell; rujuk spek 2026-12-05 §3.2), `docs/superpowers/spikes/2026-11-hardware-spike.md` (cek baru, mode `--run-script`, bagian baru "Gerbang inject tanpa shell" berisi tabel Task G untuk diisi pemilik), `docs/e2e-checklist-desktop.md` (D3, D5, D9 menurut aturan baru: baris gagal menghentikan inject dengan nomor baris; cabut perangkat = gagal kecuali di baris terakhir; tambah butir: Multi beberapa perangkat serentak), `CLAUDE.md` (bullet `desktop/`: `ssh/` = inject lewat `exec` per baris tanpa pty dengan penanda `:put` Mikrotik, tanpa `SENTINEL_BY_BRAND`; bullet `countrylock/`: catat pengecualian `shared/countrylock-inject-lines.ts`)
- Create: `desktop/changelog.d/20261205-inject-tanpa-shell.md` dan `server/changelog.d/20261205-inject-tanpa-shell.md` (keduanya karena `shared/` dan `web/` berubah). Contoh baris: `change(countrylock): inject dikirim per baris lewat exec tanpa shell interaktif; baris gagal menghentikan inject` (desktop), `feat(countrylock): Terbitkan dan editor menolak skrip yang tak dapat dikirim per baris` (server).

- [ ] **Step 1:** Tulis perubahan di atas (tanpa mengubah keputusan apa pun di spek 2026-12-05).
- [ ] **Step 2:** `bun run changelog validate server` dan `bun run changelog validate desktop` → lulus; `git status` menunjukkan dua fragmen sebagai berkas baru.
- [ ] **Step 3: Commit** `docs(countrylock): inject tanpa shell di spek, checklist, dan CLAUDE.md`.
- [ ] **Step 4: Review putaran B** (lihat "Cara menjalankan").

---

## Task G: Gerbang rilis di perangkat nyata (HANYA pemilik, atau dengan izinnya)

Agen tidak menjalankan task ini dan tidak menyambung ke perangkat. Tiap butir mengubah perangkat; dijalankan pemilik pada perangkat uji. Hasil dicatat di bagian "Gerbang inject tanpa shell" lembar spike. **Desktop dengan pengirim baru tidak dirilis (tidak `release:prepare desktop`, tidak `both`) sebelum semua butir terpenuhi.**

- [ ] **G1 (§7 butir 1):** `--run-script` Mikrotik ke router jump dengan baris `/system ssh-exec address=<target uji> user=... password=... command="/system reboot"` diikuti `:put "lanjut"`. Catat `markerSeen`, `end`, `elapsedMs`. Bila penanda tidak muncul → jalankan Task C1.
- [ ] **G2 (§7 butir 2):** `/tool fetch` `.npk` ±11 MB lewat `--run-script`; catat `elapsedMs`. Bila mendekati 2 menit → Task C3.
- [ ] **G3 (§7 butir 3):** Ubiquiti `cfgmtd -w -p /tmp/ && /sbin/fwupdate -m` dengan berkas firmware sah; catat `end` (kode, sinyal, atau putus). Bila bukan putus dan bukan kode 0 → aturan §5.4 ditinjau (spek berubah dulu).
- [ ] **G4 (§7 butir 4):** `scp` dari antena ke router jump sampai berkas tersimpan utuh (`wc -c` sama dengan ukuran asli, atau `md5sum` bila tersedia).
- [ ] **G5 (§7 butir 5):** hasil cek `execTrailingSemicolon` harness; bila `/a;` lalu penanda bertingkah lain dari yang dipilih di Task A1 → Task C2.
- [ ] **G6 (§7 butir 6):** mode Multi dengan beberapa perangkat serentak di aplikasi (dev build); catat kegagalan sambungan atau batas waktu.
- [ ] **G7:** satu inject penuh Mikrotik lewat router jump di aplikasi (termasuk `/ip arp remove [find]` awal dan akhir) dan satu inject penuh Ubiquiti per keluarga perangkat yang tersedia, termasuk airMAX M (`M.txt`); keluarga yang tidak tersedia dicatat sebagai risiko yang diterima pemilik.
- [ ] **G8:** ambil skrip **bundel aktif** (bukan draf di halaman Berkas, yang bisa berbeda) secara baca-saja menurut jalur yang ditulis di lembar spike (Task B6 Step 4), jalankan `bun run scripts/cl-check-inject-scripts.ts --driver <driver> <berkas...>` per driver → semua `OK`; pemilik meninjau apakah ada baris yang boleh gagal (bila ada: tulis ulang `|| true` atau `:do { ... } on-error={}` lewat editor, lalu Terbitkan).
- [ ] **G9:** keputusan pemilik dicatat (tanggal, hasil tiap butir, risiko yang diterima) di lembar spike dan di spek 2026-12-05 §7.

## Task bersyarat (hanya bila Task G menunjukkannya; perlu perubahan spek lebih dulu bila mengubah perilaku)

- **C1 — pengecualian reboot target (spek §5.3, [Usulan] yang sudah disetujui bersyarat):** hanya bila G1 membuktikan penanda tidak muncul. Di `exec-outcome.ts` tambah masukan `rebootLine: boolean` (baris Mikrotik `/system ssh-exec` yang `command`-nya berisi `reboot`, dideteksi `prepareInjectScript` sebagai `InjectCommand.rebootTarget?: true`) dan masukan `deviceText` yang HANYA dipakai di sini: gagal hanya bila keluaran memuat galat sambungan/autentikasi (`failure: failed to connect`, `failure: ...authentication...`; daftar persisnya dari keluaran G1). Tes tabel + tes pengirim.
  - **Dikerjakan 2026-12-06** setelah G1 gagal di perangkat nyata, dengan daftar yang DIIZINKAN (bukan daftar tolak di atas) menurut spek §5.3 yang diubah, disetujui pemilik produk. Bersamaan dengan itu keepalive SSH dimatikan untuk Mikrotik (spek §5.4), menggantikan nilai di Global Constraints.
- **C2 — tempel penanda pada baris berakhiran `;`:** hanya bila G5 berbeda dari pilihan sementara di Task A1. Ubah aturan `send` Mikrotik dan tesnya.
- **C3 — batas per baris:** hanya bila G2 mendekati batas; perubahan nilai butuh persetujuan pemilik (spek menetapkan 2 menit).

---

## Cara menjalankan (sesuai aturan pemilik)

Dua putaran (A lalu B), masing-masing: implementasi tanpa review per task (Task A1-A3 dan B1-B6 Sonnet, B7 Haiku; satu agent per kelas beban yang dilanjutkan lewat `SendMessage`; subagent tidak boleh membuat subagent lain), lalu satu review independen atas seluruh perubahan putaran (agent baru tanpa context implementer, diberi diff dan spek tanpa kesimpulan implementer) yang mencakup (a) kesesuaian dengan spek 2026-12-05 dan rencana ini serta regresi, dan (b) skill `security-audit` yang difokuskan pada perubahan putaran itu dan permukaan yang disentuhnya. Fokus keamanan putaran A: validasi masukan skrip di Terbitkan, pesan temuan yang tidak membocorkan isi baris. Fokus putaran B: kebocoran sandi lewat stdout, stderr, progres, pesan hasil, dan galat ssh2; penyuntikan perintah lewat nilai sisipan (baris baru, `;`, kutip) sesudah render; tidak ada jalan ke shell interaktif; pembatalan dan batas waktu selalu menyelesaikan promise (slot Multi). Temuan sesuai spek dikerjakan implementer yang sama (putaran perbaikan), lalu satu review atas diff perbaikan saja; diulang hanya bila ada temuan Critical/Important baru. Temuan di luar spek menunggu konfirmasi pemilik. Task G dan C1-C3 di luar putaran agen.

## Pertanyaan yang sudah dijawab (pemilik produk, 2026-12-05)

Semua tertutup dan tercatat di spek §5.2. Butir 1 tidak berlaku: mode Multi selalu inject sebagai Ubiquiti (`desktop/src/main/multi/ports.ts`). Butir 2-4, 6, dan 7 disetujui sesuai rekomendasi; butir 5: baris diawali `{` tetap ditolak. Teks aslinya di bawah sebagai alasan.

1. **Mikrotik mode Multi menyambung ke perangkat target, bukan router jump.** `planInject` mengabaikan `connectVia` untuk Multi ("Multi selalu menyambung ke perangkat target", dites di `countrylock/src/inject-plan.test.ts`), padahal skrip Mikrotik ditulis untuk dijalankan di router jump (`/tool fetch ... address={ipTarget}`, `/system ssh-exec address={ipTarget} ... reboot`). Bila Multi Mikrotik dipakai nyata, target me-reboot dirinya sendiri di baris ke-3 dari 4, yang menurut §5.4 sekarang = gagal (aturan lama "putus setelah ada keluaran" menganggapnya sukses). Rekomendasi: pastikan dulu apakah Multi Mikrotik dipakai; bila ya, tambahkan butir gerbang G6 khusus Mikrotik dan putuskan apakah Multi Mikrotik mengikuti `connectVia` (perubahan di luar spek ini).
2. **Driver untuk skrip yang belum dipakai firmware.** Editor hanya tahu driver dari firmware yang merujuk skrip itu; dialog skrip baru (`ScriptWarnings`) dan skrip yang belum dikaitkan tidak mendapat peringatan cara inject. Rekomendasi: biarkan begitu (Terbitkan hanya memeriksa skrip firmware, sesuai spek §5.6); opsi lain = tebak dari nama folder `MIKROTIK/`/`UBIQUITI/`.
3. **Kutip yang belum ditutup di akhir baris** tidak disebut spek. Rencana menolaknya sebagai `CONTINUED_LINE` (di shell itu baris bersambung; dikirim per `exec` pasti gagal di tengah). Rekomendasi: setujui.
4. **`export` dalam bentuk lain** (`export A`, `export A=1 B=2`) di baris sendiri. Spek hanya mengatur `export NAMA=nilai`. Rencana menolaknya (`UB_EXPORT_FORM`) karena keadaannya tidak terbawa. Rekomendasi: setujui.
5. **Blok Mikrotik yang diawali `{`** (mis. `{ :local x 1; :put $x }`) ditolak aturan "tidak diawali `/` atau `:`", padahal spek §5.2 menyebut perintah bertingkat boleh asal satu baris. Rekomendasi: izinkan baris yang diawali `{` bila kurungnya seimbang (ubah `MT_NOT_ABSOLUTE`), atau tetap tolak dan minta skrip memakai `:do { ... }`.
6. **Baris Mikrotik berakhiran `;`**: pilihan sementara membuang satu `;` di ujung (di luar kutip) sebelum menempel penanda, sampai gerbang §7 butir 5. Rekomendasi: setujui sebagai sementara.
7. **Nilai export bertanda `$` ter-escape** (`export P="a\$b"`) dianggap tetap (tidak ditolak). Rekomendasi: setujui (nilainya memang tetap).
