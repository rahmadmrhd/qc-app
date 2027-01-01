/** Edit sel pada pratinjau impor: disimpan per tab, baris Excel, dan kolom asli, lalu ditimpakan sebelum ekstraksi. Murni. */
import type { ParsedSheet } from '@/modules/arrival/lib/read-sheet';

const SEP = '\u0000';

export const rowKeyOf = (tab: string, excelRow: number) => `${tab}${SEP}${excelRow}`;

export type CellEdits = Readonly<Record<string, string>>;

export const editKeyOf = (rowKey: string, absoluteColumn: number) =>
  `${rowKey}${SEP}${absoluteColumn}`;

/** Teks sel diganti dan `numericMeta`-nya dibuang, agar angka mentah lama tidak menimpa ketikan. */
export function applyEdits(sheet: ParsedSheet, edits: CellEdits): ParsedSheet {
  if (Object.keys(edits).length === 0) return sheet;
  const colStart = sheet.colStart ?? 0;
  const rows = [...sheet.rows];
  const numericMeta = sheet.numericMeta && [...sheet.numericMeta];
  let changed = false;
  rows.forEach((row, index) => {
    const rowKey = rowKeyOf(sheet.sheetName, sheet.rowExcelNumbers?.[index] ?? index + 2);
    for (let col = 0; col < sheet.header.length; col++) {
      const value = edits[editKeyOf(rowKey, colStart + col)];
      if (value === undefined) continue;
      changed = true;
      if (rows[index] === row) rows[index] = [...row];
      (rows[index] as string[])[col] = value;
      const meta = numericMeta?.[index];
      if (numericMeta && meta?.[col]) {
        const copy = [...meta];
        copy[col] = undefined;
        numericMeta[index] = copy;
      }
    }
  });
  return changed ? { ...sheet, rows, ...(numericMeta ? { numericMeta } : {}) } : sheet;
}
