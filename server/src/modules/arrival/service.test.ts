import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { isAppError } from '@server/core/errors';
import { loadUserContext } from '@server/modules/access/context';
import { listActivity } from '@server/modules/activity/service';
import { seedBusinessUnit, seedLocation, seedRole, seedUser } from '@server-test/access-fixtures';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { seedSerial } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { importFinish, importRows, importStart } from './import';
import {
  getArrival,
  listArrivalRows,
  listArrivals,
  removeArrival,
  restoreArrival,
  updateArrival,
} from './service';

setDefaultTimeout(60_000);

let env: TestEnv;
let brandId: string;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-18T05:00:00.000Z'));
  await seedLocation(env, { id: 'loc-sby', code: 'SBY', name: 'Surabaya' });
  await seedBusinessUnit(env, { id: 'bu-a', code: 'UNF', name: 'UniFi' });
  await seedBusinessUnit(env, { id: 'bu-b', code: 'MKT', name: 'MikroTik' });
  brandId = await seedBrand(env, 'Ubiquiti');

  await seedItem(env, {
    id: 'i-lbe',
    brand: 'Ubiquiti',
    model: 'LBE-M5-23',
    businessUnitIds: ['bu-a'],
  });
  await seedItem(env, {
    id: 'i-af',
    brand: 'Ubiquiti',
    model: 'AF-5G30-S45',
    businessUnitIds: ['bu-a'],
  });
  await seedItem(env, {
    id: 'i-b',
    brand: 'Ubiquiti',
    model: 'U7-Pro',
    businessUnitIds: ['bu-b'],
  });

  await seedRole(env, { id: 'r-arr-edit', name: 'Arrival edit', permissions: { arrival: 'edit' } });
  await seedRole(env, { id: 'r-arr-view', name: 'Arrival view', permissions: { arrival: 'view' } });
  await seedRole(env, {
    id: 'r-arr-ser',
    name: 'Arrival+Serial view',
    permissions: { arrival: 'view', serial: 'view' },
  });

  await seedUser(env, {
    id: 'u-edit-a',
    email: 'edit-a@gmail.com',
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-arr-edit'] }],
  });
  await seedUser(env, {
    id: 'u-edit-b',
    email: 'edit-b@gmail.com',
    buAssignments: [{ buId: 'bu-b', roleIds: ['r-arr-edit'] }],
  });
  await seedUser(env, {
    id: 'u-view-a',
    email: 'view-a@gmail.com',
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-arr-view'] }],
  });
  await seedUser(env, {
    id: 'u-reader',
    email: 'reader@gmail.com',
    buAssignments: [
      { buId: 'bu-a', roleIds: ['r-arr-ser'] },
      { buId: 'bu-b', roleIds: ['r-arr-view'] },
    ],
  });
});

async function userOf(email: string) {
  const ctx = await loadUserContext(env, email);
  if (!ctx) throw new Error(`user ${email} tidak ada`);
  return ctx;
}

async function createEntry(
  email: string,
  opts: {
    clientId: string;
    buId: string;
    arrivedOn?: string;
    poNumber?: string;
    note?: string;
    rows: Array<{ serial: string; sku: string; cartonId: string }>;
  },
) {
  const user = await userOf(email);
  const { entryId } = await importStart(env, user, {
    clientId: opts.clientId,
    arrivedOn: opts.arrivedOn ?? '2026-12-18',
    poNumber: opts.poNumber ?? 'PO-1',
    brandId,
    buId: opts.buId,
    note: opts.note ?? '',
    fileName: 'data.xlsx',
  });
  const res = await importRows(env, user, entryId, { chunkIndex: 0, rows: opts.rows });
  return importFinish(env, user, entryId, { rowCount: res.accepted });
}

