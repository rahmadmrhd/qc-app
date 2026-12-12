# Country Lock desktop, fase 5b (langkah 4): penanda penuh, rotasi kredensial, gerbang inject — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tutup paket kerja fase 5b/5c (langkah 4 dari 4): penanda `qc-state` di router akhirnya DITULIS setelah penerapan penuh sukses (langkah 3), sandi admin router dirotasi otomatis saat admin menggantinya di bundel, dan inject device diblokir bila router diketahui belum sinkron dengan konfigurasi terbaru.

**Architecture:** Tiga bagian independen tapi saling terkait dalam satu langkah. Penanda penuh memperluas `apply-client.ts` (desktop) dengan `writeMarker`, dipanggil persis setelah `applyPlan` sukses total di `ipc.ts`. Rotasi kredensial menumpang pada siklus probe 60 detik yang sudah ada di `router-service.ts` (fase 5a): saat probe gagal `auth-failed`, coba sandi cache yang pernah terbukti bekerja, lalu terapkan sandi baru lewat REST `/user/set` dengan urutan anti-kunci-diri. Gerbang inject menambah fungsi murni `blocksInjectForSync` di `countrylock/src/inject-plan.ts`, dipasang di titik yang sama dengan pemblokir draft yang sudah ada (`injectBlocker` di `use-country-lock.ts` untuk mode Tunggal, `useMulti` untuk Multi).

**Tech Stack:** TypeScript, Bun test (`bun run --cwd desktop test`, `bun run --cwd countrylock test`, `bun run --cwd web test` — pola pengujian ikut masing-masing paket seperti langkah 1-3), Electron `safeStorage` (rotasi kredensial), REST RouterOS v7.

**Spec:** `docs/superpowers/specs/2026-12-10-country-lock-router-penanda-kredensial-gerbang-design.md` — plan ini berargumen dari spek itu; eksekutor membaca keduanya.

## Global Constraints

- G1/N1: penanda `qc-state` HANYA ditulis setelah `applyPlan` mengembalikan `remaining: []` (sukses TOTAL); perubahan sebagian (apa pun alasannya) TIDAK menulis penanda apa pun — keadaan lama (apa pun itu) tetap berlaku.
- Bentuk objek penanda TETAP `{v:1, bundle:number, routerHash:string, mode:string, at:string}` (`RouterMarker`, `countrylock/src/router/types.ts:35-41`) — jangan mengubah bentuknya; `writeMarker` HANYA menulis, tidak mengubah `parseMarker`/`markerState` yang sudah ada.
- K3 (sudah benar, jangan diutak-atik): `routerHash` yang dibaca dari bundel (`bundle.routerHash`, sama dengan yang dipakai `markerState` di `service.ts`) SUDAH mencakup `router.password` (di-hash dulu jadi `credentials` di server, `bundle-service.ts`). `writeMarker` HANYA memakai `routerHash` yang sudah dihitung bundel aktif — TIDAK menghitung ulang hash apa pun.
- Mode di penanda dibaca lewat SATU `GET /interface/bridge/port` (bukan 7 permintaan seperti langkah 2); tak ada bridge aktif yang cocok dengan `ClProfile.modes.*.interfaceBridge` = `mode: ''`, dan penulisan penanda TETAP BERLANJUT (gagal menentukan mode BUKAN alasan gagal menulis penanda).
- G2/N2: rotasi sandi OTOMATIS di latar, TANPA dialog persetujuan operator — beda dari langkah 3 yang wajib ditinjau manual.
- G3/A1 (urutan anti-kunci-diri, risiko paling serius di langkah ini): sandi LAMA di cache TIDAK PERNAH dibuang sebelum sandi BARU terbukti bekerja lewat verifikasi REST nyata. Urutan 6 langkah §5.2 spek WAJIB diikuti persis, termasuk langkah 5 yang genting (REST sukses tapi verifikasi gagal → cache TIDAK diubah, dilaporkan "perlu pengecekan manual", BUKAN "gagal" biasa).
- Trigger rotasi: numpang pada probe reguler yang gagal `auth-failed` (deteksi, TANPA permintaan REST tambahan) DAN `bundleChanged()` yang sudah ada di `router-service.ts` — TIDAK ADA polling terpisah.
- G4/A2: gerbang inject blok HANYA untuk `MarkerState` `out-of-sync`/`none`/`unreadable`; TIDAK PERNAH untuk `extra-unknown` (konsep itu tak pernah masuk `MarkerState` sama sekali — otomatis aman tanpa logika tambahan).
- G4 berlaku untuk KEDUA mode Tunggal dan Multi, dan DITAMBAHKAN ke pemeriksaan pre-inject yang sudah ada (bundel, jaringan, draft) — TIDAK menggantikannya.
- G5: kegagalan rotasi (termasuk kasus genting §5.2 langkah 5) harus TAMPIL di kartu status router yang sudah ada (`RouterStatus`/`RouterCard`), bukan disembunyikan diam-diam.
- `router-credential-store.ts` meniru POLA PERSIS `desktop/src/main/auth/token-store.ts`: `safeStorage` Electron disuntik lewat antarmuka tiruan, tanpa enkripsi = fitur nonaktif (bukan galat), sandi TIDAK PERNAH sampai ke renderer, log, atau pesan galat.
- Pesan blokir G4 persis: "Router belum sinkron dengan konfigurasi terbaru" + tombol/aksi "Buka sinkron router" yang membuka dialog langkah 3 (`RouterSyncDialog`, state `syncOpen` yang sudah ada di `country-lock-page.tsx`).

## Review Focus

