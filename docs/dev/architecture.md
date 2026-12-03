# Arsitektur

Dokumen ini memberi peta proyek supaya kamu tahu harus membuka berkas yang mana. Ini ringkasan; detail keputusan dan batasan tiap fitur ada di [CLAUDE.md](../../CLAUDE.md) (panjang, ditulis untuk agen, tetapi merupakan catatan keputusan yang paling lengkap). Aturan yang harus dipatuhi saat menulis kode ada di [conventions.md](conventions.md).

Nomor baris di dokumen ini bisa bergeser seiring kode berubah. Bila tidak cocok, cari nama fungsinya.

## Gambaran besar

```mermaid
flowchart LR
  W["Peramban (web, PWA)"] -->|"/api/v1, /auth (cookie sesi)"| S["server/ (Bun + Hono)"]
  D["Aplikasi desktop (Electron)"] -->|"proxy proses utama (Bearer)"| S
  D -->|SSH| R["Router / perangkat"]
  S --> DB[("MariaDB 11.8")]
  S --> G["Google Drive / Sheets (service account)"]
  S --> M["SMTP (surel) dan Web Push"]
```

Satu proses server melayani API **dan** berkas web hasil build (`server/dist`, dengan fallback SPA). Saat pengembangan, `bun run dev` menjalankan server (`:8788`) dan Vite (`:3000`) bersamaan; Vite meneruskan `/api`, `/auth`, dan `/sync` ke server. Cara menyiapkan mesin: [getting-started.md](getting-started.md).

## Paket (workspace Bun)

| Folder | Tanggung jawab | Boleh mengimpor |
|---|---|---|
| `shared/` | Kontrak FE-server (tipe DTO, tabel rute REST), model izin, fungsi bisnis murni | hanya sesama `shared/` (import relatif) |
| `server/` | Backend: Bun + Hono + MariaDB, job latar, akses Google, migrasi SQL | `shared/` |
| `web/` | Frontend: React + TanStack Router/Query/Form, PWA, UI shadcn | `shared/`, `countrylock/` |
| `countrylock/` | Logika Country Lock murni dan kontrak jembatan desktop | dipakai `desktop/` dan `web/` |
| `desktop/` | Aplikasi Electron (Windows). Tidak punya UI sendiri: renderer = build `web/` | `countrylock/`, `shared/` |
| `scripts/` | Perkakas repo: CLI `qc`, penjaga arsitektur, changelog, rilis | |
| `deploy/` | Compose, `deploy.sh`, konfigurasi MariaDB dan nginx | |

Alias impor yang akan sering kamu lihat: `@server/*`, `@shared/*`, `@countrylock/*`, dan `@/` (= `web/src`).

## Alur satu permintaan

Satu tabel rute dipakai bersama oleh klien, server, dan OpenAPI: `API_ROUTES` di [shared/api.ts](../../shared/api.ts). Tipe input/output tiap id ada di `ApiContract` ([shared/contract.ts](../../shared/contract.ts)).

```mermaid
sequenceDiagram
  participant UI as web (queries.ts)
  participant C as api() (lib/api/client.ts)
  participant K as kernel REST (http/rest.ts)
  participant R as router (core/router.ts)
  participant M as modul (validate, service, repo)
  participant DB as MariaDB
  UI->>C: api('customers.rename', input)
  C->>K: PUT /api/v1/customers/{id}
  K->>R: authorize (sesi, akun aktif, izin global)
  K->>K: baca badan, fromRequestParts
  K->>R: execute (validate, izin lokasi, handler)
  R->>M: service.renameCustomer
  M->>DB: batch (penjaga CAS + UPDATE + audit)
  DB-->>UI: DTO JSON, atau problem+json bila gagal
```

### Contoh nyata: ganti nama customer

Modul `customer` kecil dan lengkap, cocok dibaca pertama kali. Perhatikan: rute customer memakai modul izin `item`. Tidak ada kunci izin `customer`.

