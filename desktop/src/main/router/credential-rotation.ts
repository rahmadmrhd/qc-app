// Rotasi kredensial router jump (langkah 4, urutan anti-lockout 6 langkah). Dipicu `service.ts` SETELAH probe
// reguler (sandi bundel aktif) gagal `auth-failed` -- lihat wiring di sana untuk kapan tepatnya fungsi ini dipanggil.
//
// INTI KEAMANAN (anti-lockout): `RouterCredentialStore` (Task 2) tak pernah ditimpa dengan sandi baru SEBELUM
// sandi itu TERBUKTI bekerja lewat probe REST SEKETIKA (langkah 5-6) -- bukan sekadar karena REST `/user/set`
// menjawab status sukses (§9: bentuk persis `/user/set` RouterOS 7.22 belum diverifikasi di router nyata, status
// 2xx TAK cukup dipercaya sendirian). Dan fungsi ini TAK PERNAH mencoba sandi yang tak diketahui (menebak-nebak
// login) -- hanya DUA kandidat yang pernah dicoba: sandi bundel AKTIF (yang diinginkan) dan sandi CACHE (yang
// dulu terbukti bekerja); cache kosong atau cache pun gagal = berhenti TOTAL (`unknown-credentials`), tanpa
// percobaan lain, karena percobaan lebih lanjut persis risiko penguncian diri (lockout) yang coba dihindari.
//
// (langkah 1) probe sandi bundel AKTIF -- ATAU pakai `knownFailedProbe` yang SUDAH ADA dari pemanggil (Minor #11,
//   perbaikan final putaran whole-branch, review akhir) TANPA mencoba sendiri dari nol: `service.ts` memanggil
//   fungsi ini TEPAT setelah probe reguler SENDIRI gagal `auth-failed` dengan sandi AKTIF yang SAMA (lihat wiring
//   di sana) -- mem-probe ulang di sini hanya mengulang permintaan REST yang IDENTIK dan baru saja gagal, bukan
//   "verifikasi independen" yang berarti (keadaan TETAP bisa berubah di antara dua panggilan, mis. operator lain
//   memperbaikinya lewat WinBox tepat di jendela itu -- tapi itu risiko yang SUDAH ada juga di antara langkah 1
//   dan langkah 3/5 di bawah, bukan sesuatu yang baru). TANPA `knownFailedProbe` (tes lama, atau pemanggil lain
//   yang tak punya probe siap pakai) -- probe sendiri dari nol seperti semula. Sukses -> cache disamakan (bila
//   beda), `'unchanged'` (tak ada yang perlu dirotasi: router SUDAH memakai sandi yang diinginkan). Gagal BUKAN
//   `auth-failed` (jaringan/transport/bentuk tak terduga/dibatalkan) -> `'rotation-failed'` (BUKAN
//   `'unknown-credentials'`: tak ada dasar menyimpulkan sandi mana pun benar atau salah, jadi jangan melaporkan
//   seolah masalahnya kredensial).
// (langkah 2) `auth-failed` DAN cache kosong untuk `routerIdentity` ini -> `'unknown-credentials'`, TANPA
//   mencoba sandi lain sama sekali (lihat tes `probe` dipanggil TEPAT SEKALI).
// (langkah 3) cache ADA -> probe dengan sandi CACHE. Gagal `auth-failed` (sandi AKTIF *dan* CACHE sama-sama
//   ditolak router -- genuinely tak tahu sandi mana pun yang bekerja) -> `'unknown-credentials'`. Gagal bukan
//   `auth-failed` -> `'rotation-failed'` (sama alasannya dengan langkah 1).
// (langkah 4) sandi CACHE terbukti bekerja -> tulis sandi BARU (bundel aktif) ke router lewat REST `PATCH
//   /rest/user/<.id>`, autentikasi memakai sandi CACHE (satu-satunya yang baru terbukti). `.id` dicari lewat
//   `GET /rest/user` menurut `username` (pola yang sama dengan `findPoolByName` di `apply-client.ts` -- TIDAK
//   diimpor dari sana, lihat Ruling cakupan Task 3 di laporan; hanya `sendRouterRequest`, yang SUDAH diekspor
//   `rest-client.ts`, dipakai ulang). GET/PATCH gagal (status bukan 2xx, transport gagal, atau `username` tak
//   ditemukan) -> `'rotation-failed'`, cache TAK diubah.
// (langkah 5, GENTING) REST melapor sukses -> probe SEKETIKA dengan sandi BARU untuk memverifikasi SUNGGUH
//   bekerja. Gagal (apa pun alasannya -- pada titik ini REST SUDAH melapor sukses menulis, jadi KETAKSANGGUPAN
//   memverifikasi untuk alasan apa pun adalah keadaan genting yang sama: mungkin router kini tak dapat
//   diautentikasi dengan sandi lama MAUPUN baru) -> `'unverified'`, cache TAK diubah (beda nilai dari
//   `'rotation-failed'`, walau sama-sama tak mengubah cache -- urgensinya beda, lihat `RotationOutcome` di
//   `countrylock/src/router/types.ts`).
// (langkah 6) verifikasi sukses -> `store.set(routerIdentity, {password: activePassword, at: now()})`,
//   `'rotated'`.
//
// Tak pernah melempar: kegagalan tak terduga di mana pun (probe/fetch melempar, bentuk jawaban tak terduga)
// ditangkap dan diperlakukan sebagai `'rotation-failed'` -- galat yang lolos ke `service.ts` akan menjatuhkan
// seluruh pemeriksaan router, bukan hanya rotasi.
//
// Minor #12 (perbaikan final putaran whole-branch, review akhir; dokumentasi saja, TANPA perubahan perilaku):
// mekanisme ini hanya melacak PERGANTIAN SANDI (`RouterCredentialStore` menyimpan `{password, at}` per
// `routerIdentity`), BUKAN pergantian USERNAME. Bila operator mengganti username di router (bukan lewat
// aplikasi ini, mis. lewat WinBox), `username` di sini TETAP berasal dari bundel aktif (username yang
// DIINGINKAN, sama dengan `activePassword`) -- bukan dari cache. Jadi: langkah 1 memakai username BARU + sandi
// BARU (gagal `auth-failed` bila router belum/tak mengenalnya), langkah 3 mencoba username BARU + sandi CACHE
// (password lama dengan username BARU -- kombinasi yang TAK PERNAH sungguh valid di router kecuali kebetulan),
// sehingga kemungkinan besar jatuh ke `'unknown-credentials'` tanpa penjelasan khusus "username berubah". Ini
// BUKAN bug: fungsi ini sengaja hanya punya DUA kandidat (aktif, cache) sesuai desain anti-lockout -- menebak
// kombinasi username LAIN akan melanggar batasan itu. Operator yang mengganti username router harus memasukkan
// username baru itu ke bundel (pengaturan Country Lock), bukan mengandalkan rotasi otomatis menebaknya.

