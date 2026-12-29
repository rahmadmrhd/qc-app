import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RouterFacts, RouterProbe, RouterProbeOutcome } from '@countrylock/router';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import {
  type AttemptCredentialRotationOptions,
  attemptCredentialRotation,
} from './credential-rotation';
import type { probeRouter } from './rest-client';
import { createRouterCredentialStore } from './router-credential-store';

let dir: string;
let filePath: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-cred-rotate-'));
  filePath = join(dir, 'router-credentials.json');
});
afterEach(() => {
  removeTempDirSync(dir);
});

const FACTS: RouterFacts = {
  version: '7.22.2 (stable)',
  board: 'RB850Gx2',
  identity: 'Country Lock - 03',
  serialNumber: 'AB1234567890',
  deviceMode: { fetch: 'true', flagged: 'false' },
  marker: { readable: true, source: null },
  files: { record: null, listing: [] },
};

/**
 * Router palsu TUNGGAL, dipakai bersama oleh `probe` dan `fetchImpl` lewat SATU variabel `current` -- bukan dua
 * fake terpisah yang tak saling tahu keadaan satu sama lain. Ini penting: `attemptCredentialRotation` (langkah 5,
 * verifikasi genting) mem-PROBE ULANG sandi baru SETELAH `/user/set` ditulis -- hasil probe ulang itu HARUS
 * mencerminkan APAKAH tulisan tadi sungguh mengubah sandi router (parameter `write`), bukan sekadar status HTTP-nya.
 *
 * `probe` meniru `typeof probeRouter`: ok hanya bila `password === current` (persis bagaimana router sungguhan
 * menolak sandi yang salah), auth-failed selain itu -- TANPA pengecualian atau pengecualian panggilan ke-berapa.
 *
 * `fetchImpl` meniru koleksi `/rest/user` RouterOS (§5.2a) PERSIS cukup untuk `attemptCredentialRotation`: `GET`
 * mengembalikan satu baris `{'.id':'*1', name:'admin'}` (atau `[]` bila `userFound:false`, mensimulasikan username
 * yang tak ditemukan), `PATCH /rest/user/*1` menjawab menurut `write`:
 * - `'fails'`: status 500 (REST sendiri gagal) -- `current` TAK berubah.
 * - `'succeeds-no-change'`: status 200, TAPI `current` TAK berubah (mensimulasikan REST melapor sukses padahal
 *   sandi sungguhan di router tak benar-benar berganti -- §9: bentuk `/user/set` belum diverifikasi di router
 *   nyata, jadi status 2xx TAK cukup dipercaya begitu saja).
 * - `'succeeds-changes'` (bawaan): status 200 DAN `current` diganti ke `password` dari badan `PATCH` -- simulasi
 *   tulisan yang SUNGGUH bekerja.
 *
 * Dipakai lewat `options.fetchImpl`/langsung sebagai `probe` ke `attemptCredentialRotation` (bukan server HTTP
 * sungguhan `startFakeRouterRest`/`fake-router-rest.ts`: fake itu TIDAK memodelkan auth bergantung sandi sama
 * sekali -- `handler(path)` menjawab menurut JALUR saja, lepas dari `Authorization` yang dikirim -- dan
 * `attemptCredentialRotation` menerima `probe` sebagai FUNGSI yang disuntik (persis `RouterServiceDeps.probe` di
 * `service.test.ts`, yang juga memakai `vi.fn()` sederhana, bukan server sungguhan), bukan `ProbeRouterOptions`
 * mentah seperti fungsi-fungsi `apply-client.ts`. Lihat Ruling terkait di laporan.
 */
