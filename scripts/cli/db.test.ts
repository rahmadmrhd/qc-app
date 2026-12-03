// Tes perintah DB (db:up, db:down, db:reset, db:status, db:provision), doctor, dan pemeriksaan MariaDB, TANPA Docker dan
// TANPA MariaDB sungguhan: program luar, koneksi DB, dan jaringan diganti objek palsu dari `lib/testing.ts`.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DbError } from '../../server/src/core/db';
import dbDown from './commands/db-down';
import dbProvision from './commands/db-provision';
import dbReset from './commands/db-reset';
import dbStatus from './commands/db-status';
import dbUp from './commands/db-up';
import doctor from './commands/doctor';
import envInit from './commands/env-init';
import {
  checkBindAddress,
  checkSchemaCollation,
  checkServerVariables,
  checkServerVersion,
  checkTestUserProbe,
  parseMariaVersion,
  probeTestUser,
} from './lib/db-checks';
import { composeArgv, composeEnv, composePort, waitForLogin } from './lib/docker';
import {
  at,
  type ExecCall,
  fakeDb,
  fakeExec,
  fakeNet,
  fakePrompt,
  memoryFs,
  type QueryHandler,
  TEST_ROOT,
  testContext,
} from './lib/testing';
import { CliError, type Command, UsageError } from './lib/types';

const ROOT = join(import.meta.dir, '..', '..');
const INIT_SQL = readFileSync(join(ROOT, 'deploy', 'mariadb', 'local-init.sql'), 'utf8');

const DOCKER_VERSION = 'docker version --format {{.Server.Version}}';
const NO_DOCKER = { code: 127, notFound: true };

const GOOD_VARS = {
  version: '11.8.2-MariaDB',
  collation_server: 'utf8mb4_nopad_bin',
  charset_server: 'utf8mb4',
  sql_mode: 'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION',
  max_connections: 40,
};

/** MariaDB palsu yang sehat: versi, variabel server, dan kolasi skema semuanya sesuai qc.cnf. */
const healthyQueries =
  (overrides: Partial<typeof GOOD_VARS> & { schemaCollation?: string } = {}): QueryHandler =>
  (sql) => {
    if (sql.includes('@@bind_address')) return [{ bind_address: '127.0.0.1', skip_networking: 0 }];
    if (sql.includes('VERSION()') || sql.includes('@@collation_server')) {
      return [{ ...GOOD_VARS, ...overrides }];
    }
    if (sql.includes('information_schema.SCHEMATA')) {
      return [{ collation: overrides.schemaCollation ?? 'utf8mb4_nopad_bin' }];
    }
    return undefined; // schema_migrations kosong dst.
  };

const unavailable = () =>
  new DbError('refused', { errno: 0, kind: 'unavailable', cause: new Error('ECONNREFUSED') });
const accessDenied = () => new DbError('denied', { errno: 1045, kind: 'other' });

const commandOf = (command: Command, argv: string[], overrides = {}) =>
  testContext(command, argv, overrides);

describe('parseMariaVersion dan checkServerVersion', () => {
  test('mengurai versi MariaDB, awalan kompatibilitas 5.5.5-, dan MySQL', () => {
    expect(parseMariaVersion('11.8.2-MariaDB')).toEqual({ mariadb: true, major: 11, minor: 8 });
    expect(parseMariaVersion('5.5.5-10.6.12-MariaDB-log')).toEqual({
      mariadb: true,
      major: 10,
      minor: 6,
    });
    expect(parseMariaVersion('8.0.35')).toEqual({ mariadb: false, major: 8, minor: 0 });
    expect(parseMariaVersion('')).toEqual({ mariadb: false, major: 0, minor: 0 });
  });

  test('MySQL dan MariaDB < 11 gagal, 11.x selain 11.8 peringatan, 11.8 OK', () => {
    expect(checkServerVersion('8.0.35').status).toBe('fail');
    expect(checkServerVersion('10.11.6-MariaDB').status).toBe('fail');
    expect(checkServerVersion('11.4.2-MariaDB').status).toBe('warn');
    expect(checkServerVersion('11.8.1-MariaDB').status).toBe('ok');
  });
});

describe('checkServerVariables dan checkSchemaCollation', () => {
  const statuses = (vars: Parameters<typeof checkServerVariables>[0]) =>
    checkServerVariables(vars).map((check) => check.status);

  test('konfigurasi sesuai qc.cnf: semua OK', () => {
    expect(statuses(GOOD_VARS)).toEqual(['ok', 'ok']);
  });

  test('kolasi server salah = gagal, dan petunjuknya menyebut Docker maupun tanpa Docker', () => {
    const checks = checkServerVariables({ ...GOOD_VARS, collation_server: 'utf8mb4_general_ci' });
    const bad = checks.find((check) => check.status === 'fail');
    expect(bad?.title).toContain('utf8mb4_general_ci');
    expect((bad?.fix ?? []).join(' ')).toContain('Docker');
    expect((bad?.fix ?? []).join(' ')).toContain('Tanpa Docker');
    // Jalur Docker: flag ada di compose, jadi yang menolong adalah membuat ulang kontainer (data tetap), bukan db:reset.
    const docker = bad?.fix?.find((line) => line.startsWith('Docker:')) ?? '';
    expect(docker).toContain('bun run qc db:up');
    expect(docker).toContain('compose.dev.yml');
    expect(docker).not.toContain('db:reset');
  });

  test('charset bukan utf8mb4 gagal', () => {
    expect(statuses({ ...GOOD_VARS, charset_server: 'latin1' })).toContain('fail');
  });

  test('NO_BACKSLASH_ESCAPES gagal (keamanan), tanpa STRICT_TRANS_TABLES gagal', () => {
    const noBackslash = checkServerVariables({
      ...GOOD_VARS,
      sql_mode: 'STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES',
    });
    expect(noBackslash.some((check) => check.title.includes('NO_BACKSLASH_ESCAPES'))).toBe(true);
    expect(noBackslash.some((check) => check.status === 'fail')).toBe(true);
    expect(statuses({ ...GOOD_VARS, sql_mode: 'NO_ENGINE_SUBSTITUTION' })).toContain('fail');
  });

  test('max_connections di bawah 40 hanya peringatan (angka bisa berupa string)', () => {
    expect(statuses({ ...GOOD_VARS, max_connections: '20' })).toContain('warn');
    expect(statuses({ ...GOOD_VARS, max_connections: '151' })).not.toContain('warn');
  });

  test('kolasi skema: sama OK, beda gagal, skema tak ada gagal', () => {
    expect(checkSchemaCollation('qc_dev', 'utf8mb4_nopad_bin').status).toBe('ok');
    expect(checkSchemaCollation('qc_dev', 'utf8mb4_general_ci').status).toBe('fail');
    expect(checkSchemaCollation('qc_dev', undefined).status).toBe('fail');
  });
});

