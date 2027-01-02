/** Nomor akhir tiap baris impor menurut jumlah serial per unit Tipenya, dan alasan baris ditahan. Murni. */
import { normalizeSerial, serialProblem } from '@shared/serials';
import { isScientificNotationText } from '@/modules/arrival/lib/read-sheet';
import { type SheetRow, secondSerialText } from './sheet-import';

export interface Decision {
  typed2?: string;
  swap?: 'swapped' | 'as-is';
  keepRecorded?: true;
}

/** `recorded2`, `refused`, dan `choose` ditentukan halaman dari pratinjau server. */
export type Hold =
  | 'no_item'
  | 'missing2'
  | 'same'
  | 'bad2'
  | 'swap'
  | 'recorded2'
  | 'duplicate'
  | 'refused'
  | 'choose';

export interface Unit {
  serial: string;
  serial2?: string;
  /** SN 2 yang diabaikan (Tipe satu nomor). */
  dropped2?: string;
  from2: boolean;
  hold: Hold | null;
}

const isHexMac = (text: string) => /^[0-9A-F]{12}$/.test(text) && /[A-F]/.test(text);
const isBad = (number: string) =>
  isScientificNotationText(number) || serialProblem(number) !== null;

export function resolveUnit(
  row: Pick<SheetRow, 'first' | 'second' | 'firstMac' | 'secondMac' | 'secondBad'>,
  serialCount: 1 | 2 | undefined,
  decision: Decision,
): Unit {
  const { first, second } = row;
  const serial = first || second;
  const from2 = first === '';
  const other = first && second && second !== first ? second : undefined;

  if (serialCount === undefined) {
    return { serial, ...(other ? { serial2: other } : {}), from2, hold: 'no_item' };
  }
  if (serialCount === 1) {
    if (!other) return { serial, from2, hold: null };
    if (!row.firstMac || (row.secondMac ?? isHexMac(other))) {
      return { serial, dropped2: other, from2, hold: null };
    }
    if (decision.swap === 'swapped') {
      const bad = row.secondBad || isBad(other);
      return { serial: other, dropped2: serial, from2: true, hold: bad ? 'bad2' : null };
    }
    return { serial, dropped2: other, from2, hold: decision.swap === 'as-is' ? null : 'swap' };
  }

  const typed = normalizeSerial(secondSerialText(decision.typed2 ?? ''));
  const pair = typed || (from2 ? '' : second);
  if (!pair) return { serial, from2, hold: 'missing2' };
  if (pair === serial) return { serial, from2, hold: 'same' };
  const bad = (!typed && row.secondBad) || isBad(pair);
  return { serial, serial2: pair, from2, hold: bad ? 'bad2' : null };
}

const numbersOf = (unit: Pick<Unit, 'serial' | 'serial2'>) =>
  [unit.serial, unit.serial2].filter((number): number is string => !!number);

/** `rowKey` kemunculan kedua dan seterusnya (nomor akhir sama pada tanggal sama). Baris diabaikan jangan dikirim ke sini. */
export function markDuplicates<T extends { key: string; testDate: string }>(
  rows: readonly (T & Unit)[],
): ReadonlySet<string> {
  const seen = new Set<string>();
  const out = new Set<string>();
  for (const row of rows) {
    const keys = numbersOf(row).map((number) => `${number}|${row.testDate}`);
    if (keys.some((key) => seen.has(key))) out.add(row.key);
    else for (const key of keys) seen.add(key);
  }
  return out;
}

/** Nomor SN 2 diabaikan yang harus ditanyakan ke server apakah sudah tercatat, sekali per nomor. */
export function recordedProbes(
  units: readonly (Unit & { testDate: string })[],
): { serial: string; testDate: string }[] {
  const out = new Map<string, string>();
  for (const unit of units) {
    const number = unit.dropped2;
    // Nomor tak sah menolak seluruh permintaan pratinjau, dan tidak mungkin sudah tercatat.
    if (number && serialProblem(number) === null && !out.has(number))
      out.set(number, unit.testDate);
  }
  return [...out].map(([serial, testDate]) => ({ serial, testDate }));
}
