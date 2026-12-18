import { stripControlChars } from '@shared/text';

/** Metadata sel bertipe angka (`t === 'n'`) dari Excel untuk normalisasi berbasis peran dan deteksi risiko presisi. */
export interface SheetNumericMeta {
  /** Nilai mentah numerik `cell.v` yang tersimpan di Excel. */
  v: number;
  /** Teks tampilan asli `cell.w` (terpangkas) sebelum normalisasi. */
  w: string;
  /** Format angka Excel `cell.z` bila tersedia. */
  z?: string | number;
}

/** Hasil pembacaan satu lembar spreadsheet/CSV untuk impor Barang Masuk. */
export interface ParsedSheet {
  sheetName: string;
  header: string[];
  rows: string[][];
  /** Indeks kolom 0-berbasis pada lembar asal untuk kolom ke-0 di `header`/`rows` (default 0). */
  colStart?: number;
  /** Nomor baris Excel 1-berbasis untuk setiap baris pada `rows` (default `rowIndex + 2`). */
  rowExcelNumbers?: number[];
  /** Metadata sel angka per baris/kolom (sparse; hanya diisi untuk baris yang punya sel angka Excel). */
  numericMeta?: Array<Array<SheetNumericMeta | undefined> | undefined>;
}

const SUPPORTED_EXT_RE = /\.(xlsx?|csv)$/i;
/** Pola teks notasi ilmiah utuh (mendukung titik maupun koma desimal, mis. `7.88112E+11` atau `1,24097E+11`). */
const SCIENTIFIC_TEXT_RE = /^[+-]?\d+(?:[.,]\d+)?[eE][+-]?\d+$/;
/** Excel hanya menyimpan 15 digit signifikan; bilangan >= 10^15 (16+ digit) berisiko sudah berubah presisinya. */
export const EXCEL_MAX_SAFE_INT_EXCLUSIVE = 1e15;

export const ARRIVAL_FILE_NAME_MAX = 255;

/** Memeriksa apakah berkas berekstensi `.xls`, `.xlsx`, atau `.csv`. */
export function isSupportedSheetFile(file: { name: string }): boolean {
  return SUPPORTED_EXT_RE.test(file.name.trim());
}

/** Memeriksa apakah sebuah string berbentuk notasi ilmiah utuh (mis. hasil ekspor CSV dari Excel). */
export function isScientificNotationText(text: string): boolean {
  return SCIENTIFIC_TEXT_RE.test(text.trim());
}

