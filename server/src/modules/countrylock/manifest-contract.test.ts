// Tes kesepakatan: manifest yang BENAR-BENAR disajikan server (rute publik `/manifest`) harus lolos pengurai ketat desktop
// (`shared/countrylock-manifest.ts`). Bila salah satu sisi berubah tanpa yang lain, tes ini gagal.

import { beforeEach, describe, expect, test } from 'bun:test';
import { app } from '@server/app';
import { settingsV2Json } from '@server-test/countrylock-settings';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { parseClManifest } from '@shared/countrylock-manifest';
import { publishClBundle, validatePublishClBundle } from './bundle-service';
import { saveClFile } from './files-service';
import { saveClFirmware, validateSaveClFirmware } from './firmware-service';
import { sha256Hex } from './hash';
import {
  finishClUpload,
  putClUploadChunk,
  startClUpload,
  validateChunkClUpload,
  validateFinishClUpload,
  validateStartClUpload,
} from './upload-service';
import { validateSaveClFile } from './validate';

const TOKEN = 't'.repeat(40);
const BASE = 'https://qc.test/api/desktop/countrylock';
const ACTOR = { email: 'admin@gmail.com' };
const SCRIPT = ':put {ipTarget}\n/file print file=/temp/os/boot.cfg';
const BINARY = Uint8Array.from({ length: 10 }, (_, index) => index * 7 + 3);

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-28T00:00:00.000Z'));
  env.DESKTOP_CATALOG_TOKEN = TOKEN;
  await seedBrand(env, 'Mikrotik');
});

describe('manifest publik vs pengurai desktop', () => {
  test('manifest bundel terbit lolos parseClManifest dan isinya sama dengan bundel', async () => {
    const brandId = brandIdOf('Mikrotik');
    const settings = settingsV2Json([{ brandId, driver: 'mikrotik' }]);
    await saveClFile(
      env,
      validateSaveClFile({ path: 'settings.json', role: 'settings', text: settings }),
      ACTOR,
    );
    await saveClFile(
      env,
      validateSaveClFile({ path: 'mikrotik/AC.rsc', role: 'script', text: SCRIPT }),
      ACTOR,
    );
    const binarySha = await sha256Hex(BINARY);
    const session = await startClUpload(
      env,
      validateStartClUpload({
        path: 'os/boot.cfg',
        role: 'router',
        size: BINARY.length,
        sha256: binarySha,
      }),
      ACTOR,
      { chunkBytes: 4 },
    );
    for (let index = 0; index * 4 < BINARY.length; index++) {
      await putClUploadChunk(
        env,
        validateChunkClUpload({
          id: session.uploadId,
          idx: String(index),
          bytes: BINARY.slice(index * 4, index * 4 + 4),
        }),
        ACTOR,
      );
    }
    await finishClUpload(env, validateFinishClUpload({ id: session.uploadId }), ACTOR);
    await saveClFirmware(
      env,
      validateSaveClFirmware({
        brandId,
        code: 'AC',
        label: 'AC',
        scriptPath: 'mikrotik/AC.rsc',
        sort: 10,
      }),
      ACTOR,
    );
    await publishClBundle(env, validatePublishClBundle({ note: 'awal' }), ACTOR);

    const res = await Promise.resolve(
      app.request(`${BASE}/manifest`, { headers: { authorization: `Bearer ${TOKEN}` } }, env),
    );
    expect(res.status).toBe(200);
    const parsed = parseClManifest(await res.text());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.manifest.schema).toBe(2);
    expect(parsed.manifest.number).toBe(1);
    expect(parsed.manifest.firmwares).toEqual([
      { brandId, code: 'AC', label: 'AC', scriptPath: 'mikrotik/AC.rsc' },
    ]);
    const byPath = new Map(parsed.manifest.files.map((file) => [file.path, file]));
    expect([...byPath.keys()].sort()).toEqual(['mikrotik/AC.rsc', 'os/boot.cfg', 'settings.json']);
    expect(byPath.get('settings.json')).toEqual({
      path: 'settings.json',
      role: 'settings',
      sha256: await sha256Hex(new TextEncoder().encode(settings)),
      size: new TextEncoder().encode(settings).length,
    });
    expect(byPath.get('mikrotik/AC.rsc')).toEqual({
      path: 'mikrotik/AC.rsc',
      role: 'script',
      sha256: await sha256Hex(new TextEncoder().encode(SCRIPT)),
      size: new TextEncoder().encode(SCRIPT).length,
    });
    expect(byPath.get('os/boot.cfg')).toEqual({
      path: 'os/boot.cfg',
      role: 'router',
      sha256: binarySha,
      size: BINARY.length,
    });
  });
});
