/**
 * Tabel hasil scan di dalam dialog kamera: fungsi murni (tanpa DOM). Aturan serial TIDAK ditulis ulang: pemecahan,
 * normalisasi, dan validasi memakai `splitSerialInput`/`normalizeSerial`/`serialProblem` dari `@shared/serials`
 * (sama dengan penambahan ke draft), dan batas jumlah baris = batas baris draft.
 */
import {
  nextPairSlot,
  normalizeSerial,
  SERIAL_LIMITS,
  type SerialPairMode,
  serialProblem,
  serialsOf,
  splitSerialInput,
  splitSerialPairInput,
} from '@shared/serials';
import type { ScanFeedback } from './scan-feedback';

export interface ScanRow {
  id: string;
  /** Teks yang tampil/diedit (belum tentu ternormalisasi saat sedang diketik). */
  text: string;
  /** SN 2 item pair ('' = menunggu scan); tak ada pada item bukan pair. */
  text2?: string;
}

export const SCAN_TABLE_LIMIT = SERIAL_LIMITS.tableRows;

export type RowProblemKind = 'empty' | 'invalid' | 'duplicate' | 'known' | 'incomplete';

export interface RowProblem {
  kind: RowProblemKind;
  message: string;
}

/** Penanda "serial ini sudah ada di draft pemakai" (menerima serial ternormalisasi). */
export type IsKnown = (serial: string) => boolean;

const PROBLEM_MESSAGE = {
  empty: 'Isi serial dulu, atau hapus baris ini.',
  tooLong: `Terlalu panjang (maks. ${SERIAL_LIMITS.serialMax} karakter).`,
  controlChars: 'Ada karakter yang tidak boleh dipakai.',
  duplicate: 'Sama dengan baris lain di atas.',
  known: 'Sudah ada di draft.',
} as const;

export interface AddScannedOptions {
  /** Sisa kapasitas draft pemakai (jumlah total baris yang masih boleh dimiliki tabel ini); kosong = batas draft. */
  capacity?: number;
}

export type AddScannedReason = 'limit' | null;

/**
 * Menambah hasil bacaan (satu serial, atau banyak serial satu per baris) di akhir tabel. Serial yang sudah ada di
 * tabel atau di draft (`isKnown`) tidak ditambahkan. Umpan balik: `added` bila semua yang baru masuk dan tak ada baris
 * tak sah, `duplicate` bila tak ada yang baru, `rejected` bila ada baris tak sah di payload (serial sah tetap masuk),
 * tak ada serial sah, atau batas baris tercapai (yang masih muat tetap masuk). `reason` = `limit` bila ada yang
 * ditolak karena batas draft.
 */
export function addScanned(
  rows: readonly ScanRow[],
  payload: string,
  isKnown: IsKnown,
  newId: () => string,
  options: AddScannedOptions = {},
): { rows: readonly ScanRow[]; feedback: ScanFeedback; added: string[]; reason: AddScannedReason } {
  const { capacity = SCAN_TABLE_LIMIT } = options;
  const split = splitSerialInput(payload);
  const unchanged = (feedback: ScanFeedback, reason: AddScannedReason = null) => ({
    rows,
    feedback,
    added: [] as string[],
    reason,
  });
  if (split.serials.length === 0) return unchanged('rejected');
  const existing = new Set(rows.map((row) => normalizeSerial(row.text)));
  const fresh = split.serials.filter((serial) => !existing.has(serial) && !isKnown(serial));
  if (fresh.length === 0) return unchanged(split.rejected.length > 0 ? 'rejected' : 'duplicate');
  // Tabel tak boleh melebihi sisa kapasitas draft.
  const room = Math.max(0, Math.min(SCAN_TABLE_LIMIT, capacity) - rows.length);
  const accepted = fresh.slice(0, room);
  if (accepted.length === 0) return unchanged('rejected', 'limit');
  const created = accepted.map((serial) => ({ id: newId(), text: serial }));
  const truncated = accepted.length < fresh.length;
  return {
    rows: [...rows, ...created],
    feedback: truncated || split.rejected.length > 0 ? 'rejected' : 'added',
    added: created.map((row) => row.id),
    reason: truncated ? 'limit' : null,
  };
}

/**
 * Masalah tiap baris (null = sah), satu lewatan (O(n)). Duplikat ditandai pada kemunculan kedua dan seterusnya, jadi
 * yang pertama tetap sah dan cukup satu yang diperbaiki atau dihapus.
 */
