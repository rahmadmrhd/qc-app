# Konvensi kode

Aturan yang paling mungkin kamu langgar kalau belum diberi tahu. Tiap aturan berisi alasan, contoh benar dan salah, serta **penjaga**: tes yang gagal bila aturan dilanggar. Sebagian aturan tidak punya penjaga; di situ kamu dan reviewer yang menjaganya.

Menjalankan penjaga tanpa database:

```powershell
bun run qc guards --list
bun run qc guards
bun run qc guards --only soft-delete --verbose
```

Penjelasan tiap penjaga dan cara memperbaikinya: [guards.md](guards.md). Alasan keputusan yang lebih panjang: [CLAUDE.md](../../CLAUDE.md) ("Aturan server", "Aturan frontend"). Peta kode: [architecture.md](architecture.md).

## Gaya umum

- Format dan lint: Biome (`biome.json`): indent 2 spasi, lebar 100, kutip tunggal, titik koma, urutan import otomatis. Perbaiki yang aman dengan `bunx biome check --write <berkas>`. `web/src/components/ui` dan `web/src/hooks` dikecualikan dari Biome.
- TypeScript `strict` dan `noUncheckedIndexedAccess` (hasil `array[0]` bisa `undefined`). Import tipe memakai `import type` atau `type` inline (`verbatimModuleSyntax`).
- Komentar dan pesan galat dalam Bahasa Indonesia. Komentar menjelaskan **mengapa**.
- Akhiran baris LF.

## `shared/` harus murni

**Kenapa:** `shared/` dijalankan di server, peramban, dan desktop.

- Benar: fungsi murni yang menerima waktu, byte acak, dsb. sebagai argumen; import sesama `shared/` memakai jalur relatif (`./wib`).
- Salah: memakai `fetch`, `URL`, `atob`, DOM, atau mengimpor dari `server/` atau `web/`.

**Penjaga:** tidak ada yang otomatis. Typecheck `shared/` memakai tipe Bun, jadi memakai `fetch` atau `URL` tidak langsung gagal. Logika Country Lock juga jangan ditaruh di sini (tempatnya `countrylock/`).

## Server

### ID baris baru: `newId()`

**Kenapa:** ID adalah ULID huruf kecil yang berurutan menurut waktu, sehingga penyisipan selalu di ujung indeks.

```ts
// benar
import { newId } from '@server/core/id';
const id = newId();

// salah (untuk kolom id)
const id = crypto.randomUUID();
```

`crypto.randomUUID()` tetap dipakai untuk nilai yang harus tak tertebak (token, nama berkas sementara) dan `clientId` kiriman klien. Memeriksa bentuk ID: `isUlid` di `shared/ids.ts`.

**Penjaga:** tidak ada.

### Soft delete: setiap kueri menyaring `deleted_at`

**Kenapa:** banyak tabel tidak benar-benar dihapus; barisnya hanya ditandai `deleted_at`. Kueri yang lupa menyaring akan menghitung atau menawarkan data terhapus. Daftar tabelnya: `SOFT_DELETE_TABLES` di `server/src/core/soft-delete.ts`.

```ts
// benar: penyaring ada di literal kueri
env.DB.prepare(`SELECT id, name FROM customers WHERE \`key\` = ? AND ${liveWhere()}`).bind(key);
env.DB.prepare(`SELECT i.id FROM items i WHERE ${liveWhere('i')}`);

