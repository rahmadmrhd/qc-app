import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

setDefaultTimeout(60_000);

let env: TestEnv;
let brandId: string;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-18T05:00:00.000Z'));
  await seedBusinessUnit(env, { id: 'bu-a', code: 'UNF', name: 'UniFi' });
  await seedBusinessUnit(env, { id: 'bu-b', code: 'MKT', name: 'MikroTik' });
  brandId = await seedBrand(env, 'Ubiquiti');
  await seedItem(env, {
    id: 'i-poe',
    brand: 'Ubiquiti',
    model: 'U-PoE',
    businessUnitIds: ['bu-a'],
  });

  await seedRole(env, { id: 'r-edit', name: 'Arrival edit', permissions: { arrival: 'edit' } });
  await seedRole(env, { id: 'r-view', name: 'Arrival view', permissions: { arrival: 'view' } });
  await seedRole(env, { id: 'r-none', name: 'Tanpa arrival', permissions: { item: 'view' } });

  await seedUser(env, {
    id: 'u-edit',
    email: 'edit@gmail.com',
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-edit'] }],
  });
  await seedUser(env, {
    id: 'u-view',
    email: 'view@gmail.com',
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-view'] }],
  });
  await seedUser(env, {
    id: 'u-none',
    email: 'none@gmail.com',
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-none'] }],
  });
});

describe('rute REST /arrivals', () => {
  test('checkSkus, importStart -> importRows -> importFinish, list, get (ETag), rows, update (If-Match 412), remove, restore', async () => {
    const checked = await restCall(env, 'edit@gmail.com', 'arrivals.checkSkus', {
      brandId,
      buId: 'bu-a',
      skus: ['U-PoE-EU'],
    });
    expect(checked.ok).toBe(true);
    if (!checked.ok) throw new Error('checkSkus gagal');
    expect((checked.data as unknown as Array<{ status: string }>)[0]?.status).toBe('match');

    const started = await restCall(env, 'edit@gmail.com', 'arrivals.importStart', {
      clientId: '123e4567-e89b-12d3-a456-426614174000',
      arrivedOn: '2026-12-18',
      poNumber: 'PO-REST',
      brandId,
      buId: 'bu-a',
      note: 'Catatan',
      fileName: 'rest.xlsx',
    });
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error('importStart gagal');
    const entryId = (started.data as { entryId: string }).entryId;

    const added = await restCall(env, 'edit@gmail.com', 'arrivals.importRows', {
      id: entryId,
      chunkIndex: 0,
      rows: [{ serial: 'SN-REST-1', sku: 'U-PoE-EU', cartonId: 'C1' }],
    });
    expect(added.ok).toBe(true);
    if (!added.ok) throw new Error('importRows gagal');
    expect(added.data).toEqual({ accepted: 1, duplicates: 0, invalid: 0 });

    const finished = await restCall(env, 'edit@gmail.com', 'arrivals.importFinish', {
      id: entryId,
      rowCount: 1,
    });
    expect(finished.ok).toBe(true);
    if (!finished.ok) throw new Error('importFinish gagal');
    const updatedAt = (finished.data as { updatedAt: string }).updatedAt;

    const client = restClient(env);
    const listRes = await client.get('/arrivals', { email: 'view@gmail.com' });
    expect(listRes.status).toBe(200);

    const getRes = await client.get(`/arrivals/${entryId}`, { email: 'view@gmail.com' });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('etag')).not.toBeNull();

    const rowsRes = await client.get(`/arrivals/${entryId}/rows?limit=50`, {
      email: 'view@gmail.com',
    });
    expect(rowsRes.status).toBe(200);

    // Update dengan If-Match usang -> 412
    const staleRes = await client.put(`/arrivals/${entryId}`, {
      email: 'edit@gmail.com',
      headers: { 'if-match': '"2020-01-01T00:00:00.000Z"' },
      body: { arrivedOn: '2026-12-19', poNumber: 'PO-2', note: 'Ubah' },
    });
    expect(staleRes.status).toBe(412);

    // Update sah
    const updated = await restCall(env, 'edit@gmail.com', 'arrivals.update', {
      id: entryId,
      expectedUpdatedAt: updatedAt,
      arrivedOn: '2026-12-19',
      poNumber: 'PO-2',
      note: 'Ubah',
    });
    expect(updated.ok).toBe(true);

    // Remove & restore
    const removed = await restCall(env, 'edit@gmail.com', 'arrivals.remove', { id: entryId });
    expect(removed.ok).toBe(true);
    const restored = await restCall(env, 'edit@gmail.com', 'arrivals.restore', { id: entryId });
    expect(restored.ok).toBe(true);
  });

  test('tanpa izin arrival -> 403 FORBIDDEN; view mencoba tulis -> 403', async () => {
    const client = restClient(env);
    const listForbidden = await client.get('/arrivals', { email: 'none@gmail.com' });
    expect(listForbidden.status).toBe(403);

    const checkForbidden = await client.post('/arrivals/check-skus', {
      email: 'view@gmail.com',
      body: { brandId, buId: 'bu-a', skus: ['U-PoE'] },
    });
    expect(checkForbidden.status).toBe(403);

    const startForbidden = await client.post('/arrivals/imports', {
      email: 'view@gmail.com',
      body: {
        clientId: '123e4567-e89b-12d3-a456-426614174001',
        arrivedOn: '2026-12-18',
        poNumber: '',
        brandId,
        buId: 'bu-a',
        note: '',
        fileName: 'a.xlsx',
      },
    });
    expect(startForbidden.status).toBe(403);
  });
});
