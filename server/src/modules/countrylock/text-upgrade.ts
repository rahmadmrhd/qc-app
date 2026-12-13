import { writeAudit } from '@server/core/audit';
import { batchGuarded } from '@server/core/cas';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError } from '@server/core/errors';
import { redactSecrets } from '@server/core/redact';
import { CL_TEXT_MAX_BYTES } from '@shared/countrylock-bundle';
import { openBlob } from './blob-store';
import { sha256Hex } from './hash';
import { CL_CONFLICTS, type ClRole, fileStateGuardStmt } from './repo';
import { decodeClText } from './text-content';

/** Batas lama satu putaran; sisanya ikut putaran berikutnya (agar Drive yang lambat tak menahan penjadwal). */
export const TEXT_UPGRADE_BUDGET_MS = 60_000;

interface Candidate {
  id: string;
  path: string;
  role: ClRole;
  head_rev: number | string;
}

// Hanya berkas biner hidup yang SEMUA revisinya mungkin teks: tak ada revisi di atas batas ukuran dan tak ada biner yang
// sudah terbukti bukan teks (`cl_blobs.not_text`). Tanpa kandidat, Drive tidak disentuh sama sekali.
const CANDIDATES_SQL =
  "SELECT f.id, f.path, f.role, f.head_rev FROM cl_files f WHERE f.kind = 'binary' AND f.removed_at = '' AND NOT EXISTS (SELECT 1 FROM cl_revisions r LEFT JOIN cl_blobs b ON b.sha256 = r.sha256 WHERE r.file_id = f.id AND (r.size > ? OR b.not_text = 1)) ORDER BY f.path_key";

async function readBlobBytes(env: Env, sha256: string): Promise<Uint8Array> {
  const blob = await openBlob(env, sha256);
  const bytes = new Uint8Array(await new Response(blob.stream).arrayBuffer());
  if ((await sha256Hex(bytes)) !== sha256) {
    throw appError('INTERNAL', 'Isi biner di Drive tidak cocok dengan sha256-nya');
  }
  return bytes;
}

/** `true` bila berkas diubah menjadi teks; `false` bila ada revisi yang ternyata bukan teks (dicatat pada binernya). */
async function upgradeFile(env: Env, file: Candidate): Promise<boolean> {
  const revisions = await env.DB.prepare(
    'SELECT id, sha256 FROM cl_revisions WHERE file_id = ? ORDER BY seq DESC',
  )
    .bind(file.id)
    .all<{ id: string; sha256: string }>();
  const texts: { id: string; text: string }[] = [];
  for (const revision of revisions.results) {
    const text = decodeClText(await readBlobBytes(env, revision.sha256));
    if (text === null) {
      await env.DB.prepare('UPDATE cl_blobs SET not_text = 1 WHERE sha256 = ?')
        .bind(revision.sha256)
        .run();
      return false;
    }
    texts.push({ id: revision.id, text });
  }
  const now = nowIso(env);
  await batchGuarded(
    env.DB,
    [
      fileStateGuardStmt(env.DB, file.id, 'binary', Number(file.head_rev)),
      ...texts.map(({ id, text }) =>
        env.DB.prepare('UPDATE cl_revisions SET text_body = ? WHERE id = ?').bind(text, id),
      ),
      // `updated_at` sengaja tetap: isi berkas tidak berubah.
      env.DB.prepare("UPDATE cl_files SET kind = 'text' WHERE id = ?").bind(file.id),
      writeAudit(env.DB, {
        ts: now,
        actor: 'system',
        action: 'countrylock.file_text',
        target: file.path,
        targetId: file.id,
        before: { path: file.path, role: file.role, kind: 'binary' },
        after: { path: file.path, role: file.role, kind: 'text' },
      }),
    ],
    CL_CONFLICTS,
    'Berkas berubah saat dikenali sebagai teks',
  );
  return true;
}

/**
 * Mengubah berkas biner lama yang seluruh revisinya memenuhi aturan teks (spek 2026-12-04 §7.6) menjadi berkas teks: isi
 * tiap revisi dibaca dari Drive ke `text_body`; id, jalur, riwayat, dan bundel terbit tetap. Idempoten, dijalankan
 * penjadwal (saat start lalu tiap jam) dan TIDAK PERNAH melempar: berkas yang gagal (Drive tak terjangkau atau belum
 * diatur) dilewati, dicatat satu baris, dan dicoba lagi pada putaran berikutnya.
 */
export async function upgradeClTextFiles(env: Env): Promise<{ converted: number }> {
  let converted = 0;
  let failed = 0;
  let firstError = '';
  try {
    const candidates = await env.DB.prepare(CANDIDATES_SQL)
      .bind(CL_TEXT_MAX_BYTES)
      .all<Candidate>();
    const startedAt = Date.now();
    for (const file of candidates.results) {
      if (Date.now() - startedAt > TEXT_UPGRADE_BUDGET_MS) break;
      try {
        if (await upgradeFile(env, file)) converted++;
      } catch (error) {
        failed++;
        firstError ||= String(error);
      }
    }
  } catch (error) {
    failed++;
    firstError ||= String(error);
  }
  if (failed > 0) {
    console.warn(
      `countrylock: ${failed} pemeriksaan berkas teks gagal, dicoba lagi nanti: ${redactSecrets(firstError)}`,
    );
  }
  return { converted };
}
