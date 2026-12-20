import { describe, expect, test } from 'vitest';
import {
  boxSizeStat,
  type ColumnRole,
  describeLongNumberWarnings,
  extractArrivalRows,
  guessColumns,
  mappingProblem,
  pickLongNumberExamples,
} from './column-guess';
import { type ParsedSheet, readSheet } from './read-sheet';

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
  test('Carton ID opsional: serial dan sku saja sudah cukup', () => {
    expect(mappingProblem(['serial', 'sku', 'ignore'])).toBeNull();
  });

  test('mengembalikan null bila serial, sku, dan carton masing-masing tepat satu', () => {
    expect(mappingProblem(['serial', 'sku', 'carton', 'ignore'])).toBeNull();
    expect(mappingProblem(['serial', 'serial2', 'sku', 'carton'])).toBeNull();
  });

  test('menyebutkan SKU bila belum dipilih', () => {
    const problem = mappingProblem(['serial', 'carton', 'ignore']);
    expect(problem).toContain('Tipe (SKU)');
  });

  test('menyebutkan peran yang hilang bila lebih dari satu', () => {
    const problem = mappingProblem(['ignore', 'ignore']);
    expect(problem).toContain('Serial');
    expect(problem).toContain('Tipe (SKU)');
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

  test('sel angka >= 1e15 memakai digit eksak BigInt dengan peringatan precision (tidak memblokir), dan kolom Abaikan tidak memunculkan peringatan', () => {
    const big18 = 123456789012345680;
    const sheet: ParsedSheet = {
      sheetName: 'Sheet1',
      header: ['MAC_ID', 'SKU_NO', 'CARTON_ID', 'REF_BIG'],
      rows: [
        ['SN-001', 'U-PoE', 'CTN-1', '123456789012345680'],
        ['SN-002', 'U-PoE', 'CTN-2', '123456789012345680'],
      ],
      rowExcelNumbers: [2, 3],
      numericMeta: [
        [undefined, undefined, undefined, { v: big18, w: '1.23457E+17', z: 'General' }],
        [undefined, undefined, undefined, { v: big18, w: '1.23457E+17', z: 'General' }],
      ],
    };

    // Kolom REF_BIG diabaikan -> tanpa peringatan dan semua baris tetap terekstrak.
    const ignored = extractArrivalRows(sheet, ['serial', 'sku', 'carton', 'ignore']);
    expect(ignored.longNumberWarnings).toEqual([]);
    expect(ignored.rows).toHaveLength(2);

    // Dipilih sebagai Serial 2 -> tetap terekstrak memakai digit eksak BigInt + peringatan precision.
    const asSerial2 = extractArrivalRows(sheet, ['serial', 'sku', 'carton', 'serial2']);
    expect(asSerial2.rows).toHaveLength(2);
    expect(asSerial2.rows[0]?.serial2).toBe('123456789012345680');
    expect(asSerial2.longNumberWarnings).toEqual([
      {
        role: 'serial2',
        columnName: 'REF_BIG',
        excelRow: 2,
        address: 'D2',
        kind: 'precision',
        value: '123456789012345680',
      },
      {
        role: 'serial2',
        columnName: 'REF_BIG',
        excelRow: 3,
        address: 'D3',
        kind: 'precision',
        value: '123456789012345680',
      },
    ]);

    // Dipilih sebagai Carton ID -> tetap terekstrak + peringatan precision.
    const asCarton = extractArrivalRows(sheet, ['serial', 'sku', 'ignore', 'carton']);
    expect(asCarton.rows).toHaveLength(2);
    expect(asCarton.rows[0]?.cartonId).toBe('123456789012345680');
    expect(asCarton.longNumberWarnings).toEqual([
      {
        role: 'carton',
        columnName: 'REF_BIG',
        excelRow: 2,
        address: 'D2',
        kind: 'precision',
        value: '123456789012345680',
      },
      {
        role: 'carton',
        columnName: 'REF_BIG',
        excelRow: 3,
        address: 'D3',
        kind: 'precision',
        value: '123456789012345680',
      },
    ]);

    // Dipilih sebagai SKU -> tetap terekstrak + peringatan precision.
    const asSku = extractArrivalRows(sheet, ['serial', 'ignore', 'carton', 'sku']);
    expect(asSku.rows).toHaveLength(2);
    expect(asSku.rows[0]?.sku).toBe('123456789012345680');
    expect(asSku.longNumberWarnings).toEqual([
      {
        role: 'sku',
        columnName: 'REF_BIG',
        excelRow: 2,
        address: 'D2',
        kind: 'precision',
        value: '123456789012345680',
      },
      {
        role: 'sku',
        columnName: 'REF_BIG',
        excelRow: 3,
        address: 'D3',
        kind: 'precision',
        value: '123456789012345680',
      },
    ]);
  });

  test('sel CSV/teks berbentuk notasi ilmiah utuh dipakai apa adanya dengan peringatan scientific-text (kecuali kolom Abaikan)', () => {
    const sheet: ParsedSheet = {
      sheetName: 'csv',
      header: ['MAC_ID', 'SKU_NO', 'CARTON_ID', 'NOTE_SCI'],
      rows: [['7.88112E+11', 'U-PoE', '1,24097E+11', '9.99E+15']],
      rowExcelNumbers: [2],
    };

    const result = extractArrivalRows(sheet, ['serial', 'sku', 'carton', 'ignore']);
    expect(result.rows).toEqual([{ serial: '7.88112E+11', sku: 'U-PoE', cartonId: '1,24097E+11' }]);
    expect(result.longNumberWarnings).toEqual([
      {
        role: 'serial',
        columnName: 'MAC_ID',
        excelRow: 2,
        address: 'A2',
        kind: 'scientific-text',
        value: '7.88112E+11',
      },
      {
        role: 'carton',
        columnName: 'CARTON_ID',
        excelRow: 2,
        address: 'C2',
        kind: 'scientific-text',
        value: '1,24097E+11',
      },
    ]);
  });

  test('MAC heksadesimal berhuruf E (tanpa +/-) tidak memicu peringatan dan dipakai apa adanya; pecahan bertampilan ilmiah & format skala memicu peringatan', () => {
    const sheet: ParsedSheet = {
      sheetName: 'Sheet1',
      header: ['MAC_ID', 'SKU_NO', 'CARTON_ID', 'SERIAL_2'],
      rows: [
        ['18E829041235', '12E34', '687251E01234', '7881122E3445'],
        ['1E0042', '2026E001', 'CTN-1', ''],
        ['1.24097E+11', '124,097,125', '124,097,125', ''],
      ],
      rowExcelNumbers: [2, 3, 4],
      numericMeta: [
        undefined,
        undefined,
        [
          { v: 124097124897.00002, w: '1.24097E+11', z: 'General' },
          { v: 124097124897, w: '124,097,125', z: '#,##0,' },
          { v: 124097124897, w: '124,097,125', z: '#,##0,' },
          undefined,
        ],
      ],
    };

    const result = extractArrivalRows(sheet, ['serial', 'sku', 'carton', 'serial2']);
    expect(result.rows[0]).toEqual({
      serial: '18E829041235',
      serial2: '7881122E3445',
      sku: '12E34',
      cartonId: '687251E01234',
    });
    expect(result.rows[1]).toEqual({
      serial: '1E0042',
      sku: '2026E001',
      cartonId: 'CTN-1',
    });
    // Baris 4: pecahan bertampilan ilmiah -> scientific-text; format skala di Carton -> precision (SKU tidak).
    expect(result.longNumberWarnings).toEqual([
      {
        role: 'serial',
        columnName: 'MAC_ID',
        excelRow: 4,
        address: 'A4',
        kind: 'scientific-text',
        value: '1.24097E+11',
      },
      {
        role: 'carton',
        columnName: 'CARTON_ID',
        excelRow: 4,
        address: 'C4',
        kind: 'precision',
        value: '124,097,125',
      },
    ]);
  });

  test('alur end-to-end CSV (readSheet -> extractArrivalRows) memicu peringatan untuk notasi ilmiah dan membiarkan MAC berhuruf E', async () => {
    const csv = [
      'MAC_ID,SKU_NO,CARTON_ID,NOTE',
      '7.88112E+11,U-PoE-EU,"1,24097E+11",9.99E+15',
      '18E829041235,U-PoE-EU,687251E01234,ok',
      '7881122E3445,12E34,2026E001,1E0042',
      '1.24097E+11,U-PoE+-EU,CTN-4,ignored',
    ].join('\n');
    const file = new File([csv], 'kedatangan.csv', { type: 'text/csv' });

    const parsed = await readSheet(file);
    const extracted = extractArrivalRows(parsed, ['serial', 'sku', 'carton', 'ignore']);

    expect(extracted.rows).toEqual([
      { serial: '7.88112E+11', sku: 'U-PoE', cartonId: '1,24097E+11' },
      { serial: '18E829041235', sku: 'U-PoE', cartonId: '687251E01234' },
      { serial: '7881122E3445', sku: '12E34', cartonId: '2026E001' },
      { serial: '1.24097E+11', sku: 'U-PoE+', cartonId: 'CTN-4' },
    ]);
    expect(extracted.longNumberWarnings).toEqual([
      {
        role: 'serial',
        columnName: 'MAC_ID',
        excelRow: 2,
        address: 'A2',
        kind: 'scientific-text',
        value: '7.88112E+11',
      },
      {
        role: 'carton',
        columnName: 'CARTON_ID',
        excelRow: 2,
        address: 'C2',
        kind: 'scientific-text',
        value: '1,24097E+11',
      },
      {
        role: 'serial',
        columnName: 'MAC_ID',
        excelRow: 5,
        address: 'A5',
        kind: 'scientific-text',
        value: '1.24097E+11',
      },
    ]);
  });

  test('pickLongNumberExamples memilih 3 contoh round-robin per kolom dan describeLongNumberWarnings membedakan precision vs scientific-text vs campuran', () => {
    const warnings = [
      {
        role: 'serial' as const,
        columnName: 'MAC_ID',
        excelRow: 2,
        address: 'A2',
        kind: 'precision' as const,
        value: '123456789012345680',
      },
      {
        role: 'serial' as const,
        columnName: 'MAC_ID',
        excelRow: 3,
        address: 'A3',
        kind: 'precision' as const,
        value: '123456789012345681',
      },
      {
        role: 'serial' as const,
        columnName: 'MAC_ID',
        excelRow: 4,
        address: 'A4',
        kind: 'precision' as const,
        value: '123456789012345682',
      },
      {
        role: 'carton' as const,
        columnName: 'CARTON_ID',
        excelRow: 2,
        address: 'C2',
        kind: 'scientific-text' as const,
        value: '7.88112E+11',
      },
    ];

    expect(pickLongNumberExamples(warnings, 3).map((w) => w.address)).toEqual(['A2', 'C2', 'A3']);

    const onlyPrecision = describeLongNumberWarnings(warnings.slice(0, 2), 'entry');
    expect(onlyPrecision?.title).toBe('Periksa nilai angka panjang');
    expect(onlyPrecision?.description).toContain('presisinya mungkin sudah berubah');
    expect(onlyPrecision?.description).not.toContain('di Excel');

    const onlySci = describeLongNumberWarnings(warnings.slice(3, 4), 'entry');
    expect(onlySci?.title).toBe('Periksa nilai notasi ilmiah');
    expect(onlySci?.description).toContain('notasi ilmiah');
    expect(onlySci?.description).toContain('digit aslinya mungkin sudah hilang');

    const mixed = describeLongNumberWarnings(warnings, 'entry');
    expect(mixed?.title).toBe('Periksa nilai angka panjang dan notasi ilmiah');
    expect(mixed?.description).toContain('Ada 4 sel');
    expect(mixed?.description).toContain('MAC_ID, CARTON_ID');
    expect(mixed?.description).toContain('A2: 123456789012345680');
    expect(mixed?.description).toContain('C2: 7.88112E+11');
    expect(mixed?.description).toContain('dan 1 sel lain');
  });

  test('penghapusan desimal nol hanya berlaku untuk Serial/Serial 2/Carton: SKU "5.0" tetap "5.0", Serial "788123456780.00" menjadi "788123456780"', () => {
    const sheet: ParsedSheet = {
      sheetName: 'Sheet1',
      header: ['MAC_ID', 'SKU_NO', 'CARTON_ID'],
      rows: [
        ['788123456780.00', '5.0', '788,123,456,789.00'],
        ['SN-002', '124097124897', 'CTN-2'],
      ],
      rowExcelNumbers: [2, 3],
      numericMeta: [
        [
          { v: 788123456780, w: '788123456780.00', z: '0.00' },
          { v: 5, w: '5.0', z: '0.0' },
          { v: 788123456789, w: '788,123,456,789.00', z: '#,##0.00' },
        ],
        [undefined, { v: 124097124897, w: '1,24097E+11', z: 'General' }, undefined],
      ],
    };

    const result = extractArrivalRows(sheet, ['serial', 'sku', 'carton']);
    expect(result.rows).toEqual([
      { serial: '788123456780', sku: '5.0', cartonId: '788123456789' },
      { serial: 'SN-002', sku: '124097124897', cartonId: 'CTN-2' },
    ]);
    expect(result.longNumberWarnings).toEqual([]);
  });
});

