import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { app } from '@server/app';
import type { MailMessage } from '@server/core/mail';
import { verifyDesktopToken, verifySessionToken } from '@server/core/session';
import { signAccessProof } from '@server/modules/auth/access-proof';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

let env: TestEnv;
let mails: MailMessage[];
const realFetch = globalThis.fetch;
const NEW = 'baru@gmail.com';

beforeEach(async () => {
  env = await createTestEnv();
  mails = [];
  env.MAILER = { send: async (message) => void mails.push(message) };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

function send(body: unknown, headers: Record<string, string> = {}) {
  return app.request(
    'https://qc.test/auth/access-request',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Requested-With': 'qc', ...headers },
      body: JSON.stringify(body),
    },
    env,
  );
}
const submit = async (email: string) => send({ proof: await signAccessProof(env, email) });
const statusOf = async (response: Response) =>
  ((await response.json()) as { status?: string }).status;

async function rows(): Promise<{ id: string; email: string; status: string }[]> {
  const result = await env.DB.prepare(
    'SELECT id, email, status FROM access_requests ORDER BY created_at, id',
  ).all<{ id: string; email: string; status: string }>();
  return result.results;
}

const onlyId = async () => (await rows())[0]?.id as string;
const approveBody = { name: 'Orang Baru', assignments: [], buAssignments: [] };

const b64url = (text: string) =>
  btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Callback Google tiruan untuk `email`; `desktopQuery` = lewat `/auth/desktop/start`. */
async function callback(email: string, desktopQuery?: string): Promise<Response> {
  const claims = {
    iss: 'https://accounts.google.com',
    aud: 'test-client-id',
    exp: Math.floor(env.clock.now() / 1000) + 3600,
    email_verified: true,
    email,
  };
  globalThis.fetch = (async () =>
    Response.json({
      id_token: `x.${b64url(JSON.stringify(claims))}.sig`,
    })) as unknown as typeof fetch;
  const pair = (response: Response, name: string) =>
    response.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith(`${name}=`))
      ?.split(';')[0] as string;
  let desktop = '';
  if (desktopQuery !== undefined) {
    const start = await app.request(
      `https://qc.test/auth/desktop/start?challenge=${'a'.repeat(43)}&state=statestate&port=5000${desktopQuery}`,
      {},
      env,
    );
    desktop = pair(start, 'qc_desktop');
  }
  const login = await app.request(
    `https://qc.test/auth/login${desktop ? '?desktop=1' : ''}`,
    { headers: { cookie: desktop } },
    env,
  );
  const state = new URL(login.headers.get('location') as string).searchParams.get('state');
  return app.request(
    `https://qc.test/auth/callback?code=g&state=${state}`,
    { headers: { cookie: `${desktop}; ${pair(login, 'qc_oauth')}` } },
    env,
  );
}

describe('bukti', () => {
  test('callback web memasang cookie bukti; email tak ada di URL; cookie cukup untuk mengirim', async () => {
    const response = await callback(NEW);
    expect(response.headers.get('location')).toBe('/?authError=NOT_WHITELISTED');
    const set = response.headers.getSetCookie().find((c) => c.startsWith('qc_access=')) as string;
    expect(set).toContain('HttpOnly');
    const cookie = set.split(';')[0] as string;
    const info = await app.request(
      'https://qc.test/auth/access-request',
      { headers: { cookie } },
      env,
    );
    expect(await info.json()).toEqual({ email: NEW });
    expect(await statusOf(await send({ email: 'lain@gmail.com' }, { cookie }))).toBe('sent');
    expect((await rows()).map((row) => row.email)).toEqual([NEW]);
  });

  test('callback desktop: bukti hanya bila aplikasi memintanya', async () => {
    const old = new URL((await callback(NEW, '')).headers.get('location') as string);
    expect([...old.searchParams.keys()]).toEqual(['error', 'state']);
    const next = new URL((await callback(NEW, '&proof=1')).headers.get('location') as string);
    expect([...next.searchParams.keys()]).toEqual(['error', 'state', 'proof']);
    expect(await statusOf(await send({ proof: next.searchParams.get('proof') }))).toBe('sent');
  });

  test('bukti palsu, diubah, kedaluwarsa, atau tanpa bukti ditolak; bukti bukan token sesi', async () => {
    const proof = await signAccessProof(env, NEW);
    expect(await verifySessionToken(env, proof, env.clock.now())).toBeNull();
    expect(await verifyDesktopToken(env, proof, env.clock.now())).toBeNull();
    expect((await send({ proof: `${proof}x` })).status).toBe(401);
    expect((await send({ email: NEW })).status).toBe(401);
    env.clock.advance(15 * 60 * 1000);
    expect((await send({ proof })).status).toBe(401);
    expect(await rows()).toEqual([]);
  });

  test('tanpa header CSRF ditolak', async () => {
    const proof = await signAccessProof(env, NEW);
    const response = await send({ proof }, { 'X-Requested-With': '' });
    expect(response.status).toBe(403);
  });
});

