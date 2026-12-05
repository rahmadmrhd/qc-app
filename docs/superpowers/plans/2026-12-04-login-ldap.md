# Login LDAP dan Akses Otomatis per Grup: Rencana Implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> Instruksi pemilik di `CLAUDE.md` global **menggantikan** review per task dari `subagent-driven-development`: satu putaran implementasi, satu review akhir independen, lalu putaran perbaikan. Task di sini hampir berurutan (tiap task memakai antarmuka task sebelumnya), jadi pengerjaan paralel tidak banyak membantu.

**Goal:** Pengguna dapat masuk ke QC App dengan akun LDAP kantor, dan anggota grup LDAP yang didaftarkan admin mendapat akun otomatis.

**Architecture:** Modul server baru `server/src/modules/ldap/` memegang semua urusan LDAP di balik antarmuka `LdapDirectory` yang disuntik lewat `Env.LDAP` (ada = LDAP aktif). Login LDAP menerbitkan sesi atau kode desktop yang sama dengan alur Google. Aturan grup dan tautan identitas disimpan di dua tabel baru; pemeriksaan berkala menjadi satu langkah `schedulerTick`.

**Tech Stack:** Bun, Hono, MariaDB, `ldapts` 9.3.6, React + TanStack.

**Spec:** `docs/superpowers/specs/2026-12-04-login-ldap-design.md` (disetujui 2026-12-04). Baca bersama rencana ini.

## Global Constraints

