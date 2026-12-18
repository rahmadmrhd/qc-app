import { stripControlChars } from '@shared/text';

/** Hasil pembacaan satu lembar spreadsheet/CSV untuk impor Barang Masuk. */
export interface ParsedSheet {
  sheetName: string;
  header: string[];
  rows: string[][];
}

const SUPPORTED_EXT_RE = /\.(xlsx?|csv)$/i;
const SCI_NOTATION_RE = /[eE][+-]?\d+/;
const TOO_LARGE_NUMBER_ERROR =
  'Sel angka terlalu besar untuk dibaca dengan benar, ubah kolom itu menjadi teks di Excel.';

export const ARRIVAL_FILE_NAME_MAX = 255;

/** Memeriksa apakah berkas berekstensi `.xls`, `.xlsx`, atau `.csv`. */
export function isSupportedSheetFile(file: { name: string }): boolean {
  return SUPPORTED_EXT_RE.test(file.name.trim());
}

function sliceUtf16Safe(text: string, maxUnits: number): string {
  if (maxUnits <= 0) return '';
  if (text.length <= maxUnits) return text;
  let out = '';
  for (const ch of text) {
    if (out.length + ch.length > maxUnits) break;
    out += ch;
  }
  return out;
}

/**
 * Membersihkan karakter kontrol dan memotong nama berkas ke batas server (255 karakter)
 * dengan mengambil dari awal nama sambil mempertahankan ekstensinya.
 */
export function normalizeArrivalFileName(raw: string, max = ARRIVAL_FILE_NAME_MAX): string {
  const clean = stripControlChars(raw);
  if (clean.length <= max) return clean;
  const lastDot = clean.lastIndexOf('.');
  const hasExt = lastDot > 0 && lastDot < clean.length - 1;
  const ext = hasExt ? clean.slice(lastDot) : '';
  if (ext.length >= max) {
    return sliceUtf16Safe(clean, max);
  }
  const stem = hasExt ? clean.slice(0, lastDot) : clean;
  return `${sliceUtf16Safe(stem, max - ext.length)}${ext}`;
}

function toTrimmedRow(raw: unknown[], width: number): string[] {
  const row: string[] = [];
  for (let i = 0; i < width; i++) {
    const cell = raw[i];
    row.push(cell === null || cell === undefined ? '' : String(cell).trim());
  }
  return row;
}

/**
 * Menormalkan sel angka pada lembar SheetJS:
 * - angka melebihi `MAX_SAFE_INTEGER` (atau tak berhingga) ditolak karena presisinya hilang di Excel/IEEE-754;
 * - bilangan bulat aman yang teks tampilannya berbentuk notasi ilmiah (mis. 12+ digit General) diganti `String(v)`
 *   agar serial/Carton numerik tetap utuh;
 * - angka berformat khusus (mis. nol di depan `00000123`) tetap mengikuti teks tampilan (`cell.w`).
 */
function normalizeNumericCells(XLSX: typeof import('xlsx'), sheet: import('xlsx').WorkSheet): void {
  for (const key of Object.keys(sheet)) {
    if (key.startsWith('!')) continue;
    const cell = sheet[key] as import('xlsx').CellObject | undefined;
    if (cell?.t !== 'n' || typeof cell.v !== 'number') continue;
    if (!Number.isFinite(cell.v) || Math.abs(cell.v) > Number.MAX_SAFE_INTEGER) {
      throw new Error(TOO_LARGE_NUMBER_ERROR);
    }
    if (Number.isSafeInteger(cell.v)) {
      const displayed = cell.w ?? XLSX.utils.format_cell(cell);
      if (SCI_NOTATION_RE.test(displayed)) {
        cell.w = String(cell.v);
      }
    }
  }
}

/**
 * Membaca file `.xls`, `.xlsx`, atau `.csv` di browser dengan memuat SheetJS (`xlsx`) secara malas.
 * Baris pertama yang tak kosong dibaca sebagai header; semua sel diubah ke string terpangkas; baris kosong dibuang.
 */
export async function readSheet(file: File): Promise<ParsedSheet> {
  if (!isSupportedSheetFile(file)) {
    throw new Error('Format file tidak didukung. Pilih file .xls, .xlsx, atau .csv.');
  }

  const XLSX = await import('xlsx');
  const isCsv = file.name.trim().toLowerCase().endsWith('.csv');
  const workbook = isCsv
    ? XLSX.read(await file.text(), {
        type: 'string',
        raw: true,
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
      })
    : XLSX.read(await file.arrayBuffer(), {
        type: 'array',
        cellNF: true,
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
      });

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('File tidak memiliki lembar data.');
  }
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) {
    throw new Error('Lembar data di file tidak terbaca.');
  }

  if (!isCsv) {
    normalizeNumericCells(XLSX, sheet);
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: false,
  });

  const firstNonEmptyIndex = matrix.findIndex(
    (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== ''),
  );
  if (firstNonEmptyIndex === -1) {
    throw new Error('File kosong atau tidak memiliki baris header.');
  }

  const rawHeader = matrix[firstNonEmptyIndex] ?? [];
  let width = rawHeader.length;
  for (let i = firstNonEmptyIndex + 1; i < matrix.length; i++) {
    const row = matrix[i];
    if (Array.isArray(row) && row.length > width) width = row.length;
  }

  const header = toTrimmedRow(rawHeader, width);
  // Buang kolom kosong paling kanan bila header dan semua data di kolom itu kosong.
  const bodyRaw = matrix.slice(firstNonEmptyIndex + 1);
  const rows: string[][] = [];
  for (const rawRow of bodyRaw) {
    if (!Array.isArray(rawRow)) continue;
    const cells = toTrimmedRow(rawRow, width);
    if (cells.some((cell) => cell !== '')) rows.push(cells);
  }

  if (rows.length === 0) {
    throw new Error('File hanya berisi header tanpa baris data.');
  }

  return { sheetName, header, rows };
}
