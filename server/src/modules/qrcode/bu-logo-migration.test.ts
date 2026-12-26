import { beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { loadMigrations } from '@server/core/migrate';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

// Migrasi `20261226090000_bu_logo_dari_pustaka.sql`: logo BU diisi dari pustaka logo QR dengan berkas yang sama.

setDefaultTimeout(60_000);

let env: TestEnv;

const run = (sql: string, ...binds: unknown[]) =>
  env.DB.prepare(sql)
    .bind(...binds)
    .run();

beforeEach(async () => {
  env = await createTestEnv();
});

async function seed(
  id: string,
  options: { buLogo?: string; presetLogo?: string; deleted?: string },
) {
  await run(
    "INSERT INTO business_units (id, code, name, status, logo_file_id, deleted_at) VALUES (?, ?, ?, 'active', ?, ?)",
    id,
    id,
    id,
    options.buLogo ?? '',
    options.deleted ?? '',
  );
  await run(
    'INSERT INTO qr_presets (id, name, bu_id, default_logo_id) VALUES (?, ?, ?, ?)',
    `p-${id}`,
    id,
    id,
    options.presetLogo ?? '',
  );
}

const design = (id: string, preset: string, logo: string) =>
  run(
    'INSERT INTO qr_designs (id, title, preset_id, logo_file_id) VALUES (?, ?, ?, ?)',
    id,
    id,
    preset,
    logo,
  );

test('mengisi hanya BU hidup tanpa logo: dari satu logo yang dipakai semua konfigurasinya, atau dari preset tanpa konfigurasi', async () => {
  for (const [id, status] of [
    ['l1', 'active'],
    ['l2', 'active'],
    ['l-mati', 'pending_delete'],
  ] as const) {
    await run(
      "INSERT INTO files (id, drive_id, mime, owner_type, owner_id, status) VALUES (?, ?, 'image/png', 'qrlogo', 'shared', ?)",
      id,
      `drive-${id}`,
      status,
    );
  }
  await seed('preset', { presetLogo: 'l1' });
  await seed('punya', { presetLogo: 'l1', buLogo: 'l2' });
  await seed('terhapus', { presetLogo: 'l1', deleted: '2026-12-01T00:00:00.000Z' });
  await seed('mati', { presetLogo: 'l-mati' });
  await seed('seragam', {});
  await design('d1', 'p-seragam', 'l2');
  await design('d2', 'p-seragam', 'l2');
  await seed('beda-preset', { presetLogo: 'l1' });
  await design('d6', 'p-beda-preset', 'l2');
  await seed('sebagian', { presetLogo: 'l1' });
  await design('d3', 'p-sebagian', '');
  await design('d7', 'p-sebagian', 'l1');
  await seed('campur', {});
  await design('d4', 'p-campur', 'l1');
  await design('d5', 'p-campur', 'l2');

  const migration = (await loadMigrations()).find(
    (entry) => entry.name === '20261226090000_bu_logo_dari_pustaka.sql',
  );
  await env.DB.exec(migration?.sql ?? '');

  const rows = await env.DB.prepare('SELECT id, logo_file_id FROM business_units').all<{
    id: string;
    logo_file_id: string;
  }>();
  const logos = Object.fromEntries(rows.results.map((row) => [row.id, row.logo_file_id]));
  expect(logos).toMatchObject({
    preset: 'l1',
    punya: 'l2',
    terhapus: '',
    mati: '',
    seragam: 'l2',
    campur: '',
    // Logo yang benar-benar dipakai konfigurasi menang atas logo awal preset.
    'beda-preset': 'l2',
    // Konfigurasi tanpa logo tidak boleh mendadak berlogo saat disimpan.
    sebagian: '',
  });
});