- Apply SEBAGIAN (gagal di tengah, `remaining.length > 0`) tidak boleh menulis penanda apa pun — operator yang melihat penanda lama setelah apply gagal sebagian harus tetap melihat status `out-of-sync` yang jujur, bukan penanda baru yang mengklaim sukses. Diuji di Task 1.
- Kasus genting rotasi (REST `/user/set` sukses, tapi probe verifikasi dengan sandi baru GAGAL): cache TIDAK boleh berubah (sandi lama tetap yang "terbukti bekerja"), dan status yang dilaporkan harus beda dari kegagalan biasa ("perlu pengecekan manual", bukan "gagal") — karena level urgensinya beda (sandi lama sendiri belum tentu masih sah). Diuji di Task 3.
- Rotasi pada router yang sandi cache-nya TIDAK ADA sama sekali (pertama kali probe gagal `auth-failed` untuk identitas itu, cache kosong) harus berhenti dengan "kredensial tak dikenal" — BUKAN mencoba menebak sandi lain apa pun, dan BUKAN diperlakukan sama dengan kasus genting di atas. Diuji di Task 3.
- Menambahkan alasan blokir G4 ke `blockerOf`/`useMulti` tidak boleh mengubah urutan atau menyembunyikan alasan blokir yang SUDAH ADA (bundel sedang diunduh, jaringan tidak siap, draft rusak/penuh/loading) — operator yang sedang diblokir karena bundel belum selesai unduh harus tetap melihat alasan ITU, bukan alasan router yang kebetulan juga benar saat itu. Diuji di Task 4 lewat tes urutan prioritas.
- Mode di penanda saat ada port bridge aktif TAPI tidak satu pun cocok dengan `ClProfile.modes.*.interfaceBridge` manapun (bridge lain yang tak dikenal Country Lock, bukan sekadar "tidak ada port sama sekali") harus tetap `mode: ''`, bukan salah mencocokkan ke profil yang salah atau melempar. Diuji di Task 1.

---

### Task 1: Penanda penuh — `writeMarker` dan wiring setelah `applyPlan` sukses

**Files:**
- Modify: `desktop/src/main/router/apply-client.ts` (tambah `writeMarker`, `resolveActiveMode`, `findScriptByName`)
- Modify: `desktop/src/main/router/apply-client.test.ts` (tes `writeMarker`/`resolveActiveMode`)
- Modify: `desktop/src/main/ipc.ts` (tambah `routerSync.writeMarker` ke `IpcDeps`; panggil setelah `applyPlan` sukses total di handler `BRIDGE_CHANNELS.routerSyncBackupAndApply`, `desktop/src/main/ipc.ts:561-570`)
- Modify: `desktop/src/main/ipc.test.ts` (tes wiring: marker ditulis hanya saat `remaining: []`, tidak ditulis saat gagal sebagian)
- Modify: `desktop/src/main/index.ts` (suntik `routerSync.writeMarker` nyata, mengikuti pola `writeBackup`/`applyPlan` yang sudah ada di sana)

**Interfaces:**
- Konsumsi: `send`, `sendWrite`, `resolveCtx`, `isRecord`, `asRecord`, `asString` dan tipe `Ctx` (semua sudah ada, tak diekspor, dipakai langsung dalam file yang sama); `PATH_SCRIPT` dari `rest-client.ts` perlu diekspor (saat ini privat) agar `apply-client.ts` dapat memakainya — ikuti pola `COLLECTION_PATH` yang sudah mengimpor `PATH_ADDRESSES` dkk. dari `inventory-client.ts`; `MARKER_SCRIPT_NAME` dari `@countrylock/router`.
- Produksi: `writeMarker(options: ProbeRouterOptions, marker: { bundle: number; routerHash: string; mode: string }, now: () => string): Promise<{ ok: true } | { ok: false; outcome: Outcome }>` — dipakai Task implementer lain TIDAK ADA (tugas ini berdiri sendiri secara fungsional, hanya dikonsumsi `ipc.ts`). `resolveActiveMode(profiles: ClProfile[], activeBridge: string | null): string` — fungsi internal file ini, tak perlu diekspor kecuali tes memerlukannya langsung (ekspor bila tes Task 1 mengimpornya terpisah dari `writeMarker`).

- [ ] **Step 1: Ekspor `PATH_SCRIPT` dari `rest-client.ts`**

Ubah `const PATH_SCRIPT = '/rest/system/script';` (baris 38) menjadi `export const PATH_SCRIPT = ...` — pola yang sama dengan `PATH_BRIDGES`/`PATH_ADDRESSES` dkk. di `inventory-client.ts` yang sudah diimpor `apply-client.ts`.

- [ ] **Step 2: Tulis tes gagal untuk `resolveActiveMode`**

Di `apply-client.test.ts`, tambah:

```ts
describe('resolveActiveMode', () => {
  test('tak ada profil yang cocok dengan bridge aktif -> string kosong', () => {
    const profiles = [profileWith({ single: 'clbr-a', multi: 'clbr-a-multi' })];
    expect(resolveActiveMode(profiles, 'bridge-lain')).toBe('');
  });

  test('bridge aktif cocok dengan modes.single salah satu profil -> "single"', () => {
    const profiles = [profileWith({ single: 'clbr-a', multi: 'clbr-a-multi' })];
    expect(resolveActiveMode(profiles, 'clbr-a')).toBe('single');
  });

  test('bridge aktif cocok dengan modes.multi salah satu profil -> "multi"', () => {
    const profiles = [profileWith({ single: 'clbr-a', multi: 'clbr-a-multi' })];
    expect(resolveActiveMode(profiles, 'clbr-a-multi')).toBe('multi');
  });

  test('tak ada port bridge aktif sama sekali (null) -> string kosong', () => {
    const profiles = [profileWith({ single: 'clbr-a', multi: 'clbr-a-multi' })];
    expect(resolveActiveMode(profiles, null)).toBe('');
  });
});
```

Tulis helper `profileWith({ single, multi }): ClProfile` minimal di berkas tes itu (field lain `ClProfile` yang tak relevan diisi nilai valid apa adanya — lihat `shared/countrylock-bundle.ts:371-380` untuk bentuk lengkapnya).

- [ ] **Step 3: Jalankan tes, pastikan gagal (fungsi belum ada)**

Run: `bun run --cwd desktop test router/apply-client`
Expected: FAIL — `resolveActiveMode is not defined`

- [ ] **Step 4: Implementasikan `resolveActiveMode(profiles: ClProfile[], activeBridge: string | null): string` di `apply-client.ts`**

`activeBridge === null` atau tak ada satu pun `profile.modes.single.interfaceBridge`/`profile.modes.multi.interfaceBridge` yang `=== activeBridge` di seluruh `profiles` → `''`. Selain itu kembalikan `'single'` atau `'multi'` sesuai bridge mana yang cocok (profil pertama yang cocok menang bila ada tabrakan nama bridge antar profil — kasus tak biasa, tak perlu ditangani istimewa).

- [ ] **Step 5: Jalankan tes, pastikan lolos**

Run: `bun run --cwd desktop test router/apply-client`
Expected: PASS

- [ ] **Step 6: Tulis tes gagal untuk `writeMarker` — jalur sukses, tulis baru (belum ada `qc-state`)**

