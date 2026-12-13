import { beforeEach, describe, expect, test } from 'bun:test';
import { loadUserContext, type UserContext } from '@server/modules/access/context';
import { removeBrand } from '@server/modules/brand/service';
import { settingsV2Json } from '@server-test/countrylock-settings';
import { seedBrand } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { saveClFile } from './files-service';
import { saveClFirmware, validateSaveClFirmware } from './firmware-service';
import { importCountryLock } from './import-service';
import { validateSaveClFile } from './validate';

// Balapan hapus Merk melawan penulis firmware/profil: tepat satu pemenang, tak pernah ada firmware atau profil hidup
// milik Merk yang terhapus. Permintaan nyata dijalankan serentak (`Promise.all`); tiap putaran memakai Merk baru.

let env: TestEnv;
let admin: UserContext;
const ACTOR = { email: 'admin@gmail.com' };
const ROUNDS = 6;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-28T00:00:00.000Z'));
  const ctx = await loadUserContext(env, 'admin@gmail.com');
  if (!ctx) throw new Error('admin tidak ada');
  admin = ctx;
});

type Outcome = { ok: true } | { ok: false; code?: string; stale?: boolean };

const settle = (promise: Promise<unknown>): Promise<Outcome> =>
  promise.then(
    (): Outcome => ({ ok: true }),
    (error: { code?: string; stale?: boolean }): Outcome => {
      const outcome: Outcome = { ok: false };
      if (error.code !== undefined) outcome.code = error.code;
      if (error.stale !== undefined) outcome.stale = error.stale;
      return outcome;
    },
  );

const brandDeleted = async (id: string): Promise<boolean> =>
  (
    await env.DB.prepare('SELECT deleted_at FROM brands WHERE id = ?')
      .bind(id)
      .first<{ deleted_at: string }>()
  )?.deleted_at !== '';

const liveFirmwares = async (id: string): Promise<number> =>
  Number(
    (
      await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM cl_firmwares WHERE brand = ? AND removed_at = ''",
      )
        .bind(id)
        .first<{ n: number }>()
    )?.n,
  );

async function settingsMentions(id: string): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT r.text_body FROM cl_files f JOIN cl_revisions r ON r.file_id = f.id AND r.seq = f.head_rev WHERE f.path = 'settings.json' AND f.removed_at = ''",
  ).first<{ text_body: unknown }>();
  if (row === null || row.text_body === null) return false;
  const body = Buffer.isBuffer(row.text_body)
    ? row.text_body.toString('utf8')
    : String(row.text_body);
  return body.includes(id);
}

describe('hapus Merk melawan simpan firmware', () => {
  test('tak pernah ada firmware hidup milik Merk terhapus; penolak menerima galat yang jelas', async () => {
    let created = 0;
    let removed = 0;
    for (let round = 0; round < ROUNDS; round += 1) {
      const name = `Merk${round}`;
      const id = await seedBrand(env, name, { status: 'inactive' });
      const [save, remove] = await Promise.all([
        settle(
          saveClFirmware(
            env,
            validateSaveClFirmware({
              brandId: id,
              code: `FW${round}`,
              label: 'Firmware',
              scriptPath: null,
              sort: 10,
            }),
            ACTOR,
          ),
        ),
        settle(removeBrand(env, { id }, admin)),
      ]);
      const deleted = await brandDeleted(id);
      const firmwares = await liveFirmwares(id);
      // Invarian: Merk terhapus tak boleh punya firmware hidup.
      expect(deleted && firmwares > 0).toBe(false);
      // Tepat satu pemenang.
      expect(save.ok !== remove.ok).toBe(true);
      if (save.ok) {
        created += 1;
        expect(firmwares).toBe(1);
        expect(deleted).toBe(false);
        expect(remove.ok).toBe(false);
      } else {
        removed += 1;
        expect(deleted).toBe(true);
        expect(firmwares).toBe(0);
        expect(save.code === 'VALIDATION' || save.code === 'CONFLICT').toBe(true);
      }
    }
    expect(created + removed).toBe(ROUNDS);
  });
});

