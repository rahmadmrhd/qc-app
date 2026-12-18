import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { seedBusinessUnit } from '@server-test/access-fixtures';
import { brandIdOf, seedBrand, seedItem } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { findArrivalMismatches } from './gate';

setDefaultTimeout(60_000);

let env: TestEnv;

interface SeedEntryOptions {
  id: string;
  number: string;
  status?: 'active' | 'draft';
  arrivedOn?: string;
  poNumber?: string;
  brandId?: string;
  buId?: string;
  createdAt?: string;
  deletedAt?: string;
  rows: Array<{
    id?: string;
    serial: string;
    sku?: string;
    itemId: string;
    cartonId?: string;
    seq?: number;
  }>;
}

async function seedArrivalEntry(options: SeedEntryOptions): Promise<void> {
  const createdAt = options.createdAt ?? '2026-12-18T01:00:00.000Z';
  const deletedAt = options.deletedAt ?? '';
  await env.DB.prepare(
    'INSERT INTO arrival_entries (id, number, status, import_client_id, arrived_on, po_number, brand_id, bu_id, note, file_name, row_count, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      options.id,
      options.number,
      options.status ?? 'active',
      `cid-${options.id}`,
      options.arrivedOn ?? '2026-12-18',
      options.poNumber ?? '',
      options.brandId ?? brandIdOf('Ubiquiti'),
      options.buId ?? 'bu-unf',
      '',
      'arrival.xlsx',
      options.rows.length,
      createdAt,
      'importer@gmail.com',
      createdAt,
      'importer@gmail.com',
      deletedAt,
      deletedAt === '' ? '' : 'admin@gmail.com',
    )
    .run();

  // Sisipkan baris secara batch agar kasus 1.200 serial cepat di atas terowongan DB.
  const chunkSize = 200;
  for (let start = 0; start < options.rows.length; start += chunkSize) {
    const slice = options.rows.slice(start, start + chunkSize);
    const values = slice.map(() => '(?, ?, ?, ?, ?, ?, ?, 0)').join(', ');
    const binds: unknown[] = [];
    for (const [offset, row] of slice.entries()) {
      const seq = row.seq ?? start + offset + 1;
      binds.push(
        row.id ?? `${options.id}-r${seq}`,
        options.id,
        row.serial,
        row.sku ?? 'RD-5G30-LW',
        row.itemId,
        row.cartonId ?? 'CZ2607901218',
        seq,
      );
    }
    await env.DB.prepare(
      `INSERT INTO arrival_rows (id, entry_id, serial, sku, item_id, carton_id, seq, chunk_index) VALUES ${values}`,
    )
      .bind(...binds)
      .run();
  }
}

beforeEach(async () => {
  env = await createTestEnv();
  await seedBusinessUnit(env, { id: 'bu-unf', code: 'UNF', name: 'UniFi' });
  await seedBrand(env, 'Ubiquiti');
  await seedItem(env, {
    id: 'item-rd',
    brand: 'Ubiquiti',
    model: 'RD-5G30-LW',
    businessUnitIds: ['bu-unf'],
  });
  await seedItem(env, {
    id: 'item-u7',
    brand: 'Ubiquiti',
    model: 'U7-Pro-XG',
    businessUnitIds: ['bu-unf'],
  });
});

