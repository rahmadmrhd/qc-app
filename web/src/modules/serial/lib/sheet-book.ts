/** Keadaan satu berkas impor bertab (per bulan/tahun/tanggal) di atas `extractSheetRows`. Murni. */

import {
  applyHeaderMode,
  type ParsedSheet,
  resolveSheetCellText,
} from '@/modules/arrival/lib/read-sheet';
import type { GridColumn, GridRow } from '../components/import-grid';
import { applyEdits, type CellEdits, rowKeyOf } from './sheet-edits';
import {
  bareFormat,
  cellDate,
  extractSheetRows,
  headerNamesOf,
  isoDateOf,
  parseTabName,
  rolesOf,
  type SheetPattern,
  type SheetProblem,
  type SheetRole,
} from './sheet-import';

export const SHEET_PATTERNS: { value: SheetPattern; label: string; description: string }[] = [
  {
    value: 'monthly',
    label: 'Satu berkas per bulan',
    description: 'Nama tab adalah tanggalnya (1, 2, 3, ...).',
  },
  {
    value: 'yearly',
    label: 'Satu berkas per tahun',
    description: 'Nama tab adalah bulannya (Januari, Februari, ...).',
  },
  {
    value: 'single',
    label: 'Satu tanggal atau kolom tanggal',
    description: 'Tanggal dipilih di sini atau dibaca dari kolom tanggal.',
  },
];

export const MONTH_OPTIONS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
].map((label, index) => ({ value: String(index + 1), label }));

export interface SheetBook {
  name: string;
  tabs: ParsedSheet[];
  date1904: boolean;
}

export interface BookSettings {
  hasHeader: boolean;
  pattern: SheetPattern;
  month: string;
  year: string;
  /** Pola `single`: tanggal untuk baris tanpa kolom tanggal. */
  date: string;
  tabDays: Record<string, string>;
  tabMonths: Record<string, string>;
  /** Tab yang dicentang/dilepas pengguna (selain itu bawaan). */
  toggled: Record<string, boolean>;
}

const dayNumber = (text: string) => {
  const value = Number(text);
  return Number.isInteger(value) && value >= 1 && value <= 31 ? value : undefined;
};

const yearNumberOf = (year: string) => (/^20\d\d$/.test(year) ? Number(year) : 0);

export function tabsOf(book: SheetBook, settings: BookSettings, edits: CellEdits = {}) {
  const { pattern, hasHeader } = settings;
  const month = Number(settings.month) || 0;
  const year = yearNumberOf(settings.year);
  return book.tabs.map((raw, index) => {
    const name = raw.sheetName;
    const parsed = parseTabName(name, pattern);
    const day = settings.tabDays[name] ?? (pattern === 'monthly' ? String(parsed?.day ?? '') : '');
    const tabMonth = settings.tabMonths[name] ?? String(parsed?.month ?? '');
    const ready =
      pattern === 'single' ||
      (pattern === 'monthly' ? dayNumber(day) !== undefined : Number(tabMonth) > 0);
    const otherPeriod =
      (pattern === 'monthly' &&
        month > 0 &&
        parsed?.month !== undefined &&
        parsed.month !== month) ||
      (parsed?.year !== undefined && year > 0 && parsed.year !== year);
    const checked =
      ready &&
      !otherPeriod &&
      (settings.toggled[name] ?? (pattern === 'single' ? index === 0 : true));
    const sheet = applyEdits(applyHeaderMode(raw, hasHeader), edits);
    return { name, sheet, day, month: tabMonth, ready, checked, otherPeriod };
  });
}

export type BookTab = ReturnType<typeof tabsOf>[number];

/** `null` = bulan/tahun belum lengkap atau tak ada tab terpilih. */
export function extractBook(
  book: SheetBook,
  tabs: readonly BookTab[],
  settings: BookSettings,
  roles: Readonly<Record<string, SheetRole>>,
  today: string,
  decided: { ignored?: ReadonlySet<string>; asIs?: ReadonlySet<string> } = {},
) {
  const { pattern, date } = settings;
  const month = Number(settings.month) || 0;
  const year = yearNumberOf(settings.year);
  const periodReady = pattern === 'single' || (year > 0 && (pattern === 'yearly' || month > 0));
  const included = tabs.filter((tab) => tab.checked);
  if (!periodReady || included.length === 0) return null;
  return extractSheetRows({
    tabs: included.map((tab) => ({
      sheet: tab.sheet,
      date: {
        ...(dayNumber(tab.day) === undefined ? {} : { day: dayNumber(tab.day) as number }),
        ...(Number(tab.month) > 0 ? { month: Number(tab.month) } : {}),
      },
    })),
    roles,
    period: {
      pattern,
      month,
      year: pattern === 'single' ? Number((date || today).slice(0, 4)) : year,
      date,
    },
    date1904: book.date1904,
    today,
    ...decided,
  });
}

