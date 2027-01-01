# Izin Pencatat dan Mencatat Ulang Serial: Rencana Implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Baris draft desktop disimpan dengan izin pencatatnya, dan serial yang terhapus atau ada di BU lain dapat dicatat lagi tanpa kehilangan riwayat, termasuk lewat impor Excel.

**Architecture:** Semua keputusan "apa yang terjadi pada baris ini" ada di satu fungsi murni `entryOutcome` di `shared/`, dipakai penyimpanan, laporan Tidak lolos, dan pratinjau impor. Izin pencatat dibawa sebagai bukti HMAC per baris; server memuat ulang izin akun itu saat menyimpan dan mengoper pasangan `{ effective, saver }`. Pindah BU dan menghidupkan catatan memakai satu modul `take-over.ts`.

**Tech Stack:** Bun, Hono, MariaDB 11.8, React, TanStack Query/Form, Electron 45, `bun:test` (server, shared), Vitest (web).

**Spec:** `docs/superpowers/specs/2027-01-01-serial-pencatat-dan-catat-ulang-design.md`

## Global Constraints

- Tanpa migrasi basis data. Rute lama hanya menerima isian opsional baru; klien lama tetap berjalan.
- Tanpa kanal jembatan baru: `BRIDGE_VERSION` dan `UI_MIN_BRIDGE_VERSION` tidak berubah.
- Bukti berlaku 30 hari, bukan sesi, dan tidak boleh masuk URL, log, pesan galat, `.qcsn`, kunci query, atau penyimpanan peramban.
- Izin penyimpan selalu menjadi cadangan; aturan baru tidak pernah lebih ketat daripada sekarang.
- Nama penyimpan tidak tampil di halaman publik dan PDF.
- Keluar Gudang (`serialwh`) tidak diubah.
- Setiap kueri baru ke tabel ber-soft-delete memakai `liveWhere`/`deletedWhere` (dijaga `soft-delete-guard.test.ts`).
- Teks UI bahasa Indonesia sehari-hari; field relasi memakai `LinkField`.
- Tes server butuh MariaDB tes. Tugas server belum selesai sebelum tesnya lulus di basis data.

Perintah tes: `bun run --cwd shared test <berkas>`, `bun run --cwd server test src/modules/serial/<berkas>`, `bun run --cwd web test <berkas>`. Setiap tugas: tulis tes, lihat gagal, kerjakan, lihat lulus, `typecheck` paket itu, lalu sesi utama meng-commit dengan pesan yang tertulis.

## Review Focus

1. **Draft desktop lama atau baris yang dibuat tanpa masuk, disimpan B:** tidak pernah dicap sebagai milik B; berjalan dengan izin B (Tugas 6).
2. **A dan B dalam satu kiriman, hak Tipe dan BU berbeda:** hak A tidak terbawa ke baris B lewat cache per permintaan (Tugas 2).
3. **Jawaban server hilang, lalu laporan Tidak lolos pada serial yang pindah BU dikirim ulang:** laporan yang sama kembali, bukan `CONFLICT` atau laporan kedua (Tugas 4).
4. **Serial lama yang dicatat hari ini untuk tanggal uji bulan lalu, lalu berkas bertanggal minggu lalu diimpor:** berkas itu dianggap lebih baru, karena yang dibandingkan tanggal uji, bukan hari pencatatan (Tugas 5).
5. **Serial lahir dari laporan, dihapus, dihidupkan, dilaporkan lagi, lalu dikeluarkan dari laporan:** serial tetap ada (Tugas 4).

## Berkas

| Berkas | Isi |
|---|---|
| Baru `shared/serial-outcome.ts` | `entryOutcome`, turunan tanggal dan BU dari riwayat |
| Baru `server/src/modules/serial/recorder.ts` | bukti pencatat dan `SerialActor` |
| Baru `server/src/modules/serial/take-over.ts` | cari catatan terhapus, pernyataan menghidupkan dan pindah BU |
| Baru `server/src/modules/serial/import-preview.ts` | pratinjau impor |
| Ubah `server/src/modules/serial/{service,recheck-entry,bu-history,act,report-create,report-units,report-manage,history,repo,inject-update,routes,validate}.ts`, `proof/attach.ts`, `modules/auth/api.ts` | pemakai modul di atas |
| Ubah `web/src/modules/serial/{lib,components}`, `web/src/modules/countrylock/`, `web/src/app/query-persist.ts` | form, impor, draft desktop, antrean inject |

