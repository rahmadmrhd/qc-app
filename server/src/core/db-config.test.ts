// biome-ignore-all lint/suspicious/noTemplateCurlyInString: contoh isi berkas .env memuat ${...} harfiah
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseMysqlUrl } from '../modules/backup/dump';
import { connectionOptions } from './db';
import {
  APP_DB_VARS,
  buildMysqlUrl,
  DbConfigError,
  dbMissingLabel,
  dbVarNameList,
  dotEnvExpansions,
  parseDotEnv,
  resolveDatabaseUrl,
  resolveTestDatabaseUrl,
  TEST_DB_VARS,
} from './db-config';

/** Menjalankan `work` dan mengembalikan `DbConfigError` yang dilempar (gagal bila tidak melempar). */
function errorOf(work: () => unknown): DbConfigError {
  try {
    work();
  } catch (error) {
    if (error instanceof DbConfigError) return error;
    throw error;
  }
  throw new Error('seharusnya melempar DbConfigError');
}

const SEPARATE = {
  DB_HOST: '127.0.0.1',
  DB_PORT: '3307',
  DB_DATABASE: 'qc_dev',
  DB_USERNAME: 'qc_dev',
  DB_PASSWORD: 'qc_dev_local',
};

/**
 * Bagian URL yang dibaca `createDb` lewat `connectionOptions` (db.ts, fungsi asli, bukan tiruan). Port dikembalikan
 * sebagai teks agar asersi tetap sama; database kosong bila URL tanpa nama database.
 */
function decoded(url: string) {
  const options = connectionOptions({ url });
  return {
    host: options.host,
    port: String(options.port),
    user: options.user,
    password: options.password,
    database: options.database ?? '',
  };
}

describe('resolveDatabaseUrl: bentuk URL', () => {
  test('hanya DATABASE_URL: dipakai apa adanya (dipangkas)', () => {
    expect(resolveDatabaseUrl({ DATABASE_URL: 'mysql://u:p@127.0.0.1:33063/qc_dev' })).toBe(
      'mysql://u:p@127.0.0.1:33063/qc_dev',
    );
    expect(resolveDatabaseUrl({ DATABASE_URL: '  mysql://u:p@h:1/x  ' })).toBe('mysql://u:p@h:1/x');
  });

  test('bukan URL mysql:// ditolak tanpa membocorkan nilainya', () => {
    for (const bad of ['bukan-url-rahasia-xyz', 'postgres://u:rahasia-xyz@h/x']) {
      const error = errorOf(() => resolveDatabaseUrl({ DATABASE_URL: bad }));
      expect(error.kind).toBe('invalid');
      expect(error.variables).toEqual(['DATABASE_URL']);
      expect(error.message).toContain('DATABASE_URL harus berbentuk mysql://');
      expect(error.message).not.toContain('xyz');
    }
  });

  test('tak ada satu pun variabel diisi (atau hanya spasi): undefined', () => {
    expect(resolveDatabaseUrl({})).toBeUndefined();
    expect(resolveDatabaseUrl({ DATABASE_URL: '  ', DB_HOST: ' ', DB_PORT: '' })).toBeUndefined();
  });
});