describe('hapus Merk melawan simpan settings.json berprofil', () => {
  test('profil hidup tak pernah menyebut Merk terhapus', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const id = await seedBrand(env, `Profil${round}`, { status: 'inactive' });
      // Setiap putaran memakai berkas settings baru agar penulisan tak bertabrakan dengan putaran lain.
      await env.DB.prepare('DELETE FROM cl_revisions').run();
      await env.DB.prepare('DELETE FROM cl_files').run();
      const [save, remove] = await Promise.all([
        settle(
          saveClFile(
            env,
            validateSaveClFile({
              path: 'settings.json',
              role: 'settings',
              text: settingsV2Json([{ brandId: id }]),
            }),
            ACTOR,
          ),
        ),
        settle(removeBrand(env, { id }, admin)),
      ]);
      const deleted = await brandDeleted(id);
      const mentions = await settingsMentions(id);
      expect(deleted && mentions).toBe(false);
      expect(save.ok !== remove.ok).toBe(true);
      if (save.ok) {
        expect(mentions).toBe(true);
        expect(deleted).toBe(false);
      } else {
        expect(deleted).toBe(true);
        expect(mentions).toBe(false);
      }
    }
  });

  test('impor bersama hapus Merk: tak ada profil hidup untuk Merk terhapus', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const id = await seedBrand(env, `Impor${round}`, { status: 'inactive' });
      await env.DB.prepare('DELETE FROM cl_revisions').run();
      await env.DB.prepare('DELETE FROM cl_files').run();
      const settings = JSON.parse(settingsV2Json([{ brandId: id }])) as never;
      const [imported, remove] = await Promise.all([
        settle(importCountryLock(env, { settings, scripts: [], firmwares: [] }, ACTOR)),
        settle(removeBrand(env, { id }, admin)),
      ]);
      const deleted = await brandDeleted(id);
      const mentions = await settingsMentions(id);
      expect(deleted && mentions).toBe(false);
      expect(imported.ok || remove.ok).toBe(true);
    }
  });
});

describe('bentrok berkas-lawan-folder', () => {
  test('dua pembuatan serentak `a` dan `a/b`: paling banyak satu yang tersimpan', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      await env.DB.prepare('DELETE FROM cl_revisions').run();
      await env.DB.prepare('DELETE FROM cl_files').run();
      const [first, second] = await Promise.all([
        settle(
          saveClFile(env, validateSaveClFile({ path: 'a', role: 'script', text: 'x' }), ACTOR),
        ),
        settle(
          saveClFile(env, validateSaveClFile({ path: 'a/b', role: 'script', text: 'y' }), ACTOR),
        ),
      ]);
      const count = Number(
        (
          await env.DB.prepare("SELECT COUNT(*) AS n FROM cl_files WHERE removed_at = ''").first<{
            n: number;
          }>()
        )?.n,
      );
      expect(count).toBe(1);
      expect(first.ok !== second.ok).toBe(true);
    }
  });

  test('impor menolak jalur berkas-lawan-folder, antar skrip impor maupun terhadap berkas yang ada', async () => {
    const id = await seedBrand(env, 'Mikrotik');
    const settings = JSON.parse(settingsV2Json([{ brandId: id }])) as never;
    const script = (path: string) => ({ path, text: 'x', brandId: id });
    const both = await settle(
      importCountryLock(
        env,
        { settings, scripts: [script('os'), script('os/boot.rsc')], firmwares: [] },
        ACTOR,
      ),
    );
    expect(both).toEqual({ ok: false, code: 'VALIDATION' });
    const files = Number(
      (await env.DB.prepare('SELECT COUNT(*) AS n FROM cl_files').first<{ n: number }>())?.n,
    );
    expect(files).toBe(0);

    await saveClFile(env, validateSaveClFile({ path: 'x', role: 'script', text: 'a' }), ACTOR);
    const against = await settle(
      importCountryLock(env, { settings, scripts: [script('x/y.rsc')], firmwares: [] }, ACTOR),
    );
    expect(against).toEqual({ ok: false, code: 'VALIDATION' });
  });
});
