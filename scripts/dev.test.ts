import { describe, expect, test } from 'bun:test';
import { DbConfigError } from '../server/src/core/db-config';
import { readEnvValue, resolveDevDatabase, tunnelTarget, unreachableMessage } from './dev';

describe('readEnvValue', () => {
  test('membaca kunci, mengabaikan komentar dan baris kosong, melepas kutip', () => {
    const text = '# komentar\n\nA=1\n B = dua \nC="tiga"\nD=\'empat\'\nE=x=y\n';
    expect(readEnvValue(text, 'A')).toBe('1');
    expect(readEnvValue(text, 'B')).toBe('dua');
    expect(readEnvValue(text, 'C')).toBe('tiga');
    expect(readEnvValue(text, 'D')).toBe('empat');
    expect(readEnvValue(text, 'E')).toBe('x=y');
    expect(readEnvValue(text, 'TIDAK_ADA')).toBeUndefined();
    expect(readEnvValue('# DATABASE_URL=bukan\n', 'DATABASE_URL')).toBeUndefined();
  });

  test('aturannya sama dengan pembaca .env lain: `\\$` menjadi `$`, komentar sebaris dibuang', () => {
    expect(readEnvValue(String.raw`A='pa\$word'`, 'A')).toBe('pa$word');
    expect(readEnvValue('A=nilai # komentar', 'A')).toBe('nilai');
  });
});

describe('tunnelTarget', () => {
  test('URL loopback butuh terowongan; host lain tidak', () => {
    expect(tunnelTarget('mysql://u:p@127.0.0.1:33063/qc_dev')).toEqual({
      host: '127.0.0.1',
      port: 33063,
    });
    expect(tunnelTarget('mysql://u:p@localhost/qc_dev')).toEqual({ host: 'localhost', port: 3306 });
    expect(tunnelTarget('mysql://u:p@db.internal:3306/qc')).toBeNull();
    expect(tunnelTarget('bukan url')).toBeNull();
  });
});

describe('resolveDevDatabase', () => {
  const SEPARATE_FILE = [
    'DB_HOST=127.0.0.1',
    'DB_PORT=3307',
    'DB_DATABASE=qc_dev',
    'DB_USERNAME=qc_dev',
    'DB_PASSWORD=qc_dev_local',
    '',
  ].join('\n');

  test('bentuk terpisah dari berkas disusun menjadi URL (loopback = butuh pemeriksaan DB)', () => {
    const url = resolveDevDatabase(SEPARATE_FILE, {});
    expect(url).toBe('mysql://qc_dev:qc_dev_local@127.0.0.1:3307/qc_dev');
    expect(tunnelTarget(url as string)).toEqual({ host: '127.0.0.1', port: 3307 });
  });

  test('bentuk URL dari berkas tetap didukung', () => {
    expect(resolveDevDatabase('DATABASE_URL=mysql://u:p@127.0.0.1:33063/qc_dev\n', {})).toBe(
      'mysql://u:p@127.0.0.1:33063/qc_dev',
    );
  });

  test('variabel di lingkungan proses menang atas berkas (seperti pemuat .env Bun)', () => {
    expect(resolveDevDatabase(SEPARATE_FILE, { DB_PORT: '3306' })).toBe(
      'mysql://qc_dev:qc_dev_local@127.0.0.1:3306/qc_dev',
    );
  });

  test('campuran antara berkas dan lingkungan proses = DbConfigError yang menyebut nama variabel', () => {
    expect(() => resolveDevDatabase(SEPARATE_FILE, { DATABASE_URL: 'mysql://u:p@h:1/x' })).toThrow(
      DbConfigError,
    );
    expect(() =>
      resolveDevDatabase('DATABASE_URL=mysql://u:p@h:1/x\n', { DB_HOST: '127.0.0.1' }),
    ).toThrow('DATABASE_URL tidak boleh diisi bersama DB_HOST');
  });

  test('kata sandi bertanda kutip memuat # dan tak dibaca sebagai komentar; tak ada konfigurasi = undefined', () => {
    const file = "DB_HOST=h\nDB_DATABASE=d\nDB_USERNAME=u\nDB_PASSWORD='a#b'\n";
    expect(resolveDevDatabase(file, {})).toBe('mysql://u:a%23b@h:3306/d');
    expect(resolveDevDatabase('# kosong\nSESSION_SECRET=x\n', {})).toBeUndefined();
  });
});

describe('resolveDevDatabase dan `$` pada .env', () => {
  const file = (password: string) =>
    `DB_HOST=h\nDB_DATABASE=d\nDB_USERNAME=u\nDB_PASSWORD=${password}\n`;

  test('`$` tanpa escape pada variabel DB ditolak dengan petunjuk, tanpa membocorkan nilai', () => {
    let caught: unknown;
    try {
      resolveDevDatabase(file("'rahasia$xyz'"), {});
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DbConfigError);
    const error = caught as DbConfigError;
    expect(error.kind).toBe('expansion');
    expect(error.variables).toEqual(['DB_PASSWORD']);
    expect(error.message).toContain('\\$');
    expect(error.message).not.toContain('rahasia');
    expect(error.message).not.toContain('xyz');
  });

  test('`\\$` dibaca sebagai `$`', () => {
    expect(resolveDevDatabase(file(String.raw`'a\$b'`), {})).toBe('mysql://u:a%24b@h:3306/d');
  });

  test('variabel yang ditimpa shell tidak dinilai dari berkas; variabel di luar DB tidak menghalangi', () => {
    expect(resolveDevDatabase(file("'a$b'"), { DB_PASSWORD: 'dari$shell' })).toBe(
      'mysql://u:dari%24shell@h:3306/d',
    );
    expect(resolveDevDatabase(`${file('x')}SMTP_PASS=a$b\n`, {})).toBe('mysql://u:x@h:3306/d');
  });
});

describe('unreachableMessage', () => {
  test('menyebut jalur Docker, tanpa Docker, dan terowongan pemilik', () => {
    const message = unreachableMessage({ host: '127.0.0.1', port: 3307 });
    expect(message).toContain('127.0.0.1:3307');
    expect(message).toContain('bun run qc db:up');
    expect(message).toContain('bun run qc db:provision');
    expect(message).toContain('bun run db:tunnel');
  });
});
