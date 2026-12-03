// Membaca konfigurasi DB dari server/.env dan server/.env.test dengan aturan yang sama dengan server dan tes
// (resolver `server/src/core/db-config.ts`; variabel shell menang atas berkas, seperti pemuat `.env` Bun).
import { join } from 'node:path';
import {
  APP_DB_VARS,
  DbConfigError,
  dbVarNameList,
  parseDotEnv,
} from '../../../server/src/core/db-config';
import { testDbUrl } from '../../../server/test-support/db-env';
import { resolveDevDatabase } from '../../dev';
import { type DbTarget, targetFromUrl } from './db';
import { isLoopbackHost, LOCAL_DB } from './local-db';
import { PATHS } from './project';
import type { Context } from './types';

type EnvContext = Pick<Context, 'fs' | 'root' | 'env'>;

export type DbResolution =
  | {
      ok: true;
      url: string;
      target: DbTarget;
      /** Variabel DB yang diset di shell dan berbeda dari isi berkas (shell menang). */
      shellOverrides: string[];
    }
  /** `expansion` (`$` tanpa escape) dan `multiline` (kutip menelan baris): server membaca lain dari isi berkas .env. */
  | { ok: false; reason: 'missing' | 'invalid' | 'expansion' | 'multiline'; message: string };

function failureOf(error: DbConfigError): DbResolution {
  const reason = error.kind === 'expansion' || error.kind === 'multiline' ? error.kind : 'invalid';
  return { ok: false, reason, message: error.message };
}

/** Koneksi aplikasi dari server/.env (+ shell). */
export function resolveAppDb(ctx: EnvContext): DbResolution {
  const file = join(ctx.root, PATHS.serverEnv);
  const fileText = ctx.fs.exists(file) ? ctx.fs.readFile(file) : '';
  try {
    const url = resolveDevDatabase(fileText, ctx.env);
    if (url === undefined) {
      return {
        ok: false,
        reason: 'missing',
        message:
          'konfigurasi DB (DB_HOST, DB_PORT, DB_DATABASE, DB_USERNAME, DB_PASSWORD) belum diisi',
      };
    }
    const fromFile = parseDotEnv(fileText);
    const shellOverrides = dbVarNameList(APP_DB_VARS).filter((name) => {
      const shell = ctx.env[name];
      return (
        shell !== undefined &&
        shell !== '' &&
        fromFile[name] !== undefined &&
        fromFile[name] !== shell
      );
    });
    return { ok: true, url, target: targetFromUrl(url), shellOverrides };
  } catch (error) {
    if (error instanceof DbConfigError) return failureOf(error);
    throw error;
  }
}

/** Koneksi tes dari lingkungan atau server/.env.test (sumber pertama yang memuat variabel QC_TEST_DB_* menang utuh). */
export function resolveTestDb(ctx: EnvContext): DbResolution {
  try {
    const url = testDbUrl({
      env: ctx.env,
      file: join(ctx.root, PATHS.serverEnvTest),
      read: (file) => ctx.fs.readFile(file),
    });
    return { ok: true, url, target: targetFromUrl(url), shellOverrides: [] };
  } catch (error) {
    if (error instanceof DbConfigError) return failureOf(error);
    // `testDbUrl` melempar Error biasa (bukan DbConfigError) bila tak ada satu pun variabel QC_TEST_DB_* yang terisi.
    if (error instanceof Error) {
      return { ok: false, reason: 'missing', message: 'QC_TEST_DB_* belum diisi' };
    }
    throw error;
  }
}

/** Variabel lingkungan yang berlaku bagi server: isi berkas, lalu shell menimpa (seperti pemuat `.env` Bun). */
export function effectiveServerEnv(ctx: EnvContext): Record<string, string | undefined> {
  const file = join(ctx.root, PATHS.serverEnv);
  const merged: Record<string, string | undefined> = ctx.fs.exists(file)
    ? { ...parseDotEnv(ctx.fs.readFile(file)) }
    : {};
  for (const [name, value] of Object.entries(ctx.env))
    if (value !== undefined) merged[name] = value;
  return merged;
}

/**
 * DB_PORT yang ditulis di server/.env (shell diabaikan) bila layak dipakai sebagai port kontainer Docker: host loopback, dan
 * bukan port terowongan pemilik atau port bawaan MariaDB sendiri (keduanya milik server lain di mesin ini).
 */
export function dockerPortFromEnvFile(ctx: EnvContext): number | undefined {
  const resolved = resolveAppDb({ fs: ctx.fs, root: ctx.root, env: {} });
  if (!resolved.ok) return undefined;
  const { host, port } = resolved.target;
  if (!isLoopbackHost(host)) return undefined;
  if (port === LOCAL_DB.tunnelPort || port === LOCAL_DB.nativePort) return undefined;
  return port;
}

/**
 * Peringatan bila konfigurasi aplikasi menunjuk port lain dari DB lokal yang baru disiapkan. `envInitFlag` = pilihan
 * tambahan env:init pada saran (`--native` untuk MariaDB sendiri).
 */
export function warnPortMismatch(
  ctx: EnvContext & Pick<Context, 'out'>,
  port: number,
  envInitFlag: '' | '--native' = '',
): void {
  const configured = resolveAppDb(ctx);
  if (configured.ok && configured.target.port !== port) {
    const flag = envInitFlag === '' ? '' : ` ${envInitFlag}`;
    ctx.out.warn(
      `DB_PORT di server/.env = ${configured.target.port}, tetapi DB lokal ada di port ${port}. Sesuaikan DB_PORT dan QC_TEST_DB_PORT, atau: bun run qc env:init --force${flag} --port ${port}`,
    );
  }
}

/** Langkah env:init untuk "Langkah berikutnya"; kosong bila server/.env sudah ada. */
export function envInitSteps(ctx: EnvContext, args: string): string[] {
  if (ctx.fs.exists(join(ctx.root, PATHS.serverEnv))) return [];
  return [`bun run qc env:init${args}   (membuat server/.env dan server/.env.test)`];
}
