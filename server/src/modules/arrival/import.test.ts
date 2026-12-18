import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { isAppError } from '@server/core/errors';
import { loadUserContext } from '@server/modules/access/context';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { importFinish, importRows, importStart } from './import';
import { sweepDraftArrivals } from './sweep';
import {
  validateCheckArrivalSkus,
  validateImportArrivalFinish,
  validateImportArrivalRows,
  validateImportArrivalStart,
  validateListArrivalRows,
} from './validate';

setDefaultTimeout(60_000);

let env: TestEnv;
let brandId: string;

beforeEach(async () => {
  env = await createTestEnv();
  // 2026-12-18 12:00 WIB (05:00 UTC) -> YYMM = 2612
  env.clock.set(Date.parse('2026-12-18T05:00:00.000Z'));
  await seedBusinessUnit(env, { id: 'bu-unf', code: 'UNF', name: 'UniFi' });
  await seedBusinessUnit(env, { id: 'bu-b', code: 'OTH', name: 'BU Lain' });
  brandId = await seedBrand(env, 'Ubiquiti');

  await seedItem(env, {
    id: 'i-lbe',
    brand: 'Ubiquiti',
    model: 'LBE-5AC-Gen2',
    businessUnitIds: ['bu-unf'],
  });
  await seedItem(env, {
    id: 'i-poe',
    brand: 'Ubiquiti',
    model: 'U-PoE',
    businessUnitIds: ['bu-unf'],
  });

  await seedRole(env, { id: 'r-edit', name: 'Arrival edit', permissions: { arrival: 'edit' } });
  await seedUser(env, {
    id: 'u-1',
    email: 'user1@gmail.com',
    buAssignments: [{ buId: 'bu-unf', roleIds: ['r-edit'] }],
  });
  await seedUser(env, {
    id: 'u-2',
    email: 'user2@gmail.com',
    buAssignments: [{ buId: 'bu-unf', roleIds: ['r-edit'] }],
  });
  await seedUser(env, {
    id: 'u-b',
    email: 'userb@gmail.com',
    buAssignments: [{ buId: 'bu-b', roleIds: ['r-edit'] }],
  });
});

async function userOf(email: string) {
  const ctx = await loadUserContext(env, email);
  if (!ctx) throw new Error(`user ${email} tidak ada`);
  return ctx;
}

async function expectError(
  promise: Promise<unknown>,
  code: string,
  check?: (error: { message: string; fields?: Record<string, string> }) => void,
) {
  try {
    await promise;
    throw new Error(`Diharapkan gagal (${code}), tetapi berhasil`);
  } catch (error) {
    expect(isAppError(error)).toBe(true);
    if (isAppError(error)) {
      expect(error.code).toBe(code as never);
      check?.({ message: error.message, fields: error.fields });
    }
  }
}

