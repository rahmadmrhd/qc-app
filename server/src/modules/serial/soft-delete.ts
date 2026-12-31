import { writeAudit } from '@server/core/audit';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError } from '@server/core/errors';
import { type PlanOutcome, runRecordBatch, runSingleRecord } from '@server/core/record-batch';
import {
  liveWhere,
  restoreWithChildren,
  softDeleteWithChildren,
  stampStmt,
  versionGuardStmt,
} from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import type { BatchResult, IdBatchInput, RemoveBatchResult, RemoveResult } from '@shared/batch';
import type { GetSerialInput, SerialDto } from '@shared/contract';
import { canManageSerial } from './access';
import { involvedBuIds } from './bu-history';
import { EARLIER_CASE_EXISTS_SQL, loadCases } from './case-repo';
import {
  loadBuHistory,
  loadSerialRowAny,
  loadSerialStickers,
  pairItemGuardStmt,
  type SerialRow,
} from './repo';
import { nextStamp, STALE_MESSAGE, toDto } from './service';
import { SERIAL_CHILDREN } from './take-over';

// Hapus lunak dan pulihkan Serial Number (fase 4d; rancangan soft delete §4.3, keputusan pemilik 5 dan 12, T2, T8):
// perencana per record yang dipakai rute tunggal dan batch (`core/record-batch.ts`). Hapus TIDAK menyentuh stok stiker
// (yang sudah dipotong tidak dikembalikan), laporan rusak, kejadian, foto, maupun riwayat BU: semuanya ikut tak
// tampil lewat induknya. Tanpa syarat status. Hak: `serial: manage` pada SEMUA BU dalam riwayat BU serial (BU saat ini
// ikut), selain itu `NOT_FOUND` seragam (keberadaan serial tak terungkap). Kejadian `serial_events` TIDAK ditulis.

const NOT_FOUND = 'Serial Number tidak ditemukan';
const RESTORE_CLASH = 'Serial Number ini sudah dicatat ulang';

/** Peta konflik pulihkan: indeks unik serial (lama dan `_live`; nama dasar sama) = serial yang sama sudah hidup. */
const RESTORE_CONFLICTS = {
  serials_serial: { message: RESTORE_CLASH, field: 'serial' },
  serials_bu_serial: { message: RESTORE_CLASH, field: 'serial' },
  serial_numbers: { message: RESTORE_CLASH, field: 'serial' },
};

interface LoadedSerial {
  row: SerialRow;
}

/**
 * Pemuat perencana: serial menurut id (hidup atau terhapus) dengan pemeriksaan hak. Tak ada, atau pemanggil tak
 * memegang `serial: manage` pada semua BU riwayat = `NOT_FOUND` seragam (BU yang boleh dibaca saja tak cukup).
 */
async function loadSerialForAction(
  env: Env,
  actor: UserContext,
  id: string,
): Promise<LoadedSerial> {
  const row = await loadSerialRowAny(env.DB, id);
  if (!row) throw appError('NOT_FOUND', NOT_FOUND);
  if (!canManageSerial(actor, await involvedBuIds(env.DB, row.id.trim()))) {
    throw appError('NOT_FOUND', NOT_FOUND);
  }
  return { row };
}

/** Ringkasan audit: identitas serial tanpa catatan bebas dan tanpa stok. */
function auditSnapshot(row: SerialRow, deleted = false): Record<string, unknown> {
  return {
    serial: row.serial,
    item: `${row.brand_name ?? ''} ${(row.model ?? '').trim()}`.trim(),
    bu: row.bu_code.trim(),
    status: row.status.trim(),
    custody: row.custody.trim(),
    ...(deleted ? { deleted: true } : {}),
  };
}

async function dtoOf(env: Env, row: SerialRow): Promise<SerialDto> {
  const id = row.id.trim();
  const [stickers, cases, buHistory] = await Promise.all([
    loadSerialStickers(env.DB, id),
    loadCases(env.DB, id),
    loadBuHistory(env.DB, id),
  ]);
  return toDto(row, stickers, cases, buHistory);
}

/**
 * Perencana hapus lunak: menolak bila serial masih menjadi unit aktif di laporan terbuka; sudah terhapus = `unchanged`
 * (tanpa audit, `deleted_at` asli utuh). Penjaga versi mengunci baris dan membatalkan batch bila serial berubah sejak
 * dibaca (mis. aksi yang menyela); stempel `updated_at` selalu maju (`nextStamp`) agar penulis serentak gagal CAS-nya.
 */
