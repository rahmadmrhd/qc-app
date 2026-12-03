// Akses MariaDB untuk CLI (doctor, db:status, db:provision, db:up). Memakai `createDb` milik server (mysql2 hanya
// terpasang di `server/node_modules`, jadi skrip akar TIDAK boleh `import 'mysql2'` langsung) dan `buildMysqlUrl`
// (server/src/core/db-config.ts). Kata sandi hanya hidup di objek target; tidak pernah masuk pesan atau log.

import { createDb, DbError } from '../../../server/src/core/db';
import { buildMysqlUrl } from '../../../server/src/core/db-config';
import { pingDatabase } from '../../../server/test-support/db-ping';

export interface DbTarget {
  host: string;
  port: number;
  username: string;
  password: string;
  /** Tanpa nama = tanpa skema terpilih (akun admin, atau uji hak `qc_test`). */
  database?: string;
}

export interface DbSession {
  /** SELECT/SHOW: baris hasilnya. Nilai dari parameter di-bind (tanda tanya berurutan). */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Satu atau banyak pernyataan sekaligus (DDL, GRANT). Hanya untuk SQL tepercaya. */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export interface DbDriver {
  /** Membuka koneksi dan memastikannya menjawab (`SELECT 1`, batas 5 detik). Melempar bila gagal. */
  open(target: DbTarget): Promise<DbSession>;
}

const OPEN_TIMEOUT_MS = 5_000;

export function dbUrlOf(target: DbTarget): string {
  return buildMysqlUrl({
    host: target.host,
    port: target.port,
    username: target.username,
    password: target.password,
    ...(target.database !== undefined ? { database: target.database } : {}),
  });
}

export function realDbDriver(): DbDriver {
  return {
    async open(target) {
      const url = dbUrlOf(target);
      // Uji dulu dengan batas waktu pendek: `createDb` sendiri dapat menunggu puluhan detik pada koneksi yang menggantung.
      await pingDatabase(url, OPEN_TIMEOUT_MS);
      const db = createDb({ url, connectionLimit: 1 });
      return {
        query: async <T>(sql: string, params: unknown[] = []) =>
          (
            await db
              .prepare(sql)
              .bind(...params)
              .all<T>()
          ).results,
        exec: (sql) => db.exec(sql),
        close: () => db.close(),
      };
    },
  };
}

/** host/port/pengguna/kata sandi/skema dari URL `mysql://` (hasil resolver konfigurasi). Kurung IPv6 dibuang. */
export function targetFromUrl(url: string): DbTarget {
  const parsed = new URL(url);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  return {
    host: parsed.hostname.replace(/^\[|\]$/g, ''),
    port: parsed.port ? Number(parsed.port) : 3306,
    username: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    ...(database !== '' ? { database } : {}),
  };
}

export type DbFailureKind = 'unreachable' | 'timeout' | 'auth' | 'unknown-db' | 'denied' | 'other';

export interface DbFailure {
  kind: DbFailureKind;
  /** Kalimat Indonesia siap tampil. Tidak memuat kata sandi. */
  message: string;
}

const ER_ACCESS_DENIED = 1045;
const ER_BAD_DB = 1049;
const DENIED_ERRNOS = new Set([1044, 1142, 1227, 1370]);

/** Mengelompokkan galat koneksi/kueri menjadi sebab yang bisa dijelaskan ke developer. */
export function classifyDbError(error: unknown): DbFailure {
  if (error instanceof DbError) {
    if (error.kind === 'unavailable') {
      return {
        kind: 'unreachable',
        message: 'MariaDB tidak terjangkau (koneksi ditolak atau terputus)',
      };
    }
    if (error.errno === ER_ACCESS_DENIED) {
      return { kind: 'auth', message: 'pengguna atau kata sandi ditolak MariaDB' };
    }
    if (error.errno === ER_BAD_DB) {
      return { kind: 'unknown-db', message: 'skema (database) belum ada di MariaDB' };
    }
    if (DENIED_ERRNOS.has(error.errno)) {
      return { kind: 'denied', message: 'pengguna tidak punya hak untuk perintah ini' };
    }
    return { kind: 'other', message: `MariaDB menjawab galat ${error.errno || ''}`.trim() };
  }
  const text = error instanceof Error ? error.message : String(error);
  if (/tidak menjawab|timeout/i.test(text)) {
    return { kind: 'timeout', message: 'MariaDB tidak menjawab dalam batas waktu' };
  }
  return { kind: 'other', message: 'koneksi ke MariaDB gagal' };
}
