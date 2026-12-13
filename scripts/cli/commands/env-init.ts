// `bun run qc env:init`: membuat server/.env dan server/.env.test dari berkas contohnya, dengan konfigurasi DB lokal
// (bentuk TERPISAH DB_HOST/DB_PORT/DB_DATABASE/DB_USERNAME/DB_PASSWORD, bukan URL) dan SESSION_SECRET acak. Hanya baris
// `KEY=` yang aktif di contoh yang diganti; baris komentar (mis. pilihan tunnel) tidak disentuh. Nilai rahasia tidak
// pernah dicetak.
import { join } from 'node:path';
import {
  parseDotEnv,
  resolveDatabaseUrl,
  resolveTestDatabaseUrl,
} from '../../../server/src/core/db-config';
import { DRY_RUN_OPTION } from '../lib/args';
import { createPlan, printPlan, toLf } from '../lib/files';
import { type DbMode, defaultPort, LOCAL_DB, parsePort, printNextSteps } from '../lib/local-db';
import { PATHS } from '../lib/project';
import { CliError, type Command, UsageError } from '../lib/types';

const DEFAULT_EMAIL = 'dev@example.test';
const EMAIL_PATTERN = /^[^\s@#'"`$\\]+@[^\s@#'"`$\\]+$/;
const TUNNEL_PLACEHOLDER = 'GANTI';
const SESSION_SECRET_BYTES = 24;

/**
 * Bentuk nilai yang dibaca SAMA oleh pemuat `.env` Bun dan `parseDotEnv`: tanpa kutip bila aman, selain itu kutip tunggal
 * (`#` memulai komentar tanpa kutip). Setiap `$` ditulis `\$` karena Bun mengembangkannya bahkan di dalam kutip tunggal.
 * Garis miring terbalik ditolak: di ujung nilai ia "memakan" kutip penutup.
 */
export function formatEnvValue(value: string): string {
  if (/^[A-Za-z0-9_@.:/+-]*$/.test(value)) return value;
  if (/[\r\n'\\]/.test(value))
    throw new Error(
      'nilai .env tidak boleh memuat baris baru, kutip tunggal, atau garis miring terbalik',
    );
  return `'${value.replaceAll('$', () => '\\$')}'`;
}

/**
 * Mengganti baris `KEY=...` yang AKTIF (tidak dikomentari, di awal baris) pada `template`. Kunci yang tidak ada
 * ditambahkan di akhir. Hasil berakhir LF dan satu baris baru.
 */
export function setEnvValues(template: string, values: Readonly<Record<string, string>>): string {
  const lines = toLf(template).replace(/\n+$/, '').split('\n');
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${formatEnvValue(value)}`;
    const index = lines.findIndex((existing) => existing.startsWith(`${key}=`));
    if (index === -1) lines.push(line);
    else lines[index] = line;
  }
  return `${lines.join('\n')}\n`;
}

interface EnvPlan {
  mode: DbMode;
  port: number;
  email: string;
}

function appValues(plan: EnvPlan, secret: string): Record<string, string> {
  return {
    DB_HOST: LOCAL_DB.host,
    DB_PORT: String(plan.port),
    DB_DATABASE: LOCAL_DB.database,
    DB_USERNAME: LOCAL_DB.appUser,
    DB_PASSWORD: plan.mode === 'tunnel' ? TUNNEL_PLACEHOLDER : LOCAL_DB.appPassword,
    SESSION_SECRET: secret,
    ADMIN_EMAIL: plan.email,
    DEV_LOGIN_EMAIL: plan.email,
    APP_ORIGIN: 'http://localhost:3000',
  };
}

function testValues(plan: EnvPlan): Record<string, string> {
  return {
    QC_TEST_DB_HOST: LOCAL_DB.host,
    QC_TEST_DB_PORT: String(plan.port),
    QC_TEST_DB_USERNAME: LOCAL_DB.testUser,
    QC_TEST_DB_PASSWORD: plan.mode === 'tunnel' ? TUNNEL_PLACEHOLDER : LOCAL_DB.testPassword,
  };
}

const command: Command = {
  name: 'env:init',
  summary: 'Membuat server/.env dan server/.env.test untuk DB lokal (bentuk DB_* terpisah).',
  usage:
    'bun run qc env:init [--native | --tunnel] [--port N] [--email alamat] [--force] [--dry-run]',
  options: [
    {
      name: 'native',
      type: 'boolean',
      description: 'MariaDB dipasang sendiri tanpa Docker (port bawaan 3306).',
    },
    {
      name: 'tunnel',
      type: 'boolean',
      description:
        'Khusus pemilik: DB dev di VPS lewat bun run db:tunnel (port 33063; kata sandi diisi manual, bertanda GANTI).',
    },
    {
      name: 'port',
      type: 'string',
      valueName: 'N',
      description: `Port DB. Urutan: --port, lalu ${LOCAL_DB.portEnv} (hanya Docker), lalu bawaan (Docker ${LOCAL_DB.dockerPort}, --native ${LOCAL_DB.nativePort}, --tunnel ${LOCAL_DB.tunnelPort}).`,
    },
    {
      name: 'email',
      type: 'string',
      valueName: 'alamat',
      description: `Email admin dan akun "masuk sebagai pengguna dev" (bawaan ${DEFAULT_EMAIL}).`,
    },
    {
      name: 'force',
      type: 'boolean',
      description:
        'Menimpa berkas yang sudah ada (cadangan .bak dibuat lebih dulu; cadangan lama tidak ditimpa).',
    },
    DRY_RUN_OPTION,
  ],
  examples: [
    'bun run qc env:init',
    'bun run qc env:init --native',
    'bun run qc env:init --port 3310',
    'bun run qc env:init --force',
  ],
  run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    const native = ctx.args.flag('native');
    const tunnel = ctx.args.flag('tunnel');
    if (native && tunnel)
      throw new UsageError('--native dan --tunnel tidak dapat dipakai bersamaan');
    const mode: DbMode = tunnel ? 'tunnel' : native ? 'native' : 'docker';

    const portText = ctx.args.string('port');
    let flagPort: number | undefined;
    if (portText !== undefined) {
      flagPort = parsePort(portText);
      if (flagPort === undefined)
        throw new UsageError(`--port "${portText}" harus bilangan bulat 1-65535`);
    }
    const email = ctx.args.string('email') ?? DEFAULT_EMAIL;
    if (!EMAIL_PATTERN.test(email))
      throw new UsageError(`--email "${email}" bukan alamat email yang sah`);

    const plan: EnvPlan = {
      mode,
      port: defaultPort(mode, { flag: flagPort, env: ctx.env[LOCAL_DB.portEnv] }),
      email,
    };

    const appRel = PATHS.serverEnv;
    const testRel = PATHS.serverEnvTest;
    const exampleApp = join(ctx.root, PATHS.serverEnvExample);
    const exampleTest = join(ctx.root, PATHS.serverEnvTestExample);
    for (const example of [exampleApp, exampleTest]) {
      if (!ctx.fs.exists(example)) throw new CliError(`Berkas contoh tidak ditemukan: ${example}`);
    }

    const force = ctx.args.flag('force');
    const existing = [appRel, testRel].filter((rel) => ctx.fs.exists(join(ctx.root, rel)));
    if (existing.length > 0 && !force) {
      throw new CliError(`Berkas sudah ada: ${existing.join(', ')}. Tidak ditimpa.`, [
        'Pakai --force untuk menimpa (cadangan .bak dibuat lebih dulu), atau ubah berkasnya langsung.',
      ]);
    }

    const secret = ctx.random(SESSION_SECRET_BYTES);
    const appText = setEnvValues(ctx.fs.readFile(exampleApp), appValues(plan, secret));
    const testText = setEnvValues(ctx.fs.readFile(exampleTest), testValues(plan));

    // Hasilnya harus sah menurut resolver yang dipakai server dan tes (mis. tidak campur URL + DB_*).
    try {
      if (resolveDatabaseUrl(parseDotEnv(appText)) === undefined)
        throw new Error('DB_* tidak terbaca');
      if (resolveTestDatabaseUrl(parseDotEnv(testText)) === undefined)
        throw new Error('QC_TEST_DB_* tidak terbaca');
    } catch (error) {
      throw new CliError(
        `Hasil env:init tidak lolos pemeriksaan konfigurasi DB: ${error instanceof Error ? error.message : error}`,
        [
          'Periksa server/.env.example dan server/.env.test.example: jangan mengisi DATABASE_URL bersama DB_*.',
        ],
      );
    }

    const file = createPlan(ctx.fs, ctx.root, ctx.args.flag('dry-run'));
    for (const [rel, text] of [
      [appRel, appText],
      [testRel, testText],
    ] as const) {
      if (ctx.fs.exists(join(ctx.root, rel))) file.overwrite(rel, text, { backup: true });
      else file.create(rel, text);
    }
    const result = file.apply();
    printPlan(ctx.out, result);

    ctx.out.line();
    ctx.out.line(
      `Mode: ${mode === 'docker' ? 'Docker' : mode === 'native' ? 'MariaDB sendiri (tanpa Docker)' : 'terowongan SSH (khusus pemilik)'}, ${LOCAL_DB.host}:${plan.port}`,
    );
    ctx.out.dim(
      `Variabel yang diisi: ${Object.keys(appValues(plan, '')).join(', ')} (server/.env) dan ${Object.keys(testValues(plan)).join(', ')} (server/.env.test). SESSION_SECRET dibuat acak.`,
    );

    ctx.out.line();
    let setup: string;
    if (mode === 'docker') {
      const portArg = plan.port === LOCAL_DB.dockerPort ? '' : ` --port ${plan.port}`;
      setup = `bun run qc db:up${portArg}   (menyalakan MariaDB lokal)`;
    } else if (mode === 'native') {
      const portArg = plan.port === LOCAL_DB.nativePort ? '' : ` --port ${plan.port}`;
      setup = `Nyalakan MariaDB 11.8 milikmu, lalu: bun run qc db:provision${portArg}   (sekali saja)`;
    } else {
      setup = `Isi DB_PASSWORD (server/.env) dan QC_TEST_DB_PASSWORD (server/.env.test) yang bertanda ${TUNNEL_PLACEHOLDER}, lalu jalankan bun run db:tunnel di terminal lain (biarkan terbuka)`;
    }
    printNextSteps(ctx.out, [setup]);
    return 0;
  },
};

export default command;