| Langkah | Berkas:baris | Yang terjadi |
|---|---|---|
| 1. Mutation di web | [web/src/modules/customer/queries.ts](../../web/src/modules/customer/queries.ts):59-60 | `useRenameCustomer` memanggil `api('customers.rename', input)`; sukses = invalidasi cache customer, Serah Terima, dan Log Audit (baris 45-56) |
| 2. Klien REST | [web/src/lib/api/client.ts](../../web/src/lib/api/client.ts):173, 181 | `createApiClient` menyusun verba, jalur, badan, `If-Match` lewat `toRequestParts`; permintaan tulis diberi header `X-Requested-With: qc` (CSRF) |
| 3. Tabel rute | [shared/api.ts](../../shared/api.ts):302 | `'customers.rename': { verb: 'PUT', path: '/customers/{id}' }` |
| 4. Pemasangan | [server/src/app.ts](../../server/src/app.ts) | `csrfGuard` pada `/api/*`, lalu `registerRest` memasang satu handler per entri tabel |
| 5. Kernel REST | [server/src/http/rest.ts](../../server/src/http/rest.ts):215, 227, 242 | `authorize` lebih dulu (tanpa sesi sah, badan permintaan tidak dibaca), lalu `fromRequestParts` merakit input datar, lalu `execute` |
| 6. Router | [server/src/core/router.ts](../../server/src/core/router.ts):131, 167 | `authorize`: sesi, akun aktif, izin global. `execute`: `validate` (baris 169), izin berlokasi, `handler` (baris 174) |
| 7. Pendaftaran modul | [server/src/modules/customer/routes.ts](../../server/src/modules/customer/routes.ts):44 | `permission: { module: 'item', level: 'manage' }`, `validate`, `handler` |
| 8. Validator | [server/src/modules/customer/validate.ts](../../server/src/modules/customer/validate.ts):18 | `validateRenameCustomer` membaca objek mentah dengan `readObject`, melempar `VALIDATION` |
| 9. Service | [server/src/modules/customer/service.ts](../../server/src/modules/customer/service.ts):230 | `runCas` mengulang bila ada penulis lain; `batchWrite` = penjaga versi + `UPDATE` + audit dalam satu transaksi |
| 10. Repo | [server/src/modules/customer/repo.ts](../../server/src/modules/customer/repo.ts):156 | `renameCustomerStmt`: SQL dengan parameter `?` yang di-`bind` |

Modul digabung di `getRoutes()` ([server/src/routes.ts](../../server/src/routes.ts)). Tipenya `RouteTable` (wajib lengkap), jadi id kontrak yang belum punya handler membuat typecheck gagal.

### Hal lain tentang kabel

- Galat dikirim sebagai `application/problem+json`; `code` = kode kontrak (`VALIDATION`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, dst.). Di server lempar `appError(...)` atau `staleError(...)` dari [server/src/core/errors.ts](../../server/src/core/errors.ts). Galat tak terduga menjadi `INTERNAL` tanpa detail ke klien; rinciannya ada di log server.
- Rute berETag: bila galatnya `staleError` dan permintaan membawa `If-Match`, status menjadi 412.
- Respons JSON selalu `Cache-Control: no-store`.
- Data awal aplikasi web = `GET /api/v1/me`. Daftar semua rute: `GET /api/openapi.json` (butuh sesi).
- Di luar tabel `API_ROUTES`: `/auth/*`, `/api/ping`, aliran SSE `/api/v1/notifications/stream`, rute publik bertoken `/api/public/*` (laporan rusak Serial Number dan tautan dashboard), dan `/api/desktop/*`. Daftar pemasangannya ada di [server/src/app.ts](../../server/src/app.ts).
- Kontrak API harus kompatibel mundur; perubahan yang merusak = id baru `<id>@2` (CLAUDE.md, "Kebijakan versi API").

## `shared/`: kontrak dan fungsi murni

| Berkas | Isi |
|---|---|
| `contract.ts`, `api.ts` | DTO, input, `ApiContract`, dan tabel rute `API_ROUTES` |
| `api-versions.ts`, `api-contract.snapshot.json` | versi API per kelompok, rute yang sudah dihapus, snapshot kontrak (`bun run api:snapshot`) |
| `permissions.ts`, `assignments.ts`, `business-units.ts` | model izin |
| `ids.ts`, `wib.ts`, `batch.ts` | ULID, waktu WIB, tipe aksi massal |
| `handover*.ts`, `serials.ts`, `serial-flow.ts`, `stickers.ts`, `postel.ts`, `qrcode.ts`, `dashboard*.ts`, dst. | aturan bisnis murni yang dipakai server **dan** web |

"Murni" berarti tanpa API runtime atau DOM (`URL`, `fetch`, `atob`, dst.). Bila sebuah aturan harus sama di server dan web, tempatnya di sini.

## Server

### Susunan folder

