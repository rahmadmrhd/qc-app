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
  /** Nomor baris Excel 1-berbasis baris pertama (header) pada file asal; dipakai saat header diperlakukan sebagai data. */
  headerExcelRow?: number;
  /** Metadata sel angka baris pertama (header) pada file asal. */
  headerNumericMeta?: Array<SheetNumericMeta | undefined>;
}

const SUPPORTED_EXT_RE = /\.(xlsx?|csv)$/i;
/** Pola teks notasi ilmiah utuh (tanda `+/-` wajib setelah `E`, eksponen 1-3 digit; mis. `7.88112E+11` atau `1,24097E+11`). */
const SCIENTIFIC_TEXT_RE = /^[+-]?\d+(?:[.,]\d+)?[eE][+-]\d{1,3}$/;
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

/** Menghapus segmen teks literal `"..."`, karakter escape `\x`, spasi `_x`, pengulangan `*x`, dan blok `[...]` dari format Excel `cell.z`. */
function stripFormatLiterals(z: string): string {
  return z.replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]*\]/g, '');
}

/** Benar bila salah satu section format `cell.z` (dipisah `;`) berbentuk `General` atau kosong. */
function isGeneralFormat(z: string | number | undefined): boolean {
  if (z === undefined || z === null) return true;
  if (typeof z === 'number') return z === 0;
  const stripped = stripFormatLiterals(z).trim();
  if (stripped === '') return true;
  return stripped.split(';').some((section) => {
    const cleaned = section.replace(/^[+-]/, '').trim().toLowerCase();
    return cleaned === 'general';
  });
}