describe('checkBindAddress', () => {
  test('loopback atau skip_networking: OK', () => {
    for (const bind of ['127.0.0.1', '::1', 'localhost', '127.0.0.1,::1']) {
      expect(checkBindAddress({ bind_address: bind, skip_networking: 0 }).status, bind).toBe('ok');
    }
    expect(checkBindAddress({ bind_address: '', skip_networking: 1 }).status).toBe('ok');
    expect(checkBindAddress({ bind_address: '', skip_networking: 'ON' }).status).toBe('ok');
  });

  test('kosong, semua antarmuka, atau alamat LAN: peringatan berpetunjuk (tidak pernah gagal)', () => {
    for (const bind of ['', '*', '0.0.0.0', '::', '192.168.1.5', '127.0.0.1,192.168.1.5', null]) {
      const check = checkBindAddress({ bind_address: bind, skip_networking: 0 });
      expect(check.status, String(bind)).toBe('warn');
      expect((check.fix ?? []).join(' ')).toContain('bind-address=127.0.0.1');
    }
  });

  test('tidak terbaca: peringatan bahwa tidak dapat dipastikan', () => {
    const check = checkBindAddress(undefined);
    expect(check.status).toBe('warn');
    expect(check.title).toContain('Tidak dapat memastikan');
  });
});

describe('probeTestUser', () => {
  test('membuat lalu SELALU menghapus skema probe dan melaporkan kolasinya', async () => {
    const db = fakeDb({ onQuery: healthyQueries() });
    const session = await db.open({ host: 'h', port: 1, username: 'qc_test', password: 'x' });
    const result = await probeTestUser(session);
    expect(result).toEqual({ ok: true, collation: 'utf8mb4_nopad_bin' });
    expect(db.executed[0]).toBe('DROP DATABASE IF EXISTS `qc_test_doctor_probe`');
    expect(db.executed[1]).toBe('CREATE DATABASE `qc_test_doctor_probe`');
    expect(db.executed.at(-1)).toBe('DROP DATABASE IF EXISTS `qc_test_doctor_probe`');
    expect(checkTestUserProbe(result).status).toBe('ok');
  });

  test('hak ditolak = gagal berpetunjuk, dan pembersihan tetap dicoba', async () => {
    const db = fakeDb({
      onExec: (sql) =>
        sql.startsWith('CREATE') ? new DbError('x', { errno: 1044, kind: 'other' }) : undefined,
    });
    const session = await db.open({ host: 'h', port: 1, username: 'qc_test', password: 'x' });
    const result = await probeTestUser(session);
    expect(result.ok).toBe(false);
    const check = checkTestUserProbe(result);
    expect(check.status).toBe('fail');
    expect(check.title).toContain('tidak punya hak');
    expect(db.executed.at(-1)).toContain('DROP DATABASE');
  });

  test('kolasi skema tes yang salah gagal', () => {
    expect(checkTestUserProbe({ ok: true, collation: 'utf8mb4_general_ci' }).status).toBe('fail');
  });
});

describe('docker pembantu', () => {
  test('composeArgv memakai jalur absolut dan nama proyek; composeEnv membawa port', () => {
    const argv = composeArgv(TEST_ROOT, 'up', '-d', '--wait');
    expect(argv.slice(0, 3)).toEqual(['docker', 'compose', '-f']);
    expect(argv[3]?.replaceAll('\\', '/')).toEndWith('/deploy/compose.dev.yml');
    expect(argv.slice(4)).toEqual(['-p', 'qc-local', 'up', '-d', '--wait']);
    expect(composeEnv(3310)).toEqual({ QC_LOCAL_DB_PORT: '3310' });
  });

  test('composePort: --port > QC_LOCAL_DB_PORT > 3307; port tak sah = UsageError', () => {
    expect(composePort(undefined, undefined)).toBe(3307);
    expect(composePort(undefined, '3310')).toBe(3310);
    expect(composePort('3311', '3310')).toBe(3311);
    expect(() => composePort('abc', undefined)).toThrow(UsageError);
  });

  test('waitForLogin mencoba ulang sampai login berhasil, dan menyerah setelah batas percobaan', async () => {
    let tries = 0;
    const db = fakeDb({ onOpen: () => (++tries < 3 ? accessDenied() : undefined) });
    const sleeps: number[] = [];
    const base = {
      db,
      net: fakeNet(),
      sleep: async (ms: number) => void sleeps.push(ms),
    };
    const target = { host: '127.0.0.1', port: 3307, username: 'u', password: 'p' };
    expect(await waitForLogin(base, target, 10, 500)).toBe(true);
    expect(tries).toBe(3);
    expect(sleeps).toEqual([500, 500]);

    const never = fakeDb({ onOpen: () => accessDenied() });
    expect(await waitForLogin({ ...base, db: never }, target, 3, 1)).toBe(false);
    expect(never.opened).toHaveLength(3);
    expect(await waitForLogin({ ...base, net: fakeNet(false) }, target, 2, 1)).toBe(false);
  });
});

