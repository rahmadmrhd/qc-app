// biome-ignore-all lint/suspicious/noTemplateCurlyInString: contoh isi berkas .env memuat ${...} harfiah
// Tes env:init terhadap berkas contoh ASLI (server/.env.example dan server/.env.test.example): hasilnya harus lolos
// resolver konfigurasi DB dan loadConfig server, dan tidak boleh membocorkan rahasia ke keluaran.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../server/src/config';
import {
  dotEnvExpansions,
  dotEnvMultiline,
  parseDotEnv,
  resolveDatabaseUrl,
  resolveTestDatabaseUrl,
} from '../../server/src/core/db-config';
import { removeTempDirSync } from '../../server/test-support/safe-rm';
import envInit, { formatEnvValue, setEnvValues } from './commands/env-init';
import { at, memoryFs, testContext } from './lib/testing';
import { CliError, UsageError } from './lib/types';

const ROOT = join(import.meta.dir, '..', '..');
const EXAMPLE = readFileSync(join(ROOT, 'server', '.env.example'), 'utf8');
const EXAMPLE_TEST = readFileSync(join(ROOT, 'server', '.env.test.example'), 'utf8');

function seeded(extra: Record<string, string> = {}) {
  return memoryFs({
    [at('server/.env.example')]: EXAMPLE,
    [at('server/.env.test.example')]: EXAMPLE_TEST,
    ...extra,
  });
}

async function run(
  argv: string[],
  options: { fs?: ReturnType<typeof memoryFs>; env?: Record<string, string> } = {},
) {
  const fs = options.fs ?? seeded();
  const t = testContext(envInit, argv, { fs, env: options.env ?? {} });
  const code = await envInit.run(t.ctx);
  return { ...t, fs, code };
}

const app = (fs: ReturnType<typeof memoryFs>) => fs.files.get(at('server/.env')) as string;
const testEnv = (fs: ReturnType<typeof memoryFs>) => fs.files.get(at('server/.env.test')) as string;

describe('env:init (Docker, bawaan)', () => {
  test('menulis DB_* terpisah (bukan URL), port 3307, kata sandi lokal', async () => {
    const { fs, code } = await run([]);
    expect(code).toBe(0);
    const values = parseDotEnv(app(fs));
    expect(values).toMatchObject({
      DB_HOST: '127.0.0.1',
      DB_PORT: '3307',
      DB_DATABASE: 'qc_dev',
      DB_USERNAME: 'qc_dev',
      DB_PASSWORD: 'qc_dev_local',
      DEV_LOGIN_EMAIL: 'dev@example.test',
      ADMIN_EMAIL: 'dev@example.test',
      APP_ORIGIN: 'http://localhost:3000',
    });
    expect(values.DATABASE_URL).toBeUndefined();
    expect(parseDotEnv(testEnv(fs))).toMatchObject({
      QC_TEST_DB_HOST: '127.0.0.1',
      QC_TEST_DB_PORT: '3307',
      QC_TEST_DB_USERNAME: 'qc_test',
      QC_TEST_DB_PASSWORD: 'qc_test_local',
    });
  });

  test('hasil lolos resolver DB aplikasi dan tes, dan loadConfig server', async () => {
    const { fs } = await run([]);
    const values = parseDotEnv(app(fs));
    expect(resolveDatabaseUrl(values)).toBe('mysql://qc_dev:qc_dev_local@127.0.0.1:3307/qc_dev');
    expect(resolveTestDatabaseUrl(parseDotEnv(testEnv(fs)))).toBe(
      'mysql://qc_test:qc_test_local@127.0.0.1:3307/',
    );
    const config = loadConfig(values);
    expect(config.databaseUrl).toBe('mysql://qc_dev:qc_dev_local@127.0.0.1:3307/qc_dev');
    expect(config.devLoginEmail).toBe('dev@example.test');
  });

  test('SESSION_SECRET acak dibuat dari ctx.random (48 heksa), dan >= 16 karakter', async () => {
    const { fs } = await run([]);
    const secret = parseDotEnv(app(fs)).SESSION_SECRET as string;
    expect(secret).toHaveLength(48);
    expect(secret).not.toContain('ganti');
  });

  test('baris komentar pilihan lain (tunnel, URL) tidak tersentuh dan berkas tetap LF', async () => {
    const { fs } = await run([]);
    expect(app(fs)).toContain(
      '#   DB_HOST=127.0.0.1, DB_PORT=33063, DB_DATABASE=qc_dev, DB_USERNAME=qc_dev',
    );
    expect(app(fs)).toContain('#   DATABASE_URL=mysql://pengguna:kata-sandi@host:port/skema');
    expect(app(fs)).not.toContain('\r');
    expect(app(fs).endsWith('\n')).toBe(true);
    expect(testEnv(fs)).toContain('# Pilihan C (khusus pemilik proyek)');
  });

  test('QC_LOCAL_DB_PORT dihormati, --port menang atas variabel itu', async () => {
    expect(
      parseDotEnv(app((await run([], { env: { QC_LOCAL_DB_PORT: '3310' } })).fs)).DB_PORT,
    ).toBe('3310');
    const both = await run(['--port', '4000'], { env: { QC_LOCAL_DB_PORT: '3310' } });
    expect(parseDotEnv(app(both.fs)).DB_PORT).toBe('4000');
    expect(parseDotEnv(testEnv(both.fs)).QC_TEST_DB_PORT).toBe('4000');
  });

  test('--email mengganti ADMIN_EMAIL dan DEV_LOGIN_EMAIL', async () => {
    const { fs } = await run(['--email', 'saya@contoh.test']);
    expect(parseDotEnv(app(fs))).toMatchObject({
      ADMIN_EMAIL: 'saya@contoh.test',
      DEV_LOGIN_EMAIL: 'saya@contoh.test',
    });
  });

  test('langkah berikutnya menyebut db:up dan doctor', async () => {
    const { stdout } = await run([]);
    expect(stdout()).toContain('bun run qc db:up');
    expect(stdout()).toContain('bun run qc doctor');
    expect(stdout()).toContain('MENGOSONGKAN');
  });
});

