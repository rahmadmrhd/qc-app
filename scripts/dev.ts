import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  APP_DB_VARS,
  assertDotEnvReadable,
  DbConfigError,
  type DbEnv,
  dbVarNameList,
  parseDotEnv,
  resolveDatabaseUrl,
} from '../server/src/core/db-config';
import { ROOT_DIR } from './paths';

// `bun run dev`: server Bun (:8788) dan Vite (:3000, proxy /api /auth /sync ke server) bersamaan. Ctrl+C menghentikan
// keduanya. Pertama kali: salin server/.env.example menjadi server/.env (atau `bun run qc env:init`), siapkan MariaDB lokal
// (`bun run qc db:up` untuk Docker, atau `bun run qc db:provision` untuk MariaDB sendiri tanpa Docker; khusus pemilik:
// `bun run db:tunnel` di terminal lain), lalu `bun run db:seed`. Lihat docs/dev-server.md.

const ENV_FILE = path.join(ROOT_DIR, 'server', '.env');
const TUNNEL_TIMEOUT_MS = 2000;

/** Nilai satu kunci dari isi berkas .env, dengan aturan yang sama dengan semua pembaca .env lain (`parseDotEnv`). */
export function readEnvValue(text: string, key: string): string | undefined {
  return parseDotEnv(text)[key];
}

/**
 * Konfigurasi DB dari `server/.env` (isi berkasnya) dan lingkungan proses: variabel yang diset di shell menang atas berkas,
 * sama seperti pemuat `.env` Bun yang dipakai server. Mengembalikan URL `mysql://` (dari DATABASE_URL atau DB_HOST dkk),
 * `undefined` bila tak ada yang diisi; melempar `DbConfigError` bila bentuknya campur, tak lengkap, tak sah, atau nilai DB
 * dari berkas akan dibaca server lain dari yang tertulis (`assertDotEnvReadable`). Nilai dari shell tidak pernah diubah Bun.
 */
export function resolveDevDatabase(fileText: string, env: DbEnv = process.env): string | undefined {
  const names = dbVarNameList(APP_DB_VARS);
  assertDotEnvReadable(
    fileText,
    names.filter((name) => env[name] === undefined),
  );
  const fromFile = parseDotEnv(fileText);
  const merged: DbEnv = {};
  for (const name of names) merged[name] = env[name] ?? fromFile[name];
  return resolveDatabaseUrl(merged);
}

/** host:port basis data bila URL menunjuk loopback (DB lokal atau terowongan SSH, perlu diperiksa dulu); selain itu null. */
export function tunnelTarget(databaseUrl: string): { host: string; port: number } | null {
  try {
    const url = new URL(databaseUrl);
    const loopback = ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(url.hostname);
    return loopback ? { host: url.hostname, port: Number(url.port || 3306) } : null;
  } catch {
    return null;
  }
}

async function canConnect(host: string, port: number): Promise<boolean> {
  try {
    const socket = await Promise.race([
      Bun.connect({ hostname: host, port, socket: { data() {}, error() {} } }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), TUNNEL_TIMEOUT_MS),
      ),
    ]);
    socket.end();
    return true;
  } catch {
    return false;
  }
}

/** Pesan saat MariaDB di host:port tak menjawab: menyebut semua jalur (DB lokal Docker, tanpa Docker, terowongan pemilik). */
export function unreachableMessage(target: { host: string; port: number }): string {
  return [
    `MariaDB dev tidak terjangkau di ${target.host}:${target.port}. Siapkan DB sesuai jalur yang kamu pakai, lalu ulangi \`bun run dev\`:`,
    '  - DB lokal lewat Docker: `bun run qc db:up`',
    '  - MariaDB sendiri tanpa Docker: nyalakan layanan MariaDB, lalu `bun run qc db:provision` (sekali saja)',
    '  - Khusus pemilik (DB dev di VPS): `bun run db:tunnel` di terminal lain (biarkan terbuka)',
    'Periksa juga host dan port di server/.env (`bun run qc doctor` memeriksa semuanya).',
  ].join('\n');
}

async function preflight(): Promise<void> {
  if (!existsSync(ENV_FILE)) {
    console.error(
      'server/.env belum ada. Jalankan `bun run qc env:init`, atau salin server/.env.example menjadi server/.env dan isi konfigurasi DB (DB_HOST, DB_PORT, DB_DATABASE, DB_USERNAME, DB_PASSWORD; lihat docs/dev-server.md).',
    );
    process.exit(1);
  }
  let databaseUrl: string | undefined;
  try {
    databaseUrl = resolveDevDatabase(readFileSync(ENV_FILE, 'utf8'));
  } catch (error) {
    if (!(error instanceof DbConfigError)) throw error;
    console.error(`Konfigurasi DB di server/.env bermasalah: ${error.message}`);
    process.exit(1);
  }
  if (databaseUrl === undefined) {
    console.error(
      'Konfigurasi DB di server/.env belum diisi: isi DB_HOST, DB_PORT, DB_DATABASE, DB_USERNAME, DB_PASSWORD (atau DATABASE_URL). Lihat server/.env.example.',
    );
    process.exit(1);
  }
  const target = tunnelTarget(databaseUrl);
  if (target && !(await canConnect(target.host, target.port))) {
    console.error(unreachableMessage(target));
    process.exit(1);
  }
}

async function main(): Promise<void> {
  await preflight();
  const children = [
    Bun.spawn(['bun', 'run', 'dev:server'], { stdout: 'inherit', stderr: 'inherit' }),
    Bun.spawn(['bun', 'run', '--cwd', 'web', 'dev'], { stdout: 'inherit', stderr: 'inherit' }),
  ];

  const stop = () => {
    for (const child of children) child.kill();
  };
  process.on('SIGINT', () => {
    stop();
    process.exit(0);
  });
  process.on('SIGTERM', stop);

  // Salah satu berhenti (galat atau ditutup) -> hentikan yang lain.
  await Promise.race(children.map((child) => child.exited));
  stop();
  process.exit(1);
}

if (import.meta.main) await main();
