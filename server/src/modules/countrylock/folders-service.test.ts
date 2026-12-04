import { beforeEach, describe, expect, test } from 'bun:test';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { seedClFile } from '@server-test/countrylock-files';
import { settingsV2 } from '@server-test/countrylock-settings';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { CL_SETTINGS_FOLDER_MESSAGE, type ClArea } from '@shared/countrylock-bundle';
import { listClFiles, removeClFile, saveClFile } from './files-service';
import { listClFirmwares, saveClFirmware, validateSaveClFirmware } from './firmware-service';
import {
  backfillClFolders,
  createClFolder,
  listClFolders,
  validateCreateClFolder,
} from './folders-service';
import { sha256Hex } from './hash';
import { importCountryLock, validateImportCl } from './import-service';
import { ensureFolderStmts } from './repo';
import {
  finishClUpload,
  putClUploadChunk,
  startClUpload,
  validateChunkClUpload,
  validateFinishClUpload,
  validateStartClUpload,
} from './upload-service';
import { validateSaveClFile } from './validate';

let env: TestEnv;
const ACTOR = { email: 'admin@gmail.com' };
const BYTES = Uint8Array.from([0, 1, 2, 3]);

type Failure = { code?: string; stale?: boolean; message: string };

async function errorOf(promise: Promise<unknown>): Promise<Failure> {
  return promise.then(
    () => {
      throw new Error('seharusnya gagal');
    },
    (error: Failure) => error,
  );
}

const create = (area: ClArea, path: string) =>
  createClFolder(env, validateCreateClFolder({ area, path }), ACTOR);

const save = (path: string, role: 'script' | 'router' = 'script') =>
  saveClFile(env, validateSaveClFile({ path, role, text: 'a' }), ACTOR);

async function upload(path: string, bytes: Uint8Array = BYTES) {
  const session = await startClUpload(
    env,
    validateStartClUpload({
      path,
      role: 'router',
      size: bytes.length,
      sha256: await sha256Hex(bytes),
    }),
    ACTOR,
  );
  await putClUploadChunk(
    env,
    validateChunkClUpload({ id: session.uploadId, idx: '0', bytes }),
    ACTOR,
  );
  return finishClUpload(env, validateFinishClUpload({ id: session.uploadId }), ACTOR);
}

/** `area:jalur` tiap folder tersimpan. */
async function folders(): Promise<string[]> {
  return (await listClFolders(env)).map((folder) => `${folder.area}:${folder.path}`);
}

const paths = async () => (await listClFiles(env)).map((file) => file.path).sort();

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-04T00:00:00.000Z'));
});

describe('indeks cl_folders', () => {
  test('pencarian menurut path_key saja (penjaga jalur) punya indeks', async () => {
    const rows = await env.DB.prepare(
      "SELECT INDEX_NAME AS name FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cl_folders' AND SEQ_IN_INDEX = 1 AND COLUMN_NAME = 'path_key'",
    ).all<{ name: string }>();
    expect(rows.results.map((row) => row.name)).toEqual(['cl_folders_path_key']);
  });
});

describe('createClFolder', () => {
  test('membuat A/B ikut membuat A', async () => {
    const folder = await create('computer', 'A/B');
    expect(folder).toMatchObject({ area: 'computer', path: 'A/B' });
    expect(folder.id).toHaveLength(26);
    expect(await folders()).toEqual(['computer:A', 'computer:A/B']);
  });

  test('folder yang sama, beda huruf, ditolak CONFLICT', async () => {
    await create('computer', 'Os');
    const failure = await errorOf(create('computer', 'os'));
    expect(failure.code).toBe('CONFLICT');
    expect(await folders()).toEqual(['computer:Os']);
  });

  test('subfolder memakai penulisan folder induk yang ada', async () => {
    await create('router', 'MIKROTIK');
    expect((await create('router', 'mikrotik/ac')).path).toBe('MIKROTIK/ac');
    expect(await folders()).toEqual(['router:MIKROTIK', 'router:MIKROTIK/ac']);
  });

  test('nama folder "a b" ditolak VALIDATION', async () => {
    expect((await errorOf(create('computer', 'a b'))).code).toBe('VALIDATION');
    expect((await errorOf(create('computer', 'ok/a b'))).code).toBe('VALIDATION');
    expect(() => validateCreateClFolder({ area: 'lain', path: 'a' })).toThrow();
    expect(await folders()).toEqual([]);
  });

  test('jalur folder yang sama boleh ada di dua area, masing-masing dengan penulisannya', async () => {
    await create('computer', 'MIKROTIK');
    await create('router', 'mikrotik');
    expect(await folders()).toEqual(['computer:MIKROTIK', 'router:mikrotik']);
  });

  test('folder tak boleh sama jalur dengan berkas, area mana pun', async () => {
    await save('os', 'script');
    await save('fw/boot', 'router');
    for (const [area, path] of [
      ['computer', 'OS'],
      ['router', 'os'],
      ['router', 'os/dalam'],
      ['computer', 'fw/boot'],
    ] as const) {
      expect((await errorOf(create(area, path))).code, `${area}:${path}`).toBe('VALIDATION');
    }
    expect(await folders()).toEqual(['router:fw']);
  });

  test('berkas baru tak boleh sama jalur dengan folder, area mana pun', async () => {
    await create('router', 'kosong');
    await create('computer', 'lain/dalam');
    expect((await errorOf(save('KOSONG', 'script'))).code).toBe('VALIDATION');
    expect((await errorOf(save('lain/dalam', 'router'))).code).toBe('VALIDATION');
    expect((await errorOf(upload('lain'))).code).toBe('VALIDATION');
    expect(await paths()).toEqual([]);
  });
});

