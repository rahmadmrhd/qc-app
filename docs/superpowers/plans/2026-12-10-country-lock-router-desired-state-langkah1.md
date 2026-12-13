# Country Lock router — skema keadaan yang diinginkan (langkah 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Menambah bagian `routerDesired` (bridge, IP Address, IP Pool terhitung otomatis, DHCP Server/Network) dan `ClProfile.nat` ke skema `settings.json` Country Lock (skema 2 → 3), lengkap dengan validasi, hash bundel, dan form admin web.

**Architecture:** Perluasan murni di `shared/countrylock-bundle.ts` (tipe, parser, validasi, perhitungan pool) dipakai server (hash bundel, `bundle-service.ts`) dan web (`countrylock-admin`). Skema 2 lama TETAP TERBACA — parser menerima `schema 2 ATAU 3` dan selalu mengeluarkan bentuk skema 3 dengan bagian baru berisi default kosong (tanpa fungsi "upgrade" dan tanpa penulisan revisi otomatis terpisah, berbeda dari pola skema 1→2 yang butuh data Merk dari basis data — di sini TIDAK ADA data eksternal yang dibutuhkan, jadi cukup diisi default saat parse).

**Tech Stack:** TypeScript murni (`shared/`), Bun/Hono (`server/`), React + TanStack Form (`web/`).

**Spec:** `docs/superpowers/specs/2026-12-10-country-lock-router-desired-state-design.md`

## Global Constraints

- Skema `ClSettings.schema` keluaran parser SELALU `3` (literal); tipe `ClSettings.schema: 3`. Masukan JSON boleh `2` (diisi default) atau `3` (dibaca utuh); `1` tetap ditolak dengan `SETTINGS_V1_MESSAGE` yang sudah ada (tidak berubah).
- Daftar nama "dibuang" (tak boleh dipakai di `routerDesired.bridges[].name` atau `dhcpServers[].name`): `BridgeMikrotik`, `BridgeNet`, `pool1`, `dhcp_pool3` (persis dari `.rsc` asli, spek §3).
- `routerHash` (`server/src/modules/countrylock/bundle-service.ts` `computeHashes`) HARUS berubah bila `routerDesired` atau `nat` manapun berubah — diperluas dari hash `{ip,username,password,interfaceBridge}` yang sudah ada menjadi `{ip,username,password,interfaceBridge,routerDesired,nat}` dengan `nat` berupa larik `{brandId,nat}` terurut `brandId` (pola yang sama dengan `sortFirmwares` yang sudah ada di berkas itu).
- `BRAND_ID_MAX = 100` (sudah ada, dipakai ulang untuk referensi `brandId` pada entri NAT bila relevan).
- Field relasi di form web (CLAUDE.md "Jangan pernah memakai elemen `<select>` HTML bawaan"): pemilihan bridge pada `addresses[].bridge`/`dhcpServers[].bridge` memakai komponen `Select` yang sudah ada (`web/src/components/select.tsx`), BUKAN `<select>` native, diisi dari daftar nama di `routerDesired.bridges` pada form state saat itu (ini BUKAN rujukan ke tabel basis data, jadi bukan `LinkField`).

## Review Focus

- **Dokumen skema-2 lama yang belum pernah disimpan ulang**: form admin memuatnya, menambah `routerDesired`, Simpan harus menulis `schema: 3` lengkap (bukan `2` dengan field tambahan nyelip, bukan gagal). Task 1 & 4.
- **`router.ip` tidak cocok dengan satu pun `routerDesired.addresses`**: paling sering terjadi SAAT `routerDesired.addresses` masih kosong (baru naik dari skema 2) — `validateDraft` harus melaporkan ini sebagai error jelas, bukan lolos diam-diam. Task 2.
- **Dua profil mengklaim `dstAddress`/`dstNat` yang sama**: akan jadi konflik nyata di router saat diterapkan (langkah 3) kalau tidak ditangkap di sini. Task 2.
- **Nama bridge/pool yang "dibuang" dipakai lagi** di draf BARU (bukan hanya warisan lama) — `validateDraft` harus menolak, pesan menyebut alasan. Task 2.
- **`addresses[].bridge`/`dhcpServers[].bridge` merujuk nama yang tak ada di `routerDesired.bridges`** — field relasi di DALAM satu dokumen ini tak dijaga tipe (keduanya sama-sama `string`), jadi salah ketik nama bridge lolos tanpa validasi eksplisit. Task 2.
- **`computeIpPool` saat `routerDesired.addresses` kosong atau tak ada yang jatuh di subnet DHCP Network** — harus tetap menghasilkan rentang penuh (tanpa pengecualian) tanpa melempar. Task 1.

