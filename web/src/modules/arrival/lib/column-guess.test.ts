import { describe, expect, test } from 'vitest';
import {
  type ColumnRole,
  extractArrivalRows,
  guessColumns,
  mappingProblem,
  unsafeNumericSerialProblem,
} from './column-guess';

describe('guessColumns', () => {
  test('menebak MAC_ID, SKU_NO, CARTON_ID, dan mengabaikan sisanya', () => {
    expect(guessColumns(['MAC_ID', 'SKU_NO', 'CARTON_ID', 'CUSTOMER'])).toEqual([
      'serial',
      'sku',
      'carton',
      'ignore',
    ]);
  });

  test('mengenali variasi kata kunci serial, type, model, dan carton', () => {
    expect(guessColumns(['Product Model', 'Serial Number', 'Carton Box', 'Note'])).toEqual([
      'sku',
      'serial',
      'carton',
      'ignore',
    ]);
    expect(guessColumns(['Device Type', 'MAC', 'No'])).toEqual(['sku', 'serial', 'ignore']);
  });

  test('tidak memberikan peran unik dua kali', () => {
    expect(
      guessColumns(['MAC_ID', 'SERIAL_2', 'SKU_NO', 'MODEL_ALT', 'CARTON_1', 'CARTON_2']),
    ).toEqual(['serial', 'ignore', 'sku', 'ignore', 'carton', 'ignore']);
  });
});

describe('mappingProblem', () => {
  test('mengembalikan null bila serial, sku, dan carton masing-masing tepat satu', () => {
    expect(mappingProblem(['serial', 'sku', 'carton', 'ignore'])).toBeNull();
    expect(mappingProblem(['serial', 'serial2', 'sku', 'carton'])).toBeNull();
  });

  test('menyebutkan Carton ID bila belum dipilih', () => {
    const problem = mappingProblem(['serial', 'sku', 'ignore']);
    expect(problem).not.toBeNull();
    expect(problem).toContain('Carton ID');
  });

  test('menyebutkan peran yang hilang bila lebih dari satu', () => {
    const problem = mappingProblem(['ignore', 'ignore']);
    expect(problem).toContain('Serial');
    expect(problem).toContain('Tipe (SKU)');
    expect(problem).toContain('Carton ID');
  });

  test('menolak peran yang dipilih lebih dari satu kali', () => {
    const dup: ColumnRole[] = ['serial', 'serial', 'sku', 'carton'];
    expect(mappingProblem(dup)).toMatch(/Serial/i);

    const dup2: ColumnRole[] = ['serial', 'serial2', 'serial2', 'sku', 'carton'];
    expect(mappingProblem(dup2)).toMatch(/Serial 2/i);
  });
});

