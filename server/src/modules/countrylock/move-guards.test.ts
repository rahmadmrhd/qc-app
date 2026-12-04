import { beforeEach, describe, expect, test } from 'bun:test';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { settingsV2 } from '@server-test/countrylock-settings';
import { beforeNextBatch, duringNextTransaction } from '@server-test/interleave';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { ClArea, ClFileRole } from '@shared/countrylock-bundle';
import type { ClOperation } from '@shared/countrylock-operations';
import {
  clFileHistory,
  getClFile,
  listClFiles,
  removeClFile,
  revertClFile,
  saveClFile,
} from './files-service';
import { listClFirmwares, saveClFirmware, validateSaveClFirmware } from './firmware-service';
import { sha256Hex } from './hash';
import { importCountryLock, validateImportCl } from './import-service';
import { applyClOperation, previewClOperation } from './operations-service';
import {
  finishClUpload,
  putClUploadChunk,
  startClUpload,
  validateChunkClUpload,
  validateFinishClUpload,
  validateStartClUpload,
} from './upload-service';
import { validateRevertClFile, validateSaveClFile } from './validate';

// Penulis lain terhadap pindah dan rename (spek 2026-12-04 §7.2 dan §7.5): tak ada yang boleh menulis ke jalur lama,
// membuat berkas di sana, atau meninggalkan firmware yang menunjuk skrip yang sudah tak ada.

let env: TestEnv;
const ACTOR = { email: 'admin@gmail.com' };
const STALE = 'Berkas sudah diubah orang lain. Muat ulang lalu coba lagi.';
const GONE = 'Berkas yang akan diganti sudah dipindah atau dihapus';
const TAKEN = 'Nama berkas sudah dipakai';

type Failure = { code?: string; stale?: boolean; message: string };

async function errorOf(promise: Promise<unknown>): Promise<Failure> {
  return promise.then(
    () => {
      throw new Error('seharusnya gagal');
    },
    (error: Failure) => error,
  );
}

const save = (path: string, role: ClFileRole, text = 'isi', baseSeq?: number) =>
  saveClFile(
    env,
    validateSaveClFile({ path, role, text, ...(baseSeq === undefined ? {} : { baseSeq }) }),
    ACTOR,
  );

const putFirmware = (code: string, scriptPath: string | null) =>
  saveClFirmware(
    env,
    validateSaveClFirmware({ brandId: brandIdOf('Mikrotik'), code, label: code, scriptPath }),
    ACTOR,
  );

async function run(operation: ClOperation) {
  const { token } = await previewClOperation(env, operation);
  return applyClOperation(env, { operation, token }, ACTOR);
}

const rename = (id: string, toPath: string, toArea: ClArea = 'computer') =>
  run({ type: 'move', target: { kind: 'file', id }, toArea, toPath });

const paths = async () => (await listClFiles(env)).map((file) => file.path).sort();

/** Tiap firmware hidup menunjuk skrip hidup berjalur persis sama, atau tak punya skrip. */
async function expectNoDanglingScripts(): Promise<void> {
  const scripts = new Set(
    (await listClFiles(env)).filter((file) => file.role === 'script').map((file) => file.path),
  );
  for (const firmware of await listClFirmwares(env)) {
    if (firmware.scriptPath !== null) expect(scripts).toContain(firmware.scriptPath);
  }
}

const bytesOf = (text: string) => new TextEncoder().encode(text);

async function startUpload(path: string, text: string, extra: Record<string, unknown> = {}) {
  const bytes = bytesOf(text);
  const session = await startClUpload(
    env,
    validateStartClUpload({
      path,
      role: 'router',
      size: bytes.length,
      sha256: await sha256Hex(bytes),
      ...extra,
    }),
    ACTOR,
    { chunkBytes: 1024 },
  );
  await putClUploadChunk(
    env,
    validateChunkClUpload({ id: session.uploadId, idx: '0', bytes }),
    ACTOR,
  );
  return session.uploadId;
}

const finish = (id: string) => finishClUpload(env, validateFinishClUpload({ id }), ACTOR);

const sessionState = async (id: string) =>
  (
    await env.DB.prepare('SELECT state FROM cl_uploads WHERE id = ?')
      .bind(id)
      .first<{ state: string }>()
  )?.state;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-05T00:00:00.000Z'));
  await seedBrand(env, 'Mikrotik');
});

