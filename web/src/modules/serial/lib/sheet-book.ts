/** Keadaan satu berkas impor bertab (per bulan/tahun/tanggal) di atas `extractSheetRows`. Murni. */
import { applyHeaderMode, type ParsedSheet } from '@/modules/arrival/lib/read-sheet';
import { applyEdits, type CellEdits } from './sheet-edits';
import {
  extractSheetRows,
  headerNamesOf,
  parseTabName,
  rolesOf,
  type SheetPattern,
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