describe('db:up', () => {
  test('tanpa Docker: galat jelas yang menawarkan jalur tanpa Docker', async () => {
    const { ctx } = commandOf(dbUp, [], { exec: fakeExec({ [DOCKER_VERSION]: NO_DOCKER }) });
    const error = await Promise.resolve(dbUp.run(ctx)).catch((e) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).hints.join(' ')).toContain('db:provision');
  });

  test('menjalankan compose up --wait dengan port dari --port, lalu menunggu login qc_dev', async () => {
    const exec = fakeExec();
    const db = fakeDb();
    const { ctx, stdout } = commandOf(dbUp, ['--port', '3310'], { exec, db });
    expect(await dbUp.run(ctx)).toBe(0);
    const up = exec.calls.find((call) => call.argv.includes('up')) as ExecCall;
    expect(up.argv).toContain('-p');
    expect(up.argv).toContain('qc-local');
    expect(up.argv.slice(-3)).toEqual(['up', '-d', '--wait']);
    expect(up.env).toEqual({ QC_LOCAL_DB_PORT: '3310' });
    expect(up.inherit).toBe(true);
    expect(db.opened[0]).toMatchObject({
      host: '127.0.0.1',
      port: 3310,
      username: 'qc_dev',
      database: 'qc_dev',
    });
    expect(stdout()).toContain('bun run db:seed');
  });

  test('compose gagal = CliError dengan saran port lain', async () => {
    const exec = fakeExec({
      [composeArgv(TEST_ROOT, 'up', '-d', '--wait').join(' ')]: { code: 1 },
    });
    const { ctx } = commandOf(dbUp, [], { exec });
    const error = await Promise.resolve(dbUp.run(ctx)).catch((e) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).hints.join(' ')).toContain('--port');
  });

  test('peringatan bila DB_PORT di server/.env berbeda dari port DB yang menyala', async () => {
    const fs = memoryFs({
      [at('server/.env')]:
        'DB_HOST=127.0.0.1\nDB_PORT=3307\nDB_DATABASE=qc_dev\nDB_USERNAME=qc_dev\nDB_PASSWORD=qc_dev_local\n',
    });
    const { ctx, stdout } = commandOf(dbUp, ['--port', '3310'], { fs });
    await dbUp.run(ctx);
    expect(stdout()).toContain('DB_PORT di server/.env = 3307');
  });

  test('argumen berlebih ditolak', async () => {
    const { ctx } = commandOf(dbUp, ['x']);
    expect(() => dbUp.run(ctx)).toThrow(UsageError);
  });
});

describe('db:down dan db:reset', () => {
  test('db:down tanpa --volumes tidak menghapus volume', async () => {
    const exec = fakeExec();
    const { ctx } = commandOf(dbDown, [], { exec });
    expect(await dbDown.run(ctx)).toBe(0);
    const down = exec.calls.find((call) => call.argv.includes('down')) as ExecCall;
    expect(down.argv).not.toContain('--volumes');
  });

  test('db:down --volumes menghapus volume dan memperingatkan', async () => {
    const exec = fakeExec();
    const { ctx, stdout } = commandOf(dbDown, ['--volumes'], { exec });
    expect(await dbDown.run(ctx)).toBe(0);
    const down = exec.calls.find((call) => call.argv.includes('down')) as ExecCall;
    expect(down.argv.at(-1)).toBe('--volumes');
    expect(stdout()).toContain('semua data DB lokal hilang');
  });

  test('db:reset wajib --yes dan tidak menyentuh Docker tanpanya', async () => {
    const exec = fakeExec();
    const { ctx } = commandOf(dbReset, [], { exec });
    expect(() => dbReset.run(ctx)).toThrow(UsageError);
    expect(exec.calls).toHaveLength(0);
  });

  test('db:reset --yes: down --volumes, lalu up --wait, lalu menunggu login', async () => {
    const exec = fakeExec();
    const db = fakeDb();
    const { ctx } = commandOf(dbReset, ['--yes'], { exec, db });
    expect(await dbReset.run(ctx)).toBe(0);
    const compose = exec.calls.filter((call) => call.argv.includes('compose'));
    expect(compose.map((call) => call.argv.slice(-2).join(' '))).toEqual([
      'down --volumes',
      '-d --wait',
    ]);
    expect(db.opened).toHaveLength(1);
  });

  const envWithPort = (port: number) =>
    memoryFs({
      [at('server/.env')]:
        `DB_HOST=127.0.0.1\nDB_PORT=${port}\nDB_DATABASE=qc_dev\nDB_USERNAME=qc_dev\nDB_PASSWORD=qc_dev_local\n`,
    });

  /** `listening` = sudah ada yang mendengarkan SEBELUM compose up (sesudahnya selalu ada: kontainer baru). */
  async function reset(
    argv: string[],
    overrides: Parameters<typeof commandOf>[2],
    machine: { listening?: boolean; exec?: ReturnType<typeof fakeExec> } = {},
  ) {
    const exec = machine.exec ?? fakeExec();
    const db = fakeDb();
    const started = () => exec.calls.some((call) => call.argv.includes('up'));
    const net = { canConnect: async () => (machine.listening ?? false) || started() };
    const t = commandOf(dbReset, ['--yes', ...argv], { ...overrides, exec, db, net });
    expect(await dbReset.run(t.ctx)).toBe(0);
    const up = exec.calls.find((call) => call.argv.includes('up')) as ExecCall;
    return {
      port: up.env?.QC_LOCAL_DB_PORT,
      login: db.opened[0]?.port,
      out: t.stdout() + t.stderr(),
    };
  }

  test('db:reset tanpa --port memakai DB_PORT di server/.env', async () => {
    const result = await reset([], { fs: envWithPort(3310) });
    expect(result.port).toBe('3310');
    expect(result.login).toBe(3310);
    expect(result.out).toContain('diambil dari DB_PORT di server/.env');
    expect(result.out).not.toContain('Sesuaikan DB_PORT');
  });

  test('db:reset: DB_PORT yang dipakai kontainer qc-local-db sendiri tetap dipakai', async () => {
    const exec = fakeExec({
      'docker inspect -f {{.State.Status}} qc-local-db': { stdout: 'running\n' },
      'docker port qc-local-db 3306/tcp': { stdout: '127.0.0.1:3310\n' },
    });
    const result = await reset([], { fs: envWithPort(3310) }, { listening: true, exec });
    expect(result.port).toBe('3310');
  });

  test('db:reset: DB_PORT yang dipakai server lain tidak dipakai untuk kontainer', async () => {
    const result = await reset([], { fs: envWithPort(3308) }, { listening: true });
    expect(result.port).toBe('3307');
    expect(result.login).toBe(3307);
    expect(result.out).toContain('Port 3308 (DB_PORT di server/.env) sedang dipakai server lain');
  });

  test('db:reset: --port dan QC_LOCAL_DB_PORT menang atas server/.env, dengan peringatan ketidakcocokan', async () => {
    const flag = await reset(['--port', '3320'], { fs: envWithPort(3310) });
    expect(flag.port).toBe('3320');
    expect(flag.out).toContain('DB_PORT di server/.env = 3310');
    const fromEnv = await reset([], { fs: envWithPort(3310), env: { QC_LOCAL_DB_PORT: '3321' } });
    expect(fromEnv.port).toBe('3321');
    expect(fromEnv.out).toContain('DB_PORT di server/.env = 3310');
  });

  test('db:reset tidak menerbitkan Docker di port terowongan atau port MariaDB sendiri; hanya memperingatkan', async () => {
    for (const port of [33063, 3306]) {
      const result = await reset([], { fs: envWithPort(port) });
      expect(result.port).toBe('3307');
      expect(result.out).toContain(`DB_PORT di server/.env = ${port}`);
    }
  });

  test('db:reset: DB_PORT dari shell tidak memindahkan port kontainer', async () => {
    const result = await reset([], { fs: envWithPort(3307), env: { DB_PORT: '5000' } });
    expect(result.port).toBe('3307');
  });
});