describe('protokol impor bertahap Barang Masuk', () => {
  test('alur normal: start -> dua potongan -> finish, nomor berurutan di bulan sama', async () => {
    const user = await userOf('user1@gmail.com');
    const started = await importStart(env, user, {
      clientId: '11111111-1111-1111-1111-111111111111',
      arrivedOn: '2026-12-18',
      poNumber: 'PO-001',
      brandId,
      buId: 'bu-unf',
      note: 'Pengiriman pertama',
      fileName: 'batch1.xlsx',
    });
    // Idempoten start dengan clientId & header sama
    const startedAgain = await importStart(env, user, {
      clientId: '11111111-1111-1111-1111-111111111111',
      arrivedOn: '2026-12-18',
      poNumber: 'PO-001',
      brandId,
      buId: 'bu-unf',
      note: 'Pengiriman pertama',
      fileName: 'batch1.xlsx',
    });
    expect(startedAgain.entryId).toBe(started.entryId);

    const c0 = await importRows(env, user, started.entryId, {
      chunkIndex: 0,
      rows: [
        { serial: 'a8:9c:6c:44:85:fc', sku: 'LBE-5AC-Gen2-EU', cartonId: 'C-01' },
        { serial: 'SN-PAIR-1', serial2: 'SN-PAIR-2', sku: 'U-PoE(US)', cartonId: 'C-02' },
      ],
    });
    expect(c0).toEqual({ accepted: 3, duplicates: 0, invalid: 0 });

    const c1 = await importRows(env, user, started.entryId, {
      chunkIndex: 1,
      rows: [{ serial: 'BP26060403945', sku: 'U-PoE EU', cartonId: 'C-03' }],
    });
    expect(c1).toEqual({ accepted: 1, duplicates: 0, invalid: 0 });

    const done = await importFinish(env, user, started.entryId, { rowCount: 4 });
    expect(done.status).toBe('active');
    expect(done.number).toBe('BM/UNF/2612-0001');
    expect(done.rowCount).toBe(4);
    expect(done.itemCount).toBe(2);
    expect(done.cartonCount).toBe(3);

    // Cek normalisasi di tabel arrival_rows
    const saved = await env.DB.prepare(
      'SELECT serial, sku, item_id, carton_id FROM arrival_rows WHERE entry_id = ? ORDER BY seq',
    )
      .bind(started.entryId)
      .all<{ serial: string; sku: string; item_id: string; carton_id: string }>();
    expect(saved.results).toEqual([
      { serial: 'A89C6C4485FC', sku: 'LBE-5AC-Gen2', item_id: 'i-lbe', carton_id: 'C-01' },
      { serial: 'SN-PAIR-1', sku: 'U-PoE', item_id: 'i-poe', carton_id: 'C-02' },
      { serial: 'SN-PAIR-2', sku: 'U-PoE', item_id: 'i-poe', carton_id: 'C-02' },
      { serial: 'BP26060403945', sku: 'U-PoE', item_id: 'i-poe', carton_id: 'C-03' },
    ]);

    // Entry kedua di bulan sama -> -0002
    const started2 = await importStart(env, user, {
      clientId: '22222222-2222-2222-2222-222222222222',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'batch2.xlsx',
    });
    await importRows(env, user, started2.entryId, {
      chunkIndex: 0,
      rows: [{ serial: 'SN-SECOND-1', sku: 'U-PoE', cartonId: 'C-10' }],
    });
    const done2 = await importFinish(env, user, started2.entryId, { rowCount: 1 });
    expect(done2.number).toBe('BM/UNF/2612-0002');
  });

  test('Serial 2 berisi penanda kosong (-, N/A, none, null) dianggap kosong di server', async () => {
    const user = await userOf('user1@gmail.com');
    const started = await importStart(env, user, {
      clientId: '33333333-3333-3333-3333-333333333333',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'placeholder.xlsx',
    });
    const result = await importRows(env, user, started.entryId, {
      chunkIndex: 0,
      rows: ['-', '--', 'N/A', 'na', 'none', 'NULL', '   '].map((serial2, i) => ({
        serial: `SN-PH-${i}`,
        serial2,
        sku: 'U-PoE',
        cartonId: 'C-PH',
      })),
    });
    expect(result).toEqual({ accepted: 7, duplicates: 0, invalid: 0 });
    const rows = await env.DB.prepare('SELECT COUNT(*) AS n FROM arrival_rows WHERE entry_id = ?')
      .bind(started.entryId)
      .first<{ n: number | string }>();
    expect(Number(rows?.n)).toBe(7);
  });

  test('duplikat dalam/lintas potongan, serial invalid, dan kirim ulang potongan yang sama', async () => {
    const user = await userOf('user1@gmail.com');
    const { entryId } = await importStart(env, user, {
      clientId: '33333333-3333-3333-3333-333333333333',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'dup.csv',
    });

    const chunk0Payload = {
      chunkIndex: 0,
      rows: [
        { serial: 'SN-01', sku: 'U-PoE', cartonId: 'C-1' },
        { serial: 'sn-01', sku: 'LBE-5AC-Gen2', cartonId: 'C-2' }, // duplikat dalam potongan
        { serial: '', sku: 'U-PoE', cartonId: 'C-1' }, // kosong -> invalid
        { serial: 'BAD\u0007SERIAL', sku: 'U-PoE', cartonId: 'C-1' }, // karakter kontrol -> invalid
        { serial: 'X'.repeat(65), sku: 'U-PoE', cartonId: 'C-1' }, // terlalu panjang -> invalid
      ],
    };
    const r0 = await importRows(env, user, entryId, chunk0Payload);
    expect(r0).toEqual({ accepted: 1, duplicates: 1, invalid: 3 });

    // Kirim ulang chunkIndex 0 -> tidak menggandakan baris, hasil identik
    const r0Retry = await importRows(env, user, entryId, chunk0Payload);
    expect(r0Retry).toEqual({ accepted: 1, duplicates: 1, invalid: 3 });

    // Potongan berikutnya memuat serial yang sudah ada di chunk 0 -> duplicates
    const r1 = await importRows(env, user, entryId, {
      chunkIndex: 1,
      rows: [
        { serial: 'SN-01', sku: 'LBE-5AC-Gen2', cartonId: 'C-9' },
        { serial: 'SN-02', sku: 'U-PoE', cartonId: 'C-9' },
      ],
    });
    expect(r1).toEqual({ accepted: 1, duplicates: 1, invalid: 0 });

    // Pastikan baris pertama yang dipertahankan (item i-poe, carton C-1)
    const row1 = await env.DB.prepare(
      "SELECT item_id, carton_id FROM arrival_rows WHERE entry_id = ? AND serial = 'SN-01'",
    )
      .bind(entryId)
      .first<{ item_id: string; carton_id: string }>();
    expect(row1).toEqual({ item_id: 'i-poe', carton_id: 'C-1' });
  });

  test('SKU missing -> VALIDATION pada field rows menyebut SKU bersih, tanpa baris tersimpan', async () => {
    const user = await userOf('user1@gmail.com');
    const { entryId } = await importStart(env, user, {
      clientId: '44444444-4444-4444-4444-444444444444',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'missing.xlsx',
    });

    await expectError(
      importRows(env, user, entryId, {
        chunkIndex: 0,
        rows: [
          { serial: 'SN-OK', sku: 'U-PoE-EU', cartonId: 'C-1' },
          { serial: 'SN-BAD', sku: 'UNKNOWN-SKU-EU', cartonId: 'C-1' },
        ],
      }),
      'VALIDATION',
      (err) => {
        expect(err.fields?.rows).toContain('UNKNOWN-SKU');
        expect(err.fields?.rows).not.toContain('UNKNOWN-SKU-EU');
      },
    );

    const cnt = await env.DB.prepare('SELECT COUNT(*) AS c FROM arrival_rows WHERE entry_id = ?')
      .bind(entryId)
      .first<{ c: number | string }>();
    expect(Number(cnt?.c)).toBe(0);
  });

  test('finish dengan rowCount tidak cocok -> CONFLICT; finish dua kali idempoten tanpa naik nomor', async () => {
    const user = await userOf('user1@gmail.com');
    const { entryId } = await importStart(env, user, {
      clientId: '55555555-5555-5555-5555-555555555555',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'finish.xlsx',
    });
    await importRows(env, user, entryId, {
      chunkIndex: 0,
      rows: [{ serial: 'SN-F1', sku: 'U-PoE', cartonId: 'C-1' }],
    });

    await expectError(importFinish(env, user, entryId, { rowCount: 2 }), 'CONFLICT');

    const first = await importFinish(env, user, entryId, { rowCount: 1 });
    const second = await importFinish(env, user, entryId, { rowCount: 1 });
    expect(first.number).toBe('BM/UNF/2612-0001');
    expect(second.number).toBe('BM/UNF/2612-0001');
    expect(second.id).toBe(first.id);
  });

  test('importRows ke entry milik pengguna lain atau BU di luar hak -> NOT_FOUND', async () => {
    const u1 = await userOf('user1@gmail.com');
    const u2 = await userOf('user2@gmail.com');
    const ub = await userOf('userb@gmail.com');

    const { entryId } = await importStart(env, u1, {
      clientId: '66666666-6666-6666-6666-666666666666',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'acl.xlsx',
    });

    await expectError(
      importRows(env, u2, entryId, {
        chunkIndex: 0,
        rows: [{ serial: 'SN-X', sku: 'U-PoE', cartonId: 'C-1' }],
      }),
      'NOT_FOUND',
    );
    await expectError(
      importRows(env, ub, entryId, {
        chunkIndex: 0,
        rows: [{ serial: 'SN-X', sku: 'U-PoE', cartonId: 'C-1' }],
      }),
      'NOT_FOUND',
    );
    await expectError(
      importStart(env, ub, {
        clientId: '77777777-7777-7777-7777-777777777777',
        arrivedOn: '2026-12-18',
        poNumber: '',
        brandId,
        buId: 'bu-unf',
        note: '',
        fileName: 'acl2.xlsx',
      }),
      'NOT_FOUND',
    );
  });

  test('entri 5.000 baris (10 potongan x 500) selesai dengan cepat', async () => {
    const user = await userOf('user1@gmail.com');
    const { entryId } = await importStart(env, user, {
      clientId: '88888888-8888-8888-8888-888888888888',
      arrivedOn: '2026-12-18',
      poNumber: 'PO-BIG',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'big.xlsx',
    });
    for (let chunk = 0; chunk < 10; chunk++) {
      const rows = Array.from({ length: 500 }, (_, i) => ({
        serial: `BIG${String(chunk * 500 + i).padStart(6, '0')}`,
        sku: i % 2 === 0 ? 'U-PoE-EU' : 'LBE-5AC-Gen2-US',
        cartonId: `CTN-${chunk}`,
      }));
      const out = await importRows(env, user, entryId, { chunkIndex: chunk, rows });
      expect(out.accepted).toBe(500);
    }
    const done = await importFinish(env, user, entryId, { rowCount: 5000 });
    expect(done.rowCount).toBe(5000);
    expect(done.cartonCount).toBe(10);
  });

  test('S1: draf yang disapu menolak importRows/importFinish (langsung maupun balapan saat batch) tanpa baris yatim, counter, atau audit', async () => {
    const user = await userOf('user1@gmail.com');

    // Kasus A: disapu sebelum dipanggil
    const { entryId: idA } = await importStart(env, user, {
      clientId: '99999999-1111-1111-1111-111111111111',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'swept-a.xlsx',
    });
    env.clock.advance(25 * 60 * 60 * 1000);
    expect(await sweepDraftArrivals(env)).toBe(1);

    await expectError(
      importRows(env, user, idA, {
        chunkIndex: 0,
        rows: [{ serial: 'ORPHAN-A', sku: 'U-PoE', cartonId: 'C1' }],
      }),
      'NOT_FOUND',
    );
    await expectError(importFinish(env, user, idA, { rowCount: 0 }), 'NOT_FOUND');

    // Kasus B: balapan — draf disapu tepat sebelum `DB.batch` pada importRows
    const { entryId: idB } = await importStart(env, user, {
      clientId: '99999999-2222-2222-2222-222222222222',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'swept-b.xlsx',
    });
    env.clock.advance(25 * 60 * 60 * 1000);
    const origBatch = env.DB.batch.bind(env.DB);
    let intercepted = false;
    env.DB.batch = async (stmts) => {
      if (!intercepted) {
        intercepted = true;
        env.DB.batch = origBatch;
        await sweepDraftArrivals(env);
      }
      return origBatch(stmts);
    };
    await expectError(
      importRows(env, user, idB, {
        chunkIndex: 0,
        rows: [{ serial: 'ORPHAN-B', sku: 'U-PoE', cartonId: 'C1' }],
      }),
      'NOT_FOUND',
    );

    // Kasus C: balapan — draf disapu tepat sebelum `DB.batch` pada importFinish
    const { entryId: idC } = await importStart(env, user, {
      clientId: '99999999-3333-3333-3333-333333333333',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'swept-c.xlsx',
    });
    await importRows(env, user, idC, {
      chunkIndex: 0,
      rows: [{ serial: 'SN-C1', sku: 'U-PoE', cartonId: 'C1' }],
    });
    env.clock.advance(25 * 60 * 60 * 1000);
    let interceptedFinish = false;
    env.DB.batch = async (stmts) => {
      if (!interceptedFinish) {
        interceptedFinish = true;
        env.DB.batch = origBatch;
        await sweepDraftArrivals(env);
      }
      return origBatch(stmts);
    };
    await expectError(importFinish(env, user, idC, { rowCount: 1 }), 'NOT_FOUND');

    // Tidak ada baris yatim, tidak ada counter yang naik, dan tidak ada audit tertulis.
    const orphanRows = await env.DB.prepare('SELECT COUNT(*) AS c FROM arrival_rows').first<{
      c: number | string;
    }>();
    const counters = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM counters WHERE `key` LIKE 'arr:%'",
    ).first<{ c: number | string }>();
    const audits = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM audit_log WHERE action = 'arrival.import'",
    ).first<{ c: number | string }>();
    expect(Number(orphanRows?.c)).toBe(0);
    expect(Number(counters?.c)).toBe(0);
    expect(Number(audits?.c)).toBe(0);
  });

  test('S2: dua potongan serentak lewat Promise.all menghasilkan seq unik dan berurutan 1..N', async () => {
    const user = await userOf('user1@gmail.com');
    const { entryId } = await importStart(env, user, {
      clientId: '99999999-4444-4444-4444-444444444444',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'concurrent.xlsx',
    });

    const [r0, r1] = await Promise.all([
      importRows(env, user, entryId, {
        chunkIndex: 0,
        rows: [
          { serial: 'CONC-A1', sku: 'U-PoE', cartonId: 'C1' },
          { serial: 'CONC-A2', sku: 'U-PoE', cartonId: 'C1' },
          { serial: 'CONC-A3', sku: 'U-PoE', cartonId: 'C1' },
        ],
      }),
      importRows(env, user, entryId, {
        chunkIndex: 1,
        rows: [
          { serial: 'CONC-B1', sku: 'LBE-5AC-Gen2', cartonId: 'C2' },
          { serial: 'CONC-B2', sku: 'LBE-5AC-Gen2', cartonId: 'C2' },
          { serial: 'CONC-B3', sku: 'LBE-5AC-Gen2', cartonId: 'C2' },
        ],
      }),
    ]);
    expect(r0.accepted).toBe(3);
    expect(r1.accepted).toBe(3);

    const rows = await env.DB.prepare(
      'SELECT seq FROM arrival_rows WHERE entry_id = ? ORDER BY seq ASC',
    )
      .bind(entryId)
      .all<{ seq: number | string }>();
    expect(rows.results.map((r) => Number(r.seq))).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('S3: satu kunci SKU tersimpan sebagai dua item_id berbeda (skuMap berubah antar potongan) ditolak CONFLICT saat finish', async () => {
    const user = await userOf('user1@gmail.com');
    const { entryId } = await importStart(env, user, {
      clientId: '99999999-5555-5555-5555-555555555555',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'remap-mid.xlsx',
    });

    await importRows(env, user, entryId, {
      chunkIndex: 0,
      rows: [{ serial: 'SN-M1', sku: 'VENDOR-X-EU', cartonId: 'C1' }],
      skuMap: [{ sku: 'VENDOR-X', itemId: 'i-poe' }],
    });

    // Pemetaan berbeda di potongan ke-2 untuk kunci SKU yang sama.
    await importRows(env, user, entryId, {
      chunkIndex: 1,
      rows: [{ serial: 'SN-M2', sku: 'VENDOR-X-US', cartonId: 'C2' }],
      skuMap: [{ sku: 'VENDOR-X', itemId: 'i-lbe' }],
    });

    await expectError(importFinish(env, user, entryId, { rowCount: 2 }), 'CONFLICT', (err) => {
      expect(err.message).toBe(
        'SKU VENDOR-X tersimpan sebagai dua tipe karena pemetaan diubah di tengah impor; ulangi impor',
      );
    });
  });

  test('D1 & D2: validasi skuMap (ULID, duplikat skuKeyOf, maks 500) dan tanggal kedatangan masa depan diizinkan', async () => {
    const validUlid = '01j9z8x7w6v5t4s3r2q1p0n9m8';
    const okCheck = validateCheckArrivalSkus({
      brandId: 'b1',
      buId: 'bu1',
      skus: ['VENDOR-X'],
      skuMap: [{ sku: 'VENDOR-X-EU', itemId: validUlid }],
    });
    expect(okCheck.skuMap).toEqual([{ sku: 'VENDOR-X-EU', itemId: validUlid }]);

    // itemId kosong ditolak
    expect(() =>
      validateCheckArrivalSkus({
        brandId: 'b1',
        buId: 'bu1',
        skus: ['VENDOR-X'],
        skuMap: [{ sku: 'VENDOR-X', itemId: '' }],
      }),
    ).toThrow();

    // SKU ganda menurut skuKeyOf (mis. -EU dan -US) ditolak
    expect(() =>
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 0,
        rows: [{ serial: 'S1', sku: 'VENDOR-X', cartonId: '' }],
        skuMap: [
          { sku: 'VENDOR-X-EU', itemId: validUlid },
          { sku: 'vendor-x US', itemId: validUlid },
        ],
      }),
    ).toThrow();

    // > 500 pasang ditolak
    expect(() =>
      validateCheckArrivalSkus({
        brandId: 'b1',
        buId: 'bu1',
        skus: [],
        skuMap: Array.from({ length: 501 }, (_, i) => ({
          sku: `SKU-${i}`,
          itemId: validUlid,
        })),
      }),
    ).toThrow();

    // D2: tanggal kedatangan di masa depan diizinkan di validateImportArrivalStart dan importStart
    const parsedFuture = validateImportArrivalStart({
      clientId: '99999999-6666-6666-6666-666666666666',
      arrivedOn: '2099-05-01',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'future.xlsx',
    });
    expect(parsedFuture.arrivedOn).toBe('2099-05-01');

    const user = await userOf('user1@gmail.com');
    const startedFuture = await importStart(env, user, parsedFuture);
    expect(startedFuture.entryId).toBeTruthy();
  });

  test('S4: validasi chunkIndex/rowCount INT32, cursor, pesan Potongan+baris, dan panjang code point', () => {
    expect(() =>
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 2_147_483_648,
        rows: [{ serial: 'S1', sku: 'U-PoE', cartonId: '' }],
      }),
    ).toThrow();

    expect(() => validateImportArrivalFinish({ id: 'e1', rowCount: 2_147_483_648 })).toThrow();

    expect(() => validateListArrivalRows({ id: 'e1', cursor: '9999999999' })).toThrow();
    expect(() => validateListArrivalRows({ id: 'e1', cursor: '12345678901' })).toThrow();
    expect(validateListArrivalRows({ id: 'e1', cursor: '2147483647' }).cursor).toBe('2147483647');

    // Pesan galat per baris menyebut Potongan <chunkIndex+1>, baris <N>
    try {
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 2,
        rows: [
          { serial: 'S1', sku: 'U-PoE', cartonId: 'C1' },
          { serial: 'S2', sku: 'BAD\u0007SKU', cartonId: 'C1' },
        ],
      });
      throw new Error('Diharapkan gagal');
    } catch (error) {
      expect(isAppError(error)).toBe(true);
      if (isAppError(error)) {
        expect(error.fields?.rows).toBe('Potongan 3, baris 2: SKU tidak valid');
      }
    }

    // Karakter kontrol pada Carton ID tetap ditolak
    try {
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 0,
        rows: [{ serial: 'S1', sku: 'U-PoE', cartonId: 'C\u00071' }],
      });
      throw new Error('Diharapkan gagal');
    } catch (error) {
      expect(isAppError(error)).toBe(true);
      if (isAppError(error)) {
        expect(error.fields?.rows).toBe('Potongan 1, baris 1: Carton ID tidak valid');
      }
    }

    // Panjang dihitung menurut code point (100 emoji = 200 UTF-16 unit -> sah; 101 -> ditolak)
    const sku100 = '😀'.repeat(100);
    const carton64 = '😀'.repeat(64);
    const ok = validateImportArrivalRows({
      id: 'e1',
      chunkIndex: 0,
      rows: [{ serial: 'S1', sku: sku100, cartonId: carton64 }],
    });
    expect(ok.rows[0]?.sku).toBe(sku100);
    expect(ok.rows[0]?.cartonId).toBe(carton64);
    expect(() =>
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 0,
        rows: [{ serial: 'S1', sku: `${sku100}x`, cartonId: '' }],
      }),
    ).toThrow();
    expect(() =>
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 0,
        rows: [{ serial: 'S1', sku: 'U-PoE', cartonId: `${carton64}x` }],
      }),
    ).toThrow();
  });
});
