import { normalizeSerial, SERIAL_LIMITS, serialProblem } from '@shared/serials';
import { stripControlChars } from '@shared/text';
import type { LongNumberWarning } from '@/modules/arrival/lib/column-guess';
import {
  columnIndexToLetters,
  isScientificNotationText,
  type ParsedSheet,
  resolveNumericMeta,
  sheetCellLocation,
} from '@/modules/arrival/lib/read-sheet';
import { rowKeyOf } from './sheet-edits';

/** `monthly` = satu berkas satu bulan, tab = tanggal; `yearly` = satu berkas satu tahun, tab = bulan. */
export type SheetPattern = 'monthly' | 'yearly' | 'single';

export interface DateParts {
  day?: number;
  month?: number;
  year?: number;
}

export type SheetRole = 'serial' | 'serial2' | 'type' | 'sample' | 'note' | 'date' | 'ignore';

export const SHEET_ROLE_OPTIONS: { value: SheetRole; label: string }[] = [
  { value: 'serial', label: 'Serial Number' },
  { value: 'serial2', label: 'Serial Number 2' },
  { value: 'type', label: 'Tipe' },
  { value: 'sample', label: 'Sample' },
  { value: 'note', label: 'Catatan' },
  { value: 'date', label: 'Tanggal uji' },
  { value: 'ignore', label: 'Abaikan' },
];

const MONTH_WORDS: Record<string, number> = {
  januari: 1,
  january: 1,
  jan: 1,
  februari: 2,
  pebruari: 2,
  february: 2,
  feb: 2,
  peb: 2,
  maret: 3,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  june: 6,
  jun: 6,
  juli: 7,
  july: 7,
  jul: 7,
  agustus: 8,
  august: 8,
  agu: 8,
  ags: 8,
  agt: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  oktober: 10,
  october: 10,
  okt: 10,
  oct: 10,
  november: 11,
  nopember: 11,
  nov: 11,
  nop: 11,
  desember: 12,
  december: 12,
  des: 12,
  dec: 12,
};
const FILLER_WORDS = new Set(['tgl', 'tanggal', 'bulan', 'bln']);

type Token = { num: number; digits: number } | { month: number };

/** `null` = ada kata yang tak dikenal ("Sheet1", "Rekap"), jadi teks itu bukan tanggal. */
function tokensOf(text: string): Token[] | null {
  const tokens: Token[] = [];
  for (const part of text.toLowerCase().match(/\p{L}+|\d+/gu) ?? []) {
    if (/^\d+$/.test(part)) tokens.push({ num: Number(part), digits: part.length });
    else if (Object.hasOwn(MONTH_WORDS, part)) tokens.push({ month: MONTH_WORDS[part] as number });
    else if (!FILLER_WORDS.has(part)) return null;
  }
  return tokens;
}

function yearOf(token: Token): number | null {
  if (!('num' in token)) return null;
  if (token.digits === 2) return 2000 + token.num;
  return token.digits === 4 && token.num >= 2000 && token.num <= 2099 ? token.num : null;
}

function monthOf(token: Token): number | null {
  if ('month' in token) return token.month;
  return token.num >= 1 && token.num <= 12 ? token.num : null;
}

function dayOf(token: Token): number | null {
  return 'num' in token && token.digits <= 2 && token.num >= 1 && token.num <= 31
    ? token.num
    : null;
}

/** Tanggal lengkap atau tanggal+bulan(+tahun) dengan urutan Indonesia (hari dulu); `yyyy-mm-dd` juga diterima. */
export function parseDateText(text: string): DateParts | null {
  const tokens = tokensOf(text);
  if (!tokens || tokens.length === 0 || tokens.length > 3) return null;
  const [a, b, c] = tokens as [Token, Token?, Token?];
  if (c && 'num' in a && a.digits === 4) {
    const year = yearOf(a);
    const month = b ? monthOf(b) : null;
    const day = dayOf(c);
    return year && month && day ? { day, month, year } : null;
  }
  const day = dayOf(a);
  if (day === null) return null;
  if (!b) return { day };
  const month = monthOf(b);
  if (month === null) return null;
  if (!c) return { day, month };
  const year = yearOf(c);
  return year ? { day, month, year } : null;
}

