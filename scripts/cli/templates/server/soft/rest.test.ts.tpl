import { beforeEach, describe, expect, test } from 'bun:test';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { jsonOf, restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

let env: TestEnv;
let rest: ReturnType<typeof restClient>;

const LIHAT = 'lihat@gmail.com';
const POLOS = 'polos@gmail.com';

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('{{today}}T00:00:00.000Z'));
  rest = restClient(env);
  // Pengguna bawaan klien = admin super; pengguna di bawah menguji batas izin.
  await seedRole(env, { id: 'r-lihat', name: 'Lihat', permissions: { {{module}}: '{{read}}' } });
  await seedUser(env, { id: 'u-lihat', email: LIHAT, roleIds: ['r-lihat'] });
  await seedUser(env, { id: 'u-polos', email: POLOS });
});

async function buat(name: string): Promise<{ id: string; updatedAt: string }> {
  const response = await rest.post('/{{pluralKebab}}', { body: { name } });
  expect(response.status).toBe(201);
  const {{camel}} = await jsonOf(response);
  return { id: {{camel}}.id as string, updatedAt: {{camel}}.updatedAt as string };
}

describe('{{plural}}', () => {
  test('izin: {{read}} membaca; tanpa izin 403; tanpa sesi 401', async () => {
@@rm:     const { id } = await buat('Alfa');
@@nrm:     await buat('Alfa');
    expect((await rest.get('/{{pluralKebab}}', { email: LIHAT })).status).toBe(200);
    expect((await rest.get('/{{pluralKebab}}', { email: POLOS })).status).toBe(403);
    expect((await rest.get('/{{pluralKebab}}', { email: null })).status).toBe(401);
@@rw:     expect((await rest.post('/{{pluralKebab}}', { email: LIHAT, body: { name: 'X' } })).status).toBe(403);
@@rm:     expect(
@@rm:       (await rest.patch(`/{{pluralKebab}}/${id}`, { email: LIHAT, body: { status: 'inactive' } })).status,
@@rm:     ).toBe(403);
@@rm:     expect((await rest.del(`/{{pluralKebab}}/${id}`, { email: LIHAT })).status).toBe(403);
  });

  test('buat, ubah, dan nama kembar = 409', async () => {
    const { id } = await buat('Alfa');
    env.clock.advance(60_000);
    const renamed = await rest.put(`/{{pluralKebab}}/${id}`, { body: { name: 'Alfa Baru' } });
    expect(renamed.status).toBe(200);
    const clash = await rest.post('/{{pluralKebab}}', { body: { name: 'ALFA BARU' } });
    expect(clash.status).toBe(409);
    expect(await jsonOf(clash)).toMatchObject({ fields: { name: 'Nama {{noun}} sudah dipakai' } });
  });

  test('hapus: wajib Nonaktif; hilang dari daftar bawaan; terlihat di status=deleted hanya bagi {{manage}}', async () => {
    const { id } = await buat('Alfa');
    const early = await rest.del(`/{{pluralKebab}}/${id}`);
    expect(early.status).toBe(409);
    expect((await rest.patch(`/{{pluralKebab}}/${id}`, { body: { status: 'inactive' } })).status).toBe(200);
    env.clock.advance(60_000);
    expect((await rest.del(`/{{pluralKebab}}/${id}`)).status).toBe(200);
    // Hapus ulang idempoten.
    expect((await rest.del(`/{{pluralKebab}}/${id}`)).status).toBe(200);

    const live = (await (await rest.get('/{{pluralKebab}}')).json()) as unknown[];
    expect(live).toHaveLength(0);
    const deleted = (await (await rest.get('/{{pluralKebab}}?status=deleted')).json()) as Array<{
      id: string;
      deleted?: { deletedBy: string };
    }>;
    expect(deleted.map((item) => item.id)).toEqual([id]);
    expect(deleted[0]?.deleted?.deletedBy).toBe('admin@gmail.com');
@@rm:     expect((await rest.get('/{{pluralKebab}}?status=deleted', { email: LIHAT })).status).toBe(403);
@@rm:     expect((await rest.get(`/{{pluralKebab}}/${id}`, { email: LIHAT })).status).toBe(404);
    // Mengubah {{noun}} terhapus = 404.
    expect((await rest.put(`/{{pluralKebab}}/${id}`, { body: { name: 'Baru' } })).status).toBe(404);
  });

  test('pulihkan: bentrok nama dengan {{noun}} hidup = 409; nama terhapus bisa dipakai ulang', async () => {
    const lama = await buat('Alfa');
    await rest.patch(`/{{pluralKebab}}/${lama.id}`, { body: { status: 'inactive' } });
    await rest.del(`/{{pluralKebab}}/${lama.id}`);
    // Nama yang sama boleh dipakai baris baru karena yang lama terhapus (indeks `_live`).
    await buat('Alfa');
    const conflict = await rest.post(`/{{pluralKebab}}/${lama.id}/restore`);
    expect(conflict.status).toBe(409);
  });

  test('pulihkan tanpa bentrok: kembali Nonaktif dan jejak hapus hilang; audit memuat target_id', async () => {
    const { id } = await buat('Alfa');
    await rest.patch(`/{{pluralKebab}}/${id}`, { body: { status: 'inactive' } });
    await rest.del(`/{{pluralKebab}}/${id}`);
    const restored = await rest.post(`/{{pluralKebab}}/${id}/restore`);
    expect(restored.status).toBe(200);
    const dto = await jsonOf(restored);
    expect(dto).toMatchObject({ id, status: 'inactive' });
    expect(dto.deleted).toBeUndefined();
    const rows = await env.DB.prepare(
      "SELECT action, target_id FROM audit_log WHERE action LIKE '{{camel}}.%' ORDER BY id",
    ).all<{ action: string; target_id: string }>();
    expect(rows.results.map((row) => row.action)).toEqual([
      '{{camel}}.create',
      '{{camel}}.deactivate',
      '{{camel}}.delete',
      '{{camel}}.restore',
    ]);
    for (const row of rows.results) expect(row.target_id).toBe(id);
  });
});