describe('berkas dan folder', () => {
  test('menyimpan, mengunggah, dan membuat berkas ikut membuat folder induk di areanya', async () => {
    await save('s/t/a.rsc', 'script');
    await save('r/a.rsc', 'router');
    await upload('u/v/a.npk');
    expect(await folders()).toEqual([
      'computer:s',
      'computer:s/t',
      'router:r',
      'router:u',
      'router:u/v',
    ]);
  });

  test('berkas baru memakai penulisan folder yang ada (simpan dan unggah)', async () => {
    await create('computer', 'MIKROTIK');
    await create('router', 'Fw');
    expect((await save('mikrotik/x.rsc')).path).toBe('MIKROTIK/x.rsc');
    expect((await upload('FW/y.npk')).path).toBe('Fw/y.npk');
    expect(await folders()).toEqual(['computer:MIKROTIK', 'router:Fw']);
  });

  test('impor memakai penulisan folder yang ada, termasuk scriptPath firmware', async () => {
    await seedBrand(env, 'Mikrotik');
    const brandId = brandIdOf('Mikrotik');
    await saveClFirmware(
      env,
      validateSaveClFirmware({ brandId, code: 'AC', label: 'AC', scriptPath: null, sort: 10 }),
      ACTOR,
    );
    await create('computer', 'MIKROTIK');
    const result = await importCountryLock(
      env,
      validateImportCl({
        settings: settingsV2([{ brandId, driver: 'mikrotik' }]),
        scripts: [
          { path: 'mikrotik/AC.rsc', text: 'a', brandId },
          { path: 'Baru/satu.rsc', text: 'b', brandId },
          { path: 'baru/dua.rsc', text: 'c', brandId },
        ],
        firmwares: [{ brandId, code: 'AC', label: 'AC', scriptPath: 'mikrotik/AC.rsc' }],
      }),
      ACTOR,
    );
    expect(result).toMatchObject({ filesCreated: 4, firmwaresLinked: 1 });
    const again = await importCountryLock(
      env,
      validateImportCl({
        settings: settingsV2([{ brandId, driver: 'mikrotik' }]),
        scripts: [
          { path: 'mikrotik/AC.rsc', text: 'a', brandId },
          { path: 'baru/dua.rsc', text: 'c', brandId },
        ],
        firmwares: [{ brandId, code: 'AC', label: 'AC', scriptPath: 'mikrotik/AC.rsc' }],
      }),
      ACTOR,
    );
    expect(again).toMatchObject({ filesCreated: 0, firmwaresLinked: 0, issues: [] });
    expect(await paths()).toEqual([
      'Baru/dua.rsc',
      'Baru/satu.rsc',
      'MIKROTIK/AC.rsc',
      'settings.json',
    ]);
    expect((await listClFirmwares(env))[0]?.scriptPath).toBe('MIKROTIK/AC.rsc');
    expect(await folders()).toEqual(['computer:Baru', 'computer:MIKROTIK']);
  });

  test('impor berkas yang jalurnya sama dengan folder ditolak', async () => {
    await seedBrand(env, 'Mikrotik');
    const brandId = brandIdOf('Mikrotik');
    await create('router', 'mikrotik/AC.rsc');
    const failure = await errorOf(
      importCountryLock(
        env,
        validateImportCl({
          settings: settingsV2([{ brandId, driver: 'mikrotik' }]),
          scripts: [{ path: 'mikrotik/AC.rsc', text: 'a', brandId }],
          firmwares: [],
        }),
        ACTOR,
      ),
    );
    expect(failure.code).toBe('VALIDATION');
    expect(await paths()).toEqual([]);
  });

  test('folder tetap ada setelah berkas terakhirnya dihapus', async () => {
    const file = await save('tetap/a.rsc');
    await removeClFile(env, { id: file.id }, ACTOR);
    expect(await folders()).toEqual(['computer:tetap']);
  });

  test('dua pembuatan serentak Os/x dan os/y tidak menghasilkan dua penulisan', async () => {
    const results = await Promise.allSettled([save('Os/x'), save('os/y')]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    const stored = await folders();
    expect(stored).toHaveLength(1);
    const prefix = `${(stored[0] ?? '').replace('computer:', '')}/`;
    for (const path of await paths()) expect(path.startsWith(prefix), path).toBe(true);
  });
});

describe('backfillClFolders', () => {
  test('backfill membuat folder dari berkas lama dan idempoten', async () => {
    await seedClFile(env, { path: 'a/b/c.rsc', role: 'script', text: 'x' });
    expect(await backfillClFolders(env)).toEqual({ inserted: 2 });
    expect(await folders()).toEqual(['computer:a', 'computer:a/b']);
    expect(await backfillClFolders(env)).toEqual({ inserted: 0 });
  });

  test('penulisan folder pertama menang, area terpisah, dan berkas terhapus diabaikan', async () => {
    await seedClFile(env, { path: 'MIKROTIK/a.rsc', role: 'script', text: 'x' });
    await seedClFile(env, { path: 'mikrotik/b/c.rsc', role: 'script', text: 'x' });
    await seedClFile(env, { path: 'mikrotik/d.npk', role: 'router', text: 'x' });
    const gone = await seedClFile(env, { path: 'hilang/e.rsc', role: 'script', text: 'x' });
    await removeClFile(env, { id: gone }, ACTOR);
    expect(await backfillClFolders(env)).toEqual({ inserted: 3 });
    expect(await folders()).toEqual([
      'computer:MIKROTIK',
      'computer:MIKROTIK/b',
      'router:mikrotik',
    ]);
  });
});

describe('rute REST clFolders', () => {
  test('izin edit boleh membuat dan membaca; view = FORBIDDEN; tercatat di audit', async () => {
    await seedRole(env, { id: 'r-e', name: 'CL edit', permissions: { countrylock: 'edit' } });
    await seedRole(env, { id: 'r-v', name: 'CL view', permissions: { countrylock: 'view' } });
    await seedUser(env, { id: 'u-e', email: 'cl-edit@gmail.com', roleIds: ['r-e'] });
    await seedUser(env, { id: 'u-v', email: 'cl-view@gmail.com', roleIds: ['r-v'] });
    type Reply = { ok: boolean; data?: unknown; error?: { code: string } };
    const created = (await restCall(env, 'cl-edit@gmail.com', 'clFolders.create', {
      area: 'router',
      path: 'MIKROTIK',
    })) as Reply;
    expect(created.ok).toBe(true);
    const listed = (await restCall(env, 'cl-edit@gmail.com', 'clFolders.list', null)) as Reply;
    expect(listed.data).toMatchObject([{ area: 'router', path: 'MIKROTIK' }]);
    for (const [id, input] of [
      ['clFolders.list', null],
      ['clFolders.create', { area: 'router', path: 'lain' }],
    ] as const) {
      const denied = (await restCall(env, 'cl-view@gmail.com', id, input as never)) as Reply;
      expect(denied.error?.code).toBe('FORBIDDEN');
    }
    const audit = await env.DB.prepare(
      "SELECT action, target, target_id FROM audit_log WHERE action = 'countrylock.folder_create'",
    ).all<{ action: string; target: string; target_id: string }>();
    expect(audit.results).toHaveLength(1);
    expect(audit.results[0]?.target).toBe('MIKROTIK');
    expect(audit.results[0]?.target_id).toHaveLength(26);
  });
});

describe('folder bernama settings.json (spek 2026-12-04 §7.1)', () => {
  test.each(['settings.json', 'Settings.JSON/isi'])(
    'membuat folder %s ditolak VALIDATION',
    async (path) => {
      for (const area of ['computer', 'router'] as const) {
        const failure = await create(area, path).then(
          () => null,
          (error: { code?: string; message: string }) => error,
        );
        expect(failure?.code).toBe('VALIDATION');
        expect(failure?.message).toBe(CL_SETTINGS_FOLDER_MESSAGE);
      }
      expect(await listClFolders(env)).toEqual([]);
    },
  );

  test('backfill tidak membuat folder settings.json dari berkas lama', async () => {
    await seedClFile(env, { path: 'settings.json/x.cfg', role: 'router', text: 'a' });
    expect(await backfillClFolders(env)).toEqual({ inserted: 0 });
    expect(await listClFolders(env)).toEqual([]);
  });
});

describe('batas 20 folder (spek 2026-12-04 §7.1)', () => {
  const FULL = 'Paling banyak 20 folder';
  /** Menyisipkan folder langsung, dibagi ke dua area (jauh lebih cepat daripada lewat layanan). */
  async function fill(count: number) {
    const names = Array.from({ length: count }, (_, index) => `f${String(index).padStart(2, '0')}`);
    const half = Math.floor(count / 2);
    const now = new Date(env.clock.now()).toISOString();
    await env.DB.batch([
      ...ensureFolderStmts(env.DB, 'computer', names.slice(0, half), now),
      ...ensureFolderStmts(env.DB, 'router', names.slice(half), now),
    ]);
  }
  const count = async () => (await listClFolders(env)).length;
  const refused = async (write: Promise<unknown>) =>
    expect(await errorOf(write)).toMatchObject({ code: 'VALIDATION', message: FULL });

  test('gabungan kedua area, tiap tingkat dihitung satu', async () => {
    await fill(19);
    await refused(create('router', 'a/b'));
    await create('router', 'z');
    expect(await count()).toBe(20);
    await refused(create('computer', 'y'));
    expect(await count()).toBe(20);
  });

  test('folder yang lahir otomatis dari simpan, unggah, dan impor ikut dibatasi', async () => {
    await seedBrand(env, 'Mikrotik');
    const brandId = brandIdOf('Mikrotik');
    await fill(20);
    await refused(save('baru/x.rsc'));
    await refused(upload('baru/x.npk'));
    await refused(
      importCountryLock(
        env,
        validateImportCl({
          settings: settingsV2([{ brandId, driver: 'mikrotik' }]),
          scripts: [{ path: 'baru/x.rsc', text: 'a', brandId }],
          firmwares: [],
        }),
        ACTOR,
      ),
    );
    expect(await paths()).toEqual([]);
    expect(await count()).toBe(20);
  });

  test('unggahan yang dimulai sebelum penuh ditolak saat selesai', async () => {
    await fill(19);
    const session = await startClUpload(
      env,
      validateStartClUpload({
        path: 'baru/x.npk',
        role: 'router',
        size: BYTES.length,
        sha256: await sha256Hex(BYTES),
      }),
      ACTOR,
    );
    await putClUploadChunk(
      env,
      validateChunkClUpload({ id: session.uploadId, idx: '0', bytes: BYTES }),
      ACTOR,
    );
    await create('computer', 'penuh');
    await refused(finishClUpload(env, validateFinishClUpload({ id: session.uploadId }), ACTOR));
    expect(await paths()).toEqual([]);
  });

  test('di atas batas dari pengisian awal: start tidak gagal, folder lama tetap bisa dipakai', async () => {
    for (let index = 0; index < 22; index += 1) {
      await seedClFile(env, { path: `lama${index}/a.rsc`, role: 'script', text: 'a' });
    }
    expect(await backfillClFolders(env)).toEqual({ inserted: 22 });
    await save('lama1/baru.rsc');
    await upload('akar.npk');
    await refused(save('baru/x.rsc'));
    await refused(create('computer', 'baru'));
    expect(await count()).toBe(22);
  });

  test('balapan di 19: dua pembuatan serentak, tepat satu yang berhasil', async () => {
    await fill(19);
    const results = await Promise.allSettled([create('computer', 'satu'), create('router', 'dua')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((result) => result.status === 'rejected');
    expect((failed as PromiseRejectedResult).reason).toMatchObject({
      code: 'VALIDATION',
      message: FULL,
    });
    expect(await count()).toBe(20);
  });

  test('balapan di 19: dua simpan ke folder baru berbeda, tepat satu yang berhasil', async () => {
    await fill(19);
    const results = await Promise.allSettled([save('satu/a.rsc'), save('dua/b.rsc')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await count()).toBe(20);
    expect(await paths()).toHaveLength(1);
  });
});