---

## Task 1: Tipe, parser, dan `computeIpPool` di `shared/countrylock-bundle.ts`

**Files:**
- Modify: `shared/countrylock-bundle.ts` (sekitar baris 300-575: tipe `ClMode`/`ClProfile`/`ClSettings`, `parseRouterNetwork`, `parseProfile`, `parseSettingsLenient`)
- Test: `shared/countrylock-bundle.test.ts`

**Interfaces:**
- Produces: `ClRouterDesired`, `ClBridgeDesired`, `ClIpAddressDesired`, `ClDhcpServerDesired`, `ClDhcpNetworkDesired`, `ClNat` (tipe baru); `ClProfile.nat: ClNat`; `ClSettings.routerDesired: ClRouterDesired`; `ClSettings.schema: 3`; `computeIpPool(subnet: string, exclude: string[]): string`; `DISCARD_NAMES: readonly string[]`.
- Consumes: tidak ada (dasar paling bawah paket kerja ini).

- [ ] **Step 1: Tulis tipe baru**

```ts
export interface ClBridgeDesired { name: string }
export interface ClIpAddressDesired { address: string; bridge: string }
export interface ClDhcpServerDesired {
  name: string; bridge: string; poolLabel: 'all' | 'mikrotik-only'; leaseTime: string;
}
export interface ClDhcpNetworkDesired { network: string; gateway: string }
export interface ClRouterDesired {
  bridges: ClBridgeDesired[];
  addresses: ClIpAddressDesired[];
  dhcpServers: ClDhcpServerDesired[];
  dhcpNetworks: ClDhcpNetworkDesired[];
}
export interface ClNat {
  srcNat: { dstAddress: string; outInterface: string; toAddresses: string } | null;
  dstNat: { dstAddress: string; toAddresses: string } | null;
}
export const DISCARD_NAMES = ['BridgeMikrotik', 'BridgeNet', 'pool1', 'dhcp_pool3'] as const;
```

Tambahkan `nat: ClNat` ke `ClProfile`, `routerDesired: ClRouterDesired` ke `ClSettings`, dan ubah `ClSettings.schema` dari `2` menjadi `3`.

- [ ] **Step 2: Tulis `computeIpPool`**

```ts
/** Rentang RouterOS (`ranges=`) untuk subnet CIDR dikurangi alamat yang dikecualikan (di luar subnet diabaikan). */
export function computeIpPool(subnet: string, exclude: string[]): string
```
Hitung dari CIDR (`192.168.88.0/24`-style, atau alamat/prefix seperti `192.168.88.2/24`): netmask dari prefix, host pertama/terakhir dalam subnet, kecualikan IP (tanpa prefix) dari `exclude` yang jatuh di rentang itu, hasilkan RouterOS `ranges=` berupa satu rentang penuh atau potongan-potongan dipisah koma mengelilingi IP yang dikecualikan (pola persis `.rsc` asli: `.1,.3-.49,.51-.254` untuk subnet `.0/24` yang mengecualikan `.2` dan `.50`). Tanpa pengecualian jatuh di subnet = satu rentang penuh `host-pertama-host-terakhir`.

- [ ] **Step 3: Tulis tes `computeIpPool`**

Tabel kasus: paritas dengan DUA pool nyata `.rsc` (pool `ALL` dari subnet `192.168.88.0/24` dikecualikan `.2`,`.50` → `1,3-49,51-254`; pool `"MIKROTIK ONLY"` dikecualikan hanya `.2` kalau begitu definisinya — **sesuaikan definisi tepat dari `.rsc` di `D:\Project\qc-backup\router-jump-2026-12-04\konfigurasi\qc-sebelum-uji-20261204.rsc` baris pool, jangan menebak**); tanpa pengecualian jatuh di subnet → rentang penuh; pengecualian di luar subnet diabaikan.

- [ ] **Step 4: Jalankan tes**