| Folder | Isi |
|---|---|
| `server/src/modules/<modul>/` | satu fitur: `routes.ts`, `validate.ts`, `service.ts`, `repo.ts` (modul besar punya berkas tambahan) |
| `server/src/core/` | adaptor DB (`db.ts`), CAS (`cas.ts`), router, sesi, soft delete, ID, migrator, surel, event bus, Google (`google/`) |
| `server/src/http/` | kernel REST, problem+json, OpenAPI, keamanan (CSRF, header), berkas statis, batas badan, proxy |
| `server/src/jobs/` | runner job dan penjadwal |
| `server/migrations/` | file SQL; diterapkan otomatis saat start |
| `server/test-support/` | harness tes MariaDB, Google palsu |
| `server/scripts/` | runner tes, seed dev, skrip operator |

### Urutan start

[main.ts](../../server/src/main.ts) memuat konfigurasi (`loadConfig`, [config.ts](../../server/src/config.ts)), lalu [server.ts](../../server/src/server.ts) `createServer` menyusun `Env` (koneksi DB, rahasia, klien Google, mailer, push). `prepareDatabase` ([boot.ts](../../server/src/boot.ts)) memeriksa koneksi dan menerapkan migrasi yang belum tercatat. Setelah itu server menyiapkan data sistem (jenis stiker sistem, firmware awal, dan pengisian susulan lain), menyalakan runner dan penjadwal, baru membuka port (`Bun.serve`). Migrasi gagal = proses keluar dengan kode 1.

Kode modul tidak membaca `process.env`; semua konfigurasi masuk lewat `Env` (parameter `ctx.env` pada handler). Ini juga yang membuat tes bisa menyuntik jam, Google palsu, atau mailer palsu.

Database: MariaDB 11.8 dengan kolasi dan `sql_mode` tertentu. Penyiapan, migrasi, dan seed: [database-and-migrations.md](database-and-migrations.md).

### Bus event

[core/events.ts](../../server/src/core/events.ts) memungkinkan satu modul menyumbang pernyataan SQL ke `batch()` modul lain tanpa saling mengimpor. Contoh: pencatatan Serial Number memotong stok stiker lewat pendengar di `modules/sticker/serial-listener.ts`, dalam transaksi yang sama.

### Job latar dan penjadwal

Semua ada di [server/src/jobs/runner.ts](../../server/src/jobs/runner.ts) dan dijalankan oleh proses server itu sendiri (tidak ada proses worker terpisah).

| Putaran | Selang | Pekerjaan |
|---|---|---|
| `startJobRunner` | 2 detik | menjalankan job antrean langkah demi langkah, satu job pada satu waktu (ekspor QR, ekspor Sheets, cadangan DB dan verifikasinya, surel serial rusak, cap foto bukti, pembersihan QR). Jenis job diproses di `modules/jobs/consumer.ts` |
| `startScheduler` | 1 jam | `schedulerTick`: menjadwalkan job berkala, peringatan surel (cadangan, stok, Postel), dan penyapu data kedaluwarsa |
| `startNotificationLoop` | 10 detik, juga dibangunkan sesudah penulisan | melepas ringkasan centang, mengirim push, mendorong aliran SSE |
| `startDashboardReportLoop` | 5 menit, hanya bila SMTP diatur | laporan dashboard terjadwal |

Menambah pekerjaan berkala = menambah satu fungsi `(env) => ...` ke daftar langkah di `schedulerTick`.

### Google di belakang antarmuka

Modul tidak memanggil API Google langsung. Mereka memakai antarmuka `BridgeClient` ([core/bridge-client.ts](../../server/src/core/bridge-client.ts)) lewat `getBridge(env)`. Namanya warisan dari jembatan Apps Script lama; isinya sekarang klien Drive v3 dan Sheets v4 dengan service account (`core/google/`). `viaBridge` mengubah kegagalan jaringan atau kuota menjadi galat `UNAVAILABLE`.

- Lokal tanpa `GOOGLE_SA_KEY_FILE` dan `GOOGLE_ROOT_FOLDER_ID` di `server/.env`: fitur yang memakai Drive gagal `UNAVAILABLE`. Cara mengaturnya: [setup-google.md](../setup-google.md).
- Tes memakai klien palsu (`server/test-support/fake-bridge.ts`).
- Pola yang sama dipakai untuk surel (`env.MAILER`) dan Web Push (`env.PUSH`): kalau tidak dikonfigurasi, fiturnya nonaktif.

## Izin

Modul izin (`MODULES`) dan level (`none`, `view`, `edit`, `manage`) ada di [shared/permissions.ts](../../shared/permissions.ts). Tidak semua modul punya semua level (`MODULE_LEVELS`). Pengguna mendapat role lewat dua jenis penugasan: per lokasi dan per Business Unit (BU).