// salah: tanpa penyaring
env.DB.prepare('SELECT id, name FROM customers WHERE `key` = ?').bind(key);
// salah: penyaring dirakit di luar literal (tidak terlihat pemindai)
env.DB.prepare(`SELECT i.id FROM items i WHERE ${where.join(' AND ')}`);
```

Aturan perilaku: record terhapus boleh tetap **tampil** di tempat ia dirujuk (nama + penanda "Terhapus"), tetapi semua hitungan, pilihan, keunikan, hak, dan proses latar memperlakukannya tidak ada. Pengecualian yang sah harus didaftarkan dengan alasan:

```powershell
# ganti <berkas>:<baris> dengan jalur dan baris dari pesan galat penjaga
bun run qc guard:soft-delete --explain "<berkas>:<baris>"
bun run qc guard:soft-delete --add "<berkas>:<baris>" --reason "Penampil rujukan: nama merk tetap tampil walau merk terhapus"
```

Mengubah isi kueri yang sudah terdaftar mengubah "sidik"-nya, jadi daftar pengecualian perlu diperbarui (`--update`, lihat guards.md).

**Penjaga:** [soft-delete](guards.md#soft-delete).

### Parameter SQL selalu di-`bind`

**Kenapa:** injeksi SQL. Parameter memakai `?` berurutan (bukan `?1`).

```ts
// benar
env.DB.prepare('SELECT id FROM warehouse_orders WHERE bu_id = ?').bind(buId);
const marks = ids.map(() => '?').join(', ');
env.DB.prepare(`SELECT id FROM files WHERE id IN (${marks})`).bind(...ids);

// salah
env.DB.prepare(`SELECT id FROM warehouse_orders WHERE bu_id = '${buId}'`);
```

Yang boleh disisipkan ke teks SQL hanya potongan tetap milik kode (`liveWhere()`, daftar kolom, daftar `?`). `bind` menolak `undefined`, objek, dan array. `db.exec()` hanya untuk SQL tepercaya (migrator, harness). Jangan menambah `NO_BACKSLASH_ESCAPES` ke `sql_mode`.

**Penjaga:** hanya pemeriksaan saat jalan (`checkBindValue` di `core/db.ts`) untuk tipe nilai.

### Tulis yang bergantung pada hasil baca: CAS, `staleError`, atau kunci baris

**Kenapa:** dua permintaan bersamaan bisa saling menimpa. "Baca dulu, periksa di JavaScript, lalu `UPDATE`" tidak aman.

```ts
// benar (dipotong dari modules/customer/service.ts): penjaga versi di batch yang sama,
// dan runCas memuat ulang lalu mengulang bila ada penulis lain
return runCas(async () => {
  const existing = await loadCustomerAny(env, input.id);
  // ...validasi...
  await batchWrite(env.DB, [
    versionGuardStmt(env.DB, 'customers', existing.id, existing.updatedAt, 'live'),
    renameCustomerStmt(env.DB, updated),
    writeAudit(env.DB, entry),
  ], CUSTOMER_CONFLICTS);
  return toCustomerDto(updated);
}, CUSTOMER_STALE);

// salah
const row = await loadRow(env, id);
if (row.updatedAt !== input.expectedUpdatedAt) throw appError('CONFLICT', 'Basi');
await updateStmt(env.DB, row).run(); // penulis lain bisa menyelip di antara dua langkah ini
```

- Alatnya ada di `server/src/core/cas.ts` (`CAS_UPDATED_AT_SET`, `CAS_VERSION_BUMP_SET`, `batchGuarded`, `runCas`) dan `core/soft-delete.ts` (`versionGuardStmt`). Alternatif: `SELECT ... FOR UPDATE` di dalam `transaction`.
- Galat karena **versi usang** dilempar dengan `staleError(message)`, bukan `appError('CONFLICT', ...)`. Dengan begitu rute berETag menjawab 412. `appError('CONFLICT', ...)` untuk konflik lain (nama kembar, masih dipakai).
- MariaDB tidak punya `UPDATE ... RETURNING`; baca nilai baru dengan `SELECT` di akhir batch yang sama.
- `fn` di `db.transaction(fn)` bisa diulang saat deadlock, jadi jangan beri efek di luar database.
- Bentrok indeks unik dipetakan lewat **nama indeks**; jangan mengganti nama indeks tanpa memperbarui petanya.

**Penjaga:** tidak ada penjaga statis. Tulis tes konkurensi (`Promise.all` atas permintaan nyata) dan jangan melemahkan yang sudah ada.

### Kolasi `utf8mb4_nopad_bin`

**Kenapa:** perbandingan teks membedakan huruf besar/kecil **dan** spasi di ekor.

```ts
// benar: cari lewat kolom kunci ternormalisasi
.prepare(`SELECT id FROM customers WHERE \`key\` = ? AND ${liveWhere()}`).bind(customerKey(name))

