import { describe, expect, test } from 'vitest';
import { type ColumnRole, extractArrivalRows, guessColumns, mappingProblem } from './column-guess';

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
});