describe('env:init --native dan --tunnel', () => {
  test('--native: port 3306 dan QC_LOCAL_DB_PORT (port publish Docker) diabaikan', async () => {
    const { fs, stdout } = await run(['--native'], { env: { QC_LOCAL_DB_PORT: '3310' } });
    expect(parseDotEnv(app(fs)).DB_PORT).toBe('3306');
    expect(parseDotEnv(app(fs)).DB_PASSWORD).toBe('qc_dev_local');
    expect(stdout()).toContain('db:provision');
    expect(stdout()).not.toContain('db:up');
  });

  test('--native --port 3399 dicetak di langkah db:provision', async () => {
    const { stdout } = await run(['--native', '--port', '3399']);
    expect(stdout()).toContain('db:provision --port 3399');
  });

  test('--tunnel: port 33063 dan kata sandi placeholder GANTI (diisi manual)', async () => {
    const { fs, stdout } = await run(['--tunnel']);
    expect(parseDotEnv(app(fs))).toMatchObject({ DB_PORT: '33063', DB_PASSWORD: 'GANTI' });
    expect(parseDotEnv(testEnv(fs))).toMatchObject({
      QC_TEST_DB_PORT: '33063',
      QC_TEST_DB_PASSWORD: 'GANTI',
    });
    expect(stdout()).toContain('db:tunnel');
    expect(stdout()).toContain('GANTI');
  });

  test('--native dan --tunnel bersamaan ditolak', async () => {
    await expect(run(['--native', '--tunnel'])).rejects.toThrow(UsageError);
  });
});

