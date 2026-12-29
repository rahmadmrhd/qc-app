import type { Preparer } from '@server/core/db';
import { deletedWhere, liveWhere } from '@server/core/soft-delete';
import { readableSerialSql } from '@server/modules/serial/bu-history';
import type { ArrivalEntryStatus, ArrivalGroupDto, ArrivalSummaryDto } from '@shared/contract';

export interface ArrivalEntryRow {
  id: string;
  number: string;
  status: string;
  import_client_id: string;
  arrived_on: string;
  po_number: string;
  brand_id: string;
  brand_name: string | null;
  bu_id: string;
  bu_code: string | null;
  bu_name: string | null;
  note: string;
  file_name: string;
  row_count: number | string;
  item_count: number | string;
  carton_count: number | string;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string;
  deleted_by: string;
}

export interface ArrivalRowRecord {
  id: string;
  serial: string;
  sku: string;
  item_id: string;
  item_name: string | null;
  carton_id: string;
  seq: number | string;
}

export const placeholders = (count: number): string =>
  Array.from({ length: count }, () => '?').join(', ');

const SUMMARY_SELECT = `SELECT e.id, e.number, e.status, e.import_client_id, e.arrived_on, e.po_number, e.brand_id, b.name AS brand_name, e.bu_id, bu.code AS bu_code, bu.name AS bu_name, e.note, e.file_name, e.row_count, (SELECT COUNT(DISTINCT r.item_id) FROM arrival_rows r WHERE r.entry_id = e.id) AS item_count, (SELECT COUNT(DISTINCT NULLIF(r.carton_id, '')) FROM arrival_rows r WHERE r.entry_id = e.id) AS carton_count, e.created_at, e.created_by, e.updated_at, e.updated_by, e.deleted_at, e.deleted_by FROM arrival_entries e LEFT JOIN brands b ON b.id = e.brand_id LEFT JOIN business_units bu ON bu.id = e.bu_id`;

export function toArrivalSummary(row: ArrivalEntryRow): ArrivalSummaryDto {
  const deletedAt = row.deleted_at ?? '';
  return {
    id: row.id.trim(),
    number: row.number,
    status: (row.status.trim() === 'active' ? 'active' : 'draft') as ArrivalEntryStatus,
    arrivedOn: row.arrived_on,
    poNumber: row.po_number,
    brandId: row.brand_id.trim(),
    brandName: (row.brand_name ?? '').trim(),
    buId: row.bu_id.trim(),
    buCode: (row.bu_code ?? '').trim(),
    buName: (row.bu_name ?? '').trim(),
    fileName: row.file_name,
    rowCount: Number(row.row_count),
    itemCount: Number(row.item_count),
    cartonCount: Number(row.carton_count),
    createdAt: row.created_at,
    createdBy: row.created_by,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    ...(deletedAt === '' ? {} : { deleted: { deletedAt, deletedBy: row.deleted_by ?? '' } }),
  };
}

/** Muat satu entry (hidup maupun terhapus) menurut id; pemanggil menilai status, `deleted_at`, dan hak BU. */
export async function findArrivalEntryAny(
  db: Preparer,
  id: string,
): Promise<ArrivalEntryRow | null> {
  return db.prepare(`${SUMMARY_SELECT} WHERE e.id = ?`).bind(id).first<ArrivalEntryRow>();
}

/** Muat daftar entry `active` berhalaman menurut keadaan hapus (`live` atau `deleted`). */
export async function listArrivalEntries(
  db: Preparer,
  options: {
    deleted: boolean;
    extraWhere: readonly string[];
    binds: readonly unknown[];
    limit: number;
  },
): Promise<ArrivalEntryRow[]> {
  const extra = options.extraWhere.length > 0 ? ` AND ${options.extraWhere.join(' AND ')}` : '';
  const sql = options.deleted
    ? `${SUMMARY_SELECT} WHERE e.status = 'active' AND ${deletedWhere('e')}${extra} ORDER BY e.arrived_on DESC, e.created_at DESC, e.id DESC LIMIT ?`
    : `${SUMMARY_SELECT} WHERE e.status = 'active' AND ${liveWhere('e')}${extra} ORDER BY e.arrived_on DESC, e.created_at DESC, e.id DESC LIMIT ?`;
  const res = await db
    .prepare(sql)
    .bind(...options.binds, options.limit + 1)
    .all<ArrivalEntryRow>();
  return res.results;
}