---

### Task 1: Kontrak dan keputusan murni

**Files:** Create `shared/serial-outcome.ts`, `shared/serial-outcome.test.ts`. Modify `shared/contract.ts`, `shared/api.ts`, `shared/serials.ts`, `server/src/modules/serial/validate.ts`, `server/src/http/body.test.ts`, `shared/api-contract.snapshot.json` (lewat `bun run api:snapshot`).

**Interfaces, Produces:**

```ts
// shared/contract.ts (semua opsional dan aditif)
MeDto.recorder?: string;                               // bukti pencatat
SerialRowInput.recorder?: string;
SerialRowInput.sameDate?: 'keep' | 'move';             // hanya mode 'import'
SaveSerialBatchInput.mode?: SerialRecordMode | 'import';
SerialReportUnitInput (new dan existing).recorder?: string;
UpdateSerialInjectInput.recorder?: string;
'serials.rowStickerOptions': { input: SerialStickerOptionsInput & { recorder: string }; output: SerialStickerOptionsDto };
'serials.importPreview': {
  input: { buId: string; rows: { serial: string; serial2?: string; testDate: string }[] };  // maks. 200
  output: { rows: { outcome: EntryOutcome; currentBuCode?: string }[] };                     // urut masukan
};
// shared/api.ts: POST /serials/row-sticker-options dan POST /serials/import-preview, status 200
// shared/serials.ts
export const SERIAL_RECORDER_TOKEN_MAX = 300;
```

```ts
// shared/serial-outcome.ts
export type EntryOutcome =
  | 'create' | 'revive' | 'recheck' | 'move' | 'history' | 'skip'
  | 'choose' | 'refuse-recorded' | 'refuse-case' | 'refuse-broken';
export interface EntryState {
  buId: string; status: SerialStatus; openCase: boolean; deleted: boolean;
  /** Tanggal catat terakhir (`lastEntryDate`). */
  lastDate: string;
  /** `<buId>|<tanggal>` yang sudah ada di riwayat. */
  recorded: ReadonlySet<string>;
}
export function entryOutcome(
  row: { mode: 'new' | 'recheck' | 'import'; buId: string; date: string; sameDate?: 'keep' | 'move' },
  state: EntryState | null,
): EntryOutcome;

export interface EntryEvent {
  seq: number; type: SerialEventType; occurredOn: string;
  changes: readonly SerialChangeDto[]; data: Record<string, unknown>;
}
export function entryHistory(
  events: readonly EntryEvent[], current: { buId: string; testDate: string },
): { lastDate: string; recorded: Set<string> };
```

`entryOutcome`, diperiksa berurutan:

| Keadaan | new | recheck | import |
|---|---|---|---|
| tidak ada catatan | create | create | create |
| terhapus, laporan terbuka | refuse-case | refuse-case | refuse-case |
| terhapus | revive | revive | revive |
| BU+tanggal ada di `recorded` | | | skip |
| tanggal lebih lama, sama di BU sama, atau sama di BU beda dengan `keep` atau laporan terbuka (tak bisa pindah) | | | history |
| tanggal sama, BU beda, tanpa pilihan | | | choose |
| laporan terbuka | refuse-case | refuse-case | refuse-case |
| BU sama, Rusak | refuse-recorded | refuse-broken | refuse-broken |
| BU sama | refuse-recorded | recheck | recheck |
| BU beda (Lolos atau Rusak) | move | move | move |

`refuse-recorded` mendahului `refuse-case` untuk mode `new` di BU yang sama (pesan sekarang dipertahankan).

`entryHistory`: hanya membaca kejadian sejak `data.restored` terakhir (inklusif). BU tiap kejadian dirunut: BU awal = `data.bu.fromId` perpindahan pertama (tanpa perpindahan = BU sekarang), berganti ke `toId` di tiap `data.bu`; kejadian ber-`data.historyOnly` memakai `data.entryBuId` miliknya dan tidak mengganti runutan. Tanggal `recorded` = `data.testDate`, atau `from` perubahan `testDate` pertama, atau `current.testDate`; jenis lain memakai `occurredOn`. Yang dihitung hanya `recorded`, `recheck`, `recheck_pass`, `recheck_fail`, `report_failure`, `send`, `receive`, `service_diagnosis`, `declare_broken`, `stickers_applied`. `recorded` (himpunan) hanya diisi oleh `recorded`, `recheck`, dan `report_failure`. `lastDate` = tanggal terbesar, termasuk `current.testDate`.