| Jenis | Modul | Dihitung dari | Penanda di rute | Bila tak berhak |
|---|---|---|---|---|
| Global murni | `access` | penugasan "Semua lokasi" saja | `{ module, level }` | `FORBIDDEN` (ditolak sebelum badan dibaca) |
| Global bersama (`SHARED_MODULES`) | `qrcode`, `sticker`, `countrylock`, `dashboard` | level tertinggi dari semua penugasan lokasi yang berlaku | `{ module, level }` | `FORBIDDEN` |
| Berlokasi (`LOCATION_MODULES`) | `handover`, `qc`, `stock`, `stickerstock` | per lokasi | `{ module, level, scope: 'location' }`; input memuat `locationId` atau `locationIds`, handler memakai `ctx.locationIds` | `FORBIDDEN` per lokasi |
| Ber-BU (`BU_MODULES`) | `item`, `serial`, `serialservice`, `serialwh` | penugasan BU pengguna | `{ module, level }` sebagai gerbang kasar, **lalu** modul sendiri menyaring per BU lewat `ctx.user.businessUnits` | biasanya `NOT_FOUND` untuk record di BU lain |

`anyOf: [...]` pada `permission` berarti "salah satu cukup". Rute tanpa `permission` cukup login. Aturan penggabungan: `resolveAccess` di [shared/assignments.ts](../../shared/assignments.ts). Konteks pengguna per permintaan: `UserContext` di `server/src/modules/access/context.ts`. Resep lengkap: [adding-a-module.md](../adding-a-module.md).

Di web, izin dari `me` hanya dipakai untuk menyembunyikan atau mengarahkan UI (`requirePermission`, `can`, `lib/link-access.ts`). Penjaga yang sebenarnya selalu di server.

## Sesi dan login

| Jalur | Cara | Berkas |
|---|---|---|
| Web | Google OAuth lewat `/auth/login` dan `/auth/callback`; cookie `qc_session` bertanda tangan HMAC (`SESSION_SECRET`), 7 hari. Tidak ada tabel sesi: akun diperiksa tiap permintaan | `server/src/modules/auth/`, [core/session.ts](../../server/src/core/session.ts) |
| Dev web | `/auth/dev-login` (tombol "Masuk sebagai pengguna dev"). Hanya bila `DEV_LOGIN_EMAIL` terisi, host lokal, koneksi loopback tanpa reverse proxy, dan (lewat proxy Vite) peminta asli dari mesin ini | `devLoginEmailOf` di [auth/routes.ts](../../server/src/modules/auth/routes.ts) |
| Desktop | login di peramban sistem dengan PKCE, kode dikirim balik ke `127.0.0.1:<port>` (cadangan `qc://auth`), ditukar menjadi token Bearer 30 hari. Token hanya disimpan di proses utama Electron | `auth/desktop.ts` (server), `desktop/src/main/auth/` |
| Desktop dev | bila kondisi dev-login terpenuhi, `/auth/desktop/start` melewati Google | idem |

Bila header `Authorization` ada, hanya Bearer yang dipakai (cookie diabaikan). Token sesi web ditolak sebagai Bearer dan sebaliknya. Mencabut akses = nonaktifkan akun, atau ganti `SESSION_SECRET` (mengeluarkan semua orang).

## Web

- Rute berbasis berkas (TanStack Router) di `web/src/routes/`; layout bersama `_app.tsx`. Rute dibuat tipis: `beforeLoad` (izin), `loader` (pre-fetch), komponen dari modul. `routeTree.gen.ts` dibangkitkan otomatis (atau `bun run qc sync`).
- Fitur di `web/src/modules/<modul>/`: `queries.ts` (query dan mutation TanStack Query lewat `api()`), `schemas.ts` (zod), `components/`, `lib/`.
- Komponen bersama di `web/src/components/` (kit CRUD: `page/`, `data-table/`, `grid/`, `kanban/`, `file-dialog/`); primitif shadcn di `components/ui/`.
- State server di TanStack Query, filter di search params. Tidak ada library state global.
- Default query: dimuat ulang berkala saat tab terlihat (`web/src/app/query-client.ts`). Beberapa query disimpan di `localStorage` agar tampil instan (`app/query-persist.ts`, whitelist).

## PWA dan antrean offline (ringkas)