describe('editor teks', () => {
  test('simpan dari editor usang setelah rename ditolak, tidak membuat berkas di jalur lama', async () => {
    const file = await save('a.rsc', 'script');
    await rename(file.id, 'b.rsc');
    expect(await errorOf(save('a.rsc', 'script', 'baru', 1))).toMatchObject({
      code: 'CONFLICT',
      stale: true,
    });
    expect(await paths()).toEqual(['b.rsc']);
    expect(await getClFile(env, { id: file.id })).toMatchObject({ headRev: 1, text: 'isi' });
  });

  test('rename yang menyela penyimpanan membuatnya basi', async () => {
    const file = await save('a.rsc', 'script');
    const restore = beforeNextBatch(env.DB, () => rename(file.id, 'b.rsc'));
    try {
      expect(await errorOf(save('a.rsc', 'script', 'baru', 1))).toMatchObject({
        stale: true,
        message: STALE,
      });
    } finally {
      restore();
    }
    expect(await paths()).toEqual(['b.rsc']);
    expect(await getClFile(env, { id: file.id })).toMatchObject({ headRev: 1, text: 'isi' });
  });

  test('rename yang menyela "Kembalikan revisi" membuatnya basi', async () => {
    const file = await save('a.rsc', 'script', 'satu');
    await save('a.rsc', 'script', 'dua', 1);
    const restore = beforeNextBatch(env.DB, () => rename(file.id, 'b.rsc'));
    try {
      expect(
        await errorOf(
          revertClFile(env, validateRevertClFile({ id: file.id, seq: 1, baseSeq: 2 }), ACTOR),
        ),
      ).toMatchObject({ stale: true });
    } finally {
      restore();
    }
    expect(await clFileHistory(env, { id: file.id })).toHaveLength(2);
  });
});