- [ ] **Step 1: Tes.** Satu tes per sel tabel, ditambah:

```ts
test('tiga berkas BU dalam semua urutan berakhir di BU bertanggal terbaru', () => {
  // A 2026-01-05, B 2026-03-10, C 2026-02-02; simulasikan create/move/history untuk 6 permutasi
  expect(finalBu).toBe('B'); expect([...dates]).toEqual(['A|2026-01-05', 'C|2026-02-02', 'B|2026-03-10']);
});
test('recorded lama tidak memakai hari pencatatan', () => {
  const events = [{ seq: 1, type: 'recorded', occurredOn: '2026-12-31', changes: [], data: {} }];
  expect(entryHistory(events, { buId: 'A', testDate: '2026-01-05' }).lastDate).toBe('2026-01-05');
});
test('inject_updated, note, dan data_changed tidak memajukan lastDate', ...);
test('kejadian sebelum data.restored diabaikan', ...);
```

- [ ] **Step 2:** Kerjakan kontrak, validator, dan fungsi murni. Validator: `recorder` string maks. `SERIAL_RECORDER_TOKEN_MAX`, pesan galat tidak memuat nilainya; `sameDate` ditolak di luar mode `import`.
- [ ] **Step 3:** Tambahkan kedua rute baru ke `http/body.test.ts` dan jalankan `bun run api:snapshot`.
- [ ] **Commit:** `feat(serial): kontrak izin pencatat dan keputusan mencatat ulang`

### Task 2: Izin pencatat di server

**Files:** Create `server/src/modules/serial/recorder.ts`, `recorder.test.ts`. Modify `modules/auth/api.ts`, `service.ts` (`SerialLookupMemo`, `createSerialOnce`, `saveSerialBatch`, `stickerOptions`), `recheck-entry.ts`, `proof/attach.ts`, `routes.ts`.

**Interfaces, Produces:**

```ts
export interface SerialActor { effective: UserContext; saver: UserContext }
export function recorderProof(env: Env, user: UserContext): Promise<string | undefined>;
export class RecorderResolver {
  constructor(env: Env, saver: UserContext);
  /** Pencatat bila buktinya sah, akunnya aktif, dan ia `serial: edit` di `buId`; selain itu penyimpan. */
  actorFor(proof: string | undefined, buId: string): Promise<SerialActor>;
}
/** `{ savedBy: nama penyimpan }` bila berbeda, selain itu `{}`. */
export function savedByData(actor: SerialActor): { savedBy?: string };
```

Keputusan:
- `createLinkSigner('qc:serial-recorder:v1')`, id = ULID pengguna (pola id menolak email). Akun tanpa baris pengguna (super admin dari konfigurasi) tidak mendapat bukti.
- Kedaluwarsa = awal hari UTC ini + 30 hari, supaya `auth.me` tidak berubah tiap dimuat ulang.
- Resolver menyimpan hasil per bukti selama satu permintaan, dan membaca akun lewat id (hidup, aktif) lalu `loadUserContext`.
- `SerialLookupMemo`: kunci `items` dan `arrivalItems` ditambah email pengguna. `writtenUnits` tetap dipakai bersama satu permintaan.
- Pelaku kejadian, `created_by`/`updated_by` serial, dan nama pada cap foto = `effective`. Audit (bila ada) = `saver`.
- `planProofAttach`: `ctx.user` diganti `ctx.actor`; foto sah bila `createdBy` salah satu dari keduanya, dan klaim CAS memakai email pemilik foto itu.
- `serials.rowStickerOptions` = `stickerOptions` dengan `effective`; izin rute `serial: edit`.
- Kejadian baru dari `saveBatch` juga menyimpan `data.testDate` (dibutuhkan `entryHistory`).

- [ ] **Step 1: Tes** (`recorder.test.ts`; A = `serial: edit` hanya BU A, B = hanya BU B, B menyimpan):

