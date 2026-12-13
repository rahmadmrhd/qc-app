# Admin Country Lock: menu, skrip firmware, profil Merk (rencana 1 dari 2)

> **Untuk agen pelaksana:** ikuti bagian "Cara menjalankan" di akhir dokumen (aturan pemilik: satu putaran implementasi tanpa review per task, lalu satu review independen dan putaran perbaikan). Langkah ditandai checkbox (`- [ ]`).

**Goal:** Menu Country Lock tertata, field Urutan hilang, skrip bisa dibuat atau diunggah dari dialog firmware, profil Merk punya halaman sendiri, dan pilihan "Merk" di desktop berisi Merk yang punya profil.

**Architecture:** Sebagian besar perubahan di web (`web/src/modules/countrylock-admin/`, `web/src/modules/countrylock/`). Server hanya berubah untuk Urutan. Profil tetap disimpan di `settings.json` skema 2 lewat `clFiles.save` dengan penjagaan versi; tidak ada rute, tabel, kontrak manifest, atau jembatan baru.

**Tech Stack:** React + TanStack Router/Query, Vitest (web), Bun test (server, shared), Biome.

**Spec:** `docs/superpowers/specs/2026-12-04-country-lock-profil-folder-design.md` (bagian §8, §9, §10; urutan §11 butir 1 dan 2). Bagian §5, §6, §7 ada di rencana 2: `2026-12-04-country-lock-folder-pindah.md`.

## Global Constraints

- `settings.json` skema 2 tetap tempat profil, router, dan jaringan. Bentuk manifest bundel dan jembatan desktop tidak berubah.
- Migrasi expand-only; rute lama tetap kompatibel. Rencana ini tidak butuh migrasi.
- Pilihan label cara inject, verbatim: `Seperti Mikrotik (RouterOS)` dan `Seperti Ubiquiti (airOS)`.
- Section **Operasional** memuat butir "Country Lock" (membuka desktop), izin dan perilaku tetap. Section **Country Lock**: Profil, Berkas, Pengaturan, Firmware, Bundel, Impor.
- Field yang nilainya merujuk record (termasuk Merk di desktop) memakai `LinkField`; enum memakai `Select`. Tanpa `<select>` bawaan, tanpa `<input type="file">` baru (pakai `FilePicker`).
- Halaman baru memakai kit `ListPage`/`ViewPage`/`FormPage`; dialog bersarang dirender di luar `<form>` induk.
- Teks UI Bahasa Indonesia dengan kata umum; bila tak ada padanan umum, pakai istilah Inggrisnya.
- Server dev pengguna (port 3000) jangan dimatikan. Jangan push atau membuat PR tanpa izin pemilik.
- Periksa cepat: `bun run qc check:fast`. Tes web satu berkas: `bun run --cwd web test <jalur>`. Tes server butuh MariaDB tes (`docs/dev/getting-started.md`): `bun run --cwd server test src/modules/countrylock`. Bila RAM tidak cukup untuk semuanya sekaligus, jalankan per bagian dengan `QC_TEST_SHARDS=1`.

## Review Focus

1. Dua Merk berdriver sama di desktop: berganti dari Merk A ke Merk B harus mengganti kredensial bawaan, daftar Tipe dan firmware, dan info perangkat; tak boleh ada yang terbawa dari A (Task 8).
2. Admin lain mengubah profil lain selagi form profil terbuka: simpan ditolak sebagai data usang, isian tidak hilang, perubahan orang lain tidak tertimpa (Task 7).
3. Berkas teks yang diunggah bukan UTF-8, memuat karakter kontrol, atau lebih dari 200 KB: ditolak dengan pesan, tidak diubah diam-diam (Task 3).
4. Katalog belum tersinkron atau Merk tanpa Tipe: dua pilihan Merk bernama cadangan sama tetap bisa dibedakan (Task 8).
5. Profil milik Merk yang sudah tidak ada: daftar tetap tampil dan profil itu bisa dihapus (Task 6).

## Pilihan teknis yang sudah diambil (jangan diputuskan ulang)

