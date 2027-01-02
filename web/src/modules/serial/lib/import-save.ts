/** Aturan halaman impor Serial Number: baris yang ditolak sebelum dikirim dan pembagian kiriman. Murni. */
import type { SerialStickerPick } from '@shared/contract';
import type { EntryOutcome } from '@shared/serial-outcome';
import { normalizeSerial, SERIAL_LIMITS } from '@shared/serials';
import type { Hold } from './import-units';

/** Hasil yang membuat atau mengubah catatan serial; hanya ini yang terkena gerbang Barang Masuk (sama dengan server). */
const CHANGES_RECORD: ReadonlySet<EntryOutcome> = new Set(['create', 'revive', 'recheck', 'move']);

/**
 * Alasan baris belum boleh disimpan, atau `null`. `unit` dari `resolveUnit`; `outcome` `undefined` = belum dipratinjau.
 * Baris yang sudah tercatat (`skip`) tidak dikirim, jadi isian nomornya tidak perlu diputuskan.
 */
export function holdOf({
  unit,
  duplicate,
  recorded2,
  gateReason,
  outcome,
}: {
  unit: Hold | null;
  duplicate: boolean;
  /** SN 2 yang diabaikan ternyata sudah tercatat dan belum disetujui. */
  recorded2: boolean;
  gateReason: string | null;
  outcome: EntryOutcome | undefined;
}): Hold | null {
  if (unit === 'no_item') return unit;
  if (duplicate) return 'duplicate';
  if (outcome === 'skip') return null;
  if (unit) return unit;
  if (recorded2) return 'recorded2';
  if (outcome?.startsWith('refuse')) return 'refused';
  if (outcome && CHANGES_RECORD.has(outcome) && gateReason) return 'refused';
  return outcome === 'choose' ? 'choose' : null;
}

const numbersOf = (row: { serial: string; serial2?: string | undefined }) =>
  [row.serial, row.serial2 ?? ''].map(normalizeSerial).filter(Boolean);

/**
 * Baris yang boleh dikirim sekarang (`rows` urut terbaru dulu): satu baris per serial, dan baris lebih lama menunggu
 * sampai yang lebih baru berjawaban pasti. Kalau tidak, baris lama menulis dulu dan stiker terpotong dua kali.
 */
export function nextWave<
  T extends { clientId: string; serial: string; serial2?: string | undefined },
>(rows: readonly T[], isFinal: (clientId: string) => boolean, tried: ReadonlySet<string>): T[] {
  const held = new Set<string>();
  return rows.filter((row) => {
    if (isFinal(row.clientId)) return false;
    const numbers = numbersOf(row);
    const free = !numbers.some((number) => held.has(number));
    for (const number of numbers) held.add(number);
    return free && !tried.has(row.clientId);
  });
}

/** Potongan yang tidak memuat dua baris bernomor sama (server merantai baris dalam satu permintaan pratinjau). */
export function distinctChunks<T extends { serial: string; serial2?: string | undefined }>(
  rows: readonly T[],
  size: number = SERIAL_LIMITS.batchRows,
): T[][] {
  const chunks: { rows: T[]; numbers: Set<string> }[] = [];
  for (const row of rows) {
    const numbers = numbersOf(row);
    let chunk = chunks.find(
      (entry) => entry.rows.length < size && !numbers.some((number) => entry.numbers.has(number)),
    );
    if (!chunk) {
      chunk = { rows: [], numbers: new Set() };
      chunks.push(chunk);
    }
    chunk.rows.push(row);
    for (const number of numbers) chunk.numbers.add(number);
  }
  return chunks.map((chunk) => chunk.rows);
}

export function importChunks<T>(rows: readonly T[], size: number = SERIAL_LIMITS.batchRows): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < rows.length; start += size) {
    chunks.push(rows.slice(start, start + size));
  }
  return chunks;
}