```ts
test('baris A di BU A disimpan B: pelaku A, savedBy B')            // result 'created'; actor_name A; data.savedBy = nama B
test.each(['tanda tangan diubah', 'kedaluwarsa', 'token tautan laporan', 'akun nonaktif', 'hak dicabut'])(
  'bukti %s: izin B dipakai, BU A ditolak dan BU B diterima')
test('bukti A ditolak sebagai sesi cookie maupun Bearer')           // 401
test('Tipe yang hanya terlihat A tidak lolos untuk baris B sesudahnya') // Review Focus 2, kedua urutan
test('foto milik A dan foto milik B diterima; foto milik C ditolak')
test('B tanpa serial: edit di BU mana pun mendapat FORBIDDEN walau membawa bukti A')
test('auth.me mengembalikan bukti yang sama pada dua panggilan di hari yang sama')
test('galat validasi tidak memuat bukti')
```

- [ ] **Step 2:** Kerjakan. **Commit:** `feat(serial): simpan baris draft dengan izin pencatatnya`

### Task 3: Pindah BU dan menghidupkan catatan (Lolos)

**Files:** Create `take-over.ts`, `take-over.test.ts`. Modify `bu-history.ts`, `recheck-entry.ts`, `service.ts`, `act.ts`, `soft-delete.ts`, `shared/serials.ts`, dan tes lama yang menyatakan BU tak boleh dimasuki lagi (`bu-history.test.ts`, `recheck-entry.test.ts`, `shared/serials.test.ts`).

**Interfaces, Consumes:** `entryOutcome`, `entryHistory`, `SerialActor`, `savedByData`. **Produces:**

```ts
/** Catatan terhapus terakhir dengan himpunan nomor yang sama persis dan tak satu pun dipakai unit hidup. */
export function findRevivable(db: Preparer, numbers: readonly string[]): Promise<SerialRow | null>;
/** Keadaan serial hidup, atau yang dapat dihidupkan, bagi `entryOutcome`. */
export function loadEntry(env: Env, numbers: readonly string[]): Promise<{ row: SerialRow | null; state: EntryState | null }>;
export function takeOverStatements(env: Env, existing: SerialRow, args: { toBuId: string; now: string }): DbStatement[];
/** `{ bu?, restored?: { deletedAt } }` untuk `data` kejadian. */
export function takeOverData(existing: SerialRow, to: { buId: string; buCode: string }): Record<string, unknown>;
```

Keputusan:
- `moveBuStatements`: penyisipan BU tujuan memakai `ON DUPLICATE KEY UPDATE left_at = ''`; `first_at` lama dipertahankan. Kedua pencatat serentak tetap dijaga CAS `updated_at` dan `serials.bu_id`.
- `recheckBuCandidates` dihapus. Cek Ulang di Catat dan di detail boleh ke setiap BU aktif yang boleh ditulis; BU sekarang yang nonaktif tetap boleh. `recheckBuIds` di DTO tetap dikirim dengan isi itu demi klien lama.
- Urutan di `createSerialOnce`: replay `clientId`, replay cek ulang hidup, `recheckReplayOfDeleted`, lalu `entryOutcome`. Cabang tangkap galat duplikat memanggil jalur keputusan yang sama, juga untuk mode `new`.
- `planRecheckFromRow` menerima `outcome`. Untuk `move` dan `revive`: Item baris selalu diperiksa seperti Item baru, isi baris menimpa, catatan kosong tidak menghapus. Bila `revive` atau serial asalnya Rusak: `status = 'good'`, `custody = 'qc'`, isian transit dan `open_case_id` dikosongkan, dan perubahan status masuk `changes`.
- `stickers` tidak dikirim = stiker bawaan yang berlaku untuk `move`/`revive`, dan untuk baris ber-`recorder`; Cek Ulang biasa tetap tanpa stiker.
- Kejadian tetap bertipe `recheck` dengan `data.bu`, `data.restored`, dan `data.asNew: true` untuk mode `new`. Hasil baris `rechecked`.
- Menghidupkan tidak memanggil `planSerialRestore` (ia menolak unit yang lahir dari laporan). Pemeriksaan bentrok nomor dan jumlah nomor Tipe dipisah menjadi fungsi bersama. Anak dan induk dihidupkan lewat `restoreWithChildren`; stempel CAS pernyataan berikutnya memakai nilai yang ditulis pernyataan sebelumnya.
- Himpunan nomor tidak cocok = catatan baru (spek §2 butir 6).

- [ ] **Step 1: Tes:**