/** Nama tab menurut pola: bulanan = tanggal ("1", "1 Jan", "01-01-2026"), tahunan = bulan ("Jan", "01-2026"). */
export function parseTabName(name: string, pattern: SheetPattern): DateParts | null {
  if (pattern === 'monthly') return parseDateText(name);
  if (pattern !== 'yearly') return null;
  const tokens = tokensOf(name);
  if (!tokens || tokens.length === 0 || tokens.length > 2) return null;
  const [a, b] = tokens as [Token, Token?];
  const month = monthOf(a);
  if (month === null) return null;
  if (!b) return { month };
  const year = yearOf(b);
  return year ? { month, year } : null;
}

/** Tebakan bulan dan tahun dari nama berkas ("QC Januari 2026.xlsx", "2026-01.xlsx"). */
export function guessPeriodFromFileName(fileName: string): DateParts {
  const words: string[] =
    fileName
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/, '')
      .match(/\p{L}+|\d+/gu) ?? [];
  const yearWord = words.find((word) => /^20\d\d$/.test(word));
  const named = words.find((word) => Object.hasOwn(MONTH_WORDS, word));
  let month = named === undefined ? undefined : MONTH_WORDS[named];
  if (month === undefined && yearWord !== undefined) {
    const at = words.indexOf(yearWord);
    const beside = [words[at + 1], words[at - 1]].find((word) =>
      /^(0?[1-9]|1[0-2])$/.test(word ?? ''),
    );
    if (beside !== undefined) month = Number(beside);
  }
  return {
    ...(month === undefined ? {} : { month }),
    ...(yearWord === undefined ? {} : { year: Number(yearWord) }),
  };
}

/** `YYYY-MM-DD` bila tanggalnya ada di kalender (31 Februari ditolak), selain itu `null`. */
export function isoDateOf(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  const real =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? date.toISOString().slice(0, 10) : null;
}

/** Nomor seri tanggal Excel (sistem 1900, atau 1904 pada berkas buatan Mac lama). */
function fromExcelSerial(value: number, date1904: boolean): DateParts {
  const date = new Date(
    Date.UTC(1899, 11, 30) + (Math.floor(value) + (date1904 ? 1462 : 0)) * 86_400_000,
  );
  return { day: date.getUTCDate(), month: date.getUTCMonth() + 1, year: date.getUTCFullYear() };
}

/** Format angka Excel tanpa teks literal dan tanda kurung, agar hurufnya bisa dibaca sebagai kode. */
export const bareFormat = (z: unknown) =>
  typeof z === 'string' ? z.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '') : '';

/** Sel tanggal: angka Excel dibaca dari nilai mentahnya (bukan teks tampilan yang bergantung format lokal). */
export function cellDate(
  sheet: ParsedSheet,
  row: number,
  col: number,
  date1904: boolean,
): DateParts | null {
  const meta = sheet.numericMeta?.[row]?.[col];
  const text = sheet.rows[row]?.[col] ?? '';
  if (!meta) return parseDateText(text);
  const format = bareFormat(meta.z);
  // 36526..73051 = 1 Januari 2000 sampai 31 Desember 2099.
  if (/[yd]/i.test(format) || (meta.v >= 36_526 && meta.v <= 73_051)) {
    return fromExcelSerial(meta.v, date1904);
  }
  return Number.isInteger(meta.v) && meta.v >= 1 && meta.v <= 31 ? { day: meta.v } : null;
}

/** Judul kolom yang dipakai menyamakan kolom antar tab (tiap tab boleh berurutan berbeda). */
export function headerNamesOf(sheet: ParsedSheet): string[] {
  const seen = new Set<string>();
  return sheet.header.map((raw, index) => {
    const letters = columnIndexToLetters((sheet.colStart ?? 0) + index);
    const title = raw.trim() || `Kolom ${letters}`;
    // Judul kembar harus tetap bisa dipetakan sendiri-sendiri.
    const name = seen.has(title) ? `${title} (${letters})` : title;
    seen.add(name);
    return name;
  });
}

export function guessRole(header: string): SheetRole {
  const name = header.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^(serial|serialnumber|sn|mac|macaddress|nomorseri|noseri|noserial|nosn)2$/.test(name)) {
    return 'serial2';
  }
  if (/serial|^sn$|^nosn$|mac|nomorseri|noseri/.test(name)) return 'serial';
  if (/tipe|type|model|sku/.test(name)) return 'type';
  if (/sample|sampel/.test(name)) return 'sample';
  if (/catatan|keterangan|note/.test(name)) return 'note';
  if (/tanggal|tgl|date/.test(name)) return 'date';
  return 'ignore';
}

