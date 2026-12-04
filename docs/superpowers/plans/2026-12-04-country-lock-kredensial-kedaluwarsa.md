# Kredensial Tambahan Multi Berkedaluwarsa Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kredensial tambahan mode Multi hilang sendiri 30 menit sejak terakhir dipakai, tanpa membuat perangkat memakai password yang salah dan tanpa kehilangan akses ke perangkat yang sedang reboot.

**Architecture:** Antrean di mesin Multi berubah dari array berposisi menjadi entri ber-ID tetap dengan cap waktu `usedAt`; aturan tambah, sentuh, dan buang tetap fungsi murni di `countrylock/src/multi/credentials.ts`. Mesin menjalankan satu loop pembersihan selama antrean berisi dan melindungi entri yang dipegang perangkat di daftar atau sedang dipakai membaca info.

**Tech Stack:** TypeScript murni (`countrylock/`, `bun:test` dengan jam dan port palsu `fakes.ts`), React (panel kredensial, vitest).

**Spec:** `docs/superpowers/specs/2026-11-19-desktop-multi-device-design.md` ("Keputusan pemilik", butir 2026-12-04).

## Global Constraints

- Masa berlaku: 30 menit (`30 * 60_000` ms) sejak terakhir dipakai; pembersihan tiap 1 menit (`60_000` ms) selama aplikasi terbuka, juga saat batch tidak berjalan, dan sekali saat batch dimulai.
- "Dipakai" = ditambahkan (menambah pasangan yang sudah ada menyegarkan waktunya), dipakai membaca info perangkat dengan hasil apa pun kecuali ditolak (`PERMISSION_DENIED`), atau masih dipegang perangkat di daftar yang sudah berhasil masuk dengannya. Selama dipegang perangkat seperti itu, juga saat sedang dipakai membaca info atau meng-inject, entri tidak pernah dibuang; hitungan 30 menit baru berjalan sesudahnya. Pembacaan yang ditolak tidak memperpanjang masa berlaku. Pembacaan yang gagal tanpa penolakan (mis. perangkat sedang reboot atau tidak menjawab) dihitung dipakai agar password tidak habis saat perangkat masih dicoba; akibatnya perangkat yang terus tidak terbaca menjaga password itu selama ia di daftar, ditambah 30 menit (disetujui pemilik produk 2026-12-04; sebelumnya spek hanya menghitung pembacaan yang berhasil, sehingga nasib entri yang sedang dicoba bergantung pada waktu pembersihan). Perangkat yang pembacaan terakhirnya gagal tanpa penolakan juga memegang entri itu selama ia di daftar, juga saat ia tidak menjawab ping sehingga tidak ada pembacaan baru; pegangan itu lepas bila entrinya ditolak, perangkat pindah ke entri lain, atau perangkat dibuang dari daftar.
- Masa berlaku diperiksa juga tepat saat entri akan dipakai. Pegangan melindungi; yang memperpanjang hanya bukti perangkat masih ada: pindai lease, atau ping atau pembacaan berhasil dengan jarak tak lebih dari 60 dtk sejak bukti sebelumnya (juga saat lease tak terbaca; saat batch dihentikan hitungan mulai saat itu bagi pemegang berbukti baru). Rantai yang putus (PC tidur) hanya disambung lagi oleh pindai lease. Inject yang selesai juga memperpanjang bila sesinya di bawah 10 menit. Revisi putaran perbaikan review 2026-12-04.
- ID entri tetap; label "Antrian #N" memakai ID itu. ID 0 = kredensial bawaan profil.
- Perangkat yang membutuhkan entri yang sudah dibuang tidak pernah memakai password lain diam-diam, juga bukan bawaan: tidak di-inject, kembali memeriksa dari awal.
- Tanpa batas jumlah entri, tanpa pemisahan per Merk.
- Sandi tidak pernah sampai ke renderer, log, atau pesan galat.
- Tanpa perubahan jembatan (`BRIDGE_VERSION`, skema zod) dan tanpa kanal baru.
- `countrylock/` tetap murni: tanpa impor `node:*`, `electron`, atau ssh di `src/multi/`.

## Review Focus