- `sort` pada masukan `clFirmwares.save` menjadi opsional dan diabaikan; kolom dan `ClFirmwareDto.sort` tetap ada untuk klien lama.
- Dropdown Firmware di desktop tidak diubah urutannya (spek §9 hanya menyebut halaman Firmware dan form Item).
- Dialog firmware punya SATU baris "Tambah Skrip" yang membuka satu dialog; di dialog itu isi bisa ditulis atau diambil dari berkas.
- Merk pada form Ubah profil terkunci (ganti Merk = hapus lalu tambah, sama seperti sekarang).
- Nama pilihan Merk di desktop yang kembar diberi akhiran ` (1)`, ` (2)` menurut urutan profil di bundel.

## Di luar spek, disetujui bersama rencana ini

Server menolak menyimpan `settings.json` selama masih ada profil yang Merk-nya tidak ditemukan (hanya mungkin dari data janggal, karena Merk berprofil tak bisa dihapus). Bila ada dua atau lebih, menghapus satu per satu selalu gagal. Karena itu Hapus pada profil semacam itu ikut membuang SEMUA profil yang Merk-nya tidak ditemukan, dan konfirmasinya menyebut jumlahnya (Task 6). Task 10 mencatat keputusan ini di spek 2026-12-04 §8 (tanggal persetujuan, alasan, disetujui pemilik produk).

---

### Task 1: Susunan menu

**Files:**
- Modify: `web/src/app/navigation.ts:136-192` (section Operasional), `:313-357` (section Country Lock)
- Test: `web/src/app/navigation.test.ts:542-571`

**Interfaces:**
- Produces: butir `{ label: 'Country Lock', to: '/country-lock', ... opensDesktopApp: true, hideOnPhone: true }` pindah apa adanya ke akhir section `Operasional`. Section `Country Lock` hanya berisi halaman admin.

