// Tes migrasi form QC kustom: tabel, indeks unik, dan kolom items.qc_form_id (butuh `bun run db:tunnel`).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createDb, type Db } from '@server/core/db';
import { applyMigrations, loadMigrations } from '@server/core/migrate';
import { newTestSchemaName, testDbUrl } from '@server-test/db-env';

const URL_NO_DB = testDbUrl();
const MIGRATION = '20261218090000_qc_form.sql';
let admin: Db;
let db: Db;
let name = '';

beforeAll(async () => {
  admin = createDb({ url: URL_NO_DB, connectionLimit: 2 });
  name = newTestSchemaName();
  await admin.exec(`CREATE DATABASE \`${name}\``);
  db = createDb({ url: URL_NO_DB, database: name, connectionLimit: 3 });
  await applyMigrations(db, await loadMigrations());
}, 120_000);

afterAll(async () => {
  await db?.close();
  if (name) await admin.exec(`DROP DATABASE IF EXISTS \`${name}\``);
  await admin?.close();
});

async function names(sql: string): Promise<string[]> {
  const rows = await db.prepare(sql).all<{ n: string }>();
  return rows.results.map((r) => r.n).sort();
}

describe('migrasi form QC', () => {
  test('migrasi terdaftar', async () => {
    expect((await loadMigrations()).some((m) => m.name === MIGRATION)).toBe(true);
  });

  test('tiga tabel baru ada', async () => {
    expect(
      await names(
        "SELECT table_name AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('qc_forms', 'qc_form_versions', 'serial_qc_results')",
      ),
    ).toEqual(['qc_form_versions', 'qc_forms', 'serial_qc_results']);
  });

  test('indeks unik dan kolom items.qc_form_id ada', async () => {
    const unique = await names(
      "SELECT DISTINCT index_name AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND non_unique = 0 AND index_name IN ('qc_forms_name_live', 'serial_qc_results_token', 'qc_form_versions_form_version')",
    );
    expect(unique).toEqual([
      'qc_form_versions_form_version',
      'qc_forms_name_live',
      'serial_qc_results_token',
    ]);
    expect(
      await names(
        "SELECT column_name AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'items' AND column_name = 'qc_form_id'",
      ),
    ).toEqual(['qc_form_id']);
    expect(
      await names(
        "SELECT DISTINCT index_name AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND index_name = 'items_qc_form'",
      ),
    ).toEqual(['items_qc_form']);
  });

  test('menjalankan migrasi dua kali tidak gagal', async () => {
    const m = (await loadMigrations()).find((x) => x.name === MIGRATION);
    expect(m).toBeDefined();
    await db.exec(m?.sql ?? '');
  });
});
