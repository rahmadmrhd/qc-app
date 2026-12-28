import { batchGuarded, CAS_UPDATED_AT_SET } from '@server/core/cas';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { type PlanOutcome, runSingleRecord } from '@server/core/record-batch';
import {
  liveWhere,
  restoreStmt,
  softDeleteStmt,
  stampStmt,
  versionGuardStmt,
} from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { readableBuIds } from '@server/modules/serial/access';
import { readableSerialSql } from '@server/modules/serial/bu-history';
import type {
  ArrivalDto,
  ArrivalRowDto,
  ArrivalRowsPageDto,
  ArrivalSerialGroupsPageDto,
  ArrivalSerialsPageDto,
  ArrivalsPageDto,
  ListArrivalRowsInput,
  ListArrivalSerialGroupsInput,
  ListArrivalSerialsInput,
  ListArrivalsInput,
  UpdateArrivalInput,
} from '@shared/contract';
import { normalizeNewlines } from '@shared/items';
import { normalizeSerial } from '@shared/serials';
import { arrivalBuIds, assertArrivalBu, canArrival } from './access';
import { ARRIVAL_AUDIT, arrivalAuditStmt } from './audit';
import {
  type ArrivalEntryRow,
  findArrivalEntryAny,
  listArrivalEntries,
  listArrivalGroups,
  listArrivalRowRecords,
  listArrivalSerialGroupRecords,
  listArrivalSerialRecords,
  placeholders,
  toArrivalSummary,
} from './repo';
import {
  ARRIVAL_LIST_DEFAULT_LIMIT,
  ARRIVAL_ROWS_DEFAULT_LIMIT,
  ARRIVAL_SERIAL_GROUPS_LIMIT,
  ARRIVAL_SERIALS_DEFAULT_LIMIT,
} from './validate';

const ARRIVAL_CONFLICTS = {
  arrival_entries_import_live: {
    field: 'id',
    message: 'Entry Barang Masuk lain dengan pengenal impor yang sama masih aktif',
  },
};

const STALE_MSG = 'Entry Barang Masuk sudah berubah, muat ulang halaman';

/** Timestamp menaik agar CAS `updated_at` mendeteksi perubahan yang terjadi pada milidetik yang sama. */
export function nextArrivalStamp(now: string, previous: string): string {
  if (now > previous) return now;
  const ms = Date.parse(previous);
  return Number.isNaN(ms) ? now : new Date(ms + 1).toISOString();
}

const encodeListCursor = (row: { arrived_on: string; created_at: string; id: string }): string =>
  `${row.arrived_on}~${row.created_at}~${row.id.trim()}`;

function parseListCursor(cursor: string): { arrivedOn: string; createdAt: string; id: string } {
  const parts = cursor.split('~');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw appError('VALIDATION', 'Kursor tidak valid', { cursor: 'Kursor tidak valid' });
  }
  return { arrivedOn: parts[0], createdAt: parts[1], id: parts[2] };
}

/**
 * Memuat entry `active` yang boleh dibaca pemanggil: entry hidup butuh `arrival: view` pada BU-nya;
 * entry terhapus butuh `arrival: edit` pada BU-nya. Selain itu = `NOT_FOUND` seragam.
 */
async function loadReadableArrival(
  env: Env,
  id: string,
  user: UserContext,
): Promise<ArrivalEntryRow> {
  const row = await findArrivalEntryAny(env.DB, id);
  if (row?.status.trim() !== 'active') {
    throw appError('NOT_FOUND', 'Entry Barang Masuk tidak ditemukan');
  }
  const buId = row.bu_id.trim();
  const level = row.deleted_at === '' ? 'view' : 'edit';
  assertArrivalBu(user, buId, level);
  return row;
}

/** Gerbang baca aktivitas (`activity.list` kind `arrival`): sama dengan hak `arrivals.get`. */
export async function assertArrivalReadable(
  env: Env,
  id: string,
  user: UserContext,
): Promise<void> {
  await loadReadableArrival(env, id, user);
}