- Branch `feat/ldap-login` dari `origin/dev`. Commit bergaya `tipe(area): ringkasan`, diakhiri `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Jangan push atau membuat PR tanpa izin pemilik.
- Tanpa `LDAP` di `Env`, perilaku sekarang tidak berubah sedikit pun (`AUTH_METHODS` kosong = `google`).
- Password tidak pernah di-trim, disimpan, dicatat, dimasukkan ke pesan galat, atau lewat jembatan desktop. `LDAP_BIND_PASSWORD` hanya di closure klien.
- Pemeriksaan sertifikat TLS tidak dapat dimatikan.
- Migrasi expand-only; kontrak API kompatibel mundur (field DTO baru opsional); id baris lewat `newId()`.
- Aturan repo di `CLAUDE.md` berlaku: `liveWhere`/`deleted_at` pada kueri `users`, `roles`, `locations`, `business_units`; field relasi memakai `LinkField`; halaman memakai kit CRUD; tanpa `<select>` bawaan.
- Pesan persis dari spek: `Email atau password salah`; `Email belum terdaftar. Hubungi admin`; `Server login tidak dapat dihubungi. Coba lagi`.
- Bawaan batas: 5 per email+IP / 15 menit, 30 per IP / 10 menit, 20 per email / 15 menit; penahan massal 3 akun dan 20%.
- Tes server butuh `bun run db:tunnel` hidup; jalankan per area. `bun run check` penuh hanya di akhir.

## Review Focus

1. Email diketik dengan huruf besar atau spasi pinggir: harus masuk ke akun yang sama (Task 4).
2. Password berawalan atau berakhiran spasi: dikirim ke LDAP apa adanya (Task 5).
3. Atribut grup berisi nol, satu (teks), atau banyak nilai (array), dan DN berkoma atau berhuruf non-ASCII: selalu jadi `string[]` utuh (Task 1).
4. `objectGUID` biner yang bukan UTF-8: ID stabil antar pembacaan (Task 1).
5. Peramban sudah masuk sebagai orang lain lalu login desktop: kode desktop untuk akun yang diketik, cookie sesi web tidak berubah (Task 5).

---

### Task 1: Klien LDAP dan bukti library berjalan di Bun

**Files:**
- Create: `server/src/modules/ldap/directory.ts`, `server/src/modules/ldap/client.ts`, `server/src/modules/ldap/client.test.ts`, `server/src/modules/ldap/client.integration.test.ts`, `deploy/ldap-test/seed.ldif`, `deploy/ldap-test/README.md`, `.github/actions/ldap/action.yml`
- Modify: `server/package.json` (`ldapts` dipatok `9.3.6`), `bun.lock`, `.github/workflows/ci.yml`, `scripts/ci-changes.ts` (+ tesnya), `scripts/ci-workflows.test.ts`, `docs/ci-cd.md`

**Interfaces — Produces:**

```ts
// directory.ts
export interface LdapEntry { dn: string; id: string; emails: string[]; name: string; groups: string[] }
export interface LdapDirectory {
  searchByLogin(login: string): Promise<LdapEntry[]>;        // pakai userFilter; sizeLimit 2
  countByEmail(email: string): Promise<number>;              // filter polos (<emailAttribute>=email) di seluruh baseDn; maks. 2
  verifyPassword(dn: string, password: string): Promise<boolean>; // false = kredensial ditolak
}
export class LdapUnavailableError extends Error {}           // semua galat lain; tanpa password/DN bind di pesan
// client.ts
export interface LdapSettings {
  url: string; startTls: boolean; caFile: string; bindDn: string; bindPassword: string; baseDn: string;
  userFilter: string; idAttribute: string; emailAttribute: string; nameAttribute: string; groupAttribute: string;
}
export function createLdapDirectory(settings: LdapSettings, createClient?: LdapClientFactory): LdapDirectory;
export function toLdapEntry(raw: Record<string, unknown>, settings: LdapSettings): LdapEntry;
export function fillUserFilter(filter: string, login: string): string; // ganti SEMUA {login} dengan Filter.escape(login)
```

- [ ] **Step 1: Tes unit yang gagal** (`client.test.ts`, klien palsu lewat `createClient`):
  - `fillUserFilter('(mail={login})', 'a*)(uid=*')` menghasilkan `(mail=a\2a\29\28uid=\2a)`.
  - `toLdapEntry`: atribut grup tak ada → `[]`; teks tunggal → satu elemen; array tetap utuh; DN `CN=Gudang\, Timur,OU=Grup,DC=x` tidak dipecah.
  - `objectGUID` berupa Buffer `[0xff,0x00,0x81,…16 byte]` → `id` = base64 yang sama pada dua pembacaan; `entryUUID` teks dipakai apa adanya; id tak ada → `id === ''`.
  - `verifyPassword(dn, '')` mengembalikan `false` tanpa memanggil `bind`.
  - Galat bind selain `InvalidCredentialsError` → `LdapUnavailableError`, dan `String(error)` tidak memuat password.
  - `startTls: true` memanggil `startTLS` sebelum `bind`; `rejectUnauthorized` tidak pernah `false`.
- [ ] **Step 2:** `bun run --cwd server test src/modules/ldap/client` → FAIL (modul belum ada).
- [ ] **Step 3:** Tambah `ldapts@9.3.6`, implementasikan. Satu `Client` per operasi, selalu `unbind` di `finally`, `connectTimeout` dan `timeout` 5000 ms. Atribut diminta eksplisit (`entryUUID` dan `memberOf` adalah atribut operasional); `explicitBufferAttributes` untuk `objectGUID`.
- [ ] **Step 4:** Jalankan lagi → PASS.
- [ ] **Step 5: Tes integrasi** (`client.integration.test.ts`, dilewati bila env `QC_TEST_LDAP_URL` kosong): terhadap LDAP uji dari `seed.ldif`, buktikan `ldaps://` dan StartTLS dengan CA uji, bind akun baca, `searchByLogin`, `countByEmail`, `verifyPassword` benar/salah, `memberOf` terbaca, dan `entryUUID` terbaca. Sertifikat tanpa CA → `LdapUnavailableError`.
- [ ] **Step 6:** Aksi lokal `.github/actions/ldap` (pola `.github/actions/mariadb`: `docker run`, image dipatok digest) dan job `ldap` di `ci.yml`. Image WAJIB: overlay `memberOf`, `entryUUID`, LDAPS dan StartTLS; kandidat pertama OpenLDAP (`osixia/openldap`). `seed.ldif`: akun baca, `qc.aktif@ldap-uji.test`, `gudang.aktif@ldap-uji.test`, `tanpagrup@ldap-uji.test`, grup `QC-Inspector` dan `Warehouse`. Password uji ditulis di `deploy/ldap-test/README.md` sebagai nilai lokal, bukan rahasia. **Repo ini publik**: `seed.ldif` dan password itu hanya untuk CI dan lokal, tidak pernah dipakai staging; tulis larangan itu di README.
- [ ] **Step 7: Commit** `feat(server): klien LDAP di balik antarmuka LdapDirectory`.
- [ ] **Step 8: Gerbang.** Komputer pengembang tidak punya Docker: bukti integrasi datang dari GitHub Actions lewat draft PR ke `dev` (**minta izin pemilik untuk push dan membuka draft PR; jangan di-merge**; sertakan fragmen changelog server dari Task 10 lebih awal agar check `fragmen` lulus). Task 2 dan seterusnya dimulai setelah job `ldap` hijau. Bila `ldapts` gagal di Bun, **berhenti dan laporkan ke pemilik** (spek §14).

---

### Task 2: Konfigurasi dan `Env`

**Files:**
- Create: `server/src/modules/ldap/config.ts`, `server/src/modules/ldap/config.test.ts`
- Modify: `server/src/config.ts` (+ tesnya), `server/src/core/env.ts`, `server/src/server.ts`, `deploy/compose.yml`, `deploy/.env.example`, `server/.env.example`