- [ ] **Step 1: Ubah tes agar gagal** (pakai helper lokal berkas itu, mis. `visibleLabels`):
  - `countrylock: view` saja: butir "Country Lock" ada di section Operasional; section "Country Lock" tidak tampil.
  - `countrylock: edit`: section "Country Lock" berisi `['Berkas','Pengaturan','Firmware','Bundel','Impor']` (Profil ditambah di Task 6).
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/app/navigation.test.ts`, harapannya GAGAL pada dua tes itu.
- [ ] **Step 3: Pindahkan butir** di `NAV_GROUPS`.
- [ ] **Step 4: Jalankan** `bun run --cwd web test src/app` , harapannya LULUS semua (`navigation-desktop`, `launcher`, `app-shell-desktop`, `route-meta-coverage` tidak diubah).
- [ ] **Step 5: Commit** `feat(countrylock): pindahkan butir Country Lock ke Operasional`

### Task 2: Hapus Urutan, urut menurut label

**Files:**
- Modify: `shared/contract.ts:2153-2162` (`SaveClFirmwareInput.sort?: number`)
- Modify: `server/src/modules/countrylock/firmware-service.ts` (`validateSaveClFirmware`, `listClFirmwares`, `listFirmwareOptions`, `saveClFirmware`, `snapshotOf`)
- Modify: `web/src/modules/countrylock-admin/components/firmware-form-dialog.tsx` (buang field Urutan, state, validasi, prop `nextSort`), `components/firmware-page.tsx` (buang `SORT_STEP`, `nextSort`)
- Test: `server/src/modules/countrylock/firmware-service.test.ts:91-124, 232-300`, `web/src/modules/countrylock-admin/components/firmware-page.test.tsx`

**Interfaces:**
- Produces: `function compareByLabel(a: { label: string; code: string }, b: { label: string; code: string }): number` di `firmware-service.ts`, yaitu `a.label.localeCompare(b.label, 'id', { sensitivity: 'base', numeric: true })` lalu `code`. `FirmwareFormDialogProps` = `{ open; onOpenChange; firmware: ClFirmwareDto | null }`.

- [ ] **Step 1: Ubah tes server agar gagal:**
  - `'daftar firmware urut nama Merk lalu label, tak peka huruf, angka berurutan'`: simpan label `b`, `A`, `ac 10`, `ac 9` pada satu Merk; harapan `listClFirmwares` dan `listFirmwareOptions` = `['A','ac 9','ac 10','b']`.
  - `'sort dari klien lama diterima dan diabaikan'`: `validateSaveClFirmware({... sort: 1.5})` tidak melempar; ubah firmware dengan `sort: 999` tidak mengubah kolom `sort`.
  - Ganti harapan urutan lama di `:91-124` dan `sort: 7` di `:232-254`.
- [ ] **Step 2: Jalankan** `bun run --cwd server test src/modules/countrylock/firmware-service.test.ts`, harapannya GAGAL.
- [ ] **Step 3: Implementasi.** `sort` tidak dibaca lagi (pola yang sama dengan `reader.raw('parallel')`); firmware baru menyimpan `sort = 0`; UPDATE tidak menyentuh kolom `sort`. Urutkan di service: dulu menurut Merk (urutan yang dikembalikan repo), lalu `compareByLabel`.
- [ ] **Step 4: Tes web:** `'form firmware tidak punya field Urutan dan tidak mengirim sort'`: `expect(screen.queryByLabelText('Urutan')).toBeNull()` dan muatan `clFirmwares.save` tidak punya kunci `sort`. Jalankan, GAGAL, lalu buang field di web.
- [ ] **Step 5: Jalankan** tes server di Step 2, `bun run --cwd web test src/modules/countrylock-admin`, dan `bun run qc check:fast`, harapannya LULUS. `shared/api-contract.snapshot.json` tidak berubah.
- [ ] **Step 6: Commit** `change(countrylock): hapus field Urutan, firmware urut menurut label`

### Task 3: Dialog skrip baru dan unggah berkas teks

**Files:**
- Modify: `shared/countrylock-bundle.ts` (pindahkan `hasForbiddenControl` ke sini), `server/src/modules/countrylock/validate.ts:21-27` (impor dan ekspor ulang)
- Create: `web/src/modules/countrylock-admin/lib/read-text-file.ts`
- Create: `web/src/modules/countrylock-admin/components/script-warnings.tsx`, `components/script-draft-dialog.tsx`
- Modify: `components/files-page.tsx:255-293` (aksi area dan folder Komputer menjadi submenu)
- Test: `lib/read-text-file.test.ts`, `components/script-draft-dialog.test.tsx`, `components/files-page.test.tsx:128-179`

**Interfaces:**
- Produces:
  - `hasForbiddenControl(text: string): boolean` (di `shared/countrylock-bundle.ts`)
  - `readTextFile(file: File): Promise<{ ok: true; text: string } | { ok: false; message: string }>`
  - `ScriptWarnings({ path, text }: { path: string; text: string })`: placeholder, rujukan `/temp/` beserta ada/tidaknya, dan peringatan dari `analyzeScript` + `scriptIssues`; tanpa tautan dan tanpa tombol.
  - `ScriptDraftDialog({ open, onOpenChange, initialFolder, onSaved }: { open: boolean; onOpenChange: (open: boolean) => void; initialFolder: string; onSaved: (file: ClFileDto) => void })`

- [ ] **Step 1: Tes pembaca berkas (gagal dulu):**

```ts
test('teks UTF-8 sah dibaca utuh', async () => {
  expect(await readTextFile(new File([':put 1\r\n'], 'a.rsc'))).toEqual({ ok: true, text: ':put 1\r\n' });
});
test.each([
  ['bukan UTF-8', new Uint8Array([0xff, 0xfe, 0x00, 0x41]), 'Berkas bukan teks UTF-8'],
  ['karakter kontrol', new Uint8Array([0x61, 0x00, 0x62]), 'Berkas memuat karakter kontrol'],
  ['lebih dari 200 KB', new Uint8Array(200 * 1024 + 1).fill(0x61), 'Berkas teks maksimal 200 KB'],
])('ditolak: %s', async (_nama, bytes, pesan) => {
  const result = await readTextFile(new File([bytes], 'x'));
  expect(result.ok).toBe(false);
  expect((result as { message: string }).message).toContain(pesan);
});
```

- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/countrylock-admin/lib/read-text-file.test.ts`, GAGAL.
- [ ] **Step 3: Implementasi** `readTextFile` (cek ukuran dari `file.size` lebih dulu; decode dengan `new TextDecoder('utf-8', { fatal: true })`).
- [ ] **Step 4: Tes dialog (gagal dulu)**, di `script-draft-dialog.test.tsx` (pola `apiMock` + `renderInRouter`, `vi.mock('./code-editor')`):
  - `'menyimpan skrip baru dari isian'`: isi Folder `MIKROTIK`, Nama `a.rsc`, isi editor; muatan `clFiles.save` = `{ path: 'MIKROTIK/a.rsc', role: 'script', text, message: 'Skrip dibuat' }` tanpa `baseSeq`; `onSaved` menerima DTO hasil.
  - `'mengambil isi dan nama dari berkas, bisa disunting sebelum disimpan'`.
  - `'berkas yang ditolak menampilkan pesan dan tidak mengganti isi editor'`.
  - `'nama yang sudah dipakai: pesan server tampil di bawah Nama, dialog tetap terbuka'`.
  - `'peringatan skrip tampil'`: isi `/file print file=/temp/tak-ada.cfg` memunculkan `tak-ada.cfg` di bagian peringatan, tanpa tombol Unggah.