export async function planSerialRemove(
  env: Env,
  loaded: LoadedSerial,
  actor: UserContext,
): Promise<PlanOutcome<RemoveResult>> {
  const { row } = loaded;
  const id = row.id.trim();
  if (row.deleted_at !== '') return { unchanged: { id } };
  if (row.open_case_id.trim() !== '') {
    const active = await env.DB.prepare(
      "SELECT COALESCE(NULLIF(r.number, ''), c.number) AS lp_number FROM serial_cases c LEFT JOIN serial_reports r ON r.id = c.report_id WHERE c.id = ? AND c.closed_on = '' AND c.removed_at = ''",
    )
      .bind(row.open_case_id.trim())
      .first<{ lp_number: string }>();
    if (active) {
      const rawLp = active.lp_number.trim();
      const hash = rawLp.indexOf('#');
      const lpNumber = hash === -1 ? rawLp : rawLp.slice(0, hash);
      throw appError(
        'CONFLICT',
        `Serial ini masih aktif di laporan ${lpNumber}; keluarkan dari laporan atau selesaikan dulu`,
        { serial: lpNumber },
      );
    }
  }
  const now = nowIso(env);
  return {
    dto: { id },
    stmts: [
      versionGuardStmt(env.DB, 'serials', id, row.updated_at, 'live'),
      ...softDeleteWithChildren(env.DB, 'serials', SERIAL_CHILDREN, id, actor.email, now),
      stampStmt(env.DB, 'serials', id, nextStamp(now, row.updated_at), actor.email),
      writeAudit(env.DB, {
        ts: now,
        actor: actor.email,
        action: 'serial.delete',
        target: row.serial,
        targetId: id,
        before: auditSnapshot(row),
        after: auditSnapshot(row, true),
      }),
    ],
  };
}

/**
 * Perencana pulihkan: belum terhapus = `unchanged`. Serial yang lahir dari laporan dan dihapus karena dikeluarkan dari LP
 * ditolak (`CONFLICT`). Serial yang SAMA sudah hidup di record lain = `CONFLICT`. Status alur serial tidak diubah.
 */
export async function planSerialRestore(
  env: Env,
  loaded: LoadedSerial,
  actor: UserContext,
): Promise<PlanOutcome<SerialDto>> {
  const { row } = loaded;
  const id = row.id.trim();
  if (row.deleted_at === '') return { unchanged: await dtoOf(env, row) };
  // Unit yang lahir dari laporan (recorded ber-source='report') dan dikeluarkan dari LP tidak boleh dipulihkan
  // agar tak menghidupkan serial reported bertaut ke kasus tertutup atau good tanpa QC.
  const recorded = await env.DB.prepare(
    "SELECT data_json FROM serial_events WHERE serial_id = ? AND type = 'recorded' ORDER BY seq ASC LIMIT 1",
  )
    .bind(id)
    .first<{ data_json: string }>();
  let fromReport = false;
  if (recorded) {
    try {
      const parsed = JSON.parse(recorded.data_json) as { source?: unknown };
      fromReport = parsed.source === 'report';
    } catch {
      fromReport = false;
    }
  }
  // Serial yang pernah dihidupkan lewat pencatatan ulang bukan lagi "lahir dari laporan".
  const revived = await env.DB.prepare(
    'SELECT 1 AS ok FROM serial_events WHERE serial_id = ? AND LOCATE(\'"restored":\', data_json) > 0 LIMIT 1',
  )
    .bind(id)
    .first<{ ok: number }>();
  if (fromReport && !revived) {
    const removedCase = await env.DB.prepare(
      `SELECT COALESCE(NULLIF(r.number, ''), c.number) AS lp_number FROM serial_cases c LEFT JOIN serial_reports r ON r.id = c.report_id WHERE c.serial_id = ? AND c.removed_at <> '' AND NOT ${EARLIER_CASE_EXISTS_SQL} ORDER BY c.created_at DESC, c.id DESC LIMIT 1`,
    )
      .bind(id)
      .first<{ lp_number: string }>();
    if (removedCase) {
      const rawLp = removedCase.lp_number.trim();
      const hash = rawLp.indexOf('#');
      const lpNumber = hash === -1 ? rawLp : rawLp.slice(0, hash);
      throw appError(
        'CONFLICT',
        `Serial ini dihapus karena dikeluarkan dari ${lpNumber}; catat atau laporkan ulang bila perlu`,
        { serial: lpNumber },
      );
    }
  }
  const clash = await env.DB.prepare(
    `SELECT 1 AS present FROM serials WHERE ${liveWhere()} AND serial = ? AND id <> ? LIMIT 1`,
  )
    .bind(row.serial, id)
    .first<{ present: number }>();
  if (clash) throw appError('CONFLICT', RESTORE_CLASH, { serial: RESTORE_CLASH });
  // Serial pair: SALAH SATU nomor unit (slot mana pun) yang kini dipakai unit hidup lain juga menahan pemulihan.
  const numberClash = await env.DB.prepare(
    "SELECT 1 AS present FROM serial_numbers n JOIN serial_numbers o ON o.serial = n.serial AND o.serial_id <> n.serial_id AND o.deleted_at = '' WHERE n.serial_id = ? AND n.deleted_at <> '' LIMIT 1",
  )
    .bind(id)
    .first<{ present: number }>();
  if (numberClash) throw appError('CONFLICT', RESTORE_CLASH, { serial: RESTORE_CLASH });
  // Unit berpasangan hanya boleh hidup pada item yang masih berserial dua (item bisa diturunkan ke 1 sesudah unit dihapus).
  const pairedUnit = await env.DB.prepare(
    'SELECT 1 AS present FROM serial_numbers WHERE serial_id = ? AND slot = 2 LIMIT 1',
  )
    .bind(id)
    .first<{ present: number }>();
  if (pairedUnit) {
    const item = await env.DB.prepare('SELECT serial_count FROM items WHERE id = ?')
      .bind(row.item_id.trim())
      .first<{ serial_count: number | string }>();
    if (Number(item?.serial_count ?? 1) !== 2) {
      throw appError(
        'CONFLICT',
        'Tipe ini kini hanya bernomor satu; Serial Number berpasangan tidak dapat dipulihkan',
        { serial: 'Tipe ini kini hanya bernomor satu' },
      );
    }
  }
  const now = nowIso(env);
  const stamp = nextStamp(now, row.updated_at);
  const restored: SerialRow = {
    ...row,
    updated_at: stamp,
    updated_by: actor.email,
    deleted_at: '',
    deleted_by: '',
  };
  return {
    dto: await dtoOf(env, restored),
    stmts: [
      ...(pairedUnit ? [pairItemGuardStmt(env.DB, row.item_id.trim())] : []),
      versionGuardStmt(env.DB, 'serials', id, row.updated_at, 'deleted'),
      ...restoreWithChildren(env.DB, 'serials', SERIAL_CHILDREN, id),
      stampStmt(env.DB, 'serials', id, stamp, actor.email),
      writeAudit(env.DB, {
        ts: now,
        actor: actor.email,
        action: 'serial.restore',
        target: row.serial,
        targetId: id,
        before: auditSnapshot(row, true),
        after: auditSnapshot(row),
      }),
    ],
  };
}