describe('service Barang Masuk', () => {
  test('listArrivals hanya memuat entry active pada BU terbaca; status deleted hanya bagi edit', async () => {
    const editA = await userOf('edit-a@gmail.com');
    const viewA = await userOf('view-a@gmail.com');

    // Draft tidak boleh tampil di daftar
    await importStart(env, editA, {
      clientId: '11111111-1111-1111-1111-111111111111',
      arrivedOn: '2026-12-18',
      poNumber: 'PO-DRAFT',
      brandId,
      buId: 'bu-a',
      note: '',
      fileName: 'draft.xlsx',
    });

    const entryA = await createEntry('edit-a@gmail.com', {
      clientId: '22222222-2222-2222-2222-222222222222',
      buId: 'bu-a',
      poNumber: 'PO-ALPHA',
      rows: [{ serial: 'SN-A1', sku: 'LBE-M5-23', cartonId: 'C1' }],
    });
    const entryB = await createEntry('edit-b@gmail.com', {
      clientId: '33333333-3333-3333-3333-333333333333',
      buId: 'bu-b',
      poNumber: 'PO-BETA',
      rows: [{ serial: 'SN-B1', sku: 'U7-Pro', cartonId: 'C2' }],
    });

    const listA = await listArrivals(env, viewA, {});
    expect(listA.items.map((x) => x.id)).toEqual([entryA.id]);
    expect(listA.items[0]?.poNumber).toBe('PO-ALPHA');

    // Pencarian No PO
    const searchPo = await listArrivals(env, viewA, { q: 'alpha' });
    expect(searchPo.items.map((x) => x.id)).toEqual([entryA.id]);

    // status: 'deleted' bagi viewer -> FORBIDDEN
    try {
      await listArrivals(env, viewA, { status: 'deleted' });
      throw new Error('Diharapkan FORBIDDEN');
    } catch (error) {
      expect(isAppError(error) && error.code === 'FORBIDDEN').toBe(true);
    }

    // Hapus entryA -> muncul di status: 'deleted' untuk editA, hilang dari live
    await removeArrival(env, editA, entryA.id);
    expect((await listArrivals(env, editA, {})).items).toEqual([]);
    const deletedList = await listArrivals(env, editA, { status: 'deleted' });
    expect(deletedList.items.map((x) => x.id)).toEqual([entryA.id]);
    expect(deletedList.items[0]?.deleted?.deletedBy).toBe('edit-a@gmail.com');

    // Entry BU B tak pernah bocor ke editA
    try {
      await getArrival(env, editA, entryB.id);
      throw new Error('Diharapkan NOT_FOUND');
    } catch (error) {
      expect(isAppError(error) && error.code === 'NOT_FOUND').toBe(true);
    }
  });

  test('getArrival.groups urut itemName + recordedCount; listArrivalRows paginasi, pencarian, dan serialId ber-BU', async () => {
    const entry = await createEntry('edit-a@gmail.com', {
      clientId: '44444444-4444-4444-4444-444444444444',
      buId: 'bu-a',
      rows: [
        { serial: 'SN-LBE-1', sku: 'LBE-M5-23', cartonId: 'CTN-1' },
        { serial: 'SN-AF-1', sku: 'AF-5G30-S45', cartonId: 'CTN-2' },
        { serial: 'SN-AF-2', sku: 'AF-5G30-S45', cartonId: 'CTN-3' },
        { serial: 'SN-AF-3', sku: 'AF-5G30-S45', cartonId: 'CTN-3' },
      ],
    });

    // Serial SN-AF-1 tercatat di BU A (terbaca reader), SN-AF-2 tercatat di BU B (tidak terbaca serial oleh reader)
    await seedSerial(env, { id: 'ser-a1', serial: 'SN-AF-1', buId: 'bu-a', itemId: 'i-af' });
    await seedSerial(env, { id: 'ser-b2', serial: 'SN-AF-2', buId: 'bu-b', itemId: 'i-af' });

    const reader = await userOf('reader@gmail.com');
    const detail = await getArrival(env, reader, entry.id);
    // SN-AF-2 tercatat di BU B (tak terbaca oleh reader): recordedCount hanya menghitung serial yang terbaca.
    expect(detail.groups).toEqual([
      { itemId: 'i-af', itemName: 'AF-5G30-S45', count: 3, recordedCount: 1 },
      { itemId: 'i-lbe', itemName: 'LBE-M5-23', count: 1, recordedCount: 0 },
    ]);

    // Pengguna tanpa izin `serial: view` sama sekali: recordedCount = 0 dan seluruh serialId = null.
    const viewOnly = await userOf('view-a@gmail.com');
    const detailViewOnly = await getArrival(env, viewOnly, entry.id);
    expect(detailViewOnly.groups).toEqual([
      { itemId: 'i-af', itemName: 'AF-5G30-S45', count: 3, recordedCount: 0 },
      { itemId: 'i-lbe', itemName: 'LBE-M5-23', count: 1, recordedCount: 0 },
    ]);
    const rowsViewOnly = await listArrivalRows(env, viewOnly, entry.id, { itemId: 'i-af' });
    expect(rowsViewOnly.items.every((r) => r.serialId === null)).toBe(true);

    // Paginasi stabil dengan itemId + limit 2
    const page1 = await listArrivalRows(env, reader, entry.id, { itemId: 'i-af', limit: 2 });
    expect(page1.items.map((r) => [r.serial, r.serialId])).toEqual([
      ['SN-AF-1', 'ser-a1'],
      ['SN-AF-2', null], // di BU B, reader tak punya serial: view pada BU B
    ]);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await listArrivalRows(env, reader, entry.id, {
      itemId: 'i-af',
      cursor: page1.nextCursor as string,
      limit: 2,
    });
    expect(page2.items.map((r) => [r.serial, r.serialId])).toEqual([['SN-AF-3', null]]);
    expect(page2.nextCursor).toBeNull();

    // Pencarian q cocokkan serial atau karton
    const byCarton = await listArrivalRows(env, reader, entry.id, { q: 'ctn-1' });
    expect(byCarton.items.map((r) => r.serial)).toEqual(['SN-LBE-1']);
    const bySerial = await listArrivalRows(env, reader, entry.id, { q: 'af-2' });
    expect(bySerial.items.map((r) => r.serial)).toEqual(['SN-AF-2']);
  });

  test('updateArrival (stale -> 412), remove/restore, dan audit terbaca lewat activity.list kind arrival', async () => {
    const editA = await userOf('edit-a@gmail.com');
    const viewA = await userOf('view-a@gmail.com');
    const editB = await userOf('edit-b@gmail.com');

    const created = await createEntry('edit-a@gmail.com', {
      clientId: '55555555-5555-5555-5555-555555555555',
      buId: 'bu-a',
      poNumber: 'PO-OLD',
      note: 'Awal',
      rows: [{ serial: 'SN-U1', sku: 'LBE-M5-23', cartonId: 'C1' }],
    });

    const updated = await updateArrival(
      env,
      editA,
      created.id,
      { arrivedOn: '2026-12-19', poNumber: 'PO-NEW', note: 'Diubah' },
      created.updatedAt,
    );
    expect(updated.arrivedOn).toBe('2026-12-19');
    expect(updated.poNumber).toBe('PO-NEW');
    expect(updated.note).toBe('Diubah');
    expect(updated.updatedAt).not.toBe(created.updatedAt);

    // D2: tanggal kedatangan di masa depan diizinkan saat updateArrival
    const updatedFuture = await updateArrival(
      env,
      editA,
      created.id,
      { arrivedOn: '2099-06-15', poNumber: 'PO-NEW', note: 'Diubah' },
      updated.updatedAt,
    );
    expect(updatedFuture.arrivedOn).toBe('2099-06-15');

    // Versi usang -> staleError (CONFLICT dengan stale: true -> 412 di REST)
    try {
      await updateArrival(
        env,
        editA,
        created.id,
        { arrivedOn: '2026-12-20', poNumber: 'PO-X', note: '' },
        created.updatedAt,
      );
      throw new Error('Diharapkan staleError');
    } catch (error) {
      expect(isAppError(error) && error.code === 'CONFLICT' && error.stale === true).toBe(true);
    }

    await removeArrival(env, editA, created.id);
    const restored = await restoreArrival(env, editA, created.id);
    expect(restored.deleted).toBeUndefined();

    // Semua 5 audit terbaca lewat activity.list kind 'arrival'
    const act = await listActivity(env, viewA, { kind: 'arrival', id: created.id, limit: 20 });
    expect(act.entries.map((e) => e.action)).toEqual([
      'arrival.restore',
      'arrival.delete',
      'arrival.update',
      'arrival.update',
      'arrival.import',
    ]);

    // Pengguna BU lain ditolak NOT_FOUND pada activity.list
    try {
      await listActivity(env, editB, { kind: 'arrival', id: created.id, limit: 20 });
      throw new Error('Diharapkan NOT_FOUND');
    } catch (error) {
      expect(isAppError(error) && error.code === 'NOT_FOUND').toBe(true);
    }
  });
});