```ts
describe('writeMarker', () => {
  test('qc-state belum ada: PUT baru dengan name+source berisi JSON marker', async () => {
    const fetchImpl = fakeFetchSequence([
      { status: 200, json: [] }, // GET /rest/system/script -- daftar kosong
      { status: 201, json: {} }, // PUT /rest/system/script
    ]);
    const result = await writeMarker(
      { host: '10.0.0.1', username: 'admin', password: 'x', fetchImpl },
      { bundle: 7, routerHash: 'a'.repeat(64), mode: 'single' },
      () => '2026-12-12T00:00:00.000Z',
    );
    expect(result).toEqual({ ok: true });
    // Verifikasi badan PUT: { name: 'qc-state', source: JSON.stringify({v:1,bundle:7,routerHash:...,mode:'single',at:...}) }
  });

  test('qc-state sudah ada: PATCH .id dengan source baru', async () => { /* ... */ });

  test('GET daftar skrip gagal (unreachable) -> ok:false, outcome diteruskan', async () => { /* ... */ });

  test('PUT/PATCH gagal (status tak terduga) -> ok:false', async () => { /* ... */ });
});
```

Tulis `fakeFetchSequence` (atau pakai helper serupa yang sudah ada di berkas tes ini — periksa dulu apakah `apply-client.test.ts` sudah punya pola fetch palsu bertahap untuk `applyStep`'s multi-request flows seperti `writePool`; pakai itu bila ada, jangan duplikasi).

- [ ] **Step 7: Jalankan tes, pastikan gagal**

Run: `bun run --cwd desktop test router/apply-client`
Expected: FAIL — `writeMarker is not defined`

- [ ] **Step 8: Implementasikan `writeMarker` di `apply-client.ts`**

Pola PERSIS `findPoolByName`/`writePool`: `GET PATH_SCRIPT` (daftar penuh, saring di sini — bukan filter query, mengikuti komentar `readMarker` di `rest-client.ts` bahwa bentuk jawaban tak dipercaya), cari entri `name === MARKER_SCRIPT_NAME`. Tak ada → `PUT PATH_SCRIPT` dengan `{ name: MARKER_SCRIPT_NAME, source: JSON.stringify(marker) }` (marker lengkap `{v:1, bundle, routerHash, mode, at: now()}`). Ada → `PATCH` ke `.id`-nya dengan `{ source: JSON.stringify(marker) }` saja (nama tak berubah). Kegagalan di langkah mana pun (GET, atau PUT/PATCH) → `{ ok: false, outcome }` memakai pola `send`/`expectWriteSuccess`/`failUnexpectedStatus` yang sudah ada; TIDAK PERNAH melempar (bungkus `try/catch` seperti `applyStep`). Validasi `.id` hasil GET dengan `ID_PATTERN` yang sudah ada sebelum PATCH, sama seperti `writePool`.

- [ ] **Step 9: Jalankan tes, pastikan lolos**

Run: `bun run --cwd desktop test router/apply-client`
Expected: PASS

- [ ] **Step 10: Tulis tes untuk wiring `ipc.ts` — marker ditulis HANYA setelah sukses total**

Di `ipc.test.ts`, pada skenario yang sudah menguji `routerSyncBackupAndApply` sukses (`applyPlan` mengembalikan `remaining: []`), tambah assert bahwa `deps.routerSync.writeMarker` dipanggil tepat sekali dengan `{ bundle: cached.bundleNumber, routerHash: cached.routerHash, mode: <hasil resolveActiveMode> }`. Tambah skenario BARU: `applyPlan` mengembalikan `remaining` tidak kosong (gagal di tengah) → `writeMarker` TIDAK PERNAH dipanggil.

- [ ] **Step 11: Jalankan tes, pastikan skenario baru gagal (wiring belum ada)**

Run: `bun run --cwd desktop test ipc`
Expected: FAIL pada assert pemanggilan `writeMarker`

- [ ] **Step 12: Tambah `writeMarker` ke `IpcDeps.routerSync` dan panggil setelah `applyPlan` sukses total**

Di `ipc.ts`: tambah `writeMarker(options: ProbeRouterOptions, marker: { bundle: number; routerHash: string; mode: string }, now: () => string): Promise<{ ok: true } | { ok: false; outcome: Outcome }>;` ke tipe `routerSync` (baris 130-145). Di handler `routerSyncBackupAndApply` (baris 561-570), SETELAH `const result = await deps.routerSync.applyPlan(...)` dan SEBELUM `return { ...result, backupPath: path };`: bila `result.remaining.length === 0` (sukses total — konsisten dengan G1/N1): ambil `current.settings.profiles` (TIPE `ClProfile[]`; `current` SUDAH ADA di scope handler ini sejak pengecekan nomor bundel di baris 530-533 — JANGAN memanggil `deps.bundles.peek()` lagi, `current` sudah dijamin sama dengan bundel yang dipakai menghitung `steps`, pola yang sama dengan `routerSyncOptions()` di baris 438-444 yang membaca `loaded.settings.profiles`), panggil mode-detection (satu `GET` ringan ke jalur yang sama dengan `resolveActiveMode` butuhkan: `GET /interface/bridge/port` lewat helper REST yang sudah ada di `apply-client.ts`/`rest-client.ts`, lalu `resolveActiveMode(current.settings.profiles, <bridge aktif atau null>)`), lalu `await deps.routerSync.writeMarker({ host: cached.host, username: cached.username, password: cached.password }, { bundle: cached.bundleNumber, routerHash: cached.routerHash, mode }, () => new Date().toISOString())`. Kegagalan `writeMarker` TIDAK boleh menggagalkan respons `routerSyncBackupAndApply` ke renderer (apply itu sendiri sudah sukses; penanda hanyalah pencatatan tambahan) — tangkap dan catat saja (log), jangan `throw`.

- [ ] **Step 13: Jalankan tes, pastikan lolos**

Run: `bun run --cwd desktop test ipc`
Expected: PASS

- [ ] **Step 14: Wiring nyata di `index.ts`**

Tambah implementasi `writeMarker` nyata ke objek `routerSync` yang disuntikkan ke `registerIpc` di `desktop/src/main/index.ts`, mengikuti pola `writeBackup`/`applyPlan` yang sudah ada di sana (baca berkas itu untuk menyamai gaya injeksi dependensi persis).

- [ ] **Step 15: Commit**

```bash
git add desktop/src/main/router/apply-client.ts desktop/src/main/router/apply-client.test.ts desktop/src/main/router/rest-client.ts desktop/src/main/ipc.ts desktop/src/main/ipc.test.ts desktop/src/main/index.ts
git commit -m "feat(countrylock): tulis penanda qc-state setelah penerapan router jump sukses total

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

### Task 2: Penyimpanan kredensial router lokal (`router-credential-store.ts`)

**Files:**
- Create: `desktop/src/main/router/router-credential-store.ts`
- Create: `desktop/src/main/router/router-credential-store.test.ts`

**Interfaces:**
- Konsumsi: pola `desktop/src/main/auth/token-store.ts` (dibaca sebagai referensi, TIDAK diimpor — modul berbeda, kredensial berbeda).
- Produksi (dipakai Task 3): `createRouterCredentialStore(file: string, crypto: RouterCredentialCrypto | null): RouterCredentialStore` dengan `interface RouterCredentialStore { get(identity: string): { password: string; at: string } | null; set(identity: string, value: { password: string; at: string }): void; }`. `interface RouterCredentialCrypto { encrypt(plain: string): Buffer; decrypt(data: Buffer): string; }` (sama bentuk dengan `TokenCrypto`, tiruan terpisah agar Task 2 tidak bergantung pada modul `auth/`).

- [ ] **Step 1: Tulis tes gagal — tanpa crypto (enkripsi tak tersedia) = fitur nonaktif, bukan galat**

```ts
test('tanpa crypto: set() tidak melempar, get() setelahnya tetap mengembalikan nilai dari memori', () => {
  const store = createRouterCredentialStore(filePath, null);
  store.set('10.0.0.1', { password: 'rahasia', at: '2026-12-12T00:00:00.000Z' });
  expect(store.get('10.0.0.1')).toEqual({ password: 'rahasia', at: '2026-12-12T00:00:00.000Z' });
  expect(existsSync(filePath)).toBe(false); // tak pernah menulis disk tanpa crypto
});

test('identitas tak dikenal -> null', () => {
  const store = createRouterCredentialStore(filePath, null);
  expect(store.get('tak-ada')).toBeNull();
});
```

- [ ] **Step 2: Jalankan tes, pastikan gagal**

Run: `bun run --cwd desktop test router/router-credential-store`
Expected: FAIL — modul belum ada

- [ ] **Step 3: Implementasikan `createRouterCredentialStore` (tanpa crypto saja dulu)**

Peta `Record<string, { password: string; at: string }>` di memori; `set`/`get` sederhana. Belum menyentuh disk sama sekali bila `crypto === null`.

- [ ] **Step 4: Jalankan tes, pastikan lolos**

Run: `bun run --cwd desktop test router/router-credential-store`
Expected: PASS

- [ ] **Step 5: Tulis tes gagal — dengan crypto (persist ke disk, baca ulang lewat instance baru)**

```ts
test('dengan crypto: tulisan terenkripsi, dibaca ulang oleh instance baru', () => {
  const crypto = fakeCrypto(); // encrypt/decrypt roundtrip sederhana, lihat token-store.test.ts untuk polanya
  const store1 = createRouterCredentialStore(filePath, crypto);
  store1.set('10.0.0.1', { password: 'rahasia', at: '2026-12-12T00:00:00.000Z' });
  const store2 = createRouterCredentialStore(filePath, crypto);
  expect(store2.get('10.0.0.1')).toEqual({ password: 'rahasia', at: '2026-12-12T00:00:00.000Z' });
});

test('berkas rusak/tak dapat didekripsi -> dianggap kosong, tidak melempar', () => {
  writeFileSync(filePath, 'bukan json yang sah');
  const store = createRouterCredentialStore(filePath, fakeCrypto());
  expect(store.get('10.0.0.1')).toBeNull();
});

test('beberapa identitas tersimpan berdampingan tanpa saling menimpa', () => {
  const crypto = fakeCrypto();
  const store = createRouterCredentialStore(filePath, crypto);
  store.set('10.0.0.1', { password: 'a', at: 't1' });
  store.set('10.0.0.2', { password: 'b', at: 't2' });
  expect(store.get('10.0.0.1')?.password).toBe('a');
  expect(store.get('10.0.0.2')?.password).toBe('b');
});
```

- [ ] **Step 6: Jalankan tes, pastikan gagal**

Run: `bun run --cwd desktop test router/router-credential-store`
Expected: FAIL — persist belum diimplementasikan

- [ ] **Step 7: Implementasikan persist (mirip `token-store.ts` persis)**

Baca berkas sekali saat `createRouterCredentialStore` dipanggil (dekripsi, parse JSON jadi peta identitas→`{password,at}`; gagal apa pun → peta kosong). `set` menulis SELURUH peta (bukan satu entri) terenkripsi ke berkas lewat tulis-ke-temp-lalu-rename (atomik), persis `token-store.ts` baris 84-92. `mkdirSync(dirname(file), {recursive:true})` sebelum menulis.

- [ ] **Step 8: Jalankan tes, pastikan lolos**

Run: `bun run --cwd desktop test router/router-credential-store`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add desktop/src/main/router/router-credential-store.ts desktop/src/main/router/router-credential-store.test.ts
git commit -m "feat(countrylock): penyimpanan lokal sandi router terenkripsi, pola token-store

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

### Task 3: Rotasi kredensial (`credential-rotation.ts`) dan wiring ke siklus probe

**Files:**
- Create: `desktop/src/main/router/credential-rotation.ts`
- Create: `desktop/src/main/router/credential-rotation.test.ts`
- Modify: `desktop/src/main/router/service.ts` (hook rotasi pada probe `auth-failed` dan pada `bundleChanged()`; laporkan status rotasi ke `RouterStatus`)
- Modify: `desktop/src/main/router/service.test.ts`
- Modify: `countrylock/src/router/types.ts` (tambah field status rotasi ke `RouterStatus.router`, lihat Step 9)
- Modify: `desktop/src/main/index.ts` (instansiasi `createRouterCredentialStore` nyata + suntik ke `createRouterService`)

**Interfaces:**
- Konsumsi: `RouterCredentialStore` (Task 2); `send`/`sendWrite`/`resolveCtx` dkk. dari `apply-client.ts` (TIDAK diekspor ulang — tulis `/user/set` di sini sendiri dengan pola yang sama: `resolveCtx`-serupa inline, atau impor fungsi yang diekspor bila cukup; periksa dulu apakah pola di `apply-client.ts` layak diekspor untuk dipakai ulang di sini sebelum menduplikasi).
- Produksi (dipakai `service.ts`): `type RotationOutcome = 'rotated' | 'unchanged' | 'unknown-credentials' | 'rotation-failed' | 'unverified'`. `attemptCredentialRotation(options: { host: string; username: string; activePassword: string; routerIdentity: string; fetchImpl?: typeof fetch }, store: RouterCredentialStore, probe: typeof probeRouter): Promise<RotationOutcome>`.

- [ ] **Step 1: Tulis tes gagal — langkah 1 (probe sandi bundel aktif sukses) = tanpa rotasi, cache diperbarui bila beda**

```ts
test('probe sandi bundel aktif sukses: cache diperbarui ke sandi itu, outcome "unchanged"', async () => {
  const store = createRouterCredentialStore(filePath, null);
  store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
  const probe = fakeProbeAlwaysOk(); // probeRouter palsu: ok untuk password apa pun kecuali yang ditandai salah
  const outcome = await attemptCredentialRotation(
    { host: '10.0.0.1', activePassword: 'sandi-baru', routerIdentity: '10.0.0.1' },
    store,
    probe,
  );
  expect(outcome).toBe('unchanged');
  expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-baru', at: expect.any(String) });
});
```

- [ ] **Step 2: Jalankan tes, pastikan gagal**

Run: `bun run --cwd desktop test router/credential-rotation`
Expected: FAIL — modul belum ada

- [ ] **Step 3: Implementasikan langkah 1 saja (`attemptCredentialRotation` minimal)**

Panggil `probe({ host: options.host, username: options.username, password: options.activePassword })`. Sukses (`result.ok === true`) → `store.set(routerIdentity, { password: activePassword, at: now() })` (bila beda dari yang tersimpan) → `return 'unchanged'`.

- [ ] **Step 4: Jalankan tes, pastikan lolos**

Run: `bun run --cwd desktop test router/credential-rotation`
Expected: PASS

- [ ] **Step 5: Tulis tes gagal — langkah 2 (auth-failed, cache tak punya sandi lama untuk identitas ini)**

```ts
test('auth-failed dan cache kosong untuk identitas ini: outcome "unknown-credentials", tak ada percobaan lain', async () => {
  const store = createRouterCredentialStore(filePath, null); // kosong
  const probe = fakeProbeAuthFailedAlways();
  const outcome = await attemptCredentialRotation(
    { host: '10.0.0.1', username: 'admin', activePassword: 'sandi-baru', routerIdentity: '10.0.0.1' },
    store,
    probe,
  );
  expect(outcome).toBe('unknown-credentials');
  expect(probe).toHaveBeenCalledTimes(1); // hanya probe sandi bundel aktif, TIDAK mencoba sandi lain
});
```

- [ ] **Step 6: Jalankan tes, pastikan gagal, lalu implementasikan langkah 2**

Run: `bun run --cwd desktop test router/credential-rotation` → FAIL. Tambahkan: `result.outcome === 'auth-failed'` DAN `store.get(routerIdentity) === null` → `return 'unknown-credentials'` TANPA probe lain. Jalankan lagi → PASS.

- [ ] **Step 7: Tulis tes gagal — langkah 3-4 (sandi cache berhasil probe, tapi REST `/user/set` gagal)**

```ts
test('sandi cache berhasil probe, tapi /user/set gagal: outcome "rotation-failed", cache TIDAK berubah', async () => {
  const store = createRouterCredentialStore(filePath, null);
  store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
  const probe = fakeProbeOkForPassword('sandi-lama'); // auth-failed untuk 'sandi-baru', ok untuk 'sandi-lama'
  const fetchImpl = fakeFetchUserSetFails();
  const outcome = await attemptCredentialRotation(
    { host: '10.0.0.1', username: 'admin', activePassword: 'sandi-baru', routerIdentity: '10.0.0.1', fetchImpl },
    store,
    probe,
  );
  expect(outcome).toBe('rotation-failed');
  expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-lama', at: 't0' }); // TIDAK BERUBAH
});
```

- [ ] **Step 8: Jalankan tes, pastikan gagal, lalu implementasikan langkah 3-4**

Run: `bun run --cwd desktop test router/credential-rotation` → FAIL. Tambahkan: setelah `unknown-credentials` tidak terjadi, coba probe dengan sandi CACHE. Sukses → kirim SATU `PATCH`/`PUT` (periksa dokumentasi RouterOS REST `/rest/user` — **[Catatan implementer, sama dengan §9 spek]**: bentuk persis `/user/set` RouterOS 7.22 belum diverifikasi di router nyata; pakai pola REST yang sama dengan `sendRouterRequest`/`apply-client.ts` — path kemungkinan `/rest/user/<.id-admin>` dengan `PATCH {password: activePassword}`, perlu `GET /rest/user` dulu untuk menemukan `.id` user `username` yang sedang dipakai, mirip `findPoolByName`) memakai sandi CACHE sebagai autentikasi. Gagal (status tak 2xx atau transport gagal) → `return 'rotation-failed'` TANPA mengubah cache. Jalankan lagi → PASS.

- [ ] **Step 9: Tulis tes gagal — langkah 5 genting (REST sukses, verifikasi gagal) DAN langkah 6 (sukses penuh)**

```ts
test('REST /user/set sukses, verifikasi dengan sandi baru GAGAL: outcome "unverified", cache TIDAK berubah', async () => {
  const store = createRouterCredentialStore(filePath, null);
  store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
  const probe = fakeProbeOkForPassword('sandi-lama'); // sandi-baru TETAP auth-failed walau REST melapor sukses
  const fetchImpl = fakeFetchUserSetSucceeds();
  const outcome = await attemptCredentialRotation(
    { host: '10.0.0.1', username: 'admin', activePassword: 'sandi-baru', routerIdentity: '10.0.0.1', fetchImpl },
    store,
    probe,
  );
  expect(outcome).toBe('unverified');
  expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-lama', at: 't0' }); // TIDAK BERUBAH -- beda dari 'rotation-failed' tapi cache tetap sama
});

test('REST /user/set sukses DAN verifikasi dengan sandi baru sukses: outcome "rotated", cache diperbarui ke sandi baru', async () => {
  const store = createRouterCredentialStore(filePath, null);
  store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
  const probe = fakeProbeOkForPassword('sandi-lama', 'sandi-baru'); // keduanya ok (simulasi: sandi sudah berganti)
  const fetchImpl = fakeFetchUserSetSucceeds();
  const outcome = await attemptCredentialRotation(
    { host: '10.0.0.1', username: 'admin', activePassword: 'sandi-baru', routerIdentity: '10.0.0.1', fetchImpl },
    store,
    probe,
  );
  expect(outcome).toBe('rotated');
  expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-baru', at: expect.any(String) });
});
```

- [ ] **Step 10: Jalankan tes, pastikan gagal, lalu implementasikan langkah 5-6**

Run: `bun run --cwd desktop test router/credential-rotation` → FAIL. Tambahkan: setelah REST `/user/set` sukses, probe SEKETIKA dengan sandi BUNDEL AKTIF. Gagal → `return 'unverified'` TANPA mengubah cache (beda eksplisit dari `rotation-failed`: keduanya tidak mengubah cache, tapi mewakili urgensi yang beda — pastikan nilai enum berbeda terjaga, jangan digabung). Sukses → `store.set(routerIdentity, { password: activePassword, at: now() })` → `return 'rotated'`. Jalankan lagi → PASS.

- [ ] **Step 11: Jalankan SELURUH tes `credential-rotation.test.ts` sekali lagi untuk memastikan tak ada regresi antar langkah**

Run: `bun run --cwd desktop test router/credential-rotation`
Expected: PASS (semua kasus §5.2 langkah 1-6)

- [ ] **Step 12: Wiring ke `service.ts` — trigger pada probe `auth-failed` dan `bundleChanged()`**

Tambah dependensi baru ke `RouterServiceDeps` (lihat `service.ts:19-40`): `credentialStore: RouterCredentialStore` dan `rotateCredential: typeof attemptCredentialRotation` (disuntik agar tes dapat memalsukannya, pola yang sama dengan `deps.probe`/`deps.listen`). Di `runCheck` (`service.ts:257-341`), SETELAH `result = await deps.probe(...)` mengembalikan `{ok:false, outcome:'auth-failed'}` DAN sebelum menyimpan `probe = result` sebagai hasil akhir: panggil `deps.rotateCredential(...)` dengan `activePassword: bundle.password`, `routerIdentity: bundle.routerIp` (lihat Review Focus Task 4 — keputusan plan ini: kunci identitas kredensial adalah `bundle.routerIp`, BUKAN `routerHash` yang dipakai `writeBackup`/`routerIdentity` di `ipc.ts:555` — `routerHash` berubah setiap bundel berubah APA PUN isinya, termasuk justru saat sandi berganti, sehingga memakainya sebagai kunci akan membuat cache tak pernah ditemukan lagi persis saat dibutuhkan; `routerIp` stabil selama router tak dipindah/dialamati ulang). Simpan hasil rotasi (`RotationOutcome`) di variabel modul/closure baru (`lastRotation: RotationOutcome | null`) untuk dibaca `status()`. Di fungsi `bundleChanged` (alias `inputChanged`, `service.ts:343-356`): tak perlu memicu rotasi SEGERA di sini (G2/N2: rotasi numpang pada probe reguler yang memang sudah dipicu ulang oleh `inputChanged` lewat `runCheck`) — cukup pastikan `lastRotation` di-reset ke `null` saat masukan berganti (hasil rotasi milik bundel lama tak boleh terus ditampilkan untuk bundel baru).

- [ ] **Step 13: Tambah `lastRotation` ke `RouterStatus.router` (G5)**

Di `countrylock/src/router/types.ts`, tambah field OPSIONAL ke `RouterStatus.router` (baris 71-80): `rotation?: RotationOutcome` (hanya terisi bila rotasi pernah dicoba untuk pemeriksaan ini; `undefined` = belum/tidak relevan). Di `service.ts`'s `status()` (baris 124-173), sertakan `rotation: lastRotation ?? undefined` ke objek `router` yang dikembalikan.

- [ ] **Step 14: Tulis tes untuk wiring `service.ts`**

Di `service.test.ts`: skenario probe gagal `auth-failed`, `deps.rotateCredential` dipanggil dengan `routerIdentity` = `bundle.routerIp` (bukan `routerHash`); skenario `status().router.rotation` mencerminkan hasil terakhir rotasi; skenario `bundleChanged()` mereset `rotation` ke `undefined` sebelum pemeriksaan baru selesai.

- [ ] **Step 15: Jalankan tes, pastikan gagal lalu lolos setelah wiring Step 12-13 benar**

Run: `bun run --cwd desktop test router/service`
Expected: FAIL dulu (sebelum wiring lengkap), PASS sesudahnya

- [ ] **Step 16: Wiring nyata di `index.ts`**

Instansiasi `createRouterCredentialStore` nyata (berkas di `userDataDir`, `safeStorage` Electron sungguhan — pola PERSIS bagaimana `auth/token-store.ts` diinstansiasi di `index.ts` untuk token Bearer) dan suntik ke `createRouterService` sebagai `credentialStore`+`rotateCredential: attemptCredentialRotation`.

- [ ] **Step 17: Tampilkan `router.rotation` di kartu status router (web)**

Cari komponen `RouterCard` (status router di web, dirujuk komentar `country-lock-page.tsx` baris ~158-160) dan tambah baris pesan bila `router.rotation === 'rotation-failed'` ("Rotasi sandi gagal, akan dicoba lagi") atau `'unverified'` ("Rotasi sandi perlu pengecekan manual") — dua pesan BERBEDA, konsisten dengan G5 dan langkah 5 §5.2 yang membedakan urgensinya. `'rotated'`/`'unchanged'`/`undefined` tidak perlu pesan (keadaan normal).

- [ ] **Step 18: Commit**

```bash
git add desktop/src/main/router/credential-rotation.ts desktop/src/main/router/credential-rotation.test.ts desktop/src/main/router/service.ts desktop/src/main/router/service.test.ts countrylock/src/router/types.ts desktop/src/main/index.ts web/src/modules/countrylock/components/*.tsx
git commit -m "feat(countrylock): rotasi sandi router otomatis di latar, urutan anti-kunci-diri

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

### Task 4: Gerbang inject (`blocksInjectForSync`) — mode Tunggal dan Multi

**Files:**
- Modify: `countrylock/src/inject-plan.ts` (tambah `blocksInjectForSync`)
- Modify: `countrylock/src/inject-plan.test.ts`
- Modify: `web/src/modules/countrylock/use-country-lock.ts` (perluas `blockerOf`/`useCountryLock` dengan parameter status router)
- Modify: `web/src/modules/countrylock/use-country-lock.test.tsx`
- Modify: `web/src/modules/countrylock/use-multi.ts` (perluas `useMulti` dengan parameter alasan blokir tambahan)
- Modify: `web/src/modules/countrylock/use-multi.test.tsx`
- Modify: `web/src/modules/countrylock/components/country-lock-page.tsx` (alirkan `router.status` ke kedua hook; tombol "Buka sinkron router")
- Modify: `web/src/modules/countrylock/components/country-lock-page.test.tsx`

**Interfaces:**
- Konsumsi: `MarkerState` dari `@countrylock/router` (sudah ada, Task 1-3 tidak mengubahnya); `router.status` dari `useRouter(bridge)` yang sudah dipanggil di `country-lock-page.tsx:138` (`RouterStatus | null`).
- Produksi: `blocksInjectForSync(marker: MarkerState): boolean` (murni, `countrylock/src/inject-plan.ts`) — dipakai `use-country-lock.ts` dan `use-multi.ts`.

- [ ] **Step 1: Tulis tes gagal untuk `blocksInjectForSync`**

```ts
describe('blocksInjectForSync', () => {
  test.each<[MarkerState, boolean]>([
    ['in-sync', false],
    ['out-of-sync', true],
    ['none', true],
    ['unreadable', true],
  ])('%s -> %s', (marker, expected) => {
    expect(blocksInjectForSync(marker)).toBe(expected);
  });
});
```

- [ ] **Step 2: Jalankan tes, pastikan gagal**

Run: `bun run --cwd countrylock test inject-plan`
Expected: FAIL — `blocksInjectForSync is not defined`

- [ ] **Step 3: Implementasikan `blocksInjectForSync` di `inject-plan.ts`**

Persis spek §5.3: `return marker === 'out-of-sync' || marker === 'none' || marker === 'unreadable';`. Impor `MarkerState` dari `'./router/types'` (lihat bagaimana `countrylock/src/router/` lainnya diimpor di berkas sejenis).

- [ ] **Step 4: Jalankan tes, pastikan lolos**

Run: `bun run --cwd countrylock test inject-plan`
Expected: PASS

- [ ] **Step 5: Tulis tes gagal untuk `blockerOf` yang diperluas — urutan prioritas TIDAK berubah**

Di `use-country-lock.test.tsx` (atau berkas tes yang memuat tes `blockerOf` yang sudah ada — periksa nama persisnya):

```ts
test('router out-of-sync TIDAK menimpa alasan bundel yang sedang diunduh (bundel tetap menang)', () => {
  const reason = blockerOf(draftOk, { kind: 'downloading' } /* BundleStatus apa pun yang bundleBlockerOf anggap blokir */, null, routerStatusWith('out-of-sync'));
  expect(reason).toBe(bundleBlockerOf({ kind: 'downloading' } /* nilai yang sama */));
});

