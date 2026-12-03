// `bun run qc db:provision`: menyiapkan MariaDB 11.8 yang kamu pasang SENDIRI (tanpa Docker): menjalankan
// deploy/mariadb/local-init.sql lewat akun admin DB (membuat skema qc_dev serta akun qc_dev dan qc_test), lalu memeriksa
// hasilnya. Idempoten: boleh diulang. Kata sandi admin TIDAK lewat argumen: pakai variabel QC_DB_ADMIN_PASSWORD atau
// prompt tersembunyi.
import { join } from 'node:path';
import { DRY_RUN_OPTION } from '../lib/args';
import { classifyDbError, type DbSession, type DbTarget } from '../lib/db';
import {
  type Check,
  checkBindAddress,
  checkSchemaCollation,
  checkServerVariables,
  checkServerVersion,
  checkTestUserProbe,
  parseMariaVersion,
  printChecks,
  probeTestUser,
  readBindAddress,
} from '../lib/db-checks';
import { envInitSteps, warnPortMismatch } from '../lib/env-files';
import { isLoopbackHost, LOCAL_DB, parsePort, printNextSteps } from '../lib/local-db';
import { CliError, type Command, UsageError } from '../lib/types';

const ADMIN_PASSWORD_ENV = 'QC_DB_ADMIN_PASSWORD';

const FORBIDDEN_PASSWORD_MESSAGE = `Kata sandi admin tidak boleh lewat argumen (terlihat di riwayat shell dan daftar proses). Pakai variabel ${ADMIN_PASSWORD_ENV} atau jawab prompt.`;

