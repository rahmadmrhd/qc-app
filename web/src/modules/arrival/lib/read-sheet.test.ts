import { describe, expect, test } from 'vitest';
import * as XLSX from 'xlsx';
import { isSupportedSheetFile, normalizeArrivalFileName, readSheet } from './read-sheet';

function makeWorkbookFile(
  aoa: unknown[][],
  options: {
    bookType?: 'xlsx' | 'biff8';
    name?: string;
    sheetName?: string;
    decorateSheet?: (sheet: XLSX.WorkSheet) => void;
  } = {},
): File {
  const bookType = options.bookType ?? 'xlsx';
  const name = options.name ?? (bookType === 'biff8' ? 'arrival.xls' : 'arrival.xlsx');
  const sheetName = options.sheetName ?? 'MacIDReport';
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  options.decorateSheet?.(sheet);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
  const buffer = XLSX.write(workbook, { type: 'array', bookType }) as ArrayBuffer;
  return new File([buffer], name, {
    type:
      bookType === 'biff8'
        ? 'application/vnd.ms-excel'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function makeXlsxFile(aoa: unknown[][], name = 'arrival.xlsx', sheetName = 'MacIDReport'): File {
  return makeWorkbookFile(aoa, { bookType: 'xlsx', name, sheetName });
}

describe('isSupportedSheetFile', () => {
  test('menerima .xls, .xlsx, dan .csv tanpa membedakan huruf besar/kecil', () => {
    expect(isSupportedSheetFile({ name: 'data.xls' })).toBe(true);
    expect(isSupportedSheetFile({ name: 'data.XLSX' })).toBe(true);
    expect(isSupportedSheetFile({ name: 'report.Csv' })).toBe(true);
  });

  test('menolak format lain', () => {
    expect(isSupportedSheetFile({ name: 'foto.png' })).toBe(false);
    expect(isSupportedSheetFile({ name: 'dokumen.pdf' })).toBe(false);
    expect(isSupportedSheetFile({ name: 'tanpa-ekstensi' })).toBe(false);
  });
});

describe('readSheet', () => {
  test('membaca file .xlsx, memangkas spasi, memaksa string, dan membuang baris kosong', async () => {
    const file = makeXlsxFile([
      [' MAC_ID ', 'SKU_NO', 'CARTON_ID', 'QTY'],
      [' BP26060403945 ', 'RD-5G30-LW-EU', 'CZ2607901218', 12345],
      ['', '   ', null, undefined],
      ['58D61FE6DE6C', 'LBE-5AC-Gen2', 'CK2609103DDC', 0],
    ]);

    const result = await readSheet(file);
    expect(result.sheetName).toBe('MacIDReport');
    expect(result.header).toEqual(['MAC_ID', 'SKU_NO', 'CARTON_ID', 'QTY']);
    expect(result.rows).toEqual([
      ['BP26060403945', 'RD-5G30-LW-EU', 'CZ2607901218', '12345'],
      ['58D61FE6DE6C', 'LBE-5AC-Gen2', 'CK2609103DDC', '0'],
    ]);
  });

  test('membaca file .csv termasuk serial dengan angka nol di depan', async () => {
    const csv = [
      'MAC_ID,SKU_NO,CARTON_ID',
      '001234567890, U-PoE-EU , CTN-01',
      ',,',
      'A8:9C:6C:44:85:FC,U-PoE+-EU,CTN-02',
    ].join('\n');
    const file = new File([csv], 'kedatangan.csv', { type: 'text/csv' });

    const result = await readSheet(file);
    expect(result.header).toEqual(['MAC_ID', 'SKU_NO', 'CARTON_ID']);
    expect(result.rows).toEqual([
      ['001234567890', 'U-PoE-EU', 'CTN-01'],
      ['A8:9C:6C:44:85:FC', 'U-PoE+-EU', 'CTN-02'],
    ]);
  });

  test('menolak file kosong atau tanpa baris data', async () => {
    const emptyHeader = makeXlsxFile([]);
    await expect(readSheet(emptyHeader)).rejects.toThrow(/kosong|header/i);

    const noRows = makeXlsxFile([['MAC_ID', 'SKU_NO', 'CARTON_ID']]);
    await expect(readSheet(noRows)).rejects.toThrow(/baris data/i);
  });

  test('menolak ekstensi yang tidak didukung', async () => {
    const file = new File(['hello'], 'catatan.txt', { type: 'text/plain' });
    await expect(readSheet(file)).rejects.toThrow(/\.xls|\.xlsx|\.csv/i);
  });

  test.each(['xlsx', 'biff8'] as const)(
    'menjaga angka 12-15 digit (serial & Carton ID numerik) tetap utuh tanpa notasi ilmiah pada %s',
    async (bookType) => {
      const file = makeWorkbookFile(
        [
          ['MAC_ID', 'SKU_NO', 'CARTON_ID'],
          [788112233445, 'U-PoE-EU', 202612180001],
          [788112233446, 'U-PoE-EU', 202612180002],
          [123456789012345, 'U-PoE+-EU', 999888777666555],
        ],
        { bookType },
      );

      const result = await readSheet(file);
      expect(result.rows).toEqual([
        ['788112233445', 'U-PoE-EU', '202612180001'],
        ['788112233446', 'U-PoE-EU', '202612180002'],
        ['123456789012345', 'U-PoE+-EU', '999888777666555'],
      ]);
      expect(result.rows[0]?.[0]).not.toBe(result.rows[1]?.[0]);
    },
  );

  test.each(['xlsx', 'biff8'] as const)(
    'mempertahankan format nol di depan (mis. 00000123) pada %s',
    async (bookType) => {
      const file = makeWorkbookFile(
        [
          ['MAC_ID', 'SKU_NO', 'CARTON_ID'],
          [123, 'U-PoE-EU', 45],
        ],
        {
          bookType,
          decorateSheet: (sheet) => {
            const serialCell = sheet.A2 as XLSX.CellObject | undefined;
            if (serialCell) serialCell.z = '00000000';
            const cartonCell = sheet.C2 as XLSX.CellObject | undefined;
            if (cartonCell) cartonCell.z = '0000';
          },
        },
      );

      const result = await readSheet(file);
      expect(result.rows).toEqual([['00000123', 'U-PoE-EU', '0045']]);
    },
  );

  test.each(['xlsx', 'biff8'] as const)(
    'menghapus koma pemisah ribuan (#,##0) pada angka bulat aman <= 15 digit pada %s',
    async (bookType) => {
      const file = makeWorkbookFile(
        [
          ['MAC_ID', 'SKU_NO', 'CARTON_ID'],
          [788112233445, 'U-PoE-EU', 1234567],
        ],
        {
          bookType,
          decorateSheet: (sheet) => {
            const serialCell = sheet.A2 as XLSX.CellObject | undefined;
            if (serialCell) serialCell.z = '#,##0';
            const cartonCell = sheet.C2 as XLSX.CellObject | undefined;
            if (cartonCell) cartonCell.z = '#,##0';
          },
        },
      );

      const result = await readSheet(file);
      expect(result.rows).toEqual([['788112233445', 'U-PoE-EU', '1234567']]);
      expect(result.unsafeNumericCells).toBeUndefined();
    },
  );

  test.each(['xlsx', 'biff8'] as const)(
    'mencatat koordinat sel angka >= 16 digit (tanpa menolak seluruh file) dan menerima 15 digit pada %s',
    async (bookType) => {
      const file = makeWorkbookFile(
        [
          ['MAC_ID', 'SKU_NO', 'CARTON_ID', 'REF_NO'],
          [999999999999999, 'U-PoE-EU', 'CTN-1', 1000000000000000], // 15 digit aman; 16 digit (< MAX_SAFE_INTEGER) dicatat
          ['SN-OK', 'U-PoE-EU', 'CTN-2', 1e16], // > MAX_SAFE_INTEGER dicatat
        ],
        { bookType },
      );

      const result = await readSheet(file);
      expect(result.rows[0]?.[0]).toBe('999999999999999');
      expect(result.unsafeNumericCells).toEqual([
        { rowIndex: 0, colIndex: 3, excelRow: 2, address: 'D2' },
        { rowIndex: 1, colIndex: 3, excelRow: 3, address: 'D3' },
      ]);
    },
  );
});

describe('normalizeArrivalFileName', () => {
  test('memotong nama berkas > 255 karakter dari awal nama sambil mempertahankan ekstensi', () => {
    const longStem = `AWAL_${'x'.repeat(280)}_AKHIR`;
    const normalized = normalizeArrivalFileName(`${longStem}.xlsx`);
    expect(normalized.length).toBe(255);
    expect(normalized.startsWith('AWAL_')).toBe(true);
    expect(normalized.endsWith('.xlsx')).toBe(true);
  });

  test('membersihkan karakter kontrol dari nama berkas', () => {
    expect(normalizeArrivalFileName('BK91608\n\u202Eok.xls')).toBe('BK91608 ok.xls');
  });
});
