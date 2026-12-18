import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { brandIdOf, seedBrand, seedItem } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
const ARRIVAL_VIEWER = 'arrival-view@gmail.com';
const ARRIVAL_VIEWER_B = 'arrival-view-b@gmail.com';

const getSerial = async (email: string, id: string): Promise<CallOut> =>
  (await restCall(env, email, 'serials.get', { id })) as CallOut;

interface SeedEntry {
  id: string;
  number: string;
  status?: 'active' | 'draft';
  arrivedOn?: string;
  poNumber?: string;
  brandId?: string;
  buId?: string;
  createdAt?: string;
  deletedAt?: string;
  rows: Array<{ serial: string; itemId: string; sku?: string; cartonId?: string }>;
}

async function seedArrival(entry: SeedEntry): Promise<void> {
  const createdAt = entry.createdAt ?? '2026-12-10T01:00:00.000Z';
  const deletedAt = entry.deletedAt ?? '';
  await env.DB.prepare(
    'INSERT INTO arrival_entries (id, number, status, import_client_id, arrived_on, po_number, brand_id, bu_id, note, file_name, row_count, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      entry.id,
      entry.number,
      entry.status ?? 'active',
      `cid-${entry.id}`,
      entry.arrivedOn ?? '2026-12-10',
      entry.poNumber ?? '',
      entry.brandId ?? brandIdOf('Ubiquiti'),
      entry.buId ?? 'bu-unf',
      '',
      'arrival.xlsx',
      entry.rows.length,
      createdAt,
      'importer@gmail.com',
      createdAt,
      'importer@gmail.com',
      deletedAt,
      deletedAt === '' ? '' : 'admin@gmail.com',
    )
    .run();
  for (const [index, row] of entry.rows.entries()) {
    await env.DB.prepare(
      'INSERT INTO arrival_rows (id, entry_id, serial, sku, item_id, carton_id, seq, chunk_index) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
    )
      .bind(
        `${entry.id}-r${index + 1}`,
        entry.id,
        row.serial,
        row.sku ?? 'RD-5G30-LW',
        row.itemId,
        row.cartonId ?? 'CZ-01',
        index + 1,
      )
      .run();
  }
}

beforeEach(async () => {
  env = await createTestEnv();
  await seedSerialWorld(env);
  await seedBusinessUnit(env, { id: 'bu-unf', code: 'UNF', name: 'UniFi' });
  await seedBrand(env, 'Ubiquiti');
  await seedItem(env, {
    id: 'item-rd',
    brand: 'Ubiquiti',
    model: 'RD-5G30-LW',
    businessUnitIds: ['bu-a', 'bu-unf'],
  });
  await seedItem(env, {
    id: 'item-u7',
    brand: 'Ubiquiti',
    model: 'U7-Pro-XG',
    businessUnitIds: ['bu-a', 'bu-unf'],
  });
  await seedRole(env, {
    id: 'r-arr-view',
    name: 'Serial dan Barang Masuk view',
    permissions: { serial: 'view', arrival: 'view' },
  });
  await seedUser(env, {
    id: 'u-arr-v',
    email: ARRIVAL_VIEWER,
    buAssignments: [
      { buId: 'bu-a', roleIds: ['r-view'] },
      { buId: 'bu-unf', roleIds: ['r-arr-view'] },
    ],
  });
  await seedUser(env, {
    id: 'u-arr-vb',
    email: ARRIVAL_VIEWER_B,
    buAssignments: [
      { buId: 'bu-a', roleIds: ['r-view'] },
      { buId: 'bu-b', roleIds: ['r-arr-view'] },
    ],
  });
});