function hasDecimalInFormat(z: string | number | undefined): boolean {
  if (typeof z !== 'string' || z.trim() === '') return false;
  return /\.[0#?]/.test(stripFormatLiterals(z));
}

/** Benar bila `cell.z` memuat koma skala di akhir bagian angka (mis. `#,##0,`, `#,##0,,`, `#,##0.0,`) yang membagi tampilan dengan 1000^k. */
function isScaledFormat(z: string | number | undefined): boolean {
  if (typeof z !== 'string' || z.trim() === '') return false;
  return stripFormatLiterals(z)
    .split(';')
    .some((section) => /[0#?],+(?![0#?])/.test(section));
}

/**
 * Benar bila `cell.z` memuat literal kutip (`"..."`), escape (`\x`), atau padding nol kiri sebelum pemisah ribuan
 * (mis. `0,000`, `000,000`, `000","000`, `0","000`, `0" "000`). Format seperti ini dipakai apa adanya pada semua baris.
 */
function hasCustomLiteralOrPaddedGrouping(z: string | number | undefined): boolean {
  if (typeof z !== 'string' || z.trim() === '') return false;
  if (/"[^"]*"|\\./.test(z)) return true;
  return /0,[0#?]/.test(stripFormatLiterals(z));
}

/**
 * Mengenali sel angka yang teks tampilannya berbentuk notasi ilmiah.
 * Keputusan berdasar teks tampilan `displayed` (bukan sekadar `z`):
 * - bila `displayed` cocok `SCIENTIFIC_TEXT_RE`, selalu `true` apa pun `z` (termasuk `@`, `General;-General`, `General_)`, `11`, `48`);
 * - bila `z` General / blok lokal `[$-...]` dan SheetJS menyisipkan awalan `$` (mis. `[$-409]General` -> `$1.24097E+11`), tetap dikenali;
 * - bila `displayed` tidak berbentuk ilmiah (mis. `00000123` atau `SN-42` pada format kondisional), selalu `false`.
 */
function isScientificNumericCell(displayed: string, z: string | number | undefined): boolean {
  const trimmed = displayed.trim();
  if (isScientificNotationText(trimmed)) return true;
  if (isGeneralFormat(z) || (typeof z === 'string' && /\[\$-/.test(z))) {
    const withoutDollar = trimmed.replace(/^([+-]?)\$\s*/, '$1');
    if (withoutDollar !== trimmed && isScientificNotationText(withoutDollar)) {
      return true;
    }
  }
  return false;
}

/**
 * Mengembalikan `expected` hanya bila teks tampilan `displayed` sama persis dengan `expected`
 * setelah membuang pemisah ribuan/spasi dan (bila `stripTrailingZeroDecimals` aktif) akhiran desimal nol.
 * Menolak normalisasi seluruhnya bila `z` memuat literal/escape atau padding nol kiri sebelum pemisah ribuan,
 * serta menjaga nol di depan (`00000123`, `000,123`, `0,000`) dan format kustom berprefiks (`POE24`, `SN-E0042`, `12E34`, `1E0042`, `1,042`, `523.00`).
 */
function matchPlainIntegerDisplay(
  displayed: string,
  expected: string,
  z: string | number | undefined,
  stripTrailingZeroDecimals: boolean,
): string | null {
  if (hasCustomLiteralOrPaddedGrouping(z)) return null;

  const trimmed = displayed.trim();
  if (trimmed === expected) return expected;

  // Cabang A: desimal titik (`.0+`) atau tanpa desimal, dengan pemisah ribuan koma atau spasi.
  let candidate = trimmed;
  if (stripTrailingZeroDecimals && /\.0+$/.test(candidate)) {
    candidate = candidate.replace(/\.0+$/, '');
  }
  const strippedCommaSpace = candidate.replace(/[\s\u00A0\u202F,]/g, '');
  if (
    strippedCommaSpace === expected &&
    /^-?(?:\d+|\d{1,3}(?:[\s\u00A0\u202F,]\d{3})+)$/.test(candidate)
  ) {
    return expected;
  }

  // Cabang B1: pemisah ribuan titik lokal tanpa desimal (mis. `788.123.456.789` dengan `z: '#,##0'`).
  if (/^-?\d{1,3}(?:\.\d{3})+$/.test(trimmed)) {
    const strippedDot = trimmed.replace(/\./g, '');
    if (strippedDot === expected) {
      return expected;
    }
  }

  // Cabang B2: desimal koma lokal (`,0+`, mis. `788.123.456.789,00` atau `5,0`).
  if (stripTrailingZeroDecimals && /,0+$/.test(trimmed)) {
    const fracDigits = trimmed.length - trimmed.lastIndexOf(',') - 1;
    const looksLikeCommaDecimal =
      hasDecimalInFormat(z) || fracDigits !== 3 || /\.\d{3}/.test(trimmed);
    if (looksLikeCommaDecimal) {
      const intPart = trimmed.replace(/,0+$/, '');
      const strippedDotSpace = intPart.replace(/[\s\u00A0\u202F.]/g, '');
      if (
        strippedDotSpace === expected &&
        /^-?(?:\d+|\d{1,3}(?:[\s\u00A0\u202F.]\d{3})+)$/.test(intPart)
      ) {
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
  options: { stripTrailingZeroDecimals: boolean; checkScaledFormat?: boolean },
): { text: string; precisionRisk: boolean } {
  const { v, w, z } = meta;
  if (!Number.isFinite(v)) {
    return { text: w, precisionRisk: true };
  }
  if (Math.abs(v) >= EXCEL_MAX_SAFE_INT_EXCLUSIVE) {
    if (Number.isInteger(v)) {
      const exactDigits = BigInt(Math.trunc(v)).toString();
      if (isScientificNumericCell(w, z)) {
        return { text: exactDigits, precisionRisk: true };
      }
      const plain = matchPlainIntegerDisplay(w, exactDigits, z, options.stripTrailingZeroDecimals);
      if (plain !== null) {
        return { text: plain, precisionRisk: true };
      }
    }
    return { text: w, precisionRisk: true };
  }
  if (Number.isSafeInteger(v)) {
    const expected = String(v);
    if (isScientificNumericCell(w, z)) {
      return { text: expected, precisionRisk: false };
    }
    const plain = matchPlainIntegerDisplay(w, expected, z, options.stripTrailingZeroDecimals);
    if (plain !== null) {
      return { text: plain, precisionRisk: false };
    }
  }
  // Format skala (mis. `#,##0,`): bila digit nilai mentah tidak termuat di teks tampilan pada kolom Serial/Carton, beri peringatan presisi.
  if ((options.checkScaledFormat ?? options.stripTrailingZeroDecimals) && isScaledFormat(z)) {
    const rawDigits = String(Math.abs(v)).replace(/\D/g, '');
    const displayDigits = w.replace(/\D/g, '');
    if (rawDigits !== '' && !displayDigits.includes(rawDigits)) {
      return { text: w, precisionRisk: true };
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

/** Benar bila sel SheetJS kosong, stub (`t === 'z'`), atau hanya berisi spasi. */
function isEmptyOrBlankCell(cell: import('xlsx').CellObject | undefined): boolean {
  if (!cell || cell.t === 'z') return true;
  if (cell.v === undefined || cell.v === null) {
    return typeof cell.w !== 'string' || cell.w.trim() === '';
  }
  if (cell.t === 's' || typeof cell.v === 'string') {
    return String(cell.v).trim() === '';
  }
  return false;
}

/** Mendeteksi tanda tangan biner ZIP (`PK`) atau OLE2 Compound Binary (`D0 CF 11 E0`). */
function isBinarySpreadsheetBytes(bytes: Uint8Array): boolean {
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return true;
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    return true;
  }
  return false;
}

function decodeSheetText(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Menghitung rentang sel nyata yang terisi dari `Object.keys(sheet)` (melewati kunci berawalan `'!'`,
 * stub `'z'`, dan sel teks kosong/hanya spasi).
 * Menghindari sel spasi nyasar (mis. `XFD1200` atau `A1048576`) memperbesar rentang lembar.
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
    if (isEmptyOrBlankCell(cell)) continue;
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
 * - sel bulat `>= 1e15` diganti `BigInt(Math.trunc(v)).toString()` hanya bila teks tampilan ilmiah atau digit polos (tidak memblokir, dicatat untuk peringatan presisi);
 * - sel bulat `< 1e15` bertampilan ilmiah atau pemisah ribuan tanpa desimal (tanpa literal/padding kustom) diganti `String(v)` pada `cell.w`;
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

    // Perbarui `cell.w` untuk aturan yang berlaku di semua peran (ilmiah, >=1e15 polos/ilmiah, pemisah ribuan tanpa desimal).
    const base = resolveNumericMeta(meta, { stripTrailingZeroDecimals: false });
    if (base.text !== originalDisplay) {
      cell.w = base.text;
    }
  }

  return metaByMatrixRow;
}

function readCellTrimmedText(XLSX: typeof import('xlsx'), cell: import('xlsx').CellObject): string {
  if (cell.t === 's') {
    return String(cell.v ?? cell.w ?? '').trim();
  }
  const formatted = cell.w ?? XLSX.utils.format_cell(cell);
  return String(formatted ?? '').trim();
}

async function openWorkbook(file: File) {
  if (!isSupportedSheetFile(file)) {
    throw new Error('Format file tidak didukung. Pilih file .xls, .xlsx, atau .csv.');
  }

  const XLSX = await import('xlsx');
  const isCsv = file.name.trim().toLowerCase().endsWith('.csv');
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const readAsRawText = isCsv || !isBinarySpreadsheetBytes(bytes);

  const workbook = readAsRawText
    ? XLSX.read(decodeSheetText(bytes), {
        type: 'string',
        raw: true,
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
      })
    : XLSX.read(buffer, {
        type: 'array',
        cellNF: true,
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
      });

  return { XLSX, workbook, readAsRawText };
}

function parseWorksheet(
  XLSX: typeof import('xlsx'),
  sheet: import('xlsx').WorkSheet,
  sheetName: string,
  readAsRawText: boolean,
  allowHeaderOnly: boolean,
): ParsedSheet {
  const usedRange = computeUsedRange(XLSX, sheet);
  if (!usedRange) {
    throw new Error('File kosong atau tidak memiliki baris header.');
  }

  const metaByMatrixRow = readAsRawText
    ? new Map<number, Map<number, SheetNumericMeta>>()
    : normalizeNumericCells(XLSX, sheet, usedRange);

  // Bangun peta sel terisi per baris tanpa mengalokasikan baris kosong pada lembar sparse.
  const cellsByRow = new Map<number, Map<number, string>>();
  let minC = Number.POSITIVE_INFINITY;
  let maxC = -1;

  for (const address of Object.keys(sheet)) {
    if (address.startsWith('!')) continue;
    const cell = sheet[address] as import('xlsx').CellObject | undefined;
    if (isEmptyOrBlankCell(cell) || !cell) continue;
    const text = readCellTrimmedText(XLSX, cell);
    if (text === '') continue;

    const { r, c } = XLSX.utils.decode_cell(address);
    if (r < usedRange.s.r || r > usedRange.e.r || c < usedRange.s.c || c > usedRange.e.c) continue;

    if (c < minC) minC = c;
    if (c > maxC) maxC = c;

    let rowCells = cellsByRow.get(r);
    if (!rowCells) {
      rowCells = new Map<number, string>();
      cellsByRow.set(r, rowCells);
    }
    rowCells.set(c, text);
  }

  if (cellsByRow.size === 0 || maxC < 0) {
    throw new Error('File kosong atau tidak memiliki baris header.');
  }

  const rowNumbers = [...cellsByRow.keys()].sort((a, b) => a - b);
  const width = maxC - minC + 1;
  const headerRowNum = rowNumbers[0];
  const headerMap = headerRowNum !== undefined ? cellsByRow.get(headerRowNum) : undefined;
  const header: string[] = [];
  for (let colOffset = 0; colOffset < width; colOffset++) {
    header.push(headerMap?.get(minC + colOffset) ?? '');
  }

  const colDelta = minC - usedRange.s.c;
  const rows: string[][] = [];
  const rowExcelNumbers: number[] = [];
  const numericMeta: Array<Array<SheetNumericMeta | undefined> | undefined> = [];
  let hasNumericMeta = false;

  for (let idx = 1; idx < rowNumbers.length; idx++) {
    const r = rowNumbers[idx];
    if (r === undefined) continue;
    const rowCells = cellsByRow.get(r);
    if (!rowCells || rowCells.size === 0) continue;

    const cells: string[] = [];
    for (let colOffset = 0; colOffset < width; colOffset++) {
      cells.push(rowCells.get(minC + colOffset) ?? '');
    }

    const rowIndex = rows.length;
    rows.push(cells);
    rowExcelNumbers.push(r + 1);

    const rowMetaMap = metaByMatrixRow.get(r - usedRange.s.r);
    if (rowMetaMap && rowMetaMap.size > 0) {
      const rowMeta: Array<SheetNumericMeta | undefined> = [];
      let rowHasMeta = false;
      for (const [colIdx, entry] of rowMetaMap) {
        const shiftedCol = colIdx - colDelta;
        if (shiftedCol >= 0 && shiftedCol < width) {
          rowMeta[shiftedCol] = entry;
          rowHasMeta = true;
        }
      }
      if (rowHasMeta) {
        hasNumericMeta = true;
        numericMeta[rowIndex] = rowMeta;
      }
    }
  }

  if (rows.length === 0 && !allowHeaderOnly) {
    throw new Error('File hanya berisi header tanpa baris data.');
  }

  let headerNumericMeta: Array<SheetNumericMeta | undefined> | undefined;
  const headerMetaMap =
    headerRowNum !== undefined ? metaByMatrixRow.get(headerRowNum - usedRange.s.r) : undefined;
  if (headerMetaMap && headerMetaMap.size > 0) {
    const shifted: Array<SheetNumericMeta | undefined> = [];
    for (const [colIdx, entry] of headerMetaMap) {
      const shiftedCol = colIdx - colDelta;
      if (shiftedCol >= 0 && shiftedCol < width) shifted[shiftedCol] = entry;
    }
    headerNumericMeta = shifted;
  }

  return {
    sheetName,
    header,
    rows,
    ...(minC > 0 ? { colStart: minC } : {}),
    rowExcelNumbers,
    ...(headerRowNum !== undefined ? { headerExcelRow: headerRowNum + 1 } : {}),
    ...(headerNumericMeta ? { headerNumericMeta } : {}),
    ...(hasNumericMeta ? { numericMeta } : {}),
  };
}

/**
 * Membaca file `.xls`, `.xlsx`, atau `.csv` di browser dengan memuat SheetJS (`xlsx`) secara malas.
 * - File `.csv` maupun file `.xls`/`.xlsx` yang isinya bukan biner ZIP/OLE2 (mis. HTML table atau teks TSV)
 *   dibaca dengan `raw: true` agar teks asli tidak dikonversi otomatis menjadi angka.
 * - Baris dibangun langsung dari sel terisi (melewati sel kosong/spasi dan stub `'z'`) sehingga baris kosong
 *   di lembar sparse tidak pernah dialokasikan.
 * - Baris pertama yang tak kosong dibaca sebagai header; semua sel diubah ke string terpangkas; baris kosong dibuang.
 */
export async function readSheet(file: File): Promise<ParsedSheet> {
  return (await readSheetWithNames(file)).sheet;
}

/** Seperti `readSheet`, untuk tab pilihan (bawaan pertama), beserta nama semua tab. */
export async function readSheetWithNames(
  file: File,
  tab?: string,
): Promise<{ sheet: ParsedSheet; sheetNames: string[] }> {
  const { XLSX, workbook, readAsRawText } = await openWorkbook(file);
  const sheetName = tab ?? workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('File tidak memiliki lembar data.');
  }
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) {
    throw new Error('Lembar data di file tidak terbaca.');
  }
  return {
    sheet: parseWorksheet(XLSX, sheet, sheetName, readAsRawText, false),
    sheetNames: workbook.SheetNames,
  };
}

/**
 * Semua tab sebuah berkas (impor Serial Number per bulan/tahun). Tab kosong dilewati; tab berisi satu baris tetap
 * dibawa karena baris itu bisa berupa data bila berkas tanpa header.
 */
export async function readSheetTabs(
  file: File,
): Promise<{ tabs: ParsedSheet[]; date1904: boolean }> {
  const { XLSX, workbook, readAsRawText } = await openWorkbook(file);
  const tabs: ParsedSheet[] = [];
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet || !computeUsedRange(XLSX, sheet)) continue;
    tabs.push(parseWorksheet(XLSX, sheet, name, readAsRawText, true));
  }
  if (tabs.length === 0) throw new Error('File tidak memiliki lembar data.');
  return { tabs, date1904: workbook.Workbook?.WBProps?.date1904 === true };
}

/**
 * Menyesuaikan lembar dengan pilihan "Baris pertama adalah header". `hasHeader` true = lembar apa adanya.
 * False = baris pertama (yang dibaca sebagai header) dijadikan baris data pertama dan header diganti
 * "Kolom A", "Kolom B", ...
 */
export function applyHeaderMode(sheet: ParsedSheet, hasHeader: boolean): ParsedSheet {
  if (hasHeader) return sheet;
  const colStart = sheet.colStart ?? 0;
  const header = sheet.header.map((_, idx) => `Kolom ${columnIndexToLetters(colStart + idx)}`);
  const firstRowExcel = sheet.headerExcelRow ?? (sheet.rowExcelNumbers?.[0] ?? 2) - 1;
  const hasMeta = sheet.headerNumericMeta !== undefined || sheet.numericMeta !== undefined;
  return {
    ...sheet,
    header,
    rows: [sheet.header, ...sheet.rows],
    rowExcelNumbers: [
      firstRowExcel,
      ...(sheet.rowExcelNumbers ?? sheet.rows.map((_, idx) => idx + 2)),
    ],
    ...(hasMeta ? { numericMeta: [sheet.headerNumericMeta, ...(sheet.numericMeta ?? [])] } : {}),
  };
}

const HEADER_WORD_RE =
  /mac|serial|sku|type|tipe|model|carton|karton|description|deskripsi|qty|quantity|jumlah|no\.?$|item|part|product|produk|sn$/i;

/**
 * Menebak bahwa baris pertama sebenarnya DATA: tidak ada sel yang mirip kata header umum, dan ada sel yang
 * tampak seperti nomor serial/MAC (huruf+angka tanpa spasi, atau 12 heksadesimal) atau angka panjang.
 */
export function looksHeaderless(sheet: ParsedSheet): boolean {
  const cells = sheet.header.map((cell) => cell.trim()).filter((cell) => cell !== '');
  if (cells.length === 0) return false;
  if (cells.some((cell) => HEADER_WORD_RE.test(cell))) return false;
  return cells.some((cell) => {
    const compact = cell.replace(/[:.-]/g, '');
    if (/^[0-9a-f]{12}$/i.test(compact)) return true;
    return /^[A-Za-z0-9]{8,}$/.test(cell) && /\d/.test(cell);
  });
}