// salah: "PT Maju" dan "pt maju " dianggap berbeda
.prepare(`SELECT id FROM customers WHERE name = ? AND ${liveWhere()}`).bind(name)
```

Pembentuk kunci ada di `shared/` (`normalizeKey`, `itemKey`, `customerKey`). Juga: kolom `key`, `before`, `after` wajib ber-backtick; `SUM`/`COUNT` bisa kembali sebagai string (bungkus `Number()`); `CHAR_LENGTH` menghitung karakter, `LENGTH` byte. Jangan menambah normalisasi Unicode (NFC) pada kunci: keputusannya masih ditahan.

**Penjaga:** tidak ada.

### Migrasi, konfigurasi, audit, kontrak

| Aturan | Singkatnya | Penjaga |
|---|---|---|
| Migrasi baru, jangan sunting yang lama | `bun run qc make:migration <nama>`; idempoten (`IF NOT EXISTS`); kompatibel mundur (expand, lalu contract di rilis berikutnya). Rinci: [database-and-migrations.md](database-and-migrations.md) | [migrations](guards.md#migrations) |
| Variabel lingkungan | dibaca lewat `config.ts`, bukan `process.env` di modul; variabel baru juga ditambah di `deploy/compose.yml` dan `deploy/.env.example` | [deploy-files](guards.md#deploy-files) |
| Audit entitas | penulis audit untuk sebuah record mengisi `targetId` agar muncul di log aktivitas | [activity-wiring](guards.md#activity-wiring) |
| Kontrak API | selalu kompatibel mundur; perubahan merusak = id `<id>@2`; setelah menambah rute jalankan `bun run qc sync` | [api-snapshot](guards.md#api-snapshot) |
| Izin | setiap rute menulis `permission`; modul ber-BU wajib menyaring per BU sendiri ([adding-a-module.md](../adding-a-module.md)) | tidak ada |

## Frontend

### Tanpa `<select>` bawaan

**Kenapa:** semua pilihan lewat satu komponen agar tampilan, keyboard, dan perilaku di dialog dan ponsel seragam.

```tsx
// benar: enum atau daftar tetap
<Select id="status" label="Status" value={status} onValueChange={setStatus} options={statusOptions} />

// salah
<select value={status}>{/* <option> ... */}</select>
```

Komponen `ui/select` (Radix) dan `NativeSelect` juga dilarang. Di tes pakai `pickSelect` / `pickLink` (`web/src/test/link-field.ts`).

**Penjaga:** [native-select](guards.md#native-select).

### Field relasi wajib `LinkField` / `LinkMultiField`

**Kenapa:** nilai yang menunjuk record lain (merk, BU, lokasi, role, jenis stiker, dst.) butuh pencarian, tambah baru, dan tautan buka yang seragam. Berlaku juga untuk filter di halaman daftar.

```tsx
// benar
<LinkField id="item-brand" label="Merk" value={brandId} onChange={setBrandId} options={brandOptions} />