**Interfaces:**
- Consumes: `LdapSettings`, `createLdapDirectory` (Task 1).
- Produces:

```ts
export interface LdapPolicy {
  emailDomains: string[]; limitEmailIp: number; limitIp: number; limitEmail: number;
  sweepHoldCount: number; sweepHoldPercent: number;
}
export interface LdapRuntime { directory: LdapDirectory; policy: LdapPolicy }
export interface AuthConfig { google: boolean; ldap: { settings: LdapSettings; policy: LdapPolicy } | null }
export function readAuthConfig(get: (name: string) => string): { auth: AuthConfig; problems: string[] };
// Config.auth: AuthConfig; Env.AUTH_GOOGLE?: boolean (undefined = true); Env.LDAP?: LdapRuntime
```

- [ ] **Step 1: Tes yang gagal:**
  - Kosong → `{ google: true, ldap: null }`, `OAUTH_*` tetap wajib.
  - `AUTH_METHODS=ldap` tanpa `OAUTH_*` lolos `loadConfig`; `AUTH_METHODS=saml` → problem.
  - `LDAP_TYPE=ad` tanpa filter → `userFilter === '(&(mail={login})(!(userAccountControl:1.2.840.113556.1.4.803:=2)))'`, `idAttribute === 'objectGUID'`.
  - `openldap` → `idAttribute === 'entryUUID'` dan `LDAP_USER_FILTER` wajib; `custom` mewajibkan filter dan `LDAP_ID_ATTRIBUTE`.
  - Filter tanpa `{login}` → problem. `ldap://` tanpa `LDAP_STARTTLS` atau `LDAP_ALLOW_PLAINTEXT` → problem.
  - Problem hanya menyebut nama variabel; `LDAP_BIND_PASSWORD` sentinel tidak muncul di `ConfigError.message`.
  - `LDAP_EMAIL_DOMAINS=' Kantor.co.id ,x.test'` → `['kantor.co.id','x.test']`; bawaan batas 5/30/20 dan 3/20.
- [ ] **Step 2:** `bun run --cwd server test src/modules/ldap/config src/config` → FAIL.
- [ ] **Step 3:** Implementasikan. `OAUTH_CLIENT_ID`/`OAUTH_CLIENT_SECRET` keluar dari `REQUIRED`, diwajibkan bila `auth.google`. `envFromConfig` mengisi `AUTH_GOOGLE` dan `LDAP` (`createLdapDirectory` membaca `caFile` saat dibuat; berkas hilang menggagalkan start). Tambah semua variabel di compose (`environment:` eksplisit) dan kedua `.env.example`.
- [ ] **Step 4:** Tes di atas ditambah `src/deploy-files` → PASS.
- [ ] **Step 5: Commit** `feat(server): konfigurasi AUTH_METHODS dan LDAP_*`.

---

### Task 3: Aturan grup murni, migrasi, dan repo

**Files:**
- Create: `shared/ldap.ts`, `shared/ldap.test.ts`, `server/migrations/0052_login_ldap.sql` (pakai nomor bebas berikutnya setelah `git fetch`), `server/src/modules/ldap/repo.ts`, `server/src/modules/ldap/repo.test.ts`

**Interfaces — Produces:**

```ts
// shared/ldap.ts
export const LDAP_LIMITS = { loginMax: 254, passwordMax: 256, groupValueMax: 512, descriptionMax: 255, rulesMax: 100 } as const;
export type LdapOrigin = 'manual' | 'rule';
export function groupKey(value: string): string;                      // trim + toLowerCase
export function matchingRules<T extends { groupValue: string }>(groups: readonly string[], rules: readonly T[]): T[];
export function mergeRulePackages(
  packages: readonly { assignments: Assignment[]; buAssignments: BuAssignment[] }[],
): { assignments: Assignment[]; buAssignments: BuAssignment[] };    // gabungan roleIds per locationId/buId; null kunci tersendiri
// repo.ts
export interface LdapLink { email: string; ldapId: string; login: string; origin: LdapOrigin; ruleIds: string[]; linkedAt: string; updatedAt: string }
export interface LdapRuleRecord { id: string; groupValue: string; description: string; assignments: Assignment[]; buAssignments: BuAssignment[]; createdAt: string; updatedAt: string; updatedBy: string }
export function findLinkByEmail(env, email): Promise<LdapLink | null>;
export function findLinkByLdapId(env, ldapId): Promise<LdapLink | null>;
export function listLinks(env): Promise<LdapLink[]>;
export function insertLinkStmt(db, link): DbStatement;  updateLinkStmt(db, link): DbStatement;  deleteLinkStmt(db, email): DbStatement;
export function listRules(env): Promise<LdapRuleRecord[]>;
export function insertRuleStmt(db, rule: LdapRuleRecord): DbStatement;  updateRuleStmt(db, rule): DbStatement;  deleteRuleStmt(db, id: string): DbStatement;
```

