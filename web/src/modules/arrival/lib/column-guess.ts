import { ARRIVAL_LIMITS, isEmptySerial2, skuKeyOf, stripCountryCode } from '@shared/arrival';
import type { ImportArrivalRowInput } from '@shared/contract';
import { normalizeSerial, serialProblem } from '@shared/serials';
import { stripControlChars } from '@shared/text';
import {
  isScientificNotationText,
  type ParsedSheet,
  resolveNumericMeta,
  sheetCellLocation,
} from './read-sheet';

export type ColumnRole = 'serial' | 'sku' | 'carton' | 'serial2' | 'ignore';
export type ActiveColumnRole = Exclude<ColumnRole, 'ignore'>;

export const COLUMN_ROLE_LABELS: Record<ColumnRole, string> = {
  serial: 'Serial',
  sku: 'Tipe (SKU)',
  carton: 'Carton ID',
  serial2: 'Serial 2 (opsional)',
  ignore: 'Abaikan',
};

export const COLUMN_ROLE_OPTIONS: ReadonlyArray<{ value: ColumnRole; label: string }> = [
  { value: 'serial', label: COLUMN_ROLE_LABELS.serial },
  { value: 'sku', label: COLUMN_ROLE_LABELS.sku },
  { value: 'carton', label: COLUMN_ROLE_LABELS.carton },
  { value: 'serial2', label: COLUMN_ROLE_LABELS.serial2 },
  { value: 'ignore', label: COLUMN_ROLE_LABELS.ignore },
];

const UNIQUE_ROLES: readonly ActiveColumnRole[] = ['serial', 'sku', 'carton', 'serial2'];
const REQUIRED_ROLES: readonly ('serial' | 'sku' | 'carton')[] = ['serial', 'sku', 'carton'];

/**
 * Menebak peran kolom awal dari nama header:
 * `mac`/`serial` -> `serial`, `sku`/`type`/`model` -> `sku`, `carton` -> `carton`, lainnya `ignore`.
 * Peran unik tidak diberikan dua kali.
 */
export function guessColumns(header: readonly string[]): ColumnRole[] {
  const used = new Set<ColumnRole>();
  return header.map((name) => {
    const lower = name.toLowerCase();
    if (!used.has('serial') && (lower.includes('mac') || lower.includes('serial'))) {
      used.add('serial');
      return 'serial';
    }
    if (
      !used.has('sku') &&
      (lower.includes('sku') || lower.includes('type') || lower.includes('model'))
    ) {
      used.add('sku');
      return 'sku';
    }
    if (!used.has('carton') && lower.includes('carton')) {
      used.add('carton');
      return 'carton';
    }
    return 'ignore';
  });
}

/**
 * Mengembalikan pesan masalah pemetaan kolom, atau `null` bila `serial`, `sku`, dan `carton`
 * masing-masing dipilih tepat satu kali dan `serial2` paling banyak satu kali.
 */
export function mappingProblem(roles: readonly ColumnRole[]): string | null {
  const counts: Record<ColumnRole, number> = {
    serial: 0,
    sku: 0,
    carton: 0,
    serial2: 0,
    ignore: 0,
  };
  for (const role of roles) counts[role]++;

  const duplicated = UNIQUE_ROLES.filter((role) => counts[role] > 1);
  if (duplicated.length > 0) {
    const names = duplicated.map((role) => COLUMN_ROLE_LABELS[role]).join(', ');
    return `Kolom ${names} hanya boleh dipilih satu kali.`;
  }

  const missing = REQUIRED_ROLES.filter((role) => counts[role] === 0);
  if (missing.length > 0) {
    const names = missing.map((role) => COLUMN_ROLE_LABELS[role]).join(', ');
    return `Pilih kolom ${names} lebih dulu.`;
  }

  return null;
}

export interface ParsedImportRow extends ImportArrivalRowInput {
  serial: string;
  serial2?: string;
  sku: string;
  cartonId: string;
}

export interface SkuRowCount {
  /** Teks SKU bersih pertama yang ditemukan (kode negara sudah dibuang). */
  sku: string;
  /** Jumlah serial untuk SKU ini (baris serial pair dihitung 2). */
  count: number;
}

export type LongNumberWarningKind = 'precision' | 'scientific-text';

/** Peringatan non-pemblokir untuk sel angka panjang (>= 1e15) atau teks notasi ilmiah (mis. CSV) pada kolom terpilih. */
export interface LongNumberWarning {
  role: ActiveColumnRole;
  columnName: string;
  excelRow: number;
  address: string;
  kind: LongNumberWarningKind;
}

export interface ExtractedArrivalData {
  rows: ParsedImportRow[];
  /** Jumlah total serial (baris dengan `serial2` dihitung 2). */
  serialCount: number;
  /** Daftar SKU unik (setelah kode negara dibuang) beserta jumlah serialnya, urut kemunculan. */
  skuCounts: SkuRowCount[];
  /** Jumlah Carton ID unik tidak kosong. */
  cartonCount: number;
  /** Jumlah baris yang dilewati karena serial duplikat dalam file. */
  duplicateCount: number;
  /** Jumlah baris yang dilewati karena serial/SKU tidak sah. */
  invalidCount: number;
  /** Peringatan sel angka >= 1e15 atau teks notasi ilmiah pada kolom aktif (tidak memblokir impor). */
  longNumberWarnings: LongNumberWarning[];
}

function columnDisplayName(sheet: ParsedSheet, colIndex: number): string {
  const raw = sheet.header[colIndex]?.trim() ?? '';
  return raw !== '' ? raw : `Kolom ${colIndex + 1}`;
}