```ts
test('serial terhapus dicatat lagi: id sama, riwayat lama utuh, data.restored.deletedAt terisi, hidup')
test('terhapus saat Rusak atau Dilaporkan tanpa laporan terbuka: kembali good dan qc')
test('terhapus dengan laporan terbuka: ditolak, tak ada yang berubah')
test('dua catatan terhapus: yang terakhir dihapus yang hidup')
test('unit dua nomor: cocok = hidup; SN 2 beda, atau SN 2 dipakai unit lain = catatan baru')
test('dua kiriman serentak menghidupkan: satu catatan hidup, tanpa ganda')
test('replay clientId sesudah dihapus: invalid "Serial Number tidak ditemukan", tetap terhapus')
test('Catat Baru: BU beda = pindah; BU sama = duplicate')
test('A ke B ke A: bu_id A, left_at A kosong, left_at B terisi, dua kejadian ber-data.bu')
test('Rusak di A dicatat di B: good, BU B; di A: ditolak')
test('laporan aktif: ditolak di kedua mode')
test('dua BU mencatat serentak: tepat satu BU sekarang dan dua kejadian')
test('serials.act recheck boleh memilih BU yang pernah ditinggalkan')
```

- [ ] **Step 2:** Kerjakan. **Commit:** `feat(serial): catat ulang serial terhapus dan serial di BU lain`

### Task 4: Hasil Tidak lolos

**Files:** Modify `report-create.ts`, `report-units.ts`, `report-manage.ts`, `report-read.ts`; Test `report-take-over.test.ts` (baru).

**Interfaces, Consumes:** Tugas 2 dan 3.

Keputusan:
- Unit `kind: 'new'` yang nomornya ada di BU lain atau terhapus mengikuti `entryOutcome` mode `new`. `move`/`revive` mengambil alih catatan itu, menimpa Item, lokasi, tanggal uji, Sample, dan catatan, lalu membuka laporan di `input.buId`. Data pengambilalihan masuk kejadian `report_failure` yang sama.
- Unit `kind: 'existing'` tidak pernah memindahkan BU (halaman Lapor Rusak lama tetap mendapat `CONFLICT`). Web mengirim baris Catat lintas BU sebagai `new`, termasuk baris mode Cek Ulang.
- Hak tulis diperiksa per unit lewat `actorFor(unit.recorder, input.buId)`. `created_by` laporan, foto laporan, dan foto unit = `saver`; pelaku kejadian = `effective` + `savedBy`.
- Jawaban dibaca dengan hak `effective` unit pertama, karena penyimpan bisa tidak berhak membaca BU itu.
- Kejadian `report_failure` unit `new` menyimpan `data.unitClientId`; `assertReportReplayMatches` mencocokkannya selain `serials.client_id`.
- `bornFromReport` di `report-manage.ts` bernilai salah bila ada kejadian sebelum kasus itu dibuka selain `recorded` miliknya, atau kejadian ber-`data.restored`.

- [ ] **Step 1: Tes:**

```ts
test('Lolos di A, Tidak lolos di BU B: BU B, nomor LP/<kode B>/..., status reported')
test('serial terhapus Tidak lolos: catatan lama hidup dan berlaporan baru')
test('kirim ulang clientId yang sama sesudah pindah: laporan yang sama, jumlah laporan 1')   // Review Focus 3
test('satu laporan berisi baris A dan baris B: pelaku per unit benar')
test('B menyimpan baris A di BU yang tak terbaca B: laporan dikembalikan, bukan NOT_FOUND')
test('existing di BU lain: CONFLICT, BU tidak berubah')
test('serial lahir dari laporan, dihapus, dihidupkan, dilaporkan, dikeluarkan: tetap hidup dan good') // Review Focus 5
test('halaman publik laporan, PDF, dan halaman hasil QC tidak memuat nama penyimpan')
```

- [ ] **Step 2:** Kerjakan. **Commit:** `feat(serial): laporan Tidak lolos mengikuti BU baris`

### Task 5: Impor menurut tanggal dan urutan riwayat

**Files:** Create `import-preview.ts`, `import-entry.test.ts`. Modify `service.ts`, `recheck-entry.ts`, `history.ts`, `repo.ts` (kueri 500 kejadian), `routes.ts`.