/** Daftar entry Barang Masuk `active` pada BU yang boleh dibaca; `status: 'deleted'` hanya bagi `arrival: edit`. */
export async function listArrivals(
  env: Env,
  user: UserContext,
  input: ListArrivalsInput,
): Promise<ArrivalsPageDto> {
  const deleted = input.status === 'deleted';
  const allowedBus = arrivalBuIds(user, deleted ? 'edit' : 'view');
  if (deleted && allowedBus.length === 0) {
    throw appError('FORBIDDEN', 'Anda tidak memiliki akses untuk melihat data terhapus');
  }
  const buIds = input.buIds ? allowedBus.filter((id) => input.buIds?.includes(id)) : allowedBus;
  if (buIds.length === 0) return { items: [], nextCursor: null };

  const limit = input.limit ?? ARRIVAL_LIST_DEFAULT_LIMIT;
  const extraWhere: string[] = [`e.bu_id IN (${placeholders(buIds.length)})`];
  const binds: unknown[] = [...buIds];

  if (input.brandIds !== undefined && input.brandIds.length > 0) {
    extraWhere.push(`e.brand_id IN (${placeholders(input.brandIds.length)})`);
    binds.push(...input.brandIds);
  }
  if (input.itemIds !== undefined && input.itemIds.length > 0) {
    extraWhere.push(
      `EXISTS (SELECT 1 FROM arrival_rows fr WHERE fr.entry_id = e.id AND fr.item_id IN (${placeholders(input.itemIds.length)}))`,
    );
    binds.push(...input.itemIds);
  }
  const q = (input.q ?? '').trim().toLowerCase();
  if (q !== '') {
    extraWhere.push(
      "(LOCATE(?, LOWER(e.number)) > 0 OR LOCATE(?, LOWER(e.po_number)) > 0 OR LOCATE(?, LOWER(COALESCE(b.name, ''))) > 0 OR LOCATE(?, LOWER(e.file_name)) > 0 OR LOCATE(?, LOWER(e.note)) > 0)",
    );
    binds.push(q, q, q, q, q);
  }
  if (input.cursor !== undefined) {
    const cursor = parseListCursor(input.cursor);
    extraWhere.push(
      '(e.arrived_on < ? OR (e.arrived_on = ? AND (e.created_at < ? OR (e.created_at = ? AND e.id < ?))))',
    );
    binds.push(cursor.arrivedOn, cursor.arrivedOn, cursor.createdAt, cursor.createdAt, cursor.id);
  }

  const rows = await listArrivalEntries(env.DB, { deleted, extraWhere, binds, limit });
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toArrivalSummary),
    nextCursor: rows.length > limit && last ? encodeListCursor(last) : null,
  };
}

/** Detail satu entry Barang Masuk beserta grup per tipe (urut `itemName`). */
export async function getArrival(env: Env, user: UserContext, id: string): Promise<ArrivalDto> {
  const row = await loadReadableArrival(env, id, user);
  const groups = await listArrivalGroups(env.DB, row.id.trim(), readableBuIds(user));
  return {
    ...toArrivalSummary(row),
    note: row.note,
    groups,
    canEdit: canArrival(user, row.bu_id.trim(), 'edit'),
  };
}

/** Id serial hidup bernomor sama yang boleh dibaca pemanggil (`readableSerialSql`), berkunci nomor serial. */
async function readableSerialIds(
  env: Env,
  user: UserContext,
  serials: readonly string[],
): Promise<Map<string, string>> {
  const serialIds = new Map<string, string>();
  const readable = readableBuIds(user);
  if (serials.length > 0 && readable.length > 0) {
    const uniqueSerials = [...new Set(serials)];
    const matched = await env.DB.prepare(
      `SELECT sn.serial, s.id AS serial_id FROM serial_numbers sn JOIN serials s ON s.id = sn.serial_id AND ${liveWhere('s')} WHERE ${liveWhere('sn')} AND sn.serial IN (${placeholders(uniqueSerials.length)}) AND ${readableSerialSql('s', readable.length)}`,
    )
      .bind(...uniqueSerials, ...readable, ...readable)
      .all<{ serial: string; serial_id: string }>();
    for (const row of matched.results) {
      if (!serialIds.has(row.serial)) serialIds.set(row.serial, row.serial_id.trim());
    }
  }
  return serialIds;
}