/** Peran kolom semua tab: tebakan dari judul, ditimpa pilihan pengguna; tebakan ganda dalam satu tab diabaikan. */
export function rolesOf(
  headers: readonly string[],
  chosen: Readonly<Record<string, SheetRole>>,
): SheetRole[] {
  const used = new Set<SheetRole>(
    headers.flatMap((header) => (chosen[header] ? [chosen[header]] : [])),
  );
  return headers.map((header) => {
    const picked = chosen[header];
    if (picked) return picked;
    const guess = guessRole(header);
    if (guess === 'ignore' || used.has(guess)) return 'ignore';
    used.add(guess);
    return guess;
  });
}

export interface SheetTabInput {
  sheet: ParsedSheet;
  /** Tanggal (bulanan), bulan (tahunan), atau hari untuk baris tanpa kolom tanggal (tahunan). */
  date: DateParts;
}

export interface SheetPeriod {
  pattern: SheetPattern;
  month: number;
  year: number;
  /** Pola `single`: tanggal untuk semua baris bila tak ada kolom tanggal. */
  date: string;
}

export interface SheetRow {
  /** Tab + nomor baris Excel; kunci keputusan di halaman. */
  key: string;
  /** SN 1 dan SN 2 ternormalisasi; `''` = kosong. Nomor mana yang dipakai ditentukan `resolveUnit`. */
  first: string;
  second: string;
  firstMac: boolean;
  secondMac?: boolean;
  /** SN 2 tidak bisa dipakai (presisi atau dua nomor dalam satu sel), bila Tipenya memakai dua nomor. */
  secondBad?: boolean;
  /** Teks kolom Tipe apa adanya; kosong = pakai Item bawaan. */
  type: string;
  /** Tiada = berkas tak punya kolom Sample (ikut isian Default). */
  sample?: boolean;
  note: string;
  testDate: string;
  tab: string;
  excelRow: number;
}

export type ProblemKind =
  | 'scientific'
  | 'precision'
  | 'two_numbers'
  | 'bad_serial'
  | 'bad_date'
  | 'long_note'
  | 'duplicate';

export interface SheetProblem {
  key: string;
  column: 'serial' | 'serial2' | 'date' | 'note';
  kind: ProblemKind;
  tab: string;
  excelRow: number;
  value: string;
  reason: string;
}

export interface SheetExtract {
  rows: SheetRow[];
  problems: SheetProblem[];
  warnings: LongNumberWarning[];
  perTab: { name: string; count: number }[];
  /** `rowKey` baris tanpa SN 1 dan SN 2. */
  blank: string[];
  /** Pesan pemetaan kolom; bila terisi, `rows` kosong. */
  mappingError: string | null;
}

/** SN 2 yang berarti "tidak ada". */
export const secondSerialText = (raw: string): string =>
  raw.trim() === '-' || raw.trim().toUpperCase() === 'N/A' ? '' : raw;

export const SERIAL_REASONS = {
  empty: 'Serial Number kosong',
  too_long: 'Serial Number terlalu panjang',
  control_chars: 'Serial Number memuat karakter kontrol',
} as const;

const TWO_NUMBERS = /[/;\r\n]/;
const MAC_WRITTEN = /^(?:(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}|(?:[0-9a-f]{4}\.){2}[0-9a-f]{4})$/i;
/** MAC: 12 heksadesimal ber-huruf A-F, atau ditulis dengan pemisah MAC. 12 angka polos bukan MAC. */
const looksMac = (raw: string) =>
  MAC_WRITTEN.test(raw) || (/^[0-9a-f]{12}$/i.test(raw) && /[a-f]/i.test(raw));

const SAMPLE_WORDS = /^(y|ya|yes|true|1|x|v|✓|sample|sampel)$/i;

function testDateOf(
  period: SheetPeriod,
  tab: DateParts,
  cell: DateParts | null,
  hasDateColumn: boolean,
  cellText: string,
): { date: string } | { reason: string } {
  const invalid = { reason: 'Tanggal tidak sah' };
  const contradicts = (month: number | undefined) =>
    (cell?.month !== undefined && cell.month !== month) ||
    (cell?.year !== undefined && cell.year !== period.year);
  const mismatch = { reason: `Tanggal "${cellText}" tidak cocok dengan bulan atau tahun berkas` };
  if (period.pattern === 'monthly') {
    // Tab menentukan tanggal; kolom tanggal hanya dipakai untuk memergoki berkas yang salah bulan.
    if (contradicts(period.month)) return mismatch;
    const date = tab.day ? isoDateOf(period.year, period.month, tab.day) : null;
    return date ? { date } : invalid;
  }
  if (period.pattern === 'yearly') {
    if (cell?.day) {
      if (contradicts(tab.month)) return mismatch;
      const date = tab.month ? isoDateOf(period.year, tab.month, cell.day) : null;
      return date ? { date } : invalid;
    }
    if (cellText !== '') return { reason: `Tanggal "${cellText}" tidak terbaca` };
    if (!tab.day || !tab.month) return { reason: 'Tanggal kosong; pilih hari untuk tab ini' };
    const date = isoDateOf(period.year, tab.month, tab.day);
    return date ? { date } : invalid;
  }
  if (!hasDateColumn)
    return period.date ? { date: period.date } : { reason: 'Tanggal belum dipilih' };
  const year = cell?.year ?? period.year;
  const date = cell?.day && cell.month ? isoDateOf(year, cell.month, cell.day) : null;
  if (date) return { date };
  return { reason: cellText === '' ? 'Tanggal kosong' : `Tanggal "${cellText}" tidak terbaca` };
}