function fakeRouter(options: {
  current: string;
  write?: 'fails' | 'succeeds-no-change' | 'succeeds-changes';
  userFound?: boolean;
  /** Alasan gagal saat sandi TAK cocok `current` -- bawaan `'auth-failed'` (sandi ditolak router, kasus biasa).
   *  Dipakai menguji bahwa kegagalan BUKAN kredensial (mis. `'unreachable'`) TAK pernah dilaporkan sebagai
   *  `'unknown-credentials'` (lihat Ruling di laporan). */
  failOutcome?: RouterProbeOutcome;
}) {
  let current = options.current;
  const write = options.write ?? 'succeeds-changes';
  const userFound = options.userFound ?? true;
  const failOutcome = options.failOutcome ?? 'auth-failed';
  const probeCalls: string[] = [];
  const requests: string[] = [];

  const probe = vi.fn(
    async (opts: { host: string; username: string; password: string }): Promise<RouterProbe> => {
      probeCalls.push(opts.password);
      return opts.password === current
        ? { ok: true, facts: FACTS }
        : { ok: false, outcome: failOutcome };
    },
  ) as unknown as typeof probeRouter & ReturnType<typeof vi.fn>;

  /** Decode header `Authorization: Basic <base64>` jadi sandi-nya saja (asumsi `username` tak memuat `:`),
   *  supaya log kejadian tes bisa membuktikan permintaan tulis BENAR memakai sandi CACHE sebagai auth, bukan
   *  sekadar bahwa permintaannya terkirim. */
  function passwordFromAuth(init: RequestInit): string {
    const header = (init.headers as Record<string, string> | undefined)?.authorization ?? '';
    const encoded = header.startsWith('Basic ') ? header.slice('Basic '.length) : '';
    const decoded = encoded === '' ? '' : Buffer.from(encoded, 'base64').toString('utf8');
    return decoded.includes(':') ? decoded.slice(decoded.indexOf(':') + 1) : '';
  }

  const fetchImpl = (async (input: unknown, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : String(input);
    const method = init.method ?? 'GET';
    requests.push(`${method} ${new URL(url).pathname} auth=${passwordFromAuth(init)}`);
    if (method === 'GET' && url.endsWith('/rest/user')) {
      const body = userFound ? [{ '.id': '*1', name: 'admin' }] : [];
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (method === 'PATCH' && url.endsWith('/rest/user/*1')) {
      if (write === 'fails') {
        return new Response(JSON.stringify({ error: 500, message: 'Internal Server Error' }), {
          status: 500,
        });
      }
      if (write === 'succeeds-changes') {
        const bodyText = typeof init.body === 'string' ? init.body : '';
        const parsed: unknown = bodyText === '' ? {} : JSON.parse(bodyText);
        const password =
          typeof parsed === 'object' && parsed !== null
            ? (parsed as Record<string, unknown>).password
            : undefined;
        if (typeof password === 'string') current = password;
      }
      return new Response(null, { status: 200 });
    }
    return new Response(JSON.stringify({ error: 404, message: 'Not Found' }), { status: 404 });
  }) as unknown as typeof fetch;

  return { probe, fetchImpl, probeCalls, requests, currentPassword: () => current };
}

describe('attemptCredentialRotation: langkah 1 (probe sandi bundel aktif)', () => {
  test('probe sandi bundel aktif sukses: cache diperbarui ke sandi itu, outcome "unchanged"', async () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
    const router = fakeRouter({ current: 'sandi-baru' });
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
      },
      store,
      router.probe,
    );
    expect(outcome).toBe('unchanged');
    expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-baru', at: expect.any(String) });
  });
});

describe('attemptCredentialRotation: langkah 2 (auth-failed, cache kosong)', () => {
  test('auth-failed dan cache kosong untuk identitas ini: outcome "unknown-credentials", tak ada percobaan lain', async () => {
    const store = createRouterCredentialStore(filePath, null); // kosong
    // `current` tak pernah dicoba oleh tes ini (sandi apa pun yang DIKIRIM akan auth-failed, karena tak ada
    // cache untuk dicoba selain `activePassword` itu sendiri yang memang sengaja ditolak router di sini).
    const router = fakeRouter({ current: 'tak-ada-yang-cocok' });
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
      },
      store,
      router.probe,
    );
    expect(outcome).toBe('unknown-credentials');
    expect(router.probe).toHaveBeenCalledTimes(1); // hanya probe sandi bundel aktif, TIDAK mencoba sandi lain
    expect(store.get('10.0.0.1')).toBeNull(); // cache tetap kosong, tak ditulis apa pun
  });
});