/** Pulihkan serentak: dua serial terhapus berbagi nomor (slot mana pun) tak boleh hidup bersamaan. */
function verifyDistinctSerials(changed: readonly SerialDto[]): void {
  const seen = new Set<string>();
  for (const dto of changed) {
    for (const number of [dto.serial, dto.serial2 ?? ''].filter((n) => n !== '')) {
      if (seen.has(number)) {
        throw appError('CONFLICT', RESTORE_CLASH, { serial: RESTORE_CLASH });
      }
      seen.add(number);
    }
  }
}

const SERIAL_BATCH = { conflicts: RESTORE_CONFLICTS, stale: STALE_MESSAGE };
const RESTORE_BATCH = { ...SERIAL_BATCH, verify: verifyDistinctSerials };

const removePlanner =
  (env: Env, actor: UserContext) =>
  async (id: string): Promise<PlanOutcome<RemoveResult>> =>
    planSerialRemove(env, await loadSerialForAction(env, actor, id), actor);

const restorePlanner =
  (env: Env, actor: UserContext) =>
  async (id: string): Promise<PlanOutcome<SerialDto>> =>
    planSerialRestore(env, await loadSerialForAction(env, actor, id), actor);

export function removeSerial(
  env: Env,
  input: GetSerialInput,
  actor: UserContext,
): Promise<RemoveResult> {
  return runSingleRecord(env, input.id, removePlanner(env, actor), SERIAL_BATCH);
}

export async function removeSerialBatch(
  env: Env,
  input: IdBatchInput,
  actor: UserContext,
): Promise<RemoveBatchResult> {
  const { items } = await runRecordBatch(env, input.ids, removePlanner(env, actor), SERIAL_BATCH);
  return { ids: items.map((item) => item.id) };
}

export function restoreSerial(
  env: Env,
  input: GetSerialInput,
  actor: UserContext,
): Promise<SerialDto> {
  return runSingleRecord(env, input.id, restorePlanner(env, actor), RESTORE_BATCH);
}

export function restoreSerialBatch(
  env: Env,
  input: IdBatchInput,
  actor: UserContext,
): Promise<BatchResult<SerialDto>> {
  return runRecordBatch(env, input.ids, restorePlanner(env, actor), RESTORE_BATCH);
}