1. Perangkat `ready` dibiarkan lebih dari 30 menit (tidak membaca ulang info), lalu di-inject: tetap memakai entri antreannya, bukan bawaan.
2. Perangkat hilang lebih dari 60 dtk (reboot) lalu kembali dalam 30 menit: masuk lagi dengan password antrean. Kembali sesudah 30 menit: password itu tak lagi dicoba.
3. Entri lama dibuang sementara perangkat memegang entri yang lebih baru: password dan label perangkat itu tidak bergeser.
4. Jeda panjang antar batch (PC tidur): entri basi sudah dibuang sebelum batch baru mencoba apa pun.
5. Pembacaan info yang masih berjalan saat entrinya melewati masa berlaku: entri tidak dibuang di tengah pemakaian.

## Cara menjalankan

Pola pemilik (`CLAUDE.md` global): satu agent Sonnet baru mengerjakan Task 1 dan 2 tanpa review per task, lalu satu review independen atas seluruh perubahan (kesesuaian spek dan skill `security-audit` terfokus), lalu putaran perbaikan dan satu review diff perbaikan. Bagian `CLAUDE.md` proyek dikerjakan sesi utama. Branch: `feat/country-lock-kedaluwarsa-kredensial` (dari `dev`). Push dan PR hanya sesudah disetujui pemilik.

---

### Task 1: Antrean berkedaluwarsa di mesin

**Files:**
- Modify: `countrylock/src/multi/credentials.ts`, `registry.ts`, `engine.ts`, `snapshot.ts`, `fakes.ts` (tambah `jump(ms)`: jam maju tanpa membangunkan `sleep`, meniru PC tidur), `desktop/src/main/multi/host.ts`
- Test: `countrylock/src/multi/credentials.test.ts` (ditulis ulang mengikuti signature baru), `registry.test.ts` (nama field), `engine-credentials.test.ts` (baru), `desktop/src/main/multi/host.test.ts`

**Interfaces:**
- Produces (`credentials.ts`):
  - `CREDENTIAL_TTL_MS = 30 * 60_000`, `CREDENTIAL_SWEEP_MS = 60_000`
  - `interface QueuedCredential extends Credential { id: number; usedAt: number }`
  - `credentialById(id: number, base: Credential, queue: readonly QueuedCredential[]): Credential | null` (0 = bawaan; tak ada = `null`)
  - `nextCredentialId(id: number, queue: readonly QueuedCredential[]): number | null` (ID terkecil yang lebih besar)
  - `credentialSource(id: number): string`
  - `addCredential(queue, cred, id: number, now: number): QueuedCredential[]` (tak sah = array yang sama; pasangan kembar = array baru, panjang sama, `usedAt = now`, ID tetap; baru = ditambah di ujung dengan `id`)
  - `touchCredentials(queue, ids: ReadonlySet<number>, now: number): QueuedCredential[]`
  - `pruneCredentials(queue, held: ReadonlySet<number>, now: number): QueuedCredential[]` (buang bila `now - usedAt >= CREDENTIAL_TTL_MS` dan tidak di `held`; tak ada yang dibuang = array yang sama)
- Produces (`registry.ts`): `DeviceRecord.credentialId: number` (menggantikan `credentialIndex`), `credentialHeld: boolean` (pembacaan terakhir dengan `credentialId` tidak ditolak), `credentialLost` dan `credentialsLapsed: boolean` (entri tujuan habis sebelum sempat dibaca), dan `aliveAt: number` (ping atau pembacaan berhasil terakhir yang menyambung bukti); `newDevice` mengisinya `0` / `false`, reset ke `waiting` mengisi ulang selain `aliveAt`.
- Produces (`engine.ts`): `MultiEngine.dispose(): void` = `stop()` ditambah membatalkan loop pembersihan dan mengosongkan antrean (entri yang dipakai sesi inject yang belum tertutup disimpan sampai tertutup, agar sandinya tetap disamarkan); `MultiHost.dispose()` memanggilnya (dipakai saat aplikasi keluar).
- `MultiSnapshot` dan `MultiDeviceDto` tidak berubah bentuk.

- [ ] **Step 1: Tulis tes fungsi murni yang gagal** (`credentials.test.ts`)