/**
 * Baris draft dari tab yang dipilih. Baris bermasalah tidak dibawa dan dilaporkan beserta tab dan nomor barisnya;
 * serial ganda diperiksa lintas tab.
 */
export function extractSheetRows(input: {
  tabs: readonly SheetTabInput[];
  roles: Readonly<Record<string, SheetRole>>;
  period: SheetPeriod;
  date1904: boolean;
  today: string;
  /** `rowKey` yang diabaikan pengguna. */
  ignored?: ReadonlySet<string>;
  /** `rowKey` yang dua nomor dalam satu selnya dipakai apa adanya. */
  asIs?: ReadonlySet<string>;
}): SheetExtract {
  const out: SheetExtract = {
    rows: [],
    problems: [],
    warnings: [],
    perTab: [],
    blank: [],
    mappingError: null,
  };
  const firstSeen = new Map<string, string>();
  for (const { sheet, date } of input.tabs) {
    const tab = sheet.sheetName;
    const headers = headerNamesOf(sheet);
    const roles = rolesOf(headers, input.roles);
    const columnOf = (role: SheetRole) => roles.indexOf(role);
    const twice = SHEET_ROLE_OPTIONS.find(
      (option) =>
        option.value !== 'ignore' &&
        roles.indexOf(option.value) !== roles.lastIndexOf(option.value),
    );
    if (twice)
      out.mappingError = `Tab "${tab}": kolom ${twice.label} hanya boleh dipilih satu kali.`;
    else if (columnOf('serial') < 0) {
      out.mappingError = `Tab "${tab}": pilih kolom Serial Number lebih dulu.`;
    }
    if (out.mappingError !== null) return { ...out, rows: [], perTab: [] };

    let count = 0;
    for (let index = 0; index < sheet.rows.length; index++) {
      const excelRow = sheet.rowExcelNumbers?.[index] ?? index + 2;
      const key = rowKeyOf(tab, excelRow);
      const problem = (
        column: SheetProblem['column'],
        kind: ProblemKind,
        value: string,
        reason: string,
      ) => {
        out.problems.push({ key, tab, excelRow, column, kind, value, reason });
      };
      const textOf = (role: SheetRole) => {
        const col = columnOf(role);
        return col < 0 ? '' : (sheet.rows[index]?.[col] ?? '').trim();
      };
      const serialCell = (role: 'serial' | 'serial2') => {
        const col = columnOf(role);
        if (col < 0) return { text: '', scientific: false, precision: false };
        const meta = sheet.numericMeta?.[index]?.[col];
        const resolved = meta
          ? resolveNumericMeta(meta, { stripTrailingZeroDecimals: true })
          : { text: textOf(role), precisionRisk: false };
        const scientific = isScientificNotationText(resolved.text);
        if (scientific || resolved.precisionRisk) {
          out.warnings.push({
            role,
            columnName: `${tab} / ${headers[col]}`,
            excelRow,
            address: sheetCellLocation(sheet, index, col).address,
            kind: scientific ? 'scientific-text' : 'precision',
            value: resolved.text,
          });
        }
        const text = secondSerialText(resolved.text).trim();
        return { text, scientific, precision: resolved.precisionRisk };
      };

      const one = serialCell('serial');
      const two = serialCell('serial2');
      // Baris pemisah atau total (tanpa serial sama sekali) bukan data.
      if (one.text === '' && two.text === '') {
        out.blank.push(key);
        continue;
      }
      if (input.ignored?.has(key)) continue;
      const main = one.text === '' ? two : one;
      const mainColumn = one.text === '' ? 'serial2' : 'serial';
      const usable = (text: string) =>
        !TWO_NUMBERS.test(text) || (!/[\r\n]/.test(text) && input.asIs?.has(key) === true);
      if (!usable(main.text)) {
        problem(mainColumn, 'two_numbers', main.text, 'Dua nomor dalam satu sel');
        continue;
      }
      if (main.scientific) {
        problem(mainColumn, 'scientific', main.text, 'Angka tersimpan dalam notasi ilmiah');
        continue;
      }
      if (main.precision) {
        problem(mainColumn, 'precision', main.text, 'Angka lebih dari 15 digit, periksa nomornya');
        continue;
      }
      const first = normalizeSerial(one.text);
      const second = normalizeSerial(two.text);
      const primary = first || second;
      const bad = serialProblem(primary);
      if (bad) {
        problem(mainColumn, 'bad_serial', main.text, SERIAL_REASONS[bad]);
        continue;
      }
      const note = stripControlChars(textOf('note'));
      if ([...note].length > SERIAL_LIMITS.noteMax) {
        problem(
          'note',
          'long_note',
          primary,
          `Catatan lebih dari ${SERIAL_LIMITS.noteMax} karakter`,
        );
        continue;
      }
      const dateColumn = columnOf('date');
      const cell = dateColumn < 0 ? null : cellDate(sheet, index, dateColumn, input.date1904);
      const resolved = testDateOf(input.period, date, cell, dateColumn >= 0, textOf('date'));
      if ('reason' in resolved) {
        problem('date', 'bad_date', primary, resolved.reason);
        continue;
      }
      if (resolved.date > input.today) {
        problem('date', 'bad_date', primary, `Tanggal uji ${resolved.date} di masa depan`);
        continue;
      }
      // Serial yang sama bertanggal beda tetap dibawa (riwayat); ganda hanya bila tanggalnya juga sama.
      const seen = firstSeen.get(`${primary}|${resolved.date}`);
      if (seen !== undefined) {
        problem(mainColumn, 'duplicate', primary, `Ganda, sudah ada di ${seen}`);
        continue;
      }
      firstSeen.set(`${primary}|${resolved.date}`, `tab "${tab}" baris ${excelRow}`);
      out.rows.push({
        key,
        first,
        second,
        firstMac: looksMac(one.text),
        secondMac: looksMac(two.text),
        ...(two.precision || !usable(two.text) ? { secondBad: true } : {}),
        type: textOf('type'),
        ...(columnOf('sample') < 0 ? {} : { sample: SAMPLE_WORDS.test(textOf('sample')) }),
        note,
        testDate: resolved.date,
        tab,
        excelRow,
      });
      count++;
    }
    out.perTab.push({ name: tab, count });
  }
  return out;
}