Keputusan:
- Mode `import` mengikuti `entryOutcome`. Pesan: `skip` = `duplicate` "Sudah tercatat"; `choose` = `invalid` "Tanggal catat sama dengan BU <kode>; pilih BU saat ini". Server menilai ulang saat menyimpan dan tidak pernah memilih sendiri.
- Kejadian dari impor memakai `occurredOn = row.testDate`, termasuk `recorded`.
- `history`: satu kejadian `recheck` dengan `data.historyOnly: true`, `data.entryBuId`, `data.entryBuCode`, nama lokasi, dan label Tipe; pesan = catatan. Tidak mengubah baris `serials` kecuali `updated_at`, tanpa stiker dan stok. BU yang bukan BU sekarang disisipkan `INSERT IGNORE` ke `serial_business_units` dengan `first_at` dan `left_at` = tanggal baris.
- Pratinjau memakai `loadEntry` yang sama, dibaca sekaligus untuk 200 baris, dan hanya mengembalikan `outcome` serta kode BU sekarang untuk `move`, `choose`, dan `history`. Butuh hak tulis di `buId`.
- Riwayat diurutkan `occurred_on DESC, seq DESC`. Kursor tetap `seq`, sehingga kontrak tidak berubah: `(occurred_on, seq) < ((SELECT occurred_on FROM serial_events WHERE serial_id = ? AND seq = ?), ?)`. Urutan status dan laporan yang membaca `seq` tidak diubah.

- [ ] **Step 1: Tes:**

```ts
test.each(permutasi([A_0105, B_0310, C_0202]))('urutan %p: BU sekarang B, riwayat A, C, B, "Pernah di" A dan C')
test('impor berkas yang sama dua kali: tak ada kejadian, stok, atau BU baru')
test('dicatat hari ini untuk tanggal uji bulan lalu, berkas minggu lalu diimpor: dianggap lebih baru') // Review Focus 4
test('tanggal sama BU beda: tanpa pilihan invalid; keep = riwayat saja; move = pindah')
test('baris lebih lama pada serial Rusak atau berlaporan aktif: masuk riwayat, status tetap')
test('baris lebih baru pada serial berlaporan aktif: ditolak')
test('baris riwayat saja tidak memotong stok dan tidak mengubah Item, lokasi, status')
test('riwayat 25 kejadian dengan tanggal acak: tiga halaman, urut, tanpa ganda atau hilang')
test('pratinjau sama dengan hasil simpan untuk setiap keadaan; BU di luar hak = FORBIDDEN')
```

- [ ] **Step 2:** Kerjakan. **Commit:** `feat(serial): impor menurut tanggal catat dan riwayat urut tanggal kejadian`

### Task 6: Form Catat dan draft desktop

**Files:** Modify `web/src/modules/serial/lib/{draft,draft-store}.ts`, `components/{record-page,row-edit-dialog,act-dialog,qc-form-dialog,qc-scan-dialog,verification-summary,timeline}.tsx`, `queries.ts`, `modules/countrylock/use-draft-rows.ts` dan pemanggilnya, `web/src/app/query-persist.ts`; tes di sampingnya.

**Interfaces, Produces:**

```ts
export interface RowRecorder { name: string; email: string; proof: string }
StagingRow.recorder?: RowRecorder | null;   // null = dibuat tanpa akun masuk
```

Keputusan:
- `useDraftRows` menerima akun saat ini dan mencap baris **saat dibuat**: `addInjected`, dan di `replace` hanya `clientId` baru yang barisnya belum punya kunci `recorder`. Tanpa akun masuk, dan entri pending lama = `null`. Baris yang termuat dari draft tidak pernah dicap. Bila `clientId` baris diganti karena disunting, `recorder` ikut tersalin.
- Draft peramban tidak pernah diisi; `parseDraftRows` untuk `localStorage`, `.qcsn`, dan `sendKeyOf` membuang `recorder`. `query-persist` membuang `me.recorder` di luar desktop.
- Baris dengan `recorder.email` berbeda dari akun sekarang: pemeriksaan BU di klien dilewati (server memutuskan), opsi stiker memakai `serials.rowStickerOptions`, kunci query memakai email, dan kartu/tabel menampilkan "Dicatat <nama>".
- Catat Baru dianggap ganda hanya bila `existing.buId === row.buId` (juga `modeProblem` untuk baris Country Lock). BU lain menampilkan lencana "Pindah dari BU <kode>" di tabel, kartu, dan ringkasan sebelum Simpan. Serial Rusak yang pindah BU tidak ditahan; laporan aktif tetap ditahan.
- `existingFailReportProblem` hanya memeriksa BU baris bila berbeda dari BU serial; baris lintas BU dikirim sebagai unit `new`.
- Linimasa: `asNew` = "Dicatat"; `restored` = "Dicatat lagi sesudah dihapus <waktu>"; `historyOnly` = "Dicatat di BU <kode>" dengan keterangan "Riwayat dari impor"; `savedBy` = "Disimpan oleh <nama>".

