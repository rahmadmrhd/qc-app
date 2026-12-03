import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hasContractMarker, isDestructive, listContractMigrations } from './migration-contract';

const MIGRATIONS_DIR = join(import.meta.dir, '..', 'server', 'migrations');
const names = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort();
const read = (name: string) => readFileSync(join(MIGRATIONS_DIR, name), 'utf8');

describe('isDestructive', () => {
  test('mengenali DROP COLUMN/TABLE/INDEX/CONSTRAINT/FOREIGN KEY, RENAME COLUMN/TABLE/TO, CHANGE COLUMN', () => {
    for (const sql of [
      'ALTER TABLE a DROP COLUMN b;',
      'ALTER TABLE a DROP INDEX i;',
      'ALTER TABLE a DROP CONSTRAINT c;',
      'ALTER TABLE a DROP FOREIGN KEY f;',
      'DROP TABLE a;',
      'DROP TABLE IF EXISTS a;',
      'ALTER TABLE a RENAME COLUMN x TO y;',
      'ALTER TABLE a RENAME TO b;',
      'RENAME TABLE a TO b;',
      'ALTER TABLE a CHANGE COLUMN x y INT;',
      // bentuk yang sebelumnya lolos (audit 2026-11-23)
      'ALTER TABLE items DROP KEY items_old;',
      'ALTER TABLE a DROP PRIMARY KEY;',
      'ALTER TABLE x DROP legacy_col;',
      'ALTER TABLE x DROP `legacy_col`;',
      'ALTER TABLE x DROP IF EXISTS legacy_col;',
      'ALTER TABLE a DROP CHECK c;',
      'ALTER TABLE a RENAME INDEX i TO j;',
      'ALTER TABLE a RENAME KEY i TO j;',
      'ALTER TABLE a CHANGE x y INT;',
      'ALTER TABLE a CHANGE `x` `y` INT;',
    ]) {
      expect(isDestructive(sql), sql).toBe(true);
    }
  });

  test('tanpa memperhatikan huruf besar/kecil dan spasi/baris baru di antara kata', () => {
    expect(isDestructive('alter table a drop column b')).toBe(true);
    expect(isDestructive('ALTER TABLE a\n  DROP\n  COLUMN b')).toBe(true);
    expect(isDestructive('drop   table\tif exists a')).toBe(true);
  });

  test('DDL tambahan (CREATE, ADD COLUMN, MODIFY, INSERT/UPDATE) tidak dihitung', () => {
    for (const sql of [
      'CREATE TABLE a (id INT);',
      'ALTER TABLE a ADD COLUMN b INT;',
      'ALTER TABLE a ADD INDEX i (b);',
      'ALTER TABLE a MODIFY COLUMN b INT NULL;',
      'UPDATE a SET b = 1;',
      'INSERT INTO a VALUES (1);',
    ]) {
      expect(isDestructive(sql), sql).toBe(false);
    }
  });

  test('baris komentar -- dan blok /* */ yang memuat kata DROP tidak dihitung', () => {
    expect(
      isDestructive('-- nanti DROP COLUMN b di rilis berikutnya\nALTER TABLE a ADD c INT;'),
    ).toBe(false);
    expect(isDestructive('/* DROP TABLE a */ SELECT 1;')).toBe(false);
    expect(isDestructive('-- komentar\nDROP TABLE a;')).toBe(true);
  });
});

describe('hasContractMarker', () => {
  test('baris PERTAMA persis -- qc:contract (boleh diikuti spasi) dikenali', () => {
    expect(hasContractMarker('-- qc:contract\nDROP TABLE a;')).toBe(true);
    expect(hasContractMarker('-- qc:contract   \nDROP TABLE a;')).toBe(true);
    expect(hasContractMarker('-- qc:contract\r\nDROP TABLE a;')).toBe(true);
    expect(hasContractMarker('-- qc:contract')).toBe(true);
  });

  test('bukan di baris pertama, ada spasi di depan, atau teks lain: tidak dikenali', () => {
    expect(hasContractMarker('-- komentar\n-- qc:contract\nDROP TABLE a;')).toBe(false);
    expect(hasContractMarker(' -- qc:contract\nDROP TABLE a;')).toBe(false);
    expect(hasContractMarker('\n-- qc:contract\nDROP TABLE a;')).toBe(false);
    expect(hasContractMarker('-- qc:contract-x\nDROP TABLE a;')).toBe(false);
    expect(hasContractMarker('--qc:contract\nDROP TABLE a;')).toBe(false);
    expect(hasContractMarker('-- QC:CONTRACT\nDROP TABLE a;')).toBe(false);
    expect(hasContractMarker('')).toBe(false);
  });
});

describe('listContractMigrations', () => {
  test('mengembalikan nama berpenanda contract saja, urut seperti masukan', () => {
    const files: Record<string, string> = {
      '0001_a.sql': 'CREATE TABLE a (id INT);',
      '0002_b.sql': '-- qc:contract\nDROP TABLE a;',
      '0003_c.sql': '-- qc:contract\nALTER TABLE x DROP COLUMN y;',
    };
    expect(listContractMigrations(Object.keys(files), (name) => files[name] ?? '')).toEqual([
      '0002_b.sql',
      '0003_c.sql',
    ]);
  });
});