Skema (spek §11): `ldap_links` (`email` PK, `ldap_id` unik `ldap_links_ldap_id`, `login`, `origin`, `rule_ids`, `linked_at`, `updated_at`) dan `ldap_group_rules` (`id` PK, `group_value`, `group_key` VARCHAR(512) unik `ldap_group_rules_key`, `description`, `assignments`, `bu_assignments`, `created_at`, `updated_at`, `updated_by`). `IF NOT EXISTS`, kolasi tabel lain.

- [ ] **Step 1: Tes yang gagal:** `matchingRules(['cn=qc-inspector,dc=x'], [{groupValue:'CN=QC-Inspector,DC=x'}])` cocok; nilai yang hanya awalan tidak cocok. `mergeRulePackages` dua paket di lokasi `L1` dengan role `[a]` dan `[a,b]` → satu entri `[a,b]`; `locationId: null` tidak bercampur dengan `L1`; hal sama untuk BU. Repo: simpan-baca tautan dan aturan; `ldap_id` ganda dan `group_key` ganda ditolak sebagai `DbError` `duplicate`.
- [ ] **Step 2:** `bun test shared/ldap.test.ts` dan `bun run --cwd server test src/modules/ldap/repo` → FAIL.
- [ ] **Step 3:** Implementasikan; perbarui snapshot migrasi yang dijaga tes bila diminta.
- [ ] **Step 4:** Ulangi, plus `bun run --cwd server test src/core/migrate` → PASS.
- [ ] **Step 5: Commit** `feat(server): tabel tautan dan aturan grup LDAP`.

---

### Task 4: Keputusan akses dan layanan login

**Files:**
- Create: `server/src/modules/ldap/decide.ts`, `limits.ts`, `login.ts` (+ tes masing-masing), `server/test-support/fake-ldap.ts`
- Modify: `server/src/core/soft-delete-pending.ts` (daftarkan kueri yang sengaja membaca user terhapus di `SOFT_DELETE_EXEMPT`, bila ada), `shared/audit.ts`

**Interfaces:**
- Consumes: Task 1–3; `insertUserStmt`, `writeAudit`, `loadAccessTables`, `hitLimit`, `limiterAddress`.
- Produces:

```ts
export function createFakeLdap(entries: (LdapEntry & { password: string; disabled?: boolean })[]): LdapDirectory & { unavailable: boolean; calls: string[] };
// decide.ts
export interface AccessFacts { superAdmin: boolean; account: 'none' | 'active' | 'blocked'; origin: LdapOrigin | null; creatorRuleIds: string[]; matchedRuleIds: string[]; packageUsable: boolean }
export type AccessDecision = 'enter' | 'create' | 'not_registered';
export function decideAccess(facts: AccessFacts): AccessDecision;
export function usablePackage(pkg: ReturnType<typeof mergeRulePackages>, tables: AccessTables): ReturnType<typeof mergeRulePackages>;
// limits.ts
export function takeLoginAttempt(env, login: string, ip: string): Promise<boolean>;   // true = terblokir; dihitung SEBELUM bind
export function refundLoginAttempt(env, login: string, ip: string): Promise<void>;    // hanya setelah login berhasil
export function clearLoginAttempts(env, login: string): Promise<void>;                // skrip darurat
// login.ts
export type LdapLoginResult = { ok: true; email: string } | { ok: false; reason: 'invalid' | 'not_registered' | 'unavailable' | 'limited' };
export function loginWithLdap(env: Env, input: { login: string; password: string; ip: string }): Promise<LdapLoginResult>;
```

Kunci `rate_limits`: `ldap-ei:<sha256(login|alamat)>`, `ldap-ip:<alamat>`, `ldap-em:<sha256(login)>`. `usablePackage` membuang role terhapus atau berizin `access` selain `none`, lokasi/BU terhapus atau nonaktif, dan entri tanpa role. Akun baru: `status 'active'`, `sharedAccount false`, `updatedBy 'system'`; user, tautan, dan audit `user.ldap_create` dalam satu `batch()`. Bentrok `users_email` saat membuat → baca ulang dan putuskan sekali lagi.