describe('extractArrivalRows', () => {
  test('menormalisasi serial, membuang kode negara SKU, menghitung duplikat, invalid, dan karton unik', () => {
    const result = extractArrivalRows(
      {
        sheetName: 'Sheet1',
        header: ['MAC_ID', 'SKU_NO', 'CARTON_ID', 'MAC_2'],
        rows: [
          ['a8:9c:6c:44:85:fc', 'U-PoE-EU', 'CTN-1', ''],
          ['A89C6C4485FC', 'U-PoE-EU', 'CTN-1', ''], // duplikat
          ['BP26060403945', 'POE-24-12W(EU)', 'CTN-2', 'BP26060403946'], // serial2 valid
          ['', 'U-PoE-EU', 'CTN-3', ''], // invalid serial kosong
          ['VALID123', '', 'CTN-4', ''], // invalid SKU kosong
        ],
      },
      ['serial', 'sku', 'carton', 'serial2'],
    );

    expect(result.rows).toEqual([
      { serial: 'A89C6C4485FC', sku: 'U-PoE', cartonId: 'CTN-1' },
      {
        serial: 'BP26060403945',
        serial2: 'BP26060403946',
        sku: 'POE-24-12W',
        cartonId: 'CTN-2',
      },
    ]);
    expect(result.duplicateCount).toBe(1);
    expect(result.invalidCount).toBe(2);
    expect(result.cartonCount).toBe(2);
    expect(result.serialCount).toBe(3); // 1 + 2 (serial pair)
    expect(result.skuCounts).toEqual([
      { sku: 'U-PoE', count: 1 },
      { sku: 'POE-24-12W', count: 2 },
    ]);
  });

  test('memproses serial dan serial2 secara independen: serial2 bermasalah tidak membuang serial 1', () => {
    const result = extractArrivalRows(
      {
        sheetName: 'Sheet1',
        header: ['SN1', 'SN2', 'SKU', 'CARTON'],
        rows: [
          ['SN-A1', 'SN-A1', 'U-PoE', 'CTN-1'], // serial2 sama dengan serial1 -> hanya serial2 duplikat
          ['SN-B1', 'SN-A1', 'U-PoE', 'CTN-2'], // serial2 sudah dipakai baris 1 -> hanya serial2 duplikat
          ['SN-C1', 'BAD\nSERIAL', 'U-PoE', 'CTN-3'], // serial2 tidak sah (newline) -> hanya serial2 invalid
          ['SN-A1', 'SN-D2', 'U-PoE', 'CTN-4'], // serial1 duplikat, serial2 sah -> serial2 tetap tersimpan
        ],
      },
      ['serial', 'serial2', 'sku', 'carton'],
    );

    expect(result.rows).toEqual([
      { serial: 'SN-A1', sku: 'U-PoE', cartonId: 'CTN-1' },
      { serial: 'SN-B1', sku: 'U-PoE', cartonId: 'CTN-2' },
      { serial: 'SN-C1', sku: 'U-PoE', cartonId: 'CTN-3' },
      { serial: 'SN-D2', sku: 'U-PoE', cartonId: 'CTN-4' },
    ]);
    expect(result.serialCount).toBe(4);
    expect(result.duplicateCount).toBe(3);
    expect(result.invalidCount).toBe(1);
  });

  test('menganggap placeholder kosong pada serial2 (-, --, —, N/A, NA, null, none) sebagai kosong', () => {
    const result = extractArrivalRows(
      {
        sheetName: 'Sheet1',
        header: ['SN1', 'SN2', 'SKU', 'CARTON'],
        rows: [
          ['SN-1', '-', 'U-PoE', 'CTN-1'],
          ['SN-2', '--', 'U-PoE', 'CTN-1'],
          ['SN-3', '—', 'U-PoE', 'CTN-1'],
          ['SN-4', 'N/A', 'U-PoE', 'CTN-1'],
          ['SN-5', 'na', 'U-PoE', 'CTN-1'],
          ['SN-6', 'n/a', 'U-PoE', 'CTN-1'],
          ['SN-7', 'NULL', 'U-PoE', 'CTN-1'],
          ['SN-8', 'None', 'U-PoE', 'CTN-1'],
        ],
      },
      ['serial', 'serial2', 'sku', 'carton'],
    );

    expect(result.rows).toHaveLength(8);
    expect(result.rows.every((row) => row.serial2 === undefined)).toBe(true);
    expect(result.serialCount).toBe(8);
    expect(result.duplicateCount).toBe(0);
    expect(result.invalidCount).toBe(0);
  });

  test('membersihkan karakter kontrol/newline/bidi pada SKU dan Carton ID dan menghitung panjang dalam code point', () => {
    // Emoji non-BMP (2 kode unit UTF-16 = 1 code point): 64 emoji = pas cartonMax (64), 65 emoji ditolak.
    const exactCarton = '📦'.repeat(64);
    const overCarton = '📦'.repeat(65);
    const exactSku = `U${'📦'.repeat(99)}`; // 100 code point = pas skuMax
    const overSku = `U${'📦'.repeat(100)}`; // 101 code point -> ditolak

    const result = extractArrivalRows(
      {
        sheetName: 'Sheet1',
        header: ['SN1', 'SKU', 'CARTON'],
        rows: [
          ['SN-1', 'U-PoE\r\n  (EU)\u202E', 'CTN-1\n  BOX-A\u200E'],
          ['SN-2', 'U-PoE', '\n\t\u202E  '], // carton hanya kontrol -> kosong (tetap sah)
          ['SN-3', '  \n\u202E ', 'CTN-3'], // SKU hanya kontrol -> invalid
          ['SN-4', exactSku, exactCarton], // pas batas code point -> sah
          ['SN-5', 'U-PoE', overCarton], // 65 code point carton -> invalid
          ['SN-6', overSku, 'CTN-6'], // 101 code point SKU -> invalid
        ],
      },
      ['serial', 'sku', 'carton'],
    );

    expect(result.rows).toEqual([
      { serial: 'SN-1', sku: 'U-PoE', cartonId: 'CTN-1 BOX-A' },
      { serial: 'SN-2', sku: 'U-PoE', cartonId: '' },
      { serial: 'SN-4', sku: exactSku, cartonId: exactCarton },
    ]);
    expect(result.cartonCount).toBe(2);
    expect(result.invalidCount).toBe(3);
  });

  test('menolak sel angka >= 16 digit pada kolom Serial, Serial 2, Carton, dan SKU tetapi mengizinkan kolom Abaikan', () => {
    const sheet = {
      sheetName: 'Sheet1',
      header: ['MAC_ID', 'SKU_NO', 'CARTON_ID', 'REF_BIG'],
      rows: [
        ['SN-001', 'U-PoE', 'CTN-1', '1.23457E+17'],
        ['SN-002', 'U-PoE', 'CTN-2', '1.23457E+17'],
      ],
      unsafeNumericCells: [
        { rowIndex: 0, colIndex: 3, excelRow: 2, address: 'D2' },
        { rowIndex: 1, colIndex: 3, excelRow: 3, address: 'D3' },
      ],
    };

    // Kolom REF_BIG diabaikan -> tetap aman dan semua baris terekstrak.
    expect(unsafeNumericSerialProblem(sheet, ['serial', 'sku', 'carton', 'ignore'])).toBeNull();
    const ok = extractArrivalRows(sheet, ['serial', 'sku', 'carton', 'ignore']);
    expect(ok.unsafeNumericError).toBeNull();
    expect(ok.rows).toHaveLength(2);

    // Kolom REF_BIG dipilih sebagai Serial 2 -> ditolak.
    const errSerial2 = unsafeNumericSerialProblem(sheet, ['serial', 'sku', 'carton', 'serial2']);
    expect(errSerial2).toContain('REF_BIG');
    expect(errSerial2).toContain('baris 2');
    expect(errSerial2).toContain('D2');
    expect(errSerial2).toContain('1 sel lain');

    const blockedSerial2 = extractArrivalRows(sheet, ['serial', 'sku', 'carton', 'serial2']);
    expect(blockedSerial2.unsafeNumericError).toBe(errSerial2);
    expect(blockedSerial2.rows).toEqual([]);

    // Carton 18 digit -> ditolak.
    const errCarton = unsafeNumericSerialProblem(sheet, ['serial', 'sku', 'ignore', 'carton']);
    expect(errCarton).toContain('REF_BIG');
    expect(errCarton).toContain('baris 2');
    expect(errCarton).toContain('D2');
    const blockedCarton = extractArrivalRows(sheet, ['serial', 'sku', 'ignore', 'carton']);
    expect(blockedCarton.unsafeNumericError).toBe(errCarton);
    expect(blockedCarton.rows).toEqual([]);

    // SKU 18 digit -> ditolak.
    const errSku = unsafeNumericSerialProblem(sheet, ['serial', 'ignore', 'carton', 'sku']);
    expect(errSku).toContain('REF_BIG');
    expect(errSku).toContain('baris 2');
    expect(errSku).toContain('D2');
    const blockedSku = extractArrivalRows(sheet, ['serial', 'ignore', 'carton', 'sku']);
    expect(blockedSku.unsafeNumericError).toBe(errSku);
    expect(blockedSku.rows).toEqual([]);
  });
});
