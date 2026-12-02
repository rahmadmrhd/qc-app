import { beforeEach, describe, expect, test } from 'bun:test';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { backfillFirmwareBrands } from './brand-backfill';

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
});

async function insertFirmware(id: string, brand: string, code: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO cl_firmwares (id, brand, code, label, script_path, sort, removed_at, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, 0, '', '2026-11-28T00:00:00.000Z', '2026-11-28T00:00:00.000Z')",
  )
    .bind(id, brand, code, code)
    .run();
}

async function brandOfFirmware(id: string): Promise<string | undefined> {
  const row = await env.DB.prepare('SELECT brand FROM cl_firmwares WHERE id = ?')
    .bind(id)
    .first<{ brand: string }>();
  return row?.brand;
}

describe('backfillFirmwareBrands', () => {
  test("mengisi nilai 'mikrotik' dan 'ubiquiti' menjadi id Merk hidup dan idempoten", async () => {
    await seedBrand(env, 'Mikrotik');
    await seedBrand(env, 'Ubiquiti');
    await insertFirmware('f1', 'mikrotik', 'AC');
    await insertFirmware('f2', 'ubiquiti', 'XM');
    await insertFirmware('f3', brandIdOf('Mikrotik'), 'AX');
    expect(await backfillFirmwareBrands(env.DB)).toBe(2);
    expect(await brandOfFirmware('f1')).toBe(brandIdOf('Mikrotik'));
    expect(await brandOfFirmware('f2')).toBe(brandIdOf('Ubiquiti'));
    expect(await brandOfFirmware('f3')).toBe(brandIdOf('Mikrotik'));
    expect(await backfillFirmwareBrands(env.DB)).toBe(0);
  });

  test('Merk terhapus-lunak tidak dipilih; Merk tidak ada = baris tetap', async () => {
    await seedBrand(env, 'Mikrotik');
    await env.DB.prepare("UPDATE brands SET deleted_at = '2026-11-28T00:00:00.000Z' WHERE id = ?")
      .bind(brandIdOf('Mikrotik'))
      .run();
    await insertFirmware('f1', 'mikrotik', 'AC');
    await insertFirmware('f2', 'ubiquiti', 'XM');
    expect(await backfillFirmwareBrands(env.DB)).toBe(0);
    expect(await brandOfFirmware('f1')).toBe('mikrotik');
    expect(await brandOfFirmware('f2')).toBe('ubiquiti');
  });

  test('Merk terhapus-lunak berkunci sama dilewati; yang hidup dipilih', async () => {
    await env.DB.prepare(
      "INSERT INTO brands (id, name, `key`, status, created_at, updated_at, updated_by, deleted_at) VALUES ('b-lama', 'Mikrotik', 'mikrotik', 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 'seed', '2026-02-01T00:00:00.000Z'), ('b-baru', 'Mikrotik', 'mikrotik', 'active', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z', 'seed', '')",
    ).run();
    await insertFirmware('f1', 'mikrotik', 'AC');
    expect(await backfillFirmwareBrands(env.DB)).toBe(1);
    expect(await brandOfFirmware('f1')).toBe('b-baru');
  });

  test('firmware yang sudah dihapus-lunak ikut diisi ulang (kodenya dapat dipulihkan konsisten)', async () => {
    await seedBrand(env, 'Ubiquiti');
    await env.DB.prepare(
      "INSERT INTO cl_firmwares (id, brand, code, label, script_path, sort, removed_at, created_at, updated_at) VALUES ('fx', 'ubiquiti', 'OLD', 'Old', NULL, 0, '2026-11-01T00:00:00.000Z', '', '')",
    ).run();
    expect(await backfillFirmwareBrands(env.DB)).toBe(1);
    expect(await brandOfFirmware('fx')).toBe(brandIdOf('Ubiquiti'));
  });
});
