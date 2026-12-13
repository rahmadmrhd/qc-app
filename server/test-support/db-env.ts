import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  assertDotEnvReadable,
  DbConfigError,
  type DbEnv,
  dbVarNameList,
  parseDotEnv,
  resolveTestDatabaseUrl,
  TEST_DB_VARS,
} from '@server/core/db-config';

const MISSING_HINT =
  'Konfigurasi DB tes kosong. Isi QC_TEST_DB_HOST, QC_TEST_DB_PORT, QC_TEST_DB_USERNAME, dan QC_TEST_DB_PASSWORD di server/.env.test (lihat server/.env.test.example; bentuk URL QC_TEST_DB_URL tetap didukung). DB lokal: jalankan `bun run qc db:up` (Docker) atau `bun run qc db:provision` (MariaDB sendiri tanpa Docker); khusus pemilik: `bun run db:tunnel` di terminal lain.';

interface TestDbUrlOptions {
  env?: Record<string, string | undefined>;
  /** Berkas cadangan bila variabel belum dimuat (mis. `bun test` dari root repo, bukan server/). */
  file?: string;
  /** Pembaca berkas (bawaan: sistem berkas sungguhan). CLI `qc` menyuntik pembaca miliknya. */
  read?: (file: string) => string;
}

function hasAnyTestVar(source: DbEnv): boolean {
  return dbVarNameList(TEST_DB_VARS).some((name) => (source[name]?.trim() ?? '') !== '');
}

/**
 * URL MariaDB untuk tes (dari `QC_TEST_DB_URL`, atau disusun dari `QC_TEST_DB_HOST`/`PORT`/`USERNAME`/`PASSWORD`).
 * Berakhiran `/` (tanpa nama database) untuk pengguna qc_test. Fungsi ini tidak menggabungkan dua sumbernya per variabel:
 * bila lingkungan proses memuat salah satu `QC_TEST_DB_*`, hanya lingkungan yang dipakai; selain itu hanya berkas
 * `server/.env.test`. Itu berlaku saat berkas belum dimuat ke lingkungan (`bun run`: runner scripts/test.ts dan CLI `qc`).
 * Di dalam `bun test` yang berjalan dari server/, Bun lebih dulu memuat .env.test ke `process.env` dan MENGGABUNGKANNYA
 * dengan variabel shell per variabel (shell menang), jadi mis. `QC_TEST_DB_URL` di shell + `QC_TEST_DB_*` di berkas menjadi
 * campuran (galat), dan `$` tanpa escape di berkas sudah diganti Bun sebelum sampai di sini (hanya cabang berkas yang
 * dapat menolaknya).
 */
export function testDbUrl(options: TestDbUrlOptions = {}): string {
  const env = options.env ?? process.env;
  if (hasAnyTestVar(env)) return required(resolveTestDatabaseUrl(env));
  const file = options.file ?? join(import.meta.dir, '..', '.env.test');
  const read = options.read ?? ((path: string) => readFileSync(path, 'utf8'));
  let text = '';
  try {
    text = read(file);
  } catch {
    // berkas tidak ada: jatuh ke galat di bawah
  }
  const fromFile = parseDotEnv(text);
  if (!hasAnyTestVar(fromFile)) throw new Error(MISSING_HINT);
  try {
    assertDotEnvReadable(text, dbVarNameList(TEST_DB_VARS));
    return required(resolveTestDatabaseUrl(fromFile));
  } catch (error) {
    if (error instanceof DbConfigError) {
      throw new DbConfigError(
        error.kind,
        error.variables,
        `${error.message} (diisi di ${basename(file)})`,
      );
    }
    throw error;
  }
}

function required(url: string | undefined): string {
  if (url === undefined) throw new Error(MISSING_HINT);
  return url;
}

/** Awalan skema tes sementara; pola `qc_test_%` adalah satu-satunya yang boleh dibuat pengguna qc_test. */
export const TEST_SCHEMA_PREFIX = 'qc_test_';

/**
 * Nama skema sementara `qc_test_<epoch detik>_<hex>`. Stempel waktu memungkinkan pembersihan skema yatim milik
 * proses tes yang mati (`sweepOrphanSchemas`).
 */
export function newTestSchemaName(): string {
  const seconds = Math.floor(Date.now() / 1000);
  return `${TEST_SCHEMA_PREFIX}${seconds}_${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`;
}