describe('resolveDatabaseUrl: bentuk terpisah', () => {
  test('lima variabel disusun menjadi URL mysql://', () => {
    expect(resolveDatabaseUrl(SEPARATE)).toBe('mysql://qc_dev:qc_dev_local@127.0.0.1:3307/qc_dev');
  });

  test('DB_PORT bawaan 3306', () => {
    const { DB_PORT: _port, ...rest } = SEPARATE;
    expect(resolveDatabaseUrl(rest)).toBe('mysql://qc_dev:qc_dev_local@127.0.0.1:3306/qc_dev');
  });

  test('DB_PASSWORD boleh kosong atau tidak diisi', () => {
    const { DB_PASSWORD: _pw, ...rest } = SEPARATE;
    expect(resolveDatabaseUrl(rest)).toBe('mysql://qc_dev@127.0.0.1:3307/qc_dev');
    expect(resolveDatabaseUrl({ ...rest, DB_PASSWORD: '' })).toBe(
      'mysql://qc_dev@127.0.0.1:3307/qc_dev',
    );
    expect(decoded(resolveDatabaseUrl(rest) as string).password).toBe('');
  });

  test('host, port, username, database dipangkas; kata sandi TIDAK dipangkas', () => {
    const url = resolveDatabaseUrl({
      DB_HOST: ' 127.0.0.1 ',
      DB_PORT: ' 3307 ',
      DB_DATABASE: ' qc_dev ',
      DB_USERNAME: ' qc_dev ',
      DB_PASSWORD: ' sandi ',
    }) as string;
    expect(decoded(url)).toEqual({
      host: '127.0.0.1',
      port: '3307',
      user: 'qc_dev',
      password: ' sandi ',
      database: 'qc_dev',
    });
  });

  test('karakter khusus pada pengguna, kata sandi, dan database: round-trip lewat parser URL server', () => {
    const password = "p@:/#%? ü€'()*!~+&=;";
    const url = resolveDatabaseUrl({
      ...SEPARATE,
      DB_USERNAME: 'us er@x',
      DB_PASSWORD: password,
      DB_DATABASE: 'qc dev/ü',
    }) as string;
    // jalur yang dipakai createDb (decodeURIComponent atas bagian URL)
    expect(decoded(url)).toMatchObject({ user: 'us er@x', password, database: 'qc dev/ü' });
    // jalur yang dipakai cadangan/pemulihan (parseMysqlUrl)
    expect(parseMysqlUrl(url)).toMatchObject({
      host: '127.0.0.1',
      port: 3307,
      user: 'us er@x',
      password,
      database: 'qc dev/ü',
    });
  });

  test('host IPv6 (dengan atau tanpa kurung) menjadi literal bertanda kurung', () => {
    expect(resolveDatabaseUrl({ ...SEPARATE, DB_HOST: '::1' })).toBe(
      'mysql://qc_dev:qc_dev_local@[::1]:3307/qc_dev',
    );
    expect(resolveDatabaseUrl({ ...SEPARATE, DB_HOST: '[::1]' })).toBe(
      'mysql://qc_dev:qc_dev_local@[::1]:3307/qc_dev',
    );
  });

  test('host IPv6 [::1] (dari URL berkurung) sampai ke driver tanpa kurung', () => {
    expect(decoded(resolveDatabaseUrl({ ...SEPARATE, DB_HOST: '::1' }) as string).host).toBe('::1');
    expect(decoded(resolveDatabaseUrl({ ...SEPARATE, DB_HOST: '[::1]' }) as string).host).toBe(
      '::1',
    );
    const url = resolveDatabaseUrl({ ...SEPARATE, DB_HOST: '::1' }) as string;
    expect(connectionOptions({ url })).toMatchObject({ host: '::1', port: 3307 });
  });

  test('host nama (termasuk garis bawah dan titik) diterima', () => {
    expect(
      decoded(resolveDatabaseUrl({ ...SEPARATE, DB_HOST: 'my_host.lan' }) as string).host,
    ).toBe('my_host.lan');
  });

  test('bagian wajib yang kurang: partial, menyebut nama variabel yang kurang saja', () => {
    const { DB_DATABASE: _db, ...noDatabase } = SEPARATE;
    const error = errorOf(() => resolveDatabaseUrl(noDatabase));
    expect(error.kind).toBe('partial');
    expect(error.variables).toEqual(['DB_DATABASE']);
    expect(error.message).toBe('Konfigurasi DB terpisah belum lengkap: DB_DATABASE belum diisi');
    expect(error.message).not.toContain('qc_dev_local');

    const onlyPassword = errorOf(() => resolveDatabaseUrl({ DB_PASSWORD: 'rahasia-xyz' }));
    expect(onlyPassword.kind).toBe('partial');
    expect(onlyPassword.variables).toEqual(['DB_HOST', 'DB_DATABASE', 'DB_USERNAME']);
    expect(onlyPassword.message).not.toContain('xyz');
  });

  test('port tak valid ditolak', () => {
    for (const port of ['0', '65536', 'abc', '33063x', '-1', '3.5', '1e3']) {
      const error = errorOf(() => resolveDatabaseUrl({ ...SEPARATE, DB_PORT: port }));
      expect(error.kind).toBe('invalid');
      expect(error.variables).toEqual(['DB_PORT']);
      expect(error.message).toBe('DB_PORT harus bilangan bulat 1-65535');
    }
    expect(resolveDatabaseUrl({ ...SEPARATE, DB_PORT: '65535' })).toContain(':65535/');
    expect(resolveDatabaseUrl({ ...SEPARATE, DB_PORT: '1' })).toContain(':1/');
  });

  test('host tak valid ditolak (karakter pemisah URL, spasi, IPv6 rusak)', () => {
    for (const host of ['a/b', 'user@host', 'ho st', 'h:3306', '[abc]', '1:2']) {
      const error = errorOf(() => resolveDatabaseUrl({ ...SEPARATE, DB_HOST: host }));
      expect(error.kind).toBe('invalid');
      expect(error.variables).toEqual(['DB_HOST']);
    }
  });

  test('nama database dengan karakter kontrol ditolak', () => {
    for (const name of ['qc\u0000dev', 'qc\ndev', 'qc\u007fdev']) {
      const error = errorOf(() => resolveDatabaseUrl({ ...SEPARATE, DB_DATABASE: name }));
      expect(error.variables).toEqual(['DB_DATABASE']);
    }
  });

  test('surrogat tunggal pada kata sandi: invalid, tanpa membocorkan nilai', () => {
    const error = errorOf(() => resolveDatabaseUrl({ ...SEPARATE, DB_PASSWORD: 'ab\ud800cd' }));
    expect(error.kind).toBe('invalid');
    expect(error.variables).toEqual(['DB_PASSWORD']);
    expect(error.message).not.toContain('ab');
  });
});