/**
 * Daftar baris serial pada satu entry, berhalaman menurut `seq`.
 * `serialId` terisi id serial hidup bernomor sama HANYA bila pengguna berhak membaca serial itu (`readableSerialSql`).
 */
export async function listArrivalRows(
  env: Env,
  user: UserContext,
  id: string,
  input: Omit<ListArrivalRowsInput, 'id'>,
): Promise<ArrivalRowsPageDto> {
  await loadReadableArrival(env, id, user);
  const limit = input.limit ?? ARRIVAL_ROWS_DEFAULT_LIMIT;
  const afterSeq = input.cursor !== undefined ? Number(input.cursor) : 0;
  const qRaw = (input.q ?? '').trim();
  const queryLower = qRaw.toLowerCase();
  const queryNormalizedLower = qRaw === '' ? '' : normalizeSerial(qRaw).toLowerCase();

  const rows = await listArrivalRowRecords(env.DB, {
    entryId: id,
    itemId: input.itemId,
    queryLower,
    queryNormalizedLower,
    afterSeq,
    limit,
  });
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];

  const serialIds = await readableSerialIds(
    env,
    user,
    page.map((row) => row.serial),
  );

  const items: ArrivalRowDto[] = page.map((row) => ({
    id: row.id.trim(),
    serial: row.serial,
    sku: row.sku,
    itemId: row.item_id.trim(),
    itemName: (row.item_name ?? '').trim(),
    cartonId: row.carton_id,
    serialId: serialIds.get(row.serial) ?? null,
  }));

  return {
    items,
    nextCursor: rows.length > limit && last ? String(Number(last.seq)) : null,
  };
}

/** Daftar serial lintas entry `active` hidup pada BU `arrival: view` pemanggil (berhalaman offset, urut menurut `groupBy`). */
export async function listArrivalSerials(
  env: Env,
  user: UserContext,
  input: ListArrivalSerialsInput,
): Promise<ArrivalSerialsPageDto> {
  const allowed = arrivalBuIds(user, 'view');
  const buIds = input.buIds ? allowed.filter((id) => input.buIds?.includes(id)) : allowed;
  if (buIds.length === 0) return { items: [], nextCursor: null };
  const limit = input.limit ?? ARRIVAL_SERIALS_DEFAULT_LIMIT;
  const offset = input.cursor !== undefined ? Number(input.cursor) : 0;
  const qRaw = (input.q ?? '').trim();
  const rows = await listArrivalSerialRecords(env.DB, {
    buIds,
    ...(input.itemIds ? { itemIds: input.itemIds } : {}),
    ...(input.entryId ? { entryId: input.entryId } : {}),
    groupBy: input.groupBy ?? 'entry-item',
    queryLower: qRaw.toLowerCase(),
    queryNormalizedLower: qRaw === '' ? '' : normalizeSerial(qRaw).toLowerCase(),
    offset,
    limit,
  });
  const page = rows.slice(0, limit);
  const serialIds = await readableSerialIds(
    env,
    user,
    page.map((row) => row.serial),
  );
  return {
    items: page.map((row) => ({
      id: row.id.trim(),
      serial: row.serial,
      sku: row.sku,
      itemId: row.item_id.trim(),
      itemName: (row.item_name ?? '').trim(),
      cartonId: row.carton_id,
      serialId: serialIds.get(row.serial) ?? null,
      entryId: row.entry_id.trim(),
      entryNumber: row.entry_number,
      arrivedOn: row.arrived_on,
      buCode: (row.bu_code ?? '').trim(),
    })),
    nextCursor: rows.length > limit ? String(offset + limit) : null,
  };
}

