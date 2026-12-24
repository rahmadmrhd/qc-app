import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Env } from '@server/core/env';
import { createLocalFileStore } from '@server/core/file-store';
import { type AlertState, sendThrottled } from '@server/modules/backup/alert';

/** Waktu peringatan disk terakhir yang terkirim (tabel `settings`); selang minimum sama dengan peringatan cadangan. */
export const SETTING_FILES_DISK_ALERT_AT = 'FILES_DISK_ALERT_LAST_AT';
/** Ambang bawaan sisa ruang (persen) bila `Env` tak mengaturnya. */
export const DEFAULT_FILES_DISK_ALERT_PERCENT = 15;

const GIB = 1024 ** 3;
const gib = (bytes: number) => (bytes / GIB).toFixed(2);

let warnedUnconfigured = false;

async function hasLocalObjects(root: string): Promise<boolean> {
  try {
    return (await readdir(join(root, 'objects'))).length > 0;
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'ENOENT') return false;
    throw error;
  }
}

/**
 * Pemeriksaan jam-an: surel peringatan bila sisa ruang filesystem `FILES_DIR` di bawah `FILES_DISK_ALERT_PERCENT`
 * (bawaan 15), paling banyak sekali per 12 jam (`sendThrottled`). Hanya berlaku bila penyimpanan lokal dipakai
 * (`FILES_STORAGE_DEFAULT = local` atau `objects/` sudah berisi) dan SMTP serta `ALERT_TO` terkonfigurasi.
 */
export async function checkFilesDiskAlert(env: Env): Promise<AlertState> {
  const root = env.FILES_DIR;
  if (root === undefined || root === '') return 'skipped';
  if (env.FILES_STORAGE_DEFAULT !== 'local' && !(await hasLocalObjects(root))) return 'skipped';
  if (env.MAILER === undefined || (env.ALERT_TO ?? []).length === 0) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.warn(
        'peringatan disk berkas dinonaktifkan: SMTP_HOST/SMTP_FROM atau ALERT_TO belum dikonfigurasi (atau tidak valid) di .env',
      );
    }
    return 'skipped';
  }
  const { totalBytes, freeBytes } = await createLocalFileStore(root).diskSpace();
  if (totalBytes <= 0) return 'skipped';
  const threshold = env.FILES_DISK_ALERT_PERCENT ?? DEFAULT_FILES_DISK_ALERT_PERCENT;
  const freePercent = (freeBytes / totalBytes) * 100;
  if (freePercent >= threshold) return 'ok';
  return sendThrottled(env, SETTING_FILES_DISK_ALERT_AT, {
    subject: '[QC App] Peringatan: ruang disk penyimpanan berkas hampir penuh',
    text: `Sisa ruang disk tempat folder berkas "${basename(root)}" berada tinggal ${freePercent.toFixed(1)}% (${gib(freeBytes)} GB bebas dari ${gib(totalBytes)} GB), di bawah ambang ${threshold}%.\n\nGambar, lampiran, foto bukti, dan PDF hasil QC yang baru disimpan di disk server. Bila penuh, unggahan akan gagal. Tambah ruang disk atau pindahkan data lain sebelum penuh.`,
  });
}