```ts
const MIN = 60_000;
const q = (id: number, password: string, usedAt: number) => ({ id, username: 'admin', password, usedAt });

test('ID tetap: entri yang hilang = null, berikutnya = ID terkecil yang lebih besar', () => {
  const queue = [q(2, 'b', 0), q(5, 'e', 0)];
  expect(credentialById(0, base, queue)).toEqual(base);
  expect(credentialById(5, base, queue)).toEqual({ username: 'admin', password: 'e' });
  expect(credentialById(1, base, queue)).toBeNull();
  expect(nextCredentialId(0, queue)).toBe(2);
  expect(nextCredentialId(3, queue)).toBe(5);
  expect(nextCredentialId(5, queue)).toBeNull();
});

test('pasangan kembar menyegarkan waktu tanpa entri baru', () => {
  const queue = [q(1, 'a', 0)];
  expect(addCredential(queue, { username: 'admin', password: 'a' }, 9, 5 * MIN)).toEqual([q(1, 'a', 5 * MIN)]);
});

test('buang tepat pada 30 menit, kecuali yang dipegang', () => {
  const queue = [q(1, 'a', 0), q(2, 'b', 0), q(3, 'c', MIN)];
  expect(pruneCredentials(queue, new Set(), CREDENTIAL_TTL_MS - 1)).toBe(queue);
  expect(pruneCredentials(queue, new Set([2]), CREDENTIAL_TTL_MS).map((e) => e.id)).toEqual([2, 3]);
});
```

Pertahankan kasus lama yang masih berlaku (username atau sandi kosong ditolak, antrean masukan tak diubah, sama dengan bawaan bukan kembar).

- [ ] **Step 2: Tulis tes mesin yang gagal** (`engine-credentials.test.ts`; pakai pola `setup`, `cfg`, `device` dari `engine.test.ts`)

`bun test` membatasi 5 dtk per tes dan `advance` membangunkan tiap `sleep`; untuk lompatan puluhan menit dengan perangkat di daftar, beri batas waktu per tes atau perbesar jeda palsu (`pingDelay`), jangan membuat konstanta mesin bisa diatur dari luar.

| Nama tes | Susunan | Harapan |
|---|---|---|
| `entri tak terpakai hilang sesudah 30 menit, juga tanpa batch` | `addCredential`, tanpa `start`, maju 29 menit lalu 2 menit | `credentialCount` 1, lalu 0 |
| `menambah pasangan yang sama memperpanjang` | tambah, maju 20 menit, tambah lagi, maju 20 menit | `credentialCount` 1 |
| `perangkat ready lebih dari 30 menit tetap di-inject dengan entrinya` | info hanya menerima `Q1_PW`; maju 45 menit; `injectDevice` | `calls.inject[0].cred.password === Q1_PW` |
| `reboot lebih dari 60 dtk, kembali dalam 30 menit: masuk lagi` | `ready` dengan `Q1_PW` selama > 30 menit, lease dikosongkan > 60 dtk (perangkat dibuang), maju 25 menit, lease kembali | status `ready`, `credentialSource` `Antrian #1` |
| `kembali sesudah 30 menit: password lama tak dicoba` | sama, tetapi lease kembali sesudah 31 menit | `credentialCount` 0, `credentialsExhausted` true, `readInfo` sesudah kembali hanya memakai `BASE_PW` |
| `membuang entri lama tidak menggeser yang baru` | `Q1`, maju 25 menit, `Q2` (diterima perangkat), `start`, maju 10 menit | `credentialCount` 1, `credentialSource` `Antrian #2`, inject memakai `Q2_PW` |
| `start membuang yang basi sebelum membaca perangkat` | tambah, `jump` 31 menit, `start` | tak ada `readInfo` bersandi `Q1_PW` |
| `entri yang sedang dipakai membaca info tidak dibuang` | tambah, maju 28 menit, `infoDelay` 90 dtk, `start`, perangkat hanya menerima `Q1_PW` (pembacaan `Q1` melewati menit ke-30) | sesudah pembacaan selesai: `ready`, `Antrian #1`, `credentialCount` 1 |

- [ ] **Step 3: Jalankan, pastikan gagal.** Run: `bun run --cwd countrylock test src/multi`. Expected: FAIL (fungsi dan field belum ada).