/**
 * Grup tampilan Per Serial beserta jumlah sebenarnya. Tanpa `parentId` = tingkat 1 menurut `groupBy`; dengan
 * `parentId` = tingkat 2 di dalam grup itu (entry → tipe, atau tipe → entry).
 */
export async function listArrivalSerialGroups(
  env: Env,
  user: UserContext,
  input: ListArrivalSerialGroupsInput,
): Promise<ArrivalSerialGroupsPageDto> {
  const allowed = arrivalBuIds(user, 'view');
  const buIds = input.buIds ? allowed.filter((id) => input.buIds?.includes(id)) : allowed;
  if (buIds.length === 0) return { items: [], nextCursor: null };
  const itemFirst = input.groupBy === 'item-entry';
  const nested = input.parentId !== undefined;
  const by = itemFirst === nested ? 'entry' : 'item';
  // Induk tipe hanya menyempitkan filter Tipe yang dipilih, tidak menggantikannya.
  const parentItem = nested && itemFirst ? (input.parentId as string) : undefined;
  if (parentItem !== undefined && input.itemIds && !input.itemIds.includes(parentItem)) {
    return { items: [], nextCursor: null };
  }
  const itemIds = parentItem !== undefined ? [parentItem] : input.itemIds;
  const limit = input.limit ?? ARRIVAL_SERIAL_GROUPS_LIMIT;
  const offset = input.cursor !== undefined ? Number(input.cursor) : 0;
  const qRaw = (input.q ?? '').trim();
  const rows = await listArrivalSerialGroupRecords(env.DB, {
    buIds,
    ...(itemIds ? { itemIds } : {}),
    ...(nested && !itemFirst ? { entryId: input.parentId as string } : {}),
    queryLower: qRaw.toLowerCase(),
    queryNormalizedLower: qRaw === '' ? '' : normalizeSerial(qRaw).toLowerCase(),
    by,
    offset,
    limit,
  });
  return {
    items: rows.slice(0, limit).map((row) => ({
      id: row.group_id.trim(),
      kind: by,
      label: (by === 'entry' ? (row.entry_number ?? '') : (row.item_name ?? '')).trim(),
      ...(by === 'entry' ? { arrivedOn: row.arrived_on ?? '' } : {}),
      count: Number(row.row_count),
    })),
    nextCursor: rows.length > limit ? String(offset + limit) : null,
  };
}

/** Ubah kepala entry (`arrivedOn`, `poNumber`, `note`) dengan penjaga versi `expectedUpdatedAt` (412 bila usang). */
export async function updateArrival(
  env: Env,
  user: UserContext,
  id: string,
  input: Pick<UpdateArrivalInput, 'arrivedOn' | 'poNumber' | 'note'>,
  expectedUpdatedAt: string,
): Promise<ArrivalDto> {
  const row = await findArrivalEntryAny(env.DB, id);
  if (row?.status.trim() !== 'active' || row.deleted_at !== '') {
    throw appError('NOT_FOUND', 'Entry Barang Masuk tidak ditemukan');
  }
  assertArrivalBu(user, row.bu_id.trim(), 'edit');
  if (row.updated_at !== expectedUpdatedAt) {
    throw staleError(STALE_MSG);
  }
  const note = normalizeNewlines(input.note);
  const now = nextArrivalStamp(nowIso(env), row.updated_at);
  await batchGuarded(
    env.DB,
    [
      versionGuardStmt(env.DB, 'arrival_entries', id, expectedUpdatedAt, 'live'),
      env.DB.prepare(
        `UPDATE arrival_entries SET arrived_on = ?, po_number = ?, note = ?, ${CAS_UPDATED_AT_SET}, updated_by = ? WHERE id = ? AND status = 'active' AND ${liveWhere()}`,
      ).bind(input.arrivedOn, input.poNumber, note, expectedUpdatedAt, now, user.email, id),
      arrivalAuditStmt(env.DB, {
        action: ARRIVAL_AUDIT.update,
        actor: user.email,
        targetId: id,
        target: row.number,
        ts: now,
        before: { arrivedOn: row.arrived_on, poNumber: row.po_number, note: row.note },
        after: { arrivedOn: input.arrivedOn, poNumber: input.poNumber, note },
      }),
    ],
    ARRIVAL_CONFLICTS,
    STALE_MSG,
  );
  return getArrival(env, user, id);
}

