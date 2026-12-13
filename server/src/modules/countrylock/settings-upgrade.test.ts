import { beforeEach, describe, expect, test } from 'bun:test';
import {
  seedRawSettingsFile,
  settingsV1Json,
  settingsV2Json,
} from '@server-test/countrylock-settings';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { parseSettingsFile } from '@shared/countrylock-bundle';
import { clFileHistory, getClFile, listClFiles } from './files-service';
import { upgradeCountryLockSettings } from './settings-upgrade';

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-28T00:00:00.000Z'));
});

async function settingsFile() {
  const file = (await listClFiles(env)).find((entry) => entry.path === 'settings.json');
  if (file === undefined) throw new Error('settings.json tidak ada');
  return { file, detail: await getClFile(env, { id: file.id }) };
}

describe('upgradeCountryLockSettings', () => {
  test('skema 1 + Merk mikrotik dan ubiquiti hidup: jadi skema 2 dengan dua profil, revisi baru oleh system, lalu idempoten', async () => {
    await seedBrand(env, 'Mikrotik');
    await seedBrand(env, 'Ubiquiti');
    await seedRawSettingsFile(env, settingsV1Json({ routerPassword: 'sandi-router' }));

    expect(await upgradeCountryLockSettings(env)).toBe('upgraded');

    const { file, detail } = await settingsFile();
    expect(file.headRev).toBe(2);
    expect(file.updatedBy).toBe('system');
    const parsed = parseSettingsFile(detail.text ?? '');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.settings.router.password).toBe('sandi-router');
    expect(parsed.settings.profiles.map((profile) => [profile.brandId, profile.driver])).toEqual([
      [brandIdOf('Mikrotik'), 'mikrotik'],
      [brandIdOf('Ubiquiti'), 'ubiquiti'],
    ]);
    // Nilai profil disalin dari skema 1 (label dibuang).
    expect(parsed.settings.profiles[0]).toMatchObject({
      username: 'admin',
      web: 'http://{ip}',
      modes: { single: { ip: '192.168.1.20', ipServer: '10.0.0.1' } },
    });
    const history = await clFileHistory(env, { id: file.id });
    expect(history.map((row) => [row.seq, row.author, row.message])).toEqual([
      [2, 'system', 'Pengaturan diubah ke skema 2'],
      [1, 'admin@gmail.com', 'Fase 1'],
    ]);

    expect(await upgradeCountryLockSettings(env)).toBe('none');
    expect((await settingsFile()).file.headRev).toBe(2);
  });

  test('hanya satu Merk terpetakan: satu profil; driver lain dilewati', async () => {
    await seedBrand(env, 'Ubiquiti');
    await seedRawSettingsFile(env, settingsV1Json());
    expect(await upgradeCountryLockSettings(env)).toBe('upgraded');
    const parsed = parseSettingsFile((await settingsFile()).detail.text ?? '');
    expect(parsed.ok && parsed.settings.profiles.map((profile) => profile.driver)).toEqual([
      'ubiquiti',
    ]);
  });

  test('Merk terhapus tidak dipetakan; tanpa Merk sama sekali = skipped dan draf tak berubah', async () => {
    await seedBrand(env, 'Mikrotik');
    await env.DB.prepare("UPDATE brands SET deleted_at = '2026-11-28T00:00:00.000Z'").run();
    await seedRawSettingsFile(env, settingsV1Json());
    expect(await upgradeCountryLockSettings(env)).toBe('skipped');
    const { file, detail } = await settingsFile();
    expect(file.headRev).toBe(1);
    expect(detail.text).toBe(settingsV1Json());
  });

  test('draf tanpa settings.json atau sudah skema 2 = none', async () => {
    expect(await upgradeCountryLockSettings(env)).toBe('none');
    await seedBrand(env, 'Mikrotik');
    await seedRawSettingsFile(env, settingsV2Json([{ brandId: brandIdOf('Mikrotik') }]));
    expect(await upgradeCountryLockSettings(env)).toBe('none');
    expect((await settingsFile()).file.headRev).toBe(1);
  });

  test('isi settings.json bukan JSON = none; skema 1 cacat (tak terbaca) = skipped; keduanya tanpa melempar dan tanpa revisi baru', async () => {
    await seedBrand(env, 'Mikrotik');
    await seedRawSettingsFile(env, '{rusak');
    expect(await upgradeCountryLockSettings(env)).toBe('none');
    await env.DB.prepare('DELETE FROM cl_revisions').run();
    await env.DB.prepare('DELETE FROM cl_files').run();
    await seedRawSettingsFile(env, JSON.stringify({ schema: 1, router: {} }));
    expect(await upgradeCountryLockSettings(env)).toBe('skipped');
    expect((await settingsFile()).file.headRev).toBe(1);
  });
});