// salah: daftar record ditaruh di Select, checkbox, atau input teks
<Select id="item-brand" label="Merk" value={brandId ?? ''} onValueChange={setBrandId} options={brandOptions} />
```

Baris "Tambah" (`onCreate`) dan tautan buka (`openHref`) hanya bila pengguna berhak; hitung izinnya di `web/src/lib/link-access.ts`, bukan di komponen. Dialog "Tambah" dirender di luar `<form>` induk.

**Penjaga:** hanya sebagian. [native-select](guards.md#native-select) melarang `<select>`, tetapi tidak memaksa field relasi memakai `LinkField`.

### Lampiran berkas: `FileDialog`

**Kenapa:** unggah, pustaka, kamera, seret-lepas, validasi, dan progres harus sama di semua tempat.

- Benar: `FileDialog` (`web/src/components/file-dialog/`) + `useBackgroundUploads`; tombol Simpan ditahan selama unggahan berjalan atau gagal.
- Salah: membuat `<input type="file">` sendiri. Satu-satunya pembuatnya `FilePicker` (pengecualian: impor `.qcsn`).
- Komponen di `web/src/components/**` tidak boleh mengimpor `@/modules/**`.

**Penjaga:** [native-file-input](guards.md#native-file-input).

### Halaman memakai kit CRUD

**Kenapa:** bar judul, filter, aksi massal, keadaan kosong/galat, dan versi ponsel sudah ditangani kit.

| Jenis halaman | Pakai |
|---|---|
| Daftar | `ListPage` + `FilterBar`/`FilterChip` + `DataTable` atau `GridView` |
| Detail | `ViewPage` |
| Form halaman | `FormPage` |
| Form dialog | `FormDialogShell` |
| Papan | `KanbanBoard` |

- Komponen form hanya merender `<form id={formId}>` berisi field; tombol Simpan ada di `FormPage` atau footer dialog (`form={formId}`).
- Jangan menambah `max-h-*` atau `overflow-y-auto` pada `*DialogContent`; header dan footer sudah menempel.
- Rute baru perlu `staticData.crumb` / `pageWidth` yang sesuai jenisnya.
- Batas pilihan filter jamak lewat `FILTER_LIST_MAX` (`web/src/lib/filter-limits.ts`), bukan angka literal.

Generator `bun run qc make:page <modul> <halaman> --kind list|view|form` membuat kerangka halaman dari kit ini ([cli.md](cli.md)).

**Penjaga:** [page-frame](guards.md#page-frame), [route-meta](guards.md#route-meta), [filter-limits](guards.md#filter-limits).

### Warna: token semantik

**Kenapa:** mode terang dan gelap serta kontras WCAG AA.

```tsx
// benar
<Badge color="success" variant="soft">Aktif</Badge>
<p className="text-destructive-text">Gagal menyimpan</p>

// salah
<p className="text-red-600">Gagal menyimpan</p>        // palet mentah Tailwind
<p className="text-destructive">Gagal menyimpan</p>    // warna solid, kontras kurang di latar halaman
<Button variant="destructive">Hapus</Button>           // varian shadcn lama
```

Token ada di `web/src/styles.css`. Bila mengubah nilainya, jalankan `web/src/styles.contrast.test.ts`. Aksi umum memakai `ActionButton`. Field wajib: `Label required` + `aria-required`.

```powershell
bun run --cwd web test src/styles.contrast.test.ts
```

**Penjaga:** [raw-palette](guards.md#raw-palette), [legacy-variants](guards.md#legacy-variants), dan tes kontras di atas (tidak ikut `qc guards`).

### Waktu dan label

```tsx
// benar
{formatStamp(record.updatedAt)}   // web/src/lib/format-stamp.ts, selalu WIB
{formatBuLabel(bu)}               // shared/business-units.ts, "<kode> - <nama>"

// salah
{new Date(record.updatedAt).toLocaleString()}
{`${bu.code} - ${bu.name}`}
```

Pembagian tanggal atau jam WIB hanya lewat `shared/wib.ts`. Pengecualian: Log Audit memakai `formatAuditTime` (dengan detik).

**Penjaga:** tidak ada.

### Navigasi (terutama ponsel)

**Kenapa:** riwayat peramban diperlakukan sebagai tumpukan layar; tombol kembali ponsel harus menutup dialog dulu, lalu naik satu tingkat.

```ts
// benar: filter, cari, urut, tab mengganti riwayat
navigate({ search: (prev) => ({ ...prev, q: value || undefined }), replace: true });
// benar: rute new/edit
const stack = useStackNavigation();
stack.pop({ to: '/item' });

// salah
navigate({ search: (prev) => ({ ...prev, q: value }) });   // menumpuk riwayat
navigate({ to: '/item' });                                 // di rute new/edit
```

- Overlay modal lewat `ui/dialog`, `ui/alert-dialog`, atau `ui/sheet`; overlay buatan sendiri wajib memanggil `useBackToClose`.
- Setiap `useBlocker` memakai `shouldBlockFn: leaveBlocker(...)`.

**Penjaga:** [mobile-navigation](guards.md#mobile-navigation).

### State, service worker, dan lainnya

- State server di TanStack Query; form dengan TanStack Form + zod; filter dan halaman di search params. Jangan menambah library state global.
- Panggilan server lewat `api(id, input)` (`web/src/lib/api`), bukan `fetch` langsung (halaman publik bertoken adalah pengecualian).
- Service worker tidak boleh men-cache `/api`, `/auth`, `/sync`, isi berkas, atau data pengguna; awalan jalur server baru harus juga masuk denylist-nya. **Penjaga:** [pwa-server-paths](guards.md#pwa-server-paths).
- Primitif UI dari shadcn: `bunx --bun shadcn@latest add <komponen>` dari folder `web/`.

### Bahasa teks UI

Bahasa Indonesia santai, tidak baku penuh. Serapan yang sudah umum boleh (default, batch, scan). Di judul tulis "Serial Number" lengkap. Pesan galat singkat dan memberi tahu langkah berikutnya.

```text
benar: "Isi dulu kerusakannya"
salah: "Anda diwajibkan untuk melengkapi isian kerusakan terlebih dahulu"
```

**Penjaga:** tidak ada.

## Tes

- `server/`, `scripts/`, `shared/`, `countrylock/` memakai `bun:test`; `web/` dan `desktop/` memakai vitest. Rinci: [testing.md](testing.md).
- Tes server memakai MariaDB sungguhan (lewat `createTestEnv` dan `restClient`/`restCall` di `server/test-support`).
- Menghapus folder sementara **hanya** lewat `removeTempDir` / `removeTempDirSync` (`server/test-support/safe-rm.ts`, diimpor relatif). Helper ini menolak jalur kosong atau di luar folder sementara sistem; `rm('', { recursive: true })` pada variabel yang belum terisi bisa menghapus folder kerja.

```ts
// benar
const dir = mkdtempSync(join(tmpdir(), 'qc-contoh-'));
try { /* ... */ } finally { removeTempDirSync(dir); }

