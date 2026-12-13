// `bun run qc doctor`: memeriksa apakah mesin ini siap menjalankan proyek (Bun, dependensi, git, Docker (opsional),
// server/.env, MariaDB: koneksi, versi, kolasi, sql_mode, hak akun tes, migrasi). Hanya membaca; satu-satunya yang
// ditulis ke DB adalah skema sementara qc_test_doctor_probe untuk menguji hak akun tes (selalu dihapus lagi).
// Keluaran OK / PERINGATAN / GAGAL + petunjuk perbaikan (menyebut jalur Docker maupun tanpa Docker); kode keluar 1
// bila ada GAGAL.
import { join } from 'node:path';
import { ConfigError, loadConfig } from '../../../server/src/config';
import {
  APP_DB_VARS,
  DOTENV_DOLLAR_HINT,
  DOTENV_QUOTE_HINT,
  dbVarNameList,
  dotEnvExpansions,
  dotEnvMultiline,
  TEST_DB_VARS,
} from '../../../server/src/core/db-config';
import { migrationNameProblem } from '../../../server/src/core/migration-names';
import { classifyDbError, type DbSession, type DbTarget } from '../lib/db';
import {
  type Check,
  checkBindAddress,
  checkSchemaCollation,
  checkServerVariables,
  checkServerVersion,
  checkTestUserProbe,
  printChecks,
  probeTestUser,
  readBindAddress,
} from '../lib/db-checks';
import { NO_DOCKER_HINTS, runningLocalDb } from '../lib/docker';
import { effectiveServerEnv, resolveAppDb, resolveTestDb } from '../lib/env-files';
import { isLoopbackHost, LOCAL_DB } from '../lib/local-db';
import { PATHS } from '../lib/project';
import { type Command, type Context, UsageError } from '../lib/types';

const DOLLAR_FIX = `Di berkas itu, ${DOTENV_DOLLAR_HINT}. Contoh: DB_PASSWORD='sandi\\$aneh'.`;
const QUOTE_FIX = `Di berkas itu, ${DOTENV_QUOTE_HINT}.`;

const START_HINT_DB = [
  'Docker: `bun run qc db:up`',
  'Tanpa Docker: nyalakan MariaDB 11.8 milikmu, lalu `bun run qc db:provision`',
  'Khusus pemilik: `bun run db:tunnel` di terminal lain',
];

async function checkTools(ctx: Context, checks: Check[]): Promise<void> {
  checks.push({ status: 'ok', title: `Bun ${ctx.bunVersion}` });

  const root = ctx.root;
  const hasModules = ctx.fs.exists(join(root, PATHS.nodeModulesDir));
  const hasMysql = ctx.fs.exists(join(root, PATHS.serverNodeModulesDir, 'mysql2'));
  checks.push(
    hasModules && hasMysql
      ? { status: 'ok', title: 'Dependensi terpasang (node_modules)' }
      : {
          status: 'fail',
          title: 'Dependensi belum terpasang',
          fix: ['Jalankan `bun install` di akar proyek.'],
        },
  );

  const git = await ctx.exec.run(['git', '--version']);
  checks.push(
    git.notFound || git.code !== 0
      ? {
          status: 'fail',
          title: 'git tidak ditemukan',
          fix: ['Pasang git: https://git-scm.com/downloads'],
        }
      : { status: 'ok', title: git.stdout.trim() || 'git terpasang' },
  );

  const docker = await ctx.exec.run(['docker', 'version', '--format', '{{.Server.Version}}']);
  if (docker.notFound) {
    checks.push({
      status: 'warn',
      title: 'Docker tidak ditemukan (opsional)',
      detail: 'Tanpa Docker kamu tetap bisa memakai MariaDB sendiri.',
      fix: NO_DOCKER_HINTS,
    });
  } else if (docker.code !== 0) {
    checks.push({
      status: 'warn',
      title: 'Docker terpasang tetapi daemon-nya tidak menjawab (opsional)',
      fix: ['Nyalakan Docker Desktop bila kamu memakai `bun run qc db:up`.'],
    });
  } else {
    checks.push({ status: 'ok', title: `Docker ${docker.stdout.trim()}` });
  }
}