describe('resolveDatabaseUrl: campuran', () => {
  test('URL bersama variabel terpisah mana pun = mixed, pesan menyebut nama (bukan nilai)', () => {
    const error = errorOf(() =>
      resolveDatabaseUrl({
        DATABASE_URL: 'mysql://u:rahasia-url@h:1/x',
        DB_HOST: '127.0.0.1',
        DB_PASSWORD: 'rahasia-sandi',
      }),
    );
    expect(error.kind).toBe('mixed');
    expect(error.variables).toEqual(['DATABASE_URL', 'DB_HOST', 'DB_PASSWORD']);
    expect(error.message).toBe(
      'DATABASE_URL tidak boleh diisi bersama DB_HOST, DB_PASSWORD; pilih salah satu bentuk',
    );
    expect(error.message).not.toContain('rahasia');
  });

  test('satu variabel terpisah saja (mis. DB_PORT dari shell) tetap campuran', () => {
    const error = errorOf(() =>
      resolveDatabaseUrl({ DATABASE_URL: 'mysql://u:p@h:1/x', DB_PORT: '3307' }),
    );
    expect(error.kind).toBe('mixed');
    expect(error.variables).toEqual(['DATABASE_URL', 'DB_PORT']);
  });

  test('variabel lain berawalan DB_ (mis. DB_POOL_SIZE) bukan bagian konfigurasi koneksi', () => {
    expect(resolveDatabaseUrl({ DATABASE_URL: 'mysql://u:p@h:1/x', DB_POOL_SIZE: '8' })).toBe(
      'mysql://u:p@h:1/x',
    );
    expect(resolveDatabaseUrl({ DB_POOL_SIZE: '8', DB_CONNECTION: 'mysql' })).toBeUndefined();
    expect(resolveDatabaseUrl({ ...SEPARATE, DB_POOL_SIZE: '8' })).toBe(
      'mysql://qc_dev:qc_dev_local@127.0.0.1:3307/qc_dev',
    );
  });

  test('variabel tes (QC_TEST_DB_*) tidak memengaruhi koneksi aplikasi', () => {
    expect(
      resolveDatabaseUrl({ DATABASE_URL: 'mysql://u:p@h:1/x', QC_TEST_DB_HOST: '127.0.0.1' }),
    ).toBe('mysql://u:p@h:1/x');
  });
});