import type { RotationOutcome } from '@countrylock/router';
import type { probeRouter } from './rest-client';
import { DEFAULT_TIMEOUT_MS, expectWriteOk, findObjectId, sendRouterRequest } from './rest-client';
import type { RouterCredentialStore } from './router-credential-store';

const PATH_USER = '/rest/user';

/**
 * Cari `.id` baris `/rest/user` bernama `username` lewat `findObjectId` (Minor #8, perbaikan final putaran
 * whole-branch, review akhir -- SATU definisi pencarian+validasi `.id` dipakai di sini dan di `apply-client.ts`,
 * bukan dua salinan). `null` bila: transport gagal, status bukan 200, badan GET bukan array, atau `username`
 * tak ditemukan/`.id`-nya tak berbentuk sah -- `findObjectId` sendiri gagal TERTUTUP di semua kasus itu.
 */
async function findUserId(
  fetchImpl: typeof fetch,
  base: string,
  authorization: string,
  username: string,
  signal: AbortSignal | undefined,
): Promise<string | null> {
  const result = await sendRouterRequest(
    fetchImpl,
    base,
    PATH_USER,
    'GET',
    authorization,
    DEFAULT_TIMEOUT_MS,
    signal,
  );
  if (!result.ok || result.status !== 200) return null;
  return findObjectId(result.json, 'name', username);
}