describe('langkah berikutnya seragam', () => {
  /** Urutan penanda pada keluaran (mulai dari judul "Langkah berikutnya") harus naik. */
  const expectOrder = (text: string, markers: string[]) => {
    const from = text.indexOf('Langkah berikutnya');
    expect(from).toBeGreaterThanOrEqual(0);
    const positions = markers.map((marker) => text.indexOf(marker, from));
    for (const position of positions) expect(position, text).toBeGreaterThanOrEqual(0);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  };
  const COMMON = ['bun run qc doctor', 'bun run db:seed', 'MENGOSONGKAN', 'bun run dev'];
  const initFs = () =>
    memoryFs({
      [at('server/.env.example')]: readFileSync(join(ROOT, 'server', '.env.example'), 'utf8'),
      [at('server/.env.test.example')]: readFileSync(
        join(ROOT, 'server', '.env.test.example'),
        'utf8',
      ),
      [at('deploy/mariadb/local-init.sql')]: INIT_SQL,
    });

  test('db:up, db:reset, db:provision, dan env:init mencetak ekor yang sama', async () => {
    const up = commandOf(dbUp, [], {});
    await dbUp.run(up.ctx);
    expectOrder(up.stdout(), ['bun run qc env:init', ...COMMON]);
    const reset = commandOf(dbReset, ['--yes'], {});
    await dbReset.run(reset.ctx);
    expectOrder(reset.stdout(), ['bun run qc env:init', ...COMMON]);
    const provision = commandOf(dbProvision, [], {
      fs: initFs(),
      db: fakeDb({ onQuery: healthyQueries() }),
      env: { QC_DB_ADMIN_PASSWORD: '' },
    });
    await dbProvision.run(provision.ctx);
    expectOrder(provision.stdout(), ['bun run qc env:init --native', ...COMMON]);
    const init = testContext(envInit, [], { fs: initFs() });
    await envInit.run(init.ctx);
    expectOrder(init.stdout(), ['bun run qc db:up', ...COMMON]);
  });

  test('server/.env sudah ada: db:up tidak menyuruh env:init lagi', async () => {
    const up = commandOf(dbUp, [], { fs: memoryFs({ [at('server/.env')]: 'DB_HOST=x\n' }) });
    await dbUp.run(up.ctx);
    expect(up.stdout()).not.toContain('env:init');
    expectOrder(up.stdout(), COMMON);
  });

  test('port non-bawaan ikut dicetak pada env:init', async () => {
    const up = commandOf(dbUp, ['--port', '3310'], {});
    await dbUp.run(up.ctx);
    expect(up.stdout()).toContain('bun run qc env:init --port 3310');
  });
});