describe('serials.get: keterangan Kedatangan (SerialDto.arrival)', () => {
  test('serial tanpa entry mengembalikan arrival: null', async () => {
    await seedSerial(env, { id: 'sn-none', serial: 'NO-ARRIVAL', itemId: 'item-rd', buId: 'bu-a' });
    const out = await getSerial(ARRIVAL_VIEWER, 'sn-none');
    expect(out.ok).toBe(true);
    expect(out.data.serial.arrival).toBeNull();
  });

  test('serial di satu entry mengisi seluruh field dan canOpen sesuai izin arrival: view pada BU entry', async () => {
    await seedSerial(env, {
      id: 'sn-one',
      serial: 'BP26060403945',
      itemId: 'item-rd',
      buId: 'bu-a',
    });
    await seedArrival({
      id: 'arr-1',
      number: 'BM/UNF/2612-0003',
      arrivedOn: '2026-12-18',
      poNumber: 'PO-2026-088',
      buId: 'bu-unf',
      rows: [
        {
          serial: 'BP26060403945',
          itemId: 'item-rd',
          sku: 'RD-5G30-LW',
          cartonId: 'CZ2607901218',
        },
      ],
    });

    // Pemegang `arrival: view` pada `bu-unf` -> canOpen: true.
    const withAccess = await getSerial(ARRIVAL_VIEWER, 'sn-one');
    expect(withAccess.ok).toBe(true);
    expect(withAccess.data.serial.arrival).toEqual({
      entryId: 'arr-1',
      number: 'BM/UNF/2612-0003',
      arrivedOn: '2026-12-18',
      poNumber: 'PO-2026-088',
      brandName: 'Ubiquiti',
      buLabel: 'UNF - UniFi',
      cartonId: 'CZ2607901218',
      sku: 'RD-5G30-LW',
      itemId: 'item-rd',
      itemName: 'RD-5G30-LW',
      canOpen: true,
      others: [],
    });

    // Pengguna tanpa `arrival: view` sama sekali -> canOpen: false, data ringkas tetap ada.
    const withoutArrival = await getSerial(SERIAL_USERS.viewer, 'sn-one');
    expect(withoutArrival.ok).toBe(true);
    expect(withoutArrival.data.serial.arrival).toEqual({
      entryId: 'arr-1',
      number: 'BM/UNF/2612-0003',
      arrivedOn: '2026-12-18',
      poNumber: 'PO-2026-088',
      brandName: 'Ubiquiti',
      buLabel: 'UNF - UniFi',
      cartonId: 'CZ2607901218',
      sku: 'RD-5G30-LW',
      itemId: 'item-rd',
      itemName: 'RD-5G30-LW',
      canOpen: false,
      others: [],
    });

    // Pengguna punya `arrival: view` tetapi hanya di BU lain (`bu-b`) -> canOpen: false.
    const wrongBu = await getSerial(ARRIVAL_VIEWER_B, 'sn-one');
    expect(wrongBu.ok).toBe(true);
    expect(wrongBu.data.serial.arrival.canOpen).toBe(false);
  });

  test('serial di beberapa entry menampilkan yang terbaru di utama, sisanya di others (maks. 10), abaikan draft/terhapus', async () => {
    await seedSerial(env, { id: 'sn-multi', serial: 'SN-MULTI', itemId: 'item-u7', buId: 'bu-a' });
    // 12 entry aktif: yang paling baru (ke-12) jadi utama, 10 berikutnya (ke-11..ke-2) masuk others.
    for (let i = 1; i <= 12; i += 1) {
      const day = String(i).padStart(2, '0');
      await seedArrival({
        id: `arr-m${day}`,
        number: `BM/UNF/2612-00${day}`,
        arrivedOn: `2026-12-${day}`,
        createdAt: `2026-12-${day}T01:00:00.000Z`,
        rows: [
          {
            serial: 'SN-MULTI',
            itemId: i === 12 ? 'item-u7' : 'item-rd',
            sku: i === 12 ? 'U7-Pro-XG' : 'RD-5G30-LW',
            cartonId: `C-${day}`,
          },
        ],
      });
    }
    // Draft dan entry terhapus lebih baru tidak boleh muncul.
    await seedArrival({
      id: 'arr-draft',
      number: '',
      status: 'draft',
      arrivedOn: '2026-12-25',
      rows: [{ serial: 'SN-MULTI', itemId: 'item-rd', cartonId: 'C-DRAFT' }],
    });
    await seedArrival({
      id: 'arr-deleted',
      number: 'BM/UNF/2612-0099',
      arrivedOn: '2026-12-26',
      deletedAt: '2026-12-27T00:00:00.000Z',
      rows: [{ serial: 'SN-MULTI', itemId: 'item-rd', cartonId: 'C-DEL' }],
    });

    const out = await getSerial(ARRIVAL_VIEWER, 'sn-multi');
    expect(out.ok).toBe(true);
    const arrival = out.data.serial.arrival;
    expect(arrival.entryId).toBe('arr-m12');
    expect(arrival.number).toBe('BM/UNF/2612-0012');
    expect(arrival.cartonId).toBe('C-12');
    expect(arrival.others).toHaveLength(10);
    expect(arrival.others[0]).toEqual({
      entryId: 'arr-m11',
      number: 'BM/UNF/2612-0011',
      arrivedOn: '2026-12-11',
      itemName: 'RD-5G30-LW',
    });
    expect(arrival.others[9]).toEqual({
      entryId: 'arr-m02',
      number: 'BM/UNF/2612-0002',
      arrivedOn: '2026-12-02',
      itemName: 'RD-5G30-LW',
    });
  });

  test('serial pair: nomor ke-2 menemukan entry yang sama dan dua baris dalam satu entry tidak menggandakan others', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'item-rd'").run();
    await seedSerial(env, {
      id: 'sn-pair-only2',
      serial: 'PAIR-A1',
      serial2: 'PAIR-A2',
      itemId: 'item-rd',
      buId: 'bu-a',
    });
    await seedSerial(env, {
      id: 'sn-pair-both',
      serial: 'PAIR-B1',
      serial2: 'PAIR-B2',
      itemId: 'item-rd',
      buId: 'bu-a',
    });
    await seedArrival({
      id: 'arr-p1',
      number: 'BM/UNF/2612-0031',
      arrivedOn: '2026-12-18',
      rows: [
        { serial: 'PAIR-A2', itemId: 'item-rd', cartonId: 'CP-1' },
        { serial: 'PAIR-B1', itemId: 'item-rd', cartonId: 'CP-2' },
        { serial: 'PAIR-B2', itemId: 'item-rd', cartonId: 'CP-2' },
      ],
    });

    // Hanya serial2 ada di entry -> tetap ketemu.
    const onlySecond = await getSerial(ARRIVAL_VIEWER, 'sn-pair-only2');
    expect(onlySecond.ok).toBe(true);
    expect(onlySecond.data.serial.arrival).toMatchObject({
      entryId: 'arr-p1',
      number: 'BM/UNF/2612-0031',
      cartonId: 'CP-1',
      others: [],
    });

    // Kedua nomor ada di entry yang sama -> entry muncul sekali saja, tidak duplikat ke others.
    const both = await getSerial(ARRIVAL_VIEWER, 'sn-pair-both');
    expect(both.ok).toBe(true);
    expect(both.data.serial.arrival).toMatchObject({
      entryId: 'arr-p1',
      number: 'BM/UNF/2612-0031',
      cartonId: 'CP-2',
      others: [],
    });
  });

  test('S8: Brand, BU, dan Item entry yang sudah soft-delete tetap menampilkan namanya pada SerialArrivalDto', async () => {
    await seedSerial(env, {
      id: 'sn-delref',
      serial: 'SN-DELREF',
      itemId: 'item-rd',
      buId: 'bu-a',
    });
    await seedArrival({
      id: 'arr-delref',
      number: 'BM/UNF/2612-0040',
      arrivedOn: '2026-12-18',
      buId: 'bu-unf',
      rows: [
        {
          serial: 'SN-DELREF',
          itemId: 'item-u7',
          sku: 'VENDOR-SKU-X',
          cartonId: 'C-DEL',
        },
      ],
    });
    const delTs = '2026-12-19T00:00:00.000Z';
    await env.DB.prepare('UPDATE brands SET deleted_at = ?, deleted_by = ? WHERE id = ?')
      .bind(delTs, 'admin@gmail.com', brandIdOf('Ubiquiti'))
      .run();
    await env.DB.prepare('UPDATE business_units SET deleted_at = ?, deleted_by = ? WHERE id = ?')
      .bind(delTs, 'admin@gmail.com', 'bu-unf')
      .run();
    await env.DB.prepare('UPDATE items SET deleted_at = ?, deleted_by = ? WHERE id = ?')
      .bind(delTs, 'admin@gmail.com', 'item-u7')
      .run();

    const out = await getSerial(ARRIVAL_VIEWER, 'sn-delref');
    expect(out.ok).toBe(true);
    expect(out.data.serial.arrival).toMatchObject({
      entryId: 'arr-delref',
      brandName: 'Ubiquiti',
      buLabel: 'UNF - UniFi',
      itemId: 'item-u7',
      itemName: 'U7-Pro-XG',
      sku: 'VENDOR-SKU-X',
    });
  });
});
