// Tes pembaca nama tabel (gen/tables.ts) terhadap migrasi dan seed-data NYATA: bila bentuk berkas-berkas itu berubah
// sehingga pembacanya meleset, pemeriksaan "tabel sudah ada" di make:module akan diam-diam lolos.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT_DIR } from '../../paths';
import { declaredTables, MARIADB_RESERVED_WORDS, seedListedTables } from './tables';

const MIGRATIONS = join(ROOT_DIR, 'server', 'migrations');
const declared = new Set(
  readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .flatMap((name) => declaredTables(readFileSync(join(MIGRATIONS, name), 'utf8'))),
);
const seed = readFileSync(join(ROOT_DIR, 'server', 'scripts', 'seed-data.ts'), 'utf8');

describe('pembaca nama tabel terhadap berkas nyata', () => {
  test('setiap tabel di RESET_TABLES terbaca dari migrasi; daftar yang dipertahankan terbaca', () => {
    const reset = seedListedTables(seed, 'RESET_TABLES');
    expect(reset.length).toBeGreaterThan(50);
    expect(reset.filter((table) => !declared.has(table))).toEqual([]);
    expect(seedListedTables(seed.replaceAll('\n', '\r\n'), 'RESET_TABLES')).toEqual(reset);
    expect(seedListedTables(seed, 'SEED_KEPT_TABLES')).toEqual(['schema_migrations', 'settings']);
    // Dibuat migrasi 0001 lalu dihapus 0002: tetap dihitung.
    expect(declared.has('sync_state')).toBe(true);
  });

  test('tidak ada nama sampah dari komentar migrasi, dan tak satu pun tabel nyata kata cadangan', () => {
    for (const name of declared) {
      expect(name).toMatch(/^[a-z_][a-z0-9_]*$/);
      expect(MARIADB_RESERVED_WORDS.has(name), name).toBe(false);
    }
  });

  test('ganti nama tabel dihitung; ganti nama kolom atau indeks tidak', () => {
    const sql = [
      'CREATE OR REPLACE TABLE qc.`satu` (id INT);',
      'ALTER TABLE a RENAME dua;',
      'RENAME TABLE b TO tiga, c TO empat;',
      'ALTER TABLE d RENAME COLUMN IF EXISTS lama TO baru;',
      'ALTER TABLE d RENAME INDEX i_lama TO i_baru;',
      "SELECT '-- bukan komentar'; CREATE TABLE lima (id INT);",
    ].join('\r\n');
    expect(declaredTables(sql).sort()).toEqual(['dua', 'empat', 'lima', 'satu', 'tiga']);
  });
});
