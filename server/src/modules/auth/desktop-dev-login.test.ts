import { beforeEach, describe, expect, test } from 'bun:test';
import { app } from '@server/app';
import { encodeBytes } from '@server/core/base64url';
import { verifyDesktopToken } from '@server/core/session';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

/**
 * `/auth/desktop/start` melewati Google bila kondisi dev-login yang SAMA PERSIS terpenuhi (keputusan pemilik
 * 2026-12-03, spek dev-tooling-cli butir 5). Di luar kondisi itu perilaku lama (redirect ke /auth/login?desktop=1).
 */
let env: TestEnv;

const DEV_EMAIL = 'dev@example.test';
const LOOPBACK = { peerAddress: '127.0.0.1' };
const STATE = 'state-uji-1234';
const PORT = 49321;

const devEnv = () => ({ ...env, APP_ORIGIN: 'http://localhost:3000', ...LOOPBACK });

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return encodeBytes(new Uint8Array(digest));
}
const newVerifier = () => encodeBytes(crypto.getRandomValues(new Uint8Array(48)));

const startUrl = (challenge: string, query = `&port=${PORT}`, host = 'http://localhost:8788') =>
  `${host}/auth/desktop/start?challenge=${encodeURIComponent(challenge)}&state=${STATE}${query}`;

const cookieOf = (response: Response, name: string) =>
  response.headers.getSetCookie().find((cookie) => cookie.startsWith(`${name}=`));

/** Perilaku lama: cookie qc_desktop terpasang dan redirect ke login Google, tanpa kode. */
function expectLegacyStart(response: Response): void {
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe('/auth/login?desktop=1');
  expect(cookieOf(response, 'qc_desktop')).toBeDefined();
}

beforeEach(async () => {
  env = await createTestEnv({ DEV_LOGIN_EMAIL: DEV_EMAIL });
  await seedRole(env, { id: 'r', name: 'R', permissions: { access: 'view' } });
  await seedUser(env, { id: 'u1', email: DEV_EMAIL, roleIds: ['r'] });
});