/** Mengubah indeks kolom 0-berbasis menjadi huruf kolom Excel (`0 -> A`, `26 -> AA`, `16383 -> XFD`). */
export function columnIndexToLetters(colIndex: number): string {
  let n = colIndex;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

/** Mengembalikan nomor baris Excel 1-berbasis dan alamat sel (mis. `D2`) untuk koordinat `(rowIndex, colIndex)` di `ParsedSheet`. */
export function sheetCellLocation(
  sheet: ParsedSheet,
  rowIndex: number,
  colIndex: number,
): { excelRow: number; address: string } {
  const excelRow = sheet.rowExcelNumbers?.[rowIndex] ?? rowIndex + 2;
  const col = (sheet.colStart ?? 0) + colIndex;
  return { excelRow, address: `${columnIndexToLetters(col)}${excelRow}` };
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

/** Menghapus segmen teks literal `"..."`, karakter escape `\x`, dan spasi `_x` dari string format Excel `cell.z`. */
function stripFormatLiterals(z: string): string {
  return z.replace(/"[^"]*"|\\.|_./g, '');
}

/** Benar bila format angka Excel memuat notasi ilmiah (`E+` atau `E-`) di luar literal kutip/escape. */
function isScientificFormat(z: string | number | undefined): boolean {
  if (typeof z !== 'string' || z.trim() === '') return false;
  return /[eE][+-]/.test(stripFormatLiterals(z));
}

function isGeneralFormat(z: string | number | undefined): boolean {
  if (z === undefined || z === null) return true;
  if (typeof z === 'number') return z === 0;
  const trimmed = z.trim();
  return trimmed === '' || trimmed.toLowerCase() === 'general';
}

function hasDecimalInFormat(z: string | number | undefined): boolean {
  if (typeof z !== 'string' || z.trim() === '') return false;
  return /\.[0#?]/.test(stripFormatLiterals(z));
}

function isScientificNumericCell(displayed: string, z: string | number | undefined): boolean {
  return isScientificFormat(z) || (isGeneralFormat(z) && isScientificNotationText(displayed));
}

/**
 * Mengembalikan `String(v)` hanya bila teks tampilan `displayed` sama persis dengan `String(v)`
 * setelah membuang pemisah ribuan/spasi dan (bila `stripTrailingZeroDecimals` aktif) akhiran desimal nol.
 * Menjaga nol di depan (`00000123`, `000,123`, `0,000`) dan format kustom berprefiks (`1E0042`, `1,042`, `523.00`, `POE24`, `SN-E0042`, `12E34`).
 */
function matchPlainIntegerDisplay(
  displayed: string,
  v: number,
  z: string | number | undefined,
  stripTrailingZeroDecimals: boolean,
): string | null {
  const expected = String(v);
  const trimmed = displayed.trim();
  if (trimmed === expected) return expected;

  // Cabang A: desimal titik (`.0+`) atau tanpa desimal, dengan pemisah ribuan koma atau spasi.
  let candidate = trimmed;
  if (stripTrailingZeroDecimals && /\.0+$/.test(candidate)) {
    candidate = candidate.replace(/\.0+$/, '');
  }
  const strippedCommaSpace = candidate.replace(/[\s\u00A0\u202F,]/g, '');
  if (strippedCommaSpace === expected && /^-?\d+(?:[\s\u00A0\u202F,]\d{3})*$/.test(candidate)) {
    return expected;
  }

  // Cabang B: desimal koma lokal (`,0+`, mis. `788.123.456.789,00` atau `5,0`).
  // Jangan salah menganggap format ribuan US dengan nol di depan (`0,000`) sebagai desimal koma.
  if (stripTrailingZeroDecimals && /,0+$/.test(trimmed)) {
    const fracDigits = trimmed.length - trimmed.lastIndexOf(',') - 1;
    const looksLikeCommaDecimal =
      hasDecimalInFormat(z) || fracDigits !== 3 || /\.\d{3}/.test(trimmed);
    if (looksLikeCommaDecimal) {
      const intPart = trimmed.replace(/,0+$/, '');
      const strippedDotSpace = intPart.replace(/[\s\u00A0\u202F.]/g, '');
      if (strippedDotSpace === expected && /^-?\d+(?:[\s\u00A0\u202F.]\d{3})*$/.test(intPart)) {
        return expected;
      }
    }
  }

  return null;
}

/**
 * Menentukan teks sel angka berdasarkan nilai mentah `v`, teks tampilan `w`, format `z`,
 * dan apakah penghapusan akhiran desimal nol diizinkan (aktif untuk Serial/Serial 2/Carton, nonaktif untuk SKU).
 */
export function resolveNumericMeta(
  meta: SheetNumericMeta,
  options: { stripTrailingZeroDecimals: boolean },
): { text: string; precisionRisk: boolean } {
  const { v, w, z } = meta;
  if (!Number.isFinite(v)) {
    return { text: w, precisionRisk: true };
  }
  if (Math.abs(v) >= EXCEL_MAX_SAFE_INT_EXCLUSIVE) {
    const text = Number.isInteger(v) ? BigInt(Math.trunc(v)).toString() : w;
    return { text, precisionRisk: true };
  }
  if (Number.isSafeInteger(v)) {
    if (isScientificNumericCell(w, z)) {
      return { text: String(v), precisionRisk: false };
    }
    const plain = matchPlainIntegerDisplay(w, v, z, options.stripTrailingZeroDecimals);
    if (plain !== null) {
      return { text: plain, precisionRisk: false };
    }
  }
  return { text: w, precisionRisk: false };
}

/**
 * Mengembalikan teks tampilan sel pada `(rowIndex, colIndex)` sesuai apakah penghapusan desimal nol diizinkan
 * (`true` untuk Serial/Serial 2/Carton, `false` untuk SKU/Abaikan).
 */
export function resolveSheetCellText(
  sheet: ParsedSheet,
  rowIndex: number,
  colIndex: number,
  stripTrailingZeroDecimals: boolean,
): string {
  const meta = sheet.numericMeta?.[rowIndex]?.[colIndex];
  if (meta) {
    return resolveNumericMeta(meta, { stripTrailingZeroDecimals }).text;
  }
  return sheet.rows[rowIndex]?.[colIndex] ?? '';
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
 * Menghitung rentang sel nyata yang terisi dari `Object.keys(sheet)` (melewati kunci berawalan `'!'` dan sel stub `'z'`).
 * Menghindari `sheet_to_json` membuat jutaan sel kosong pada lembar sparse dengan `!ref` lebar (mis. `A1:XFD5000`).
 */
export function computeUsedRange(
  XLSX: typeof import('xlsx'),
  sheet: import('xlsx').WorkSheet,
): import('xlsx').Range | null {
  let minR = Number.POSITIVE_INFINITY;
  let maxR = -1;
  let minC = Number.POSITIVE_INFINITY;
  let maxC = -1;

  for (const address of Object.keys(sheet)) {
    if (address.startsWith('!')) continue;
    const cell = sheet[address] as import('xlsx').CellObject | undefined;
    if (!cell || cell.t === 'z') continue;
    const { r, c } = XLSX.utils.decode_cell(address);
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
    if (c < minC) minC = c;
    if (c > maxC) maxC = c;
  }

  if (maxR < 0 || maxC < 0) return null;
  return { s: { r: minR, c: minC }, e: { r: maxR, c: maxC } };
}

/**
 * Menormalkan sel angka pada lembar SheetJS dan mengumpulkan metadata `{ v, w, z }` per baris matriks:
 * - mengiterasi `Object.keys(sheet)` (melewati kunci `'!'`) agar lembar sparse cepat diproses;
 * - sel bulat `>= 1e15` diganti `BigInt(Math.trunc(v)).toString()` (tidak memblokir, dicatat untuk peringatan presisi);
 * - sel bulat `< 1e15` berformat ilmiah (i) atau pemisah ribuan tanpa desimal diganti `String(v)` pada `cell.w`;
 * - sel berakhiran desimal nol (mis. `5.0`, `788123456780.00`) dipertahankan teks aslinya di `cell.w` dan
 *   keputusan akhir dilakukan berbasis peran kolom saat ekstraksi (`SKU` tetap, `Serial`/`Carton` dibersihkan).
 */
export function normalizeNumericCells(
  XLSX: typeof import('xlsx'),
  sheet: import('xlsx').WorkSheet,
  rangeOverride?: import('xlsx').Range,
): Map<number, Map<number, SheetNumericMeta>> {
  const metaByMatrixRow = new Map<number, Map<number, SheetNumericMeta>>();
  const range = rangeOverride ?? (sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : null);
  if (!range) return metaByMatrixRow;

  for (const address of Object.keys(sheet)) {
    if (address.startsWith('!')) continue;
    const cell = sheet[address] as import('xlsx').CellObject | undefined;
    if (cell?.t !== 'n' || typeof cell.v !== 'number') continue;

    const { r, c } = XLSX.utils.decode_cell(address);
    if (r < range.s.r || r > range.e.r || c < range.s.c || c > range.e.c) continue;

    const originalDisplay = (cell.w ?? XLSX.utils.format_cell(cell)).trim();
    const meta: SheetNumericMeta = {
      v: cell.v,
      w: originalDisplay,
      ...(cell.z !== undefined ? { z: cell.z } : {}),
    };

    const matrixRow = r - range.s.r;
    const colIndex = c - range.s.c;
    let rowMap = metaByMatrixRow.get(matrixRow);
    if (!rowMap) {
      rowMap = new Map<number, SheetNumericMeta>();
      metaByMatrixRow.set(matrixRow, rowMap);
    }
    rowMap.set(colIndex, meta);

    // Perbarui `cell.w` untuk aturan yang berlaku di semua peran (ilmiah, >=1e15, pemisah ribuan tanpa desimal).
    const base = resolveNumericMeta(meta, { stripTrailingZeroDecimals: false });
    if (base.text !== originalDisplay) {
      cell.w = base.text;
    }
  }

  return metaByMatrixRow;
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

  const usedRange = computeUsedRange(XLSX, sheet);
  if (!usedRange) {
    throw new Error('File kosong atau tidak memiliki baris header.');
  }

  const metaByMatrixRow = isCsv
    ? new Map<number, Map<number, SheetNumericMeta>>()
    : normalizeNumericCells(XLSX, sheet, usedRange);

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: false,
    blankrows: true,
    range: usedRange,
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
  const rowExcelNumbers: number[] = [];
  const numericMeta: Array<Array<SheetNumericMeta | undefined> | undefined> = [];
  let hasNumericMeta = false;

  for (let i = firstNonEmptyIndex + 1; i < matrix.length; i++) {
    const rawRow = matrix[i];
    if (!Array.isArray(rawRow)) continue;
    const cells = toTrimmedRow(rawRow, width);
    if (cells.some((cell) => cell !== '')) {
      const rowIndex = rows.length;
      rows.push(cells);
      rowExcelNumbers.push(usedRange.s.r + i + 1);

      const rowMetaMap = metaByMatrixRow.get(i);
      if (rowMetaMap && rowMetaMap.size > 0) {
        hasNumericMeta = true;
        const rowMeta: Array<SheetNumericMeta | undefined> = [];
        for (const [colIdx, entry] of rowMetaMap) {
          rowMeta[colIdx] = entry;
        }
        numericMeta[rowIndex] = rowMeta;
      }
    }
  }

  if (rows.length === 0) {
    throw new Error('File hanya berisi header tanpa baris data.');
  }

  return {
    sheetName,
    header,
    rows,
    ...(usedRange.s.c > 0 ? { colStart: usedRange.s.c } : {}),
    rowExcelNumbers,
    ...(hasNumericMeta ? { numericMeta } : {}),
  };
}
