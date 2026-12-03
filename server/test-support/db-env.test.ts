import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DbConfigError } from '@server/core/db-config';
import { testDbUrl } from './db-env';
import { removeTempDirSync } from './safe-rm';

// Tes murni (tanpa MariaDB): hanya membaca env dan berkas `.env.test` dari folder sementara.
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDirSync(dir);
});

function envFile(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'qc-dbenv-'));
  dirs.push(dir);
  const file = join(dir, '.env.test');
  writeFileSync(file, text);
  return file;
}

describe('testDbUrl', () => {
  test('kosong di mana pun: galat yang menyebut kedua jalur (DB lokal dan db:tunnel)', () => {
    expect(() => testDbUrl({ env: {}, file: 'tidak-ada.env' })).toThrow('db:tunnel');
    expect(() => testDbUrl({ env: {}, file: 'tidak-ada.env' })).toThrow('QC_TEST_DB_HOST');
    expect(() => testDbUrl({ env: {}, file: 'tidak-ada.env' })).toThrow('qc db:up');
  });

  test('bentuk URL dari env dipakai apa adanya', () => {
    expect(testDbUrl({ env: { QC_TEST_DB_URL: 'mysql://u:p@127.0.0.1:1/' } })).toBe(
      'mysql://u:p@127.0.0.1:1/',
    );
  });

  test('bentuk terpisah dari env disusun menjadi URL tanpa nama database', () => {
    expect(
      testDbUrl({
        env: {
          QC_TEST_DB_HOST: '127.0.0.1',
          QC_TEST_DB_PORT: '3307',
          QC_TEST_DB_USERNAME: 'qc_test',
          QC_TEST_DB_PASSWORD: 'qc_test_local',
        },
      }),
    ).toBe('mysql://qc_test:qc_test_local@127.0.0.1:3307/');
  });

  test('berkas .env.test: bentuk terpisah dan bentuk URL (dengan CRLF dan komentar)', () => {
    const separate = envFile(
      "# komentar\r\nQC_TEST_DB_HOST=127.0.0.1\r\nQC_TEST_DB_PORT=3307\r\nQC_TEST_DB_USERNAME=qc_test\r\nQC_TEST_DB_PASSWORD='p#s'\r\n",
    );
    expect(testDbUrl({ env: {}, file: separate })).toBe('mysql://qc_test:p%23s@127.0.0.1:3307/');
    const url = envFile('QC_TEST_DB_URL=mysql://u:p@h:3306/\n');
    expect(testDbUrl({ env: {}, file: url })).toBe('mysql://u:p@h:3306/');
  });

  test('sumber pertama yang punya variabel QC_TEST_DB_* menang utuh: env dan berkas tidak digabung per variabel', () => {
    const file = envFile('QC_TEST_DB_URL=mysql://dari-berkas:p@h:3306/\n');
    // env memuat bentuk terpisah, berkas memuat URL: bila digabung hasilnya campuran (galat); yang benar = env saja.
    expect(
      testDbUrl({
        env: {
          QC_TEST_DB_HOST: '127.0.0.1',
          QC_TEST_DB_USERNAME: 'qc_test',
          QC_TEST_DB_PASSWORD: 'x',
        },
        file,
      }),
    ).toBe('mysql://qc_test:x@127.0.0.1:3306/');
  });

  test('campuran di env: DbConfigError menyebut nama variabel', () => {
    try {
      testDbUrl({
        env: { QC_TEST_DB_URL: 'mysql://u:p@h:1/', QC_TEST_DB_HOST: 'h' },
        file: 'tidak-ada.env',
      });
      throw new Error('seharusnya melempar');
    } catch (error) {
      expect(error).toBeInstanceOf(DbConfigError);
      expect((error as DbConfigError).kind).toBe('mixed');
    }
  });

  test('galat dari berkas menyebut nama berkasnya', () => {
    const file = envFile('QC_TEST_DB_HOST=127.0.0.1\n');
    expect(() => testDbUrl({ env: {}, file })).toThrow(
      'QC_TEST_DB_USERNAME belum diisi (diisi di .env.test)',
    );
  });

  test('berkas .env.test: `$` tanpa escape ditolak (Bun akan menggantinya), `\\$` dibaca sebagai `$`', () => {
    const bad = envFile(
      "QC_TEST_DB_HOST=h\nQC_TEST_DB_USERNAME=u\nQC_TEST_DB_PASSWORD='rahasia$xyz'\n",
    );
    expect(() => testDbUrl({ env: {}, file: bad })).toThrow('QC_TEST_DB_PASSWORD');
    expect(() => testDbUrl({ env: {}, file: bad })).toThrow('diisi di .env.test');
    expect(() => testDbUrl({ env: {}, file: bad })).not.toThrow('rahasia');
    const good = envFile("QC_TEST_DB_HOST=h\nQC_TEST_DB_USERNAME=u\nQC_TEST_DB_PASSWORD='a\\$b'\n");
    expect(testDbUrl({ env: {}, file: good })).toBe('mysql://u:a%24b@h:3306/');
  });
});