describe('attemptCredentialRotation: langkah 3-4 (sandi cache bekerja, tulis /user/set)', () => {
  test('sandi cache berhasil probe, tapi /user/set gagal: outcome "rotation-failed", cache TIDAK berubah', async () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
    // auth-failed untuk 'sandi-baru' (current masih 'sandi-lama'), ok untuk 'sandi-lama'; PATCH /user/set gagal.
    const router = fakeRouter({ current: 'sandi-lama', write: 'fails' });
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
        fetchImpl: router.fetchImpl,
      },
      store,
      router.probe,
    );
    expect(outcome).toBe('rotation-failed');
    expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-lama', at: 't0' }); // TIDAK BERUBAH
    // Bukti langkah 3-4 SUNGGUH dijalankan (bukan stub "kegagalan apa pun" yang belum menyentuh cache/REST sama
    // sekali): sandi cache harus BENAR dicoba-probe, dan percobaan tulis /user/set harus BENAR dikirim.
    expect(router.probeCalls).toEqual(['sandi-baru', 'sandi-lama']);
    // Auth=sandi-lama (CACHE, bukan sandi-baru yang baru ditolak) membuktikan tulisan BENAR memakai kredensial
    // yang baru terbukti bekerja, bukan sandi yang diinginkan (yang belum terbukti dapat dipakai login).
    expect(router.requests).toContain('GET /rest/user auth=sandi-lama');
    expect(router.requests).toContain('PATCH /rest/user/*1 auth=sandi-lama');
  });
});

describe('attemptCredentialRotation: langkah 5 (genting, verifikasi) dan langkah 6 (sukses penuh)', () => {
  test('REST /user/set sukses, verifikasi dengan sandi baru GAGAL: outcome "unverified", cache TIDAK berubah', async () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
    // REST melapor sukses (status 200), TAPI `current` TAK berubah -- sandi-baru TETAP auth-failed walau
    // `/user/set` "sukses" (§9: status 2xx tak cukup dipercaya sendirian).
    const router = fakeRouter({ current: 'sandi-lama', write: 'succeeds-no-change' });
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
        fetchImpl: router.fetchImpl,
      },
      store,
      router.probe,
    );
    expect(outcome).toBe('unverified');
    expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-lama', at: 't0' }); // TIDAK BERUBAH
    // Bukti verifikasi SUNGGUH dicoba (bukan melompat ke 'unverified' tanpa probe ulang): tiga probe --
    // bundel aktif (gagal), cache (sukses), verifikasi ulang bundel aktif (gagal lagi, karena REST tak sungguh
    // mengubah sandi).
    expect(router.probeCalls).toEqual(['sandi-baru', 'sandi-lama', 'sandi-baru']);
  });

  test('REST /user/set sukses DAN verifikasi dengan sandi baru sukses: outcome "rotated", cache diperbarui ke sandi baru', async () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
    // Tulisan SUNGGUH mengubah sandi router (`current` berpindah ke 'sandi-baru' begitu PATCH diterima) --
    // BUKAN "kedua sandi ok dari awal": probe PERTAMA (sebelum tulisan) tetap harus auth-failed untuk 'sandi-baru'.
    const router = fakeRouter({ current: 'sandi-lama', write: 'succeeds-changes' });
    // Bukti LANGSUNG urutan (bukan hanya keadaan akhir + urutan panggilan, yang TAK membedakan "cache ditulis
    // lalu diverifikasi" dari "diverifikasi lalu cache ditulis"): catat isi cache TEPAT SEBELUM tiap panggilan
    // `probe` dijalankan. Panggilan ke-3 (verifikasi langkah 5) harus melihat cache LAMA -- bila cache sudah
    // ditulis SEBELUM verifikasi (urutan terbalik, bug keamanan inti), snapshot ke-3 akan 'sandi-baru'.
    const cacheAtProbeCall: Array<ReturnType<typeof store.get>> = [];
    const probe = vi.fn(async (opts: Parameters<typeof router.probe>[0]) => {
      cacheAtProbeCall.push(store.get('10.0.0.1'));
      return router.probe(opts);
    }) as unknown as typeof router.probe;
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
        fetchImpl: router.fetchImpl,
      },
      store,
      probe,
    );
    expect(outcome).toBe('rotated');
    expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-baru', at: expect.any(String) });
    // Catatan kejadian LENGKAP (ini yang membuktikan "cache tak pernah ditimpa sebelum sandi baru TERBUKTI
    // bekerja" -- inti keamanan langkah ini): probe(baru)=gagal, probe(lama)=sukses, GET+PATCH /rest/user
    // memakai sandi LAMA sebagai auth, BARU KEMUDIAN probe(baru) sukses dan cache ditulis.
    expect(router.probeCalls).toEqual(['sandi-baru', 'sandi-lama', 'sandi-baru']);
    expect(router.requests).toEqual([
      'GET /rest/user auth=sandi-lama',
      'PATCH /rest/user/*1 auth=sandi-lama',
    ]);
    expect(router.currentPassword()).toBe('sandi-baru');
    // Bukti urutan LANGSUNG: pada panggilan verifikasi (ke-3), cache MASIH sandi lama -- belum ditimpa.
    expect(cacheAtProbeCall).toEqual([
      { password: 'sandi-lama', at: 't0' }, // panggilan 1 (bundel aktif, sebelum apa pun berubah)
      { password: 'sandi-lama', at: 't0' }, // panggilan 2 (cache, sebelum tulis REST)
      { password: 'sandi-lama', at: 't0' }, // panggilan 3 (verifikasi) -- CACHE BELUM DITULIS di sini
    ]);
  });
});