- Service worker dibuat `vite-plugin-pwa` (opsi di `web/src/app/pwa/pwa-config.ts`) dan **tidak** aktif di `bun run dev`. Untuk mencobanya: `bun run build`, lalu buka `http://localhost:8788`.
- Service worker tidak pernah men-cache `/api`, `/auth`, `/sync`, isi berkas, atau data pengguna.
- Saat server tak terjangkau, centang, komentar, dan task baru Serah Terima masuk antrean di IndexedDB (`web/src/modules/handover/lib/outbox*.ts`) dan dikirim ulang oleh halaman atau Background Sync (`web/public/sync-sw.js`). Klasifikasi galat ada di dua tempat itu; `outbox-parity.test.ts` menjaganya sama. Aksi tulis lain tidak diantrekan.
- Papan dan detail task disimpan di IndexedDB agar bisa dibaca offline.
- Push notifikasi ditangani `web/public/push-sw.js`.

## Desktop

- Electron memuat build web lewat protokol `app://qc`. Permintaan `/api` dan `/auth` diteruskan proses utama (`desktop/src/main/api-proxy.ts`), yang menambahkan Bearer. Renderer tidak pernah memegang token.
- Renderer hanya bisa bicara dengan proses utama lewat `window.qcBridge` (preload). Kontraknya di `countrylock/src/bridge-contract.ts` dan `bridge-channels.ts` (versi jembatan `BRIDGE_VERSION`); tiap argumen divalidasi zod. Di web, satu-satunya pembacanya `web/src/lib/platform.ts`.
- Pekerjaan perangkat (SSH, ping, inject, Multi-Device) di proses utama; logikanya yang murni di `countrylock/`. Jangan menaruh logika Country Lock di `shared/`.
- UI terbaru diunduh dari server sebagai bundel bertanda tangan; installer diperbarui otomatis lewat server. Lihat [desktop-ui-signing.md](../desktop-ui-signing.md) dan [desktop-release-signing.md](../desktop-release-signing.md).
- Menjalankan secara lokal: `bun run qc desktop:dev` ([cli.md](cli.md)).

## Daftar modul fitur

| Fitur | Server (`server/src/modules/`) | Web (`web/src/modules/`) | Satu kalimat |
|---|---|---|---|
| Akses | `access` | `access` | pengguna, role, lokasi, BU, Log Audit, dan perhitungan hak |
| Login | `auth` | `auth` | OAuth Google, dev-login, login desktop, `me` |
| Log aktivitas | `activity` | `activity` | panel riwayat perubahan di halaman View |
| Data Item | `item` | `item` | katalog item per BU, termasuk instruksi stiker |
| Merk | `brand` | `brand` | master merk dan BU bawaannya |
| Customer | `customer` | `customer` | master customer (dibuat otomatis saat task disimpan) |
| Serah Terima | `handover` | `handover` | task WH-QC berbasis catatan checklist, papan kanban, komentar |
| QR Code / Manual Book | `qrcode` | `qrcode` | desain label QR, ekspor PDF/PNG, preset per BU |
| Stiker | `sticker` | `sticker` | katalog stiker, stok per lokasi, pustaka gambar, ringkasan surel |
| Postel | `postel` | `postel` | catatan sertifikat Postel dan peringatan kedaluwarsa |
| Serial Number | `serial` | `serial` | pencatatan serial, cek ulang, laporan rusak, alur servis, foto bukti |
| Keluar Gudang | `serialwh` | `serialwh` | pencatatan serial oleh gudang dan riwayatnya |
| Dashboard | `dashboard` | `dashboard`, `dashboard-public` | widget pemantauan, tautan publik, laporan terjadwal |
| Notifikasi | `notification` | `notification`, `push` | lonceng, Web Push, aliran SSE |
| Panduan | `guide` | `guide` | tur dan panduan interaktif |
| Country Lock | `countrylock` | `countrylock` (desktop), `countrylock-admin` | halaman perangkat di desktop; pengelolaan bundel script/firmware di server |
| Desktop | `desktop` | `desktop-download` | katalog offline, manifest rilis installer dan UI, halaman unduh |
| Berkas | `files` | `files`, `markdown` | unggah dan baca gambar, editor Markdown |
| Job | `jobs` | `jobs` | antrean job dan statusnya |
| Cadangan | `backup` | (tidak ada) | cadangan DB harian ke Drive, verifikasi pemulihan, peringatan |
| (web saja) | (tidak ada) | `location`, `theme` | lokasi aktif; tema terang/gelap |

Cara menambah modul atau rute: [adding-a-module.md](../adding-a-module.md) dan generator `bun run qc make:module` / `make:route` ([cli.md](cli.md)).