- [ ] **Step 1: Tes yang gagal.** `decideAccess` satu tes per baris tabel spek §7 butir 8 (termasuk akun `rule` yang `matchedRuleIds` tak beririsan → `not_registered`). `loginWithLdap`:
  - `' QC.Aktif@LDAP-uji.test '` masuk ke akun `qc.aktif@ldap-uji.test`.
  - Password `''` → `invalid`, `fake.calls` kosong.
  - Tak ditemukan, dua hasil, password salah, entri tanpa email sah, dua nilai email, `countByEmail` 2, domain di luar daftar, `id === ''` → semuanya `invalid`.
  - Email tertaut ke ID lain → `invalid` + audit `user.ldap_link_conflict`; ID tertaut ke email lain → sama, dan tidak ada akun baru.
  - `not_registered` tidak menyimpan tautan.
  - User nonaktif dan terhapus yang cocok aturan → `not_registered`, baris tidak berubah.
  - Dua aturan cocok → akun dengan gabungan paket, tautan `origin 'rule'` berisi dua id aturan.
  - Paket hanya berisi role berizin `access` → `not_registered`, tanpa akun.
  - `ADMIN_EMAIL` tanpa baris user → `ok`, tertaut.
  - Dua login serentak (`Promise.all`) untuk akun baru → satu baris user, keduanya `ok`.
  - Direktori `unavailable` → `unavailable`.
  - Batas: percobaan ke-6 dari IP sama → `limited`; ke-21 dari banyak IP → `limited`; login berhasil tidak menghabiskan jatah; jendela lewat (`env.clock`) → boleh lagi.
- [ ] **Step 2:** `bun run --cwd server test src/modules/ldap` → FAIL.
- [ ] **Step 3:** Implementasikan urutan spek §7 butir 2–8. Seluruh pemanggilan direktori dibatasi 10 detik; log hanya nama alasan, tanpa password.
- [ ] **Step 4:** PASS, plus `bun run --cwd server test src/core/soft-delete-guard`.
- [ ] **Step 5: Commit** `feat(server): login LDAP, tautan identitas, dan akun dari aturan grup`.

---

### Task 5: Rute `/auth`

**Files:**
- Create: `server/src/modules/auth/ldap-routes.test.ts`
- Modify: `server/src/modules/auth/routes.ts`, `server/test-support/test-env.ts` (bila perlu meneruskan `LDAP`/`AUTH_GOOGLE`)

**Interfaces:**
- Consumes: `loginWithLdap`, `createFakeLdap`, `readDesktopStart`, `issueDesktopCode`, `signSessionToken`.
- Produces (kabel yang dipakai Task 8):
  - `GET /auth/methods` → `{ google: boolean, ldap: boolean }`, `no-store`.
  - `POST /auth/ldap/login` `{ email: string, password: string, desktop?: boolean }` → 200 `{ redirect: string }`; galat berbentuk `errorEnvelope`: 400 badan salah atau login desktop kedaluwarsa, 401 salah, 403 belum terdaftar, 429 terbatas, 503 tak terjangkau; 404 bila `env.LDAP` kosong.

- [ ] **Step 1: Tes yang gagal:**
  - Web berhasil: `redirect: '/'`, cookie `qc_session` sah. Tanpa `X-Requested-With` → 403. Badan > 4 KB, email > `LDAP_LIMITS.loginMax`, atau password > `passwordMax` → 400 tanpa menyentuh direktori. Tiga pesan persis dari Global Constraints.
  - Password `' rahasia '` sampai ke `verifyPassword` apa adanya.
  - Desktop: setelah `/auth/desktop/start` (LDAP aktif → `Location: /login?desktop=1`), login dengan `desktop: true` memberi `redirect` ke `http://127.0.0.1:<port>/callback?code=…&state=…` (tanpa port: `qc://auth?…`), **tanpa** `Set-Cookie qc_session` walau permintaan membawa sesi orang lain; kode dapat ditukar di `/auth/desktop/token` menjadi token untuk email LDAP.
  - Desktop belum terdaftar → 200 `redirect` berisi `error=NOT_WHITELISTED&state=…`. Password salah → 401, cookie `qc_desktop` tetap.
  - `desktop: true` tanpa cookie → 400. `desktop` tak dikirim → cookie `qc_desktop` diabaikan.
  - `AUTH_GOOGLE false`: `/auth/login` → `/login`, `/auth/login?desktop=1` → `/login?desktop=1`, `/auth/callback` → 404.
  - Tanpa `LDAP`: semua tes auth lama tetap lulus.