describe('env:init keamanan dan penimpaan', () => {
  test('tidak pernah mencetak rahasia (SESSION_SECRET, kata sandi), juga pada --dry-run', async () => {
    for (const argv of [[], ['--dry-run'], ['--tunnel', '--dry-run']]) {
      const { fs, stdout, stderr } = await run(argv);
      const secret = (
        fs.files.get(at('server/.env')) !== undefined
          ? parseDotEnv(app(fs)).SESSION_SECRET
          : undefined
      ) as string | undefined;
      const printed = stdout() + stderr();
      expect(printed).not.toContain('qc_dev_local');
      expect(printed).not.toContain('qc_test_local');
      if (secret) expect(printed).not.toContain(secret);
    }
  });

  test('--dry-run tidak menulis apa pun', async () => {
    const { fs, stdout } = await run(['--dry-run']);
    expect(fs.files.has(at('server/.env'))).toBe(false);
    expect(fs.files.has(at('server/.env.test'))).toBe(false);
    expect(stdout()).toContain('akan dibuat: server/.env');
  });

  test('menolak menimpa berkas yang ada tanpa --force (dan tidak menulis berkas lain)', async () => {
    const fs = seeded({ [at('server/.env')]: 'LAMA=1\n' });
    const t = testContext(envInit, [], { fs });
    await expect(Promise.resolve().then(() => envInit.run(t.ctx))).rejects.toThrow(CliError);
    expect(fs.files.get(at('server/.env'))).toBe('LAMA=1\n');
    expect(fs.files.has(at('server/.env.test'))).toBe(false);
  });

  test('--force membuat cadangan .bak dan tidak menimpa cadangan yang ada', async () => {
    const fs = seeded({
      [at('server/.env')]: 'LAMA=1\n',
      [at('server/.env.bak')]: 'CADANGAN-LAMA\n',
    });
    const t = testContext(envInit, ['--force'], { fs });
    expect(await envInit.run(t.ctx)).toBe(0);
    expect(fs.files.get(at('server/.env.bak'))).toBe('CADANGAN-LAMA\n');
    expect(fs.files.get(at('server/.env.bak1'))).toBe('LAMA=1\n');
    expect(parseDotEnv(app(fs)).DB_HOST).toBe('127.0.0.1');
    // .env.test belum ada: dibuat baru tanpa cadangan
    expect(fs.files.has(at('server/.env.test'))).toBe(true);
    expect(fs.files.has(at('server/.env.test.bak'))).toBe(false);
  });

  test('berkas contoh hilang = galat jelas', async () => {
    const t = testContext(envInit, [], { fs: memoryFs() });
    await expect(Promise.resolve().then(() => envInit.run(t.ctx))).rejects.toThrow(
      'Berkas contoh tidak ditemukan',
    );
  });

  test('argumen tidak sah ditolak', async () => {
    await expect(run(['--port', '0'])).rejects.toThrow('1-65535');
    await expect(run(['--port', 'abc'])).rejects.toThrow('1-65535');
    await expect(run(['--email', 'bukan email'])).rejects.toThrow('email');
    await expect(run(['--email', 'a@b#c'])).rejects.toThrow('email');
    await expect(run(['sisa'])).rejects.toThrow('berlebih');
  });
});

describe('setEnvValues dan formatEnvValue', () => {
  test('mengganti baris aktif, menambah kunci yang belum ada, mengabaikan baris komentar', () => {
    const out = setEnvValues('# A=1\nA=lama\nB=2\n', { A: 'baru', C: '3' });
    expect(out).toBe('# A=1\nA=baru\nB=2\nC=3\n');
  });

  test('CRLF menjadi LF', () => {
    expect(setEnvValues('A=1\r\nB=2\r\n', { A: '9' })).toBe('A=9\nB=2\n');
  });

  test('kunci dengan awalan yang sama tidak salah ganti (A_B vs A)', () => {
    expect(setEnvValues('A_B=1\nA=2\n', { A: '9' })).toBe('A_B=1\nA=9\n');
  });

  test('nilai dengan # atau spasi dikutip tunggal; $ di-escape; kutip tunggal, garis miring, dan baris baru ditolak', () => {
    expect(formatEnvValue('qc_dev_local')).toBe('qc_dev_local');
    expect(formatEnvValue('http://localhost:3000')).toBe('http://localhost:3000');
    expect(formatEnvValue('sandi#aneh')).toBe("'sandi#aneh'");
    // Bun mengembangkan `$` bahkan di dalam kutip tunggal, jadi harus ditulis `\\$`.
    expect(formatEnvValue('a b$c')).toBe("'a b\\$c'");
    expect(formatEnvValue('pa$$word')).toBe("'pa\\$\\$word'");
    expect(() => formatEnvValue("it's")).toThrow();
    expect(() => formatEnvValue('a\nb')).toThrow();
    // Garis miring di ujung akan "memakan" kutip penutup pada pemuat Bun.
    expect(() => formatEnvValue('a b\\')).toThrow();
    expect(parseDotEnv(`X=${formatEnvValue('sandi#aneh $x')}`).X).toBe('sandi#aneh $x');
  });
});

/** Nilai yang dibaca pemuat `.env` Bun SUNGGUHAN dari isi berkas, di folder sementara baru dan lingkungan minimal. */
function readWithBun(text: string, names: readonly string[]): Record<string, string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), 'qc-dotenv-'));
  try {
    writeFileSync(join(dir, '.env'), text);
    writeFileSync(
      join(dir, 'print.mjs'),
      `console.log(JSON.stringify(Object.fromEntries(${JSON.stringify(names)}.map((n) => [n, process.env[n]]))));`,
    );
    const env: Record<string, string> = {};
    for (const name of ['PATH', 'SystemRoot']) {
      const value = process.env[name];
      if (value !== undefined) env[name] = value;
    }
    const child = Bun.spawnSync([process.execPath, 'print.mjs'], { cwd: dir, env });
    if (child.exitCode !== 0) throw new Error(child.stderr.toString());
    return JSON.parse(child.stdout.toString());
  } finally {
    removeTempDirSync(dir);
  }
}

