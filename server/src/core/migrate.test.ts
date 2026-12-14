// Tes migrator dan skema baseline MariaDB terhadap database nyata (butuh MariaDB: `bun run qc doctor` memeriksa; DB lokal:
// `bun run qc db:up` atau `bun run qc db:provision`; khusus pemilik: `bun run db:tunnel`).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RETRYABLE_UNIQUE_KEYS } from '@server/core/cas';
import { createDb, type Db, DbError } from '@server/core/db';
import type { Env } from '@server/core/env';
import { applyMigrations, loadMigrations, MIGRATION_FILE_PATTERN } from '@server/core/migrate';
import { ensureSerialUniqueIndex } from '@server/modules/serial/bu-history';
import { ensureSerialNumbersIndex } from '@server/modules/serial/numbers';
import { newTestSchemaName, testDbUrl } from '@server-test/db-env';

const URL_NO_DB = testDbUrl();
const newSchemaName = newTestSchemaName;

// ---------------------------------------------------------------------------------------------------------------------
// Aturan skema yang DIHITUNG, bukan daftar tulis-tangan (rincian: docs/dev/guards.md#migrations).
//
// Dulu tes ini menyimpan daftar semua tabel, semua indeks (109 nama), dan nama semua migrasi, sehingga setiap migrasi yang
// menambah tabel atau indeks (bahkan indeks kinerja) memaksa developer menyunting berkas ini, dan dua cabang yang
// menambah migrasi berebut baris yang sama. Gantinya:
//  - tabel di skema = tabel yang dideklarasikan SQL migrasi (CREATE TABLE dikurangi DROP TABLE), diturunkan dari TEKS SQL,
//    bukan dari skema hidup, jadi "tak ada tabel sisa" dan "tabel yang sudah dibuang memang hilang" tetap bermakna;
//  - setiap tabel punya kunci utama, InnoDB, dan kolasi utf8mb4_nopad_bin;
//  - nama indeks yang DIRUJUK kode (peta konflik `mapDuplicateError`, `RETRYABLE_UNIQUE_KEYS`) ada di skema;
//  - menerapkan ulang semua migrasi tidak mengubah tabel maupun indeks sedikit pun.
// Penghapusan atau penggantian nama tabel/indeks/kunci utama oleh migrasi tidak mungkin lolos diam-diam: setiap `DROP` dan
// `RENAME` wajib berpenanda `-- qc:contract` (scripts/migration-contract.test.ts), jadi daftar tulis-tangan itu tidak
// lagi menjadi satu-satunya penjaga "skema tidak hilang tanpa sengaja".
// ---------------------------------------------------------------------------------------------------------------------

/** SQL tanpa komentar: komentar blok (garis miring bintang) dan baris yang diawali dua tanda hubung. */
function sqlWithoutComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^[ \t]*--.*$/gm, '');
}