- [ ] **Step 5: Implementasi** kedua komponen. Dialog memakai `FormDialogShell` (formId `cl-script-draft`, `size="xl"`). Field: Folder (teks, boleh kosong), Nama, tombol "Ambil dari berkas" (`FilePicker` dengan `anyType`, satu berkas), `CodeEditor` (`language={languageOf(nama)}`), `ScriptWarnings`. Pemeriksaan nama sama dengan `add-file-dialog.tsx:124-143` (tanpa `/` di Nama, `validateClPath`, bukan `settings.json`, `pathProblem`).
- [ ] **Step 6: Halaman Berkas.** Ubah tes: aksi area Komputer dan tiap foldernya berupa submenu berisi `Skrip baru` (dialog lama) dan `Unggah berkas teks` (membuka `ScriptDraftDialog` dengan `initialFolder` baris itu). Implementasi mengikuti pola submenu area Router jump.
- [ ] **Step 7: Jalankan** `bun run --cwd web test src/modules/countrylock-admin` dan `bun run --cwd server test src/modules/countrylock/files-service.test.ts`, LULUS.
- [ ] **Step 8: Commit** `feat(countrylock): buat dan unggah berkas teks lewat satu dialog`

### Task 4: Skrip baru dari dialog firmware

**Files:**
- Modify: `components/firmware-form-dialog.tsx:174-209`
- Test: `components/firmware-page.test.tsx`

**Interfaces:**
- Consumes: `ScriptDraftDialog` (Task 3). `LinkField` prop `onCreate`, `createLabel`; contoh dialog bersarang: `web/src/modules/sticker/components/sticker-form-dialog.tsx:549, 776-784`.

