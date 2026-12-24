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
const REQUIRED_ROLES: readonly ('serial' | 'sku')[] = ['serial', 'sku'];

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
 * Mengembalikan pesan masalah pemetaan kolom, atau `null` bila `serial` dan `sku` dipilih tepat satu kali
 * serta `carton` dan `serial2` (opsional) paling banyak satu kali.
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

/** Satu baris file yang dilewati saat ekstraksi, untuk ditampilkan di daftar masalah. */
export interface ImportProblem {
  kind: 'invalid' | 'duplicate';
  /** Nomor baris Excel 1-berbasis. */
  excelRow: number;
  /** Nilai sel bermasalah (serial, SKU, atau Carton ID). */
  value: string;
  reason: string;
}

/** Jumlah unit (baris file; serial pair = satu unit) per carton untuk satu SKU, hanya carton ber-ID. */
export interface SkuCartonUnits {
  key: string;
  sku: string;
  units: number[];
}

export interface SkuRowCount {
  /** Teks SKU bersih pertama yang ditemukan (kode negara sudah dibuang). */
  sku: string;
  /** Jumlah serial untuk SKU ini (baris serial pair dihitung 2). */
  count: number;
}

export type LongNumberWarningKind = 'precision' | 'scientific-text';

/** Peringatan non-pemblokir untuk sel angka panjang (>= 1e15 / skala terpotong) atau notasi ilmiah pada kolom terpilih. */
export interface LongNumberWarning {
  role: ActiveColumnRole;
  columnName: string;
  excelRow: number;
  address: string;
  kind: LongNumberWarningKind;
  /** Nilai akhir sel untuk contoh pada teks peringatan. */
  value: string;
}

const DEFAULT_MAX_WARNING_EXAMPLES = 3;
const MAX_EXAMPLE_VALUE_LEN = 30;

function formatExampleValue(value: string): string {
  const chars = [...value];
  return chars.length <= MAX_EXAMPLE_VALUE_LEN
    ? value
    : `${chars.slice(0, MAX_EXAMPLE_VALUE_LEN - 1).join('')}…`;
}

/**
 * Memilih maksimal `max` contoh peringatan secara round-robin antar kolom berbeda
 * agar setiap kolom yang bermasalah terwakili di pratinjau peringatan.
 */
export function pickLongNumberExamples(
  warnings: readonly LongNumberWarning[],
  max = DEFAULT_MAX_WARNING_EXAMPLES,
): LongNumberWarning[] {
  if (warnings.length <= max) return [...warnings];
  const buckets: LongNumberWarning[][] = [];
  const bucketIndexByKey = new Map<string, number>();

  for (const warning of warnings) {
    const key = `${warning.role}\x1f${warning.columnName}`;
    let idx = bucketIndexByKey.get(key);
    if (idx === undefined) {
      idx = buckets.length;
      bucketIndexByKey.set(key, idx);
      buckets.push([]);
    }
    buckets[idx]?.push(warning);
  }

  const picked: LongNumberWarning[] = [];
  let depth = 0;
  while (picked.length < max) {
    let added = false;
    for (const bucket of buckets) {
      const item = bucket[depth];
      if (item) {
        picked.push(item);
        added = true;
        if (picked.length >= max) break;
      }
    }
    if (!added) break;
    depth++;
  }
  return picked;
}

/** Memformat maksimal `max` contoh sel peringatan (dipilih round-robin per kolom) beserta sisa sel lain. */
export function formatLongNumberExamples(
  warnings: readonly LongNumberWarning[],
  max = DEFAULT_MAX_WARNING_EXAMPLES,
): string {
  const picked = pickLongNumberExamples(warnings, max);
  const examples = picked
    .map((w) => {
      const val = w.value.trim() !== '' ? `: ${formatExampleValue(w.value)}` : '';
      return `Kolom "${w.columnName}" baris ${w.excelRow} (${w.address}${val})`;
    })
    .join(', ');
  const remaining = warnings.length - picked.length;
  return remaining > 0 ? `${examples}, dan ${remaining} sel lain` : examples;
}

/**
 * Menyusun judul dan uraian peringatan non-pemblokir untuk Langkah 1 dan Langkah 2:
 * memuat jumlah sel, daftar nama kolom unik, maks. 3 contoh round-robin, serta membedakan
 * risiko presisi angka panjang (`precision`), teks notasi ilmiah (`scientific-text`), atau campuran.
 */
