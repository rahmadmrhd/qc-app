// Mencatat lagi serial yang terhapus atau ada di BU lain (spek 2027-01-01 §2-3): cari catatannya, nilai keadaannya untuk
// `entryOutcome`, dan susun pernyataan menghidupkan/pindah BU. Status, posisi, dan laporan diisi pemanggil.
import type { DbStatement, Preparer } from '@server/core/db';
import type { Env } from '@server/core/env';
import {
  deletedWhere,
  restoreWithChildren,
  type SoftDeleteChild,
  versionGuardStmt,
} from '@server/core/soft-delete';
import type { SerialChangeDto } from '@shared/contract';
import { type EntryEvent, type EntryState, entryHistory } from '@shared/serial-outcome';
import { SERIAL_STATUSES, type SerialEventType, type SerialStatus } from '@shared/serials';
import { moveBuStatements } from './bu-history';
import { loadSerialRowAny, loadSerialRowByNumber, type SerialRow } from './repo';

/** Nomor serial unit (`serial_numbers`) ikut induknya saat dihapus dan dipulihkan. */
export const SERIAL_CHILDREN: readonly SoftDeleteChild[] = [
  { table: 'serial_numbers', fk: 'serial_id' },
];

const marksOf = (count: number): string => Array.from({ length: count }, () => '?').join(', ');

/** Catatan terhapus terakhir dengan himpunan nomor yang sama persis dan tak satu pun dipakai unit hidup. */
export async function findRevivable(
  db: Preparer,
  numbers: readonly string[],
): Promise<SerialRow | null> {
  const marks = marksOf(numbers.length);
  const used = await db
    .prepare(
      `SELECT 1 AS ok FROM serial_numbers WHERE deleted_at = '' AND serial IN (${marks}) LIMIT 1`,
    )
    .bind(...numbers)
    .first<{ ok: number }>();
  if (used) return null;
  const rows = await db
    .prepare(
      `SELECT n.serial_id, n.serial FROM serial_numbers n JOIN serials s ON s.id = n.serial_id AND n.deleted_at = s.deleted_at WHERE ${deletedWhere('s')} AND s.id IN (SELECT sn.serial_id FROM serial_numbers sn WHERE sn.deleted_at <> '' AND sn.serial IN (${marks})) ORDER BY s.deleted_at DESC, s.id DESC, n.slot`,
    )
    .bind(...numbers)
    .all<{ serial_id: string; serial: string }>();
  const units = new Map<string, string[]>();
  for (const row of rows.results) {
    const id = row.serial_id.trim();
    units.set(id, [...(units.get(id) ?? []), row.serial]);
  }
  const wanted = [...numbers].sort().join('\u001f');
  const match = [...units].find(([, own]) => [...own].sort().join('\u001f') === wanted);
  return match ? loadSerialRowAny(db, match[0]) : null;
}

/**
 * `openCase` = yang menolak pencatatan. Hidup: ada laporan aktif atau status di tengah alur (`reported` tanpa laporan
 * juga). Terhapus: hanya laporan yang benar-benar masih terbuka (`open_case_id` dapat menunjuk laporan tertutup).
 */
export function entryStateOf(
  row: { bu_id: string; status: string; open_case_id: string; deleted_at: string },
  activeCase: boolean,
  history: { lastDate: string; recorded: ReadonlySet<string> },
): EntryState {
  const raw = row.status.trim();
  const status = (
    (SERIAL_STATUSES as readonly string[]).includes(raw) ? raw : 'good'
  ) as SerialStatus;
  const deleted = row.deleted_at !== '';
  return {
    buId: row.bu_id.trim(),
    status,
    deleted,
    openCase: deleted
      ? activeCase
      : row.open_case_id.trim() !== '' || (status !== 'good' && status !== 'broken'),
    lastDate: history.lastDate,
    recorded: history.recorded,
  };
}

function parseJson<T>(text: string, fallback: T): T {
  try {
    return (JSON.parse(text) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

async function loadEntryEvents(db: Preparer, serialId: string): Promise<EntryEvent[]> {
  const rows = await db
    .prepare(
      'SELECT seq, type, occurred_on, changes_json, data_json FROM serial_events WHERE serial_id = ? ORDER BY seq',
    )
    .bind(serialId)
    .all<{
      seq: number | string;
      type: string;
      occurred_on: string;
      changes_json: string;
      data_json: string;
    }>();
  return rows.results.map((row) => ({
    seq: Number(row.seq),
    type: row.type.trim() as SerialEventType,
    occurredOn: row.occurred_on.trim(),
    changes: parseJson<SerialChangeDto[]>(row.changes_json, []),
    data: parseJson<Record<string, unknown>>(row.data_json, {}),
  }));
}

/** Keadaan serial hidup, atau yang dapat dihidupkan, bagi `entryOutcome`. */
export async function loadEntry(
  env: Env,
  numbers: readonly string[],
): Promise<{ row: SerialRow | null; state: EntryState | null }> {
  let row: SerialRow | null = null;
  for (const number of numbers) {
    row ??= await loadSerialRowByNumber(env.DB, number);
  }
  row ??= await findRevivable(env.DB, numbers);
  if (!row) return { row: null, state: null };
  const id = row.id.trim();
  const activeCase =
    row.deleted_at !== '' &&
    (await env.DB.prepare(
      "SELECT 1 AS ok FROM serial_cases WHERE serial_id = ? AND closed_on = '' AND removed_at = '' LIMIT 1",
    )
      .bind(id)
      .first<{ ok: number }>()) !== null;
  const history = entryHistory(await loadEntryEvents(env.DB, id), {
    buId: row.bu_id.trim(),
    testDate: row.test_date.trim(),
  });
  return { row, state: entryStateOf(row, activeCase, history) };
}

/**
 * Menghidupkan (bila terhapus) dan memindahkan BU (bila beda). Tanpa stempel: `updated_at` tak disentuh, jadi
 * `updateSerialStmt` pemanggil (SESUDAH pernyataan ini, di `batch()` yang sama) tetap CAS pada nilai yang dibaca.
 */
export function takeOverStatements(
  env: Env,
  existing: SerialRow,
  args: { toBuId: string; now: string },
): DbStatement[] {
  const serialId = existing.id.trim();
  const fromBuId = existing.bu_id.trim();
  return [
    ...(existing.deleted_at === ''
      ? []
      : [
          versionGuardStmt(env.DB, 'serials', serialId, existing.updated_at, 'deleted'),
          ...restoreWithChildren(env.DB, 'serials', SERIAL_CHILDREN, serialId),
        ]),
    ...(fromBuId === args.toBuId
      ? []
      : moveBuStatements(env, { serialId, fromBuId, toBuId: args.toBuId, now: args.now })),
  ];
}

/** `{ bu?, restored?: { deletedAt } }` untuk `data` kejadian. */
export function takeOverData(
  existing: SerialRow,
  to: { buId: string; buCode: string },
): Record<string, unknown> {
  const fromId = existing.bu_id.trim();
  return {
    ...(fromId === to.buId
      ? {}
      : {
          bu: { fromId, fromCode: existing.bu_code.trim(), toId: to.buId, toCode: to.buCode },
        }),
    ...(existing.deleted_at === '' ? {} : { restored: { deletedAt: existing.deleted_at } }),
  };
}