describe('resolveTestDatabaseUrl', () => {
  const TEST_SEPARATE = {
    QC_TEST_DB_HOST: '127.0.0.1',
    QC_TEST_DB_PORT: '3307',
    QC_TEST_DB_USERNAME: 'qc_test',
    QC_TEST_DB_PASSWORD: 'qc_test_local',
  };

  test('bentuk terpisah: tanpa nama database, berakhiran /', () => {
    const url = resolveTestDatabaseUrl(TEST_SEPARATE) as string;
    expect(url).toBe('mysql://qc_test:qc_test_local@127.0.0.1:3307/');
    expect(decoded(url).database).toBe('');
  });

  test('QC_TEST_DB_URL dipakai apa adanya; DB_DATABASE aplikasi diabaikan', () => {
    expect(resolveTestDatabaseUrl({ QC_TEST_DB_URL: 'mysql://root:ci-only@127.0.0.1:3306/' })).toBe(
      'mysql://root:ci-only@127.0.0.1:3306/',
    );
    expect(resolveTestDatabaseUrl({ ...TEST_SEPARATE, DB_DATABASE: 'qc_dev' })).toBe(
      'mysql://qc_test:qc_test_local@127.0.0.1:3307/',
    );
  });

  test('campuran dan tak lengkap menyebut nama variabel tes', () => {
    const mixed = errorOf(() =>
      resolveTestDatabaseUrl({ QC_TEST_DB_URL: 'mysql://u:p@h:1/', QC_TEST_DB_HOST: 'h' }),
    );
    expect(mixed.message).toBe(
      'QC_TEST_DB_URL tidak boleh diisi bersama QC_TEST_DB_HOST; pilih salah satu bentuk',
    );
    const partial = errorOf(() => resolveTestDatabaseUrl({ QC_TEST_DB_HOST: 'h' }));
    expect(partial.variables).toEqual(['QC_TEST_DB_USERNAME']);
    expect(partial.message).not.toContain('DB_DATABASE');
  });

  test('tak diisi: undefined; port tak valid disebut dengan nama variabel tes', () => {
    expect(resolveTestDatabaseUrl({})).toBeUndefined();
    const error = errorOf(() => resolveTestDatabaseUrl({ ...TEST_SEPARATE, QC_TEST_DB_PORT: 'x' }));
    expect(error.message).toBe('QC_TEST_DB_PORT harus bilangan bulat 1-65535');
  });

  test('URL bukan mysql:// ditolak dengan petunjuk berakhiran /', () => {
    const error = errorOf(() => resolveTestDatabaseUrl({ QC_TEST_DB_URL: 'rahasia-xyz' }));
    expect(error.message).toBe(
      'QC_TEST_DB_URL harus berbentuk mysql://pengguna:kata-sandi@host:port/',
    );
  });
});

describe('buildMysqlUrl', () => {
  test('menyusun URL dengan encodeURIComponent; port bawaan 3306; tanpa database berakhiran /', () => {
    expect(buildMysqlUrl({ host: 'h', username: 'u', password: 'p@ss', database: 'd' })).toBe(
      'mysql://u:p%40ss@h:3306/d',
    );
    expect(buildMysqlUrl({ host: 'h', port: 3307, username: 'u' })).toBe('mysql://u@h:3307/');
    expect(buildMysqlUrl({ host: 'h', port: '3307', username: 'u', password: 'p' })).toBe(
      'mysql://u:p@h:3307/',
    );
  });

  test('bagian tak sah melempar DbConfigError invalid', () => {
    expect(errorOf(() => buildMysqlUrl({ host: '', username: 'u' })).kind).toBe('invalid');
    expect(errorOf(() => buildMysqlUrl({ host: 'h', username: '' })).variables).toEqual([
      'username',
    ]);
    expect(
      errorOf(() => buildMysqlUrl({ host: 'h', port: 70000, username: 'u' })).variables,
    ).toEqual(['port']);
  });
});

describe('daftar variabel', () => {
  test('dbVarNameList dan dbMissingLabel', () => {
    expect(dbVarNameList(APP_DB_VARS)).toEqual([
      'DATABASE_URL',
      'DB_HOST',
      'DB_PORT',
      'DB_DATABASE',
      'DB_USERNAME',
      'DB_PASSWORD',
    ]);
    expect(dbVarNameList(TEST_DB_VARS)).toEqual([
      'QC_TEST_DB_URL',
      'QC_TEST_DB_HOST',
      'QC_TEST_DB_PORT',
      'QC_TEST_DB_USERNAME',
      'QC_TEST_DB_PASSWORD',
    ]);
    expect(dbMissingLabel(APP_DB_VARS)).toBe(
      'DATABASE_URL (atau DB_HOST, DB_DATABASE, DB_USERNAME, DB_PASSWORD)',
    );
  });
});