- [ ] **Step 2:** `bun run --cwd server test src/modules/auth` → FAIL pada tes baru.
- [ ] **Step 3:** Implementasikan; alamat pembatas dari `c.env.clientIp`.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(server): rute login LDAP dan daftar metode login`.

---

### Task 6: API admin dan pagar izin

**Files:**
- Create: `server/src/modules/ldap/rules-service.ts`, `routes.ts`, `validate.ts`, `rest.test.ts`
- Modify: `shared/contract.ts`, `shared/api.ts`, `shared/audit.ts`, `shared/api-contract.snapshot.json` (`bun run api:snapshot`), pendaftaran rute server, `server/src/modules/access/service.ts` (`saveRoleOnce`, DTO user), `server/src/modules/auth/api.ts` (`MeDto.ldapEnabled`), `web/src/modules/access/lib/audit-actions.ts`, `web/src/modules/auth/session.ts` (field baru `MeDto`: naikkan `PERSISTED_CACHE_KEY` ke `qc.cache.v4`, versi amplopnya, dan masukkan `qc.cache.v3` ke `LEGACY_PERSISTED_CACHE_KEYS`)

**Interfaces — Produces:**

```ts
export interface LdapGroupRuleDto { id: string; groupValue: string; description: string; assignments: Assignment[]; buAssignments: BuAssignment[]; accountCount: number; updatedAt: string }
export interface SaveLdapRuleInput { id?: string; expectedUpdatedAt?: string; groupValue: string; description: string; assignments: Assignment[]; buAssignments: BuAssignment[] }
export interface DeleteLdapRuleInput { id: string; accounts?: 'deactivate' | 'detach' }
export interface LdapLookupDto { found: number; name: string; email: string; ldapId: string; groups: string[]; matchedRuleIds: string[] }
// UserDto.ldap?: { origin: LdapOrigin; linkedAt: string }   MeDto.ldapEnabled?: boolean
```

Semua rute `access: manage`: `access.ldapRules.list` (GET `/ldap-rules`), `access.ldapRules.save` (bentuk seperti `access.roles.save`), `access.ldapRules.remove` (DELETE `/ldap-rules/{id}`, query `accounts`), `access.ldap.lookup` (POST `/ldap/lookup`, `{ email }`), `access.ldap.unlink` (POST `/users/{id}/ldap-unlink`), `access.ldap.detach` (POST `/users/{id}/ldap-detach`). `lookup` saat `env.LDAP` kosong = `UNAVAILABLE`.

- [ ] **Step 1: Tes yang gagal:**
  - Simpan aturan: tanpa role → `VALIDATION`; nilai sama beda huruf → `CONFLICT`; role berizin `access` → `VALIDATION`; lokasi/BU/role divalidasi seperti penugasan user; `If-Match` basi → 412.
  - `saveRole` memberi `access: view` pada role yang dipakai aturan → `CONFLICT` `Role ini dipakai Aturan LDAP, jadi tidak boleh diberi izin Akses`.
  - Hapus aturan dengan akun aktif yang hanya terikat padanya, tanpa `accounts` → `CONFLICT` menyebut jumlahnya; `deactivate` menonaktifkan; `detach` menjadi `manual`; akun yang masih terikat aturan lain hanya kehilangan id itu.
  - `unlink` menghapus tautan; `detach` mengubah `origin`; keduanya diaudit (`user.ldap_unlink`, `user.ldap_detach`).
  - `UserDto.ldap` tidak memuat `ldapId`. Non-`manage` → `FORBIDDEN` di keenam rute.
  - Aksi `ldaprule.create|update|delete` tercatat.
- [ ] **Step 2:** `bun run --cwd server test src/modules/ldap src/modules/access` → FAIL pada tes baru.
- [ ] **Step 3:** Implementasikan (CAS `versionGuardStmt`/`runCas` seperti simpan role).
- [ ] **Step 4:** PASS; `bun test shared`; `bun run api:snapshot --check`.
- [ ] **Step 5: Commit** `feat(server): API aturan grup LDAP dan pagar izin Akses`.

---

### Task 7: Pemeriksaan berkala

**Files:**
- Create: `server/src/modules/ldap/sweep.ts`, `sweep.test.ts`
- Modify: `server/src/jobs/runner.ts`

**Interfaces — Produces:**

```ts
export interface SweepCheck { email: string; origin: LdapOrigin; outcome: 'ok' | 'missing' | 'changed' | 'left_group'; found: boolean; groupCount: number }
export type SweepVerdict =
  | { action: 'apply'; deactivate: string[] }
  | { action: 'abort'; reason: 'none_found' | 'groups_empty' }
  | { action: 'hold'; affected: string[] };
