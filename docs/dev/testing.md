# Pengujian

## Perintah utama

```powershell
bun run qc check:fast   # typecheck + Biome + penjaga arsitektur; tanpa basis data
bun run check           # typecheck + Biome + SEMUA tes; butuh MariaDB
bun run test            # semua tes saja
```

Perintahnya sama di bash. `bun run test` menjalankan berurutan: `scripts/`, `shared`, `server`, `web`, `countrylock`,
`desktop`, dan berhenti di bagian pertama yang gagal. Jadi bila MariaDB mati, tes web, countrylock, dan desktop tidak
sempat jalan.

Wajib hijau sebelum commit: `bun run check`. Selama bekerja, pakai `check:fast` dan jalankan tes per berkas.

## Jenis tes per paket

| Bagian | Alat | Semua | Satu berkas atau folder | MariaDB |
|---|---|---|---|---|
| `scripts/` | `bun test` | `bun run scripts/test-scripts.ts` | `bun test scripts/page-frame.test.ts` | tidak |
| `shared/` | `bun test` | `bun run --cwd shared test` | `bun run --cwd shared test api-snapshot` | tidak |
| `server/` | `bun test` lewat runner | `bun run --cwd server test` | `bun run --cwd server test src/modules/brand` | ya |
| `web/` | vitest (jsdom) | `bun run --cwd web test` | `bun run --cwd web test src/lib/filter-limits.test.ts` | tidak |
| `countrylock/` | `bun test` | `bun run --cwd countrylock test` | `bun run --cwd countrylock test <pola>` | tidak |
| `desktop/` | vitest (Node, bukan `bun test`) | `bun run --cwd desktop test` | `bun run --cwd desktop test <pola>` | tidak |

Jalur setelah `--cwd` selalu relatif terhadap folder paket itu.

Typecheck per paket: `bun run --cwd <paket> typecheck`; semuanya: `bun run typecheck`. Lint: `bun run lint`; perbaiki
otomatis: `bun run format`.

Penjaga arsitektur (tes pemindai sumber) punya halaman sendiri: [guards.md](guards.md).

## Tes server

### Prasyarat

MariaDB sungguhan; tidak ada pengganti di memori. Tanpa DB tes **gagal**, bukan dilewati.

```powershell
bun run qc db:up         # Docker; atau jalur tanpa Docker di database-and-migrations.md
bun run qc env:init      # bila server/.env.test belum ada
bun run qc doctor
```