/** `PATCH /rest/user/<id>` dengan sandi baru. Sukses tulis = status 2xx APA PUN lewat `expectWriteOk` (Minor
 *  #8 -- SATU definisi dipakai di sini dan di `apply-client.ts` `expectWriteSuccess`: bentuk REST RouterOS
 *  §5.2a belum diverifikasi di router nyata). */
async function writeNewPassword(
  fetchImpl: typeof fetch,
  base: string,
  authorization: string,
  id: string,
  newPassword: string,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  const result = await sendRouterRequest(
    fetchImpl,
    base,
    `${PATH_USER}/${id}`,
    'PATCH',
    authorization,
    DEFAULT_TIMEOUT_MS,
    signal,
    { password: newPassword },
  );
  return expectWriteOk(result);
}

function basicAuth(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
}

export interface AttemptCredentialRotationOptions {
  host: string;
  username: string;
  /** Sandi bundel aktif saat ini -- yang DIINGINKAN router pakai. */
  activePassword: string;
  /** Kunci `RouterCredentialStore` (lihat Task 2) -- `bundle.routerIp`, BUKAN `routerHash` (keputusan plan: lihat
   *  wiring `service.ts`). */
  routerIdentity: string;
  fetchImpl?: typeof fetch;
  /**
   * Pembatalan dari pemanggil (masukan/bundel berganti selagi rotasi berjalan): permintaan yang sedang berjalan
   * diputus dan tak ada permintaan lanjutan dikirim, sama seperti `ProbeRouterOptions.signal` (`rest-client.ts`)
   * dan `applyPlan` (`apply-client.ts`) -- kredensial bundel LAMA tak boleh terus mengalir ke router setelah
   * bundel berganti. Field TAMBAHAN di luar yang disebut brief Task 3 (opsional, aditif): lihat Ruling di laporan.
   */
  signal?: AbortSignal;
  /**
   * Port HTTP; bawaan 80 (hanya diubah tes -- SAMA pola dengan `ProbeRouterOptions.port`, `rest-client.ts`, dan
   * `resolveCtx`, `apply-client.ts`). Field TAMBAHAN di luar brief Task 3: tanpa ini, `probe()` (yang menerima
   * port dari pemanggil) dan GET/PATCH `/rest/user` di sini (yang SEBELUMNYA memakai 80 literal) bisa diam-diam
   * menyasar port BERBEDA bila kelak ada pemanggil yang memakai port non-bawaan -- lihat Ruling di laporan.
   */
  port?: number;
  /**
   * Hasil probe GAGAL (`auth-failed`) milik sandi bundel AKTIF yang SUDAH ADA dari pemanggil (Minor #11,
   * perbaikan final putaran whole-branch, review akhir) -- biasanya probe reguler `service.ts` yang baru saja
   * gagal `auth-failed` TEPAT sebelum memanggil fungsi ini. Disediakan = langkah 1 TAK memanggil `probe()`
   * sendiri dari nol (lihat dokumentasi langkah 1 di atas); langsung dianggap `auth-failed` dan lanjut ke
   * langkah 2. TIDAK disediakan (tes lama, atau pemanggil lain yang tak punya probe siap pakai) = perilaku
   * lama, probe sendiri dari nol. Pemanggil bertanggung jawab memastikan nilai ini BENAR milik
   * `host`/`username`/`activePassword` yang SAMA dengan argumen lain di objek opsi ini -- fungsi ini TIDAK
   * memvalidasi itu (lihat `service.ts` untuk satu-satunya pemanggil yang memakainya).
   *
   * S-2 (re-review putaran 2, defense-in-depth): tipe DIPERSEMPIT ke bentuk GAGAL-autentikasi saja -- BUKAN
   * `RouterProbe` penuh (yang juga mengizinkan `ok: true`). SEBELUMNYA tipe longgar ini mengizinkan pemanggil
   * MASA DEPAN (bukan `service.ts` sekarang, yang sudah benar) memberi probe SUKSES di sini; bila itu terjadi,
   * langkah 1 di bawah (`activeProbe.ok`) langsung MENULIS `activePassword` ke cache TANPA verifikasi apa pun --
   * melanggar invarian inti anti-lockout ("cache tak pernah ditimpa sebelum sandi terbukti bekerja"). Pembatasan
   * INI murni compile-time (TypeScript menandai titik panggil yang salah); perilaku RUNTIME bila seseorang
   * memaksa lewat `as` tidak diubah (lihat tes yang mengunci perilaku itu di `credential-rotation.test.ts`).
   */
  knownFailedProbe?: { ok: false; outcome: 'auth-failed'; detail?: 'bad-address' };
}