/** Kolom gabungan tab terpilih (menurut judul), perannya, dan tab pertama yang memuatnya untuk pratinjau. */
export function columnsOf(
  tabs: readonly BookTab[],
  chosen: Readonly<Record<string, SheetRole>>,
): { header: string; role: SheetRole; sheet: ParsedSheet; index: number }[] {
  const included = tabs.filter((tab) => tab.checked);
  const columns = new Map<
    string,
    { header: string; role: SheetRole; sheet: ParsedSheet; index: number }
  >();
  for (const tab of included.length > 0 ? included : tabs) {
    const headers = headerNamesOf(tab.sheet);
    rolesOf(headers, chosen).forEach((role, index) => {
      const header = headers[index] as string;
      if (!columns.has(header)) columns.set(header, { header, role, sheet: tab.sheet, index });
    });
  }
  return [...columns.values()];
}

export const isSerialRole = (role: string) => role === 'serial' || role === 'serial2';

/** Boleh "Pakai apa adanya": dua nomor dalam satu sel, kecuali dipisah baris baru. */
export const allowsAsIs = (problem: SheetProblem) =>
  problem.kind === 'two_numbers' && !/[\r\n]/.test(problem.value);

/** Teks sel di tabel: tanggal dalam satu bentuk agar salin-tempel tidak menukar hari dan bulan. */
function shownCell(
  sheet: ParsedSheet,
  row: number,
  col: number,
  role: SheetRole,
  date1904: boolean,
): string {
  const meta = sheet.numericMeta?.[row]?.[col];
  // Juga sebelum kolomnya dipetakan, agar salinan dari kolom itu tidak membawa "m/d/yy".
  const dated = role === 'date' || (role === 'ignore' && /[yd]/i.test(bareFormat(meta?.z)));
  if (meta && dated) {
    const parts = cellDate(sheet, row, col, date1904);
    const iso =
      parts?.year && parts.month && parts.day && isoDateOf(parts.year, parts.month, parts.day);
    if (iso) return iso;
  }
  const text = resolveSheetCellText(sheet, row, col, isSerialRole(role));
  // Editor satu baris membuang baris baru, sehingga "A\nB" akan tersimpan sebagai "AB".
  return text.replace(/\r\n|[\r\n]/g, isSerialRole(role) ? ' / ' : ' ');
}

/**
 * Teks kolom berperan serial tiap baris, untuk mengenali baris yang nilainya ikut berubah saat peran diganti.
 * `primaryOnly`: hanya nomor pengenal baris (SN 1, atau SN 2 bila SN 1 kosong).
 */
export function serialTextsOf(
  sheets: readonly ParsedSheet[],
  roles: Readonly<Record<string, SheetRole>>,
  primaryOnly = false,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const sheet of sheets) {
    const assigned = rolesOf(headerNamesOf(sheet), roles);
    const columns = [assigned.indexOf('serial'), assigned.indexOf('serial2')];
    sheet.rows.forEach((cells, at) => {
      const texts = columns.map((col) => (col < 0 ? '' : (cells[col] ?? '')));
      out.set(
        rowKeyOf(sheet.sheetName, sheet.rowExcelNumbers?.[at] ?? at + 2),
        JSON.stringify(primaryOnly ? texts[0] || texts[1] : texts),
      );
    });
  }
  return out;
}

/** Peran unik pindah: kolom lain yang setab dengan kolom terpilih dan berperan sama menjadi Abaikan. */
export function reassignRole(
  tabs: readonly (readonly string[])[],
  chosen: Readonly<Record<string, SheetRole>>,
  header: string,
  value: SheetRole,
  effective: Readonly<Record<string, SheetRole>> = chosen,
): Record<string, SheetRole> {
  const next = { ...chosen, [header]: value };
  if (value === 'ignore') return next;
  for (const headers of tabs) {
    if (!headers.includes(header)) continue;
    for (const other of headers) {
      if (other !== header && (next[other] ?? effective[other]) === value) next[other] = 'ignore';
    }
  }
  return next;
}

/** Kolom dan semua baris satu tab untuk tabel pratinjau; `column` = indeks asli di berkas (kunci edit). */
export function gridOf(
  sheet: ParsedSheet,
  roles: Readonly<Record<string, SheetRole>>,
  problems: ReadonlyMap<string, SheetProblem>,
  ignored: ReadonlySet<string>,
  date1904 = false,
): { columns: (GridColumn & { column: number })[]; rows: GridRow[] } {
  const headers = headerNamesOf(sheet);
  const columns = rolesOf(headers, roles).map((role, index) => ({
    key: headers[index] as string,
    title: headers[index] as string,
    role,
    mono: isSerialRole(role),
    column: (sheet.colStart ?? 0) + index,
  }));
  const rows = sheet.rows.map((_, at): GridRow => {
    const excelRow = sheet.rowExcelNumbers?.[at] ?? at + 2;
    const key = rowKeyOf(sheet.sheetName, excelRow);
    const problem = problems.get(key);
    return {
      key,
      excelRow,
      cells: Object.fromEntries(
        columns.map((column, index) => [
          column.key,
          shownCell(sheet, at, index, column.role, date1904),
        ]),
      ),
      badCells: problem
        ? columns.filter((column) => column.role === problem.column).map((column) => column.key)
        : [],
      ignored: ignored.has(key),
      ...(problem ? { issue: problem.reason, asIs: allowsAsIs(problem) } : {}),
    };
  });
  return { columns, rows };
}