function identifiers(list: string): string[] {
  return list
    .split(',')
    .map((part) => part.trim().replace(/`/g, ''))
    .filter((part) => part !== '');
}

/**
 * Tabel yang dideklarasikan SQL migrasi menurut urutan terapan: `CREATE TABLE`, dikurangi `DROP TABLE`, dengan
 * `RENAME TABLE a TO b` dan `ALTER TABLE a RENAME [TO] b` diikuti. `schema_migrations` dibuat migrator sendiri, bukan
 * berkas migrasi, jadi ditambahkan di awal.
 */
function declaredTables(migrations: { sql: string }[]): string[] {
  const tables = new Set<string>(['schema_migrations']);
  const statement =
    /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?|\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([\w`,\s]+?)\s*(?:;|$)|\bRENAME\s+TABLE\s+([^;]+)|\bALTER\s+TABLE\s+`?(\w+)`?\s+RENAME\s+(?:TO\s+|AS\s+)?`?(\w+)`?/gim;
  for (const migration of migrations) {
    for (const m of sqlWithoutComments(migration.sql).matchAll(statement)) {
      if (m[1] !== undefined) tables.add(m[1]);
      else if (m[2] !== undefined) for (const name of identifiers(m[2])) tables.delete(name);
      else if (m[3] !== undefined) {
        for (const pair of m[3].split(',')) {
          const [from, to] = pair.split(/\bTO\b/i).map((part) => part.trim().replace(/`/g, ''));
          if (from !== undefined && to !== undefined && tables.delete(from)) tables.add(to);
        }
      } else if (m[4] !== undefined && m[5] !== undefined && tables.delete(m[4])) tables.add(m[5]);
    }
  }
  return [...tables].sort();
}

interface IndexReference {
  name: string;
  where: string;
}

/**
 * Nama indeks yang dirujuk kode server: kunci peta konflik (bentuk `nama_indeks: { field: ..., message: ... }`, mana pun
 * peta itu dideklarasikan atau tidak diekspor) dan `RETRYABLE_UNIQUE_KEYS`. `where` = `berkas:baris`.
 */
async function referencedIndexNames(): Promise<IndexReference[]> {
  const root = join(import.meta.dir, '..');
  const refs: IndexReference[] = [];
  const entries = await readdir(root, { recursive: true });
  for (const entry of entries.map((e) => e.split('\\').join('/')).sort()) {
    if (!entry.endsWith('.ts') || entry.endsWith('.test.ts')) continue;
    const source = await readFile(join(root, entry), 'utf8');
    for (const m of source.matchAll(
      /(?:^|[\s{,])['"]?([A-Za-z][A-Za-z0-9_]*)['"]?\s*:\s*\{\s*(?:field|message)\s*:/g,
    )) {
      const line = source.slice(0, m.index).split('\n').length;
      refs.push({ name: m[1] as string, where: `server/src/${entry}:${line}` });
    }
  }
  for (const name of RETRYABLE_UNIQUE_KEYS) {
    refs.push({ name, where: 'server/src/core/cas.ts (RETRYABLE_UNIQUE_KEYS)' });
  }
  return refs;
}

/**
 * Rujukan yang tidak punya indeks unik di skema. Mengikuti `mapDuplicateError`: nama persis, atau nama dasar yang di skema
 * berakhiran `_live` (indeks soft delete).
 */
function unknownIndexReferences(
  refs: IndexReference[],
  uniqueIndexes: Set<string>,
): IndexReference[] {
  return refs.filter(
    (ref) => !uniqueIndexes.has(ref.name) && !uniqueIndexes.has(`${ref.name}_live`),
  );
}

/** Sidik tabel dan indeks (nama, unik atau tidak, kolom berurutan; kunci utama termasuk) untuk membandingkan dua keadaan skema. */
async function schemaFingerprint(db: Db): Promise<string[]> {
  const tables = await db
    .prepare(
      "SELECT CONCAT(table_name, ' ', engine, ' ', table_collation) AS line FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name",
    )
    .all<{ line: string }>();
  const indexes = await db
    .prepare(
      "SELECT CONCAT(table_name, '.', index_name, ' unik=', IF(MIN(non_unique) = 0, 'ya', 'tidak'), ' (', GROUP_CONCAT(column_name ORDER BY seq_in_index), ')') AS line FROM information_schema.statistics WHERE table_schema = DATABASE() GROUP BY table_name, index_name ORDER BY table_name, index_name",
    )
    .all<{ line: string }>();
  return [...tables.results.map((r) => r.line), ...indexes.results.map((r) => r.line)];
}

/** Gagal dengan pesan penjaga: apa yang dilanggar, cara memperbaiki, dan rujukan rincian. */
function failGuard(violation: string, howToFix: string): never {
  throw new Error(
    `${violation}\nCara memperbaiki: ${howToFix}\nRincian: docs/dev/guards.md#migrations`,
  );
}

let admin: Db;
const schemas: string[] = [];

async function freshDb(): Promise<Db> {
  const name = newSchemaName();
  schemas.push(name);
  await admin.exec(`CREATE DATABASE \`${name}\``);
  return createDb({ url: URL_NO_DB, database: name, connectionLimit: 3 });
}

async function tableNames(db: Db): Promise<string[]> {
  const res = await db
    .prepare(
      "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name",
    )
    .all<{ t: string }>();
  return res.results.map((r) => r.t).sort();
}

beforeAll(() => {
  admin = createDb({ url: URL_NO_DB, connectionLimit: 2 });
});

afterAll(async () => {
  for (const name of schemas) await admin.exec(`DROP DATABASE IF EXISTS \`${name}\``);
  await admin.close();
}, 120_000);

describe('pembantu aturan skema (murni, tanpa DB)', () => {
  test('declaredTables: CREATE dikurangi DROP, mengikuti RENAME, mengabaikan komentar', () => {
    const sql = [
      'CREATE TABLE IF NOT EXISTS a (id INT);',
      'CREATE TABLE b (id INT);',
      '-- DROP TABLE a;',
      '/* CREATE TABLE tersembunyi (x INT); */',
      'RENAME TABLE b TO c;',
      'ALTER TABLE c RENAME d;',
      'CREATE TABLE `e` (x INT);',
      'DROP TABLE IF EXISTS `e`, tidak_ada;',
    ].join('\n');
    expect(declaredTables([{ sql }])).toEqual(['a', 'd', 'schema_migrations']);
  });

  test('declaredTables atas migrasi nyata: semua tabel aplikasi dan schema_migrations, tanpa sync_state', async () => {
    const tables = declaredTables(await loadMigrations());
    expect(tables).toContain('schema_migrations');
    expect(tables).toContain('brands');
    expect(tables).not.toContain('sync_state');
  });

  test('unknownIndexReferences: nama persis atau padanan _live dianggap ada', () => {
    const refs = [
      { name: 'brands_key', where: 'a.ts:1' },
      { name: 'cl_bundles_number', where: 'b.ts:2' },
      { name: 'PRIMARY', where: 'c.ts:3' },
      { name: 'hilang_indeks', where: 'd.ts:4' },
    ];
    const known = new Set(['brands_key_live', 'cl_bundles_number', 'PRIMARY']);
    expect(unknownIndexReferences(refs, known)).toEqual([
      { name: 'hilang_indeks', where: 'd.ts:4' },
    ]);
  });
});

describe('loadMigrations', () => {
  test('membaca berkas *.sql bernomor di server/migrations, urut nama', async () => {
    const list = await loadMigrations();
    expect(list.length).toBeGreaterThanOrEqual(1);
    expect(list.map((m) => m.name)).toEqual([...list.map((m) => m.name)].sort());
    expect(list[0]?.sql).toContain('CREATE TABLE');
  });

  test('setiap berkas .sql di server/migrations bernama sah (NNNN_nama.sql lama atau YYYYMMDDHHMMSS_nama.sql baru) dan semuanya dimuat', async () => {
    const files = (await readdir(join(import.meta.dir, '..', '..', 'migrations'))).filter((name) =>
      name.endsWith('.sql'),
    );
    // Pola yang sama dengan `deploy/deploy.sh` (pagar downgrade skema); kebijakan lengkap (format lama beku, stempel sah,
    // paritas pola) ada di `scripts/migration-names.test.ts`.
    const bad = files.filter((name) => !MIGRATION_FILE_PATTERN.test(name));
    expect(bad).toEqual([]);
    expect((await loadMigrations()).length).toBe(files.length);
  });
});

describe('0010_postel_kunci_asing', () => {
  const INSERT_ITEM =
    "INSERT INTO items (id, brand_id, model, `key`, is_country_lock, aliases, alias_keys, stickers, accessories, attachments, detail_md, status, created_at, updated_at, updated_by, manual_book_design_id, postel_id) VALUES (?, 'b', ?, ?, 'false', '[]', '', '[]', '[]', '[]', '', 'active', 't', 't', 's', '', ?)";

  test("data 0009 dinormalkan sebelum kunci asing dipasang: '' dan penunjuk yatim jadi NULL, nomor yatim dibuang, data sah utuh", async () => {
    const db = await freshDb();
    try {
      const all = await loadMigrations();
      await applyMigrations(
        db,
        all.filter((m) => m.name < '0010'),
      );
      await db
        .prepare(
          "INSERT INTO postels (id, note, attachments, created_at, updated_at, updated_by) VALUES ('p1', '', '[]', 't', 't', 's')",
        )
        .run();
      await db.prepare(INSERT_ITEM).bind('i-kosong', 'A', 'a', '').run();
      await db.prepare(INSERT_ITEM).bind('i-sah', 'B', 'b', 'p1').run();
      await db.prepare(INSERT_ITEM).bind('i-yatim', 'C', 'c', 'hilang').run();
      for (const [id, postelId] of [
        ['n-sah', 'p1'],
        ['n-yatim', 'hilang'],
      ] as const) {
        await db
          .prepare(
            'INSERT INTO postel_numbers (id, postel_id, number, number_key, seq) VALUES (?, ?, ?, ?, 1)',
          )
          .bind(id, postelId, id, id)
          .run();
      }
      expect(
        await applyMigrations(
          db,
          all.filter((m) => m.name <= '0010_postel_kunci_asing.sql'),
        ),
      ).toEqual(['0010_postel_kunci_asing.sql']);
      const items = await db
        .prepare('SELECT id, postel_id FROM items ORDER BY id')
        .all<{ id: string; postel_id: string | null }>();
      expect(items.results).toEqual([
        { id: 'i-kosong', postel_id: null },
        { id: 'i-sah', postel_id: 'p1' },
        { id: 'i-yatim', postel_id: null },
      ]);
      const numbers = await db
        .prepare('SELECT id FROM postel_numbers ORDER BY id')
        .all<{ id: string }>();
      expect(numbers.results).toEqual([{ id: 'n-sah' }]);
      // kunci asing aktif: menautkan ke catatan yang tak ada ditolak, menghapus catatan melepas item dan nomornya
      const bad = db
        .prepare("UPDATE items SET postel_id = 'tidak-ada' WHERE id = 'i-kosong'")
        .run();
      await expect(bad).rejects.toBeInstanceOf(DbError);
      await db.prepare("DELETE FROM postels WHERE id = 'p1'").run();
      const left = await db
        .prepare("SELECT postel_id FROM items WHERE id = 'i-sah'")
        .first<{ postel_id: string | null }>();
      expect(left?.postel_id).toBeNull();
      expect((await db.prepare('SELECT id FROM postel_numbers').all()).results).toEqual([]);
    } finally {
      await db.close();
    }
  }, 120_000);
});

describe('0011_postel_stiker_per_catatan', () => {
  const INSERT_STICKER =
    "INSERT INTO stickers (id, type_id, name, created_at, updated_at, updated_by) VALUES (?, ?, ?, 't', 't', 's')";
  const INSERT_TYPE =
    "INSERT INTO sticker_types (id, name, rule, system_kind, created_at, updated_at, updated_by) VALUES (?, ?, 'group', ?, 't', 't', 's')";

  test('stiker Manual Book yang ada diberi awalan (idempoten); kolom sticker_id NULL, unik, dan kunci asing RESTRICT', async () => {
    const db = await freshDb();
    try {
      const all = await loadMigrations();
      await applyMigrations(
        db,
        all.filter((m) => m.name < '0011'),
      );
      await db.prepare(INSERT_TYPE).bind('t-mb', 'Manual Book', 'manual_book').run();
      await db.prepare(INSERT_TYPE).bind('t-pos', 'Postel', 'postel').run();
      await db.prepare(INSERT_STICKER).bind('s-mb', 't-mb', 'PBE M5-400 v1').run();
      await db.prepare(INSERT_STICKER).bind('s-pos', 't-pos', 'Postel').run();
      await db
        .prepare(
          "INSERT INTO postels (id, note, attachments, created_at, updated_at, updated_by) VALUES ('p1', '', '[]', 't', 't', 's')",
        )
        .run();
      // Hanya sampai 0011: migrasi sesudahnya (mis. 0012 serial) punya tesnya sendiri dan tak boleh ikut di sini.
      expect(
        await applyMigrations(
          db,
          all.filter((m) => m.name <= '0011_postel_stiker_per_catatan.sql'),
        ),
      ).toEqual(['0011_postel_stiker_per_catatan.sql']);
      const names = await db
        .prepare('SELECT id, name FROM stickers ORDER BY id')
        .all<{ id: string; name: string }>();
      expect(names.results).toEqual([
        { id: 's-mb', name: 'Manual Book - PBE M5-400 v1' },
        { id: 's-pos', name: 'Postel' },
      ]);
      const postel = await db
        .prepare("SELECT sticker_id FROM postels WHERE id = 'p1'")
        .first<{ sticker_id: string | null }>();
      expect(postel?.sticker_id).toBeNull();
      // kunci asing: stiker harus ada; satu stiker hanya milik satu catatan; stiker milik catatan tak dapat dihapus
      await expect(
        db.prepare("UPDATE postels SET sticker_id = 'tidak-ada' WHERE id = 'p1'").run(),
      ).rejects.toBeInstanceOf(DbError);
      await db.prepare("UPDATE postels SET sticker_id = 's-pos' WHERE id = 'p1'").run();
      await db
        .prepare(
          "INSERT INTO postels (id, note, attachments, created_at, updated_at, updated_by) VALUES ('p2', '', '[]', 't', 't', 's')",
        )
        .run();
      await expect(
        db.prepare("UPDATE postels SET sticker_id = 's-pos' WHERE id = 'p2'").run(),
      ).rejects.toBeInstanceOf(DbError);
      await expect(
        db.prepare("DELETE FROM stickers WHERE id = 's-pos'").run(),
      ).rejects.toBeInstanceOf(DbError);
      // menghapus catatan tidak menyentuh stikernya
      await db.prepare("DELETE FROM postels WHERE id = 'p1'").run();
      expect(
        (await db.prepare("SELECT id FROM stickers WHERE id = 's-pos'").all()).results,
      ).toHaveLength(1);
    } finally {
      await db.close();
    }
  }, 120_000);
});

describe('applyMigrations (migrator)', () => {
  test('menerapkan berurutan, mencatat, dan melewati yang sudah tercatat', async () => {
    const db = await freshDb();
    try {
      const migs = [
        { name: '0001_a.sql', sql: 'CREATE TABLE a (id INT PRIMARY KEY);' },
        {
          name: '0002_b.sql',
          sql: 'CREATE TABLE b (id INT PRIMARY KEY); INSERT INTO b VALUES (1);',
        },
      ];
      expect(await applyMigrations(db, migs)).toEqual(['0001_a.sql', '0002_b.sql']);
      expect(await applyMigrations(db, migs)).toEqual([]);
      const rows = await db
        .prepare('SELECT name FROM schema_migrations ORDER BY name')
        .all<{ name: string }>();
      expect(rows.results.map((r) => r.name)).toEqual(['0001_a.sql', '0002_b.sql']);
      const more = [...migs, { name: '0003_c.sql', sql: 'CREATE TABLE c (id INT PRIMARY KEY);' }];
      expect(await applyMigrations(db, more)).toEqual(['0003_c.sql']);
    } finally {
      await db.close();
    }
  }, 120_000);

  test('nama campuran lama + berstempel waktu: urut nama, dan migrasi bertanggal lebih awal yang muncul belakangan tetap diterapkan', async () => {
    const db = await freshDb();
    try {
      const a = { name: '0001_a.sql', sql: 'CREATE TABLE a (id INT PRIMARY KEY);' };
      const c = {
        name: '20261204090000_c.sql',
        sql: 'CREATE TABLE c (id INT PRIMARY KEY);',
      };
      expect(await applyMigrations(db, [a, c])).toEqual(['0001_a.sql', '20261204090000_c.sql']);
      // Cabang yang dibuat lebih awal (stempel < c) baru di-merge: belum tercatat, jadi tetap diterapkan.
      const b = {
        name: '20261203141530_b.sql',
        sql: 'CREATE TABLE b (id INT PRIMARY KEY);',
      };
      expect(await applyMigrations(db, [a, b, c])).toEqual(['20261203141530_b.sql']);
      expect(await applyMigrations(db, [a, b, c])).toEqual([]);
      const rows = await db
        .prepare('SELECT name FROM schema_migrations ORDER BY name')
        .all<{ name: string }>();
      expect(rows.results.map((r) => r.name)).toEqual([
        '0001_a.sql',
        '20261203141530_b.sql',
        '20261204090000_c.sql',
      ]);
    } finally {
      await db.close();
    }
  }, 120_000);

  test('migrasi gagal tidak dicatat dan melempar galat', async () => {
    const db = await freshDb();
    try {
      await applyMigrations(db, [
        { name: '0001_ok.sql', sql: 'CREATE TABLE ok (id INT PRIMARY KEY);' },
      ]);
      const bad = applyMigrations(db, [
        { name: '0001_ok.sql', sql: 'CREATE TABLE ok (id INT PRIMARY KEY);' },
        { name: '0002_bad.sql', sql: 'CREATE TABLE bad (id INT PRIMARY KEY); SELEKT salah;' },
      ]);
      await expect(bad).rejects.toBeInstanceOf(DbError);
      const rows = await db.prepare('SELECT name FROM schema_migrations').all<{ name: string }>();
      expect(rows.results.map((r) => r.name)).toEqual(['0001_ok.sql']);
    } finally {
      await db.close();
    }
  }, 120_000);
});

describe('skema baseline', () => {
  let db: Db;
  beforeAll(async () => {
    db = await freshDb();
    await applyMigrations(db);
  }, 120_000);
  afterAll(async () => {
    await db.close();
  });

  test('tabel di skema = tabel yang dideklarasikan SQL migrasi; terapan dua kali tak mengubah tabel maupun indeks', async () => {
    const migrations = await loadMigrations();
    const declared = declaredTables(migrations);
    const before = await tableNames(db);
    const missing = declared.filter((name) => !before.includes(name));
    const extra = before.filter((name) => !declared.includes(name));
    if (missing.length > 0 || extra.length > 0) {
      failGuard(
        `Tabel di skema hasil semua migrasi berbeda dari yang dideklarasikan SQL migrasi (CREATE TABLE dikurangi DROP TABLE). ` +
          `Dideklarasikan tetapi tidak ada: [${missing.join(', ')}]. Ada tetapi tidak dideklarasikan: [${extra.join(', ')}].`,
        `tabel hanya boleh dibuat oleh berkas di server/migrations (bun run qc make:migration <nama>) dengan CREATE TABLE IF NOT EXISTS; ` +
          `jangan membuat tabel lewat PREPARE atau SQL dinamis, dan jangan membuat tabel dari kode aplikasi. Tabel yang dibuang wajib lewat migrasi berpenanda -- qc:contract.`,
      );
    }
    const fingerprint = await schemaFingerprint(db);
    expect(await applyMigrations(db)).toEqual([]);
    // DDL semua migrasi idempoten: dijalankan ulang berurutan tanpa catatan tidak melempar galat dan tak mengubah tabel
    // maupun indeks (baseline membuat ulang `sync_state`, lalu 0002 menghapusnya lagi).
    for (const migration of migrations) await db.exec(migration.sql);
    expect(await tableNames(db)).toEqual(before);
    expect(await schemaFingerprint(db)).toEqual(fingerprint);
    const rows = await db
      .prepare('SELECT name FROM schema_migrations ORDER BY name')
      .all<{ name: string }>();
    // Daftar nama TIDAK dikeraskan di sini: tiap migrasi baru (nama berstempel waktu) otomatis ikut, jadi dua cabang yang
    // menambah migrasi tidak berebut baris di tes ini. Yang ditegaskan: semua berkas tercatat, menurut urutan nama (byte;
    // kolasi `utf8mb4_nopad_bin` sama dengan urutan `sort()`). Himpunan nama migrasi format lama yang beku dijaga
    // `scripts/migration-names.test.ts`.
    expect(rows.results.map((r) => r.name)).toEqual(migrations.map((m) => m.name));
  });

  test('setiap tabel punya kunci utama', async () => {
    const res = await db
      .prepare(
        "SELECT t.table_name AS t FROM information_schema.tables t LEFT JOIN information_schema.table_constraints c ON c.table_schema = t.table_schema AND c.table_name = t.table_name AND c.constraint_type = 'PRIMARY KEY' WHERE t.table_schema = DATABASE() AND t.table_type = 'BASE TABLE' AND c.constraint_name IS NULL ORDER BY t.table_name",
      )
      .all<{ t: string }>();
    const withoutKey = res.results.map((r) => r.t);
    if (withoutKey.length > 0) {
      failGuard(
        `Tabel tanpa PRIMARY KEY: [${withoutKey.join(', ')}] (tabel tanpa kunci utama membuat INSERT ... ON DUPLICATE KEY UPDATE dan replikasi tak terprediksi).`,
        'tambahkan PRIMARY KEY pada CREATE TABLE di migrasi tabel itu.',
      );
    }
  });

  test('stok stiker boleh negatif (CHECK dicabut) dan entri stok punya kolom serial', async () => {
    await db
      .prepare(
        "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s-neg', 'l-neg', -3, '')",
      )
      .run();
    const row = await db
      .prepare("SELECT qty FROM sticker_stock WHERE sticker_id = 's-neg' AND location_id = 'l-neg'")
      .first<{ qty: number | string }>();
    expect(Number(row?.qty)).toBe(-3);
    const columns = await db
      .prepare(
        "SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'sticker_stock_entries' AND column_name IN ('serial_id', 'serial_event_id') ORDER BY column_name",
      )
      .all<{ c: string }>();
    expect(columns.results.map((r) => r.c)).toEqual(['serial_event_id', 'serial_id']);
  });

  test('serials: serial unik se-sistem (lintas BU, indeks dibuat ensureSerialUniqueIndex) dan client_id unik', async () => {
    // DB sendiri: `ensureSerialUniqueIndex` membuang `serials_bu_serial` (milik migrasi 0001) dan membuat
    // `serials_serial_live`, jadi skema bersama tes-tes lain tidak boleh disentuh.
    const own = await freshDb();
    try {
      await applyMigrations(own);
      // Indeks unik serial dibuat server saat boot, bukan migrasi 0026 (pemeriksa dump menolak PREPARE).
      expect(await ensureSerialUniqueIndex({ DB: own } as Env)).toBe('created');
      const insert = (id: string, clientId: string, bu: string, serial: string) =>
        own
          .prepare(
            'INSERT INTO serials (id, client_id, bu_id, serial, item_id) VALUES (?, ?, ?, ?, ?)',
          )
          .bind(id, clientId, bu, serial, 'item-1')
          .run();
      await insert('a', 'ca', 'bu1', 'SN1');
      await expect(insert('b', 'cb', 'bu2', 'SN1')).rejects.toBeInstanceOf(DbError);
      await expect(insert('c', 'cc', 'bu1', 'SN1')).rejects.toBeInstanceOf(DbError);
      await expect(insert('d', 'ca', 'bu3', 'SN9')).rejects.toBeInstanceOf(DbError);
      await insert('e', 'ce', 'bu2', 'SN2');
    } finally {
      await own.close();
    }
  }, 120_000);

  test('serial_events.client_id: NULLABLE, banyak NULL boleh, nilai terisi unik', async () => {
    const insert = (id: string, seq: number, clientId: string | null) =>
      db
        .prepare(
          "INSERT INTO serial_events (id, serial_id, seq, type, client_id) VALUES (?, 'sx', ?, 'recheck', ?)",
        )
        .bind(id, seq, clientId)
        .run();
    await insert('e1', 1, null);
    await insert('e2', 2, null);
    await insert('e3', 3, 'klien-1');
    await expect(insert('e4', 4, 'klien-1')).rejects.toBeInstanceOf(DbError);
  });

  test('users.bu_assignments ada, bertipe teks panjang, bawaan kosong', async () => {
    const column = await db
      .prepare(
        "SELECT data_type AS t, is_nullable AS n, column_default AS d FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'bu_assignments'",
      )
      .first<{ t: string; n: string; d: string | null }>();
    expect(column?.t).toBe('longtext');
    expect(column?.n).toBe('NO');
    expect(column?.d).toBe("''");
  });

  test('users.shared_account ada, bertipe tinyint, tidak null, bawaan 0', async () => {
    const column = await db
      .prepare(
        "SELECT data_type AS t, is_nullable AS n, column_default AS d FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'shared_account'",
      )
      .first<{ t: string; n: string; d: string | null }>();
    expect(column?.t).toBe('tinyint');
    expect(column?.n).toBe('NO');
    expect(column?.d).toBe('0');
  });

  test('guide_progress: kunci utama (recipient, guide_id), tanpa kunci asing', async () => {
    expect(await tableNames(db)).toContain('guide_progress');
    const pk = await db
      .prepare(
        "SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index) AS c FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'guide_progress' AND index_name = 'PRIMARY'",
      )
      .first<{ c: string }>();
    expect(pk?.c).toBe('recipient,guide_id');
    const fks = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM information_schema.table_constraints WHERE table_schema = DATABASE() AND table_name = 'guide_progress' AND constraint_type = 'FOREIGN KEY'",
      )
      .first<{ n: number }>();
    expect(Number(fks?.n)).toBe(0);
  });

  test('id MySQL dihapus: tanpa kolom external_id di brands/items', async () => {
    const columns = await db
      .prepare(
        "SELECT table_name AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'external_id'",
      )
      .all<{ t: string }>();
    expect(columns.results).toEqual([]);
  });

  test('revisi sinkron dihapus: tanpa kolom sync_rev di brands/items dan tanpa tabel sync_state', async () => {
    const columns = await db
      .prepare(
        "SELECT table_name AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'sync_rev'",
      )
      .all<{ t: string }>();
    expect(columns.results).toEqual([]);
    expect(await tableNames(db)).not.toContain('sync_state');
  });

  test('semua tabel memakai InnoDB dan utf8mb4_nopad_bin', async () => {
    const res = await db
      .prepare(
        "SELECT table_name AS t, engine AS e, table_collation AS c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'",
      )
      .all<{ t: string; e: string; c: string }>();
    for (const r of res.results) {
      expect([r.t, r.e, r.c]).toEqual([r.t, 'InnoDB', 'utf8mb4_nopad_bin']);
    }
  });

  test('nama indeks yang dirujuk kode (peta konflik, RETRYABLE_UNIQUE_KEYS) ada di skema sebagai indeks unik', async () => {
    // Galat duplikat MariaDB hanya membawa NAMA INDEKS; kode memetakannya ke CONFLICT lewat nama itu. Nama yang berubah atau
    // dibuang oleh migrasi membuat duplikat jatuh ke pesan umum "Data sudah ada" tanpa ada tes lain yang gagal. Dihitung
    // di DB sendiri: sebelum dan sesudah `ensureSerialUniqueIndex` (yang membuat `serials_serial_live` dan membuang
    // `serials_bu_serial`) dan `ensureSerialNumbersIndex` (yang membuat `serial_numbers_live`), karena kode memakai nama-nama itu.
    const own = await freshDb();
    try {
      await applyMigrations(own);
      const uniqueNames = async () => {
        const res = await own
          .prepare(
            'SELECT DISTINCT index_name AS name FROM information_schema.statistics WHERE table_schema = DATABASE() AND non_unique = 0',
          )
          .all<{ name: string }>();
        return res.results.map((r) => r.name);
      };
      const unique = new Set(await uniqueNames());
      await ensureSerialUniqueIndex({ DB: own } as Env);
      await ensureSerialNumbersIndex(own);
      for (const name of await uniqueNames()) unique.add(name);
      const refs = await referencedIndexNames();
      expect(refs.length).toBeGreaterThan(20);
      const unknown = unknownIndexReferences(refs, unique);
      if (unknown.length > 0) {
        failGuard(
          `Kode merujuk nama indeks unik yang tidak ada di skema:\n${unknown.map((ref) => `  - ${ref.name} (${ref.where})`).join('\n')}`,
          'samakan kunci peta konflik dengan nama indeks unik yang sebenarnya (indeks soft delete berakhiran `_live`; nama dasar tanpa `_live` juga diterima), ' +
            'atau hapus entri yang indeksnya memang sudah dibuang. Bila yang terdeteksi bukan nama indeks (objek biasa berbentuk `nama: { field: ..., message: ... }`), ' +
            'tulis properti lain lebih dulu agar tidak terbaca sebagai entri peta konflik.',
        );
      }
    } finally {
      await own.close();
    }
  }, 120_000);

  test('kunci utama tabel yang bergantung pada upsert dan rujukan komposit', async () => {
    // Daftar PARSIAL (tidak bertambah di tiap migrasi): kolom dan urutan kunci utama yang dipakai `INSERT ... ON DUPLICATE
    // KEY UPDATE` dan rujukan komposit di kode. Perubahan kunci utama (DROP PRIMARY KEY) wajib berpenanda `-- qc:contract`.
    const pk = await db
      .prepare(
        "SELECT table_name AS t, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS c FROM information_schema.statistics WHERE table_schema = DATABASE() AND index_name = 'PRIMARY' GROUP BY table_name ORDER BY table_name",
      )
      .all<{ t: string; c: string }>();
    const pks = Object.fromEntries(pk.results.map((r) => [r.t, r.c]));
    expect(pks.item_alias_keys).toBe('key');
    expect(pks.job_blobs).toBe('job_id,name');
    expect(pks.audit_log).toBe('id');
    expect(pks.handover_comments).toBe('id');
    expect(pks.counters).toBe('key');
    expect(pks.item_business_units).toBe('item_id,bu_id');
    expect(pks.serial_business_units).toBe('serial_id,bu_id');
    expect(pks.brand_default_business_units).toBe('brand_id,bu_id');
    expect(pks.business_units).toBe('id');
    expect(pks.sticker_business_units).toBe('sticker_id,bu_id');
    expect(pks.sticker_guide_images).toBe('id');
    expect(pks.sticker_stock).toBe('sticker_id,location_id');
    expect(pks.sticker_stock_entries).toBe('id');
    expect(pks.settings).toBe('key');
    expect(pks.notifications).toBe('id');
    expect(pks.notification_pending).toBe('handover_id,actor_email');
    expect(pks.notification_pending_items).toBe('handover_id,actor_email,item_key');
    expect(pks.push_subscriptions).toBe('endpoint_hash,recipient');
    expect(pks.notification_prefs).toBe('recipient');
    expect(pks.guide_progress).toBe('recipient,guide_id');
    expect(pks.cl_blobs).toBe('sha256');
    expect(pks.cl_bundle_files).toBe('bundle_id,path');
    expect(pks.cl_upload_chunks).toBe('upload_id,idx');
  });

  const UNIQUE_KEY_CASES: { table: string; insert: string; label: string }[] = [
    {
      table: 'brands',
      insert: 'INSERT INTO brands (id, `key`) VALUES (?, ?)',
      label: 'brands.key',
    },
    {
      table: 'customers',
      insert: 'INSERT INTO customers (id, `key`) VALUES (?, ?)',
      label: 'customers.key',
    },
    { table: 'items', insert: 'INSERT INTO items (id, `key`) VALUES (?, ?)', label: 'items.key' },
    {
      table: 'item_alias_keys',
      insert: 'INSERT INTO item_alias_keys (item_id, `key`) VALUES (?, ?)',
      label: 'item_alias_keys.key',
    },
    {
      table: 'handovers',
      insert: 'INSERT INTO handovers (id, number) VALUES (?, ?)',
      label: 'handovers.number',
    },
    { table: 'users', insert: 'INSERT INTO users (id, email) VALUES (?, ?)', label: 'users.email' },
  ];

  for (const c of UNIQUE_KEY_CASES) {
    test(`${c.label}: perbandingan byte persis (sony, "sony ", Sony, soné hidup berdampingan)`, async () => {
      const values = ['sony', 'sony ', 'Sony', 'soné'];
      for (const [i, v] of values.entries()) {
        await db.prepare(c.insert).bind(`${c.table}-${i}`, v).run();
      }
      const n = await db.prepare(`SELECT COUNT(*) AS n FROM ${c.table}`).first<{ n: number }>();
      expect(Number(n?.n)).toBe(4);
      const err = await db
        .prepare(c.insert)
        .bind(`${c.table}-dup`, 'sony')
        .run()
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DbError);
      expect((err as DbError).kind).toBe('duplicate');
    });
  }

  test('roles.name dan locations: keunikan lower/trim seperti indeks ekspresi SQLite', async () => {
    await db.prepare('INSERT INTO roles (id, name) VALUES (?, ?)').bind('r1', 'Admin').run();
    const dup = await db
      .prepare('INSERT INTO roles (id, name) VALUES (?, ?)')
      .bind('r2', ' ADMIN ')
      .run()
      .catch((e: unknown) => e);
    expect((dup as DbError).kind).toBe('duplicate');
    expect((dup as DbError).key).toBe('roles_name_unique_live'); // indeks lama dibuang migrasi contract 0030

    await db
      .prepare('INSERT INTO locations (id, code, name) VALUES (?, ?, ?)')
      .bind('l1', 'JKT', 'Jakarta')
      .run();
    const dupCode = await db
      .prepare('INSERT INTO locations (id, code, name) VALUES (?, ?, ?)')
      .bind('l2', 'JKT', 'Lain')
      .run()
      .catch((e: unknown) => e);
    expect((dupCode as DbError).key).toBe('locations_code_unique_live'); // indeks lama dibuang migrasi contract 0030
    const dupName = await db
      .prepare('INSERT INTO locations (id, code, name) VALUES (?, ?, ?)')
      .bind('l3', 'BDG', 'JAKARTA')
      .run()
      .catch((e: unknown) => e);
    expect((dupName as DbError).key).toBe('locations_name_unique_live'); // indeks lama dibuang migrasi contract 0030
  });

  test('perbedaan terdokumentasi dari SQLite: LOWER Unicode (É dan é bentrok pada roles.name)', async () => {
    await db.prepare('INSERT INTO roles (id, name) VALUES (?, ?)').bind('r-e1', 'Équipe').run();
    const dup = await db
      .prepare('INSERT INTO roles (id, name) VALUES (?, ?)')
      .bind('r-e2', 'équipe')
      .run()
      .catch((e: unknown) => e);
    expect((dup as DbError).kind).toBe('duplicate');
  });

  test('emoji utuh di handover_comments.quote dan handovers.note', async () => {
    await db
      .prepare('INSERT INTO handovers (id, number, note) VALUES (?, ?, ?)')
      .bind('h-emoji', 'ST-20261105-001', 'catatan 😀 selesai')
      .run();
    const ins = await db
      .prepare('INSERT INTO handover_comments (id, handover_id, quote, body) VALUES (?, ?, ?, ?)')
      .bind('c-emoji', 'h-emoji', 'kutipan 😀', 'isi')
      .run();
    expect(ins.meta.lastRowId).toBeGreaterThan(0);
    const h = await db
      .prepare('SELECT note FROM handovers WHERE id = ?')
      .bind('h-emoji')
      .first<{ note: string }>();
    expect(h?.note).toBe('catatan 😀 selesai');
    const c = await db
      .prepare('SELECT quote FROM handover_comments WHERE handover_id = ?')
      .bind('h-emoji')
      .first<{ quote: string }>();
    expect(c?.quote).toBe('kutipan 😀');
  });

  test('audit_log.id dan handover_comments.seq naik otomatis (urutan)', async () => {
    const a = await db
      .prepare('INSERT INTO audit_log (ts, actor) VALUES (?, ?)')
      .bind('2026-11-05T00:00:00Z', 'x')
      .run();
    const b = await db
      .prepare('INSERT INTO audit_log (ts, actor) VALUES (?, ?)')
      .bind('2026-11-05T00:00:00Z', 'y')
      .run();
    expect(b.meta.lastRowId).toBeGreaterThan(a.meta.lastRowId);
    await db
      .prepare('INSERT INTO handovers (id, number) VALUES (?, ?)')
      .bind('h-seq', 'ST-SEQ-1')
      .run();
    for (const id of ['c-seq-1', 'c-seq-2', 'c-seq-0']) {
      await db
        .prepare('INSERT INTO handover_comments (id, handover_id, body) VALUES (?, ?, ?)')
        .bind(id, 'h-seq', id)
        .run();
    }
    const rows = await db
      .prepare('SELECT id FROM handover_comments WHERE handover_id = ? ORDER BY seq')
      .bind('h-seq')
      .all<{ id: string }>();
    expect(rows.results.map((r) => r.id)).toEqual(['c-seq-1', 'c-seq-2', 'c-seq-0']);
  });

  test('CHECK status ditolak dan FK komentar ke handovers ditegakkan', async () => {
    const bad = await db
      .prepare('INSERT INTO handovers (id, number, status) VALUES (?, ?, ?)')
      .bind('h-bad', 'ST-X-1', 'weird')
      .run()
      .catch((e: unknown) => e);
    expect(bad).toBeInstanceOf(DbError);
    const orphan = await db
      .prepare('INSERT INTO handover_comments (id, handover_id, body) VALUES (?, ?, ?)')
      .bind('c-orphan', 'tidak-ada', 'x')
      .run()
      .catch((e: unknown) => e);
    expect(orphan).toBeInstanceOf(DbError);
  });

  test('nilai bawaan: items.is_country_lock false, brands.item_count 0, handovers.board_status new', async () => {
    await db
      .prepare('INSERT INTO brands (id, `key`) VALUES (?, ?)')
      .bind('b-def', 'default-brand')
      .run();
    await db
      .prepare('INSERT INTO handovers (id, number) VALUES (?, ?)')
      .bind('h-def', 'ST-DEF-1')
      .run();
    await db
      .prepare('INSERT INTO items (id, `key`) VALUES (?, ?)')
      .bind('i-def', 'default-item')
      .run();
    const b = await db
      .prepare('SELECT item_count FROM brands WHERE id = ?')
      .bind('b-def')
      .first<{ item_count: number }>();
    expect(Number(b?.item_count)).toBe(0);
    const h = await db
      .prepare('SELECT board_status, status, checks FROM handovers WHERE id = ?')
      .bind('h-def')
      .first<{ board_status: string; status: string; checks: string }>();
    expect(h).toEqual({ board_status: 'new', status: 'open', checks: '[]' });
    const i = await db
      .prepare('SELECT is_country_lock FROM items WHERE id = ?')
      .bind('i-def')
      .first<{
        is_country_lock: string;
      }>();
    expect(i?.is_country_lock).toBe('false');
  });
});