- [ ] **Step 1: Tes:**

```ts
test('A membuat baris, B masuk dan menyunting: recorder tetap A dan kiriman membawa bukti A')
test('baris lama tanpa recorder dan baris null disimpan B: kiriman tanpa recorder')          // Review Focus 1
test('localStorage, .qcsn, dan cache me di peramban tidak memuat bukti')
test('Catat Baru pada serial di BU lain: lencana "Pindah dari BU GDG", terkirim; BU sama ditahan')
test('Rusak di BU lain terkirim; laporan aktif ditahan')
test('Tidak lolos lintas BU dikirim sebagai kind new dengan buId baris')
test('bukti tidak ada di kunci query dan tidak ada di URL')
test('linimasa menampilkan keempat teks di atas')
```

- [ ] **Step 2:** Kerjakan. **Commit:** `feat(serial): pencatat per baris draft dan tanda pindah BU`

### Task 6b: Tempat penyimpanan draft (spek bagian 6)

**Files:** Modify `web/src/modules/serial/lib/{draft-store,leave-guard}.ts`, `components/record-page.tsx`, `routes/_app/serial/new.tsx`, `modules/auth/use-logout.ts`, `modules/countrylock/` seperlunya; Create `web/src/modules/serial/lib/draft-db.ts`; tes di sampingnya.

Keputusan:
- IndexedDB memakai basis data TERSENDIRI `qc-serial-draft` v1 (satu toko berkunci akun: `{ owner, rows, mode, savedAt }`), bukan `qc-device`: menaikkan versi `qc-device` membuat tab lama dan service worker gagal membuka antrean Serah Terima. Tidak pernah melempar; batas tunggu buka seperti `device-db.ts`.
- Memuat menjadi async: daftar baru tampil dan baru boleh menulis sesudah draft termuat, supaya draft tersimpan tidak tertimpa daftar kosong.
- Penulisan berurutan (yang lambat tidak menimpa yang lebih baru). Saat `pagehide`/dilepas dengan perubahan yang belum tersimpan, isi terakhir juga ditulis sinkron ke kunci `localStorage` lama; pemuatan berikutnya mengutamakan isi `localStorage` itu (selalu lebih baru), menyimpannya ke IndexedDB, lalu menghapusnya. Jalur yang sama memindahkan draft lama dan menjadi cadangan bila IndexedDB tidak tersedia.
- `useLogout` tidak lagi menghapus draft Catat Serial. Isi terakhir halaman yang dilepas karena keluar tetap tersimpan atas nama akun lama, dan navigasi keluar tetap tidak ditahan penjaga halaman. Draft Gudang tetap dihapus seperti sekarang.
- Desktop (`getBridge()` ada): rute `/serial/new` meminta runtime (`wantCountryLock`) dan memakai draft miliknya beserta antrean fotonya, dengan `frame` halaman tetap. Belum siap = keterangan memuat; draft rusak = pesan galatnya, tanpa menulis. Penjaga keluar halaman tidak menahan karena draft tidak hilang, kecuali penyimpanan gagal. Jangan membuat pemilik draft kedua, dan jangan menarik kode Country Lock ke bundel awal peramban.

- [ ] **Step 1: Tes:**

```ts
test('A keluar, B masuk melihat kosong, A masuk lagi melihat drafnya')
test('draft localStorage lama pindah ke IndexedDB dan baru dihapus sesudah tersimpan')
test('IndexedDB tidak tersedia: draft tetap tersimpan dan termuat')
test('menyunting lalu pagehide sebelum jeda simpan: suntingan ada saat dimuat ulang')
test('menulis sebelum draft termuat tidak menimpa draft tersimpan')
test('desktop: baris di /serial/new sama dengan draft Country Lock; localStorage dan IndexedDB tidak ditulis')
test('desktop: draft localStorage lama masuk ke draft bersama sekali, pencatatnya akun itu, serial ganda dilewati')
test('desktop: draft bersama penuh: baris yang tidak muat tetap di localStorage')
```

- [ ] **Step 2:** Kerjakan. **Commit:** `feat(serial): draft Catat Serial tetap ada sesudah keluar dan satu di aplikasi desktop`

### Task 7: Halaman impor

**Files:** Modify `web/src/modules/serial/components/import-page.tsx`, `lib/import-save.ts`, `queries.ts`; tes `import-page.test.tsx`, `import-save.test.ts`.