test('bundel dan jaringan siap, draft ok, router out-of-sync -> pesan G4', () => {
  const reason = blockerOf(draftOk, bundleStatusReady, null, routerStatusWith('out-of-sync'));
  expect(reason).toBe('Router belum sinkron dengan konfigurasi terbaru');
});

test('router in-sync -> tidak diblokir karenanya (hasil akhir mengikuti draft seperti sebelumnya)', () => {
  const reason = blockerOf(draftOk, bundleStatusReady, null, routerStatusWith('in-sync'));
  expect(reason).toBeNull();
});

test('router belum diketahui (null, mis. belum ada bundel sama sekali) -> tidak diblokir karena router', () => {
  const reason = blockerOf(draftOk, bundleStatusReady, null, null);
  expect(reason).toBeNull();
});
```

Tulis helper `routerStatusWith(marker: MarkerState): RouterStatus` minimal (field lain `RouterStatus`/`RouterStatus.router` diisi nilai valid, lihat `countrylock/src/router/types.ts:71-86`).

- [ ] **Step 6: Jalankan tes, pastikan gagal**

Run: `bun run --cwd web test use-country-lock`
Expected: FAIL — `blockerOf` belum menerima parameter ke-4 / tanda tangan tak cocok

- [ ] **Step 7: Perluas `blockerOf` dan `useCountryLock` di `use-country-lock.ts`**

Ubah tanda tangan (`use-country-lock.ts:183-189`) jadi `blockerOf(draft: DraftRows, bundleStatus: BundleStatus | null, networkStatus: NetworkStatus | null = null, routerStatus: RouterStatus | null = null): string | null`, badan jadi `bundleBlockerOf(bundleStatus) ?? networkStatus?.held ?? (routerStatus?.router && blocksInjectForSync(routerStatus.router.marker) ? 'Router belum sinkron dengan konfigurasi terbaru' : null) ?? draftBlockerOf(draft)`. **Catatan urutan (keputusan plan ini, bukan spek eksplisit)**: diletakkan SETELAH jaringan dan SEBELUM draft — router-sync adalah kesiapan infrastruktur seperti jaringan, draft adalah integritas data lokal; urutan relatif keduanya tak berpengaruh fungsional (satu alasan ditampilkan, operator tetap diblokir terlepas urutannya) tapi menjaga pengelompokan logis komentar docstring yang sudah ada. Perbarui `useCountryLock(bridge, draft, networkStatus, routerStatus: RouterStatus | null = null)` (baris 208-212) untuk menerima dan meneruskan parameter baru ke `blockerOf` di baris 240. Impor `blocksInjectForSync` dan `RouterStatus`.

- [ ] **Step 8: Jalankan tes, pastikan lolos**

Run: `bun run --cwd web test use-country-lock`
Expected: PASS

- [ ] **Step 9: Tulis tes gagal untuk `useMulti` yang diperluas**

Di `use-multi.test.tsx`:

```ts
test('alasan tambahan (router out-of-sync) didorong lewat setBlocked bersama alasan draft', async () => {
  const bridge = fakeBridgeTrackingSetBlocked();
  renderHook(() => useMulti(bridge, draftOk, 'Router belum sinkron dengan konfigurasi terbaru'));
  await waitFor(() => expect(bridge.multi.setBlocked).toHaveBeenCalledWith('Router belum sinkron dengan konfigurasi terbaru'));
});

