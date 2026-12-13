import type { WarehouseSerialDto, WarehouseSubmitRow } from '@shared/contract';
import { serialsOf } from '@shared/serials';
import { newUuid } from '@/lib/uuid';
import { trimSnapshot, type WarehouseDraft, type WarehouseDraftRow } from './draft-store';
import { rowTestDate } from './warnings';

/** Kunci baris di tabel/pilihan: id serial (sudah ada) atau `new:<clientId>` (draf baru). */
export function rowKey(row: WarehouseDraftRow): string {
  return row.kind === 'existing' ? row.id : `new:${row.clientId}`;
}

export function makeExistingRow(snapshot: WarehouseSerialDto): WarehouseDraftRow {
  return {
    kind: 'existing',
    id: snapshot.id,
    serial: snapshot.serial,
    ...(snapshot.serial2 ? { serial2: snapshot.serial2 } : {}),
    snapshot: trimSnapshot(snapshot),
  };
}

export interface NewRowDefaults {
  serial: string;
  /** Nomor ke-2 unit berpasangan (kosong = belum ada). */
  serial2?: string;
  itemId: string;
  buId: string;
  locationId: string;
  testDate: string;
}

/** Baris baru: `clientId` dibuat SEKALI di sini dan dipakai ulang selamanya (kunci idempoten server). */
export function makeNewRow(defaults: NewRowDefaults): WarehouseDraftRow {
  const { serial2, ...rest } = defaults;
  return { kind: 'new', clientId: newUuid(), ...rest, ...(serial2 ? { serial2 } : {}) };
}

/** Semua nomor (ke-1 dan ke-2) yang dipegang baris draf: satu baris = satu unit. */
export const rowNumbers = (row: Pick<WarehouseDraftRow, 'serial' | 'serial2'>): string[] =>
  serialsOf(row);

/** Tambah baris di AKHIR (urutan scan = urutan `seq` dan clipboard); unit yang nomornya sudah ada diabaikan. */
export function addRow(
  rows: readonly WarehouseDraftRow[],
  row: WarehouseDraftRow,
): readonly WarehouseDraftRow[] {
  const wanted = rowNumbers(row);
  if (rows.some((existing) => rowNumbers(existing).some((number) => wanted.includes(number)))) {
    return rows;
  }
  return [...rows, row];
}

/** Baris BARU dari item pair yang belum punya nomor ke-2 (menahan Simpan sampai dilengkapi atau dikeluarkan). */
export function incompletePairRows(
  rows: readonly WarehouseDraftRow[],
  pairItem: boolean,
): WarehouseDraftRow[] {
  if (!pairItem) return [];
  return rows.filter((row) => row.kind === 'new' && !row.serial2);
}

export function removeRows(
  rows: readonly WarehouseDraftRow[],
  keys: ReadonlySet<string>,
): WarehouseDraftRow[] {
  return rows.filter((row) => !keys.has(rowKey(row)));
}

/**
 * Isian yang menahan scan. Hanya Item: BU, Lokasi, dan Tanggal uji adalah chip FILTER (boleh kosong); serial baru yang
 * belum punya lokasi atau tanggal uji melengkapinya di dialog Simpan.
 */
export type MissingField = 'item';

/** Isian bawaan yang masih kosong untuk membuat serial baru dari scan. */
export function missingDefaults(
  itemId: string,
  _filters?: WarehouseDraft['filters'],
): MissingField[] {
  return itemId === '' ? ['item'] : [];
}

export function missingMessage(missing: readonly MissingField[]): string {
  return missing.includes('item') ? 'Pilih Item dulu' : '';
}

export interface DraftSummary {
  total: number;
  newCount: number;
  existingCount: number;
  /** Rentang tanggal uji (kosong bila tak ada baris). */
  testDateFrom: string;
  testDateTo: string;
}

export function summarizeRows(rows: readonly WarehouseDraftRow[]): DraftSummary {
  let newCount = 0;
  let from = '';
  let to = '';
  for (const row of rows) {
    if (row.kind === 'new') newCount += 1;
    const date = rowTestDate(row);
    if (date === '') continue;
    if (from === '' || date < from) from = date;
    if (to === '' || date > to) to = date;
  }
  return {
    total: rows.length,
    newCount,
    existingCount: rows.length - newCount,
    testDateFrom: from,
    testDateTo: to,
  };
}

/** Baris kiriman server, urutan draf (= `seq`). */
export function toSubmitRows(rows: readonly WarehouseDraftRow[]): WarehouseSubmitRow[] {
  return rows.map((row) =>
    row.kind === 'existing'
      ? { kind: 'existing', serialId: row.id, serial: row.serial }
      : {
          kind: 'new',
          clientId: row.clientId,
          serial: row.serial,
          ...(row.serial2 ? { serial2: row.serial2 } : {}),
          locationId: row.locationId,
          testDate: row.testDate,
        },
  );
}

/** Pengeluaran sedang berjalan: baris dan urutannya dibekukan (mengubahnya merusak `total` dan `header_hash`). */
export function isFrozen(draft: Pick<WarehouseDraft, 'submission'>): boolean {
  return draft.submission !== undefined;
}
