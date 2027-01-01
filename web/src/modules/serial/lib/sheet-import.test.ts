import { describe, expect, test } from 'vitest';
import type { ParsedSheet } from '@/modules/arrival/lib/read-sheet';
import {
  extractSheetRows,
  guessPattern,
  guessPeriodFromFileName,
  headerNamesOf,
  isoDateOf,
  parseDateText,
  parseTabName,
  type SheetPeriod,
} from './sheet-import';

const sheet = (name: string, header: string[], rows: string[][]): ParsedSheet => ({
  sheetName: name,
  header,
  rows,
});
const period = (over: Partial<SheetPeriod> = {}): SheetPeriod => ({
  pattern: 'monthly',
  month: 2,
  year: 2024,
  date: '2024-02-01',
  ...over,
});
const run = (
  tabs: { sheet: ParsedSheet; date: { day?: number; month?: number } }[],
  over: Partial<SheetPeriod> = {},
) =>
  extractSheetRows({ tabs, roles: {}, period: period(over), date1904: false, today: '2026-12-25' });

test('nama tab: tanggal (bulanan) dan bulan (tahunan) dalam beberapa bentuk', () => {
  for (const name of ['1', '01', 'Tgl 1'])
    expect(parseTabName(name, 'monthly')).toEqual({ day: 1 });
  expect(parseTabName('1 Jan', 'monthly')).toEqual({ day: 1, month: 1 });
  for (const name of ['01-01-2026', '1/1/26', '2026-01-01', '1 Januari 2026']) {
    expect(parseTabName(name, 'monthly')).toEqual({ day: 1, month: 1, year: 2026 });
  }
  expect(parseTabName('Agustus', 'yearly')).toEqual({ month: 8 });
  expect(parseTabName('Des 2026', 'yearly')).toEqual({ month: 12, year: 2026 });
  expect(parseTabName('03', 'yearly')).toEqual({ month: 3 });
  for (const name of ['Sheet1', 'Rekap', '32', ''])
    expect(parseTabName(name, 'monthly')).toBeNull();
  expect(parseTabName('13', 'yearly')).toBeNull();
  expect(parseDateText('halo 1')).toBeNull();
});

test('tanggal tidak sah ditolak; kabisat diterima', () => {
  expect(isoDateOf(2024, 2, 29)).toBe('2024-02-29');
  expect(isoDateOf(2026, 2, 29)).toBeNull();
  expect(isoDateOf(2026, 2, 31)).toBeNull();
});

test('bulan/tahun dari nama berkas dan pola dari nama tab', () => {
  expect(guessPeriodFromFileName('QC Januari 2026.xlsx')).toEqual({ month: 1, year: 2026 });
  expect(guessPeriodFromFileName('2026-03.xlsx')).toEqual({ month: 3, year: 2026 });
  expect(guessPeriodFromFileName('data qc.xlsx')).toEqual({});
  expect(guessPattern(['Januari', 'Februari'], 'x.xlsx')).toBe('yearly');
  expect(guessPattern(['1', '15'], 'x.xlsx')).toBe('monthly');
  expect(guessPattern(['1', '2'], 'QC 2026.xlsx')).toBe('yearly');
  expect(guessPattern(['1', '2'], 'QC Mei 2026.xlsx')).toBe('monthly');
  expect(guessPattern(['Sheet1'], 'data.xlsx')).toBe('single');
  expect(guessPattern(['Tgl 1', 'Tgl 2'], 'data.xlsx')).toBe('monthly');
  expect(guessPattern(['1 Jan', '2 Jan'], 'data.xlsx')).toBe('monthly');
  expect(guessPattern(['Bulan 1', 'Bulan 2'], 'data.xlsx')).toBe('yearly');
  expect(guessPattern(['Jan 2026'], 'data.xlsx')).toBe('yearly');
  for (const file of ['data.xlsx', 'QC 2026.xlsx']) {
    expect(guessPattern(['01-01-2026', '02-01-2026'], file)).toBe('monthly');
    expect(guessPattern(['01-2026', '02-2026'], file)).toBe('yearly');
  }
});

