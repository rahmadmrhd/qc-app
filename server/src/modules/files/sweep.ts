import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAudit } from '@server/core/audit';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { JOB_SYSTEM_ACTOR } from '@server/modules/jobs/service';
import { isUlid } from '@shared/ids';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Unggahan yang tak pernah ditautkan dianggap yatim setelah selang ini (jauh di atas lama mengisi form). */
export const UNATTACHED_UPLOAD_MAX_AGE_MS = 7 * DAY_MS;
/** Hasil resize tanpa baris `files` dan `tmp/*.partial` baru tak disentuh: mungkin sedang ditulis. */
export const LOCAL_ORPHAN_GRACE_MS = HOUR_MS;
/** Berkas asli di `objects/` tanpa baris `files` baru dibuang setelah selang ini (jauh di atas jeda tulis berkas dan komit DB). */
export const ORPHAN_OBJECT_GRACE_MS = DAY_MS;
/** Aksi audit ringkasan penyapu unggahan yatim. */
export const SWEEP_UNATTACHED_ACTION = 'files.sweep_unattached';

/**
 * Menandai unggahan yatim (`owner_type = ''`, aktif, dibuat > 7 hari lalu) `pending_delete`; berkas dan barisnya dibuang
 * job `cleanup_qr` (`purgePendingFiles`). Satu `UPDATE` bersyarat, jadi idempoten dan aman bila dua proses berjalan
 * serentak (yang kedua tak mengubah baris yang sudah ditandai). Satu baris audit ringkasan bila ada yang ditandai.
 * Mengembalikan jumlah berkas yang ditandai.
 */
export async function sweepUnattachedUploads(env: Env): Promise<number> {
  const cutoff = new Date(nowOf(env) - UNATTACHED_UPLOAD_MAX_AGE_MS).toISOString();
  const result = await env.DB.prepare(
    "UPDATE files SET status = 'pending_delete' WHERE owner_type = '' AND status = 'active' AND created_at < ?",
  )
    .bind(cutoff)
    .run();
  const marked = result.meta?.changes ?? 0;
  if (marked > 0) {
    await env.DB.batch([
      writeAudit(env.DB, {
        ts: nowIso(env),
        actor: JOB_SYSTEM_ACTOR,
        action: 'files.sweep_unattached', // literal: penjaga audit-target membaca aksi dari teks sumber
        target: 'files',
        before: null,
        after: { marked, olderThanDays: UNATTACHED_UPLOAD_MAX_AGE_MS / DAY_MS },
      }),
    ]);
  }
  return marked;
}

async function entriesOf(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'ENOENT') return [];
    throw error;
  }
}

async function modifiedAt(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs;
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'ENOENT') return null;
    throw error;
  }
}

async function existingIds(env: Env, ids: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let from = 0; from < ids.length; from += 90) {
    const chunk = ids.slice(from, from + 90);
    const rows = await env.DB.prepare(
      `SELECT id FROM files WHERE id IN (${chunk.map(() => '?').join(',')})`,
    )
      .bind(...chunk)
      .all<{ id: string }>();
    for (const row of rows.results) found.add(row.id.trim());
  }
  return found;
}

/**
 * Jaring pengaman bila server mati di tengah hapus (hanya penyimpanan lokal, `FILES_DIR`): membuang folder
 * `derived/<id>` yang id-nya tak ada di tabel `files` dan `tmp/*.partial`, keduanya hanya bila terakhir berubah lebih
 * dari 1 jam lalu. Hanya menyentuh jalur di bawah `derived/` dan `tmp/`; nama folder derived yang bukan ULID diabaikan.
 * Tidak pernah melempar (galat dicatat, penjadwal tetap jalan). Mengembalikan jumlah entri yang dibuang.
 */
export async function sweepOrphanDerived(env: Env): Promise<number> {
  const root = env.FILES_DIR;
  if (root === undefined || root === '') return 0;
  const cutoff = nowOf(env) - LOCAL_ORPHAN_GRACE_MS;
  let removed = 0;
  try {
    const derivedRoot = join(root, 'derived');
    const candidates: string[] = [];
    for (const name of await entriesOf(derivedRoot)) {
      if (!isUlid(name)) continue;
      const mtime = await modifiedAt(join(derivedRoot, name));
      if (mtime !== null && mtime < cutoff) candidates.push(name);
    }
    const known = await existingIds(env, candidates);
    for (const id of candidates) {
      if (known.has(id)) continue;
      await rm(join(derivedRoot, id), { recursive: true, force: true });
      removed++;
    }
  } catch (error) {
    console.error(`penyapu hasil resize yatim gagal: ${String(error)}`);
  }
  try {
    const tmpRoot = join(root, 'tmp');
    for (const name of await entriesOf(tmpRoot)) {
      if (!name.endsWith('.partial')) continue;
      const mtime = await modifiedAt(join(tmpRoot, name));
      if (mtime === null || mtime >= cutoff) continue;
      await rm(join(tmpRoot, name), { force: true });
      removed++;
    }
  } catch (error) {
    console.error(`penyapu berkas sementara .partial gagal: ${String(error)}`);
  }
  return removed;
}

/**
 * Membuang berkas asli di `objects/<2 karakter>/<id>` yang tak punya baris `files` (proses mati di antara tulis berkas
 * dan komit DB, atau penghapusan berhenti di tengah) dan terakhir berubah lebih dari 24 jam lalu. Baris dengan status
 * apa pun dianggap ada (berkas `pending_delete` dibuang job pembersih, bukan di sini). Hanya menyentuh jalur
 * `objects/<xx>/<ULID>` yang `xx`-nya sama dengan dua karakter terakhir id; selain itu diabaikan. Tidak pernah melempar.
 * Mengembalikan jumlah berkas yang dibuang.
 */
export async function sweepOrphanObjects(env: Env): Promise<number> {
  const root = env.FILES_DIR;
  if (root === undefined || root === '') return 0;
  const cutoff = nowOf(env) - ORPHAN_OBJECT_GRACE_MS;
  let removed = 0;
  try {
    const objectsRoot = join(root, 'objects');
    for (const bucket of await entriesOf(objectsRoot)) {
      const bucketDir = join(objectsRoot, bucket);
      const candidates: string[] = [];
      for (const name of await entriesOf(bucketDir)) {
        if (!isUlid(name) || name.slice(-2) !== bucket) continue;
        const mtime = await modifiedAt(join(bucketDir, name));
        if (mtime !== null && mtime < cutoff) candidates.push(name);
      }
      if (candidates.length === 0) continue;
      const known = await existingIds(env, candidates);
      for (const id of candidates) {
        if (known.has(id)) continue;
        await rm(join(bucketDir, id), { force: true });
        removed++;
      }
    }
  } catch (error) {
    console.error(`penyapu berkas asli yatim gagal: ${String(error)}`);
  }
  return removed;
}