export async function attemptCredentialRotation(
  options: AttemptCredentialRotationOptions,
  store: RouterCredentialStore,
  probe: typeof probeRouter,
): Promise<RotationOutcome> {
  const { host, username, activePassword, routerIdentity, signal, knownFailedProbe } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const port = options.port ?? 80;
  const now = (): string => new Date().toISOString();

  try {
    // Langkah 1: probe sandi bundel AKTIF -- atau pakai `knownFailedProbe` TANPA mencoba sendiri (lihat
    // dokumentasi di atas dan di deklarasi `knownFailedProbe`).
    const activeProbe =
      knownFailedProbe ??
      (await probe({
        host,
        username,
        password: activePassword,
        fetchImpl,
        signal,
        port,
      }));
    if (activeProbe.ok) {
      const cached = store.get(routerIdentity);
      if (cached === null || cached.password !== activePassword) {
        store.set(routerIdentity, { password: activePassword, at: now() });
      }
      return 'unchanged';
    }
    if (activeProbe.outcome !== 'auth-failed') {
      // Bukan masalah kredensial (jaringan/transport/bentuk tak terduga/dibatalkan): tak ada dasar menyimpulkan
      // sandi mana pun benar atau salah di sini -- jangan mencoba sandi lain, dan jangan melaporkan
      // 'unknown-credentials' (yang secara khusus berarti "sandi ditolak router").
      return 'rotation-failed';
    }

    // Langkah 2: cache tak punya sandi lama untuk identitas ini -> tak ada yang bisa dicoba, berhenti di sini.
    const cached = store.get(routerIdentity);
    if (cached === null) return 'unknown-credentials';

    // Langkah 3: coba sandi CACHE.
    const cachedProbe = await probe({
      host,
      username,
      password: cached.password,
      fetchImpl,
      signal,
      port,
    });
    if (!cachedProbe.ok) {
      return cachedProbe.outcome === 'auth-failed' ? 'unknown-credentials' : 'rotation-failed';
    }

    // Langkah 4: tulis sandi BARU, autentikasi memakai sandi CACHE yang baru terbukti. Port SAMA dengan yang
    // baru dipakai `probe()` di atas (bukan 80 literal): keduanya harus menyasar host:port yang SAMA PERSIS.
    const base = `http://${host}:${port}`;
    const authorization = basicAuth(username, cached.password);
    const id = await findUserId(fetchImpl, base, authorization, username, signal);
    if (id === null) return 'rotation-failed';
    const written = await writeNewPassword(
      fetchImpl,
      base,
      authorization,
      id,
      activePassword,
      signal,
    );
    if (!written) return 'rotation-failed';

    // Langkah 5 (genting): verifikasi SEKETIKA dengan sandi BARU -- REST melapor sukses TAK cukup dipercaya
    // begitu saja (§9).
    const verify = await probe({
      host,
      username,
      password: activePassword,
      fetchImpl,
      signal,
      port,
    });
    if (!verify.ok) return 'unverified';

    // Langkah 6: sukses penuh.
    store.set(routerIdentity, { password: activePassword, at: now() });
    return 'rotated';
  } catch {
    return 'rotation-failed';
  }
}