Run: `bun run --cwd shared test countrylock-bundle` (atau `bun test shared/countrylock-bundle.test.ts` dari akar bila `shared` tak punya `package.json` sendiri — cek dulu).
Expected: PASS untuk tes baru, tes lama TETAP HIJAU (tidak ada yang berubah perilakunya).

- [ ] **Step 5: Parser — perluas `parseProfile`, `parseRouterNetwork`, dan `parseSettingsLenient`**

Tulis `parseNat(node, where): ClNat` (tiap sub-objek `srcNat`/`dstNat` opsional — `null` bila key tak ada; bila ada, semua field teksnya wajib non-kosong, tanpa karakter kontrol) dan `parseRouterDesired(root, where): ClRouterDesired` (tiap larik opsional, bawaan `[]` bila key tak ada di root — INILAH yang membuat skema 2 lama otomatis berisi default kosong tanpa fungsi upgrade terpisah; `bridge: string` pada address/dhcpServer TIDAK divalidasi harus ada di `bridges[]` di sini — itu urusan `validateDraft`, Task 2, karena bagian ini hanya parsing bentuk, bukan konsistensi antar-bagian).

`parseSettingsLenient`: ganti `if (root.schema !== 2) throw ...` menjadi menerima `2` ATAU `3`; panggil `parseRouterDesired`/`parseNat` pada SEMUA input (2 maupun 3 — sama-sama lewat jalur default-kosong-bila-tak-ada), dan SELALU kembalikan `{ schema: 3, ... }`.

- [ ] **Step 6: Tulis tes parser**

Kasus: JSON skema 2 TANPA `routerDesired`/`nat` → hasil `schema: 3` dengan `routerDesired` semua larik kosong dan tiap `nat` `{srcNat:null,dstNat:null}`; JSON skema 3 LENGKAP → terbaca utuh apa adanya; `nat.srcNat` ada tapi field kosong → galat jelas; skema 1 → TETAP `SETTINGS_V1_MESSAGE` (tak berubah).

- [ ] **Step 7: Jalankan tes, commit**

Run: tes Step 4 lagi (sekalian).
Expected: PASS semua.

```bash
git add shared/countrylock-bundle.ts shared/countrylock-bundle.test.ts
git commit -m "feat(countrylock): tambah routerDesired dan nat ke skema settings (schema 3)"
```

---

## Task 2: Validasi draf — nama dibuang, cek silang alamat router, NAT ganda

**Files:**
- Modify: `shared/countrylock-bundle.ts` (fungsi `validateDraft`, sekitar baris 887-1084)
- Test: `shared/countrylock-bundle.test.ts`

**Interfaces:**
- Consumes: `DISCARD_NAMES`, `ClRouterDesired`, `ClNat` (Task 1).
- Produces: kode isu baru `ROUTER_DESIRED_DISCARDED_NAME`, `ROUTER_IP_NOT_IN_ADDRESSES`, `NAT_DST_ADDRESS_DUPLICATE`, `ROUTER_DESIRED_BRIDGE_UNKNOWN` pada `ClIssue.code` (tipe `ClIssue.code` sudah `string`, tak perlu diubah).

- [ ] **Step 1: Tulis tes gagal untuk empat pemeriksaan baru**

Empat kasus di `countrylock-bundle.test.ts`: (a) `routerDesired.bridges` memuat `BridgeMikrotik` → error `ROUTER_DESIRED_DISCARDED_NAME`; (b) `router.ip` = `192.168.88.2` tapi `routerDesired.addresses` kosong atau tak memuat `192.168.88.2/...` → error `ROUTER_IP_NOT_IN_ADDRESSES`; (c) dua profil, keduanya `nat.dstNat.dstAddress = '192.168.88.50'` → error `NAT_DST_ADDRESS_DUPLICATE` pada profil kedua; (d) `routerDesired.addresses[0].bridge = 'BridgeTypo'` padahal `routerDesired.bridges` hanya memuat `BridgeAll` → error `ROUTER_DESIRED_BRIDGE_UNKNOWN` (uji juga untuk `dhcpServers[].bridge`).

- [ ] **Step 2: Jalankan tes, pastikan gagal (fungsi belum ada)**