/** Nomor baris pertama pernyataan destruktif di luar komentar (untuk pesan galat), atau 1 bila tak ditemukan. */
function firstDestructiveLine(sql: string): number {
  const lines = sql.split('\n');
  const index = lines.findIndex((line) => !/^\s*--/.test(line) && isDestructive(line));
  return index === -1 ? 1 : index + 1;
}

describe('server/migrations: konvensi qc:contract', () => {
  test('ada migrasi yang dibaca (tes tidak kosong)', () => {
    expect(names.length).toBeGreaterThan(20);
  });

  test('setiap migrasi destruktif WAJIB berbaris pertama -- qc:contract (pagar downgrade deploy.sh membacanya dari image)', () => {
    const missing = names.filter(
      (name) => isDestructive(read(name)) && !hasContractMarker(read(name)),
    );
    if (missing.length > 0) {
      throw new Error(
        `Migrasi destruktif (DROP, RENAME, atau CHANGE) tanpa penanda contract:\n${missing
          .map((name) => `  - server/migrations/${name}:${firstDestructiveLine(read(name))}`)
          .join('\n')}\n` +
          'Cara memperbaiki: tulis `-- qc:contract` PERSIS di baris pertama berkas itu (fase contract: hanya di rilis berikutnya setelah tak ada image yang memakai skema lama; ' +
          'kerangkanya: bun run qc make:migration <nama> --contract). Bila sebenarnya hanya menambah skema, buang DROP/RENAME/CHANGE-nya (kata di dalam string literal juga terhitung: pindahkan ke komentar).\n' +
          'Rincian: docs/dev/guards.md#migrations',
      );
    }
  });

  test('penanda hanya dipasang pada migrasi yang memang destruktif', () => {
    const extra = names.filter(
      (name) => hasContractMarker(read(name)) && !isDestructive(read(name)),
    );
    if (extra.length > 0) {
      throw new Error(
        `Migrasi berpenanda -- qc:contract tetapi tanpa DROP, RENAME, atau CHANGE di luar komentar:\n${extra
          .map((name) => `  - server/migrations/${name}:1`)
          .join('\n')}\n` +
          'Cara memperbaiki: isi pernyataan contract yang sebenarnya (kerangka kosong tidak boleh ter-commit), atau buang baris `-- qc:contract` bila migrasi ini hanya menambah skema ' +
          '(penanda pada migrasi yang tidak destruktif menutup jalan downgrade tanpa alasan).\n' +
          'Rincian: docs/dev/guards.md#migrations',
      );
    }
  });

  // Dua tes di atas tetap hijau bila migrasi lama disunting dengan membuang penanda DAN pernyataan destruktifnya sekaligus.
  // Karena itu daftar contract berkas bernomor `NNNN_` dikunci di sini. Berkas bernomor sudah beku (migrasi baru memakai
  // stempel waktu), jadi daftar ini tidak perlu ditambah untuk migrasi baru.
  test('migrasi lama (NNNN_) berpenanda contract terkunci: 0002, 0003, 0012, 0030, 0036', () => {
    const frozen = [
      '0002_hapus_sync_rev.sql',
      '0003_hapus_external_id.sql',
      '0012_serial_number.sql',
      '0030_soft_delete_contract.sql',
      '0036_buang_indeks_serials_created_id.sql',
    ];
    const actual = listContractMigrations(
      names.filter((name) => /^\d{4}_/.test(name)),
      read,
    );
    const problems = [
      ...frozen
        .filter((name) => !actual.includes(name))
        .map(
          (name) =>
            `server/migrations/${name}:1  kehilangan penanda -- qc:contract (atau berkasnya hilang/ganti nama)`,
        ),
      ...actual
        .filter((name) => !frozen.includes(name))
        .map(
          (name) => `server/migrations/${name}:1  migrasi lama yang kini berpenanda -- qc:contract`,
        ),
    ];
    if (problems.length > 0) {
      throw new Error(
        `Migrasi lama yang sudah diterapkan berubah status contract:\n${problems
          .map((problem) => `  - ${problem}`)
          .join('\n')}\n` +
          'Cara memperbaiki: kembalikan isi berkas migrasi itu seperti semula (migrasi yang sudah diterapkan tidak boleh disunting; pagar downgrade deploy.sh membaca penandanya dari image). ' +
          'Perubahan skema = migrasi baru: bun run qc make:migration <nama>.\n' +
          'Rincian: docs/dev/guards.md#migrations',
      );
    }
  });
});

describe('penanda contract pada nama berformat baru (YYYYMMDDHHMMSS_nama.sql)', () => {
  const files: Record<string, string> = {
    '0050_lama.sql': 'ALTER TABLE a ADD COLUMN IF NOT EXISTS b INT;',
    '20261203141530_tambah_x.sql': '-- tambah x\nALTER TABLE a ADD COLUMN IF NOT EXISTS x INT;\n',
    '20261204090000_buang_x.sql': '-- qc:contract\nALTER TABLE a DROP COLUMN x;\n',
  };

  test('berlaku identik: penanda dibaca dari isi, bukan nama', () => {
    expect(listContractMigrations(Object.keys(files), (name) => files[name] ?? '')).toEqual([
      '20261204090000_buang_x.sql',
    ]);
    expect(isDestructive(files['20261204090000_buang_x.sql'] ?? '')).toBe(true);
    expect(isDestructive(files['20261203141530_tambah_x.sql'] ?? '')).toBe(false);
  });
});