/** server/.env: ada, dan lolos `loadConfig` (variabel wajib, aturan dev-login, dst.). Mengembalikan false bila tidak dapat dipakai. */
function checkEnvFile(ctx: Context, checks: Check[]): boolean {
  const file = join(ctx.root, PATHS.serverEnv);
  if (!ctx.fs.exists(file)) {
    checks.push({
      status: 'fail',
      title: 'server/.env belum ada',
      fix: [
        'Jalankan `bun run qc env:init` (atau salin server/.env.example menjadi server/.env dan sesuaikan).',
      ],
    });
    return false;
  }
  try {
    loadConfig(effectiveServerEnv(ctx));
    checks.push({ status: 'ok', title: 'server/.env lengkap dan sah (loadConfig lolos)' });
    return true;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    checks.push({
      status: 'fail',
      title: 'server/.env bermasalah',
      detail: error.problems.join('; '),
      fix: [
        'Lihat server/.env.example untuk nama variabel dan nilai contohnya, atau jalankan `bun run qc env:init --force`.',
      ],
    });
    return false;
  }
}

/**
 * Nilai di berkas .env yang dibaca server dan `bun test` lain dari yang tertulis (`$` tanpa escape, kutip menelan baris).
 * Variabel DB = gagal; variabel lain = peringatan (bisa disengaja). Variabel yang diset di shell dilewati: shell menang atas
 * berkas, jadi isi berkasnya tidak dipakai.
 */
function checkDotEnvReadable(ctx: Context, checks: Check[]): void {
  const files = [
    { rel: PATHS.serverEnv, db: dbVarNameList(APP_DB_VARS) },
    { rel: PATHS.serverEnvTest, db: dbVarNameList(TEST_DB_VARS) },
  ];
  for (const { rel, db } of files) {
    const file = join(ctx.root, rel);
    if (!ctx.fs.exists(file)) continue;
    const text = ctx.fs.readFile(file);
    const problems = [
      {
        names: dotEnvExpansions(text),
        what: 'memuat `$` tanpa escape (pemuat .env Bun akan menggantinya)',
        fix: DOLLAR_FIX,
      },
      {
        names: dotEnvMultiline(text),
        what: 'terkena kutip yang tidak ditutup di barisnya (pemuat .env Bun menelan baris berikutnya)',
        fix: QUOTE_FIX,
      },
    ];
    for (const { names, what, fix } of problems) {
      const inFile = names.filter((name) => ctx.env[name] === undefined);
      const critical = inFile.filter((name) => db.includes(name));
      const other = inFile.filter((name) => !db.includes(name));
      if (critical.length > 0) {
        checks.push({
          status: 'fail',
          title: `${rel}: ${critical.join(', ')} ${what}`,
          fix: [fix],
        });
      }
      if (other.length > 0) {
        checks.push({
          status: 'warn',
          title: `${rel}: ${other.join(', ')} ${what}`,
          detail: 'Abaikan bila memang disengaja.',
          fix: [fix],
        });
      }
    }
  }
}

/** Petunjuk untuk konfigurasi DB yang ditolak; `otherwise` untuk yang kosong atau tak lengkap. */
function fixFor(reason: string, otherwise: string): string {
  if (reason === 'expansion') return DOLLAR_FIX;
  return reason === 'multiline' ? QUOTE_FIX : otherwise;
}

async function openOrReport(
  ctx: Context,
  target: DbTarget,
  label: string,
  checks: Check[],
): Promise<DbSession | undefined> {
  const where = `${target.host}:${target.port}`;
  if (!(await ctx.net.canConnect(target.host, target.port, 2000))) {
    checks.push({
      status: 'fail',
      title: `${label}: tidak ada yang mendengarkan di ${where}`,
      fix: START_HINT_DB,
    });
    return undefined;
  }
  try {
    return await ctx.db.open(target);
  } catch (error) {
    const failure = classifyDbError(error);
    const fix =
      failure.kind === 'auth'
        ? [
            `Periksa username/kata sandi untuk ${label} di server/.env (dan server/.env.test).`,
            'Akun lokal dibuat `bun run qc db:up` (Docker) atau `bun run qc db:provision` (tanpa Docker).',
          ]
        : failure.kind === 'unknown-db'
          ? [
              'Skema belum ada: `bun run qc db:up` (Docker) atau `bun run qc db:provision` (tanpa Docker).',
            ]
          : START_HINT_DB;
    checks.push({ status: 'fail', title: `${label}: ${failure.message} (${where})`, fix });
    return undefined;
  }
}

