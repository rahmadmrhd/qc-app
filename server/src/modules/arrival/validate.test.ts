import { describe, expect, test } from 'bun:test';
import { isAppError } from '@server/core/errors';
import {
  validateCheckArrivalSkus,
  validateImportArrivalFinish,
  validateImportArrivalRows,
  validateImportArrivalStart,
  validateListArrivalItemOptions,
  validateListArrivalRows,
  validateUpdateArrival,
} from './validate';

const VALID_ULID = '01j9z8x7w6v5t4s3r2q1p0n9m8';

function catchValidation(fn: () => unknown): { message: string; fields?: Record<string, string> } {
  try {
    fn();
    throw new Error('Diharapkan gagal VALIDATION');
  } catch (error) {
    expect(isAppError(error)).toBe(true);
    if (!isAppError(error)) throw error;
    expect(error.code).toBe('VALIDATION');
    return { message: error.message, fields: error.fields };
  }
}

describe('arrival/validate (S4, D1, D2, S11)', () => {
  test('S4: chunkIndex dan rowCount dibatasi 0..2147483647 (400 bukan 500)', () => {
    expect(
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 2_147_483_647,
        rows: [{ serial: 'S1', sku: 'U-PoE', cartonId: '' }],
      }).chunkIndex,
    ).toBe(2_147_483_647);

    catchValidation(() =>
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 2_147_483_648,
        rows: [{ serial: 'S1', sku: 'U-PoE', cartonId: '' }],
      }),
    );
    catchValidation(() => validateImportArrivalRows({ id: 'e1', chunkIndex: -1, rows: [] }));

    expect(validateImportArrivalFinish({ id: 'e1', rowCount: 2_147_483_647 }).rowCount).toBe(
      2_147_483_647,
    );
    catchValidation(() => validateImportArrivalFinish({ id: 'e1', rowCount: 2_147_483_648 }));
  });

  test('S4: cursor rows dibatasi 10 digit dan <= 2147483647', () => {
    expect(validateListArrivalRows({ id: 'e1', cursor: '2147483647' }).cursor).toBe('2147483647');
    catchValidation(() => validateListArrivalRows({ id: 'e1', cursor: '2147483648' }));
    catchValidation(() => validateListArrivalRows({ id: 'e1', cursor: '12345678901' }));
    catchValidation(() => validateListArrivalRows({ id: 'e1', cursor: 'abc' }));
  });

  test('S4: pesan galat per baris menyebut "Potongan <chunkIndex+1>, baris <N>" dan menolak karakter kontrol', () => {
    const skuErr = catchValidation(() =>
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 2,
        rows: [
          { serial: 'S1', sku: 'U-PoE', cartonId: 'C1' },
          { serial: 'S2', sku: 'BAD\u0007SKU', cartonId: 'C1' },
        ],
      }),
    );
    expect(skuErr.fields?.rows).toBe('Potongan 3, baris 2: SKU tidak valid');

    const cartonErr = catchValidation(() =>
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 0,
        rows: [{ serial: 'S1', sku: 'U-PoE', cartonId: 'C\u00071' }],
      }),
    );
    expect(cartonErr.fields?.rows).toBe('Potongan 1, baris 1: Carton ID tidak valid');
  });

  test('S4: panjang SKU dan Carton ID dihitung menurut code point (selaras klien dan MariaDB VARCHAR)', () => {
    const sku100 = '😀'.repeat(100);
    const carton64 = '😀'.repeat(64);
    const ok = validateImportArrivalRows({
      id: 'e1',
      chunkIndex: 0,
      rows: [{ serial: 'S1', sku: sku100, cartonId: carton64 }],
    });
    expect(ok.rows[0]?.sku).toBe(sku100);
    expect(ok.rows[0]?.cartonId).toBe(carton64);

    catchValidation(() =>
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 0,
        rows: [{ serial: 'S1', sku: `${sku100}a`, cartonId: '' }],
      }),
    );
    catchValidation(() =>
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 0,
        rows: [{ serial: 'S1', sku: 'U-PoE', cartonId: `${carton64}a` }],
      }),
    );
  });

  test('D1: validasi skuMap di checkSkus dan importRows (ULID, duplikat skuKeyOf, maks 500)', () => {
    const ok = validateCheckArrivalSkus({
      brandId: 'b1',
      buId: 'bu1',
      skus: ['VENDOR-X'],
      skuMap: [{ sku: 'VENDOR-X-EU', itemId: VALID_ULID }],
    });
    expect(ok.skuMap).toEqual([{ sku: 'VENDOR-X-EU', itemId: VALID_ULID }]);

    catchValidation(() =>
      validateCheckArrivalSkus({
        brandId: 'b1',
        buId: 'bu1',
        skus: ['VENDOR-X'],
        skuMap: [{ sku: 'VENDOR-X', itemId: 'bukan-ulid' }],
      }),
    );
    catchValidation(() =>
      validateImportArrivalRows({
        id: 'e1',
        chunkIndex: 0,
        rows: [{ serial: 'S1', sku: 'VENDOR-X', cartonId: '' }],
        skuMap: [
          { sku: 'VENDOR-X-EU', itemId: VALID_ULID },
          { sku: 'vendor-x US', itemId: VALID_ULID },
        ],
      }),
    );
    catchValidation(() =>
      validateCheckArrivalSkus({
        brandId: 'b1',
        buId: 'bu1',
        skus: [],
        skuMap: Array.from({ length: 501 }, (_, i) => ({
          sku: `SKU-${i}`,
          itemId: VALID_ULID,
        })),
      }),
    );
  });

  test('D2: tanggal kedatangan di masa depan diterima di importStart dan update', () => {
    const start = validateImportArrivalStart({
      clientId: '12345678-1234-1234-1234-123456789012',
      arrivedOn: '2099-12-31',
      poNumber: 'PO-FUTURE',
      brandId: 'b1',
      buId: 'bu1',
      note: '',
      fileName: 'future.xlsx',
    });
    expect(start.arrivedOn).toBe('2099-12-31');

    const upd = validateUpdateArrival({
      id: 'e1',
      expectedUpdatedAt: '2026-12-18T00:00:00.000Z',
      arrivedOn: '2099-12-31',
      poNumber: '',
      note: '',
    });
    expect(upd.arrivedOn).toBe('2099-12-31');
  });

  test('S11: validateListArrivalItemOptions membatasi ids maks 20, cursor maks 200, limit 1..50', () => {
    const ok = validateListArrivalItemOptions({
      brandId: 'b1',
      buId: 'bu1',
      query: 'poe',
      ids: ['i1', 'i2'],
      cursor: 'k',
      limit: 50,
    });
    expect(ok).toEqual({
      brandId: 'b1',
      buId: 'bu1',
      query: 'poe',
      ids: ['i1', 'i2'],
      cursor: 'k',
      limit: 50,
    });

    catchValidation(() =>
      validateListArrivalItemOptions({
        brandId: 'b1',
        buId: 'bu1',
        ids: Array.from({ length: 21 }, (_, i) => `id-${i}`),
      }),
    );
    catchValidation(() =>
      validateListArrivalItemOptions({
        brandId: 'b1',
        buId: 'bu1',
        cursor: 'x'.repeat(201),
      }),
    );
    catchValidation(() =>
      validateListArrivalItemOptions({ brandId: 'b1', buId: 'bu1', limit: 51 }),
    );
  });
});