- [ ] **Step 4: Implementasi.**
  - Di `engine.ts`: penghitung ID mulai 1; dilindungi dari pembuangan = ID perangkat ber-`credentialHeld`, ID yang `readInfo`-nya sedang berjalan (penghitung per ID di sekitar panggilan port), dan ID sesi inject yang belum tertutup.
  - (Diganti pada putaran perbaikan review 2026-12-04; urutan lama "segarkan sebelum menerapkan lease dan di `stop()`" memberi 30 menit baru kepada perangkat yang dicabut selama PC tidur.) "Dilindungi" terpisah dari "disegarkan". Hasil lease diterapkan dulu, lalu hanya pemegang yang terlihat di pindai itu yang disegarkan. Ping berhasil dan pembacaan yang tidak ditolak menyegarkan hanya bila rantai buktinya belum putus (`ports.now() - max(lastSeenAt, aliveAt) <= GRACE_MS`); hanya ping dan pembacaan berhasil yang mengisi `aliveAt`. `stop()` menyegarkan pemegang yang buktinya masih baru. Sesi inject menyegarkan saat tertutup bila umurnya di bawah 10 menit.
  - Satu loop pembersihan (pola `ensureUnwrittenLoop`) hidup selama antrean berisi, tidak ikut berhenti oleh `stop()`; `start()` membersihkan sekali sebelum perangkat dibaca.
  - Penolakan izin: `credentialHeld = false` tanpa menyegarkan, maju ke `nextCredentialId`. Entri yang sedang ditunjuk sudah hilang saat memeriksa: maju ke ID berikutnya; habis = menunggu dengan pesan masa berlaku habis (bukan `Permission denied!!!`), dicoba lagi saat kredensial ditambah (revisi 2026-12-04).
  - Jalur inject: hapus cadangan `?? r.cfg.base`. Entri hilang = tidak memanggil `ports.inject`; perangkat kembali `waiting` dari ID 0 dengan baris log `Kredensial sudah kedaluwarsa, memeriksa ulang` (pengaman; tak terjangkau selama aturan pegangan benar).
  - Penyamaran log (`mask`) tetap memakai antrean yang berlaku: entri yang dibuang tak mungkin sedang dipakai, dan baris log lama sudah disamarkan saat ditulis.
  - `addCredential` mesin: hanya entri BARU yang memicu percobaan ulang perangkat yang kredensialnya habis.
  - Tes lama yang menghitung `pendingSleeps` sesudah `stop()` boleh disesuaikan untuk satu `sleep` pembersihan selama antrean berisi.

- [ ] **Step 5: Tes host** (di `describe('dispose')`): `dispose sesudah menambah kredensial tak menyisakan timer`: `multiAddCredential`, `host.dispose()`, `await fake.advance(0)`, `expect(fake.pendingSleeps).toBe(0)`.

- [ ] **Step 6: Jalankan sampai lulus.** Run: `bun run --cwd countrylock test`, `bun run --cwd countrylock typecheck`, `bun run --cwd desktop test`. Expected: PASS.

- [ ] **Step 7: Commit** `feat(countrylock): kredensial tambahan Multi kedaluwarsa sejak terakhir dipakai`.

### Task 2: Keterangan panel dan dokumen

**Files:**
- Modify: `web/src/modules/countrylock/components/multi-credential-panel.tsx`, `docs/e2e-checklist-desktop.md` (bagian J)
- Create: `server/changelog.d/20261204-kredensial-multi-kedaluwarsa.md`, `desktop/changelog.d/20261204-kredensial-multi-kedaluwarsa.md`
- Test: `web/src/modules/countrylock/components/multi-panel.test.tsx`
- Sesi utama: `CLAUDE.md` (butir "Mode Multi-Device")

**Interfaces:**
- Consumes: `CREDENTIAL_TTL_MS` dari `@countrylock/multi/credentials`.

- [ ] **Step 1: Tes gagal:** `panel menyebut masa berlaku kredensial`: `expect(screen.getByText(/kedaluwarsa 30 menit sejak terakhir dipakai/)).toBeInTheDocument()`.
- [ ] **Step 2:** Run: `bun run --cwd web test src/modules/countrylock/components/multi-panel.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Paragraf panel menjadi: "Dicoba setelah kredensial bawaan merk. Antrian kredensial: {count}. Tiap entri kedaluwarsa {menit} menit sejak terakhir dipakai. Menambah kredensial mencoba lagi perangkat yang menolak kredensial sebelumnya." Angka diturunkan dari `CREDENTIAL_TTL_MS`.
- [ ] **Step 4:** Satu baris checklist baru di bagian J: tambah kredensial, inject satu perangkat yang butuh kredensial itu, biarkan reboot lebih dari 60 dtk (masuk lagi dengan "Antrian #N"), lalu cabut semua perangkat lebih dari 33 menit (jumlah antrean 0). Fragmen changelog (satu baris di tiap berkas): `change(countrylock): kredensial tambahan Multi kedaluwarsa 30 menit sejak terakhir dipakai`.
- [ ] **Step 5:** Run: `bun run --cwd web test src/modules/countrylock`, `bun run --cwd desktop test`, `bun run qc check:fast`, `bun run changelog validate server`, `bun run changelog validate desktop`. Expected: semua PASS.
- [ ] **Step 6: Commit** `docs(countrylock): panel dan catatan masa berlaku kredensial Multi`.
