// Migrasi 0027 (soft delete, tahap expand): kolom deleted_at/deleted_by dan indeks unik `_live`; indeks lama dibuang oleh
// migrasi contract 0030 (soft-delete-contract.test.ts).
import { expect, test } from 'bun:test';
import { DbError } from '@server/core/db';
import { createTestEnv } from '@server-test/test-env';
import { SOFT_DELETE_TABLES } from './soft-delete';
import { CHILD_PARENTS } from './soft-delete-scan';

interface ColumnRow {
  Type: string;
  Null: string;
  Default: string | null;
}
interface IndexRow {
  Key_name: string;
  Non_unique: number | string;
  Seq_in_index: number | string;
  Column_name: string;
}

test('tiap tabel model punya deleted_at VARCHAR(30) NOT NULL DEFAULT "" dan deleted_by', async () => {
  const env = await createTestEnv();
  for (const table of SOFT_DELETE_TABLES) {
    const at = await env.DB.prepare(
      `SHOW COLUMNS FROM ${table} LIKE 'deleted_at'`,
    ).first<ColumnRow>();
    expect(at, table).not.toBeNull();
    expect(String(at?.Type).toLowerCase(), table).toBe('varchar(30)');
    expect(at?.Null, table).toBe('NO');
    expect(at?.Default, table).toBe('');
    const by = await env.DB.prepare(
      `SHOW COLUMNS FROM ${table} LIKE 'deleted_by'`,
    ).first<ColumnRow>();
    expect(by, table).not.toBeNull();
    expect(String(by?.Type).toLowerCase(), table).toBe('varchar(254)');
  }
});

test('sticker_guide_images tidak ber-soft-delete', async () => {
  const env = await createTestEnv();
  const row = await env.DB.prepare(
    "SHOW COLUMNS FROM sticker_guide_images LIKE 'deleted_at'",
  ).first();
  expect(row).toBeNull();
});

/**
 * Indeks unik pada tabel soft delete yang SENGAJA tidak menyertakan `deleted_at` (keunikan berlaku juga atas record
 * terhapus). Daftar pendek dan berisi keputusan: unik baru pada tabel model WAJIB `_live` (kunci + `deleted_at`) kecuali
 * ditambahkan di sini dengan alasan (soft delete §4 dan §5).
 */
const NON_LIVE_UNIQUE: Record<string, string> = {
  users_email: 'email pengguna terhapus tak dipakai akun baru; pulihkan akun lama (keputusan 10)',
  postel_numbers_seq: 'urutan nomor (postel_id, seq) tak dipakai ulang, juga oleh nomor terhapus',
  serials_bu_serial:
    'penjaga lama per BU; hanya ada bila data lama masih punya serial ganda lintas BU',
  serials_client_id: 'kunci idempoten simpan ulang (client_id) berlaku juga atas serial terhapus',
  handovers_client_id: 'kunci idempoten simpan ulang (client_id) berlaku juga atas task terhapus',
  serial_qc_results_token:
    'token tautan publik hasil form QC harus unik di seluruh sistem, juga atas hasil terhapus',
};

/**
 * Indeks pencarian BIASA (tidak unik) yang namanya kebetulan berakhiran `_live`, jadi bukan penjaga keunikan. Hanya
 * berlaku selama indeksnya tidak unik; indeks `_live` lain yang lupa dibuat UNIK tetap ditolak.
 */
const NON_UNIQUE_LIVE: Record<string, string> = {
  handovers_board_live: 'indeks kinerja papan Serah Terima (migrasi 0032)',
};

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