- [ ] **Step 1: Tes (gagal dulu):** `'Tambah Skrip dari dialog firmware menyimpan skrip lalu langsung memilihnya'`: buka field Skrip, pilih baris `Tambah Skrip`, isi dialog, simpan; field Skrip menampilkan jalur baru sebelum daftar dimuat ulang, dan muatan `clFirmwares.save` berikutnya memuat `scriptPath` itu. `'membatalkan dialog firmware sesudahnya tidak menghapus skrip'`: tak ada panggilan `clFiles.remove`.
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/countrylock-admin/components/firmware-page.test.tsx`, GAGAL.
- [ ] **Step 3: Implementasi.** `createLabel="Skrip"`, `ScriptDraftDialog` dirender di luar `<form>`, `initialFolder=""`, `onSaved` mengisi `scriptPath`; beri `labelOf` agar jalur baru tampil sebelum dimuat ulang. Tes lama yang melarang panel rujukan di form firmware tetap berlaku.
- [ ] **Step 4: Jalankan** tes yang sama, LULUS.
- [ ] **Step 5: Commit** `feat(countrylock): buat skrip langsung dari dialog firmware`

### Task 5: Dasar profil (fungsi murni dan pembaca pengaturan)

**Files:**
- Create: `web/src/modules/countrylock-admin/lib/server-settings.ts` (pindahkan `readServerSettings` dan `toCanonical` dari `settings-form.tsx:82-105`), `lib/profiles.ts`, `lib/use-settings-document.ts`, `lib/use-brand-names.ts`
- Modify: `components/settings-form.tsx` (impor dari berkas baru)
- Test: `lib/profiles.test.ts`

**Interfaces:**
- Produces:
  - `INJECT_STYLE_LABELS: Record<ClDriver, string>`
  - `showsInjectStyle(brandName: string | null, savedDriver: ClDriver | null): boolean`
  - `upsertProfile(settings: ClSettings, profile: ClProfile): ClSettings` (mengganti `brandId` yang sama di tempat, selain itu menambah di akhir)
  - `removeProfiles(settings: ClSettings, brandIds: ReadonlySet<string>): ClSettings`
  - `withDriver(profile: ClProfile, driver: ClDriver): ClProfile` (username, sandi, dan alamat web ikut bawaan driver baru HANYA bila masih sama dengan bawaan driver lama)
  - `settingsText(settings: ClSettings): { ok: true; text: string } | { ok: false; error: string }`
  - `useSettingsDocument()`: `{ status: 'loading' | 'error' | 'missing' | 'legacy' | 'broken' } | { status: 'ready'; settings: ClSettings; base: { seq: number; updatedAt: string } }`, masing-masing dengan `refetch()`
  - `useBrandNames(ids: readonly string[]): { names: ReadonlyMap<string, string>; ready: boolean }` (`clBrands.options` dengan `ids`, dipecah per 20)

- [ ] **Step 1: Tes (gagal dulu):**

```ts
test('cara inject disembunyikan bila nama Merk menentukannya', () => {
  expect(showsInjectStyle('Mikrotik', null)).toBe(false);
  expect(showsInjectStyle('UBIQUITI', 'ubiquiti')).toBe(false);
  expect(showsInjectStyle('Ruijie', null)).toBe(true);
  expect(showsInjectStyle('Mikrotik', 'ubiquiti')).toBe(true);
  expect(showsInjectStyle(null, null)).toBe(false);
});
test('ganti driver hanya menimpa nilai yang masih bawaan', () => {
  const base = defaultProfile('b1', 'mikrotik');
  expect(withDriver(base, 'ubiquiti')).toMatchObject({ username: 'ubnt', password: 'ubnt', web: 'https://{ip}/' });
  const own = { ...base, password: 'rahasia' };
  expect(withDriver(own, 'ubiquiti')).toMatchObject({ username: 'ubnt', password: 'rahasia' });
});
test('upsert dan hapus tidak menyentuh profil lain', () => {
  const settings = { ...defaultSettings(), profiles: [defaultProfile('a', 'mikrotik'), defaultProfile('b', 'ubiquiti')] };
  const changed = upsertProfile(settings, { ...defaultProfile('a', 'mikrotik'), username: 'x' });
  expect(changed.profiles.map((p) => p.brandId)).toEqual(['a', 'b']);
  expect(changed.profiles[1]).toBe(settings.profiles[1]);
  expect(removeProfiles(changed, new Set(['a'])).profiles.map((p) => p.brandId)).toEqual(['b']);
});
```

- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/countrylock-admin/lib/profiles.test.ts`, GAGAL.
- [ ] **Step 3: Implementasi.** `showsInjectStyle` membandingkan dengan `countryLockBrandOf(brandName)`.
- [ ] **Step 4: Jalankan** `bun run --cwd web test src/modules/countrylock-admin`, LULUS.
- [ ] **Step 5: Commit** `refactor(countrylock): fungsi profil dan pembaca pengaturan bersama`

### Task 6: Halaman Profil (daftar, View, hapus)

**Files:**
- Create: `web/src/routes/_app/countrylock/profiles/index.tsx`, `profiles/$brandId/index.tsx`
- Create: `web/src/modules/countrylock-admin/components/profiles-page.tsx`, `profile-view.tsx`, `settings-gate.tsx`
- Modify: `web/src/app/navigation.ts` (butir "Profil", `/countrylock/profiles`, `countrylock: edit`, paling atas section Country Lock), `web/src/app/route-meta-coverage.test.ts:80-86`, `web/src/app/navigation.test.ts`
- Test: `components/profiles-page.test.tsx`, `components/profile-view.test.tsx`

**Interfaces:**
- Consumes: Task 5.
- Produces: `ProfilesPage()`, `ProfileView({ brandId }: { brandId: string })`, `SettingsGate({ status }: { status: 'missing' | 'legacy' | 'broken' })` (pesan menurut status + tombol `Buka Pengaturan`).

Guard rute: pola `routes/_app/countrylock/settings.tsx` (`requirePermission(..., 'countrylock', 'edit')`). `staticData` View: `crumb` + `pageWidth: 'default'`; daftar tanpa `crumb`. Contoh yang ditiru: `firmware-page.tsx` (daftar) dan `modules/brand/components/brand-detail-view.tsx` (View). View TIDAK memakai `ViewMeta`.