async function checkAppDatabase(
  ctx: Context,
  checks: Check[],
  loopbackContainer: boolean,
): Promise<void> {
  const resolved = resolveAppDb(ctx);
  if (!resolved.ok) {
    checks.push({
      status: 'fail',
      title: `Konfigurasi DB aplikasi: ${resolved.message}`,
      fix: [
        fixFor(
          resolved.reason,
          'Isi DB_HOST, DB_PORT, DB_DATABASE, DB_USERNAME, DB_PASSWORD di server/.env (`bun run qc env:init`).',
        ),
      ],
    });
    return;
  }
  const { target } = resolved;
  checks.push({
    status: 'ok',
    title: `Konfigurasi DB aplikasi: ${target.username}@${target.host}:${target.port}/${target.database ?? ''}`,
  });
  if (resolved.shellOverrides.length > 0) {
    checks.push({
      status: 'warn',
      title: `Variabel di shell menimpa server/.env: ${resolved.shellOverrides.join(', ')}`,
      detail:
        'Variabel lingkungan menang atas berkas .env (proyek Laravel lain sering mengekspor DB_* global).',
      fix: [
        'Hapus variabelnya dari shell (PowerShell: Remove-Item Env:DB_HOST) bila tidak disengaja.',
      ],
    });
  }
  if (target.database !== LOCAL_DB.database) {
    checks.push({
      status: 'warn',
      title: `DB_DATABASE = ${target.database ?? '(kosong)'}, bukan ${LOCAL_DB.database}`,
      detail: 'bun run db:seed hanya mau berjalan terhadap skema bernama qc_dev.',
    });
  }

  const session = await openOrReport(ctx, target, `Akun ${target.username}`, checks);
  if (session === undefined) return;
  try {
    checks.push({ status: 'ok', title: 'Koneksi DB aplikasi berhasil' });
    const [vars] = await session.query<{
      version: string;
      collation_server: string;
      charset_server: string;
      sql_mode: string;
      max_connections: number;
    }>(
      'SELECT VERSION() AS version, @@collation_server AS collation_server, @@character_set_server AS charset_server, @@sql_mode AS sql_mode, @@max_connections AS max_connections',
    );
    if (vars !== undefined) {
      checks.push(checkServerVersion(vars.version));
      checks.push(...checkServerVariables(vars));
    }
    if (target.database !== undefined) {
      const rows = await session.query<{ collation: string }>(
        'SELECT DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?',
        [target.database],
      );
      checks.push(checkSchemaCollation(target.database, rows[0]?.collation));
    }
    checks.push(await checkMigrations(ctx, session));
    // MariaDB yang dipasang sendiri bisa terbuka ke jaringan. Dikecualikan: kontainer yang hanya di-publish ke loopback
    // dan terowongan pemilik (di dalamnya server memang mendengarkan semua antarmuka).
    if (isLoopbackHost(target.host) && target.port !== LOCAL_DB.tunnelPort && !loopbackContainer) {
      checks.push(checkBindAddress(await readBindAddress(session)));
    }
  } finally {
    await session.close().catch(() => undefined);
  }
}

