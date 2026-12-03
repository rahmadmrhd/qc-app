// Menjaga `deploy/compose.dev.yml` dan `deploy/mariadb/local-init.sql` tetap sama dengan kontrak DB lokal di
// `lib/local-db.ts` (dipakai `env:init`, `db:*`, `doctor`) dan dengan hak VPS dev (`deploy/mariadb/grants-dev.sql`).
// Murni pembacaan berkas: tidak butuh Docker atau MariaDB.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL_DB } from './lib/local-db';

const ROOT = join(import.meta.dir, '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, ...rel.split('/')), 'utf8');

const COMPOSE = read(LOCAL_DB.composeFile);
const INIT_SQL = read(LOCAL_DB.initSqlFile);
const GRANTS_DEV = read('deploy/mariadb/grants-dev.sql');
const PROD_COMPOSE = read('deploy/compose.yml');

/** Isi tanpa baris komentar (`#` YAML, `--` SQL), supaya tes tidak lolos karena kata kunci ada di komentar. */
const withoutComments = (text: string, marker: '#' | '--') =>
  text
    .split('\n')
    .filter((line) => !line.trim().startsWith(marker))
    .join('\n');

describe('deploy/compose.dev.yml', () => {
  const yaml = withoutComments(COMPOSE, '#');

  test('proyek, service, container, dan volume sesuai kontrak', () => {
    expect(yaml).toMatch(/^name: qc-local$/m);
    expect(yaml).toMatch(/^ {2}db:$/m);
    expect(yaml).toContain(`container_name: ${LOCAL_DB.container}`);
    expect(yaml).toContain(`name: ${LOCAL_DB.volume}`);
    expect(yaml).toContain(`- ${LOCAL_DB.volume}:/var/lib/mysql`);
  });

  test('image MariaDB 11.8 yang sama dengan produksi', () => {
    expect(yaml).toContain('image: mariadb:11.8');
    expect(PROD_COMPOSE).toContain('mariadb:11.8');
  });

  test('port hanya di-bind ke loopback, bawaan 3307, dapat diganti QC_LOCAL_DB_PORT', () => {
    const ports = [...yaml.matchAll(/^\s+- "([^"]*:\d+)"$/gm)].map((match) => match[1]);
    expect(ports).toEqual([
      `${LOCAL_DB.host}:\${${LOCAL_DB.portEnv}:-${LOCAL_DB.dockerPort}}:3306`,
    ]);
    // Tidak ada publish tanpa alamat (akan terbuka ke semua antarmuka).
    expect(yaml).not.toMatch(/^\s+- "?\d+:3306"?$/m);
    expect(yaml).not.toContain('0.0.0.0');
  });

  test('pengaturan wajib qc.cnf juga dipasang sebagai flag mariadbd (berlaku walau qc.cnf diabaikan)', () => {
    // Diturunkan dari kedua berkas: nama variabel memakai `-` atau `_` dianggap sama.
    const normalize = (name: string, value: string) => `${name.replaceAll('_', '-')}=${value}`;
    const cnf = read('deploy/mariadb/qc.cnf')
      .split('\n')
      .map((line, index) => ({ text: line.trim(), number: index + 1 }))
      .filter(({ text }) => text !== '' && !text.startsWith('#') && !text.startsWith('['))
      .map(({ text, number }) => {
        const match = /^([A-Za-z0-9_-]+)\s*=\s*([^#\s]+)$/.exec(text);
        if (!match) {
          throw new Error(
            `deploy/mariadb/qc.cnf:${number}: baris bukan bentuk nama=nilai. Cara memperbaiki: tulis satu nama=nilai per baris, komentar di baris sendiri.`,
          );
        }
        return normalize(match[1] as string, match[2] as string);
      });
    const flags = [...yaml.matchAll(/^\s+- --([A-Za-z0-9_-]+)=(\S+)$/gm)].map((match) =>
      normalize(match[1] as string, match[2] as string),
    );
    expect(cnf.length).toBeGreaterThan(0);
    expect(yaml).toMatch(/^ {4}command:$/m);
    expect(
      flags.sort(),
      'deploy/compose.dev.yml: daftar `command:` tidak sama dengan [mysqld] deploy/mariadb/qc.cnf. Cara memperbaiki: samakan flag --nama=nilai di compose.dev.yml dengan isi qc.cnf.',
    ).toEqual(cnf.sort());
  });

  test('qc.cnf dan local-init.sql dipasang read-only ke jalur yang dibaca MariaDB', () => {
    expect(yaml).toContain('- ./mariadb/qc.cnf:/etc/mysql/conf.d/qc.cnf:ro');
    expect(yaml).toContain(
      '- ./mariadb/local-init.sql:/docker-entrypoint-initdb.d/10-local-init.sql:ro',
    );
  });

  test('healthcheck menunggu InnoDB siap', () => {
    expect(yaml).toContain('healthcheck.sh');
    expect(yaml).toContain('--connect');
    expect(yaml).toContain('--innodb_initialized');
  });

  test('kata sandi root sesuai kontrak dan tidak ada akun aplikasi dibuat lewat variabel image', () => {
    expect(yaml).toContain(`MARIADB_ROOT_PASSWORD: ${LOCAL_DB.dockerRootPassword}`);
    expect(yaml).not.toContain('MARIADB_USER');
    expect(yaml).not.toContain('MARIADB_DATABASE');
  });

  test('berbeda dari compose produksi: tidak memakai nama proyek, kontainer, atau volume produksi', () => {
    expect(yaml).not.toContain('qc-db');
    expect(yaml).not.toContain('qc-app');
    expect(yaml).not.toContain('qc-backups');
  });

  test('berkas yang dipasang benar-benar ada', () => {
    expect(read('deploy/mariadb/qc.cnf')).toContain('utf8mb4_nopad_bin');
    expect(INIT_SQL.length).toBeGreaterThan(100);
  });
});

describe('deploy/mariadb/local-init.sql', () => {
  const sql = withoutComments(INIT_SQL, '--');
  const statements = sql
    .split(';')
    .map((statement) => statement.trim().replace(/\s+/g, ' '))
    .filter((statement) => statement !== '');

  test('membuat skema qc_dev berkolasi utf8mb4_nopad_bin', () => {
    expect(statements).toContain(
      `CREATE DATABASE IF NOT EXISTS \`${LOCAL_DB.database}\` CHARACTER SET utf8mb4 COLLATE ${LOCAL_DB.collation}`,
    );
  });

  test('membuat akun qc_dev dan qc_test (idempoten) dengan kata sandi kontrak, lalu menyetelnya ulang', () => {
    for (const [user, password] of [
      [LOCAL_DB.appUser, LOCAL_DB.appPassword],
      [LOCAL_DB.testUser, LOCAL_DB.testPassword],
    ] as const) {
      expect(statements).toContain(
        `CREATE USER IF NOT EXISTS '${user}'@'%' IDENTIFIED BY '${password}'`,
      );
      expect(statements).toContain(`ALTER USER '${user}'@'%' IDENTIFIED BY '${password}'`);
    }
  });

  test('hak persis seperti grants-dev.sql: qc_dev atas qc_dev, qc_test atas pola qc\\_test\\_%, tanpa hak global', () => {
    const grants = statements.filter((statement) => statement.startsWith('GRANT'));
    expect(grants).toEqual([
      "GRANT ALL PRIVILEGES ON `qc_dev`.* TO 'qc_dev'@'%'",
      "GRANT ALL PRIVILEGES ON `qc\\_test\\_%`.* TO 'qc_test'@'%'",
    ]);
    // Kedua GRANT di atas juga harus ada, apa adanya, di grants-dev.sql (VPS dev).
    for (const grant of grants) expect(GRANTS_DEV).toContain(grant);
    expect(sql).not.toContain('*.*');
    expect(sql).not.toMatch(/GRANT OPTION/i);
  });

  test('berakhir dengan FLUSH PRIVILEGES dan tidak memakai sintaks yang bergantung variabel sesi', () => {
    expect(statements.at(-1)).toBe('FLUSH PRIVILEGES');
    expect(sql).not.toMatch(/\bPREPARE\b/i);
    expect(sql.replace(/'[^']*'/g, '')).not.toMatch(/@\w/);
  });

  test('tidak menghapus apa pun (aman dijalankan ulang pada DB yang sudah berisi)', () => {
    expect(sql).not.toMatch(/\bDROP\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
  });
});

describe('LOCAL_DB selaras dengan berkas contoh env', () => {
  test('server/.env.example dan .env.test.example menyebut variabel terpisah, bukan URL', () => {
    const app = read('server/.env.example');
    const test = read('server/.env.test.example');
    for (const name of ['DB_HOST', 'DB_PORT', 'DB_DATABASE', 'DB_USERNAME', 'DB_PASSWORD']) {
      expect(app, name).toContain(name);
    }
    for (const name of [
      'QC_TEST_DB_HOST',
      'QC_TEST_DB_PORT',
      'QC_TEST_DB_USERNAME',
      'QC_TEST_DB_PASSWORD',
    ]) {
      expect(test, name).toContain(name);
    }
  });
});