/**
 * Mengekstrak baris impor bersih dari lembar dan pemetaan kolom yang valid.
 * - Normalisasi sel angka mempertimbangkan peran kolom: akhiran desimal nol (`5.0` -> `5`, `788123456780.00` -> `788123456780`)
 *   hanya dihapus pada kolom Serial/Serial 2/Carton dan dipertahankan pada kolom SKU.
 * - Sel angka `>= 1e15` memakai digit eksak `BigInt(Math.trunc(v)).toString()` dengan peringatan `precision` (tidak memblokir).
 * - Sel teks/CSV berbentuk notasi ilmiah utuh dipakai apa adanya dengan peringatan `scientific-text` (tidak memblokir).
 * - Serial dan Serial 2 diproses secara independen dengan `normalizeSerial`; placeholder kosong pada Serial 2 diabaikan.
 * - Panjang SKU dan Carton ID dihitung dalam code point (`[...text].length`) menyamai server.
 */
export function extractArrivalRows(
  sheet: ParsedSheet,
  roles: readonly ColumnRole[],
): ExtractedArrivalData {
  const serialIdx = roles.indexOf('serial');
  const skuIdx = roles.indexOf('sku');
  const cartonIdx = roles.indexOf('carton');
  const serial2Idx = roles.indexOf('serial2');

  if (serialIdx < 0 || skuIdx < 0 || cartonIdx < 0) {
    return {
      rows: [],
      serialCount: 0,
      skuCounts: [],
      cartonCount: 0,
      duplicateCount: 0,
      invalidCount: 0,
      longNumberWarnings: [],
    };
  }

  const activeCols: Array<{ colIndex: number; role: ActiveColumnRole }> = [
    { colIndex: serialIdx, role: 'serial' as const },
    { colIndex: skuIdx, role: 'sku' as const },
    { colIndex: cartonIdx, role: 'carton' as const },
    ...(serial2Idx >= 0 ? [{ colIndex: serial2Idx, role: 'serial2' as const }] : []),
  ].sort((a, b) => a.colIndex - b.colIndex);

  const rows: ParsedImportRow[] = [];
  const seenSerials = new Set<string>();
  const cartons = new Set<string>();
  const skuMap = new Map<string, SkuRowCount>();
  const longNumberWarnings: LongNumberWarning[] = [];
  let serialCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  for (let rowIndex = 0; rowIndex < sheet.rows.length; rowIndex++) {
    const cells = sheet.rows[rowIndex] ?? [];
    const rowMeta = sheet.numericMeta?.[rowIndex];

    let rawSerial = '';
    let rawSku = '';
    let rawCarton = '';
    let rawSerial2 = '';

    for (const { colIndex, role } of activeCols) {
      const meta = rowMeta?.[colIndex];
      let text: string;

      if (meta) {
        const resolved = resolveNumericMeta(meta, { stripTrailingZeroDecimals: role !== 'sku' });
        text = resolved.text;
        if (resolved.precisionRisk) {
          const { excelRow, address } = sheetCellLocation(sheet, rowIndex, colIndex);
          longNumberWarnings.push({
            role,
            columnName: columnDisplayName(sheet, colIndex),
            excelRow,
            address,
            kind: 'precision',
          });
        }
      } else {
        text = cells[colIndex] ?? '';
        if (text !== '' && isScientificNotationText(text)) {
          const { excelRow, address } = sheetCellLocation(sheet, rowIndex, colIndex);
          longNumberWarnings.push({
            role,
            columnName: columnDisplayName(sheet, colIndex),
            excelRow,
            address,
            kind: 'scientific-text',
          });
        }
      }

      if (role === 'serial') rawSerial = text;
      else if (role === 'sku') rawSku = text;
      else if (role === 'carton') rawCarton = text;
      else rawSerial2 = text;
    }

    const sku = stripCountryCode(stripControlChars(rawSku));
    const key = skuKeyOf(sku);
    if (sku === '' || key === '' || [...sku].length > ARRIVAL_LIMITS.skuMax) {
      invalidCount++;
      continue;
    }

    const cartonId = stripControlChars(rawCarton);
    if ([...cartonId].length > ARRIVAL_LIMITS.cartonMax) {
      invalidCount++;
      continue;
    }

    const validSerials: string[] = [];

    const norm1 = normalizeSerial(rawSerial);
    if (serialProblem(norm1) !== null) {
      invalidCount++;
    } else if (seenSerials.has(norm1)) {
      duplicateCount++;
    } else {
      seenSerials.add(norm1);
      validSerials.push(norm1);
    }

    if (!isEmptySerial2(rawSerial2)) {
      const norm2 = normalizeSerial(rawSerial2);
      if (serialProblem(norm2) !== null) {
        invalidCount++;
      } else if (seenSerials.has(norm2)) {
        duplicateCount++;
      } else {
        seenSerials.add(norm2);
        validSerials.push(norm2);
      }
    }

    if (validSerials.length === 0) continue;

    if (cartonId !== '') cartons.add(cartonId);

    const [firstSerial, secondSerial] = validSerials as [string, string | undefined];
    const addedSerials = validSerials.length;
    serialCount += addedSerials;

    const existingSku = skuMap.get(key);
    if (existingSku) existingSku.count += addedSerials;
    else skuMap.set(key, { sku, count: addedSerials });

    rows.push(
      secondSerial !== undefined
        ? { serial: firstSerial, serial2: secondSerial, sku, cartonId }
        : { serial: firstSerial, sku, cartonId },
    );
  }

  return {
    rows,
    serialCount,
    skuCounts: [...skuMap.values()],
    cartonCount: cartons.size,
    duplicateCount,
    invalidCount,
    longNumberWarnings,
  };
}
