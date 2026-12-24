import { CAS_FAIL_SQL, isGuardFailure } from '@server/core/cas';
import type { Env } from '@server/core/env';
import { nowOf } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_BATCH = 100;

/**
 * Menghapus permanen entry Barang Masuk berstatus `draft` yang lebih tua dari 24 jam beserta barisnya.
 * Dijaga CAS `status = 'draft'` per entry: `finish` yang berjalan serentak menang atau kalah secara utuh.
 * Mengembalikan jumlah entry draf yang dihapus.
 */
export async function sweepDraftArrivals(env: Env): Promise<number> {
  const cutoff = new Date(nowOf(env) - DRAFT_TTL_MS).toISOString();
  const stale = await env.DB.prepare(
    `SELECT id FROM arrival_entries WHERE status = 'draft' AND ${liveWhere()} AND created_at < ? ORDER BY created_at LIMIT ?`,
  )
    .bind(cutoff, SWEEP_BATCH)
    .all<{ id: string }>();

  let removed = 0;
  for (const row of stale.results) {
    const id = row.id.trim();
    try {
      await env.DB.batch([
        env.DB.prepare(
          `SELECT id FROM arrival_entries WHERE id = ? AND status = 'draft' AND ${liveWhere()} FOR UPDATE`,
        ).bind(id),
        env.DB.prepare(
          `SELECT CASE WHEN EXISTS (SELECT 1 FROM arrival_entries WHERE id = ? AND status = 'draft' AND ${liveWhere()}) THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok`,
        ).bind(id),
        env.DB.prepare('DELETE FROM arrival_rows WHERE entry_id = ?').bind(id),
        env.DB.prepare("DELETE FROM arrival_entries WHERE id = ? AND status = 'draft'").bind(id),
      ]);
      removed += 1;
    } catch (error) {
      // Draf baru saja diselesaikan atau disapu pemanggil lain di sela pembacaan dan penulisan.
      if (!isGuardFailure(error)) throw error;
    }
  }
  return removed;
}