- [ ] **Step 1: Tes (gagal dulu):**
  - `'daftar menampilkan Merk, cara inject, alamat web, dan jumlah firmware'` (kolom: `Merk`, `Cara inject`, `Alamat web`, `Firmware`; nilai cara inject memakai `INJECT_STYLE_LABELS`).
  - `'settings.json belum ada, skema lama, atau rusak: diarahkan ke Pengaturan'` (tiga kasus, tombol `Buka Pengaturan`, tanpa tombol Tambah).
  - `'hapus profil menyebut firmware Merk itu'`: dialog konfirmasi memuat label dua firmware dan kalimat bahwa Terbitkan akan menolak selama profilnya tidak ada; setelah dikonfirmasi, `clFiles.save` memuat profil lain utuh, `baseSeq`, dan `expectedUpdatedAt`.
  - `'profil milik Merk yang sudah tidak ada tampil sebagai "Merk tidak ditemukan" dan bisa dihapus'`; bila ada dua, menghapus salah satunya ikut membuang semua yang Merk-nya tidak ditemukan (server menolak simpan selama masih ada satu), dan konfirmasi menyebut jumlahnya.
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/countrylock-admin/components/profile`, GAGAL.
- [ ] **Step 3: Implementasi.** Daftar: `ListPage` + `DataTable` (`rowTo` ke View, `createAction` Tambah). View: `ViewPage` + `DetailList` (Merk, Cara inject, Alamat web, Username, Sandi, Mode single, Mode multi, daftar firmware); aksi `Ubah` (utama) dan `Hapus` (menu). Setelah hapus: kembali ke daftar dan toast `Profil dihapus`. Simpan basi (`isStaleSaveError`) menampilkan pesan dan memuat ulang.
- [ ] **Step 4: Jalankan** `bun run qc sync`, lalu `bun run --cwd web test src/modules/countrylock-admin src/app` dan `bun run qc check:fast`, LULUS.
- [ ] **Step 5: Commit** `feat(countrylock): halaman daftar dan lihat profil Merk`

### Task 7: Form profil, Pengaturan tinggal router dan jaringan

**Files:**
- Create: `routes/_app/countrylock/profiles/new.tsx`, `profiles/$brandId/edit.tsx`, `components/profile-form-page.tsx`
- Modify: `components/settings-form.tsx` (buang `profilesTab`, `profileTab`, `modeFields`, `FormTabs`; teks peringatan skema lama `:537-541`), `components/file-editor-page.tsx` (~206-216, teks yang menyebut tab Profil), `route-meta-coverage.test.ts`
- Test: `components/profile-form-page.test.tsx`, `components/settings-form.test.tsx:155-290`

**Interfaces:**
- Consumes: Task 5, `BrandField` (`exclude`), `useFrozen` (`@/hooks/use-frozen`), `useStackNavigation`.
- Produces: `ProfileFormPage({ brandId }: { brandId?: string })` (`brandId` kosong = tambah).

Rute `new`: `staticData { crumb: 'Tambah', pageWidth: 'narrow' }`; `edit`: `{ crumb: 'Ubah', pageWidth: 'narrow' }`. Simpan sukses pada tambah = `replace` ke View; pada ubah = `pop`. Contoh: rute Postel `routes/_app/postel/`.

- [ ] **Step 1: Tes (gagal dulu):**
  - `'memilih Merk Mikrotik: cara inject tidak ditampilkan dan terisi sendiri'`: muatan `clFiles.save` memuat profil `driver: 'mikrotik'`.
  - `'Merk lain wajib memilih Cara inject'`: tanpa pilihan, simpan ditahan dengan pesan; teks penjelasan menyebut perangkatnya harus cocok.
  - `'profil tersimpan yang berbeda dari tebakan nama tetap menampilkan Cara inject'`.
  - `'Merk yang sudah punya profil tidak ditawarkan; pada Ubah, Merk terkunci'`.
  - `'admin lain menyimpan lebih dulu: simpan ditolak, isian tetap, dan tidak ada simpan ulang otomatis'`: `apiMock` melempar galat basi; `expect(saveCalls()).toHaveLength(1)`; isian Username masih nilai yang diketik; versi yang dikirim = versi saat form dibuka walau daftar sempat dimuat ulang.
  - `'masih ada profil lain yang Merk-nya tidak ditemukan: penolakan server tampil beserta saran menghapus profil itu dulu, isian tetap'`.
  - Pengaturan: `'menyimpan pengaturan router tidak mengubah profil'` dan tidak ada field profil di halaman; penolakan server yang sama tampil dengan saran yang sama.
- [ ] **Step 2: Jalankan** tes itu, GAGAL.
- [ ] **Step 3: Implementasi.** `FormPage` + `FormSection`: Merk; Cara inject (`Select`, hanya bila `showsInjectStyle`); "Kredensial bawaan perangkat" (Alamat web, Username, Sandi); "Mode single"; "Mode multi" (field yang sama dengan `modeFields` lama). Ganti driver memakai `withDriver`. Dokumen pengaturan dibekukan saat form pertama siap; kirim `upsertProfile` atas versi beku dengan `baseSeq` + `expectedUpdatedAt`; pesan revisi `Profil <Merk> ditambahkan` atau `Profil <Merk> diperbarui`.
- [ ] **Step 4: Jalankan** `bun run qc sync`, `bun run --cwd web test src/modules/countrylock-admin src/app`, `bun run qc check:fast`, LULUS.
- [ ] **Step 5: Commit** `feat(countrylock): form profil Merk; pengaturan tinggal router dan jaringan`

### Task 8: Desktop, pilihan Merk di mode tunggal

**Files:**
- Modify: `web/src/modules/countrylock/lib/bundle-profile.ts`, `lib/type-firmware.ts`, `use-country-lock.ts:195-300, 530-575`, `components/country-lock-page.tsx:100-149, 259-308`
- Test: `lib/bundle-profile.test.ts`, `lib/type-firmware.test.ts`, `components/country-lock-page.test.tsx`, `country-lock-catat.test.tsx`, `catalog-use.test.tsx`

**Interfaces:**
- Produces:
  - `interface ProfileChoice { brandId: string; driver: Brand; name: string }`
  - `profileChoices(bundle: Pick<BundleDto, 'settings'> | null, items: readonly Pick<CatalogItemDto, 'brand' | 'brandId'>[]): ProfileChoice[]` (satu per profil; nama = `brand` item katalog ber-`brandId` sama, selain itu `DRIVER_LABEL[driver]`; nama kembar diberi ` (1)`, ` (2)`; urut nama)
  - `tipeOptionsFor(items: readonly CatalogItemDto[], choice: ProfileChoice | null): CatalogItemDto[]` (item ber-`brandId`: sama dengan `choice.brandId`; tanpa `brandId`: `countryLockBrandOf(item.brand) === choice.driver`)
  - `useCountryLock(...)`: tambah `brandId: string | null`; `select(brandId: string, firmwareCode: string | null): void`

`countrylock/src/session-machine.ts` dan jembatan tidak diubah: mesin tetap menyimpan driver; `brandId` disimpan di hook.

- [ ] **Step 1: Tes fungsi murni (gagal dulu):**

```ts
test('nama Merk diambil dari katalog, cadangan nama cara inject, kembar diberi nomor', () => {
  const bundle = bundleWith([['m1', 'mikrotik'], ['m2', 'mikrotik'], ['r1', 'mikrotik']]);
  expect(profileChoices(bundle, [{ brand: 'Ruijie', brandId: 'r1' }]).map((c) => [c.brandId, c.name])).toEqual([
    ['m1', 'Mikrotik (1)'], ['m2', 'Mikrotik (2)'], ['r1', 'Ruijie'],
  ]);
});
```

  (`bundleWith` = helper tes yang membuat `settings.profiles` dari pasangan id dan driver.)
- [ ] **Step 2: Tes halaman (gagal dulu)**, memakai fixture `twoMikrotik()` yang diberi nama katalog:
  - `'pilihan Merk berisi Merk yang punya profil, bukan nama cara inject'`.
  - `'ganti Merk berdriver sama mengosongkan Tipe dan Firmware, mengganti kredensial bawaan, dan membuang info perangkat lama'`.
  - `'Merk terpilih hilang dari bundel baru: Merk, Tipe, Firmware kosong dan Inject nonaktif'`.
  - `'inject mengirim brandId Merk terpilih'`, juga saat Tipe tidak dipilih.
- [ ] **Step 3: Jalankan** `bun run --cwd web test src/modules/countrylock`, GAGAL pada tes baru.
- [ ] **Step 4: Implementasi.**
  - Hook: profil efektif = profil ber-`brandId` terpilih, `null` bila belum dipilih atau hilang (jangan jatuh ke profil pertama driver). Ganti `brandId` mereset Tipe, firmware, kredensial ketikan, dialog kredensial, dan info perangkat; loop ping juga bergantung pada `brandId`. Efek bundel berganti mengosongkan `brandId` yang tak lagi punya profil. Daftar firmware = `firmwaresOf(bundle, driver, brandId)`.
  - `selectTipe`: item katalog tanpa `brandId` dicocokkan dengan `brandId` terpilih.
  - Halaman: field Merk menjadi `LinkField` (`localFilter`, tanpa Tambah dan Buka; dikosongkan tidak mengubah pilihan). Field wajib yang belum terisi dihitung dari `brandId`.
- [ ] **Step 5: Jalankan** `bun run --cwd web test src/modules/countrylock` dan `bun run qc check:fast`, LULUS.
- [ ] **Step 6: Commit** `feat(countrylock): pilihan Merk di desktop mengikuti profil bundel`

### Task 9: Desktop, pilihan Merk di mode Multi

**Files:**
- Modify: `web/src/modules/countrylock/components/multi-form.tsx:35-173`
- Test: `components/multi-panel.test.tsx`

**Interfaces:**
- Consumes: `profileChoices`, `tipeOptionsFor` (Task 8). `MULTI_BRAND` tetap `'ubiquiti'` sebagai driver.

- [ ] **Step 1: Tes (gagal dulu):** `'satu Merk bercara inject Ubiquiti terpilih sendiri'`; `'dua Merk: wajib memilih, daftar Tipe dan Firmware mengikuti Merk, ganti Merk mengosongkan keduanya'`; `'Mulai Multi mengirim brandId Merk terpilih'`.
- [ ] **Step 2: Jalankan** `bun run --cwd web test src/modules/countrylock/components/multi-panel.test.tsx`, GAGAL.
- [ ] **Step 3: Implementasi.** `Select` terkunci diganti `LinkField` atas `profileChoices(...)` yang disaring `driver === MULTI_BRAND`; judul panel tidak diubah; terkunci selama batch berjalan seperti field lain.
- [ ] **Step 4: Jalankan** `bun run --cwd web test src/modules/countrylock` dan `bun run --cwd desktop test`, LULUS.
- [ ] **Step 5: Commit** `feat(countrylock): pilihan Merk di mode Multi`

### Task 10: Dokumen, changelog, pemeriksaan akhir

**Files:**
- Modify: `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md` §9 butir 10 dan 16 (UBAH isinya, jangan hanya menambah catatan; sebut tanggal 2026-12-04, disetujui pemilik produk, dan alasannya)
- Modify: `docs/superpowers/specs/2026-12-04-country-lock-profil-folder-design.md` §8 (hapus profil yang Merk-nya tidak ditemukan; lihat "Di luar spek" di atas)
- Modify: `CLAUDE.md` (butir "Bundel Country Lock": halaman Profil, menu, Urutan dihapus, Merk di desktop; "Serah-terima Country Lock": letak butir menu)
- Modify: `docs/e2e-checklist-desktop.md` bagian L (baris baru: pilihan Merk menampilkan Merk berprofil di mode tunggal dan Multi; ganti Merk berdriver sama mengganti kredensial bawaan)
- Create: fragmen changelog

- [ ] **Step 1:** Tulis perubahan dokumen.
- [ ] **Step 2:** `bun run qc make:changelog both -m "feat(countrylock): halaman profil Merk, skrip dari dialog firmware, Merk di desktop"`, lalu `bun run changelog validate server` dan `bun run changelog validate desktop`; keduanya harus berupa berkas BARU.
- [ ] **Step 3:** `bun run qc sync --check`, `bun run qc check:fast`, `bun run --cwd web test`, `bun run --cwd server test src/modules/countrylock`, `bun run --cwd shared test`, `bun run --cwd desktop test`; semuanya LULUS.
- [ ] **Step 4: Commit** `docs(countrylock): profil Merk dan susunan menu`

---

## Cara menjalankan (sesuai aturan pemilik)

Satu putaran: implementasi Task 1-10 tanpa review per task (Task 1-9 Sonnet, Task 10 Haiku; subagent tidak boleh membuat subagent lain), lalu satu review independen atas seluruh perubahan (kesesuaian spek + skill `security-audit` pada permukaan yang berubah), lalu putaran perbaikan oleh implementer yang sama dan satu review atas diff perbaikan.