describe('kirim', () => {
  test('serentak: satu baris dan satu surel ke pemegang access: manage', async () => {
    await seedRole(env, { id: 'r-m', name: 'Admin akses', permissions: { access: 'manage' } });
    await seedUser(env, { id: 'u-m', email: 'kelola@gmail.com', roleIds: ['r-m'] });
    const statuses = await Promise.all(
      [submit(NEW), submit(NEW)].map(async (r) => statusOf(await r)),
    );
    expect(statuses).toEqual(['sent', 'sent']);
    expect(await rows()).toHaveLength(1);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.to).toEqual(['admin@gmail.com', 'kelola@gmail.com']);
  });

  test('akun aktif dijawab sama tanpa baris', async () => {
    await seedUser(env, { id: 'u1', email: NEW });
    expect(await statusOf(await submit(NEW))).toBe('sent');
    expect(await rows()).toEqual([]);
  });

  test('setelah ditolak: jeda 24 jam', async () => {
    await submit(NEW);
    const reject = await restClient(env).post(`/access-requests/${await onlyId()}/reject`);
    expect(reject.status).toBe(200);
    expect(await statusOf(await submit(NEW))).toBe('cooldown');
    expect(await rows()).toHaveLength(1);
    env.clock.advance(24 * 60 * 60 * 1000 + 1);
    expect(await statusOf(await submit(NEW))).toBe('sent');
    expect(await rows()).toHaveLength(2);
  });

  test('batas laju per IP', async () => {
    for (let i = 0; i < 10; i++) expect((await send({})).status).toBe(401);
    expect((await submit(NEW)).status).toBe(429);
  });
});

describe('admin', () => {
  test('izin: view hanya melihat; manage memutuskan', async () => {
    await seedRole(env, { id: 'r-v', name: 'Lihat akses', permissions: { access: 'view' } });
    await seedUser(env, { id: 'u-v', email: 'lihat@gmail.com', roleIds: ['r-v'] });
    await seedUser(env, { id: 'u-n', email: 'kosong@gmail.com' });
    await submit(NEW);
    const id = await onlyId();
    const rest = restClient(env);
    const viewer = { email: 'lihat@gmail.com' };
    expect((await rest.get('/access-requests', viewer)).status).toBe(200);
    expect((await rest.get('/access-requests', { email: 'kosong@gmail.com' })).status).toBe(403);
    expect(
      (await rest.post(`/access-requests/${id}/approve`, { ...viewer, body: approveBody })).status,
    ).toBe(403);
    expect((await rest.post(`/access-requests/${id}/reject`, viewer)).status).toBe(403);
  });

  test('setujui membuat akun aktif; email klien diabaikan/ditolak; tidak dapat diputus dua kali', async () => {
    await submit(NEW);
    const id = await onlyId();
    const rest = restClient(env);
    const results = await Promise.all([
      rest.post(`/access-requests/${id}/approve`, { body: approveBody }),
      rest.post(`/access-requests/${id}/reject`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  test.each([
    ['inactive', ''],
    ['deleted', '2026-01-02T00:00:00.000Z'],
  ])('akun %s: daftar menandai, setujui mengaktifkan', async (account, deletedAt) => {
    await seedUser(env, { id: 'u-old', email: NEW, status: 'inactive' });
    await env.DB.prepare('UPDATE users SET deleted_at = ? WHERE id = ?')
      .bind(deletedAt, 'u-old')
      .run();
    await submit(NEW);
    const rest = restClient(env);
    const { items: list } = (await (await rest.get('/access-requests')).json()) as {
      items: { id: string; account: string; user: { updatedAt: string } }[];
    };
    expect(list[0]?.account).toBe(account);
    const path = `/access-requests/${list[0]?.id}/approve`;
    // Versi akun basi: ditolak dan permintaan tetap menunggu.
    expect((await rest.post(path, { body: approveBody })).ok).toBe(false);
    expect((await rows())[0]?.status).toBe('pending');
    const ok = await rest.post(path, {
      body: { ...approveBody, expectedUpdatedAt: list[0]?.user.updatedAt },
    });
    expect(ok.status).toBe(200);
    const user = await env.DB.prepare('SELECT status, deleted_at, name FROM users WHERE email = ?')
      .bind(NEW)
      .first<{ status: string; deleted_at: string; name: string }>();
    expect(user).toEqual({ status: 'active', deleted_at: '', name: 'Orang Baru' });
    expect((await rows())[0]?.status).toBe('approved');
  });

  test('menyetujui permintaan sendiri tak boleh menghilangkan Kelola milik sendiri', async () => {
    await seedRole(env, { id: 'r-m', name: 'Admin akses', permissions: { access: 'manage' } });
    await seedUser(env, { id: 'u-m', email: 'kelola@gmail.com', roleIds: ['r-m'] });
    // Baris tertinggal: permintaan dibuat sebelum akunnya diaktifkan lewat jalan lain.
    await env.DB.prepare(
      "INSERT INTO access_requests (id, email, status, created_at) VALUES ('q-self', 'kelola@gmail.com', 'pending', ?)",
    )
      .bind(new Date(env.clock.now()).toISOString())
      .run();
    const own = await env.DB.prepare('SELECT updated_at FROM users WHERE id = ?')
      .bind('u-m')
      .first<{ updated_at: string }>();
    const response = await restClient(env).post('/access-requests/q-self/approve', {
      email: 'kelola@gmail.com',
      body: { ...approveBody, expectedUpdatedAt: own?.updated_at },
    });
    expect(response.status).toBe(409);
    expect((await rows())[0]?.status).toBe('pending');
  });

  test('daftar dibatasi 200 terlama dan total melaporkan semuanya', async () => {
    const insert = env.DB.prepare(
      "INSERT INTO access_requests (id, email, status, created_at) VALUES (?, ?, 'pending', ?)",
    );
    await env.DB.batch(
      Array.from({ length: 201 }, (_, i) =>
        insert.bind(`q${i}`, `u${i}@gmail.com`, new Date(i * 1000).toISOString()),
      ),
    );
    const list = (await (await restClient(env).get('/access-requests')).json()) as {
      items: { id: string }[];
      total: number;
    };
    expect(list.total).toBe(201);
    expect(list.items).toHaveLength(200);
    expect(list.items[0]?.id).toBe('q0');
  });
});