describe('kesamaan dengan pemuat .env Bun sungguhan', () => {
  /** Baris tanpa ekspansi: parseDotEnv harus menghasilkan nilai yang sama persis dengan Bun. */
  const SAME = [
    'qc_dev_local',
    String.raw`a\$b`,
    String.raw`'a\$b'`,
    String.raw`"a\$b"`,
    String.raw`a\\$b`,
    String.raw`"a\\b"`,
    String.raw`"a\"b"`,
    String.raw`"a\nb"`,
    String.raw`"a\rb"`,
    String.raw`"a\tb"`,
    String.raw`'a\nb'`,
    String.raw`'a\'b'`,
    "'ab#cd'",
    'ab#cd',
    "' spasi tepi '",
    '  dipangkas',
    'a$',
    "'$$'",
    'a$-b',
    'a${ x}b',
    "'abc' # komentar",
    "'abc'def",
    'abc # $X',
  ];
  /** Baris yang dikembangkan Bun: harus ditandai, dan Bun memang memberi nilai lain. */
  const EXPANDED = ["'pa$$word'", '"x$QCNOPE1y"', "'a$QCNOPE'", 'a${QCNOPE}b', 'a${QCNOPE:-d}b'];
  /** Nilai yang ditulis lewat formatEnvValue harus kembali utuh dibaca keduanya. */
  const WRITTEN = ['qc_dev_local', 'sandi#aneh $x', 'pa$$word', 'a$', '${QCNOPE:-d}', 'a b"c`d'];

  test('parseDotEnv, dotEnvExpansions, dan formatEnvValue sama dengan Bun', () => {
    const lines = [
      ...SAME.map((raw, i) => `QCSAME_${i}=${raw}`),
      ...EXPANDED.map((raw, i) => `QCEXP_${i}=${raw}`),
      ...WRITTEN.map((value, i) => `QCOUT_${i}=${formatEnvValue(value)}`),
    ];
    const text = `${lines.join('\n')}\n`;
    const names = lines.map((line) => line.slice(0, line.indexOf('=')));
    const bun = readWithBun(text, names);
    const ours = parseDotEnv(text);
    SAME.forEach((raw, i) => {
      expect(ours[`QCSAME_${i}`], raw).toBe(bun[`QCSAME_${i}`] as string);
    });
    EXPANDED.forEach((raw, i) => {
      expect(bun[`QCEXP_${i}`], raw).not.toBe(ours[`QCEXP_${i}`]);
    });
    WRITTEN.forEach((value, i) => {
      expect(bun[`QCOUT_${i}`], value).toBe(value);
      expect(ours[`QCOUT_${i}`], value).toBe(value);
    });
    expect(dotEnvExpansions(text)).toEqual(EXPANDED.map((_, i) => `QCEXP_${i}`));
  });

  /** Isi berkas -> kunci yang harus ditandai `dotEnvMultiline`; sisanya harus dibaca sama oleh keduanya. */
  const QUOTES: ReadonlyArray<readonly [text: string, flagged: string[]]> = [
    ["QA='abc\\'\nQB=x\n", []],
    ["QA='abc\\'\nQB=x\nQC='y'\nQD=z\n", ['QA', 'QB', 'QC']],
    ['QA="abc\nQB=x\n', []],
    ['QA="abc\nQB=x\nQC="y"\nQD=z\n', ['QA', 'QB', 'QC']],
    ["QA=\"abc\nQB='y'\nQD=z\n", []],
    ["QA='abc\n# don't\nQD=z\n", ['QA']],
    ["QA='abc' x\nQB=y\n", []],
    ['QA=`abc\nQB=x`\nQD=z\n', ['QA', 'QB']],
    ["QA='abc\\'\nQB='y'\nQA=z\n", ['QB']],
  ];

  test('dotEnvMultiline menandai tepat saat Bun menelan baris; selain itu nilainya sama', () => {
    const names = ['QA', 'QB', 'QC', 'QD'];
    for (const [text, flagged] of QUOTES) {
      expect(dotEnvMultiline(text), text).toEqual(flagged);
      const bun = readWithBun(text, names);
      const ours = parseDotEnv(text);
      for (const name of names.filter((n) => !flagged.includes(n))) {
        expect(bun[name], `${text} ${name}`).toBe(ours[name] as string);
      }
    }
  });
});