describe('db:status', () => {
  test('Docker tidak ada dan DB tidak menjawab: kode 1 dengan tiga jalur keluar', async () => {
    const exec = fakeExec({ [composeArgv(TEST_ROOT, 'ps').join(' ')]: NO_DOCKER });
    const { ctx, stdout, stderr } = commandOf(dbStatus, [], { exec, net: fakeNet(false) });
    expect(await dbStatus.run(ctx)).toBe(1);
    expect(stdout()).toContain('Tanpa Docker');
    expect(stdout()).toContain('db:tunnel');
    expect(stderr()).toContain('127.0.0.1:3307');
  });

  test('memakai konfigurasi server/.env dan sukses bila login berhasil', async () => {
    const fs = memoryFs({
      [at('server/.env')]:
        'DB_HOST=127.0.0.1\nDB_PORT=3306\nDB_DATABASE=qc_dev\nDB_USERNAME=qc_dev\nDB_PASSWORD=qc_dev_local\n',
    });
    const exec = fakeExec({ [composeArgv(TEST_ROOT, 'ps').join(' ')]: NO_DOCKER });
    const db = fakeDb();
    const { ctx, stdout } = commandOf(dbStatus, [], { fs, exec, db });
    expect(await dbStatus.run(ctx)).toBe(0);
    expect(db.opened[0]).toMatchObject({ port: 3306, username: 'qc_dev' });
    expect(stdout()).toContain('MariaDB menjawab di 127.0.0.1:3306');
  });

  test('login ditolak: kode 1 dan pesan tidak memuat kata sandi', async () => {
    const db = fakeDb({ onOpen: () => accessDenied() });
    const exec = fakeExec({ [composeArgv(TEST_ROOT, 'ps').join(' ')]: NO_DOCKER });
    const { ctx, stdout, stderr } = commandOf(dbStatus, [], { exec, db });
    expect(await dbStatus.run(ctx)).toBe(1);
    expect(stderr()).toContain('login gagal');
    expect(stdout() + stderr()).not.toContain('qc_dev_local');
  });

  test('`$` tanpa escape di server/.env: kode 1 dengan petunjuk, tidak mencoba DB bawaan lalu bilang OK', async () => {
    const fs = memoryFs({
      [at('server/.env')]:
        "DB_HOST=127.0.0.1\nDB_PORT=3307\nDB_DATABASE=qc_dev\nDB_USERNAME=qc_dev\nDB_PASSWORD='rahasia$xyz'\n",
    });
    const exec = fakeExec({ [composeArgv(TEST_ROOT, 'ps').join(' ')]: NO_DOCKER });
    const db = fakeDb();
    const { ctx, stdout, stderr } = commandOf(dbStatus, [], { fs, exec, db });
    expect(await dbStatus.run(ctx)).toBe(1);
    expect(db.opened).toHaveLength(0);
    expect(stderr()).toContain('DB_PASSWORD');
    expect(stderr()).toContain('\\$');
    expect(stdout() + stderr()).not.toContain('rahasia');
  });
});