Konfigurasi koneksi tes: [database-and-migrations.md](database-and-migrations.md#konfigurasi-koneksi).

### Runner (`server/scripts/test.ts`)

- Tanpa argumen: semua `*.test.ts` di `server/src`, `server/scripts`, dan `server/test-support` dibagi ke beberapa
  proses paralel. Bawaan 3, diatur `QC_TEST_SHARDS`, maksimal 4 (`max_connections` DB bersama 40).
- Dengan berkas atau folder: satu proses.
- Opsi seperti `-t "<nama tes>"`, `--bail`, `--timeout` diteruskan ke `bun test`.
- Runner memeriksa dulu bahwa DB terjangkau (TCP lalu `SELECT 1`) dan keluar dengan petunjuk bila tidak.
- Keluaran proses hanya ditampilkan bila gagal; `QC_TEST_VERBOSE=1` menampilkan semuanya. Baris terakhir berbentuk
  `Total: <n> lulus, <n> gagal, ...`.
- `QC_TEST_SHARD=<i>/<n>` menjalankan kelompok ke-i saja (dipakai matrix 8 job di CI); tidak boleh bersama target.

```powershell
bun run --cwd server test src/modules/brand/rest.test.ts -t "daftar merk"
$env:QC_TEST_SHARDS = '2'; bun run --cwd server test; Remove-Item Env:QC_TEST_SHARDS
```

```bash
QC_TEST_SHARDS=2 bun run --cwd server test
```

Menjalankan `bun test <berkas>` langsung di folder `server/` melewati pemeriksaan DB milik runner, preload
`test-support/global-setup.ts`, dan batas waktu 30 detik. Itu cocok hanya untuk tes tanpa DB (mis. penjaga soft delete);
untuk tes lain pakai runner.

### Skema sementara

- Satu templat `qc_test_template`, dibangun ulang bila isi migrasi berubah.
- Satu skema `qc_test_<epoch>_<heksa>` per proses `bun test`, hasil kloning templat, dihapus di akhir. Skema yatim
  berumur lebih dari 6 jam disapu pada run berikutnya.
- `createTestEnv()` mengosongkan tabel setiap kali dipanggil.

### Harness (`server/test-support/`)

| Berkas | Isi |
|---|---|
| `test-env.ts` | `createTestEnv(overrides)`: DB bersih, klien Google palsu `env.BRIDGE`, rahasia palsu, `APP_ORIGIN` `https://qc.test`, jam terkendali `env.clock` (mulai `2026-01-15T03:00:00.000Z`; `now`, `set`, `advance`), super admin = alamat `ADMIN_EMAIL` palsu di berkas itu (bawaan sesi `restClient`) |
| `rest-client.ts` | `restClient(env)`: `get/post/put/patch/del` ke `/api/v1`; opsi `body`, `raw`, `email` (`null` = tanpa sesi), `headers`, `csrf: false`; `jsonOf(response)` |
| `rest-call.ts` | `restCall(env, email, apiId, input)`: memanggil satu id lewat REST nyata, hasil `{ ok, data \| error }` |
| `access-fixtures.ts` | `seedRole`, `seedUser`, `seedLocation`, `seedBusinessUnit` |
| `item-fixtures.ts`, `serial-fixtures.ts`, `sticker-fixtures.ts`, `postel-fixtures.ts`, `warehouse-fixtures.ts`, `handover-env.ts`, `qrcode-env.ts`, `dashboard-seed.ts` | data contoh per modul |
| `errors.ts` | `captureAppError`, `captureAppErrorAsync` |
| `fake-google.ts`, `google-rig.ts`, `fake-push.ts` | `fetch` Google palsu dan pengirim push palsu |
| `safe-rm.ts` | `removeTempDir`, `removeTempDirSync` |

Kerangka tes rute:

```ts
import { beforeEach, describe, expect, test } from 'bun:test';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
  await seedRole(env, { id: 'r-lihat', name: 'Lihat Item', permissions: { item: 'view' } });
  await seedUser(env, { id: 'u-lihat', email: 'lihat@example.test', roleIds: ['r-lihat'] });
});

describe('GET /brands', () => {
  test('butuh sesi', async () => {
    const response = await restClient(env).get('/brands', { email: null });
    expect(response.status).toBe(401);
  });

  test('pembaca item boleh melihat', async () => {
    const response = await restClient(env).get('/brands', { email: 'lihat@example.test' });
    expect(response.status).toBe(200);
  });
});
```

Catatan:

- Atur waktu lewat `env.clock`, jangan bergantung pada jam mesin.
- Tes konkurensi memakai `Promise.all` atas permintaan nyata; jangan dilemahkan.
- Rute JSON baru juga masuk tabel ukuran muatan di `server/src/http/body.test.ts`.

## Tes web

- Konfigurasi ada di `web/vite.config.ts` (blok `test`): lingkungan jsdom, `src/test/setup.ts`, pola
  `src/**/*.test.{ts,tsx}`, batas waktu 15 detik.
- Menjalankan vitest memuat konfigurasi Vite, jadi `web/src/routeTree.gen.ts` dapat dibangkitkan ulang.
- Seluruh suite lama. CI membaginya menjadi 4 shard; di lokal bisa sama:

  ```powershell
  bun run --cwd web test --shard=1/4
  ```

Helper di `web/src/test/`:

| Berkas | Isi |
|---|---|
| `setup.ts` | bersih-bersih setelah tes, reset store modul, stub `ResizeObserver` dan ProseMirror |
| `link-field.ts` | `pickLink`, `pickSelect`, `linkOptionNames`, `selectOptionNames`, `expectLinkValue`, `closeFilterChip` |
| `render-in-router.tsx`, `mount-route.tsx` | `renderInRouter`, `mountRoute` |
| `make-me.ts` | `makeMe`: data pengguna dan izin palsu |
| `more-actions.ts` | `clickMoreAction`, `moreActionNames`, `hasNoMoreActions` |
| `long-press.ts`, `match-media.ts`, `intersection-observer.ts` | tekan lama, ukuran layar, observer |
| `mail-lists.ts`, `outbox-env.ts` | field daftar penerima surel, antrean luring |

- Daftar combobox dirender di `document.body`: cari opsi lewat `screen`, bukan `within(dialog)`. Jangan memakai
  `userEvent.selectOptions`; pakai `pickSelect`/`pickLink`.

## Tes desktop dan countrylock

```powershell
bun run --cwd desktop test
bun run --cwd desktop typecheck
bun run --cwd countrylock test
```

Tes desktop berjalan di Node lewat vitest (`desktop/vitest.config.ts`, mencakup `src/`, `spike/`, `scripts/`; batas 30
detik; alias `@countrylock` dan `@shared`). Uji manual aplikasi: `docs/e2e-checklist-desktop.md`.

## Menghapus folder sementara

Di berkas tes, jangan memakai `rm`/`rmSync` rekursif. Pakai:

```ts
import { removeTempDir, removeTempDirSync } from '@server-test/safe-rm';
```

Paket lain mengimpornya secara relatif atau memakai salinannya (`desktop/test-support/safe-rm.ts`,
`web/src/test/safe-rm.ts`). Alasannya di [guards.md#raw-recursive-rm](guards.md#raw-recursive-rm).

## Catatan Windows

**Tes yang memanggil `bash`.** `scripts/ci-workflows.test.ts`, `scripts/deploy-tag-facts.test.ts` (butuh `jq`; bagian
itu dilewati bila tidak ada), dan `server/src/deploy-script.test.ts`. Di PowerShell, `bash` biasanya menunjuk ke
peluncur WSL (`C:\Windows\System32\bash.exe`), bukan Git Bash. Jalankan tes tersebut dari terminal **Git Bash**.

**Batas waktu.** Tidak ada `bunfig.toml`, jadi batasnya berbeda per cara menjalankan:

| Cara | Batas per tes |
|---|---|
| `bun run scripts/test-scripts.ts` (juga lewat `bun run test`) | 60 detik |
| `bun test` langsung di `scripts/`, `shared/`, `countrylock/` | 5 detik (bawaan Bun), kecuali berkasnya menaikkan sendiri |
| runner tes server | 30 detik |
| vitest web | 15 detik |
| vitest desktop | 30 detik |
| `bun run qc guards` (penjaga berbasis `bun test`) | 60 detik |

Bila tes `scripts/` yang dipanggil langsung dengan `bun test` habis waktu karena mesin sibuk, ulangi dengan batas lebih longgar:

```powershell
bun test ./scripts --timeout 60000
```

**Akhiran baris.** [`.gitattributes`](../../.gitattributes) menetapkan LF untuk semua berkas teks di semua mesin (dijaga
`scripts/gitattributes.test.ts`), jadi `core.autocrlf` tidak perlu diatur. Salinan lama yang masih CRLF:
[troubleshooting.md](troubleshooting.md#ratusan-galat-format-setelah-clone-crlf).

## Build dan `verify-dist`

`scripts/verify-dist.ts` memeriksa hasil build web (ada `index.html`, tanpa kode mock, anggaran ukuran potongan, PWA).
Ia **tidak** ikut `bun run check`; jalannya lewat `bun run build`, job desktop di CI, dan build image. Bila mengubah
dependensi web, pemotongan kode, atau PWA, jalankan:

```powershell
bun run build
```

## Yang dijalankan CI

`.github/workflows/ci.yml` memilih job menurut bagian yang berubah (`scripts/ci-changes.ts`): server 8 job matrix, web 4
shard, dan pemeriksaan build desktop Windows di PR tertentu. Rinciannya di `docs/ci-cd.md`.