const command: Command = {
  name: 'db:provision',
  summary:
    'Menyiapkan MariaDB 11.8 sendiri (tanpa Docker): skema qc_dev, akun qc_dev dan qc_test, lalu verifikasi.',
  usage:
    'bun run qc db:provision [--host 127.0.0.1] [--port 3306] [--admin-user root] [--allow-remote] [--dry-run]',
  options: [
    {
      name: 'host',
      type: 'string',
      valueName: 'host',
      description: `Host MariaDB (bawaan ${LOCAL_DB.host}). Selain loopback butuh --allow-remote.`,
    },
    {
      name: 'port',
      type: 'string',
      valueName: 'N',
      description: `Port MariaDB (bawaan ${LOCAL_DB.nativePort}).`,
    },
    {
      name: 'admin-user',
      type: 'string',
      valueName: 'akun',
      description: 'Akun admin MariaDB yang boleh membuat skema dan akun (bawaan root).',
    },
    {
      name: 'allow-remote',
      type: 'boolean',
      description:
        'Izinkan host non-loopback (hati-hati: akun dengan kata sandi lokal dibuat di sana).',
    },
    DRY_RUN_OPTION,
    { name: 'password', type: 'string', description: 'Ditolak.', hidden: true },
    { name: 'admin-password', type: 'string', description: 'Ditolak.', hidden: true },
  ],
  examples: [
    'bun run qc db:provision   # kata sandi admin ditanyakan lewat prompt tersembunyi',
    `${ADMIN_PASSWORD_ENV}=... bun run qc db:provision   # bash`,
    `$env:${ADMIN_PASSWORD_ENV} = '...'; bun run qc db:provision; Remove-Item Env:${ADMIN_PASSWORD_ENV}   # PowerShell`,
    'bun run qc db:provision --port 3307 --admin-user root',
  ],
  async run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    if (
      ctx.args.string('password') !== undefined ||
      ctx.args.string('admin-password') !== undefined
    ) {
      throw new UsageError(FORBIDDEN_PASSWORD_MESSAGE);
    }
    const host = ctx.args.string('host') ?? LOCAL_DB.host;
    const portText = ctx.args.string('port');
    const port = portText === undefined ? LOCAL_DB.nativePort : parsePort(portText);
    if (port === undefined)
      throw new UsageError(`--port "${portText}" harus bilangan bulat 1-65535`);
    const adminUser = ctx.args.string('admin-user') ?? 'root';
    if (adminUser === '') throw new UsageError('--admin-user tidak boleh kosong');
    if (!isLoopbackHost(host) && !ctx.args.flag('allow-remote')) {
      throw new CliError(
        `Host "${host}" bukan loopback. db:provision membuat akun dengan kata sandi lokal yang diketahui publik; tidak dijalankan ke server lain.`,
        ['Bila memang sengaja (mis. MariaDB di VM milikmu sendiri), tambahkan --allow-remote.'],
      );
    }

    const initPath = join(ctx.root, ...LOCAL_DB.initSqlFile.split('/'));
    if (!ctx.fs.exists(initPath))
      throw new CliError(`Berkas tidak ditemukan: ${LOCAL_DB.initSqlFile}`);
    const initSql = ctx.fs.readFile(initPath);

    ctx.out.heading(`Menyiapkan MariaDB di ${host}:${port} sebagai ${adminUser}`);
    ctx.out.line('Yang akan dibuat (aman diulang):');
    ctx.out.line(`  - skema ${LOCAL_DB.database} (utf8mb4, ${LOCAL_DB.collation}) bila belum ada`);
    ctx.out.line(`  - akun ${LOCAL_DB.appUser}: hak penuh atas skema ${LOCAL_DB.database}`);
    ctx.out.line(
      `  - akun ${LOCAL_DB.testUser}: hak penuh atas skema berpola qc_test_% (skema tes sementara)`,
    );
    ctx.out.line(
      '  - kata sandi kedua akun disetel ke nilai lokal di deploy/mariadb/local-init.sql',
    );
    if (ctx.args.flag('dry-run')) {
      ctx.out.dim('(dry-run) tidak ada yang dijalankan.');
      return 0;
    }

    let password = ctx.env[ADMIN_PASSWORD_ENV];
    if (password === undefined) {
      if (!ctx.isTTY) {
        throw new CliError(
          `Kata sandi admin tidak tersedia. Set variabel ${ADMIN_PASSWORD_ENV} (boleh kosong bila akunnya tanpa kata sandi).`,
        );
      }
      password = await ctx.prompt.secret(
        `Kata sandi ${adminUser}@${host}:${port} (tidak ditampilkan): `,
      );
    }

    const admin: DbTarget = { host, port, username: adminUser, password };
    let session: DbSession;
    try {
      session = await ctx.db.open(admin);
    } catch (error) {
      const failure = classifyDbError(error);
      const hints =
        failure.kind === 'unreachable' || failure.kind === 'timeout'
          ? ['Pastikan layanan MariaDB berjalan dan port benar (bawaan 3306).']
          : failure.kind === 'auth'
            ? [
                'Periksa nama akun admin (--admin-user) dan kata sandinya.',
                `Di Linux akun root sering memakai unix_socket (login lewat TCP ditolak): jalankan \`sudo mariadb < ${LOCAL_DB.initSqlFile}\`, lalu \`bun run qc env:init --native\` dan \`bun run qc doctor\`.`,
              ]
            : [];
      throw new CliError(`Tidak bisa masuk sebagai ${adminUser}: ${failure.message}.`, hints);
    }

    const checks: Check[] = [];
    try {
      const [info] = await session.query<{ version: string }>('SELECT VERSION() AS version');
      const version = info?.version ?? '';
      const parsed = parseMariaVersion(version);
      if (!parsed.mariadb || parsed.major < 11) {
        throw new CliError(
          `Server adalah ${version || 'tidak diketahui'}; proyek membutuhkan MariaDB 11.8. Tidak ada yang dibuat.`,
          ['Pasang MariaDB 11.8, atau pakai Docker: `bun run qc db:up`.'],
        );
      }
      checks.push(checkServerVersion(version));

      ctx.out.step('Menjalankan deploy/mariadb/local-init.sql');
      try {
        await session.exec(initSql);
      } catch (error) {
        const failure = classifyDbError(error);
        throw new CliError(`local-init.sql gagal dijalankan: ${failure.message}.`, [
          failure.kind === 'denied'
            ? `Akun ${adminUser} tidak boleh membuat skema/akun/hak. Pakai akun admin (root).`
            : 'Lihat pesan MariaDB di atas; jalankan ulang setelah memperbaikinya (aman diulang).',
        ]);
      }

      ctx.out.step('Memeriksa hasilnya');
      const [vars] = await session.query<{
        collation_server: string;
        charset_server: string;
        sql_mode: string;
        max_connections: number;
      }>(
        'SELECT @@collation_server AS collation_server, @@character_set_server AS charset_server, @@sql_mode AS sql_mode, @@max_connections AS max_connections',
      );
      checks.push(...checkServerVariables({ ...(vars ?? {}), version }));
      const schemas = await session.query<{ collation: string }>(
        'SELECT DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?',
        [LOCAL_DB.database],
      );
      checks.push(checkSchemaCollation(LOCAL_DB.database, schemas[0]?.collation));
      // Hanya memperingatkan: akun ber-host '%' berkata sandi publik, jadi server sebaiknya hanya mendengarkan loopback.
      checks.push(checkBindAddress(await readBindAddress(session)));
    } finally {
      await session.close().catch(() => undefined);
    }

    // Login sungguhan sebagai kedua akun (CREATE USER IF NOT EXISTS tidak membuktikan kata sandinya benar).
    const appTarget: DbTarget = {
      host,
      port,
      username: LOCAL_DB.appUser,
      password: LOCAL_DB.appPassword,
      database: LOCAL_DB.database,
    };
    try {
      const app = await ctx.db.open(appTarget);
      await app.close();
      checks.push({
        status: 'ok',
        title: `Akun ${LOCAL_DB.appUser} dapat login ke skema ${LOCAL_DB.database}`,
      });
    } catch (error) {
      checks.push({
        status: 'fail',
        title: `Akun ${LOCAL_DB.appUser} tidak dapat login: ${classifyDbError(error).message}`,
        fix: [
          "Pengguna anonim ''@'localhost' (umum di instalasi Linux) dapat menutupi akun ber-host '%': hapus dengan DROP USER ''@'localhost'; lalu jalankan ulang perintah ini.",
        ],
      });
    }
    const testTarget: DbTarget = {
      host,
      port,
      username: LOCAL_DB.testUser,
      password: LOCAL_DB.testPassword,
    };
    try {
      const test = await ctx.db.open(testTarget);
      try {
        checks.push(checkTestUserProbe(await probeTestUser(test)));
      } finally {
        await test.close().catch(() => undefined);
      }
    } catch (error) {
      checks.push({
        status: 'fail',
        title: `Akun ${LOCAL_DB.testUser} tidak dapat login: ${classifyDbError(error).message}`,
      });
    }

    ctx.out.line();
    const counts = printChecks(ctx.out, checks);
    ctx.out.line();
    if (counts.fail > 0) {
      ctx.out.error(
        'Penyiapan selesai tetapi ada pemeriksaan yang gagal; perbaiki lalu jalankan ulang (aman diulang).',
      );
      return 1;
    }
    ctx.out.success('MariaDB siap dipakai.');
    // server/.env yang sudah ada (mis. hasil env:init jalur Docker) tidak disuruh dibuat ulang di bawah.
    warnPortMismatch(ctx, port, '--native');
    const portArg = port === LOCAL_DB.nativePort ? '' : ` --port ${port}`;
    printNextSteps(ctx.out, envInitSteps(ctx, ` --native${portArg}`));
    return 0;
  },
};

export default command;