/** Pilihan stiker satu Item menjadi isi kiriman; `null` = melebihi batas per baris (jangan dipotong diam-diam). */
export function stickerPicks(choice: ReadonlyMap<string, number>): SerialStickerPick[] | null {
  if (choice.size > SERIAL_LIMITS.picksMax) return null;
  return [...choice].map(([stickerId, qty]) => ({ stickerId, qty }));
}

export const TOO_MANY_STICKERS_MESSAGE = `Maksimal ${SERIAL_LIMITS.picksMax} stiker per Tipe; kurangi pilihan stiker`;

/** Dikirim dari tanggal terbaru, agar stiker hanya dipotong sekali untuk serial yang muncul beberapa kali. */
export function newestFirst<T extends { testDate: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => right.testDate.localeCompare(left.testDate));
}

export interface PlannedRow {
  outcome: EntryOutcome;
  currentBuCode?: string | undefined;
}

/** Hasil yang membuat serial tercatat pada tanggal itu, sehingga baris lebih lama dalam berkas tinggal riwayat. */
const WRITES: ReadonlySet<EntryOutcome> = new Set([
  'create',
  'revive',
  'recheck',
  'move',
  'choose',
]);

/**
 * Pratinjau server dibaca per kiriman, jadi serial yang muncul lagi di kiriman lain diputuskan di sini. `rows` urut
 * terbaru dulu, `preview` sejajar dengannya. Baris yang `blocked` tidak dikirim, jadi tidak dihitung menulis.
 */
export function planImport<
  T extends {
    clientId: string;
    serial: string;
    serial2?: string | undefined;
    testDate: string;
  },
>(
  rows: readonly T[],
  preview: readonly (PlannedRow | undefined)[],
  blocked: (row: T, outcome: EntryOutcome) => boolean = () => false,
): Map<string, PlannedRow> {
  const seen = new Map<string, { date: string; outcome: EntryOutcome }>();
  const plan = new Map<string, PlannedRow>();
  rows.forEach((row, index) => {
    const numbers = numbersOf(row);
    const newer = numbers.map((number) => seen.get(number)).find(Boolean);
    const own = preview[index];
    const planned: PlannedRow | undefined =
      newer && WRITES.has(newer.outcome) && own?.outcome !== 'skip'
        ? { outcome: newer.date === row.testDate ? 'skip' : 'history' }
        : own;
    if (!planned) return;
    plan.set(row.clientId, planned);
    // Yang dilewati tidak dikirim, jadi tidak menutupi baris berikutnya.
    if (newer || planned.outcome === 'skip' || blocked(row, planned.outcome)) return;
    for (const number of numbers)
      seen.set(number, { date: row.testDate, outcome: planned.outcome });
  });
  return plan;
}

export type SameDate = 'keep' | 'move';

/** Baris bertanggal sama di BU beda mengikuti pilihan pengguna; tanpa pilihan tetap `choose`. */
export function chosenOutcome(outcome: EntryOutcome, choice: SameDate | ''): EntryOutcome {
  if (outcome !== 'choose' || choice === '') return outcome;
  return choice === 'keep' ? 'history' : 'move';
}

const SENDABLE: ReadonlySet<EntryOutcome> = new Set([
  'create',
  'revive',
  'recheck',
  'move',
  'history',
]);
export const isSendable = (outcome: EntryOutcome) => SENDABLE.has(outcome);

export interface ImportSummary {
  created: number;
  moved: number;
  updated: number;
  history: number;
  skipped: number;
  unchosen: number;
}

export function summarizeImport(outcomes: readonly EntryOutcome[]): ImportSummary {
  const count = (...wanted: EntryOutcome[]) =>
    outcomes.filter((outcome) => wanted.includes(outcome)).length;
  return {
    created: count('create', 'revive'),
    moved: count('move'),
    updated: count('recheck'),
    history: count('history'),
    skipped: count('skip', 'refuse-recorded', 'refuse-case', 'refuse-broken'),
    unchosen: count('choose'),
  };
}
