import { describe, expect, test } from 'vitest';
import * as XLSX from 'xlsx';
import { isSupportedSheetFile, readSheet } from './read-sheet';

function makeXlsxFile(aoa: unknown[][], name = 'arrival.xlsx', sheetName = 'MacIDReport'): File {
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
  const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new File([buffer], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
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
});