describe('findArrivalMismatches', () => {
  test('daftar kosong dan serial tanpa rujukan menghasilkan peta kosong', async () => {
    expect((await findArrivalMismatches(env.DB, [])).size).toBe(0);

    await seedArrivalEntry({
      id: 'arr-1',
      number: 'BM/UNF/2612-0001',
      rows: [{ serial: 'BP26060403945', itemId: 'item-rd' }],
    });

    const result = await findArrivalMismatches(env.DB, [
      { serial: 'NOT-IN-ARRIVAL', itemId: 'item-u7' },
    ]);
    expect(result.size).toBe(0);
  });

  test('tipe sama lolos dan tipe berbeda mengembalikan rincian rujukan', async () => {
    await seedArrivalEntry({
      id: 'arr-3',
      number: 'BM/UNF/2612-0003',
      rows: [
        {
          serial: 'BP26060403945',
          sku: 'RD-5G30-LW',
          itemId: 'item-rd',
          cartonId: 'CZ2607901218',
        },
        {
          serial: 'A89C6C4485FC',
          sku: 'RD-5G30-LW',
          itemId: 'item-rd',
          cartonId: 'CZ2607901219',
        },
      ],
    });

    const matched = await findArrivalMismatches(env.DB, [
      { serial: 'BP26060403945', itemId: 'item-rd' },
    ]);
    expect(matched.size).toBe(0);

    const mismatched = await findArrivalMismatches(env.DB, [
      { serial: 'BP26060403945', itemId: 'item-u7' },
      // Format MAC mentah ikut dinormalisasi dan dikembalikan pada kunci ternormalisasi.
      { serial: 'a8:9c:6c:44:85:fc', itemId: 'item-u7' },
    ]);
    expect(mismatched.get('BP26060403945')).toEqual({
      itemName: 'RD-5G30-LW',
      entryNumber: 'BM/UNF/2612-0003',
      cartonId: 'CZ2607901218',
    });
    expect(mismatched.get('A89C6C4485FC')).toEqual({
      itemName: 'RD-5G30-LW',
      entryNumber: 'BM/UNF/2612-0003',
      cartonId: 'CZ2607901219',
    });
  });

  test('dua entry beda tipe: entry terbaru menang, dan menghapusnya mengembalikan rujukan lama', async () => {
    await seedArrivalEntry({
      id: 'arr-old',
      number: 'BM/UNF/2612-0001',
      arrivedOn: '2026-12-10',
      createdAt: '2026-12-10T01:00:00.000Z',
      rows: [{ serial: 'SN-DUP', itemId: 'item-rd', cartonId: 'OLD-BOX' }],
    });
    await seedArrivalEntry({
      id: 'arr-new',
      number: 'BM/UNF/2612-0002',
      arrivedOn: '2026-12-15',
      createdAt: '2026-12-15T01:00:00.000Z',
      rows: [{ serial: 'SN-DUP', itemId: 'item-u7', cartonId: 'NEW-BOX' }],
    });

    // Entry terbaru = item-u7: memilih item-u7 lolos, memilih item-rd ditolak merujuk entry baru.
    expect(
      (await findArrivalMismatches(env.DB, [{ serial: 'SN-DUP', itemId: 'item-u7' }])).size,
    ).toBe(0);
    expect(
      (await findArrivalMismatches(env.DB, [{ serial: 'SN-DUP', itemId: 'item-rd' }])).get(
        'SN-DUP',
      ),
    ).toEqual({
      itemName: 'U7-Pro-XG',
      entryNumber: 'BM/UNF/2612-0002',
      cartonId: 'NEW-BOX',
    });

    // Soft delete entry terbaru: rujukan kembali ke entry lama (item-rd).
    await env.DB.prepare(
      "UPDATE arrival_entries SET deleted_at = '2026-12-18T02:00:00.000Z', deleted_by = 'admin@gmail.com' WHERE id = 'arr-new'",
    ).run();

    expect(
      (await findArrivalMismatches(env.DB, [{ serial: 'SN-DUP', itemId: 'item-rd' }])).size,
    ).toBe(0);
    expect(
      (await findArrivalMismatches(env.DB, [{ serial: 'SN-DUP', itemId: 'item-u7' }])).get(
        'SN-DUP',
      ),
    ).toEqual({
      itemName: 'RD-5G30-LW',
      entryNumber: 'BM/UNF/2612-0001',
      cartonId: 'OLD-BOX',
    });
  });

  test('tanggal kedatangan sama diurutkan menurut created_at lalu id menurun', async () => {
    await seedArrivalEntry({
      id: 'arr-01',
      number: 'BM/UNF/2612-0001',
      arrivedOn: '2026-12-18',
      createdAt: '2026-12-18T01:00:00.000Z',
      rows: [{ serial: 'SN-TIE', itemId: 'item-rd', cartonId: 'C-1' }],
    });
    await seedArrivalEntry({
      id: 'arr-02',
      number: 'BM/UNF/2612-0002',
      arrivedOn: '2026-12-18',
      createdAt: '2026-12-18T02:00:00.000Z',
      rows: [{ serial: 'SN-TIE', itemId: 'item-u7', cartonId: 'C-2' }],
    });

    const byCreated = await findArrivalMismatches(env.DB, [
      { serial: 'SN-TIE', itemId: 'item-rd' },
    ]);
    expect(byCreated.get('SN-TIE')?.entryNumber).toBe('BM/UNF/2612-0002');

    // Samakan created_at: id lebih besar ('arr-03') menang.
    await seedArrivalEntry({
      id: 'arr-03',
      number: 'BM/UNF/2612-0003',
      arrivedOn: '2026-12-18',
      createdAt: '2026-12-18T02:00:00.000Z',
      rows: [{ serial: 'SN-TIE', itemId: 'item-rd', cartonId: 'C-3' }],
    });
    const byId = await findArrivalMismatches(env.DB, [{ serial: 'SN-TIE', itemId: 'item-u7' }]);
    expect(byId.get('SN-TIE')?.entryNumber).toBe('BM/UNF/2612-0003');
  });

  test('entry draft diabaikan', async () => {
    await seedArrivalEntry({
      id: 'arr-draft',
      number: '',
      status: 'draft',
      arrivedOn: '2026-12-20',
      rows: [{ serial: 'SN-DRAFT', itemId: 'item-rd', cartonId: 'C-DRAFT' }],
    });

    const result = await findArrivalMismatches(env.DB, [{ serial: 'SN-DRAFT', itemId: 'item-u7' }]);
    expect(result.size).toBe(0);
  });

  test('1.200 serial sekaligus dipecah per 500 dan memberi hasil tepat', async () => {
    const total = 1200;
    const rows = Array.from({ length: total }, (_, index) => ({
      serial: `BULK-${String(index + 1).padStart(4, '0')}`,
      itemId: index % 2 === 0 ? 'item-rd' : 'item-u7',
      cartonId: `CTN-${Math.floor(index / 100) + 1}`,
      seq: index + 1,
    }));
    await seedArrivalEntry({
      id: 'arr-bulk',
      number: 'BM/UNF/2612-0099',
      rows,
    });

    // Semua 1.200 serial diminta sebagai item-rd: indeks ganjil (600 buah) harus salah tipe.
    const checks = rows.map((row) => ({ serial: row.serial, itemId: 'item-rd' }));
    const result = await findArrivalMismatches(env.DB, checks);
    expect(result.size).toBe(600);
    expect(result.has('BULK-0001')).toBe(false);
    expect(result.get('BULK-0002')).toEqual({
      itemName: 'U7-Pro-XG',
      entryNumber: 'BM/UNF/2612-0099',
      cartonId: 'CTN-1',
    });
    expect(result.has('BULK-1199')).toBe(false);
    expect(result.get('BULK-1200')).toEqual({
      itemName: 'U7-Pro-XG',
      entryNumber: 'BM/UNF/2612-0099',
      cartonId: 'CTN-12',
    });
  });
});
