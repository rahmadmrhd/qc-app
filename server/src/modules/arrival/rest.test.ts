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
  await seedRole(env, {
    id: 'r-both',
    name: 'Arrival + item edit',
    permissions: { arrival: 'edit', item: 'edit' },
  });
  await seedRole(env, { id: 'r-none', name: 'Tanpa arrival', permissions: { item: 'view' } });

  await seedUser(env, {
    id: 'u-edit',
    email: 'edit@gmail.com',
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-edit'] }],
  });
  await seedUser(env, {
    id: 'u-both',
    email: 'both@gmail.com',
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-both'] }],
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

  test('S11: brands.list dan businessUnits.options terbuka bagi arrival: view; arrivals.itemOptions ber-BU dan berpaginasi', async () => {
    const otherBrandId = await seedBrand(env, 'MikroTik');
    await seedItem(env, {
      id: 'i-inactive',
      brand: 'Ubiquiti',
      model: 'U-PoE-Inactive',
      status: 'inactive',
      businessUnitIds: ['bu-a'],
    });
    await seedItem(env, {
      id: 'i-deleted',
      brand: 'Ubiquiti',
      model: 'U-PoE-Deleted',
      businessUnitIds: ['bu-a'],
    });
    await env.DB.prepare(
      "UPDATE items SET deleted_at = '2026-12-17T00:00:00.000Z', deleted_by = 'admin@gmail.com' WHERE id = 'i-deleted'",
    ).run();
    await seedItem(env, {
      id: 'i-other-bu',
      brand: 'Ubiquiti',
      model: 'U-PoE-B',
      businessUnitIds: ['bu-b'],
    });
    await seedItem(env, {
      id: 'i-other-brand',
      brand: 'MikroTik',
      model: 'RB750',
      businessUnitIds: ['bu-a'],
    });
    expect(otherBrandId).toBeTruthy();
    await seedItem(env, {
      id: 'i-two-bu',
      brand: 'Ubiquiti',
      model: 'U-PoE-Two',
      businessUnitIds: ['bu-a', 'bu-b'],
    });

    const client = restClient(env);

    // Pemegang arrival: view saja (tanpa item: view) dapat membaca brands.list (hidup) & businessUnits.options.
    const brandsOk = await client.get('/brands', { email: 'view@gmail.com' });
    expect(brandsOk.status).toBe(200);
    // status=deleted tetap butuh item: manage -> 403.
    const brandsDeleted = await client.get('/brands?status=deleted', { email: 'view@gmail.com' });
    expect(brandsDeleted.status).toBe(403);

    const busOk = await client.get('/business-units/options', { email: 'view@gmail.com' });
    expect(busOk.status).toBe(200);

    // arrivals.itemOptions: butuh arrival: edit (view -> 403, BU di luar hak -> 404).
    const optForbidden = await client.get(`/arrivals/item-options?brandId=${brandId}&buId=bu-a`, {
      email: 'view@gmail.com',
    });
    expect(optForbidden.status).toBe(403);

    const optWrongBu = await client.get(`/arrivals/item-options?brandId=${brandId}&buId=bu-b`, {
      email: 'edit@gmail.com',
    });
    expect(optWrongBu.status).toBe(404);

    // Hasil hanya item hidup (aktif + nonaktif) milik Brand + BU yang boleh diedit.
    const page1 = await restCall(env, 'edit@gmail.com', 'arrivals.itemOptions', {
      brandId,
      buId: 'bu-a',
      limit: 1,
    });
    expect(page1.ok).toBe(true);
    if (!page1.ok) throw new Error('itemOptions page1 gagal');
    const p1Data = page1.data as {
      items: Array<{
        id: string;
        model: string;
        brandName: string;
        active: boolean;
        canEdit: boolean;
      }>;
      nextCursor: string | null;
    };
    expect(p1Data.items).toEqual([
      { id: 'i-poe', model: 'U-PoE', brandName: 'Ubiquiti', active: true, canEdit: false },
    ]);
    expect(p1Data.nextCursor).not.toBeNull();

    // canEdit dihitung server: butuh level edit item pada SEMUA BU item (tanpa membocorkan id BU lain).
    const canEditOf = async (email: string) => {
      const res = await restCall(env, email, 'arrivals.itemOptions', {
        brandId,
        buId: 'bu-a',
        ids: ['i-poe', 'i-two-bu'],
      });
      if (!res.ok) throw new Error('itemOptions ids gagal');
      const items = (res.data as { items: Array<{ id: string; canEdit: boolean }> }).items;
      return Object.fromEntries(items.map((it) => [it.id, it.canEdit]));
    };
    expect(await canEditOf('edit@gmail.com')).toEqual({ 'i-poe': false, 'i-two-bu': false });
    expect(await canEditOf('both@gmail.com')).toEqual({ 'i-poe': true, 'i-two-bu': false });

    const page2 = await restCall(env, 'edit@gmail.com', 'arrivals.itemOptions', {
      brandId,
      buId: 'bu-a',
      limit: 1,
      cursor: p1Data.nextCursor as string,
    });
    expect(page2.ok).toBe(true);
    if (!page2.ok) throw new Error('itemOptions page2 gagal');
    const p2Data = page2.data as typeof p1Data;
    expect(p2Data.items).toEqual([
      {
        id: 'i-inactive',
        model: 'U-PoE-Inactive',
        brandName: 'Ubiquiti',
        active: false,
        canEdit: false,
      },
    ]);
    // i-two-bu (U-PoE-Two) masih menyusul di halaman berikutnya.
    expect(p2Data.nextCursor).not.toBeNull();

    // Pencarian query dan resolusi ids
    const queried = await restCall(env, 'edit@gmail.com', 'arrivals.itemOptions', {
      brandId,
      buId: 'bu-a',
      query: 'inactive',
    });
    expect(queried.ok).toBe(true);
    if (queried.ok) {
      expect((queried.data as typeof p1Data).items.map((x) => x.id)).toEqual(['i-inactive']);
    }

    const byIds = await restCall(env, 'edit@gmail.com', 'arrivals.itemOptions', {
      brandId,
      buId: 'bu-a',
      ids: ['i-inactive', 'i-other-bu', 'i-deleted'],
    });
    expect(byIds.ok).toBe(true);
    if (byIds.ok) {
      expect((byIds.data as typeof p1Data).items.map((x) => x.id)).toEqual(['i-inactive']);
      expect((byIds.data as typeof p1Data).nextCursor).toBeNull();
    }

    // ids > 20 ditolak 400 VALIDATION
    const tooManyIds = await restCall(env, 'edit@gmail.com', 'arrivals.itemOptions', {
      brandId,
      buId: 'bu-a',
      ids: Array.from({ length: 21 }, (_, i) => `id-${i}`),
    });
    expect(tooManyIds.ok).toBe(false);
    if (!tooManyIds.ok) expect(tooManyIds.error.code).toBe('VALIDATION');

    // S4 REST: chunkIndex melampaui INT32 -> 400 bukan 500
    const badChunk = await client.post('/arrivals/imports/any-id/rows', {
      email: 'edit@gmail.com',
      body: {
        chunkIndex: 2_147_483_648,
        rows: [{ serial: 'S1', sku: 'U-PoE', cartonId: '' }],
      },
    });
    expect(badChunk.status).toBe(422);

    // D1 REST: checkSkus & importRows dengan skuMap ber-ULID; itemId bukan ULID atau BU lain -> 400 generik
    const ulidItem = '01j9z8x7w6v5t4s3r2q1p0n9m8';
    const ulidOtherBu = '01j9z8x7w6v5t4s3r2q1p0n9m9';
    await seedItem(env, {
      id: ulidItem,
      brand: 'Ubiquiti',
      model: 'U7-Target',
      businessUnitIds: ['bu-a'],
    });
    await seedItem(env, {
      id: ulidOtherBu,
      brand: 'Ubiquiti',
      model: 'U7-OtherBU',
      businessUnitIds: ['bu-b'],
    });

    const mappedCheck = await restCall(env, 'edit@gmail.com', 'arrivals.checkSkus', {
      brandId,
      buId: 'bu-a',
      skus: ['VENDOR-NEW-EU', 'U-PoE-EU'],
      skuMap: [
        { sku: 'VENDOR-NEW', itemId: ulidItem },
        { sku: 'U-PoE', itemId: ulidItem },
      ],
    });
    expect(mappedCheck.ok).toBe(true);
    if (mappedCheck.ok) {
      const list = mappedCheck.data as unknown as Array<{ status: string; itemId: string | null }>;
      expect(list[0]).toMatchObject({ status: 'mapped', itemId: ulidItem });
      // Cocok otomatis menang atas skuMap
      expect(list[1]).toMatchObject({ status: 'match', itemId: 'i-poe' });
    }

    const wrongBuMap = await restCall(env, 'edit@gmail.com', 'arrivals.checkSkus', {
      brandId,
      buId: 'bu-a',
      skus: ['VENDOR-NEW'],
      skuMap: [{ sku: 'VENDOR-NEW', itemId: ulidOtherBu }],
    });
    // Pemeriksaan bersikap lunak: pemetaan yang Itemnya tidak valid dilewati (SKU jadi missing), bukan galat
    // yang membuat seluruh tabel pemeriksaan buntu. Penyimpanan (importRows) tetap menolak.
    expect(wrongBuMap.ok).toBe(true);
    if (wrongBuMap.ok) {
      const list = wrongBuMap.data as unknown as Array<{ status: string; itemId: string | null }>;
      expect(list[0]).toMatchObject({ status: 'missing', itemId: null });
    }

    // itemId non-ULID (mis. data seed dev) diterima selama Item-nya valid
    const nonUlidMap = await restCall(env, 'edit@gmail.com', 'arrivals.checkSkus', {
      brandId,
      buId: 'bu-a',
      skus: ['VENDOR-NEW'],
      skuMap: [{ sku: 'VENDOR-NEW', itemId: 'i-poe' }],
    });
    expect(nonUlidMap.ok).toBe(true);
    if (nonUlidMap.ok) {
      expect((nonUlidMap.data as unknown as Array<{ status: string }>)[0]?.status).toBe('mapped');
    }
  });
});