describe('unggah ganti', () => {
  test.each([
    ['dengan replaceFileId', true],
    ['tanpa replaceFileId (klien lama)', false],
  ])('selesai setelah berkasnya dipindah ditolak (%s)', async (_name, explicit) => {
    const file = await save('a.cfg', 'router');
    const id = await startUpload(
      'a.cfg',
      'pengganti',
      explicit ? { replaceFileId: file.id, baseSeq: 1 } : {},
    );
    await rename(file.id, 'b.cfg', 'router');
    expect(await errorOf(finish(id))).toMatchObject({ code: 'CONFLICT', message: GONE });
    expect(await sessionState(id)).toBe('aborted');
    expect(await paths()).toEqual(['b.cfg']);
    expect((await getClFile(env, { id: file.id })).headRev).toBe(1);
  });

  test('rename huruf besar/kecil saja juga membatalkan', async () => {
    const file = await save('a.cfg', 'router');
    const id = await startUpload('a.cfg', 'pengganti', { replaceFileId: file.id });
    await rename(file.id, 'A.cfg', 'router');
    expect((await errorOf(finish(id))).message).toBe(GONE);
    expect(await paths()).toEqual(['A.cfg']);
  });

  test('selesai setelah berkasnya dihapus ditolak, tidak membuat berkas baru', async () => {
    const file = await save('a.cfg', 'router');
    const id = await startUpload('a.cfg', 'pengganti');
    await removeClFile(env, { id: file.id }, ACTOR);
    expect((await errorOf(finish(id))).message).toBe(GONE);
    expect(await paths()).toEqual([]);
  });

  test('mulai dengan replaceFileId yang jalurnya sudah berbeda ditolak, tanpa sesi', async () => {
    const file = await save('a.cfg', 'router');
    await rename(file.id, 'b.cfg', 'router');
    expect(
      await errorOf(startUpload('a.cfg', 'pengganti', { replaceFileId: file.id })),
    ).toMatchObject({ code: 'CONFLICT', message: GONE });
    const sessions = await env.DB.prepare('SELECT COUNT(*) AS n FROM cl_uploads').first<{
      n: number | string;
    }>();
    expect(Number(sessions?.n)).toBe(0);
    expect(await paths()).toEqual(['b.cfg']);
  });

  test.each([
    ['rename', (id: string) => rename(id, 'b.cfg', 'router'), ['b.cfg']],
    ['hapus', (id: string) => removeClFile(env, { id }, ACTOR), []],
  ])(
    '%s yang menyela penyelesaian dijawab berkasnya sudah tak ada di situ, sesi batal',
    async (_name, interrupt, left) => {
      const file = await save('a.cfg', 'router');
      const id = await startUpload('a.cfg', 'pengganti', { replaceFileId: file.id });
      const restore = beforeNextBatch(env.DB, () => interrupt(file.id));
      try {
        expect(await errorOf(finish(id))).toMatchObject({ code: 'CONFLICT', message: GONE });
      } finally {
        restore();
      }
      expect(await sessionState(id)).toBe('aborted');
      expect(await paths()).toEqual(left);
    },
  );

  test('revisi lain yang menyela penyelesaian tetap basi, bukan dianggap hilang', async () => {
    const file = await save('a.cfg', 'router', 'satu');
    const id = await startUpload('a.cfg', 'pengganti', { replaceFileId: file.id, baseSeq: 1 });
    const restore = beforeNextBatch(env.DB, () => save('a.cfg', 'router', 'orang lain', 1));
    try {
      expect(await errorOf(finish(id))).toMatchObject({ stale: true, message: STALE });
    } finally {
      restore();
    }
    expect(await getClFile(env, { id: file.id })).toMatchObject({ headRev: 2, text: 'orang lain' });
  });

  test('revisi lain yang masuk selagi mengunggah tidak ditimpa', async () => {
    const file = await save('a.cfg', 'router', 'satu');
    const id = await startUpload('a.cfg', 'pengganti', { replaceFileId: file.id, baseSeq: 1 });
    await save('a.cfg', 'router', 'orang lain', 1);
    expect(await errorOf(finish(id))).toMatchObject({ stale: true, message: STALE });
    expect(await sessionState(id)).toBe('aborted');
    expect(await getClFile(env, { id: file.id })).toMatchObject({ headRev: 2, text: 'orang lain' });
  });

  test('revisi dasar yang sudah usang ditolak saat mulai; isi yang sama tetap diterima', async () => {
    const file = await save('a.cfg', 'router', 'satu');
    await save('a.cfg', 'router', 'dua', 1);
    expect(
      await errorOf(startUpload('a.cfg', 'pengganti', { replaceFileId: file.id, baseSeq: 1 })),
    ).toMatchObject({ stale: true, message: STALE });
    // Pengulangan kiriman yang sebenarnya sudah berhasil: isinya sama dengan revisi terbaru.
    const id = await startUpload('a.cfg', 'dua', { replaceFileId: file.id, baseSeq: 1 });
    expect(await finish(id)).toMatchObject({ id: file.id, headRev: 2 });
  });

  test('berkas BARU (baseSeq 0) tidak menimpa berkas yang sudah ada di jalur itu', async () => {
    const file = await save('a.cfg', 'router', 'satu');
    expect(await errorOf(startUpload('a.cfg', 'lain', { baseSeq: 0 }))).toMatchObject({
      code: 'CONFLICT',
      message: TAKEN,
    });
    expect(await finish(await startUpload('a.cfg', 'satu', { baseSeq: 0 }))).toMatchObject({
      id: file.id,
      headRev: 1,
    });
  });

  test('berkas yang lahir di jalur itu di antara mulai dan selesai tidak ditimpa', async () => {
    const id = await startUpload('a.cfg', 'unggahan');
    const file = await save('a.cfg', 'router', 'lebih dulu');
    expect(await errorOf(finish(id))).toMatchObject({ code: 'CONFLICT', message: TAKEN });
    expect(await sessionState(id)).toBe('aborted');
    expect(await getClFile(env, { id: file.id })).toMatchObject({ headRev: 1, text: 'lebih dulu' });
  });

  test.each([
    { replaceFileId: 'f1', baseSeq: 0 },
    { baseSeq: -1 },
    { baseSeq: 1.5 },
    { replaceFileId: '' },
    { replaceFileId: 'i'.repeat(101) },
  ])('masukan %o ditolak VALIDATION', (extra) => {
    expect(() =>
      validateStartClUpload({
        path: 'a.cfg',
        role: 'router',
        size: 1,
        sha256: 'a'.repeat(64),
        ...extra,
      }),
    ).toThrow(expect.objectContaining({ code: 'VALIDATION' }));
  });
});