describe('parseDotEnv', () => {
  test('KEY=value, export, komentar, kutip tunggal dan ganda, CRLF', () => {
    const text = [
      '# komentar',
      '',
      'A=1',
      ' B = dua ',
      'export C=tiga',
      'D="empat # bukan komentar"',
      "E='li#ma $x'",
      'F=enam # komentar sebaris',
      'G="a\\nb\\"c"',
      'H=',
      'I=x=y',
      '',
    ].join('\r\n');
    expect(parseDotEnv(text)).toEqual({
      A: '1',
      B: 'dua',
      C: 'tiga',
      D: 'empat # bukan komentar',
      // `$x` tanpa escape dikembalikan apa adanya di sini, tetapi ditandai (lihat dotEnvExpansions): Bun menggantinya.
      E: 'li#ma $x',
      F: 'enam',
      // Bun 1.4.2: di kutip ganda hanya `\n` dan `\r` yang diterjemahkan; `\"` tidak menutup kutip tetapi tetap utuh.
      G: 'a\nb\\"c',
      H: '',
      I: 'x=y',
    });
    expect(dotEnvExpansions(text)).toEqual(['E']);
  });

  test('`\\$` menjadi `$` pada semua bentuk kutip; garis miring lain tetap utuh (sama dengan Bun 1.4.2)', () => {
    const text = [
      String.raw`A=a\$b`,
      String.raw`B='a\$b'`,
      String.raw`C="a\$b"`,
      'D=`a\\$b`',
      String.raw`E=a\\$b`,
      String.raw`F="a\\b"`,
      String.raw`G="a\tb"`,
      String.raw`H="a\\nb"`,
      String.raw`I="a\rb"`,
      String.raw`J='a\nb'`,
      String.raw`K='a\'b'`,
      String.raw`L=p\$ss\$word`,
    ].join('\n');
    expect(parseDotEnv(text)).toEqual({
      A: 'a$b',
      B: 'a$b',
      C: 'a$b',
      D: 'a$b',
      E: String.raw`a\$b`,
      F: String.raw`a\\b`,
      G: String.raw`a\tb`,
      H: String.raw`a\\nb`,
      I: 'a\rb',
      J: String.raw`a\nb`,
      K: String.raw`a\'b`,
      L: 'p$ss$word',
    });
    expect(dotEnvExpansions(text)).toEqual([]);
  });

  test('`$` yang akan dikembangkan Bun ditandai, juga di dalam kutip tunggal', () => {
    const text = [
      "A='pa$$word'",
      'B="x$NOPE1y"',
      'C=a$1',
      'D=a$_b',
      'E=a${X}b',
      'F=a${}b',
      'G=a${X:-def}b',
      "H='a$b#c'",
    ].join('\n');
    expect(dotEnvExpansions(text)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  });

  test('`$` yang dibiarkan Bun apa adanya, yang di-escape, dan yang ada di komentar tidak ditandai', () => {
    const text = [
      'A=a$',
      'B=$',
      'C=$$',
      'D=a$-b',
      'E=a$.b',
      'F=a$ b',
      'G=a$@b',
      'H=a${ x}b',
      'I=a${X-def}b',
      'J=a${X',
      String.raw`K=a\$b`,
      'L=abc # $X',
      '# M=$X',
      'N="abc" # $X',
    ].join('\n');
    expect(dotEnvExpansions(text)).toEqual([]);
  });

  test('kunci ganda: hanya definisi terakhir yang dinilai', () => {
    expect(dotEnvExpansions('A=$x\nA=aman\n')).toEqual([]);
    expect(dotEnvExpansions('A=aman\nA=$x\n')).toEqual(['A']);
  });

  test('kunci ganda: yang terakhir menang; baris tanpa = diabaikan', () => {
    expect(parseDotEnv('A=1\nA=2\nbukan baris\n')).toEqual({ A: '2' });
  });
});

describe('berkas contoh .env tidak membuat konfigurasi campuran', () => {
  const read = (file: string): string => readFileSync(join(import.meta.dir, '../..', file), 'utf8');

  test('server/.env.example lolos resolveDatabaseUrl dan menunjuk skema qc_dev', () => {
    const env = parseDotEnv(read('.env.example'));
    const url = resolveDatabaseUrl(env);
    expect(url).toBe('mysql://qc_dev:qc_dev_local@127.0.0.1:3307/qc_dev');
    expect(env.DATABASE_URL).toBeUndefined();
    expect(dotEnvExpansions(read('.env.example'))).toEqual([]);
    expect(read('.env.example')).toContain('\\$');
  });

  test('server/.env.test.example lolos resolveTestDatabaseUrl', () => {
    const env = parseDotEnv(read('.env.test.example'));
    expect(resolveTestDatabaseUrl(env)).toBe('mysql://qc_test:qc_test_local@127.0.0.1:3307/');
    expect(env.QC_TEST_DB_URL).toBeUndefined();
    expect(dotEnvExpansions(read('.env.test.example'))).toEqual([]);
    expect(read('.env.test.example')).toContain('\\$');
  });
});