async function loadArrivalForAction(
  env: Env,
  id: string,
  user: UserContext,
): Promise<ArrivalEntryRow> {
  const row = await findArrivalEntryAny(env.DB, id);
  if (row?.status.trim() !== 'active') {
    throw appError('NOT_FOUND', 'Entry Barang Masuk tidak ditemukan');
  }
  assertArrivalBu(user, row.bu_id.trim(), 'edit');
  return row;
}

/** Hapus lunak satu entry `active` (idempoten; butuh `arrival: edit` pada BU entry). */
export async function removeArrival(
  env: Env,
  user: UserContext,
  id: string,
): Promise<{ id: string }> {
  return runSingleRecord(
    env,
    id,
    async (entryId): Promise<PlanOutcome<{ id: string }>> => {
      const row = await loadArrivalForAction(env, entryId, user);
      if (row.deleted_at !== '') return { unchanged: { id: entryId } };
      const now = nextArrivalStamp(nowIso(env), row.updated_at);
      return {
        stmts: [
          versionGuardStmt(env.DB, 'arrival_entries', entryId, row.updated_at, 'live'),
          softDeleteStmt(env.DB, 'arrival_entries', entryId, user.email, now),
          stampStmt(env.DB, 'arrival_entries', entryId, now, user.email),
          arrivalAuditStmt(env.DB, {
            action: ARRIVAL_AUDIT.delete,
            actor: user.email,
            targetId: entryId,
            target: row.number,
            ts: now,
            before: {
              number: row.number,
              arrivedOn: row.arrived_on,
              poNumber: row.po_number,
              rowCount: Number(row.row_count),
            },
            after: null,
          }),
        ],
        dto: { id: entryId },
      };
    },
    { conflicts: ARRIVAL_CONFLICTS, stale: STALE_MSG },
  );
}

/** Pulihkan satu entry terhapus (idempoten; butuh `arrival: edit` pada BU entry). */
export async function restoreArrival(env: Env, user: UserContext, id: string): Promise<ArrivalDto> {
  await runSingleRecord(
    env,
    id,
    async (entryId): Promise<PlanOutcome<{ id: string }>> => {
      const row = await loadArrivalForAction(env, entryId, user);
      if (row.deleted_at === '') return { unchanged: { id: entryId } };
      const now = nextArrivalStamp(nowIso(env), row.updated_at);
      return {
        stmts: [
          versionGuardStmt(env.DB, 'arrival_entries', entryId, row.updated_at, 'deleted'),
          restoreStmt(env.DB, 'arrival_entries', entryId),
          stampStmt(env.DB, 'arrival_entries', entryId, now, user.email),
          arrivalAuditStmt(env.DB, {
            action: ARRIVAL_AUDIT.restore,
            actor: user.email,
            targetId: entryId,
            target: row.number,
            ts: now,
            before: null,
            after: {
              number: row.number,
              arrivedOn: row.arrived_on,
              poNumber: row.po_number,
              rowCount: Number(row.row_count),
            },
          }),
        ],
        dto: { id: entryId },
      };
    },
    { conflicts: ARRIVAL_CONFLICTS, stale: STALE_MSG },
  );
  return getArrival(env, user, id);
}