describe('attemptCredentialRotation: celah di luar contoh brief (Ruling, lihat laporan)', () => {
  test('langkah 1: probe gagal BUKAN auth-failed (mis. router tak terjangkau) -> "rotation-failed", BUKAN "unknown-credentials", tak ada percobaan lain', async () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' }); // cache ADA, tapi tak boleh ikut dicoba
    const router = fakeRouter({ current: 'sandi-lama', failOutcome: 'unreachable' });
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
        fetchImpl: router.fetchImpl,
      },
      store,
      router.probe,
    );
    // 'unreachable' bukan sinyal "sandi salah" -- tak ada dasar menyimpulkan kredensial, jadi BUKAN
    // 'unknown-credentials' (yang secara khusus berarti "sandi ditolak router").
    expect(outcome).toBe('rotation-failed');
    expect(router.probeCalls).toEqual(['sandi-baru']); // tak mencoba sandi cache sama sekali
    expect(router.requests).toEqual([]); // tak pernah sampai ke REST /user/set
    expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-lama', at: 't0' }); // cache TIDAK disentuh
  });

  test('langkah 3: sandi cache JUGA auth-failed (bukan hanya kosong) -> "unknown-credentials", tak ada percobaan tulis', async () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'sandi-lama-sudah-usang', at: 't0' });
    // Router sungguhan sudah berganti ke sandi KETIGA yang tak diketahui aplikasi (mis. diubah manual via WinBox):
    // baik sandi bundel aktif MAUPUN sandi cache sama-sama ditolak.
    const router = fakeRouter({ current: 'sandi-ketiga-tak-diketahui' });
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
        fetchImpl: router.fetchImpl,
      },
      store,
      router.probe,
    );
    expect(outcome).toBe('unknown-credentials');
    expect(router.probeCalls).toEqual(['sandi-baru', 'sandi-lama-sudah-usang']);
    expect(router.requests).toEqual([]); // tak pernah mencoba menulis dengan kredensial yang tak terbukti
    // cache TIDAK ditimpa dengan sandi ketiga yang sebetulnya benar -- tak pernah dicoba sama sekali
    expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-lama-sudah-usang', at: 't0' });
  });

  test('langkah 3: sandi cache gagal BUKAN auth-failed -> "rotation-failed" (bukan "unknown-credentials")', async () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
    // Bukan `fakeRouter` yang sama: di sini langkah 1 (sandi aktif) harus tetap `auth-failed` biasa (supaya
    // benar mencapai langkah 3), TAPI langkah 3 (sandi cache) harus gagal dengan alasan LAIN -- dua password
    // berbeda butuh dua "arti gagal" berbeda, yang tak dapat diwakili `fakeRouter` yang menyeragamkan satu
    // `failOutcome` untuk semua sandi yang tak cocok `current`.
    const probeCalls: string[] = [];
    const probe = vi.fn(async (opts: { password: string }): Promise<RouterProbe> => {
      probeCalls.push(opts.password);
      if (opts.password === 'sandi-lama') return { ok: false, outcome: 'bad-response' };
      return { ok: false, outcome: 'auth-failed' };
    }) as unknown as typeof probeRouter;
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
      },
      store,
      probe,
    );
    expect(outcome).toBe('rotation-failed');
    expect(probeCalls).toEqual(['sandi-baru', 'sandi-lama']);
    expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-lama', at: 't0' }); // cache TIDAK disentuh
  });

  test('langkah 4: username tak ditemukan di /rest/user -> "rotation-failed", tak ada PATCH, cache TIDAK berubah', async () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
    // Sandi cache BENAR (probe langkah 3 sukses), tapi `GET /rest/user` tak memuat baris `username` -- mis.
    // akun admin sudah dihapus/diganti nama di router secara manual.
    const router = fakeRouter({ current: 'sandi-lama', userFound: false });
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
        fetchImpl: router.fetchImpl,
      },
      store,
      router.probe,
    );
    expect(outcome).toBe('rotation-failed');
    expect(router.probeCalls).toEqual(['sandi-baru', 'sandi-lama']); // tak sampai probe verifikasi
    expect(router.requests).toEqual(['GET /rest/user auth=sandi-lama']); // GET saja, TANPA PATCH
    expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-lama', at: 't0' }); // cache TIDAK disentuh
  });

  test('tak pernah melempar: probe yang melempar galat -> "rotation-failed"', async () => {
    const store = createRouterCredentialStore(filePath, null);
    const throwingProbe = vi.fn(async () => {
      throw new Error('galat tak terduga');
    }) as unknown as typeof probeRouter;
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
      },
      store,
      throwingProbe,
    );
    expect(outcome).toBe('rotation-failed');
  });
});