/**
 * Grup baris per tipe pada satu entry (urut `itemName`), beserta jumlah baris yang sudah tercatat di modul Serial
 * DAN boleh dibaca pemanggil (`readableSerialSql`, selaras dengan `listArrivalRows`).
 */
export async function listArrivalGroups(
  db: Preparer,
  entryId: string,
  readableBus: readonly string[],
): Promise<ArrivalGroupDto[]> {
  type GroupRow = {
    item_id: string;
    item_name: string;
    row_count: number | string;
    recorded_count: number | string;
  };
  const res =
    readableBus.length > 0
      ? await db
          .prepare(
            `SELECT r.item_id, COALESCE(i.model, '') AS item_name, COUNT(*) AS row_count, COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM serial_numbers sn JOIN serials s ON s.id = sn.serial_id AND ${liveWhere('s')} WHERE sn.serial = r.serial AND ${liveWhere('sn')} AND ${readableSerialSql('s', readableBus.length)}) THEN r.id ELSE NULL END) AS recorded_count FROM arrival_rows r LEFT JOIN items i ON i.id = r.item_id WHERE r.entry_id = ? GROUP BY r.item_id, i.model`,
          )
          .bind(...readableBus, ...readableBus, entryId)
          .all<GroupRow>()
      : await db
          .prepare(
            "SELECT r.item_id, COALESCE(i.model, '') AS item_name, COUNT(*) AS row_count, 0 AS recorded_count FROM arrival_rows r LEFT JOIN items i ON i.id = r.item_id WHERE r.entry_id = ? GROUP BY r.item_id, i.model",
          )
          .bind(entryId)
          .all<GroupRow>();
  return res.results
    .map((row) => ({
      itemId: row.item_id.trim(),
      itemName: row.item_name.trim(),
      count: Number(row.row_count),
      recordedCount: Number(row.recorded_count),
    }))
    .sort((a, b) => a.itemName.localeCompare(b.itemName) || a.itemId.localeCompare(b.itemId));
}

/** Daftar baris serial berhalaman pada satu entry (urut `seq`, kursor `seq > afterSeq`). */
export async function listArrivalRowRecords(
  db: Preparer,
  options: {
    entryId: string;
    itemId?: string;
    queryLower?: string;
    queryNormalizedLower?: string;
    afterSeq: number;
    limit: number;
  },
): Promise<ArrivalRowRecord[]> {
  const where: string[] = ['r.entry_id = ?', 'r.seq > ?'];
  const binds: unknown[] = [options.entryId, options.afterSeq];
  if (options.itemId !== undefined && options.itemId !== '') {
    where.push('r.item_id = ?');
    binds.push(options.itemId);
  }
  if (options.queryLower !== undefined && options.queryLower !== '') {
    if (
      options.queryNormalizedLower !== undefined &&
      options.queryNormalizedLower !== options.queryLower
    ) {
      where.push(
        '(LOCATE(?, LOWER(r.serial)) > 0 OR LOCATE(?, LOWER(r.serial)) > 0 OR LOCATE(?, LOWER(r.carton_id)) > 0)',
      );
      binds.push(options.queryLower, options.queryNormalizedLower, options.queryLower);
    } else {
      where.push('(LOCATE(?, LOWER(r.serial)) > 0 OR LOCATE(?, LOWER(r.carton_id)) > 0)');
      binds.push(options.queryLower, options.queryLower);
    }
  }
  const res = await db
    .prepare(
      `SELECT r.id, r.serial, r.sku, r.item_id, i.model AS item_name, r.carton_id, r.seq FROM arrival_rows r LEFT JOIN items i ON i.id = r.item_id WHERE ${where.join(' AND ')} ORDER BY r.seq ASC LIMIT ?`,
    )
    .bind(...binds, options.limit + 1)
    .all<ArrivalRowRecord>();
  return res.results;
}

export interface ArrivalSerialRecord extends ArrivalRowRecord {
  entry_id: string;
  entry_number: string;
  arrived_on: string;
  bu_code: string | null;
}

export interface ArrivalSerialFilter {
  buIds: readonly string[];
  itemIds?: readonly string[];
  entryId?: string;
  queryLower?: string;
  queryNormalizedLower?: string;
}

/**
 * Syarat bersama daftar serial dan grupnya (agar hitungan grup sama dengan isinya). Syarat entry `active` dan hidup
 * ditulis di literal tiap kueri (penjaga soft delete).
 */