/** Migrasi di folder vs yang tercatat: nama tak sah = gagal; tertunda = info; DB lebih maju dari kode = peringatan. */
async function checkMigrations(ctx: Context, session: DbSession): Promise<Check> {
  const names = ctx.fs
    .readDir(join(ctx.root, PATHS.migrationsDir))
    .filter((entry) => !entry.isDir && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort();
  const invalid = names
    .map(migrationNameProblem)
    .filter((problem): problem is string => problem !== null);
  if (invalid.length > 0) {
    return {
      status: 'fail',
      title: 'Ada nama berkas migrasi yang tidak sah',
      detail: invalid.join(' '),
      fix: [
        'Ganti nama berkas yang salah (format YYYYMMDDHHMMSS_nama.sql), atau buat ulang dengan `bun run qc make:migration`.',
      ],
    };
  }
  let applied: string[];
  try {
    applied = (await session.query<{ name: string }>('SELECT name FROM schema_migrations')).map(
      (row) => row.name,
    );
  } catch (error) {
    // Tabel belum ada (DB baru): semua migrasi tertunda, diterapkan saat server start atau db:seed.
    if ((error as { errno?: number }).errno === 1146) {
      return {
        status: 'ok',
        title: `${names.length} migrasi belum diterapkan (DB masih kosong)`,
        detail: 'Diterapkan otomatis saat `bun run dev` atau `bun run db:seed`.',
      };
    }
    return {
      status: 'warn',
      title: `Migrasi tidak dapat dibaca: ${classifyDbError(error).message}`,
    };
  }
  const known = new Set(names);
  const done = new Set(applied);
  const pending = names.filter((name) => !done.has(name));
  const ahead = applied.filter((name) => !known.has(name));
  if (ahead.length > 0) {
    return {
      status: 'warn',
      title: `DB memuat ${ahead.length} migrasi yang tidak ada di cabang ini`,
      detail: `Mis. ${ahead[0]}. Biasanya karena DB dipakai bersama atau cabang ini lebih lama dari dev.`,
      fix: ['Update cabang dari dev, atau pakai DB sendiri (`bun run qc db:reset --yes`).'],
    };
  }
  return {
    status: 'ok',
    title:
      pending.length === 0
        ? `Semua ${names.length} migrasi sudah diterapkan`
        : `${pending.length} migrasi belum diterapkan (diterapkan otomatis saat server start)`,
  };
}

async function checkTestDatabase(ctx: Context, checks: Check[]): Promise<void> {
  const resolved = resolveTestDb(ctx);
  if (!resolved.ok) {
    checks.push({
      status: 'fail',
      title: `Konfigurasi DB tes: ${resolved.message}`,
      fix: [
        fixFor(
          resolved.reason,
          'Isi QC_TEST_DB_HOST, QC_TEST_DB_PORT, QC_TEST_DB_USERNAME, QC_TEST_DB_PASSWORD di server/.env.test (`bun run qc env:init`).',
        ),
      ],
    });
    return;
  }
  const { target } = resolved;
  checks.push({
    status: 'ok',
    title: `Konfigurasi DB tes: ${target.username}@${target.host}:${target.port}`,
  });
  const session = await openOrReport(ctx, { ...target }, `Akun tes ${target.username}`, checks);
  if (session === undefined) return;
  try {
    checks.push(checkTestUserProbe(await probeTestUser(session)));
  } finally {
    await session.close().catch(() => undefined);
  }
}

/**
 * Memperingatkan bila kontainer lokal berjalan di port lain. Mengembalikan true bila port aplikasi memang milik kontainer
 * itu DAN hanya di-publish ke loopback.
 */
async function checkDockerContainer(
  ctx: Context,
  checks: Check[],
  appPort: number | undefined,
): Promise<boolean> {
  if (appPort === undefined) return false;
  const running = await runningLocalDb(ctx);
  if (running === undefined) return false;
  if (running.port !== appPort) {
    checks.push({
      status: 'warn',
      title: `Kontainer ${LOCAL_DB.container} berjalan di port ${running.port}, tetapi server/.env memakai port ${appPort}`,
      fix: [
        `Samakan: \`bun run qc env:init --force --port ${running.port}\`, atau ubah DB_PORT dan QC_TEST_DB_PORT.`,
      ],
    });
    return false;
  }
  return running.loopbackOnly;
}

const command: Command = {
  name: 'doctor',
  summary:
    'Memeriksa kesiapan mesin: Bun, dependensi, git, Docker, server/.env, MariaDB (versi, kolasi, hak, migrasi).',
  usage: 'bun run qc doctor',
  async run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    const checks: Check[] = [];
    await checkTools(ctx, checks);
    const envOk = checkEnvFile(ctx, checks);
    checkDotEnvReadable(ctx, checks);
    const app = resolveAppDb(ctx);
    const loopbackContainer = await checkDockerContainer(
      ctx,
      checks,
      app.ok ? app.target.port : undefined,
    );
    if (envOk || ctx.fs.exists(join(ctx.root, PATHS.serverEnv)))
      await checkAppDatabase(ctx, checks, loopbackContainer);
    await checkTestDatabase(ctx, checks);
    checks.push(
      ctx.fs.exists(join(ctx.root, PATHS.serverDist))
        ? { status: 'ok', title: 'server/dist ada (hasil bun run build)' }
        : {
            status: 'ok',
            title: 'server/dist belum ada',
            detail:
              'Tidak masalah: hanya dibutuhkan bila membuka localhost:8788 langsung; bun run dev memakai Vite (:3000).',
          },
    );

    ctx.out.heading('QC doctor');
    const counts = printChecks(ctx.out, checks);
    ctx.out.line();
    ctx.out.line(`Ringkasan: ${counts.ok} OK, ${counts.warn} peringatan, ${counts.fail} gagal.`);
    return counts.fail > 0 ? 1 : 0;
  },
};

export default command;