/**
 * Pola yang paling mungkin: nama tab berupa nama bulan = per tahun; tanggal ("Tgl 1", "1 Jan", angka > 12) = per bulan;
 * angka 1-12 saja ambigu dan diputuskan dari nama berkas.
 */
export function guessPattern(tabNames: readonly string[], fileName: string): SheetPattern {
  const some = (test: (name: string, words: string[]) => boolean) =>
    tabNames.some((name) => test(name, name.toLowerCase().match(/\p{L}+/gu) ?? []));
  const monthWord = (words: string[]) => words.some((word) => Object.hasOwn(MONTH_WORDS, word));
  if (some((name, words) => monthWord(words) && parseTabName(name, 'yearly') !== null)) {
    return 'yearly';
  }
  if (some((_, words) => words.includes('bulan') || words.includes('bln'))) return 'yearly';
  if (some((_, words) => words.includes('tgl') || words.includes('tanggal'))) return 'monthly';
  // Tahun 2 digit tak dipakai sebagai penanda: "1-12" bisa berarti tanggal maupun bulan.
  const hasYear = (name: string) => /(?<!\d)20\d\d(?!\d)/.test(name);
  const dated = (name: string) =>
    (/\p{L}/u.test(name) || hasYear(name)) && parseTabName(name, 'monthly')?.month !== undefined;
  if (some(dated)) return 'monthly';
  if (some((name) => hasYear(name) && parseTabName(name, 'yearly') !== null)) return 'yearly';
  const days = tabNames.flatMap((name) => {
    const day = parseTabName(name, 'monthly')?.day;
    return day === undefined ? [] : [day];
  });
  if (days.some((day) => day > 12)) return 'monthly';
  const period = guessPeriodFromFileName(fileName);
  if (days.length > 0 && period.month !== undefined) return 'monthly';
  if (days.length > 0 && period.year !== undefined) return 'yearly';
  return 'single';
}