Keputusan:
- `serials.lookupMany` di halaman ini diganti `serials.importPreview` per 200 baris.
- Serial yang muncul beberapa kali dalam berkas dikirim dari tanggal terbaru, supaya stiker hanya dipotong sekali; baris lebih lamanya ditampilkan "hanya riwayat". Tanggal yang juga sama = dilewati.
- Ringkasan sebelum mulai: "N baru, N pindah BU, N diperbarui, N hanya masuk riwayat, N dilewati". `revive` dihitung baru, `recheck` dihitung diperbarui.
- Baris `choose`: satu pilihan untuk semua ("Tetap di BU sekarang" / "Pindah ke <BU impor>") dan `Select` per baris yang dapat menimpanya. Tidak ada pilihan bawaan; Mulai nonaktif dengan alasan "Pilih BU untuk N serial bertanggal sama". Mengganti BU impor atau berkas menghapus pilihan.
- Baris yang ditolak karena foto wajib, Form QC, atau jumlah nomor tetap ditolak seperti sekarang.

- [ ] **Step 1: Tes:** jumlah ringkasan tiap `outcome`; Mulai nonaktif sampai semua `choose` terpilih; pilihan massal lalu satu baris ditimpa menghasilkan `sameDate` yang benar; urutan kiriman terbaru lebih dulu; hasil `choose` yang muncul saat menyimpan tampil pada barisnya.
- [ ] **Step 2:** Kerjakan. **Commit:** `feat(serial): halaman impor memindahkan BU menurut tanggal`

### Task 8: Hasil inject susulan

**Files:** Modify `server/src/modules/serial/inject-update.ts`, `web/src/modules/countrylock/lib/inject-queue.ts`, `use-inject-sender.ts`, `use-draft-rows.ts`; tes di sampingnya.

**Interfaces, Produces:** isi antrean `{ inject: SerialInject; recorder?: string; rejectedAt?: string }`; `noteSavedInject(serial, inject, mayDiffer, recorder?)`; `markInjectRejected(serial, at, now): 'kept' | 'expired'`.

Keputusan: server memakai `actorFor(input.recorder, bu_id serial)`; serial terhapus tetap `NOT_FOUND`. Bentuk antrean lama (`SerialInject` langsung) tetap terbaca. Batas 7 hari dihitung dari `rejectedAt` pertama; hasil lebih baru untuk serial yang sama menghapus `rejectedAt`; galat jaringan, sesi, versi, dan server tidak mengisinya.

- [ ] **Step 1: Tes:** inject berumur 10 hari yang baru pertama ditolak disimpan; dibuang 7 hari sesudah penolakan pertama; hasil baru mengulang hitungan; antrean lama terbaca; B mengirim hasil baris A untuk serial di BU A dan pelakunya A; serial tidak pindah BU dan tidak hidup lagi.
- [ ] **Step 2:** Kerjakan. **Commit:** `feat(countrylock): hasil inject susulan memakai izin pencatat`

### Task 9: Dokumen

**Files:** spek lama yang disebut di "Keputusan lama yang berubah" (ubah butirnya, tulis 2027-01-01 dan persetujuan pemilik produk), `CLAUDE.md`, `docs/e2e-checklist*.md`, fragmen baru `server/changelog.d/20270101-serial-pencatat-catat-ulang.md` dan `desktop/changelog.d/20270101-serial-pencatat-catat-ulang.md`.

- [ ] **Step 1:** Perbarui. Di `CLAUDE.md`, tulis bahwa bukti pencatat bukan token sesi desktop, sehingga aturan "token tidak pernah sampai ke renderer" tetap berlaku untuk token sesi.
- [ ] **Step 2:** `bun run changelog validate server`, `bun run changelog validate desktop`, `bun run lint`, `bun run typecheck`. **Commit:** `docs(serial): selaraskan dokumen izin pencatat dan catat ulang`

## Urutan dan pemeriksaan akhir

Tugas 1 dulu. Sesudah itu server (2, 3, 4, 5, bagian server 8) dan web (6, 7, bagian web 8) dapat berjalan bersamaan karena berkasnya terpisah. Tugas 9 terakhir. Lalu satu review menyeluruh (kesesuaian spek dan `security-audit` atas perubahan ini), putaran perbaikan, dan review ulang diff perbaikan.

Dirilis dengan urutan server lebih dulu, baru tampilan desktop.