function arrivalSerialWhere(filter: ArrivalSerialFilter): { sql: string; binds: unknown[] } {
  const where: string[] = [`e.bu_id IN (${placeholders(filter.buIds.length)})`];
  const binds: unknown[] = [...filter.buIds];
  if (filter.itemIds !== undefined && filter.itemIds.length > 0) {
    where.push(`r.item_id IN (${placeholders(filter.itemIds.length)})`);
    binds.push(...filter.itemIds);
  }
  if (filter.entryId !== undefined) {
    where.push('r.entry_id = ?');
    binds.push(filter.entryId);
  }
  const q = filter.queryLower ?? '';
  if (q !== '') {
    where.push(
      '(LOCATE(?, LOWER(r.serial)) > 0 OR LOCATE(?, LOWER(r.serial)) > 0 OR LOCATE(?, LOWER(r.carton_id)) > 0)',
    );
    binds.push(q, filter.queryNormalizedLower ?? q, q);
  }
  return { sql: where.join(' AND '), binds };
}

/**
 * Daftar baris serial lintas entry `active` hidup pada BU tertentu, berhalaman OFFSET (kursor = jumlah baris
 * terlewati). Urutan mengikuti `groupBy`.
 */
export async function listArrivalSerialRecords(
  db: Preparer,
  options: ArrivalSerialFilter & {
    groupBy: 'entry-item' | 'item-entry';
    offset: number;
    limit: number;
  },
): Promise<ArrivalSerialRecord[]> {
  const where = arrivalSerialWhere(options);
  const entryOrder = 'e.arrived_on DESC, e.number DESC, e.id ASC';
  const itemOrder = 'COALESCE(i.model, r.sku) ASC, r.item_id ASC';
  const order =
    options.groupBy === 'item-entry'
      ? `${itemOrder}, ${entryOrder}, r.seq ASC`
      : `${entryOrder}, ${itemOrder}, r.seq ASC`;
  const res = await db
    .prepare(
      `SELECT r.id, r.serial, r.sku, r.item_id, i.model AS item_name, r.carton_id, r.seq, e.id AS entry_id, e.number AS entry_number, e.arrived_on, bu.code AS bu_code FROM arrival_rows r JOIN arrival_entries e ON e.id = r.entry_id LEFT JOIN items i ON i.id = r.item_id LEFT JOIN business_units bu ON bu.id = e.bu_id WHERE e.status = 'active' AND ${liveWhere('e')} AND ${where.sql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    )
    .bind(...where.binds, options.limit + 1, options.offset)
    .all<ArrivalSerialRecord>();
  return res.results;
}

export interface ArrivalSerialGroupRecord {
  group_id: string;
  entry_number: string | null;
  arrived_on: string | null;
  item_name: string | null;
  row_count: number | string;
}

/** Grup serial (per entry atau per tipe) beserta jumlah sebenarnya, berhalaman OFFSET. */
export async function listArrivalSerialGroupRecords(
  db: Preparer,
  options: ArrivalSerialFilter & { by: 'entry' | 'item'; offset: number; limit: number },
): Promise<ArrivalSerialGroupRecord[]> {
  const where = arrivalSerialWhere(options);
  const statement =
    options.by === 'entry'
      ? db.prepare(
          `SELECT e.id AS group_id, e.number AS entry_number, e.arrived_on, NULL AS item_name, COUNT(*) AS row_count FROM arrival_rows r JOIN arrival_entries e ON e.id = r.entry_id WHERE e.status = 'active' AND ${liveWhere('e')} AND ${where.sql} GROUP BY e.id, e.number, e.arrived_on ORDER BY e.arrived_on DESC, e.number DESC, e.id ASC LIMIT ? OFFSET ?`,
        )
      : db.prepare(
          `SELECT r.item_id AS group_id, NULL AS entry_number, NULL AS arrived_on, COALESCE(i.model, MIN(r.sku)) AS item_name, COUNT(*) AS row_count FROM arrival_rows r JOIN arrival_entries e ON e.id = r.entry_id LEFT JOIN items i ON i.id = r.item_id WHERE e.status = 'active' AND ${liveWhere('e')} AND ${where.sql} GROUP BY r.item_id, i.model ORDER BY item_name ASC, r.item_id ASC LIMIT ? OFFSET ?`,
        );
  const res = await statement
    .bind(...where.binds, options.limit + 1, options.offset)
    .all<ArrivalSerialGroupRecord>();
  return res.results;
}
