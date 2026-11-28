import type { Env } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';
import { type ClDriver, SETTINGS_PATH, upgradeSettingsV1 } from '@shared/countrylock-bundle';
import { getClFile, saveClFile } from './files-service';
import { getFileByPath } from './repo';

/** Penulis revisi hasil peningkatan otomatis (bukan orang). */
const SYSTEM_ACTOR = { email: 'system' };
const UPGRADE_MESSAGE = 'Pengaturan diubah ke skema 2';
const DRIVERS: readonly ClDriver[] = ['mikrotik', 'ubiquiti'];

/** Id Merk hidup tertua menurut kunci Merk bawaan (`brands.key`) per driver; driver tanpa Merk hidup tak ada di hasil. */
async function brandIdsByDriver(env: Env): Promise<Partial<Record<ClDriver, string>>> {
  const result: Partial<Record<ClDriver, string>> = {};
  for (const driver of DRIVERS) {
    const row = await env.DB.prepare(
      `SELECT b.id FROM brands b WHERE b.\`key\` = ? AND ${liveWhere('b')} ORDER BY b.created_at, b.id LIMIT 1`,
    )
      .bind(driver)
      .first<{ id: string }>();
    if (row !== null) result[driver] = row.id;
  }
  return result;
}

/**
 * Meningkatkan `settings.json` terbaru dari skema 1 (dua driver tetap) ke skema 2 (profil per Merk) saat server start
 * (Fase 1b). Idempoten: sudah skema 2, bukan JSON, atau tidak ada berkas = `'none'`; skema 1 yang tak satu pun drivernya
 * punya Merk hidup (atau yang cacat) = `'skipped'` dan draf dibiarkan apa adanya (admin dapat memetakannya manual).
 * Penulisan lewat `saveClFile` (revisi baru berpenulis `system`, dijaga CAS `head_rev`), jadi penyimpanan serentak oleh
 * admin menang/kalah dengan aman: yang kalah `CONFLICT` dan dicatat pemanggil.
 */
export async function upgradeCountryLockSettings(
  env: Env,
): Promise<'upgraded' | 'skipped' | 'none'> {
  const file = await getFileByPath(env.DB, SETTINGS_PATH);
  if (file === null || file.kind !== 'text') return 'none';
  const detail = await getClFile(env, { id: file.id });
  if (detail.text === null) return 'none';
  let schema: unknown;
  try {
    schema = (JSON.parse(detail.text) as { schema?: unknown } | null)?.schema;
  } catch {
    return 'none';
  }
  if (schema !== 1) return 'none';

  const upgraded = upgradeSettingsV1(detail.text, await brandIdsByDriver(env));
  if (!upgraded.ok || upgraded.settings.profiles.length === 0) return 'skipped';
  await saveClFile(
    env,
    {
      path: file.path,
      role: 'settings',
      text: `${JSON.stringify(upgraded.settings, null, 2)}\n`,
      baseSeq: file.headRev,
      message: UPGRADE_MESSAGE,
    },
    SYSTEM_ACTOR,
  );
  return 'upgraded';
}