// salah
rmSync(dir, { recursive: true, force: true });
```

**Penjaga:** [`scripts/no-raw-recursive-rm.test.ts`](../../scripts/no-raw-recursive-rm.test.ts). Penjaga terkait: [`scripts/no-nul-bytes.test.ts`](../../scripts/no-nul-bytes.test.ts) (tidak ada byte NUL di berkas sumber).

## Panduan interaktif: checklist tiap rilis

Aplikasi punya tur dan panduan di dalamnya (`web/src/modules/guide/catalog/`, daftar id dan versi di `shared/guides.ts`). Bila kamu mengubah modul yang punya panduan, tanyakan: **apakah pengguna lama bisa salah langkah bila tidak diberi tahu?**

| Perubahan | Tindakan |
|---|---|
| Kosmetik, alur sama | perbaiki target atau teks katalog saja |
| Alur berubah | tambah panduan jenis `baru` 1-2 langkah; rekam ulang klip terkait |
| Fitur ditambah | tambah panduan jenis `baru` |
| Perombakan besar | naikkan versi panduan `dasar` di `GUIDE_VERSIONS`; rekam ulang klip |

- Id baru = tambah di `GUIDE_IDS` (`shared/guides.ts`) **dan** isi katalog dalam satu perubahan.
- Tur menyorot elemen lewat atribut `data-tour`; jangan menghapus atau mengganti nama atribut itu tanpa memperbarui katalog. Tur tidak pernah mengisi field atau memanggil rute tulis.
- Klip (`web/public/klip/`) direkam pemilik produk; isi `berkas` di katalog hanya setelah berkasnya ada.
- Modul baru yang berhalaman harus punya panduan `dasar` atau dicatat di `MODULES_WITHOUT_GUIDE_YET`; hapus entrinya saat panduannya dibuat.

Tes katalog (`web/src/modules/guide/catalog/catalog.test.ts`) menjaga id, versi, rute, target, dan klip. **Penjaga cakupan modul:** [module-guide-coverage](guards.md#module-guide-coverage). Rancangan lengkap: CLAUDE.md, "Checklist rilis panduan interaktif".