describe('extractArrivalRows: baris bermasalah, carton opsional, unit per carton', () => {
  const sheet: ParsedSheet = {
    sheetName: 's',
    header: ['MAC', 'SKU', 'CARTON'],
    rows: [
      ['AA0000000001', 'U-A', 'C1'],
      ['AA0000000001', 'U-A', 'C1'],
      ['', 'U-A', 'C1'],
      ['AA0000000002', '', 'C1'],
      ['AA0000000003', 'U-A', 'C2'],
      ['AA0000000004', 'U-B', 'C2'],
    ],
    rowExcelNumbers: [2, 3, 4, 5, 6, 7],
  };

  test('menyimpan alasan dan nomor baris Excel, serial ganda menunjuk baris pertama', () => {
    const out = extractArrivalRows(sheet, ['serial', 'sku', 'carton']);
    expect(out.duplicateCount).toBe(1);
    expect(out.invalidCount).toBe(2);
    expect(out.problems).toEqual([
      {
        kind: 'duplicate',
        excelRow: 3,
        value: 'AA0000000001',
        reason: 'Serial ganda, sudah ada di baris 2',
      },
      { kind: 'invalid', excelRow: 4, value: '', reason: 'Serial kosong' },
      { kind: 'invalid', excelRow: 5, value: '', reason: 'SKU kosong' },
    ]);
  });

  test('menghitung unit per carton per SKU; tanpa kolom carton tetap mengekstrak', () => {
    const out = extractArrivalRows(sheet, ['serial', 'sku', 'carton']);
    const ua = out.cartonUnits.find((entry) => entry.sku === 'U-A');
    // C2 campuran (U-A + U-B) diabaikan; hanya C1 yang dihitung.
    expect(ua?.units).toEqual([1]);
    const noCarton = extractArrivalRows(sheet, ['serial', 'sku', 'ignore']);
    expect(noCarton.rows).toHaveLength(3);
    expect(noCarton.rows.every((row) => row.cartonId === '')).toBe(true);
    expect(noCarton.cartonUnits).toEqual([]);
  });

  test('carton campuran tipe diabaikan dari perhitungan unit per carton', () => {
    const mixed: ParsedSheet = {
      sheetName: 's',
      header: ['MAC', 'SKU', 'CARTON'],
      rows: [
        ['AA0000000001', 'U-A', 'C1'],
        ['AA0000000002', 'U-B', 'C1'],
        ['AA0000000003', 'U-A', 'C2'],
        ['AA0000000004', 'U-A', 'C2'],
      ],
      rowExcelNumbers: [2, 3, 4, 5],
    };
    const out = extractArrivalRows(mixed, ['serial', 'sku', 'carton']);
    const ua = out.cartonUnits.find((entry) => entry.sku === 'U-A');
    const ub = out.cartonUnits.find((entry) => entry.sku === 'U-B');
    expect(ua?.units).toEqual([2]);
    expect(ub?.units).toEqual([]);
  });

  test('boxSizeStat: nilai dominan, seri ke nilai lebih besar, abaikan di luar 1..1000', () => {
    expect(boxSizeStat([])).toBeNull();
    expect(boxSizeStat([20, 20, 10])).toEqual({
      dominant: 20,
      candidates: [
        { value: 20, cartons: 2 },
        { value: 10, cartons: 1 },
      ],
    });
    expect(boxSizeStat([10, 20])?.dominant).toBe(20);
    expect(boxSizeStat([5000])).toBeNull();
  });
});