Run: `bun test shared/countrylock-bundle.test.ts -t "ROUTER_DESIRED_DISCARDED_NAME|ROUTER_IP_NOT_IN_ADDRESSES|NAT_DST_ADDRESS_DUPLICATE|ROUTER_DESIRED_BRIDGE_UNKNOWN"` (sesuaikan filter dengan runner yang dipakai proyek, `bun:test`).
Expected: FAIL (empat assersi baru tak terpenuhi).

- [ ] **Step 3: Implementasikan empat pemeriksaan di `validateDraft`**

Di blok "Dokumen pengaturan" (setelah `parsed.settings` berhasil diurai, sejajar dengan pemeriksaan `PROFILE_DUPLICATE`/`PROFILE_BRAND_UNKNOWN` yang sudah ada):
- Iterasi `routerDesired.bridges`+`dhcpServers` (field `.name`): bila ada di `DISCARD_NAMES` → `error`, `code: 'ROUTER_DESIRED_DISCARDED_NAME'`, pesan sebut nama dan "sudah diputuskan dibuang".
- Hitung alamat tanpa prefix dari `router.ip`; cocokkan terhadap `routerDesired.addresses[].address` (tanpa prefix juga) — TIDAK ADA yang cocok → `error`, `code: 'ROUTER_IP_NOT_IN_ADDRESSES'`.
- Kumpulkan semua `dstNat.dstAddress`+`srcNat.dstAddress` non-null dari SEMUA profil; nilai yang muncul di LEBIH dari satu profil → `error` pada profil KEDUA dan seterusnya, `code: 'NAT_DST_ADDRESS_DUPLICATE'`.
- Kumpulkan nama bridge yang ADA (`routerDesired.bridges[].name`); untuk tiap `addresses[].bridge`/`dhcpServers[].bridge` yang TIDAK ADA di himpunan itu → `error`, `code: 'ROUTER_DESIRED_BRIDGE_UNKNOWN'`, pesan sebut nama bridge yang dirujuk.

- [ ] **Step 4: Jalankan tes, pastikan lolos**

Run: tes Step 2 lagi.
Expected: PASS.

- [ ] **Step 5: Jalankan seluruh tes `countrylock-bundle.test.ts`, commit**

Run: `bun test shared/countrylock-bundle.test.ts`
Expected: PASS semua (lama dan baru).

```bash
git add shared/countrylock-bundle.ts shared/countrylock-bundle.test.ts
git commit -m "feat(countrylock): validasi nama dibuang, cek silang router.ip, dan NAT ganda"
```

---

## Task 3: Perluas `routerHash` di `server/src/modules/countrylock/bundle-service.ts`

**Files:**
- Modify: `server/src/modules/countrylock/bundle-service.ts` (fungsi `computeHashes`, baris 130-154)
- Test: berkas tes `bundle-service` yang sudah ada (cari nama persisnya — kemungkinan `server/src/modules/countrylock/bundle-service.test.ts`).

**Interfaces:**
- Consumes: `ClRouterDesired`, `ClNat`, `parseSettingsFile` (sudah mengeluarkan skema 3 setelah Task 1).
- Produces: tak ada tipe baru — hanya memperluas ISI hash `credentials` yang sudah ada.

- [ ] **Step 1: Baca tes `computeHashes`/`routerHash` yang sudah ada**

Cari dan baca tes yang menguji `routerHash` berubah saat `router.ip`/`username`/`password`/`interfaceBridge` berubah (pola yang akan ditiru).

- [ ] **Step 2: Tulis tes gagal — `routerHash` berubah saat `routerDesired` atau `nat` berubah**

Dua kasus baru meniru pola Step 1: ubah `routerDesired.bridges` saja (field lain tetap) → `routerHash` berbeda; ubah `profiles[0].nat` saja → `routerHash` berbeda. Juga satu kasus negatif: mengubah URUTAN profil tanpa mengubah isinya → `routerHash` TETAP SAMA (membuktikan pengurutan `brandId` bekerja).

- [ ] **Step 3: Jalankan tes, pastikan gagal**

Run: (tes relevan, nama berkas dari Step 1)
Expected: FAIL pada dua kasus baru (kasus urutan profil mungkin sudah lolos kebetulan — perhatikan).

- [ ] **Step 4: Implementasi**

Di `computeHashes`, setelah baris yang membaca `const { ip, username, password, interfaceBridge } = parsed.settings.router;`, tambahkan:

```ts
const natEntries = parsed.settings.profiles
  .map((profile) => ({ brandId: profile.brandId, nat: profile.nat }))
  .sort((a, b) => compareText(a.brandId, b.brandId));
credentials = await sha256Hex(
  JSON.stringify({
    ip, username, password, interfaceBridge,
    routerDesired: parsed.settings.routerDesired,
    nat: natEntries,
  }),
);
```

(`compareText` sudah ada di berkas ini, baris 120.)

- [ ] **Step 5: Jalankan tes, pastikan lolos, commit**

Run: tes Step 3 lagi, lalu seluruh berkas tes `bundle-service`.
Expected: PASS semua.

```bash
git add server/src/modules/countrylock/bundle-service.ts <berkas-tes>
git commit -m "fix(countrylock): routerHash ikut berubah saat routerDesired atau nat berubah"
```

---

## Task 4: Form admin web — bagian "Konfigurasi Router" di `settings-form.tsx`

**Files:**
- Modify: `web/src/modules/countrylock-admin/components/settings-form.tsx`, `web/src/modules/countrylock-admin/lib/default-settings.ts` (tambah default `routerDesired: {bridges:[],addresses:[],dhcpServers:[],dhcpNetworks:[]}` di `defaultSettings()`)
- Test: `web/src/modules/countrylock-admin/components/settings-form.test.tsx` (sudah ada)

**Interfaces:**
- Consumes: `ClRouterDesired`, `computeIpPool` (Task 1); `Select` (`web/src/components/select.tsx`, sudah ada); `FormSection` (sudah ada).
- Produces: tak ada interface baru untuk task lain — ini ujung rantai (admin menyunting, server memvalidasi saat simpan lewat `clFiles.save` yang sudah ada, tak ada rute baru).

- [ ] **Step 1: Baca `settings-form.test.tsx` yang sudah ada untuk pola tes form ini**

Pahami bagaimana tes menyuntik `fileQueryOptions`/`filesQueryOptions`/`useSaveFile` palsu, supaya tes baru konsisten.

- [ ] **Step 2: Tulis tes gagal — render bagian baru dan Simpan menyertakan `routerDesired`**

Render form dengan `settings.json` BERISI `routerDesired` kosong (skema 2 lama, lewat `readServerSettings` yang sudah bisa membaca skema 2); tambah satu baris bridge lewat UI; submit; assert payload `save.mutate` memuat `routerDesired.bridges` berisi satu entri dan `schema: 3` di teks JSON yang dikirim.

- [ ] **Step 3: Jalankan tes, pastikan gagal**

Run: `bunx vitest run web/src/modules/countrylock-admin/components/settings-form.test.tsx`
Expected: FAIL (bagian UI belum ada).

- [ ] **Step 4: Implementasi bagian "Konfigurasi Router" di `settings-form.tsx`**

Tambah `FormSection title="Konfigurasi Router"` setelah "Jaringan komputer" berisi SUB-BAGIAN sederhana (daftar baris tambah/hapus, pola array-state inline seperti `upsertProfile` di `profiles.ts` tapi untuk larik di dalam satu dokumen, bukan antar-berkas):
- **Bridge**: daftar nama (TextField per baris + tombol hapus + "Tambah bridge").
- **IP Address**: daftar `{address, bridge}` — `address` TextField, `bridge` `Select` berisi opsi dari daftar nama bridge saat ini di form state.
- **DHCP Server**: daftar `{name, bridge, poolLabel, leaseTime}` — `bridge` `Select` sama; `poolLabel` `Select` dua opsi (`all`→"Semua", `mikrotik-only`→"Khusus Mikrotik"); IP Pool DITAMPILKAN READ-ONLY di sebelah baris (teks hasil `computeIpPool` dari subnet DHCP Network yang `bridge`-nya sama, dikecualikan semua `addresses`+`network.computerIp` — bila tak ada DHCP Network cocok, tampilkan "—").
- **DHCP Network**: daftar `{network, gateway}`.

- [ ] **Step 5: Jalankan tes, pastikan lolos**

Run: tes Step 3 lagi.
Expected: PASS.

- [ ] **Step 6: Jalankan seluruh tes berkas ini dan typecheck, commit**