export function describeLongNumberWarnings(
  warnings: readonly LongNumberWarning[],
  step: 'columns' | 'entry',
): { title: string; description: string } | null {
  if (warnings.length === 0) return null;

  const hasPrecision = warnings.some((w) => w.kind === 'precision');
  const hasScientific = warnings.some((w) => w.kind === 'scientific-text');
  const columns = [...new Set(warnings.map((w) => w.columnName))].join(', ');
  const examples = formatLongNumberExamples(warnings);
  const suffix =
    step === 'columns'
      ? 'Anda tetap bisa melanjutkan, tetapi periksa datanya sebelum menyimpan.'
      : 'Anda tetap bisa menyimpan, tetapi periksa datanya lebih dulu.';

  if (hasPrecision && hasScientific) {
    return {
      title: 'Periksa nilai angka panjang dan notasi ilmiah',
      description: `Ada ${warnings.length} sel angka panjang atau notasi ilmiah di kolom ${columns} yang nilainya mungkin sudah berubah atau digit aslinya hilang (${examples}). ${suffix}`,
    };
  }
  if (hasScientific) {
    return {
      title: 'Periksa nilai notasi ilmiah',
      description: `Ada ${warnings.length} sel berbentuk notasi ilmiah di kolom ${columns} yang digit aslinya mungkin sudah hilang (${examples}). ${suffix}`,
    };
  }
  return {
    title: 'Periksa nilai angka panjang',
    description: `Ada ${warnings.length} sel angka panjang di kolom ${columns} yang presisinya mungkin sudah berubah (${examples}). ${suffix}`,
  };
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
  /** Baris yang dilewati (tidak sah/ganda) beserta alasannya, urut baris. */
  problems: ImportProblem[];
  /** Unit per carton per SKU (dasar perhitungan Qty/Unit per carton). */
  cartonUnits: SkuCartonUnits[];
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

  if (serialIdx < 0 || skuIdx < 0) {
    return {
      rows: [],
      serialCount: 0,
      skuCounts: [],
      cartonCount: 0,
      duplicateCount: 0,
      invalidCount: 0,
      problems: [],
      cartonUnits: [],
      longNumberWarnings: [],
    };
  }

  const activeCols: Array<{ colIndex: number; role: ActiveColumnRole }> = [
    { colIndex: serialIdx, role: 'serial' as const },
    { colIndex: skuIdx, role: 'sku' as const },
    ...(cartonIdx >= 0 ? [{ colIndex: cartonIdx, role: 'carton' as const }] : []),
    ...(serial2Idx >= 0 ? [{ colIndex: serial2Idx, role: 'serial2' as const }] : []),
  ].sort((a, b) => a.colIndex - b.colIndex);

  const rows: ParsedImportRow[] = [];
  const seenSerials = new Set<string>();
  const cartons = new Set<string>();
  const skuMap = new Map<string, SkuRowCount>();
  const problems: ImportProblem[] = [];
  const firstExcelRowOfSerial = new Map<string, number>();
  const cartonUnitsBySku = new Map<string, { sku: string; byCarton: Map<string, number> }>();
  const skusOfCarton = new Map<string, Set<string>>();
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
      let warningKind: LongNumberWarningKind | null = null;

      if (meta) {
        const resolved = resolveNumericMeta(meta, {
          stripTrailingZeroDecimals: role !== 'sku',
          checkScaledFormat: role !== 'sku',
        });
        text = resolved.text;
        if (resolved.precisionRisk) {
          warningKind = 'precision';
        }
      } else {
        text = cells[colIndex] ?? '';
      }

      if (text !== '' && isScientificNotationText(text)) {
        warningKind = 'scientific-text';
      }

      if (warningKind !== null) {
        const { excelRow, address } = sheetCellLocation(sheet, rowIndex, colIndex);
        longNumberWarnings.push({
          role,
          columnName: columnDisplayName(sheet, colIndex),
          excelRow,
          address,
          kind: warningKind,
          value: text,
        });
      }

      if (role === 'serial') rawSerial = text;
      else if (role === 'sku') rawSku = text;
      else if (role === 'carton') rawCarton = text;
      else rawSerial2 = text;
    }

    const excelRow = sheet.rowExcelNumbers?.[rowIndex] ?? rowIndex + 2;
    const addProblem = (kind: ImportProblem['kind'], value: string, reason: string) => {
      problems.push({ kind, excelRow, value, reason });
    };

    const sku = stripCountryCode(stripControlChars(rawSku));
    const key = skuKeyOf(sku);
    if (sku === '' || key === '') {
      invalidCount++;
      addProblem('invalid', rawSku.trim(), 'SKU kosong');
      continue;
    }
    if ([...sku].length > ARRIVAL_LIMITS.skuMax) {
      invalidCount++;
      addProblem('invalid', sku, `SKU lebih dari ${ARRIVAL_LIMITS.skuMax} karakter`);
      continue;
    }

    const cartonId = stripControlChars(rawCarton);
    if ([...cartonId].length > ARRIVAL_LIMITS.cartonMax) {
      invalidCount++;
      addProblem('invalid', cartonId, `Carton ID lebih dari ${ARRIVAL_LIMITS.cartonMax} karakter`);
      continue;
    }

    const validSerials: string[] = [];

    const takeSerial = (raw: string) => {
      const norm = normalizeSerial(raw);
      const problem = serialProblem(norm);
      if (problem !== null) {
        invalidCount++;
        addProblem('invalid', raw.trim(), SERIAL_PROBLEM_TEXT[problem]);
      } else if (seenSerials.has(norm)) {
        duplicateCount++;
        addProblem(
          'duplicate',
          norm,
          `Serial ganda, sudah ada di baris ${firstExcelRowOfSerial.get(norm) ?? '?'}`,
        );
      } else {
        seenSerials.add(norm);
        firstExcelRowOfSerial.set(norm, excelRow);
        validSerials.push(norm);
      }
    };
    takeSerial(rawSerial);
    if (!isEmptySerial2(rawSerial2)) takeSerial(rawSerial2);

    if (validSerials.length === 0) continue;

    if (cartonId !== '') cartons.add(cartonId);

    const [firstSerial, secondSerial] = validSerials as [string, string | undefined];
    const addedSerials = validSerials.length;
    serialCount += addedSerials;

    const existingSku = skuMap.get(key);
    if (existingSku) existingSku.count += addedSerials;
    else skuMap.set(key, { sku, count: addedSerials });

    if (cartonId !== '') {
      let entry = cartonUnitsBySku.get(key);
      if (!entry) {
        entry = { sku, byCarton: new Map() };
        cartonUnitsBySku.set(key, entry);
      }
      entry.byCarton.set(cartonId, (entry.byCarton.get(cartonId) ?? 0) + 1);
      const skusHere = skusOfCarton.get(cartonId) ?? new Set<string>();
      skusHere.add(key);
      skusOfCarton.set(cartonId, skusHere);
    }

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
    problems,
    // Carton campuran (lebih dari satu SKU) tak dipakai sebagai dasar Qty/Unit per carton.
    cartonUnits: [...cartonUnitsBySku].map(([key, entry]) => ({
      key,
      sku: entry.sku,
      units: [...entry.byCarton]
        .filter(([cartonId]) => (skusOfCarton.get(cartonId)?.size ?? 0) <= 1)
        .map(([, units]) => units),
    })),
    longNumberWarnings,
  };
}

