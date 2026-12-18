import { ARRIVAL_LIMITS, isEmptySerial2, skuKeyOf, stripCountryCode } from '@shared/arrival';
import type { ImportArrivalRowInput } from '@shared/contract';
import { normalizeSerial, serialProblem } from '@shared/serials';
import { stripControlChars } from '@shared/text';
import type { ParsedSheet } from './read-sheet';

export type ColumnRole = 'serial' | 'sku' | 'carton' | 'serial2' | 'ignore';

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

const UNIQUE_ROLES: readonly Exclude<ColumnRole, 'ignore'>[] = [
  'serial',
  'sku',
  'carton',
  'serial2',
];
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
  /** Pesan error bila kolom terpilih (Serial, Serial 2, SKU, atau Carton ID) memuat angka >= 16 digit yang kehilangan presisi di Excel. */
  unsafeNumericError: string | null;
}

/**
 * Memeriksa apakah kolom yang dipilih untuk impor (Serial, Serial 2, SKU, atau Carton ID)
 * memuat sel angka >= 16 digit yang presisinya bisa berubah di Excel. Kolom yang diabaikan tetap boleh.
 */
export function unsafeNumericSerialProblem(
  sheet: ParsedSheet,
  roles: readonly ColumnRole[],
): string | null {
  const unsafe = sheet.unsafeNumericCells;
  if (!unsafe || unsafe.length === 0) return null;
  const matches = unsafe.filter((cell) => {
    const role = roles[cell.colIndex];
    return role !== undefined && role !== 'ignore';
  });
  const first = matches[0];
  if (!first) return null;
  const rawHeader = sheet.header[first.colIndex]?.trim() ?? '';
  const colName = rawHeader !== '' ? rawHeader : `Kolom ${first.colIndex + 1}`;
  const extra = matches.length > 1 ? ` (dan ${matches.length - 1} sel lain)` : '';
  return `Kolom "${colName}" baris ${first.excelRow} (sel ${first.address}) memuat angka 16 digit atau lebih yang presisinya bisa berubah di Excel${extra}. Ubah kolom itu menjadi teks di Excel lalu impor ulang.`;
}

/**
 * Mengekstrak baris impor bersih dari lembar dan pemetaan kolom yang valid.
 * Serial dan Serial 2 diproses secara independen dengan `normalizeSerial` (menyamai server);
 * placeholder kosong pada Serial 2 diabaikan; karakter kontrol/bidi pada SKU dan Carton ID dibersihkan
 * lewat `stripControlChars`, lalu kode negara dibuang dari SKU (`stripCountryCode`).
 * Panjang SKU dan Carton ID dihitung dalam code point (`[...text].length`) menyamai server.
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
      unsafeNumericError: null,
    };
  }

  const unsafeNumericError = unsafeNumericSerialProblem(sheet, roles);
  if (unsafeNumericError !== null) {
    return {
      rows: [],
      serialCount: 0,
      skuCounts: [],
      cartonCount: 0,
      duplicateCount: 0,
      invalidCount: 0,
      unsafeNumericError,
    };
  }

  const rows: ParsedImportRow[] = [];
  const seenSerials = new Set<string>();
  const cartons = new Set<string>();
  const skuMap = new Map<string, SkuRowCount>();
  let serialCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  for (const cells of sheet.rows) {
    const rawSerial = cells[serialIdx] ?? '';
    const rawSku = cells[skuIdx] ?? '';
    const rawCarton = cells[cartonIdx] ?? '';
    const rawSerial2 = serial2Idx >= 0 ? (cells[serial2Idx] ?? '') : '';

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
    skuCounts: Array.from(skuMap.values()),
    cartonCount: cartons.size,
    duplicateCount,
    invalidCount,
    unsafeNumericError: null,
  };
}
