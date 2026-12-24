import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Db, toDbError } from '@server/core/db';
import { applyMigrations, loadMigrations, type Migration } from '@server/core/migrate';

/** Galat persiapan start: `connect` = MariaDB tak terjangkau, `migrate` = sebuah migrasi gagal. `main.ts` keluar kode 1. */
export class StartupError extends Error {
  readonly stage: 'connect' | 'migrate';

  constructor(stage: 'connect' | 'migrate', message: string, cause: unknown) {
    super(message, { cause });
    this.name = 'StartupError';
    this.stage = stage;
  }
}

/**
 * Persiapan basis data sebelum server mendengarkan: cek koneksi (`SELECT 1`), lalu terapkan migrasi yang belum
 * tercatat, satu per satu supaya galat menyebut migrasi yang gagal. Gagal cepat: proses tidak boleh melayani
 * permintaan di atas skema yang setengah jadi. Mengembalikan nama migrasi yang baru diterapkan.
 *
 * DDL MariaDB tidak transaksional dan migrasi ditulis idempoten (`IF NOT EXISTS`), jadi migrasi yang gagal di
 * tengah aman diulang pada start berikutnya. Satu kontainer `qc-app` per lingkungan: tidak ada dua proses yang
 * memigrasi skema yang sama serentak.
 */
export async function prepareDatabase(db: Db, migrations?: Migration[]): Promise<string[]> {
  try {
    await db.prepare('SELECT 1').first();
  } catch (error) {
    throw new StartupError(
      'connect',
      `Basis data tidak terjangkau: ${toDbError(error).message}`,
      error,
    );
  }
  const list = migrations ?? (await loadMigrations());
  const applied: string[] = [];
  for (const migration of list) {
    try {
      applied.push(...(await applyMigrations(db, [migration])));
    } catch (error) {
      throw new StartupError(
        'migrate',
        `Migrasi ${migration.name} gagal: ${toDbError(error).message}`,
        error,
      );
    }
  }
  return applied;
}

export interface FilesDirCheck {
  ok: boolean;
  /** Pesan galat (tanpa jalur lengkap dari pustaka) bila `ok` false. */
  error?: string;
  /** `true` = penyimpanan lokal dipakai untuk unggahan baru, jadi kegagalan harus menghentikan start. */
  fatal: boolean;
}

/**
 * Uji tulis `FILES_DIR` saat start: membuat `tmp/` dan menulis lalu menghapus satu berkas kecil. Bila
 * `FILES_STORAGE_DEFAULT=local`, gagal = `fatal` (unggahan baru pasti gagal; lebih baik berhenti jelas daripada menerima
 * traffic); bila `drive`, hanya peringatan (berkas Drive tetap dapat disajikan, hanya cache varian dan penyapu yang terganggu).
 */
export async function checkFilesDir(config: {
  filesDir: string;
  filesStorageDefault: 'drive' | 'local';
}): Promise<FilesDirCheck> {
  const fatal = config.filesStorageDefault === 'local';
  try {
    const tmp = join(config.filesDir, 'tmp');
    await mkdir(tmp, { recursive: true });
    const probe = join(tmp, `.write-test-${crypto.randomUUID()}`);
    await writeFile(probe, 'ok');
    await rm(probe, { force: true });
    return { ok: true, fatal };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    return {
      ok: false,
      fatal,
      error: `FILES_DIR (${config.filesDir}) tidak dapat ditulis${code ? ` (${code})` : ''}. Periksa pemilik folder (UID 1000:1000) dan izinnya.`,
    };
  }
}