describe('GET /auth/desktop/start dengan kondisi dev-login', () => {
  test('kode langsung diterbitkan ke callback loopback dan dapat ditukar menjadi token Bearer', async () => {
    const verifier = newVerifier();
    const response = await app.request(startUrl(await s256(verifier)), {}, devEnv());
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location') as string);
    expect(location.origin).toBe(`http://127.0.0.1:${PORT}`);
    expect(location.pathname).toBe('/callback');
    expect(location.searchParams.get('state')).toBe(STATE);
    expect(cookieOf(response, 'qc_desktop')).toBeUndefined();
    expect(cookieOf(response, 'qc_session')).toBeUndefined();
    const code = location.searchParams.get('code') as string;
    expect(code).toBeTruthy();

    const exchange = await app.request(
      'http://localhost:8788/auth/desktop/token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Requested-With': 'qc' },
        body: JSON.stringify({ code, verifier }),
      },
      devEnv(),
    );
    expect(exchange.status).toBe(200);
    const body = (await exchange.json()) as { token: string; email: string };
    expect(body.email).toBe(DEV_EMAIL);
    expect(await verifyDesktopToken(env, body.token, env.clock.now())).toMatchObject({
      email: DEV_EMAIL,
    });
    const me = await app.request(
      'http://localhost:8788/api/v1/me',
      { headers: { authorization: `Bearer ${body.token}` } },
      devEnv(),
    );
    expect(me.status).toBe(200);
  });

  test('verifier yang tidak cocok dengan challenge tetap ditolak saat penukaran', async () => {
    const response = await app.request(startUrl(await s256(newVerifier())), {}, devEnv());
    const code = new URL(response.headers.get('location') as string).searchParams.get(
      'code',
    ) as string;
    const exchange = await app.request(
      'http://localhost:8788/auth/desktop/token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Requested-With': 'qc' },
        body: JSON.stringify({ code, verifier: newVerifier() }),
      },
      devEnv(),
    );
    expect(exchange.status).toBe(401);
  });

  test('tanpa port: kode dikirim ke qc://auth (tujuan dari cookie yang sama, bukan parameter lain)', async () => {
    const response = await app.request(startUrl(await s256(newVerifier()), ''), {}, devEnv());
    expect(response.status).toBe(302);
    expect((response.headers.get('location') as string).startsWith('qc://auth?code=')).toBe(true);
  });

  test('tanpa DEV_LOGIN_EMAIL: perilaku lama walau di localhost dari peer loopback', async () => {
    const bare = await createTestEnv();
    const response = await app.request(
      startUrl(await s256(newVerifier())),
      {},
      { ...bare, APP_ORIGIN: 'http://localhost:3000', ...LOOPBACK },
    );
    expectLegacyStart(response);
  });

  test('lewat reverse proxy (ada CF-Connecting-IP): perilaku lama', async () => {
    const response = await app.request(
      startUrl(await s256(newVerifier())),
      { headers: { 'CF-Connecting-IP': '198.51.100.9' } },
      devEnv(),
    );
    expectLegacyStart(response);
  });

  test('lewat proxy Vite dari perangkat lain (`vite --host`): perilaku lama', async () => {
    const response = await app.request(
      startUrl(await s256(newVerifier())),
      { headers: { 'x-qc-dev-peer': '192.168.1.5' } },
      devEnv(),
    );
    expectLegacyStart(response);
  });

  test('peer bukan loopback atau tak diketahui: perilaku lama', async () => {
    for (const peerAddress of ['203.0.113.7', '::ffff:203.0.113.7', '172.18.0.1', undefined]) {
      const response = await app.request(
        startUrl(await s256(newVerifier())),
        {},
        { ...devEnv(), peerAddress },
      );
      expectLegacyStart(response);
    }
  });

  test('Host bukan lokal: perilaku lama', async () => {
    for (const host of ['https://qc.test', 'http://localhost.evil.example']) {
      const response = await app.request(
        startUrl(await s256(newVerifier()), `&port=${PORT}`, host),
        {},
        devEnv(),
      );
      expectLegacyStart(response);
    }
  });

  test('akun DEV_LOGIN_EMAIL belum terdaftar: 404 dengan pesan sama seperti dev-login, tanpa cookie dan tanpa kode', async () => {
    const other = await createTestEnv({ DEV_LOGIN_EMAIL: 'tak-ada@example.test' });
    const probe = { ...other, APP_ORIGIN: 'http://localhost:3000', ...LOOPBACK };
    const start = await app.request(startUrl(await s256(newVerifier())), {}, probe);
    const dev = await app.request('http://localhost:8788/auth/dev-login', {}, probe);
    expect(start.status).toBe(404);
    expect(start.headers.get('location')).toBeNull();
    expect(cookieOf(start, 'qc_desktop')).toBeUndefined();
    expect(dev.status).toBe(404);
    // Isi harus sama persis, kecuali `requestId` yang dibuat baru tiap permintaan.
    const devBody = (await dev.json()) as { error: Record<string, unknown> };
    expect(await start.json()).toEqual({
      ...devBody,
      error: { ...devBody.error, requestId: expect.any(String) },
    });
  });

  test('akun dev terhapus (soft delete) diperlakukan sebagai tidak terdaftar', async () => {
    await env.DB.prepare(
      "UPDATE users SET deleted_at = '2026-02-02T00:00:00.000Z', deleted_by = 'x'",
    ).run();
    const response = await app.request(startUrl(await s256(newVerifier())), {}, devEnv());
    expect(response.status).toBe(404);
    expect(response.headers.get('location')).toBeNull();
  });

  test('parameter challenge/state/port tidak valid tetap ditolak 400 seperti sebelumnya', async () => {
    const challenge = await s256(newVerifier());
    const bad = [
      startUrl('pendek'),
      startUrl(`${challenge}x`),
      startUrl(challenge).replace(`state=${STATE}`, 'state=x'),
      startUrl(challenge, '&port=80'),
      startUrl(challenge, '&port=1023'),
      startUrl(challenge, '&port=49321&port=49322'),
      startUrl(challenge, '&port=08080'),
      'http://localhost:8788/auth/desktop/start',
    ];
    for (const url of bad) {
      const response = await app.request(url, {}, devEnv());
      expect(response.status, url).toBe(400);
      expect(response.headers.get('location')).toBeNull();
      expect(cookieOf(response, 'qc_desktop')).toBeUndefined();
    }
  });

  test('email tidak pernah dari parameter permintaan: ?email=/?as= diabaikan', async () => {
    const verifier = newVerifier();
    const response = await app.request(
      startUrl(await s256(verifier), `&port=${PORT}&email=lain@example.test&as=lain@example.test`),
      {},
      devEnv(),
    );
    const code = new URL(response.headers.get('location') as string).searchParams.get(
      'code',
    ) as string;
    const exchange = await app.request(
      'http://localhost:8788/auth/desktop/token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Requested-With': 'qc' },
        body: JSON.stringify({ code, verifier }),
      },
      devEnv(),
    );
    expect(((await exchange.json()) as { email: string }).email).toBe(DEV_EMAIL);
  });
});

describe('GET /auth/dev-login tetap identik setelah predikat dipakai bersama', () => {
  test('lokal + loopback: cookie sesi dan redirect ke /', async () => {
    const response = await app.request('http://localhost:8788/auth/dev-login', {}, devEnv());
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/');
    expect(cookieOf(response, 'qc_session')).toBeDefined();
  });

  test('di luar kondisi: 404 tanpa cookie (proxy, peer asing, host asing, tanpa variabel)', async () => {
    const bare = await createTestEnv();
    const cases: Array<[string, RequestInit, object]> = [
      [
        'http://localhost:8788/auth/dev-login',
        { headers: { 'CF-Connecting-IP': '198.51.100.9' } },
        devEnv(),
      ],
      [
        'http://localhost:8788/auth/dev-login',
        { headers: { 'x-qc-dev-peer': '192.168.1.5' } },
        devEnv(),
      ],
      ['http://localhost:8788/auth/dev-login', {}, { ...devEnv(), peerAddress: '203.0.113.7' }],
      ['https://qc.test/auth/dev-login', {}, devEnv()],
      ['http://localhost:8788/auth/dev-login', {}, { ...bare, ...LOOPBACK }],
    ];
    for (const [url, init, environment] of cases) {
      const response = await app.request(url, init, environment);
      expect(response.status, url).toBe(404);
      expect(cookieOf(response, 'qc_session')).toBeUndefined();
    }
  });

  test('akun belum terdaftar: 404 dengan petunjuk db:seed', async () => {
    const other = await createTestEnv({ DEV_LOGIN_EMAIL: 'tak-ada@example.test' });
    const response = await app.request(
      'http://localhost:8788/auth/dev-login',
      {},
      { ...other, ...LOOPBACK },
    );
    expect(response.status).toBe(404);
    expect(JSON.stringify(await response.json())).toContain('db:seed');
  });
});