describe('db:provision', () => {
  const seededFs = () => memoryFs({ [at('deploy/mariadb/local-init.sql')]: INIT_SQL });
  const provisioned = (extra: { env?: Record<string, string>; db?: ReturnType<typeof fakeDb> }) => {
    const fs = seededFs();
    const db = extra.db ?? fakeDb({ onQuery: healthyQueries() });
    return {
      ...commandOf(dbProvision, [], {
        fs,
        db,
        env: { QC_DB_ADMIN_PASSWORD: 'rahasia-admin', ...extra.env },
      }),
    };
  };

  test('menolak host bukan loopback tanpa --allow-remote, dan tidak membuka koneksi', async () => {
    const db = fakeDb();
    const { ctx } = commandOf(dbProvision, ['--host', 'db.example.com'], {
      fs: seededFs(),
      db,
      env: { QC_DB_ADMIN_PASSWORD: 'x' },
    });
    const error = await Promise.resolve(dbProvision.run(ctx)).catch((e) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).hints.join(' ')).toContain('--allow-remote');
    expect(db.opened).toHaveLength(0);
  });

  test('kata sandi admin lewat argumen ditolak (tidak boleh terlihat di riwayat shell)', () => {
    const { ctx } = commandOf(dbProvision, ['--password', 'x'], { fs: seededFs() });
    expect(() => dbProvision.run(ctx)).toThrow(UsageError);
    const second = commandOf(dbProvision, ['--admin-password=x'], { fs: seededFs() });
    expect(() => dbProvision.run(second.ctx)).toThrow(UsageError);
  });

  test('--dry-run hanya mencetak rencana tanpa membuka koneksi', async () => {
    const db = fakeDb();
    const { ctx, stdout } = commandOf(dbProvision, ['--dry-run'], { fs: seededFs(), db });
    expect(await dbProvision.run(ctx)).toBe(0);
    expect(stdout()).toContain('akun qc_test');
    expect(db.opened).toHaveLength(0);
  });

  test('tanpa kata sandi admin dan bukan TTY = galat; pada TTY memakai prompt tersembunyi', async () => {
    const noPass = commandOf(dbProvision, [], { fs: seededFs() });
    const error = await Promise.resolve(dbProvision.run(noPass.ctx)).catch((e) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).message).toContain('QC_DB_ADMIN_PASSWORD');

    const prompt = fakePrompt('dari-prompt');
    const db = fakeDb({ onQuery: healthyQueries() });
    const tty = commandOf(dbProvision, [], { fs: seededFs(), db, prompt, isTTY: true });
    expect(await dbProvision.run(tty.ctx)).toBe(0);
    expect(prompt.asked).toHaveLength(1);
    expect(db.opened[0]?.password).toBe('dari-prompt');
  });

  test('jalur sukses: menjalankan local-init.sql sebagai admin lalu login qc_dev dan qc_test', async () => {
    const { ctx, db, stdout, stderr } = provisioned({});
    expect(await dbProvision.run(ctx)).toBe(0);
    expect(db.opened[0]).toMatchObject({ host: '127.0.0.1', port: 3306, username: 'root' });
    expect(db.executed).toContain(INIT_SQL);
    expect(db.opened.map((target) => target.username)).toEqual(['root', 'qc_dev', 'qc_test']);
    expect(stdout()).toContain('MariaDB siap dipakai');
    expect(stdout()).toContain('env:init --native');
    // Kata sandi tidak pernah dicetak.
    expect(stdout() + stderr()).not.toContain('rahasia-admin');
  });

  test('--port non-bawaan ikut dicetak di langkah env:init', async () => {
    const fs = seededFs();
    const db = fakeDb({ onQuery: healthyQueries() });
    const { ctx, stdout } = commandOf(dbProvision, ['--port', '3399'], {
      fs,
      db,
      env: { QC_DB_ADMIN_PASSWORD: '' },
    });
    expect(await dbProvision.run(ctx)).toBe(0);
    expect(stdout()).toContain('env:init --native --port 3399');
  });

  test('server MySQL / MariaDB lama ditolak sebelum menjalankan SQL apa pun', async () => {
    const db = fakeDb({ onQuery: healthyQueries({ version: '8.0.35' }) });
    const { ctx } = provisioned({ db });
    const error = await Promise.resolve(dbProvision.run(ctx)).catch((e) => e);
    expect(error).toBeInstanceOf(CliError);
    expect(db.executed).toHaveLength(0);
  });

  test('login admin ditolak: pesan menyebut unix_socket dan berkas SQL yang bisa dijalankan manual', async () => {
    const db = fakeDb({ onOpen: () => accessDenied() });
    const { ctx } = provisioned({ db });
    const error = (await Promise.resolve(dbProvision.run(ctx)).catch((e) => e)) as CliError;
    expect(error).toBeInstanceOf(CliError);
    expect(error.hints.join(' ')).toContain('unix_socket');
    expect(error.hints.join(' ')).toContain('deploy/mariadb/local-init.sql');
  });

  test('contoh pemakaian memuat sintaks bash dan PowerShell', () => {
    const examples = (dbProvision.examples ?? []).join('\n');
    expect(examples).toContain('QC_DB_ADMIN_PASSWORD=');
    expect(examples).toContain('$env:QC_DB_ADMIN_PASSWORD');
  });

  const openToNetwork = () => {
    const healthy = healthyQueries();
    return fakeDb({
      onQuery: (sql, params) =>
        sql.includes('@@bind_address')
          ? [{ bind_address: '', skip_networking: 0 }]
          : healthy(sql, params),
    });
  };

  test('server mendengarkan bukan hanya loopback: peringatan jelas, tetap berhasil', async () => {
    const db = openToNetwork();
    const { ctx, stdout } = provisioned({ db });
    expect(await dbProvision.run(ctx)).toBe(0);
    expect(db.queries.some((sql) => sql.includes('@@skip_networking'))).toBe(true);
    expect(stdout()).toContain('[PERINGATAN] MariaDB mendengarkan di luar loopback');
    expect(stdout()).toContain('bind-address=127.0.0.1');
  });

  test('server hanya di loopback: tanpa peringatan jaringan', async () => {
    const { ctx, stdout } = provisioned({});
    expect(await dbProvision.run(ctx)).toBe(0);
    expect(stdout()).not.toContain('di luar loopback');
    expect(stdout()).toContain('hanya mendengarkan di loopback');
  });

  test('server/.env menunjuk port lain: menyarankan env:init --force --native', async () => {
    const fs = seededFs();
    fs.writeFile(
      at('server/.env'),
      'DB_HOST=127.0.0.1\nDB_PORT=3307\nDB_DATABASE=qc_dev\nDB_USERNAME=qc_dev\nDB_PASSWORD=qc_dev_local\n',
    );
    const db = fakeDb({ onQuery: healthyQueries() });
    const { ctx, stdout } = commandOf(dbProvision, [], {
      fs,
      db,
      env: { QC_DB_ADMIN_PASSWORD: '' },
    });
    expect(await dbProvision.run(ctx)).toBe(0);
    expect(stdout()).toContain('DB_PORT di server/.env = 3307');
    expect(stdout()).toContain('env:init --force --native --port 3306');
  });

  test('kolasi server salah: kode keluar 1 meski SQL berhasil', async () => {
    const db = fakeDb({ onQuery: healthyQueries({ collation_server: 'utf8mb4_general_ci' }) });
    const { ctx, stdout } = provisioned({ db });
    expect(await dbProvision.run(ctx)).toBe(1);
    expect(stdout()).toContain('[GAGAL]');
  });

  test('akun qc_dev tidak bisa login (mis. pengguna anonim menutupinya): gagal dengan petunjuk', async () => {
    const db = fakeDb({
      onQuery: healthyQueries(),
      onOpen: (target) => (target.username === 'qc_dev' ? accessDenied() : undefined),
    });
    const { ctx, stdout } = provisioned({ db });
    expect(await dbProvision.run(ctx)).toBe(1);
    expect(stdout()).toContain("''@'localhost'");
  });
});

