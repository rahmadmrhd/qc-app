import { beforeEach, describe, expect, test } from 'bun:test';
@@glob: import { seedRole, seedUser } from '@server-test/access-fixtures';
@@loc: import { seedLocation, seedRole, seedUser } from '@server-test/access-fixtures';
import { jsonOf, restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

let env: TestEnv;
let rest: ReturnType<typeof restClient>;

const LIHAT = 'lihat@gmail.com';
const POLOS = 'polos@gmail.com';
@@loc: const LOKASI = 'l-uji';
@@loc: const LOKASI_LAIN = 'l-lain';

@@glob: const LIST = '/{{pluralKebab}}';
@@loc: const LIST = `/{{pluralKebab}}?locationIds=${LOKASI}`;
@@glob: const GET = (id: string) => `/{{pluralKebab}}/${id}`;
@@loc: const GET = (id: string) => `/{{pluralKebab}}/${id}?locationIds=${LOKASI}`;
@@glob: const payload = (name: string) => ({ name });
@@loc: const payload = (name: string) => ({ name, locationId: LOKASI });

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('{{today}}T00:00:00.000Z'));
  rest = restClient(env);
@@loc:   await seedLocation(env, { id: LOKASI, code: 'UJI', name: 'Lokasi Uji' });
@@loc:   await seedLocation(env, { id: LOKASI_LAIN, code: 'LAIN', name: 'Lokasi Lain' });
  // Pengguna bawaan klien = admin super; pengguna di bawah menguji batas izin.
  await seedRole(env, { id: 'r-lihat', name: 'Lihat', permissions: { {{module}}: '{{read}}' } });
@@glob:   await seedUser(env, { id: 'u-lihat', email: LIHAT, roleIds: ['r-lihat'] });
@@loc:   await seedUser(env, {
@@loc:     id: 'u-lihat',
@@loc:     email: LIHAT,
@@loc:     assignments: [{ locationId: LOKASI, roleIds: ['r-lihat'] }],
@@loc:   });
  await seedUser(env, { id: 'u-polos', email: POLOS });
});

describe('{{plural}}', () => {
  test('izin: {{read}} cukup untuk membaca; tanpa izin 403; tanpa sesi 401', async () => {
    expect((await rest.get(LIST, { email: LIHAT })).status).toBe(200);
    expect((await rest.get(LIST, { email: POLOS })).status).toBe(403);
    expect((await rest.get(LIST, { email: null })).status).toBe(401);
@@rw:     expect((await rest.post('/{{pluralKebab}}', { email: LIHAT, body: payload('X') })).status).toBe(403);
  });

  test('buat (201), ambil (ETag updatedAt), ubah, dan daftar', async () => {
    const created = await rest.post('/{{pluralKebab}}', { body: payload('Alfa') });
    expect(created.status).toBe(201);
    const {{camel}} = await jsonOf(created);
    expect({{camel}}).toMatchObject({ name: 'Alfa' });
    const id = {{camel}}.id as string;

    const got = await rest.get(GET(id));
    expect(got.status).toBe(200);
    expect(got.headers.get('etag')).toBe(`"${{{camel}}.updatedAt as string}"`);

    env.clock.advance(60_000);
    const renamed = await rest.put(`/{{pluralKebab}}/${id}`, { body: payload('Alfa Baru') });
    expect(renamed.status).toBe(200);
    expect(await jsonOf(renamed)).toMatchObject({ id, name: 'Alfa Baru' });

    const list = (await (await rest.get(LIST)).json()) as Array<{ name: string }>;
    expect(list.map((item) => item.name)).toEqual(['Alfa Baru']);
  });

  test('nama kembar (beda huruf besar) = 409 dengan fields.name', async () => {
    await rest.post('/{{pluralKebab}}', { body: payload('Alfa') });
    const clash = await rest.post('/{{pluralKebab}}', { body: payload('ALFA') });
    expect(clash.status).toBe(409);
    expect(await jsonOf(clash)).toMatchObject({ fields: { name: 'Nama {{noun}} sudah dipakai' } });
  });

  test('versi usang lewat If-Match = 412; id tak dikenal = 404; input salah = 422', async () => {
    const created = await jsonOf(await rest.post('/{{pluralKebab}}', { body: payload('Alfa') }));
    const id = created.id as string;
    env.clock.advance(60_000);
    await rest.put(`/{{pluralKebab}}/${id}`, { body: payload('Beta') });
    const stale = await rest.put(`/{{pluralKebab}}/${id}`, {
      body: payload('Gamma'),
      headers: { 'if-match': `"${created.updatedAt as string}"` },
    });
    expect(stale.status).toBe(412);
    expect((await rest.get(GET('tidak-ada'))).status).toBe(404);
    expect((await rest.post('/{{pluralKebab}}', { body: payload('   ') })).status).toBe(422);
  });

@@loc:   test('baris di lokasi lain tidak terbaca dan tidak dapat diubah lewat izin lokasi ini', async () => {
@@loc:     const other = await rest.post('/{{pluralKebab}}', {
@@loc:       body: { name: 'Milik Lain', locationId: LOKASI_LAIN },
@@loc:     });
@@loc:     const id = (await jsonOf(other)).id as string;
@@loc:     expect((await rest.get(GET(id), { email: LIHAT })).status).toBe(404);
@@loc:     const forged = await rest.put(`/{{pluralKebab}}/${id}`, { body: payload('Bajakan') });
@@loc:     expect(forged.status).toBe(404);
@@loc:     const lain = `/{{pluralKebab}}?locationIds=${LOKASI_LAIN}`;
@@loc:     expect((await rest.get(lain, { email: LIHAT })).status).toBe(403);
@@loc:   });

  test('audit mencatat create dan update dengan target_id', async () => {
    const created = await jsonOf(await rest.post('/{{pluralKebab}}', { body: payload('Alfa') }));
    env.clock.advance(60_000);
    await rest.put(`/{{pluralKebab}}/${created.id as string}`, { body: payload('Beta') });
    const rows = await env.DB.prepare(
      "SELECT action, target_id FROM audit_log WHERE action LIKE '{{camel}}.%' ORDER BY id",
    ).all<{ action: string; target_id: string }>();
    expect(rows.results).toEqual([
      { action: '{{camel}}.create', target_id: created.id as string },
      { action: '{{camel}}.update', target_id: created.id as string },
    ]);
  });
});
