/** Hasil pembacaan satu lembar spreadsheet/CSV untuk impor Barang Masuk. */
export interface ParsedSheet {
  sheetName: string;
  header: string[];
  rows: string[][];
}

const SUPPORTED_EXT_RE = /\.(xlsx?|csv)$/i;

/** Memeriksa apakah berkas berekstensi `.xls`, `.xlsx`, atau `.csv`. */
export function isSupportedSheetFile(file: { name: string }): boolean {
  return SUPPORTED_EXT_RE.test(file.name.trim());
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
    ? XLSX.read(await file.text(), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer(), { type: 'array' });

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('File tidak memiliki lembar data.');
  }
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) {
    throw new Error('Lembar data di file tidak terbaca.');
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
