import { describe, expect, test } from 'vitest';
import * as XLSX from 'xlsx';
import {
  isSupportedSheetFile,
  normalizeArrivalFileName,
  normalizeNumericCells,
  readSheet,
  resolveSheetCellText,
  sheetCellLocation,
} from './read-sheet';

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
          [124097124897, 'U-PoE+-EU', 124097124898],
        ],
        {
          bookType,
          decorateSheet: (sheet) => {
            // Format ilmiah eksplisit pada baris terakhir.
            const sciCell = sheet.A5 as XLSX.CellObject | undefined;
            if (sciCell) sciCell.z = '0.00E+00';
          },
        },
      );

      const result = await readSheet(file);
      expect(result.rows).toEqual([
        ['788112233445', 'U-PoE-EU', '202612180001'],
        ['788112233446', 'U-PoE-EU', '202612180002'],
        ['123456789012345', 'U-PoE+-EU', '999888777666555'],
        ['124097124897', 'U-PoE+-EU', '124097124898'],
      ]);
      expect(result.rows[0]?.[0]).not.toBe(result.rows[1]?.[0]);
    },
  );

  test.each(['xlsx', 'biff8'] as const)(
    'mempertahankan nol di depan dan format kustom (00000123, 000,123, 0,000, POE24, SN-E0042, 12E34, 1E0042, 1,042, 523.00) pada %s',
    async (bookType) => {
      const file = makeWorkbookFile(
        [
          ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9'],
          [123, 123, 0, 24, 42, 1234, 42, 42, 23],
        ],
        {
          bookType,
          decorateSheet: (sheet) => {
            const formats: Record<string, string> = {
              A2: '00000000', // 00000123
              B2: '000","000', // 000,123 (SSF tidak memformat `000,000` mentah; diuji juga lewat normalizeNumericCells)
              C2: '0","000', // 0,000
              D2: '"POE"00', // POE24
              E2: '"SN-E"0000', // SN-E0042
              F2: '0"E"00', // 12E34
              G2: '"1E"0000', // 1E0042
              H2: '"1,"000', // 1,042
              I2: '"5"00.00', // 523.00
            };
            for (const [addr, fmt] of Object.entries(formats)) {
              const cell = sheet[addr] as XLSX.CellObject | undefined;
              if (cell) cell.z = fmt;
            }
          },
        },
      );

      const result = await readSheet(file);
      const expected = [
        '00000123',
        '000,123',
        '0,000',
        'POE24',
        'SN-E0042',
        '12E34',
        '1E0042',
        '1,042',
        '523.00',
      ];
      expect(result.rows[0]).toEqual(expected);
      // Bahkan dengan stripTrailingZeroDecimals=true (Serial/Carton), semua format kustom ini tetap utuh.
      const resolvedForSerial = expected.map((_, colIdx) =>
        resolveSheetCellText(result, 0, colIdx, true),
      );
      expect(resolvedForSerial).toEqual(expected);
    },
  );

  test.each(['xlsx', 'biff8'] as const)(
    'memperbaiki 1,234,567 dan menerapkan penghapusan desimal nol (#,##0.00, 0.00, 0.0) hanya untuk Serial/Carton (bukan SKU) pada %s',
    async (bookType) => {
      const file = makeWorkbookFile(
        [
          ['MAC_ID', 'SKU_NO', 'CARTON_ID', 'PLAIN_THOUSANDS'],
          [788123456780, 5, 788123456789, 1234567],
        ],
        {
          bookType,
          decorateSheet: (sheet) => {
            const cA2 = sheet.A2 as XLSX.CellObject | undefined;
            if (cA2) cA2.z = '0.00';
            const cB2 = sheet.B2 as XLSX.CellObject | undefined;
            if (cB2) cB2.z = '0.0';
            const cC2 = sheet.C2 as XLSX.CellObject | undefined;
            if (cC2) cC2.z = '#,##0.00';
            const cD2 = sheet.D2 as XLSX.CellObject | undefined;
            if (cD2) cD2.z = '#,##0';
          },
        },
      );

      const result = await readSheet(file);
      // Pemisah ribuan tanpa desimal langsung bersih; desimal nol disimpan mentah dan diputuskan berbasis peran.
      expect(result.rows[0]?.[3]).toBe('1234567');
      expect(resolveSheetCellText(result, 0, 0, true)).toBe('788123456780');
      expect(resolveSheetCellText(result, 0, 2, true)).toBe('788123456789');
      // SKU mempertahankan '5.0'.
      expect(resolveSheetCellText(result, 0, 1, false)).toBe('5.0');
    },
  );

  test('normalizeNumericCells memulihkan 1,24097E+11 (124097124897) dan menjaga tampilan 000,123 / 0,000 dari Excel', () => {
    const sheet: XLSX.WorkSheet = {
      '!ref': 'A1:D2',
      A1: { t: 's', v: 'SCI' },
      B1: { t: 's', v: 'Z1' },
      C1: { t: 's', v: 'Z2' },
      D1: { t: 's', v: 'SKU' },
      A2: { t: 'n', v: 124097124897, z: 'General', w: '1,24097E+11' },
      B2: { t: 'n', v: 123, z: '000,000', w: '000,123' },
      C2: { t: 'n', v: 0, z: '0,000', w: '0,000' },
      D2: { t: 's', v: 'U-PoE' },
    };

    const meta = normalizeNumericCells(XLSX, sheet);
    expect((sheet.A2 as XLSX.CellObject).w).toBe('124097124897');
    expect((sheet.B2 as XLSX.CellObject).w).toBe('000,123');
    expect((sheet.C2 as XLSX.CellObject).w).toBe('0,000');
    const rowMeta = meta.get(1);
    expect(rowMeta?.get(1)).toEqual({ v: 123, w: '000,123', z: '000,000' });
    expect(rowMeta?.get(2)).toEqual({ v: 0, w: '0,000', z: '0,000' });
  });

  test.each(['xlsx', 'biff8'] as const)(
    'sel angka bulat >= 1e15 memakai digit eksak BigInt (bukan notasi ilmiah) dan mencatat numericMeta pada %s',
    async (bookType) => {
      const big16 = 1000000000000000;
      const big18 = 123456789012345680;
      const file = makeWorkbookFile(
        [
          ['MAC_ID', 'SKU_NO', 'CARTON_ID'],
          [big16, 'U-PoE-EU', big18],
        ],
        { bookType },
      );

      const result = await readSheet(file);
      expect(result.rows[0]?.[0]).toBe(BigInt(Math.trunc(big16)).toString());
      expect(result.rows[0]?.[2]).toBe(BigInt(Math.trunc(big18)).toString());
      expect(result.rows[0]?.[0]).not.toMatch(/[eE]/);
      expect(result.rows[0]?.[2]).not.toMatch(/[eE]/);
      expect(result.numericMeta?.[0]?.[0]?.v).toBe(big16);
      expect(result.numericMeta?.[0]?.[2]?.v).toBe(big18);
    },
  );

  test('readSheet menyelesaikan sheet sparse ber-!ref A1:XFD5000 dengan cepat (< 500ms) serta hasil dan alamat sel akurat', async () => {
    // Bangun file xlsx nyata ber-offset B3:D5, lalu ubah `<dimension ref="..."/>` di sheet1.xml menjadi `A1:XFD5000`
    // agar file benar-benar sparse tanpa membuat XLSX.write mengiterasi 81 juta sel kosong saat persiapan tes.
    const sheet: XLSX.WorkSheet = {
      '!ref': 'B3:D5',
      B3: { t: 's', v: 'MAC_ID' },
      C3: { t: 's', v: 'SKU_NO' },
      D3: { t: 's', v: 'CARTON_ID' },
      B4: { t: 'n', v: 788112233445 },
      C4: { t: 's', v: 'U-PoE-EU' },
      D4: { t: 's', v: 'CTN-1' },
      B5: { t: 'n', v: 123456789012345680 },
      C5: { t: 's', v: 'U-PoE+-EU' },
      D5: { t: 's', v: 'CTN-2' },
    };
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Sparse');
    const baseBuffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const zip = XLSX.CFB.read(new Uint8Array(baseBuffer), { type: 'array' });
    const sheetEntry = XLSX.CFB.find(zip, '/xl/worksheets/sheet1.xml');
    expect(sheetEntry).not.toBeNull();
    if (sheetEntry) {
      const xml = new TextDecoder().decode(new Uint8Array(sheetEntry.content));
      const patchedXml = xml.replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1:XFD5000"/>');
      expect(patchedXml).toContain('<dimension ref="A1:XFD5000"/>');
      sheetEntry.content = Array.from(new TextEncoder().encode(patchedXml));
    }
    const sparseBytes = XLSX.CFB.write(zip, { type: 'array', fileType: 'zip' }) as number[];
    // Pastikan XLSX.read memang melihat !ref = 'A1:XFD5000' pada file uji.
    const rawWb = XLSX.read(new Uint8Array(sparseBytes), { type: 'array' });
    expect(rawWb.Sheets.Sparse?.['!ref']).toBe('A1:XFD5000');

    const file = new File([new Uint8Array(sparseBytes)], 'sparse.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const startedAt = performance.now();
    const result = await readSheet(file);
    const elapsedMs = performance.now() - startedAt;

    expect(elapsedMs).toBeLessThan(500);
    expect(result.header).toEqual(['MAC_ID', 'SKU_NO', 'CARTON_ID']);
    expect(result.rows).toEqual([
      ['788112233445', 'U-PoE-EU', 'CTN-1'],
      ['123456789012345680', 'U-PoE+-EU', 'CTN-2'],
    ]);
    expect(sheetCellLocation(result, 0, 0)).toEqual({ excelRow: 4, address: 'B4' });
    expect(sheetCellLocation(result, 1, 0)).toEqual({ excelRow: 5, address: 'B5' });
    expect(sheetCellLocation(result, 1, 2)).toEqual({ excelRow: 5, address: 'D5' });
  });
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