describe('doctor', () => {
  /** Mesin yang siap: dependensi ada, server/.env dan .env.test dibuat `env:init` dari berkas contoh asli. */
  async function readyFs() {
    const fs = memoryFs({
      [at('server/.env.example')]: readFileSync(join(ROOT, 'server', '.env.example'), 'utf8'),
      [at('server/.env.test.example')]: readFileSync(
        join(ROOT, 'server', '.env.test.example'),
        'utf8',
      ),
      [at('node_modules/.bin/keep')]: '',
      [at('server/node_modules/mysql2/package.json')]: '{}',
      [at('server/migrations/0001_awal.sql')]: 'SELECT 1;',
      [at('server/migrations/20261203141530_tambah_x.sql')]: 'SELECT 1;',
    });
    const init = testContext(envInit, [], { fs, env: {} });
    await envInit.run(init.ctx);
    return fs;
  }
  const TEST_ENV = {
    QC_TEST_DB_HOST: '127.0.0.1',
    QC_TEST_DB_PORT: '3307',
    QC_TEST_DB_USERNAME: 'qc_test',
    QC_TEST_DB_PASSWORD: 'qc_test_local',
  };
  const execNoDocker = () =>
    fakeExec({
      [DOCKER_VERSION]: NO_DOCKER,
      'git --version': { stdout: 'git version 2.50.0\n' },
    });

  test('semua siap: kode 0, Docker hanya peringatan, migrasi dilaporkan, kata sandi tak tercetak', async () => {
    const fs = await readyFs();
    const db = fakeDb({ onQuery: healthyQueries() });
    const { ctx, stdout, stderr } = commandOf(doctor, [], {
      fs,
      db,
      exec: execNoDocker(),
      env: TEST_ENV,
    });
    expect(await doctor.run(ctx)).toBe(0);
    const text = stdout();
    expect(text).toContain('[PERINGATAN] Docker tidak ditemukan (opsional)');
    expect(text).toContain('Tanpa Docker kamu tetap bisa');
    expect(text).toContain('Koneksi DB aplikasi berhasil');
    expect(text).toContain('Kolasi server utf8mb4_nopad_bin');
    expect(text).toContain('Skema qc_dev berkolasi utf8mb4_nopad_bin');
    expect(text).toContain('Akun tes boleh membuat dan menghapus skema qc_test_*');
    expect(text).toContain('2 migrasi belum diterapkan');
    expect(text).toMatch(/Ringkasan: \d+ OK, 1 peringatan, 0 gagal/);
    expect(text + stderr()).not.toContain('qc_dev_local');
    expect(text + stderr()).not.toContain('qc_test_local');
    // Akun tes membuat skema probe lewat koneksi tanpa nama skema.
    expect(db.opened.some((target) => target.username === 'qc_test' && !target.database)).toBe(
      true,
    );
    expect(db.executed).toContain('CREATE DATABASE `qc_test_doctor_probe`');
  });

  test('server/.env belum ada: gagal dengan petunjuk env:init, kode 1', async () => {
    const { ctx, stdout } = commandOf(doctor, [], {
      fs: memoryFs({ [at('node_modules/.bin/keep')]: '' }),
      exec: execNoDocker(),
      net: fakeNet(false),
    });
    expect(await doctor.run(ctx)).toBe(1);
    expect(stdout()).toContain('[GAGAL]      server/.env belum ada');
    expect(stdout()).toContain('bun run qc env:init');
  });

  test('DB tidak menyala: gagal dengan tiga cara menyalakan (Docker, tanpa Docker, tunnel pemilik)', async () => {
    const fs = await readyFs();
    const { ctx, stdout } = commandOf(doctor, [], {
      fs,
      exec: execNoDocker(),
      net: fakeNet(false),
      env: TEST_ENV,
    });
    expect(await doctor.run(ctx)).toBe(1);
    expect(stdout()).toContain('tidak ada yang mendengarkan di 127.0.0.1:3307');
    expect(stdout()).toContain('bun run qc db:up');
    expect(stdout()).toContain('bun run qc db:provision');
    expect(stdout()).toContain('bun run db:tunnel');
  });

  test('kolasi dan sql_mode salah terdeteksi, kode 1', async () => {
    const fs = await readyFs();
    const db = fakeDb({
      onQuery: healthyQueries({
        collation_server: 'utf8mb4_general_ci',
        sql_mode: 'NO_ENGINE_SUBSTITUTION',
        schemaCollation: 'utf8mb4_general_ci',
      }),
    });
    const { ctx, stdout } = commandOf(doctor, [], { fs, db, exec: execNoDocker(), env: TEST_ENV });
    expect(await doctor.run(ctx)).toBe(1);
    expect(stdout()).toContain('Kolasi server utf8mb4_general_ci');
    expect(stdout()).toContain('sql_mode tidak memuat STRICT_TRANS_TABLES');
    expect(stdout()).toContain('Skema qc_dev berkolasi utf8mb4_general_ci');
  });

  test('variabel DB di shell yang menimpa server/.env dilaporkan sebagai peringatan', async () => {
    const fs = await readyFs();
    const db = fakeDb({ onQuery: healthyQueries() });
    const { ctx, stdout } = commandOf(doctor, [], {
      fs,
      db,
      exec: execNoDocker(),
      env: { ...TEST_ENV, DB_HOST: '10.0.0.9' },
    });
    await doctor.run(ctx);
    expect(stdout()).toContain('Variabel di shell menimpa server/.env: DB_HOST');
  });

  test('nama berkas migrasi yang tidak sah = gagal', async () => {
    const fs = await readyFs();
    fs.writeFile(at('server/migrations/20261_salah.sql'), 'SELECT 1;');
    const db = fakeDb({ onQuery: healthyQueries() });
    const { ctx, stdout } = commandOf(doctor, [], { fs, db, exec: execNoDocker(), env: TEST_ENV });
    expect(await doctor.run(ctx)).toBe(1);
    expect(stdout()).toContain('nama berkas migrasi yang tidak sah');
  });

  test('akun tes tidak boleh membuat skema qc_test_*: gagal', async () => {
    const fs = await readyFs();
    const db = fakeDb({
      onQuery: healthyQueries(),
      onExec: (sql) =>
        sql.startsWith('CREATE DATABASE')
          ? new DbError('x', { errno: 1044, kind: 'other' })
          : undefined,
    });
    const { ctx, stdout } = commandOf(doctor, [], { fs, db, exec: execNoDocker(), env: TEST_ENV });
    expect(await doctor.run(ctx)).toBe(1);
    expect(stdout()).toContain('Akun tes tidak bisa membuat skema qc_test_doctor_probe');
  });

  const exposed = () => {
    const healthy = healthyQueries();
    return fakeDb({
      onQuery: (sql, params) =>
        sql.includes('@@bind_address')
          ? [{ bind_address: '', skip_networking: 0 }]
          : healthy(sql, params),
    });
  };
  const execContainer = (published: string) =>
    fakeExec({
      'git --version': { stdout: 'git version 2.50.0\n' },
      'docker inspect -f {{.State.Status}} qc-local-db': { stdout: 'running\n' },
      'docker port qc-local-db 3306/tcp': { stdout: published },
    });

  test('MariaDB sendiri yang mendengarkan di semua antarmuka: peringatan (kode tetap 0)', async () => {
    const fs = await readyFs();
    const { ctx, stdout } = commandOf(doctor, [], {
      fs,
      db: exposed(),
      exec: execNoDocker(),
      env: TEST_ENV,
    });
    expect(await doctor.run(ctx)).toBe(0);
    expect(stdout()).toContain('[PERINGATAN] MariaDB mendengarkan di luar loopback');
  });

  test('kontainer qc-local yang hanya dipublish ke loopback: tanpa peringatan jaringan', async () => {
    const fs = await readyFs();
    const exec = execContainer('127.0.0.1:3307\n');
    const { ctx, stdout } = commandOf(doctor, [], { fs, db: exposed(), exec, env: TEST_ENV });
    expect(await doctor.run(ctx)).toBe(0);
    expect(stdout()).not.toContain('di luar loopback');
  });

  test('kontainer yang dipublish ke semua antarmuka tetap diperiksa', async () => {
    const fs = await readyFs();
    const exec = execContainer('0.0.0.0:3307\n');
    const { ctx, stdout } = commandOf(doctor, [], { fs, db: exposed(), exec, env: TEST_ENV });
    await doctor.run(ctx);
    expect(stdout()).toContain('di luar loopback');
  });

  test('host bukan loopback atau terowongan pemilik (33063): alamat dengar tidak dinilai', async () => {
    for (const override of [{ DB_HOST: '10.0.0.9' }, { DB_PORT: '33063' }]) {
      const fs = await readyFs();
      const db = exposed();
      const { ctx, stdout } = commandOf(doctor, [], {
        fs,
        db,
        exec: execNoDocker(),
        env: { ...TEST_ENV, ...override },
      });
      await doctor.run(ctx);
      expect(stdout()).toContain('Koneksi DB aplikasi berhasil');
      expect(stdout()).not.toContain('di luar loopback');
    }
  });

  test('`$` tanpa escape: variabel DB = GAGAL, lainnya peringatan, tanpa membocorkan nilai', async () => {
    const fs = await readyFs();
    const appFile = at('server/.env');
    fs.writeFile(
      appFile,
      `${fs.readFile(appFile)}DB_PASSWORD='rahasia$ghi'\nSMTP_PASS='rahasia$abc'\n`,
    );
    const testFile = at('server/.env.test');
    fs.writeFile(
      testFile,
      fs
        .readFile(testFile)
        .replace(/^QC_TEST_DB_PASSWORD=.*$/m, "QC_TEST_DB_PASSWORD='rahasia$def'"),
    );
    const db = fakeDb({ onQuery: healthyQueries() });
    const { ctx, stdout, stderr } = commandOf(doctor, [], { fs, db, exec: execNoDocker() });
    expect(await doctor.run(ctx)).toBe(1);
    const text = stdout() + stderr();
    expect(text).toContain('[GAGAL]      server/.env: DB_PASSWORD memuat `$` tanpa escape');
    expect(text).toContain('[PERINGATAN] server/.env: SMTP_PASS memuat `$` tanpa escape');
    expect(text).toContain(
      '[GAGAL]      server/.env.test: QC_TEST_DB_PASSWORD memuat `$` tanpa escape',
    );
    expect(text).toContain('tulis `\\$`');
    expect(text).toContain('Konfigurasi DB tes: QC_TEST_DB_PASSWORD memuat');
    expect(text).not.toContain('rahasia');
    // Akun tes tidak dicoba dengan nilai yang berbeda dari yang dibaca Bun.
    expect(db.opened.some((target) => target.username === 'qc_test')).toBe(false);
  });

  test('`$` pada variabel yang ditimpa shell tidak dinilai: isi berkasnya tidak dipakai', async () => {
    const fs = await readyFs();
    const appFile = at('server/.env');
    fs.writeFile(appFile, `${fs.readFile(appFile)}DB_PASSWORD='rahasia$ghi'\n`);
    const db = fakeDb({ onQuery: healthyQueries() });
    const env = { ...TEST_ENV, DB_PASSWORD: 'dari-shell' };
    const { ctx, stdout } = commandOf(doctor, [], { fs, db, exec: execNoDocker(), env });
    expect(await doctor.run(ctx)).toBe(0);
    expect(stdout()).not.toContain('tanpa escape');
  });

  test('kutip yang menelan baris berikutnya: GAGAL untuk variabel DB yang terkena', async () => {
    const fs = await readyFs();
    const appFile = at('server/.env');
    fs.writeFile(appFile, `${fs.readFile(appFile)}DB_PASSWORD='rahasia\\'\nLAIN='y'\n`);
    const db = fakeDb({ onQuery: healthyQueries() });
    const { ctx, stdout, stderr } = commandOf(doctor, [], {
      fs,
      db,
      exec: execNoDocker(),
      env: TEST_ENV,
    });
    expect(await doctor.run(ctx)).toBe(1);
    const text = stdout() + stderr();
    expect(text).toContain('[GAGAL]      server/.env: DB_PASSWORD terkena kutip');
    expect(text).toContain('tutup kutipnya di baris yang sama');
    expect(text).not.toContain('rahasia');
    expect(db.opened.some((target) => target.username === 'qc_dev')).toBe(false);
  });
});

describe('galat koneksi tidak bocor', () => {
  test('unavailable tidak memuat kata sandi di pesan', async () => {
    const db = fakeDb({ onOpen: () => unavailable() });
    const { ctx, stdout, stderr } = commandOf(dbProvision, [], {
      fs: memoryFs({ [at('deploy/mariadb/local-init.sql')]: INIT_SQL }),
      db,
      env: { QC_DB_ADMIN_PASSWORD: 'rahasia-admin' },
    });
    const error = (await Promise.resolve(dbProvision.run(ctx)).catch((e) => e)) as CliError;
    expect(error).toBeInstanceOf(CliError);
    expect(error.message + error.hints.join(' ') + stdout() + stderr()).not.toContain(
      'rahasia-admin',
    );
  });
});