export function rowProblems(rows: readonly ScanRow[], isKnown: IsKnown): (RowProblem | null)[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const serial = normalizeSerial(row.text);
    const problem = serialProblem(serial);
    if (problem === 'empty') return { kind: 'empty', message: PROBLEM_MESSAGE.empty };
    if (problem === 'too_long') return { kind: 'invalid', message: PROBLEM_MESSAGE.tooLong };
    if (problem === 'control_chars') {
      return { kind: 'invalid', message: PROBLEM_MESSAGE.controlChars };
    }
    if (seen.has(serial)) return { kind: 'duplicate', message: PROBLEM_MESSAGE.duplicate };
    seen.add(serial);
    if (isKnown(serial)) return { kind: 'known', message: PROBLEM_MESSAGE.known };
    return null;
  });
}

export function hasProblem(rows: readonly ScanRow[], isKnown: IsKnown): boolean {
  return rowProblems(rows, isKnown).some((problem) => problem !== null);
}

export function editRow(rows: readonly ScanRow[], id: string, text: string): ScanRow[] {
  return rows.map((row) => (row.id === id ? { ...row, text } : row));
}

/** Serial ternormalisasi menurut urutan tabel, yang dikirim ke pemakai saat Simpan. */
export function rowsToScan(rows: readonly ScanRow[]): string[] {
  return rows.map((row) => normalizeSerial(row.text));
}

/**
 * Pemakai satu-serial (mis. Lapor Rusak, tanpa tabel): memilih SATU serial dari satu bacaan. Satu serial sah dipakai
 * (baris tak sah di sebelahnya diabaikan); lebih dari satu serial sah ditolak utuh (`many`); tanpa serial sah = `invalid`.
 */
export function pickSingleSerial(
  payload: string,
): { serial: string } | { serial: null; reason: 'many' | 'invalid' } {
  const { serials } = splitSerialInput(payload);
  if (serials.length > 1) return { serial: null, reason: 'many' };
  const [serial] = serials;
  return serial === undefined ? { serial: null, reason: 'invalid' } : { serial };
}

/* ---------------------------------------------------------------------------------------------------------------
 * Item pair (serial dua nomor per unit): tabel hasil scan yang sama dengan baris berpasangan. `ScanRow.text` = SN 1 dan
 * `ScanRow.text2` = SN 2 ('' = menunggu scan). Fungsi di atas tidak berubah (jalur item bukan pair).
 * ------------------------------------------------------------------------------------------------------------- */

export type AddScannedPairReason = AddScannedReason | 'no-slot';

const TAB = '\t';
const PAIR_PROBLEM_MESSAGE = {
  empty: 'Isi SN 1 dulu, atau hapus baris ini.',
  same: 'Kedua serial dalam satu unit tidak boleh sama.',
  incomplete: 'Pasangan belum lengkap.',
} as const;

const pairSlots = (rows: readonly ScanRow[]) =>
  rows.map((row) => ({
    serial: normalizeSerial(row.text),
    serial2: normalizeSerial(row.text2 ?? ''),
  }));

/** Semua nomor (ternormalisasi, tak kosong) di tabel pair. */
function pairNumbers(rows: readonly ScanRow[]): Set<string> {
  const out = new Set<string>();
  for (const slots of pairSlots(rows)) for (const number of serialsOf(slots)) out.add(number);
  return out;
}

/** Slot kosong berikutnya di tabel (`null` = baris baru, atau, pada `columns` fase 2, tak ada yang tersisa). */
export function pairActiveSlot(
  rows: readonly ScanRow[],
  mode: SerialPairMode,
  columnPhase: 1 | 2,
): { row: number; slot: 1 | 2 } | null {
  return nextPairSlot(pairSlots(rows), mode, columnPhase);
}

/** Teks petunjuk "Berikutnya: ..." di atas tabel pair. */
export function pairNextHint(
  rows: readonly ScanRow[],
  mode: SerialPairMode,
  columnPhase: 1 | 2,
): string {
  const slot = pairActiveSlot(rows, mode, columnPhase);
  if (slot) return `Berikutnya: baris ${slot.row + 1}, SN ${slot.slot}`;
  if (mode === 'columns' && columnPhase === 2) return 'Semua SN 2 sudah terisi';
  return 'Berikutnya: baris baru, SN 1';
}

/**
 * Seperti `addScanned` untuk item pair: satu bacaan satu sel mengisi slot kosong berikutnya menurut mode (`pairwise`
 * A1, B1, A2, B2; `columns` semua SN 1 dulu, lalu, setelah fase 2, semua SN 2); baris dua sel = satu unit lengkap.
 * Nomor yang sudah ada di tabel (SN 1 maupun SN 2) atau di draft (`isKnown`) tidak ditambahkan. Kapasitas dihitung per
 * unit (baris). Pada `columns` fase 2 bacaan yang tak punya slot SN 2 kosong ditolak (`no-slot`), bukan jadi baris baru.
 */