test('tanpa alasan tambahan: hanya alasan draft yang didorong, perilaku lama tak berubah', async () => {
  const bridge = fakeBridgeTrackingSetBlocked();
  renderHook(() => useMulti(bridge, draftWithBlocker /* draftBlockerOf mengembalikan sesuatu */));
  await waitFor(() => expect(bridge.multi.setBlocked).toHaveBeenCalledWith(draftBlockerOf(draftWithBlocker)));
});
```

- [ ] **Step 10: Jalankan tes, pastikan gagal**

Run: `bun run --cwd web test use-multi`
Expected: FAIL — `useMulti` belum menerima parameter ke-3

- [ ] **Step 11: Perluas `useMulti` di `use-multi.ts`**

Ubah tanda tangan (`use-multi.ts:73`) jadi `useMulti(bridge: QcBridge, draft: DraftRows, extraBlocker: string | null = null): UseMulti`. Ubah `const blocker = draftBlockerOf(draft);` (baris 116) jadi `const blocker = extraBlocker ?? draftBlockerOf(draft);` — alasan tambahan (router-sync) menang atas draft, konsisten dengan urutan yang sama dipakai `blockerOf` di Task ini Step 7 (jaringan/router-sync mendahului draft).

- [ ] **Step 12: Jalankan tes, pastikan lolos**

Run: `bun run --cwd web test use-multi`
Expected: PASS

- [ ] **Step 13: Alirkan `router.status` ke kedua hook dan tambah tombol "Buka sinkron router" di `country-lock-page.tsx`**

Hitung SATU nilai `routerSyncBlocker` di level halaman: `router.status?.router && blocksInjectForSync(router.status.router.marker) ? 'Router belum sinkron dengan konfigurasi terbaru' : null` (fungsi murni yang SAMA dipakai dua kali agar pesan identik di kedua mode — jangan menduplikasi logikanya terpisah di `use-country-lock.ts` secara internal DAN di sini: pertimbangkan apakah `blockerOf`'s internal check di Step 7 sudah cukup untuk mode Tunggal, dan di sini HANYA perlu menghitung versi yang dikirim ke `useMulti`, supaya tak ada DUA sumber kebenaran untuk pesan yang sama — bila keduanya butuh nilai yang sama, ekspor satu helper murni dari `use-country-lock.ts`, mis. `routerSyncBlockerOf(routerStatus)`, dan pakai di keduanya). Ubah panggilan `useCountryLock(bridge, draft, network.status)` (baris 155) jadi `useCountryLock(bridge, draft, network.status, router.status)`. Ubah panggilan `useMulti(bridge, draft)` (baris 163) jadi `useMulti(bridge, draft, routerSyncBlockerOf(router.status))`. Tambah tombol/aksi "Buka sinkron router" yang muncul SETIAP kali `injectBlocker` (hasil `useCountryLock`) sama dengan teks G4 — `onClick={() => setSyncOpen(true)}` (state `syncOpen` sudah ada, baris 161).

- [ ] **Step 14: Tulis tes untuk wiring halaman**

Di `country-lock-page.test.tsx`: router `out-of-sync` → tombol Inject (mode Tunggal) dinonaktifkan dengan teks blokir G4 terlihat, DAN tombol "Buka sinkron router" terlihat serta mengklik membuka `RouterSyncDialog` (periksa state `syncOpen` berubah / dialog muncul di DOM tes). Mode Multi dengan router `out-of-sync` dan draft kosong (tanpa blokir draft) → bar status Multi menampilkan pesan G4 yang SAMA (bukan pesan berbeda).

- [ ] **Step 15: Jalankan tes, pastikan gagal lalu lolos**

Run: `bun run --cwd web test country-lock-page`
Expected: FAIL dulu (wiring belum lengkap), PASS sesudah Step 13 benar

- [ ] **Step 16: Jalankan SELURUH test suite ketiga paket sekali lagi (countrylock, desktop, web) untuk memastikan tak ada regresi lintas-task**

Run: `bun run --cwd countrylock test && bun run --cwd desktop test && bun run --cwd web test`
Expected: PASS semuanya

- [ ] **Step 17: Commit**

```bash
git add countrylock/src/inject-plan.ts countrylock/src/inject-plan.test.ts web/src/modules/countrylock/use-country-lock.ts web/src/modules/countrylock/use-country-lock.test.tsx web/src/modules/countrylock/use-multi.ts web/src/modules/countrylock/use-multi.test.tsx web/src/modules/countrylock/components/country-lock-page.tsx web/src/modules/countrylock/components/country-lock-page.test.tsx
git commit -m "feat(countrylock): blokir inject (tunggal dan Multi) saat router belum sinkron

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Setelah seluruh task