describe('firmware dan skrip', () => {
  test('menyimpan firmware yang skripnya baru dipindah ditolak', async () => {
    const file = await save('a.rsc', 'script');
    await rename(file.id, 'b.rsc');
    expect((await errorOf(putFirmware('AC', 'a.rsc'))).code).toBe('VALIDATION');
    await expectNoDanglingScripts();
  });

  test.each(['baru', 'ubah'])(
    'rename yang menyela penyimpanan firmware (%s) tak meninggalkan jalur lama',
    async (mode) => {
      const file = await save('a.rsc', 'script');
      const existing = mode === 'ubah' ? await putFirmware('AC', null) : null;
      const operation: ClOperation = {
        type: 'move',
        target: { kind: 'file', id: file.id },
        toArea: 'computer',
        toPath: 'b.rsc',
      };
      const { token } = await previewClOperation(env, operation);
      const interrupter = duringNextTransaction(env.DB, /^(INSERT INTO|UPDATE) cl_firmwares/, () =>
        applyClOperation(env, { operation, token }, ACTOR),
      );
      await saveClFirmware(
        env,
        validateSaveClFirmware({
          ...(existing === null ? {} : { id: existing.id }),
          brandId: brandIdOf('Mikrotik'),
          code: 'AC',
          label: 'AC',
          scriptPath: 'a.rsc',
        }),
        ACTOR,
      );
      // Operasi menunggu penyimpanan firmware, lalu melihat keadaan yang sudah berubah.
      expect((await interrupter.settled())?.status).toBe('rejected');
      await expectNoDanglingScripts();
    },
  );

  test('hapus berkas skrip mengosongkan skrip firmware', async () => {
    await seedRole(env, { id: 'r-e', name: 'CL edit', permissions: { countrylock: 'edit' } });
    await seedUser(env, { id: 'u-e', email: 'cl-edit@gmail.com', roleIds: ['r-e'] });
    const file = await save('os/a.rsc', 'script');
    const other = await save('os/b.rsc', 'script');
    const used = await putFirmware('AC', 'os/a.rsc');
    await putFirmware('XR', 'os/b.rsc');
    env.clock.set(Date.parse('2026-12-05T01:00:00.000Z'));
    const reply = (await restCall(env, 'cl-edit@gmail.com', 'clFiles.remove', {
      id: file.id,
    })) as { ok: boolean };
    expect(reply.ok).toBe(true);
    const firmwares = new Map((await listClFirmwares(env)).map((item) => [item.code, item]));
    expect(firmwares.get('AC')).toMatchObject({
      scriptPath: null,
      updatedAt: '2026-12-05T01:00:00.000Z',
    });
    expect(firmwares.get('XR')?.scriptPath).toBe(other.path);
    const audit = await env.DB.prepare(
      "SELECT target_id, `after` AS after_json FROM audit_log WHERE action = 'countrylock.firmware_save' AND actor = 'cl-edit@gmail.com'",
    ).all<{ target_id: string; after_json: unknown }>();
    expect(audit.results.map((row) => row.target_id)).toEqual([used.id]);
  });

  test('menghapus berkas router tidak menyentuh firmware', async () => {
    const script = await save('a.rsc', 'script');
    const binary = await save('a.cfg', 'router');
    const firmware = await putFirmware('AC', script.path);
    await removeClFile(env, { id: binary.id }, ACTOR);
    expect((await listClFirmwares(env))[0]).toMatchObject({
      scriptPath: 'a.rsc',
      updatedAt: firmware.updatedAt,
    });
  });

  test('audit hapus memuat revisi yang benar-benar dihapus, juga bila disimpan di antaranya', async () => {
    const file = await save('a.rsc', 'script', 'satu');
    const held = duringNextTransaction(env.DB, /FOR UPDATE/, () =>
      save('a.rsc', 'script', 'dua yang lebih panjang', 1),
    );
    await removeClFile(env, { id: file.id }, ACTOR);
    expect(await held.settled()).toMatchObject({ status: 'fulfilled' });
    const row = await env.DB.prepare(
      "SELECT `before` AS before_json FROM audit_log WHERE action = 'countrylock.file_remove'",
    ).first<{ before_json: unknown }>();
    const before: unknown =
      typeof row?.before_json === 'string' ? JSON.parse(row.before_json) : row?.before_json;
    expect(before).toMatchObject({
      seq: 2,
      sha256: await sha256Hex(bytesOf('dua yang lebih panjang')),
    });
  });

  const relink = (id: string, code: string, scriptPath: string) =>
    saveClFirmware(
      env,
      validateSaveClFirmware({
        id,
        brandId: brandIdOf('Mikrotik'),
        code,
        label: `${code} baru`,
        scriptPath,
      }),
      ACTOR,
    );

  test('menghapus skrip tidak mengunci firmware yang menunjuk skrip lain', async () => {
    const doomed = await save('a.rsc', 'script');
    const other = await save('b.rsc', 'script');
    await putFirmware('AC', doomed.path);
    const bystander = await putFirmware('XR', other.path);
    let committed = false;
    let savedWhileOpen = false;
    const held = duringNextTransaction(
      env.DB,
      /UPDATE cl_firmwares SET script_path = NULL/,
      async () => {
        await relink(bystander.id, 'XR', other.path);
        savedWhileOpen = !committed;
      },
      15_000,
    );
    await removeClFile(env, { id: doomed.id }, ACTOR);
    committed = true;
    expect(await held.settled()).toMatchObject({ status: 'fulfilled' });
    expect(savedWhileOpen).toBe(true);
  });

  test('firmware yang pindah ke skrip lain tepat sebelum dikunci tidak dikosongkan', async () => {
    const doomed = await save('a.rsc', 'script');
    const other = await save('b.rsc', 'script');
    const firmware = await putFirmware('AC', doomed.path);
    const held = duringNextTransaction(env.DB, /FROM cl_firmwares WHERE id = ? .*FOR UPDATE/, () =>
      relink(firmware.id, 'AC', other.path),
    );
    await removeClFile(env, { id: doomed.id }, ACTOR);
    expect(await held.settled()).toMatchObject({ status: 'fulfilled' });
    expect((await listClFirmwares(env))[0]?.scriptPath).toBe(other.path);
  });

  test('hapus skrip serentak dengan penautan firmware tak meninggalkan jalur mati', async () => {
    for (let round = 0; round < 4; round += 1) {
      const file = await save(`s${round}.rsc`, 'script');
      await Promise.allSettled([
        removeClFile(env, { id: file.id }, ACTOR),
        putFirmware(`F${round}`, file.path),
      ]);
      await expectNoDanglingScripts();
    }
  });
});