describe('attemptCredentialRotation: knownFailedProbe (Minor #11, perbaikan final putaran whole-branch, review akhir)', () => {
  test('knownFailedProbe disediakan: langkah 1 TIDAK memanggil probe() sendiri, langsung ke langkah 2/3', async () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
    const router = fakeRouter({ current: 'sandi-lama' }); // 'sandi-baru' akan auth-failed bila sungguh diprobe
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
        fetchImpl: router.fetchImpl,
        knownFailedProbe: { ok: false, outcome: 'auth-failed' },
      },
      store,
      router.probe,
    );
    expect(outcome).toBe('rotated');
    // HANYA dua probe (langkah 3 cache, langkah 5 verifikasi) -- TANPA probe sandi aktif langkah 1: pemanggil
    // sudah menyediakan hasilnya (probe reguler `service.ts` yang baru saja gagal dengan sandi yang sama).
    expect(router.probeCalls).toEqual(['sandi-lama', 'sandi-baru']);
  });

  test('knownFailedProbe.ok === true (semestinya tak pernah terjadi dari pemanggil, tapi ditangani): "unchanged", tanpa satu probe pun', async () => {
    const store = createRouterCredentialStore(filePath, null);
    const router = fakeRouter({ current: 'sandi-baru' });
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
        fetchImpl: router.fetchImpl,
        // S-2 (re-review putaran 2): tipe `knownFailedProbe` kini dipersempit ke bentuk gagal-autentikasi saja
        // (lihat dokumentasinya di `credential-rotation.ts`) -- `as unknown as ...` di sini SENGAJA memaksa
        // lewat tipe, mensimulasikan pemanggil yang BYPASS TypeScript (mis. lewat `as any`), untuk membuktikan
        // perlindungan RUNTIME (bukan hanya compile-time) tetap seperti semula bila itu terjadi.
        knownFailedProbe: { ok: true, facts: FACTS } as unknown as NonNullable<
          AttemptCredentialRotationOptions['knownFailedProbe']
        >,
      },
      store,
      router.probe,
    );
    expect(outcome).toBe('unchanged');
    expect(router.probeCalls).toEqual([]); // tak ada probe dipanggil sama sekali
    expect(store.get('10.0.0.1')).toEqual({ password: 'sandi-baru', at: expect.any(String) });
  });

  test('TANPA knownFailedProbe (perilaku lama): langkah 1 tetap memanggil probe() sendiri', async () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'sandi-lama', at: 't0' });
    const router = fakeRouter({ current: 'sandi-lama' });
    const outcome = await attemptCredentialRotation(
      {
        host: '10.0.0.1',
        username: 'admin',
        activePassword: 'sandi-baru',
        routerIdentity: '10.0.0.1',
        fetchImpl: router.fetchImpl,
      },
      store,
      router.probe,
    );
    expect(outcome).toBe('rotated');
    expect(router.probeCalls).toEqual(['sandi-baru', 'sandi-lama', 'sandi-baru']);
  });
});
