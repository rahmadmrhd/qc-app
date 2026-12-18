import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { brandIdOf } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { seedSerial } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { seedWarehouseWorld, WH_USERS } from '@server-test/warehouse-fixtures';
import { arrivalMismatchMessage } from '@shared/arrival';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
// Pengguna WH hanya punya `serialwh: edit` di BU A (tanpa izin `arrival`).
const E = WH_USERS.edit;

const call = async (email: string, id: string, input: unknown): Promise<CallOut> =>
  (await restCall(env, email, id, input)) as CallOut;

async function seedArrival(entry: {
  id: string;
  number: string;
  buId?: string;
  status?: 'active' | 'draft';
  rows: Array<{ serial: string; itemId: string; cartonId?: string; sku?: string }>;
}): Promise<void> {
  const now = '2026-11-12T01:00:00.000Z';
  await env.DB.prepare(
    'INSERT INTO arrival_entries (id, number, status, import_client_id, arrived_on, po_number, brand_id, bu_id, note, file_name, row_count, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      entry.id,
      entry.number,
      entry.status ?? 'active',
      `imp-${entry.id}`,
      '2026-11-12',
      'PO-WH-01',
      brandIdOf('Merk'),
      entry.buId ?? 'bu-b',
      'Catatan gudang',
      'arrival.xlsx',
      entry.rows.length,
      now,
      'importer@gmail.com',
      now,
      'importer@gmail.com',
    )
    .run();
  for (const [index, r] of entry.rows.entries()) {
    await env.DB.prepare(
      'INSERT INTO arrival_rows (id, entry_id, serial, sku, item_id, carton_id, seq, chunk_index) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
    )
      .bind(
        `${entry.id}-r${index + 1}`,
        entry.id,
        r.serial,
        r.sku ?? 'Beta',
        r.itemId,
        r.cartonId ?? 'CTN-WH',
        index + 1,
      )
      .run();
  }
}

const fresh = (serial: string, over: Record<string, unknown> = {}) => ({
  kind: 'new' as const,
  clientId: crypto.randomUUID(),
  serial,
  locationId: 'loc-sby',
  testDate: '2026-11-12',
  ...over,
});

function submit(
  rows: Record<string, unknown>[],
  headerOver: Record<string, unknown> = {},
  email: string = E,
) {
  return call(email, 'serialWarehouse.submit', {
    clientId: crypto.randomUUID(),
    chunkIndex: 0,
    header: {
      mode: 'note',
      dispatchedOn: '2026-11-12',
      orderNumber: '',
      buId: 'bu-a',
      customerName: '',
      itemId: 'i-a1',
      note: '',
      handoverIds: [],
      boxStart: 1,
      boxSize: 10,
      total: rows.length,
      chunkSize: 200,
      ...headerOver,
    },
    rows,
  });
}

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-12T03:00:00.000Z'));
  await seedWarehouseWorld(env);
});

