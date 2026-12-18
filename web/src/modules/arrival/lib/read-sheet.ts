import { stripControlChars } from '@shared/text';

/** Koordinat sel angka >= 16 digit yang kehilangan presisi di Excel/IEEE-754. */
export interface UnsafeNumericCell {
  /** Indeks baris pada `ParsedSheet.rows` (mulai 0). */
  rowIndex: number;
  /** Indeks kolom pada `ParsedSheet.header` / `rows[i]` (mulai 0). */
  colIndex: number;
  /** Nomor baris 1-berbasis pada lembar Excel asal (termasuk header). */
  excelRow: number;
  /** Alamat sel Excel (mis. `A2`, `D15`). */
  address: string;
}

/** Hasil pembacaan satu lembar spreadsheet/CSV untuk impor Barang Masuk. */
export interface ParsedSheet {
  sheetName: string;
  header: string[];
  rows: string[][];
  /** Sel angka >= 16 digit (hanya ditolak bila kolomnya dipilih sebagai Serial atau Serial 2). */
  unsafeNumericCells?: UnsafeNumericCell[];
}

const SUPPORTED_EXT_RE = /\.(xlsx?|csv)$/i;
const SCI_NOTATION_RE = /[eE][+-]?\d+/;
/** Teks tampilan bilangan bulat berformat ribuan (mis. `#,##0` -> `1,234,567`). */
const THOUSANDS_INT_RE = /^-?\d{1,3}(?:,\d{3})+$/;
/** Excel hanya menyimpan 15 digit signifikan; bilangan >= 10^15 (16+ digit) bisa sudah berubah presisinya. */
const EXCEL_MAX_SAFE_INT_EXCLUSIVE = 1e15;

export const ARRIVAL_FILE_NAME_MAX = 255;

/** Memeriksa apakah berkas berekstensi `.xls`, `.xlsx`, atau `.csv`. */
export function isSupportedSheetFile(file: { name: string }): boolean {
  return SUPPORTED_EXT_RE.test(file.name.trim());
}

function sliceCodePoints(text: string, maxCodePoints: number): string {
  if (maxCodePoints <= 0) return '';
  const chars = [...text];
  return chars.length <= maxCodePoints ? text : chars.slice(0, maxCodePoints).join('');
}

/**
 * Membersihkan karakter kontrol dan memotong nama berkas ke batas server (255 code point)
 * dengan mengambil dari awal nama sambil mempertahankan ekstensinya.
 */
export function normalizeArrivalFileName(raw: string, max = ARRIVAL_FILE_NAME_MAX): string {
  const clean = stripControlChars(raw);
  if ([...clean].length <= max) return clean;
  const lastDot = clean.lastIndexOf('.');
  const hasExt = lastDot > 0 && lastDot < clean.length - 1;
  const ext = hasExt ? clean.slice(lastDot) : '';
  const extLen = [...ext].length;
  if (extLen >= max) {
    return sliceCodePoints(clean, max);
  }
  const stem = hasExt ? clean.slice(0, lastDot) : clean;
  return `${sliceCodePoints(stem, max - extLen)}${ext}`;
}

function toTrimmedRow(raw: unknown[], width: number): string[] {
  const row: string[] = [];
  for (let i = 0; i < width; i++) {
    const cell = raw[i];
    row.push(cell === null || cell === undefined ? '' : String(cell).trim());
  }
  return row;
}

type MatrixUnsafeCell = Omit<UnsafeNumericCell, 'rowIndex'>;

/**
 * Menormalkan sel angka pada lembar SheetJS dan mencatat koordinat sel angka >= 16 digit (tak aman di Excel):
 * - angka >= 10^15 (16+ digit) atau tak berhingga dicatat koordinatnya (ditolak hanya bila kolom dipilih Serial/Serial 2);
 * - bilangan bulat aman <= 15 digit yang teks tampilannya berbentuk eksponen (`7.88E+11`) atau berformat ribuan
 *   (`#,##0` -> `1,234,567`) diganti `String(v)` agar serial/Carton numerik utuh tanpa koma;
 * - angka berformat khusus lain (mis. nol di depan `00000123`) tetap mengikuti teks tampilan (`cell.w`).
 */
function normalizeNumericCells(
  XLSX: typeof import('xlsx'),
  sheet: import('xlsx').WorkSheet,
): Map<number, MatrixUnsafeCell[]> {
  const unsafeByMatrixRow = new Map<number, MatrixUnsafeCell[]>();
  const ref = sheet['!ref'];
  if (!ref) return unsafeByMatrixRow;
  const range = XLSX.utils.decode_range(ref);

  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const address = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[address] as import('xlsx').CellObject | undefined;
      if (cell?.t !== 'n' || typeof cell.v !== 'number') continue;

      if (!Number.isFinite(cell.v) || Math.abs(cell.v) >= EXCEL_MAX_SAFE_INT_EXCLUSIVE) {
        const matrixRow = r - range.s.r;
        const list = unsafeByMatrixRow.get(matrixRow) ?? [];
        list.push({ colIndex: c - range.s.c, excelRow: r + 1, address });
        unsafeByMatrixRow.set(matrixRow, list);
        continue;
      }

      if (Number.isSafeInteger(cell.v)) {
        const displayed = cell.w ?? XLSX.utils.format_cell(cell);
        if (SCI_NOTATION_RE.test(displayed) || THOUSANDS_INT_RE.test(displayed.trim())) {
          cell.w = String(cell.v);
        }
      }
    }
  }

  return unsafeByMatrixRow;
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

  const unsafeByMatrixRow = isCsv
    ? new Map<number, MatrixUnsafeCell[]>()
    : normalizeNumericCells(XLSX, sheet);

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: false,
    blankrows: true,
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
  const rows: string[][] = [];
  const unsafeNumericCells: UnsafeNumericCell[] = [];
  for (let i = firstNonEmptyIndex + 1; i < matrix.length; i++) {
    const rawRow = matrix[i];
    if (!Array.isArray(rawRow)) continue;
    const cells = toTrimmedRow(rawRow, width);
    if (cells.some((cell) => cell !== '')) {
      const rowIndex = rows.length;
      rows.push(cells);
      const rowUnsafe = unsafeByMatrixRow.get(i);
      if (rowUnsafe) {
        for (const entry of rowUnsafe) {
          unsafeNumericCells.push({ ...entry, rowIndex });
        }
      }
    }
  }

  if (rows.length === 0) {
    throw new Error('File hanya berisi header tanpa baris data.');
  }

  return unsafeNumericCells.length > 0
    ? { sheetName, header, rows, unsafeNumericCells }
    : { sheetName, header, rows };
}