- [ ] **`bun run check` di akar** (typecheck + Biome + seluruh test server/web/desktop/countrylock; butuh tunnel `bun run db:tunnel` hidup) sebelum menganggap plan ini selesai dan masuk ke review akhir whole-branch — persis seperti CLAUDE.md mewajibkan sebelum commit/PR apa pun.
- [ ] **Fragmen changelog** (CLAUDE.md, aturan changelog): periksa `bun run changelog validate desktop` dan `bun run changelog validate server` (modul `countrylock/` murni dihitung KEDUA komponen menurut `REQUIRED_PREFIXES` — periksa `scripts/changelog-check.ts` bila ragu); tambah fragmen baru di komponen yang memang berubah, format `tipe(area): ringkasan`, mis. `feat(countrylock): tulis penanda qc-state, rotasi sandi otomatis, dan blokir inject saat router belum sinkron`.
- [ ] **Perbarui CLAUDE.md** (§7 spek, "Dampak pada dokumen lain"): tambah rujukan langkah 4 ke bagian "Login Bearer desktop" (pola `safeStorage` kini dipakai DUA tempat: token Bearer dan sandi router) dan ke bagian bundel Country Lock yang sudah ada (penanda kini DITULIS, bukan hanya dibaca; rotasi kredensial; gerbang inject) — baru dilakukan SETELAH kode nyata ada (bukan sebelum), sesuai urutan yang spek sendiri tetapkan.
- [ ] **Perbarui catatan di spek induk** `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md` §5.7: tandai bahwa penulisan penanda `qc-state` PERTAMA KALI terjadi di langkah ini (sebelumnya hanya dibaca sejak fase 5a).
- [ ] **(Opsional, tak mendesak, di luar cakupan langkah ini)**: catatan di spek langkah 4 §10 bahwa fase 6 "mendahului fase 5b" di `2026-11-28-country-lock-sync-bundel-design.md` sudah usang (urutan nyata sekarang fase 6 SETELAH langkah 1-4) — biarkan untuk pekerjaan fase 6 sendiri, jangan dikerjakan di sini kecuali diminta eksplisit.