describe('serialwh submit: gerbang tipe Barang Masuk', () => {
  test('serial salah tipe dilewati dengan alasan persis; serial lain di potongan sama tetap tersimpan', async () => {
    await seedArrival({
      id: 'arr-wh1',
      number: 'BM/B/2611-0021',
      buId: 'bu-b',
      rows: [
        { serial: 'WH-WRONG', itemId: 'i-a2', cartonId: 'K-901' },
        { serial: 'WH-MATCH', itemId: 'i-a1', cartonId: 'K-902' },
      ],
    });

    const out = await submit([fresh('WH-WRONG'), fresh('WH-MATCH'), fresh('WH-FREE')]);
    expect(out.ok).toBe(true);
    expect(out.data.status).toBe('done');
    expect(out.data.created).toBe(2);
    expect(out.data.serials).toEqual(['WH-MATCH', 'WH-FREE']);

    const expectedReason = arrivalMismatchMessage('WH-WRONG', 'Alfa', {
      itemName: 'Beta',
      entryNumber: 'BM/B/2611-0021',
      cartonId: 'K-901',
    });
    expect(out.data.skipped).toEqual([{ serial: 'WH-WRONG', reason: expectedReason }]);
    expect(out.data.skippedTotal).toEqual([{ serial: 'WH-WRONG', reason: expectedReason }]);
  });

  test('serial pair: nomor 2 salah tipe dilewati dan tidak membatalkan potongan', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a1'").run();
    await seedArrival({
      id: 'arr-wh-pair',
      number: 'BM/A/2611-0022',
      buId: 'bu-a',
      rows: [{ serial: 'WH-P2-BAD', itemId: 'i-a2', cartonId: 'K-PAIR' }],
    });

    const out = await submit([
      fresh('WH-P1-A', { serial2: 'WH-P2-BAD' }),
      fresh('WH-P1-B', { serial2: 'WH-P2-OK' }),
    ]);
    expect(out.ok).toBe(true);
    expect(out.data.created).toBe(1);
    expect(out.data.serials).toEqual(['WH-P1-B']);
    expect(out.data.skipped).toEqual([
      {
        serial: 'WH-P1-A',
        reason: arrivalMismatchMessage('WH-P2-BAD', 'Alfa', {
          itemName: 'Beta',
          entryNumber: 'BM/A/2611-0022',
          cartonId: 'K-PAIR',
        }),
      },
    ]);
  });

  test('serial yang sudah tercatat tetapi bertentangan dengan rujukan kedatangan juga dilewati', async () => {
    await seedSerial(env, { id: 'sn-wh-ex', serial: 'WH-EX-BAD', itemId: 'i-a1', buId: 'bu-a' });
    await seedArrival({
      id: 'arr-wh-ex',
      number: 'BM/A/2611-0023',
      buId: 'bu-a',
      rows: [{ serial: 'WH-EX-BAD', itemId: 'i-a2', cartonId: 'K-EX' }],
    });

    const out = await submit([
      { kind: 'existing', serialId: 'sn-wh-ex', serial: 'WH-EX-BAD' },
      fresh('WH-OK-1'),
    ]);
    expect(out.ok).toBe(true);
    expect(out.data.serials).toEqual(['WH-OK-1']);
    expect(out.data.skipped).toEqual([
      {
        serial: 'WH-EX-BAD',
        reason: arrivalMismatchMessage('WH-EX-BAD', 'Alfa', {
          itemName: 'Beta',
          entryNumber: 'BM/A/2611-0023',
          cartonId: 'K-EX',
        }),
      },
    ]);
  });

  test('semua baris potongan tunggal salah tipe ditolak tanpa membuat riwayat kosong', async () => {
    await seedArrival({
      id: 'arr-wh-all',
      number: 'BM/A/2611-0024',
      buId: 'bu-a',
      rows: [{ serial: 'WH-ONLY-BAD', itemId: 'i-a2', cartonId: 'K-ALL' }],
    });

    const out = await submit([fresh('WH-ONLY-BAD')]);
    expect(out.ok).toBe(false);
    expect(out.error.code).toBe('VALIDATION');
    expect(out.error.message).toContain(
      arrivalMismatchMessage('WH-ONLY-BAD', 'Alfa', {
        itemName: 'Beta',
        entryNumber: 'BM/A/2611-0024',
        cartonId: 'K-ALL',
      }),
    );
    const dispatches = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM warehouse_dispatches',
    ).first<{
      n: number | string;
    }>();
    expect(Number(dispatches?.n)).toBe(0);
  });

  test('S6b: >20 serial salah tipe diringkas di noRecordableMessage dan di skipped_json', async () => {
    const badSerials = Array.from(
      { length: 25 },
      (_, i) => `WH-CAP-${String(i + 1).padStart(2, '0')}`,
    );
    await seedArrival({
      id: 'arr-wh-cap',
      number: 'BM/A/2611-0025',
      buId: 'bu-a',
      rows: badSerials.map((serial, i) => ({
        serial,
        itemId: 'i-a2',
        cartonId: `K-${i + 1}`,
      })),
    });

    // Semua 25 salah tipe -> noRecordableMessage memuat 20 pesan penuh lalu ringkasan sisa 5.
    const allBad = await submit(badSerials.map((serial) => fresh(serial)));
    expect(allBad.ok).toBe(false);
    expect(allBad.error.code).toBe('VALIDATION');
    expect(allBad.error.message).toContain('WH-CAP-01');
    expect(allBad.error.message).toContain('WH-CAP-20');
    expect(allBad.error.message).not.toContain('WH-CAP-21');
    expect(allBad.error.message).toContain('dan 5 serial lain ditolak karena tipe berbeda');

    // 25 salah tipe + 1 sah -> tersimpan; 20 pertama di skipped memakai pesan penuh, 5 sisanya ringkas.
    const mixed = await submit([...badSerials.map((serial) => fresh(serial)), fresh('WH-CAP-OK')]);
    expect(mixed.ok).toBe(true);
    expect(mixed.data.created).toBe(1);
    expect(mixed.data.skipped).toHaveLength(25);
    expect(mixed.data.skipped[0]?.reason).toContain('BM/A/2611-0025');
    expect(mixed.data.skipped[19]?.reason).toContain('BM/A/2611-0025');
    expect(mixed.data.skipped[20]?.reason).toBe('Ditolak karena tipe berbeda (Barang Masuk)');
    expect(mixed.data.skipped[24]?.reason).toBe('Ditolak karena tipe berbeda (Barang Masuk)');
  });

  test('S6c: jalur serial existing dengan Item terhapus tetap menyebut nama model item terpilih di pesan', async () => {
    await seedSerial(env, { id: 'sn-wh-del', serial: 'WH-DEL-ITEM', itemId: 'i-a1', buId: 'bu-a' });
    await env.DB.prepare(
      "UPDATE items SET deleted_at = '2026-11-11T00:00:00.000Z', deleted_by = 'admin@gmail.com' WHERE id = 'i-a1'",
    ).run();
    await seedArrival({
      id: 'arr-wh-del',
      number: 'BM/A/2611-0026',
      buId: 'bu-a',
      rows: [{ serial: 'WH-DEL-ITEM', itemId: 'i-a2', cartonId: 'K-DEL' }],
    });

    const out = await submit([{ kind: 'existing', serialId: 'sn-wh-del', serial: 'WH-DEL-ITEM' }]);
    expect(out.ok).toBe(false);
    expect(out.error.code).toBe('VALIDATION');
    expect(out.error.message).toContain(
      arrivalMismatchMessage('WH-DEL-ITEM', 'Alfa', {
        itemName: 'Beta',
        entryNumber: 'BM/A/2611-0026',
        cartonId: 'K-DEL',
      }),
    );
  });
});
