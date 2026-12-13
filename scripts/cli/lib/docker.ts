// Pembantu Docker Compose untuk DB lokal (`deploy/compose.dev.yml`, proyek `qc-local`).
import { join } from 'node:path';
import type { DbTarget } from './db';
import { defaultPort, LOCAL_DB, parsePort } from './local-db';
import { CliError, type Context, type OptionSpec, UsageError } from './types';

/** Alternatif bila Docker tidak ada: dipakai di semua pesan "Docker tidak tersedia". */
export const NO_DOCKER_HINTS = [
  'Pasang Docker Desktop (atau Docker Engine), lalu ulangi; ATAU',
  'Pakai MariaDB 11.8 yang dipasang sendiri tanpa Docker: nyalakan MariaDB, lalu `bun run qc db:provision` dan `bun run qc env:init --native` (rinci: docs/dev/database-and-migrations.md).',
];

export function composeFile(root: string): string {
  return join(root, ...LOCAL_DB.composeFile.split('/'));
}

/** argv `docker compose -f <jalur absolut> -p qc-local ...`. Jalur absolut agar aman untuk folder berspasi. */
export function composeArgv(root: string, ...args: string[]): string[] {
  return ['docker', 'compose', '-f', composeFile(root), '-p', LOCAL_DB.project, ...args];
}

/** Lingkungan child compose: `QC_LOCAL_DB_PORT` mengalahkan isi `deploy/.env` (variabel proses menang). */
export function composeEnv(port: number): Record<string, string> {
  return { [LOCAL_DB.portEnv]: String(port) };
}

/** Docker CLI ada dan daemonnya hidup; selain itu `CliError` dengan petunjuk. */
export async function requireDocker(ctx: Pick<Context, 'exec'>): Promise<void> {
  const result = await ctx.exec.run(['docker', 'version', '--format', '{{.Server.Version}}']);
  if (result.notFound) {
    throw new CliError('Docker tidak ditemukan di PATH.', NO_DOCKER_HINTS);
  }
  if (result.code !== 0) {
    throw new CliError(
      'Docker terpasang tetapi daemon-nya tidak menjawab (Docker Desktop belum dinyalakan?).',
      [
        'Nyalakan Docker Desktop lalu tunggu sampai statusnya berjalan, kemudian ulangi; ATAU',
        'Pakai MariaDB sendiri tanpa Docker: `bun run qc db:provision` (rinci: docs/dev/database-and-migrations.md).',
      ],
    );
  }
}

/**
 * Port host tempat kontainer DB lokal yang SEDANG berjalan menerbitkan 3306, dan apakah hanya ke loopback; `undefined` bila
 * kontainernya tidak berjalan atau Docker tidak menjawab.
 */
export async function runningLocalDb(
  ctx: Pick<Context, 'exec'>,
): Promise<{ port: number; loopbackOnly: boolean } | undefined> {
  const inspect = await ctx.exec.run([
    'docker',
    'inspect',
    '-f',
    '{{.State.Status}}',
    LOCAL_DB.container,
  ]);
  if (inspect.notFound || inspect.code !== 0 || inspect.stdout.trim() !== 'running') {
    return undefined;
  }
  const published = await ctx.exec.run(['docker', 'port', LOCAL_DB.container, '3306/tcp']);
  const lines = published.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const match = /:(\d+)$/.exec(lines[0] ?? '');
  if (!match) return undefined;
  return {
    port: Number(match[1]),
    loopbackOnly: lines.every((line) => /^(127(\.\d{1,3}){3}|\[::1\]):\d+$/.test(line)),
  };
}

export function localAppTarget(port: number): DbTarget {
  return {
    host: LOCAL_DB.host,
    port,
    username: LOCAL_DB.appUser,
    password: LOCAL_DB.appPassword,
    database: LOCAL_DB.database,
  };
}

/**
 * Menunggu DB lokal benar-benar siap: login `qc_dev` berhasil (artinya skrip init sudah selesai, bukan hanya kontainer
 * sehat). Mencoba hingga `attempts` kali dengan jeda `intervalMs`.
 */
export async function waitForLogin(
  ctx: Pick<Context, 'db' | 'net' | 'sleep'>,
  target: DbTarget,
  attempts = 60,
  intervalMs = 1000,
): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    if (await ctx.net.canConnect(target.host, target.port, 1000)) {
      try {
        const session = await ctx.db.open(target);
        await session.close();
        return true;
      } catch {
        // belum siap (skrip init masih berjalan): coba lagi
      }
    }
    if (i < attempts - 1) await ctx.sleep(intervalMs);
  }
  return false;
}

export const PORT_OPTION: OptionSpec = {
  name: 'port',
  type: 'string',
  valueName: 'N',
  description: `Port publish di host (bawaan ${LOCAL_DB.dockerPort}, atau variabel ${LOCAL_DB.portEnv}).`,
};

/** Port perintah db:* berbasis compose: `--port` > `QC_LOCAL_DB_PORT` > 3307. */
export function composePort(flag: string | undefined, env: string | undefined): number {
  let flagPort: number | undefined;
  if (flag !== undefined) {
    flagPort = parsePort(flag);
    if (flagPort === undefined)
      throw new UsageError(`--port "${flag}" harus bilangan bulat 1-65535`);
  }
  return defaultPort('docker', { flag: flagPort, env });
}