describe('extractSheetRows', () => {
  test('bulanan: tanggal dari tab, serial dinormalisasi, ganda setanggal dilaporkan (beda tanggal dibawa), tanggal tak ada dilaporkan', () => {
    const out = run([
      {
        sheet: sheet(
          '28',
          ['Serial Number', 'Tipe'],
          [
            ['aa:bb:cc:dd:ee:ff', 'C9200'],
            ['', ''],
            ['AA-BB-CC-DD-EE-FF', 'C9200'],
          ],
        ),
        date: { day: 28 },
      },
      { sheet: sheet('29', ['SN'], [['AABBCCDDEEFF'], ['sn2']]), date: { day: 29 } },
      { sheet: sheet('31', ['SN'], [['SN3']]), date: { day: 31 } },
    ]);
    expect(out.rows.map((row) => [row.serial, row.testDate, row.type])).toEqual([
      ['AABBCCDDEEFF', '2024-02-28', 'C9200'],
      ['AABBCCDDEEFF', '2024-02-29', ''],
      ['SN2', '2024-02-29', ''],
    ]);
    expect(out.rows[0]?.sample).toBeUndefined();
    expect(out.problems.map((problem) => problem.reason)).toEqual([
      'Ganda, sudah ada di tab "28" baris 2',
      'Tanggal tidak sah',
    ]);
    expect(out.perTab.map((tab) => tab.count)).toEqual([1, 2, 0]);
  });

  test('bulanan: kolom tanggal dari bulan atau tahun lain jadi masalah; hari saja mengikuti tab', () => {
    const rows = [
      ['SN1', '1/3/2024'],
      ['SN2', '1/2/2023'],
      ['SN3', '7'],
      ['SN4', 'besok'],
    ];
    const out = run([{ sheet: sheet('1', ['SN', 'Tanggal'], rows), date: { day: 1 } }]);
    expect(out.rows.map((row) => [row.serial, row.testDate])).toEqual([
      ['SN3', '2024-02-01'],
      ['SN4', '2024-02-01'],
    ]);
    expect(out.problems).toHaveLength(2);
    expect(out.problems[0]?.reason).toContain('tidak cocok');
  });

  test('judul kolom kembar tetap dapat dipilih sendiri-sendiri', () => {
    const tab = sheet('1', ['SN', 'SN'], [['a1', 'b1']]);
    expect(headerNamesOf(tab)).toEqual(['SN', 'SN (B)']);
    const out = extractSheetRows({
      tabs: [{ sheet: tab, date: { day: 1 } }],
      roles: { 'SN (B)': 'serial2' },
      period: period(),
      date1904: false,
      today: '2026-12-25',
    });
    expect(out.rows[0]).toMatchObject({ serial: 'A1', serial2: 'B1' });
  });

  test('tahunan: hari dari kolom tanggal, cadangan hari tab, bulan yang bertentangan jadi masalah', () => {
    const rows = [
      ['SN1', '5/3/2024'],
      ['SN2', ''],
      ['SN3', '5/4/2024'],
      ['SN4', 'besok'],
    ];
    const tab = sheet('Maret', ['Serial', 'Tanggal'], rows);
    const without = run([{ sheet: tab, date: { month: 3 } }], { pattern: 'yearly' });
    expect(without.rows.map((row) => row.testDate)).toEqual(['2024-03-05']);
    expect(without.problems).toHaveLength(3);
    const withDay = run([{ sheet: tab, date: { month: 3, day: 9 } }], { pattern: 'yearly' });
    expect(withDay.rows.map((row) => [row.serial, row.testDate])).toEqual([
      ['SN1', '2024-03-05'],
      ['SN2', '2024-03-09'],
    ]);
  });

  test('satu tanggal: kolom tanggal angka Excel dibaca dari nilai mentah; masa depan ditolak', () => {
    const tab: ParsedSheet = {
      ...sheet(
        'S',
        ['Serial', 'Tanggal', 'Sample', 'Catatan'],
        [
          ['SN1', '3/1/26', 'ya', 'lecet'],
          ['SN2', '31/12/2027', '', ''],
        ],
      ),
      numericMeta: [[undefined, { v: 46023, w: '1/1/26', z: 'm/d/yy' }]],
    };
    const out = run([{ sheet: tab, date: {} }], { pattern: 'single', year: 2026 });
    expect(out.rows).toEqual([
      expect.objectContaining({
        serial: 'SN1',
        testDate: '2026-01-01',
        sample: true,
        note: 'lecet',
      }),
    ]);
    expect(out.problems[0]?.reason).toContain('di masa depan');
  });

  test('tanpa kolom Serial atau kolom ganda = galat pemetaan', () => {
    expect(run([{ sheet: sheet('1', ['A'], [['x']]), date: { day: 1 } }]).mappingError).toContain(
      'pilih kolom Serial Number',
    );
    const out = extractSheetRows({
      tabs: [{ sheet: sheet('1', ['A', 'B'], [['x', 'y']]), date: { day: 1 } }],
      roles: { A: 'serial', B: 'serial' },
      period: period(),
      date1904: false,
      today: '2026-12-25',
    });
    expect(out.mappingError).toContain('hanya boleh dipilih satu kali');
  });

  test('angka panjang pada kolom serial diberi peringatan', () => {
    const tab: ParsedSheet = {
      ...sheet('1', ['Serial'], [['7.88112E+15']]),
      numericMeta: [[{ v: 7_881_120_000_000_000, w: '7.88112E+15', z: 'General' }]],
    };
    expect(run([{ sheet: tab, date: { day: 1 } }]).warnings).toHaveLength(1);
  });
});