Run: `bunx vitest run web/src/modules/countrylock-admin/components/settings-form.test.tsx` lalu `bun run --cwd web typecheck` (atau perintah typecheck proyek yang relevan — cek `package.json` web bila nama skripnya beda).
Expected: PASS, tanpa galat tipe.

```bash
git add web/src/modules/countrylock-admin/components/settings-form.tsx web/src/modules/countrylock-admin/lib/default-settings.ts web/src/modules/countrylock-admin/components/settings-form.test.tsx
git commit -m "feat(countrylock-admin): form bagian Konfigurasi Router (bridge, IP, pool, DHCP)"
```

---

## Task 5: Form admin web — bagian "NAT" di `profile-form-page.tsx`

**Files:**
- Modify: `web/src/modules/countrylock-admin/components/profile-form-page.tsx`, `web/src/modules/countrylock-admin/lib/default-settings.ts` (tambah `nat: {srcNat:null,dstNat:null}` di `defaultProfile()`)
- Test: `web/src/modules/countrylock-admin/components/profile-form-page.test.tsx` (cari nama persis bila ada, atau tes setara untuk komponen ini)

**Interfaces:**
- Consumes: `ClNat` (Task 1).
- Produces: tak ada — ujung rantai, sama dengan Task 4.

- [ ] **Step 1: Baca tes form profil yang sudah ada untuk pola**

Pahami struktur tes (kemungkinan mirip `settings-form.test.tsx`, memakai `useSettingsDocument`).

- [ ] **Step 2: Tulis tes gagal — render bagian NAT dan Simpan menyertakan `nat`**

Isi field src-nat (`dstAddress`, `outInterface`, `toAddresses`) dan dst-nat (`dstAddress`, `toAddresses`) untuk satu profil; submit; assert payload memuat `profiles[].nat.srcNat`/`dstNat` terisi, dan profil dengan field dikosongkan kembali mengirim `null`.

- [ ] **Step 3: Jalankan tes, pastikan gagal**

Run: tes dari Step 1 (nama berkas sesuai yang ditemukan).
Expected: FAIL.

- [ ] **Step 4: Implementasi bagian "NAT" di `profile-form-page.tsx`**

`FormSection title="NAT"` (opsional — checkbox "Profil ini perlu NAT" yang menampilkan/menyembunyikan dua sub-bagian src-nat/dst-nat; mengosongkan checkbox menulis `null` untuk keduanya; pola TextField yang sama dengan bagian lain di berkas ini).

- [ ] **Step 5: Jalankan tes, pastikan lolos, commit**

Run: tes Step 3 lagi, lalu seluruh berkas tes komponen ini dan typecheck web.
Expected: PASS, tanpa galat tipe.

```bash
git add web/src/modules/countrylock-admin/components/profile-form-page.tsx web/src/modules/countrylock-admin/lib/default-settings.ts <berkas-tes>
git commit -m "feat(countrylock-admin): form bagian NAT per profil Merk"
```

---

## Task 6: Fragmen changelog dan ringkasan CLAUDE.md

**Files:**
- Create: `server/changelog.d/20261210-router-desired-state-langkah1.md`, `desktop/changelog.d/20261210-router-desired-state-langkah1.md` (perubahan `shared/` dihitung KEDUANYA per CLAUDE.md)
- Modify: `CLAUDE.md` (bullet "Bundel Country Lock" — sebut skema 3)

**Interfaces:** tak ada (dokumentasi).

- [ ] **Step 1: Tulis fragmen changelog**

Satu baris tiap komponen, gaya commit `feat(countrylock): tambah routerDesired dan nat ke skema settings (schema 3)`.

- [ ] **Step 2: Perbarui bullet "Bundel Country Lock" di `CLAUDE.md`**

Tambah kalimat singkat: skema `ClSettings` sekarang 3 (`routerDesired` + `ClProfile.nat`), rujuk `2026-12-10-country-lock-router-desired-state-design.md`.

- [ ] **Step 3: Jalankan `bun run changelog validate server desktop`, commit**

Run: `bun run changelog validate server`, `bun run changelog validate desktop`
Expected: PASS.

```bash
git add server/changelog.d/20261210-router-desired-state-langkah1.md desktop/changelog.d/20261210-router-desired-state-langkah1.md CLAUDE.md
git commit -m "docs(countrylock): fragmen changelog dan ringkasan CLAUDE.md skema routerDesired"
```