describe('impor', () => {
  const payload = () =>
    validateImportCl({
      settings: settingsV2([{ brandId: brandIdOf('Mikrotik'), driver: 'mikrotik' }]),
      scripts: [{ path: 'a.rsc', text: 'isi', brandId: brandIdOf('Mikrotik') }],
      firmwares: [{ brandId: brandIdOf('Mikrotik'), code: 'AC', label: 'AC', scriptPath: 'a.rsc' }],
    });

  test('skrip yang dipindah selagi impor berjalan tidak ditautkan ke jalur lama', async () => {
    const file = await save('a.rsc', 'script');
    await putFirmware('AC', null);
    const restore = beforeNextBatch(env.DB, () => rename(file.id, 'b.rsc'));
    try {
      expect(await errorOf(importCountryLock(env, payload(), ACTOR))).toMatchObject({
        code: 'CONFLICT',
        stale: true,
      });
    } finally {
      restore();
    }
    expect((await listClFirmwares(env))[0]?.scriptPath).toBeNull();
    expect(await paths()).toEqual(['b.rsc']);
  });

  test('impor serentak dengan pindah tak meninggalkan jalur mati', async () => {
    const file = await save('a.rsc', 'script');
    await putFirmware('AC', null);
    const operation: ClOperation = {
      type: 'move',
      target: { kind: 'file', id: file.id },
      toArea: 'computer',
      toPath: 'b.rsc',
    };
    const { token } = await previewClOperation(env, operation);
    const results = await Promise.allSettled([
      importCountryLock(env, payload(), ACTOR),
      applyClOperation(env, { operation, token }, ACTOR),
    ]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    await expectNoDanglingScripts();
  });
});