export function sweepVerdict(checks: readonly SweepCheck[], policy: Pick<LdapPolicy, 'sweepHoldCount' | 'sweepHoldPercent'>): SweepVerdict;
export function sweepLdapAccounts(env: Env): Promise<void>;
```

> Mode belajar: badan `sweepVerdict` (sekitar 10 baris) ditawarkan kepada pemilik untuk ditulis, setelah tes Step 1 ada.

- [ ] **Step 1: Tes yang gagal** (bawaan 3 / 20):

| Diperiksa | Akan dinonaktifkan | Hasil |
|---|---|---|
| 10 | 3 | `apply` |
| 10 | 4 | `hold` |
| 100 | 10 | `apply` |
| 3 | 2 | `hold` (lebih dari separuh) |
| 1 | 1 (tak ditemukan) | `apply` |
| 3 | tak satu pun ditemukan | `abort none_found` |
| 2 akun `rule` ditemukan, `groupCount` 0 | | `abort groups_empty` |

  `sweepLdapAccounts`: akun tanpa tautan dan `ADMIN_EMAIL` tidak disentuh; pencarian memakai `login` tersimpan; hilang atau email/ID berubah → nonaktif dengan audit `user.ldap_deactivate` (aktor `system`, alasan); akun `rule` yang keluar grup → nonaktif, tetapi bila nilai aturan diperbaiki → `ok`; akun `manual` tanpa grup tetap aktif; akun `rule` yang diaktifkan ulang tetap `rule`; direktori galat di akun ke-2 → tidak ada perubahan; `hold` mengirim satu surel ke `ALERT_TO` berisi daftar email, tidak lagi sebelum 12 jam; tanpa `env.LDAP` tidak berbuat apa pun.
- [ ] **Step 2:** `bun run --cwd server test src/modules/ldap/sweep` → FAIL.
- [ ] **Step 3:** Implementasikan; penonaktifan per akun dengan `versionGuardStmt`; waktu peringatan di `settings` kunci `LDAP_SWEEP_ALERT_AT`; log hanya jumlah. Daftarkan di `schedulerTick`.
- [ ] **Step 4:** PASS, plus `bun run --cwd server test src/jobs`.
- [ ] **Step 5: Commit** `feat(server): pemeriksaan berkala akun LDAP dengan pengaman massal`.

---

### Task 8: Halaman login dan teks desktop

**Files:**
- Create: `web/src/modules/auth/ldap-login.ts`, `web/src/modules/auth/components/ldap-login-form.tsx` (+ tes)
- Modify: `web/src/routes/login.tsx`, `web/src/modules/auth/components/login-panel.tsx`, `desktop-login-action.tsx`, `desktop/src/main/auth/loopback.ts`, tes yang memeriksa teks lama

**Interfaces:**
- Consumes: kabel Task 5.
- Produces: `fetchAuthMethods(): Promise<{ google: boolean; ldap: boolean }>`, `postLdapLogin(body): Promise<{ ok: true; redirect: string } | { ok: false; message: string }>` (header `X-Requested-With: qc`).

- [ ] **Step 1: Tes yang gagal:** di desktop (`getBridge()` ada) tidak ada permintaan ke `/auth/methods` (proksi desktop tidak meneruskannya) dan tidak ada peringatan; deskripsi kartunya netral `Masuk dengan akun yang sudah terdaftar.` dan label tombol tidak menyebut Google. Di peramban: hanya LDAP → form tanpa tombol Google; keduanya → form, pemisah "atau", tombol Google (`/auth/login`, atau `/auth/login?desktop=1` saat `desktop=1`); hanya Google → seperti sekarang. `/auth/methods` gagal → peringatan + "Coba lagi". `/login?desktop=1` dengan sesi aktif tidak mengalihkan. Submit mengirim password tanpa trim, tombol nonaktif selama berjalan, pesan server tampil, sukses → `window.location.assign(redirect)`. Di desktop (`getBridge()`) form tidak pernah dirender.
- [ ] **Step 2:** `bun run --cwd web test src/modules/auth` → FAIL.
- [ ] **Step 3:** Implementasikan. Input `type="email"` + `autocomplete="username"`, password `autocomplete="current-password"`, `Label required`. Deskripsi kartu menurut metode: `Masuk dengan akun Google yang sudah terdaftar.` / `Masuk dengan akun kantor.`. Teks netral: desktop web `Akun ini belum terdaftar di QC App. Minta admin mendaftarkan emailmu dulu, lalu coba masuk lagi.` dan `Login gagal. Coba masuk lagi.`; loopback `Akun ini belum terdaftar di QC App. Minta admin mendaftarkan akunnya, lalu coba masuk lagi dari QC App.` dan `Login gagal. Tutup jendela ini lalu coba masuk lagi dari QC App.`
- [ ] **Step 4:** PASS; `bun run --cwd desktop test`.
- [ ] **Step 5: Commit** `feat(web): form login LDAP di halaman login`.

---

### Task 9: Halaman Aturan LDAP dan penanda di Pengguna

**Files:**
- Create: `web/src/routes/_app/access/ldap.tsx`, `web/src/modules/access/components/ldap-rules-page.tsx`, `ldap-rule-form-dialog.tsx`, `ldap-rule-delete-dialog.tsx`, `ldap-lookup-dialog.tsx` (+ tes)
- Modify: `web/src/modules/access/queries.ts`, `schemas.ts`, `components/users-table.tsx`, `user-view.tsx`, `user-form.tsx` (pindahkan editor penugasan ke komponen bersama bila masih menyatu), `web/src/app/navigation.ts`, `route-meta-coverage.test.ts`

**Interfaces:** Consumes rute dan DTO Task 6.

- [ ] **Step 1: Tes yang gagal:** menu "Aturan LDAP" hanya bila `me.ldapEnabled` dan `access: manage`; daftar memuat nilai grup, keterangan, jumlah penugasan; form memakai editor penugasan yang sama dengan Pengguna (`LinkField`), role berizin Akses tidak ditawarkan; hapus aturan ber-akun menampilkan dua pilihan (nonaktifkan / jadikan manual); "Periksa akun" menampilkan hasil dan tombol salin nilai grup; daftar dan View Pengguna menampilkan "Dari aturan LDAP"; View Pengguna tertaut punya aksi "Lepas tautan LDAP" (konfirmasi) dan, untuk `rule`, "Lepas dari aturan" (keduanya di menu "Aksi lainnya"); akun `rule` nonaktif menjelaskan bahwa syarat grup tetap diperiksa setelah diaktifkan.
- [ ] **Step 2:** `bun run --cwd web test src/modules/access src/app` → FAIL pada tes baru.
- [ ] **Step 3:** Implementasikan dengan `ListPage`, `DataTable`, `FormDialogShell`, `ConfirmDeleteDialog`.
- [ ] **Step 4:** PASS; `bun test scripts`.
- [ ] **Step 5: Commit** `feat(web): halaman Aturan LDAP dan penanda akun LDAP`.

---

### Task 10: Skrip operator, staging, dan dokumen

**Files:**
- Create: `scripts/ldap-check.ts`, `scripts/ldap-unlock.ts` (+ tes), `docs/setup-ldap.md`, `server/changelog.d/20261204-login-ldap.md`, `desktop/changelog.d/20261204-login-ldap.md`
- Modify: `Dockerfile` (COPY kedua skrip), `deploy/compose.yml` (layanan `qc-ldap`, profil `ldap-test`, tanpa `ports`, volume data), `deploy/compose.dev.yml` (opsional, bind `127.0.0.1`), `server/src/deploy-files.test.ts`, `docs/deploy-vps.md`, `CLAUDE.md` (keputusan lokasi skrip sudah dicatat di spek §3 butir 8)

**Interfaces — Produces:** `bun /app/scripts/ldap-check.ts <email>` (cetak: koneksi, bind akun baca, jumlah entri, DN, ID, email, nama, nilai grup; keluar kode 1 bila "tidak ditemukan" atau gagal; tanpa password). `bun /app/scripts/ldap-unlock.ts <email> [--lepas-tautan]`.

- [ ] **Step 1: Tes yang gagal:** keluaran `ldap-check` dengan `createFakeLdap` untuk ditemukan, nonaktif ("tidak ditemukan"), dan tak terjangkau; tak memuat `LDAP_BIND_PASSWORD`. `ldap-unlock` menghapus kunci `ldap-em:` email itu; `--lepas-tautan` juga menghapus tautan dan menulis audit. `deploy-files.test.ts`: `qc-ldap` tanpa `ports`, di bawah profil, dan tidak memasang apa pun dari `deploy/ldap-test`.
- [ ] **Step 2:** `bun test scripts` dan `bun run --cwd server test src/deploy-files` → FAIL.
- [ ] **Step 3:** Implementasikan. `docs/setup-ldap.md`: variabel, pertanyaan IT (spek §13), pasang staging (langkah manual VPS sebelum merge; akun dan grup dibuat **tangan** di VPS lewat SSH dengan password kuat, tanpa `seed.ldif`; domain `ldap-uji.test` di `LDAP_EMAIL_DOMAINS`; profil dinyalakan lewat `COMPOSE_PROFILES=ldap-test` di `.env` staging; periksa bahwa `deploy.sh` (`pull`/`up -d`) benar menjalankan layanan berprofil itu), dan checklist server kantor (spek §12). Fragmen changelog (`- feat(auth): login akun kantor (LDAP) dan akses otomatis per grup`). Cek checklist panduan interaktif modul Akses (`module-coverage.test.ts`).
- [ ] **Step 4:** `bun run changelog validate server`, `bun run changelog validate desktop`, `bun run build`, `bun run check` → semua lulus.
- [ ] **Step 5: Commit** `docs(auth): setup LDAP, skrip operator, dan LDAP uji staging`.

---

## Setelah semua task

Satu review akhir independen atas seluruh diff (kesesuaian spek + skill `security-audit` difokuskan pada permukaan login), lalu putaran perbaikan, sesuai instruksi pemilik. Push dan PR hanya atas izin pemilik; `.env` dan `compose.yml` VPS diisi manual SEBELUM merge ke `dev`.