export function addScannedPair(
  rows: readonly ScanRow[],
  payload: string,
  isKnown: IsKnown,
  newId: () => string,
  mode: SerialPairMode,
  columnPhase: 1 | 2,
  options: AddScannedOptions = {},
): {
  rows: readonly ScanRow[];
  feedback: ScanFeedback;
  added: string[];
  reason: AddScannedPairReason;
} {
  const cap = Math.min(SCAN_TABLE_LIMIT, options.capacity ?? SCAN_TABLE_LIMIT);
  const split = splitSerialPairInput(payload, 2);
  const next: ScanRow[] = [...rows];
  const known = pairNumbers(rows);
  const added: string[] = [];
  let duplicates = split.duplicates;
  let limited = false;
  let noSlot = false;
  for (const unit of split.units) {
    const numbers = serialsOf(unit);
    if (numbers.some((number) => known.has(number) || isKnown(number))) {
      duplicates++;
      continue;
    }
    if (unit.explicit) {
      if (next.length >= cap) {
        limited = true;
        continue;
      }
      const id = newId();
      next.push({ id, text: unit.serial, text2: unit.serial2 ?? '' });
      for (const number of numbers) known.add(number);
      added.push(id);
      continue;
    }
    const slot = pairActiveSlot(next, mode, columnPhase);
    if (slot !== null) {
      const target = next[slot.row] as ScanRow;
      next[slot.row] =
        slot.slot === 1 ? { ...target, text: unit.serial } : { ...target, text2: unit.serial };
      known.add(unit.serial);
      added.push(target.id);
      continue;
    }
    if (mode === 'columns' && columnPhase === 2) {
      noSlot = true;
      continue;
    }
    if (next.length >= cap) {
      limited = true;
      continue;
    }
    const id = newId();
    next.push({ id, text: unit.serial, text2: '' });
    known.add(unit.serial);
    added.push(id);
  }
  const reason: AddScannedPairReason = limited ? 'limit' : noSlot ? 'no-slot' : null;
  const bad = limited || noSlot || split.rejected.length > 0;
  if (added.length === 0) {
    return {
      rows,
      feedback: !bad && duplicates > 0 ? 'duplicate' : 'rejected',
      added,
      reason,
    };
  }
  return { rows: next, feedback: bad ? 'rejected' : 'added', added, reason };
}

/**
 * Masalah tiap baris tabel pair (null = sah): nomor tak sah, SN 1 kosong, dua nomor sama, nomor ganda terhadap baris di
 * atasnya atau draft, lalu "Pasangan belum lengkap" (SN 2 masih menunggu scan). Satu lewatan.
 */
export function pairRowProblems(rows: readonly ScanRow[], isKnown: IsKnown): (RowProblem | null)[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const first = normalizeSerial(row.text);
    const second = normalizeSerial(row.text2 ?? '');
    const problem = serialProblem(first);
    if (problem === 'empty') return { kind: 'empty', message: PAIR_PROBLEM_MESSAGE.empty };
    if (problem === 'too_long') return { kind: 'invalid', message: PROBLEM_MESSAGE.tooLong };
    if (problem === 'control_chars')
      return { kind: 'invalid', message: PROBLEM_MESSAGE.controlChars };
    if (second !== '') {
      const secondProblem = serialProblem(second);
      if (secondProblem === 'too_long')
        return { kind: 'invalid', message: PROBLEM_MESSAGE.tooLong };
      if (secondProblem === 'control_chars') {
        return { kind: 'invalid', message: PROBLEM_MESSAGE.controlChars };
      }
      if (second === first) return { kind: 'duplicate', message: PAIR_PROBLEM_MESSAGE.same };
    }
    const numbers = serialsOf({ serial: first, serial2: second });
    if (numbers.some((number) => seen.has(number))) {
      return { kind: 'duplicate', message: PROBLEM_MESSAGE.duplicate };
    }
    for (const number of numbers) seen.add(number);
    if (numbers.some((number) => isKnown(number))) {
      return { kind: 'known', message: PROBLEM_MESSAGE.known };
    }
    if (second === '') return { kind: 'incomplete', message: PAIR_PROBLEM_MESSAGE.incomplete };
    return null;
  });
}

/** Mengganti kedua nomor satu baris pair (sudah ternormalisasi oleh field). */
export function editPairRow(
  rows: readonly ScanRow[],
  id: string,
  next: { serial: string; serial2: string },
): ScanRow[] {
  return rows.map((row) =>
    row.id === id ? { ...row, text: next.serial, text2: next.serial2 } : row,
  );
}

/** Satu unit per baris (`SN1 <TAB> SN2`), bentuk yang dipecah `splitSerialPairInput` menjadi unit lengkap. */
export function pairRowsToText(rows: readonly ScanRow[]): string {
  return pairSlots(rows)
    .map((slots) => `${slots.serial}${TAB}${slots.serial2}`)
    .join('\n');
}
