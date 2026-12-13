// Pemeriksaan nama TABEL untuk `make:module` (dipakai `gen/server.ts`): kata cadangan MariaDB, dan nama yang sudah
// dipakai skema atau daftar seed. Nama tabel masuk TANPA backtick ke migrasi dan kueri hasil templat; tabel yang sudah
// ada membuat `CREATE TABLE IF NOT EXISTS` tidak berbuat apa-apa, lalu modul baru membaca dan menulis tabel orang lain.
import { join } from 'node:path';
import { PATHS } from '../lib/project';
import type { Fs } from '../lib/types';

/**
 * Kata cadangan MariaDB. Sumber: halaman dokumentasi MariaDB "Reserved Words"
 * (https://mariadb.com/docs/server/reference/sql-structure/sql-language-structure/reserved-words, dibaca 2026-12-03
 * lewat ringkasan alat baca web). Ditambah DATABASE, GENERAL, IGNORE_SERVER_IDS, MASTER_HEARTBEAT_PERIOD, OPTION,
 * SCHEMA, dan SLOW: tidak muncul di hasil bacaan itu, dimasukkan dari ingatan sebagai tambahan hati-hati yang BELUM
 * diverifikasi (menolak kata berlebih tidak berbahaya, cukup pilih nama jamak lain). Sengaja tidak dimasukkan:
 * pengecualian yang boleh dipakai tanpa backtick (ACTION, BIT, DATE, ENUM, NO, TEXT, TIME, TIMESTAMP) dan tambahan
 * khusus `sql_mode=ORACLE` (proyek ini tidak memakainya).
 */
export const MARIADB_RESERVED_WORDS: ReadonlySet<string> = new Set(
  `accessible add all alter analyze and as asc asensitive before between bigint binary blob both by call cascade case
  change char character check collate column condition constraint continue conversion convert create cross current_date
  current_path current_role current_time current_timestamp current_user cursor database databases day_hour
  day_microsecond day_minute day_second dec decimal declare default delayed delete delete_domain_id desc describe
  deterministic distinct distinctrow div do_domain_ids double drop dual each else elseif enclosed escaped except exists
  exit explain false fetch float float4 float8 for force foreign from fulltext general grant group having high_priority
  hour_microsecond hour_minute hour_second if ignore ignore_domain_ids ignore_server_ids in index infile inner inout
  insensitive insert int int1 int2 int3 int4 int8 integer intersect interval into is iterate join key keys kill leading
  leave left like limit linear lines load localtime localtimestamp lock long longblob longtext loop low_priority
  master_demote_to_replica master_demote_to_slave master_heartbeat_period master_ssl_verify_server_cert match maxvalue
  mediumblob mediumint mediumtext middleint minute_microsecond minute_second mod modifies natural not
  no_write_to_binlog null numeric offset on optimize option optionally or order out outer outfile over page_checksum
  parse_vcol_expr partition portion precision primary procedure purge range read reads read_write real recursive
  ref_system_id references regexp release rename repeat replace require resignal restrict return returning revoke right
  rlike row_number rows schema schemas second_microsecond select sensitive separator set show signal slow smallint
  spatial specific sql sql_after_gtids sql_before_gtids sqlexception sqlstate sqlwarning sql_big_result
  sql_calc_found_rows sql_small_result ssl starting stats_auto_recalc stats_persistent stats_sample_pages straight_join
  table terminated then tinyblob tinyint tinytext to to_date trailing trigger true undo union unique unlock unsigned
  update usage use using utc_date utc_time utc_timestamp values varbinary varchar varcharacter varying vector when where
  while with write xor year_month zerofill`
    .split(/\s+/)
    .filter((word) => word !== ''),
);

// Token SQL yang harus dilewati secara utuh agar tanda kutip di komentar (atau "--" di string) tidak membingungkan.
const SQL_TOKENS =
  /'(?:\\[\s\S]|''|[^'\\])*'|"(?:\\[\s\S]|""|[^"\\])*"|`[^`]*`|\/\*[\s\S]*?\*\/|--(?=\s|$)[^\n]*|#[^\n]*/gm;