const SERIAL_PROBLEM_TEXT = {
  empty: 'Serial kosong',
  too_long: 'Serial terlalu panjang',
  control_chars: 'Serial memuat karakter kontrol',
} as const;

export interface BoxSizeCandidate {
  /** Unit per carton. */
  value: number;
  /** Jumlah carton yang berisi `value` unit. */
  cartons: number;
}

export interface BoxSizeStat {
  /** Nilai terbanyak (seri: yang lebih besar). */
  dominant: number;
  /** Semua nilai berbeda, terbanyak dulu. */
  candidates: BoxSizeCandidate[];
}

/** Batas atas pcs per kardus yang diterima server (`WAREHOUSE_BOX_LIMITS.sizeMax`). */
const BOX_SIZE_MAX = 1000;

/** Nilai unit/carton dominan dan semua nilai berbeda dari daftar unit per carton; `null` bila tak ada carton. */
export function boxSizeStat(units: readonly number[]): BoxSizeStat | null {
  const counts = new Map<number, number>();
  for (const unit of units) {
    if (unit < 1 || unit > BOX_SIZE_MAX) continue;
    counts.set(unit, (counts.get(unit) ?? 0) + 1);
  }
  const candidates = [...counts]
    .map(([value, cartons]) => ({ value, cartons }))
    .sort((a, b) => b.cartons - a.cartons || b.value - a.value);
  const dominant = candidates[0];
  return dominant ? { dominant: dominant.value, candidates } : null;
}
