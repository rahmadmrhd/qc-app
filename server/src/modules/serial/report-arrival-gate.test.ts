import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { brandIdOf } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam
type Json = any;

let env: TestEnv;
const W = SERIAL_USERS.writer;
const call = (id: string, input: unknown): Promise<Json> => restCall(env, W, id, input);

async function seedArrival(serial: string, itemId: string): Promise<void> {
  const at = '2026-11-12T01:00:00.000Z';
  await env.DB.prepare(
    'INSERT INTO arrival_entries (id, number, status, import_client_id, arrived_on, po_number, brand_id, bu_id, note, file_name, row_count, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      'arr-1',
      'BM/A/2611-0001',
      'active',
      'imp-1',
      '2026-11-12',
      '',
      brandIdOf('Merk'),
      'bu-a',
      '',
      'f.xlsx',
      1,
      at,
      'x@gmail.com',
      at,
      'x@gmail.com',
    )
    .run();
  await env.DB.prepare(
    'INSERT INTO arrival_rows (id, entry_id, serial, sku, item_id, carton_id, seq, chunk_index) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
  )
    .bind('arr-1-r1', 'arr-1', serial, 'Beta', itemId, 'CTN-9', 1)
    .run();
}

const create = (unit: Json) =>
  call('serialReports.create', {
    clientId: crypto.randomUUID(),
    buId: 'bu-a',
    openedOn: '2026-11-12',
    note: 'Catatan laporan',
    photoIds: [],
    units: [unit],
  });

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-12T03:00:00.000Z'));
  await seedSerialWorld(env);
  await seedSerial(env, { id: 'sn-ok-1', serial: 'OK-001', locationId: 'loc-sby' });
});

describe('serialReports.create: gerbang Barang Masuk', () => {
  test('unit baru bertipe salah ditolak, tipe sesuai lolos', async () => {
    await seedArrival('NEW-1', 'i-a2');
    const bad = await create({
      kind: 'new',
      serial: 'NEW-1',
      itemId: 'i-a1',
      locationId: 'loc-sby',
      unitNote: 'rusak',
      unitPhotoIds: [],
    });
    expect(bad.ok).toBe(false);
    expect(bad.error.message).toContain('BM/A/2611-0001');
    const good = await create({
      kind: 'new',
      serial: 'NEW-1',
      itemId: 'i-a2',
      locationId: 'loc-sby',
      unitNote: 'rusak',
      unitPhotoIds: [],
    });
    expect(good.ok).toBe(true);
  });

  test('unit terdaftar yang tipenya tak sesuai Barang Masuk ditolak', async () => {
    await seedArrival('OK-001', 'i-a2');
    const out = await create({
      kind: 'existing',
      serialId: 'sn-ok-1',
      serial: 'OK-001',
      unitNote: 'rusak',
      unitPhotoIds: [],
    });
    expect(out.ok).toBe(false);
    expect(out.error.message).toContain('BM/A/2611-0001');
  });
});