const SQL_NAME = '(?:`[^`]+`|[A-Za-z0-9_$]+)';
const QUALIFIED = `(${SQL_NAME}(?:\\s*\\.\\s*${SQL_NAME})?)`;
const CREATE_TABLE = new RegExp(
  `\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:TEMPORARY\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${QUALIFIED}`,
  'gi',
);
const ALTER_RENAME = new RegExp(
  `\\bRENAME\\s+(?!(?:COLUMN|INDEX|KEY|TABLES?)\\b)(?:(?:TO|AS)\\s+)?${QUALIFIED}`,
  'gi',
);
const RENAME_TABLE = /\bRENAME\s+TABLES?\s+([^;]+)/gi;
const RENAME_TARGET = new RegExp(`\\bTO\\s+${QUALIFIED}`, 'gi');

const bareName = (qualified: string): string =>
  (qualified.split('.').pop() as string).replaceAll('`', '').trim().toLowerCase();

/**
 * Nama tabel yang pernah dideklarasikan sebuah berkas migrasi: `CREATE TABLE`, atau ganti nama MENJADI nama itu.
 * Komentar dan isi string diabaikan. Tabel yang dihapus belakangan tetap dihitung.
 */
export function declaredTables(sql: string): string[] {
  const code = sql.replace(SQL_TOKENS, (token) => {
    if (token.startsWith('`')) return token;
    return token.startsWith("'") || token.startsWith('"') ? "''" : ' ';
  });
  const names = new Set<string>();
  for (const pattern of [CREATE_TABLE, ALTER_RENAME]) {
    for (const match of code.matchAll(pattern)) names.add(bareName(match[1] as string));
  }
  for (const statement of code.matchAll(RENAME_TABLE)) {
    for (const match of (statement[1] as string).matchAll(RENAME_TARGET)) {
      names.add(bareName(match[1] as string));
    }
  }
  return [...names];
}

/** Isi `export const <nama> = [...]` (daftar nama tabel) dari teks `server/scripts/seed-data.ts`. */
export function seedListedTables(
  source: string,
  constant: 'RESET_TABLES' | 'SEED_KEPT_TABLES',
): string[] {
  const code = source.replace(/^[ \t]*\/\/.*$/gm, '');
  const body = new RegExp(`export const ${constant}\\b[^=]*=\\s*\\[([^\\]]*)\\]`).exec(code)?.[1];
  if (body === undefined) return [];
  return [...body.replace(/\/\/.*$/gm, '').matchAll(/['"]([A-Za-z0-9_]+)['"]/g)].map(
    (match) => match[1] as string,
  );
}

export interface TableUsage {
  /** Migrasi (jalur relatif) yang mendeklarasikan tabel itu, urut nama. */
  migrations: string[];
  /** Terdaftar di RESET_TABLES (dikosongkan `db:seed`). */
  reset: boolean;
  /** Terdaftar di SEED_KEPT_TABLES (sengaja tidak boleh dikosongkan seed). */
  kept: boolean;
}

export function tableUsage(fs: Fs, root: string, table: string, seedDataPath: string): TableUsage {
  const wanted = table.toLowerCase();
  const migrations = fs
    .readDir(join(root, PATHS.migrationsDir))
    .filter((entry) => !entry.isDir && entry.name.toLowerCase().endsWith('.sql'))
    .map((entry) => entry.name)
    .sort()
    .filter((name) =>
      declaredTables(fs.readFile(join(root, PATHS.migrationsDir, name))).includes(wanted),
    )
    .map((name) => `${PATHS.migrationsDir}/${name}`);
  const seedAbs = join(root, seedDataPath);
  const seed = fs.exists(seedAbs) ? fs.readFile(seedAbs) : '';
  return {
    migrations,
    reset: seedListedTables(seed, 'RESET_TABLES').includes(wanted),
    kept: seedListedTables(seed, 'SEED_KEPT_TABLES').includes(wanted),
  };
}

/** Kalimat "tabel X sudah ..." untuk pemakaian yang ditemukan, atau `null` bila nama itu bebas. */
export function describeTableUsage(
  table: string,
  usage: TableUsage,
  seedDataPath: string,
): string | null {
  const reasons: string[] = [];
  const [first, ...rest] = usage.migrations;
  if (first !== undefined) {
    reasons.push(
      `dibuat migrasi ${first}${rest.length > 0 ? ` (dan ${rest.length} lainnya)` : ''}`,
    );
  }
  if (usage.kept) reasons.push(`terdaftar di SEED_KEPT_TABLES (${seedDataPath})`);
  if (usage.reset) reasons.push(`terdaftar di RESET_TABLES (${seedDataPath})`);
  return reasons.length === 0 ? null : `tabel "${table}" sudah ${reasons.join(' dan ')}`;
}