test('indeks unik pada tabel soft delete: berakhiran _live ber-kolom akhir deleted_at, selain itu terdaftar di NON_LIVE_UNIQUE', async () => {
  const env = await createTestEnv();
  const rows = (
    await env.DB.prepare(
      `SELECT table_name AS t, index_name AS name, non_unique AS nu, seq_in_index AS seq, column_name AS col FROM information_schema.statistics WHERE table_schema = DATABASE() AND index_name <> 'PRIMARY' AND table_name IN (${placeholders(SOFT_DELETE_TABLES.length)}) ORDER BY table_name, index_name, seq_in_index`,
    )
      .bind(...SOFT_DELETE_TABLES)
      .all<{ t: string; name: string; nu: number | string; seq: number | string; col: string }>()
  ).results;
  const byIndex = new Map<string, { table: string; unique: boolean; columns: string[] }>();
  for (const row of rows) {
    const entry = byIndex.get(row.name) ?? {
      table: row.t,
      unique: Number(row.nu) === 0,
      columns: [],
    };
    entry.columns.push(row.col);
    byIndex.set(row.name, entry);
  }
  const problems: string[] = [];
  let liveCount = 0;
  for (const [name, index] of byIndex) {
    if (name in NON_UNIQUE_LIVE && !index.unique) continue;
    if (name.endsWith('_live')) {
      liveCount += 1;
      if (!index.unique) problems.push(`${index.table}.${name}: indeks _live harus UNIK`);
      if (index.columns[index.columns.length - 1] !== 'deleted_at') {
        problems.push(`${index.table}.${name}: kolom TERAKHIR indeks _live harus deleted_at`);
      }
    } else if (index.unique && !(name in NON_LIVE_UNIQUE)) {
      problems.push(
        `${index.table}.${name}: indeks unik pada tabel soft delete tanpa akhiran _live dan tidak terdaftar di NON_LIVE_UNIQUE`,
      );
    }
  }
  expect(liveCount).toBeGreaterThan(0);
  if (problems.length > 0) {
    throw new Error(
      `Indeks unik tabel soft delete tidak sesuai aturan:\n${problems.map((line) => `  - ${line}`).join('\n')}\n` +
        'Cara memperbaiki: untuk keunikan kunci pada tabel model, buat indeks `<nama>_live` berkolom (kunci..., deleted_at) agar record terhapus tidak menahan kunci (dan petakan namanya di peta konflik modul); ' +
        'bila keunikan memang harus berlaku juga atas record terhapus, daftarkan nama indeksnya di NON_LIVE_UNIQUE (soft-delete-migration.test.ts) beserta alasannya; ' +
        'indeks yang tidak unik jangan diberi akhiran `_live`.\n' +
        'Rincian: docs/dev/guards.md#soft-delete',
    );
  }
});

test('users_email tetap unik penuh tanpa padanan _live', async () => {
  const env = await createTestEnv();
  const live = await env.DB.prepare(
    "SHOW INDEX FROM users WHERE Key_name = 'users_email_live'",
  ).all();
  expect(live.results).toHaveLength(0);
  const full = (
    await env.DB.prepare("SHOW INDEX FROM users WHERE Key_name = 'users_email'").all<IndexRow>()
  ).results;
  expect(full).toHaveLength(1);
  expect(Number(full[0]?.Non_unique)).toBe(0);
  expect(full[0]?.Column_name).toBe('email');
});

test('contract (0030): indeks lama brands_key sudah dibuang; kunci sama dengan deleted_at berbeda boleh berdampingan', async () => {
  const env = await createTestEnv();
  const insert = (id: string, deletedAt: string) =>
    env.DB.prepare(
      "INSERT INTO brands (id, name, `key`, status, created_at, updated_at, updated_by, deleted_at) VALUES (?, 'M', 'm', 'active', 't', 't', 'u', ?)",
    )
      .bind(id, deletedAt)
      .run();
  await insert('b1', '2026-01-01T00:00:00.000Z');
  await insert('b2', '');
  // Hanya dua baris hidup berkunci sama yang ditolak (rincian lengkap per indeks: soft-delete-contract.test.ts).
  let error: unknown;
  try {
    await insert('b3', '');
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(DbError);
  expect((error as DbError).kind).toBe('duplicate');
});

// Penjaga DUA ARAH: daftar tabel di kode (`SOFT_DELETE_TABLES`, `CHILD_PARENTS`) harus sama dengan skema. Tanpa ini,
// tabel baru ber-`deleted_at` atau anak FK baru dari model soft delete tak ikut dipindai `soft-delete-guard.test.ts`
// dan pembaca yang membocorkan record terhapus lolos diam-diam.
test('tabel ber-kolom deleted_at di skema = SOFT_DELETE_TABLES (tidak ada yang tertinggal atau berlebih)', async () => {
  const env = await createTestEnv();
  const rows = (
    await env.DB.prepare(
      "SELECT table_name AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'deleted_at'",
    ).all<{ name: string }>()
  ).results;
  expect(rows.map((row) => row.name).sort()).toEqual([...SOFT_DELETE_TABLES].sort());
});

test('tabel anak (kunci asing) dari model soft delete terdaftar di CHILD_PARENTS; tiap tabel CHILD_PARENTS ada di skema', async () => {
  const env = await createTestEnv();
  const soft = new Set<string>(SOFT_DELETE_TABLES);
  const fkRows = (
    await env.DB.prepare(
      'SELECT table_name AS child, referenced_table_name AS parent FROM information_schema.referential_constraints WHERE constraint_schema = DATABASE()',
    ).all<{ child: string; parent: string }>()
  ).results;
  const orphanChildren = fkRows
    .filter((row) => soft.has(row.parent) && !soft.has(row.child) && !(row.child in CHILD_PARENTS))
    .map((row) => `${row.child} -> ${row.parent}`);
  expect(orphanChildren).toEqual([]);
  const tables = (
    await env.DB.prepare(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()',
    ).all<{ name: string }>()
  ).results.map((row) => row.name);
  expect(Object.keys(CHILD_PARENTS).filter((name) => !tables.includes(name))).toEqual([]);
});
