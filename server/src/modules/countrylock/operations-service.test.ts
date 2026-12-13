import { beforeEach, describe, expect, test } from 'bun:test';
import { app } from '@server/app';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { seedClFile } from '@server-test/countrylock-files';
import { settingsV2Json } from '@server-test/countrylock-settings';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import {
  CL_FOLDERS_MAX,
  CL_FOLDERS_MESSAGE,
  type ClArea,
  type ClFileRole,
} from '@shared/countrylock-bundle';
import {
  CL_BATCH_TARGETS_MAX,
  type ClBatchOperation,
  type ClOperation,
  type ClOperationTarget,
} from '@shared/countrylock-operations';
import { clBundleDetail, publishClBundle, validatePublishClBundle } from './bundle-service';
import { clFileHistory, getClFile, getClRevision, listClFiles, saveClFile } from './files-service';
import { listClFirmwares, saveClFirmware, validateSaveClFirmware } from './firmware-service';
import { createClFolder, listClFolders, validateCreateClFolder } from './folders-service';
import { sha256Hex } from './hash';
import {
  applyClBatch,
  applyClOperation,
  previewClBatch,
  previewClOperation,
  validateApplyClBatch,
  validateApplyClOperation,
  validateClBatch,
  validateClOperation,
} from './operations-service';
import { draftFingerprint, draftGuardStmts, ensureFolderStmts } from './repo';
import { validateSaveClFile } from './validate';

let env: TestEnv;
const ACTOR = { email: 'admin@gmail.com' };
const TOKEN = 't'.repeat(40);
const STALE = 'Data berubah sejak pratinjau. Periksa pratinjau yang baru.';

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

const mkdir = (area: ClArea, path: string) =>
  createClFolder(env, validateCreateClFolder({ area, path }), ACTOR);

const aFile = (id: string): ClOperationTarget => ({ kind: 'file', id });
const aFolder = (area: ClArea, path: string): ClOperationTarget => ({ kind: 'folder', area, path });
type Move = Extract<ClOperation, { type: 'move' }>;
const move = (
  target: ClOperationTarget,
  toArea: ClArea,
  toPath: string,
  extra: Partial<Move> = {},
): ClOperation => ({ type: 'move', target, toArea, toPath, ...extra });
const remove = (target: ClOperationTarget): ClOperation => ({ type: 'delete', target });

const preview = (operation: ClOperation) => previewClOperation(env, validateClOperation(operation));
const apply = (operation: ClOperation, token: string) =>
  applyClOperation(env, validateApplyClOperation({ operation, token }), ACTOR);
/** Pratinjau lalu langsung diterapkan. */
const run = async (operation: ClOperation) => apply(operation, (await preview(operation)).token);

const paths = async () =>
  (await listClFiles(env)).map((file) => `${file.role}:${file.path}`).sort();
const folders = async () => (await listClFolders(env)).map((f) => `${f.area}:${f.path}`);

/** Seluruh isi tabel yang boleh diubah operasi, untuk membuktikan "tidak ada yang berubah". */
async function snapshot(): Promise<unknown> {
  const read = async (sql: string) => (await env.DB.prepare(sql).all()).results;
  return {
    files: await read('SELECT * FROM cl_files ORDER BY id'),
    revisions: await read('SELECT * FROM cl_revisions ORDER BY id'),
    folders: await read('SELECT * FROM cl_folders ORDER BY id'),
    firmwares: await read('SELECT * FROM cl_firmwares ORDER BY id'),
    audit: await read('SELECT id FROM audit_log ORDER BY id'),
  };
}

const SCRIPT = ':put {ipTarget}\n/file print file=/temp/a.npk';

async function draft() {
  const router = await save('a.npk', 'router', 'biner pura-pura');
  const script = await save('mikrotik/AC.rsc', 'script', SCRIPT);
  const firmware = await putFirmware('AC', 'mikrotik/AC.rsc');
  return { router, script, firmware };
}

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-04T00:00:00.000Z'));
  await seedBrand(env, 'Mikrotik');
});

describe('penerapan', () => {
  test('rename berkas router: id tetap, riwayat berlanjut, skrip dapat revisi baru', async () => {
    const { router, script } = await draft();
    const operation = move(aFile(router.id), 'router', 'MT/b.npk');
    const shown = await preview(operation);
    expect(shown.token).toMatch(/^[0-9a-f]{64}$/);
    expect(shown.moves).toEqual([
      { fileId: router.id, from: 'a.npk', fromArea: 'router', to: 'MT/b.npk', toArea: 'router' },
    ]);
    env.clock.set(Date.parse('2026-12-04T01:00:00.000Z'));

    expect(await apply(operation, shown.token)).toEqual({ moved: 1, removed: 0, rewritten: 1 });

    const moved = await getClFile(env, { id: router.id });
    expect(moved).toMatchObject({
      path: 'MT/b.npk',
      headRev: 1,
      removed: false,
      updatedAt: '2026-12-04T01:00:00.000Z',
    });
    const rewritten = await getClFile(env, { id: script.id });
    expect(rewritten.headRev).toBe(2);
    expect(rewritten.text).toBe(':put {ipTarget}\n/file print file=/temp/MT/b.npk');
    expect(rewritten.sha256).toBe(await sha256Hex(rewritten.text ?? ''));
    expect(rewritten.updatedBy).toBe(ACTOR.email);
    const history = await clFileHistory(env, { id: script.id });
    expect(history.map((revision) => revision.seq)).toEqual([2, 1]);
    expect(history[0]?.message).toContain('/temp/a.npk → /temp/MT/b.npk');
    expect((await getClRevision(env, { id: script.id, seq: '1' })).text).toBe(SCRIPT);
    expect(await folders()).toEqual(['computer:mikrotik', 'router:MT']);
    // Berkas yang dipindah tetap bisa disimpan di jalur barunya.
    expect((await save('MT/b.npk', 'router', 'baru', 1)).id).toBe(router.id);
  });

  test('rename skrip: firmware mengikuti dan versinya naik', async () => {
    const { script, firmware } = await draft();
    env.clock.set(Date.parse('2026-12-04T01:00:00.000Z'));
    expect(await run(move(aFile(script.id), 'computer', 'mikrotik/XR.rsc'))).toEqual({
      moved: 1,
      removed: 0,
      rewritten: 0,
    });
    const [updated] = await listClFirmwares(env);
    expect(updated).toMatchObject({ id: firmware.id, scriptPath: 'mikrotik/XR.rsc' });
    expect(updated?.updatedAt).not.toBe(firmware.updatedAt);
  });

  test('skrip Komputer ke Router jump: peran berubah dan firmware dikosongkan', async () => {
    const { script } = await draft();
    await run(move(aFile(script.id), 'router', 'mikrotik/AC.rsc'));
    expect(await paths()).toEqual(['router:a.npk', 'router:mikrotik/AC.rsc']);
    expect((await listClFirmwares(env))[0]?.scriptPath).toBeNull();
    expect(await folders()).toEqual(['computer:mikrotik', 'router:mikrotik']);
  });

  test('teks Router jump ber-BOM pindah ke Komputer: revisi baru tanpa BOM dalam penerapan yang sama', async () => {
    const BOM = String.fromCharCode(0xfeff);
    const source = await save('a.cfg', 'router', `${BOM}:put 1`);
    const operation = move(aFile(source.id), 'computer', 'os/a.rsc');
    expect((await preview(operation)).warnings).toContain('os/a.rsc: BOM di awal dibuang');
    env.clock.set(Date.parse('2026-12-04T01:00:00.000Z'));

    expect(await run(operation)).toEqual({ moved: 1, removed: 0, rewritten: 1 });

    const moved = await getClFile(env, { id: source.id });
    expect(moved).toMatchObject({
      path: 'os/a.rsc',
      role: 'script',
      headRev: 2,
      text: ':put 1',
      size: 6,
      sha256: await sha256Hex(':put 1'),
    });
    const history = await clFileHistory(env, { id: source.id });
    expect(history.map((revision) => [revision.seq, revision.message])).toEqual([
      [2, 'BOM di awal dibuang'],
      [1, expect.any(String)],
    ]);
    expect((await getClRevision(env, { id: source.id, seq: '1' })).text).toBe(`${BOM}:put 1`);
    // Pindahnya tercatat dengan revisi lama, lalu revisi barunya di jalur baru.
    const audit = await env.DB.prepare(
      'SELECT action, `before` AS b, `after` AS a FROM audit_log WHERE target_id = ? AND ts = ? ORDER BY id',
    )
      .bind(source.id, '2026-12-04T01:00:00.000Z')
      .all<{ action: string; b: unknown; a: unknown }>();
    const json = (value: unknown): unknown =>
      typeof value === 'string' ? JSON.parse(value) : value;
    expect(audit.results.map((row) => [row.action, json(row.b), json(row.a)])).toMatchObject([
      [
        'countrylock.file_move',
        { path: 'a.cfg', role: 'router', seq: 1 },
        { path: 'os/a.rsc', role: 'script', seq: 1 },
      ],
      [
        'countrylock.file_save',
        { path: 'os/a.rsc', role: 'script', seq: 1 },
        { path: 'os/a.rsc', role: 'script', seq: 2 },
      ],
    ]);
  });

  test('timpa lewat pindah: tujuan ditandai terhapus dengan riwayat utuh', async () => {
    const source = await save('a.cfg', 'router', 'sumber');
    const target = await save('b.cfg', 'router', 'lama');
    await save('b.cfg', 'router', 'lama sekali', 1);
    const operation = move(aFile(source.id), 'router', 'b.cfg', {
      onFileClash: { [source.id]: 'overwrite' },
    });
    expect((await preview(operation)).overwritten).toEqual([
      { fileId: target.id, path: 'b.cfg', area: 'router' },
    ]);
    expect(await run(operation)).toEqual({ moved: 1, removed: 1, rewritten: 0 });
    expect(await paths()).toEqual(['router:b.cfg']);
    expect(await getClFile(env, { id: source.id })).toMatchObject({
      path: 'b.cfg',
      text: 'sumber',
      removed: false,
    });
    expect(await getClFile(env, { id: target.id })).toMatchObject({
      removed: true,
      text: 'lama sekali',
    });
    expect((await clFileHistory(env, { id: target.id })).map((r) => r.seq)).toEqual([2, 1]);
  });

  test('folder digabung ke induknya: jalur berantai tidak melanggar indeks unik', async () => {
    const top = await save('a/x.npk', 'router', 'satu');
    const middle = await save('a/b/x.npk', 'router', 'dua');
    const deep = await save('a/b/b/x.npk', 'router', 'tiga');
    const script = await save('s.rsc', 'script', '/temp/a/b/b/x.npk /temp/a/b/x.npk /temp/a/x.npk');
    expect(
      await run(
        move(aFolder('router', 'a/b'), 'router', 'a', {
          onFolderClash: 'merge',
          onFileClash: { [middle.id]: 'overwrite' },
        }),
      ),
    ).toEqual({ moved: 2, removed: 1, rewritten: 1 });
    const byId = new Map((await listClFiles(env)).map((file) => [file.id, file.path]));
    expect(byId.get(middle.id)).toBe('a/x.npk');
    expect(byId.get(deep.id)).toBe('a/b/x.npk');
    expect(byId.has(top.id)).toBe(false);
    expect((await getClFile(env, { id: script.id })).text).toBe(
      '/temp/a/b/x.npk /temp/a/x.npk /temp/a/x.npk',
    );
    expect(await folders()).toEqual(['router:a', 'router:a/b']);
  });

  test('rename folder hanya huruf besar/kecil mengganti folder, berkas, dan rujukan', async () => {
    const file = await save('mikrotik/ac/a.npk', 'router');
    await mkdir('router', 'mikrotik/kosong');
    const script = await save('s.rsc', 'script', '/temp/mikrotik/ac/a.npk');
    await run(move(aFolder('router', 'mikrotik'), 'router', 'MIKROTIK'));
    expect(await folders()).toEqual([
      'router:MIKROTIK',
      'router:MIKROTIK/ac',
      'router:MIKROTIK/kosong',
    ]);
    expect((await getClFile(env, { id: file.id })).path).toBe('MIKROTIK/ac/a.npk');
    expect((await getClFile(env, { id: script.id })).text).toBe('/temp/MIKROTIK/ac/a.npk');
  });

  test('hapus folder: berkas terhapus, folder hilang, firmware dikosongkan, induk tetap', async () => {
    const first = await save('os/dalam/a.rsc', 'script');
    await mkdir('computer', 'os/dalam/kosong');
    await putFirmware('AC', 'os/dalam/a.rsc');
    expect(await run(remove(aFolder('computer', 'os/dalam')))).toEqual({
      moved: 0,
      removed: 1,
      rewritten: 0,
    });
    expect(await paths()).toEqual([]);
    expect(await folders()).toEqual(['computer:os']);
    expect((await listClFirmwares(env))[0]?.scriptPath).toBeNull();
    expect((await getClFile(env, { id: first.id })).removed).toBe(true);
  });

  test('folder baru dari pemilih pohon: hanya yang di jalur tujuan dibuat dan diaudit', async () => {
    const file = await save('a.rsc', 'script');
    const operation = move(aFile(file.id), 'computer', 'baru/a.rsc', {
      createFolders: [
        { area: 'computer', path: 'baru' },
        { area: 'computer', path: 'lepas' },
        { area: 'router', path: 'lain/dalam' },
      ],
    });
    await run(operation);
    expect(await folders()).toEqual(['computer:baru']);
    expect(await paths()).toEqual(['script:baru/a.rsc']);
    const audit = await env.DB.prepare(
      "SELECT target FROM audit_log WHERE action = 'countrylock.folder_create' ORDER BY id",
    ).all<{ target: string }>();
    expect(audit.results.map((row) => row.target)).toEqual(['baru']);
  });

  test('berkas lama bernama melanggar dapat diganti nama', async () => {
    const id = await seedClFile(env, { path: 'a b.rsc', role: 'script', text: 'x' });
    await run(move(aFile(id), 'computer', 'a-b.rsc'));
    expect(await paths()).toEqual(['script:a-b.rsc']);
  });

  test('sasaran yang tak ada = NOT_FOUND', async () => {
    expect((await errorOf(preview(remove(aFile('tak-ada'))))).code).toBe('NOT_FOUND');
    expect((await errorOf(preview(remove(aFolder('router', 'tak-ada'))))).code).toBe('NOT_FOUND');
  });
});

describe('penolakan tanpa perubahan', () => {
  test('skrip disunting setelah pratinjau: ditolak CONFLICT dan tidak ada yang berubah', async () => {
    const { router, script } = await draft();
    const operation = move(aFile(router.id), 'router', 'b.npk');
    const { token } = await preview(operation);
    await save('mikrotik/AC.rsc', 'script', `${SCRIPT}\n:put 2`, script.headRev);
    const before = await snapshot();
    const failure = await errorOf(apply(operation, token));
    expect(failure).toMatchObject({ code: 'CONFLICT', stale: true, message: STALE });
    expect(await snapshot()).toEqual(before);
  });

  test('berkas baru, folder baru, atau firmware berubah setelah pratinjau = usang', async () => {
    const { router, firmware } = await draft();
    const operation = move(aFile(router.id), 'router', 'b.npk');
    const changes = [
      () => save('lain.npk', 'router'),
      () => mkdir('router', 'kosong'),
      () =>
        saveClFirmware(env, validateSaveClFirmware({ ...firmware, label: 'Label lain' }), ACTOR),
    ];
    for (const change of changes) {
      const { token } = await preview(operation);
      env.clock.set(env.clock.now() + 1000);
      await change();
      const before = await snapshot();
      expect((await errorOf(apply(operation, token))).message).toBe(STALE);
      expect(await snapshot()).toEqual(before);
    }
  });

  test('operasi atau pilihan yang berbeda dari pratinjau = usang', async () => {
    const source = await save('a.cfg', 'router', 'sumber');
    await save('b.cfg', 'router', 'tujuan');
    const { token } = await preview(
      move(aFile(source.id), 'router', 'b.cfg', { onFileClash: { [source.id]: 'rename' } }),
    );
    const before = await snapshot();
    const failure = await errorOf(
      apply(
        move(aFile(source.id), 'router', 'b.cfg', { onFileClash: { [source.id]: 'overwrite' } }),
        token,
      ),
    );
    expect(failure.message).toBe(STALE);
    expect(await snapshot()).toEqual(before);
  });

  test('operasi berpenghalang ditolak VALIDATION tanpa perubahan', async () => {
    const { router } = await draft();
    const settings = await save(
      'settings.json',
      'settings',
      settingsV2Json([{ brandId: brandIdOf('Mikrotik'), driver: 'mikrotik' }]),
    );
    for (const [operation, message] of [
      [move(aFile(router.id), 'router', 'a.png'), 'a.png ditolak: berkas gambar .png'],
      [
        remove(aFile(settings.id)),
        'settings.json tidak dapat dipindah, diganti nama, atau dihapus',
      ],
    ] as const) {
      const shown = await preview(operation);
      expect(shown.blockers).toEqual([message]);
      const before = await snapshot();
      expect(await errorOf(apply(operation, shown.token))).toMatchObject({
        code: 'VALIDATION',
        message,
      });
      expect(await snapshot()).toEqual(before);
    }
  });

  test('folder baru yang jalurnya berkas, tanpa perpindahan, ditolak VALIDATION (bukan basi)', async () => {
    // Berkas lama: `x` berkas sekaligus awalan jalur berkas lain.
    await seedClFile(env, { path: 'x', role: 'script', text: 'x' });
    const id = await seedClFile(env, { path: 'x/a.rsc', role: 'script', text: 'a' });
    const operation = move(aFile(id), 'computer', 'x/a.rsc', {
      createFolders: [{ area: 'computer', path: 'x' }],
    });
    const shown = await preview(operation);
    expect(shown.blockers).toEqual(['x: Jalur bentrok dengan berkas atau folder lain']);
    expect(await errorOf(apply(operation, shown.token))).toMatchObject({ code: 'VALIDATION' });
  });

  test('Timpa yang dilarang ditolak VALIDATION dengan alasannya', async () => {
    const source = await save('a.cfg', 'router', 'sumber');
    await save('s.rsc', 'script');
    const operation = move(aFile(source.id), 'router', 's.rsc', {
      onFileClash: { [source.id]: 'overwrite' },
    });
    const shown = await preview(operation);
    const message = 's.rsc: Nama sudah dipakai di area Komputer';
    expect(shown.blockers).toEqual([message]);
    const before = await snapshot();
    expect(await errorOf(apply(operation, shown.token))).toMatchObject({
      code: 'VALIDATION',
      message,
    });
    expect(await snapshot()).toEqual(before);
  });

  test('bentrok yang belum dipilih ditolak VALIDATION tanpa perubahan', async () => {
    const source = await save('a.cfg', 'router', 'sumber');
    await save('b.cfg', 'router', 'tujuan');
    const operation = move(aFile(source.id), 'router', 'b.cfg');
    const shown = await preview(operation);
    expect(shown.unresolved).toBe(1);
    const before = await snapshot();
    expect((await errorOf(apply(operation, shown.token))).code).toBe('VALIDATION');
    expect(await snapshot()).toEqual(before);
  });
});

describe('folder: id, audit, dan batas', () => {
  const idsByPath = async () =>
    new Map((await listClFolders(env)).map((item) => [`${item.area}:${item.path}`, item.id]));
  const folderAudit = async () =>
    (
      await env.DB.prepare(
        "SELECT action, target, target_id FROM audit_log WHERE action LIKE 'countrylock.folder%' AND actor = ? AND ts = ? ORDER BY action, target",
      )
        .bind(ACTOR.email, new Date(env.clock.now()).toISOString())
        .all<{ action: string; target: string; target_id: string }>()
    ).results;
  const later = () => env.clock.set(env.clock.now() + 60_000);

  test('folder yang dipindah mempertahankan id; subfolder dan folder otomatis ikut tercatat', async () => {
    await save('a/sub/x.rsc', 'script');
    const before = await idsByPath();
    later();
    await run(move(aFolder('computer', 'a'), 'computer', 'p/q'));
    const after = await idsByPath();
    expect(after.get('computer:p/q')).toBe(before.get('computer:a') as string);
    expect(after.get('computer:p/q/sub')).toBe(before.get('computer:a/sub') as string);
    expect(await folderAudit()).toEqual([
      {
        action: 'countrylock.folder_create',
        target: 'p',
        target_id: after.get('computer:p') ?? '',
      },
      {
        action: 'countrylock.folder_move',
        target: 'p/q',
        target_id: before.get('computer:a') ?? '',
      },
      {
        action: 'countrylock.folder_move',
        target: 'p/q/sub',
        target_id: before.get('computer:a/sub') ?? '',
      },
    ]);
  });

  test('pindah antar area mempertahankan id dan berpindah area', async () => {
    await mkdir('computer', 'a');
    const before = await idsByPath();
    later();
    await run(move(aFolder('computer', 'a'), 'router', 'a'));
    expect(await idsByPath()).toEqual(new Map([['router:a', before.get('computer:a') as string]]));
  });

  test('folder yang melebur dan yang dihapus dicatat folder_remove dengan idnya', async () => {
    await mkdir('computer', 'a/sub');
    await mkdir('computer', 'b/sub');
    const before = await idsByPath();
    later();
    await run(move(aFolder('computer', 'a'), 'computer', 'b', { onFolderClash: 'merge' }));
    expect(await folderAudit()).toEqual([
      {
        action: 'countrylock.folder_remove',
        target: 'a',
        target_id: before.get('computer:a') ?? '',
      },
      {
        action: 'countrylock.folder_remove',
        target: 'a/sub',
        target_id: before.get('computer:a/sub') ?? '',
      },
    ]);
    later();
    await run(remove(aFolder('computer', 'b')));
    expect(await folderAudit()).toEqual([
      {
        action: 'countrylock.folder_remove',
        target: 'b',
        target_id: before.get('computer:b') ?? '',
      },
      {
        action: 'countrylock.folder_remove',
        target: 'b/sub',
        target_id: before.get('computer:b/sub') ?? '',
      },
    ]);
  });

  test('melewati batas folder: penghalang di pratinjau dan VALIDATION di penerapan', async () => {
    const file = await save('a.rsc', 'script');
    // Berkas lama yang folder induknya tak punya baris.
    const implicit = await seedClFile(env, { path: 'g/b.rsc', role: 'script', text: 'b' });
    // Disisipkan sekaligus: dibuat satu per satu lewat layanan memakan hampir seluruh batas waktu tes.
    const names = Array.from({ length: CL_FOLDERS_MAX }, (_, index) => `f${index}`);
    const now = new Date(env.clock.now()).toISOString();
    await env.DB.batch(ensureFolderStmts(env.DB, 'computer', names, now));
    for (const operation of [
      move(aFile(file.id), 'computer', 'baru/a.rsc'),
      move(aFile(implicit), 'computer', 'g/b.rsc', {
        createFolders: [{ area: 'computer', path: 'g' }],
      }),
    ]) {
      const shown = await preview(operation);
      expect(shown.blockers).toEqual([CL_FOLDERS_MESSAGE]);
      const before = await snapshot();
      expect(await errorOf(apply(operation, shown.token))).toMatchObject({
        code: 'VALIDATION',
        message: CL_FOLDERS_MESSAGE,
      });
      expect(await snapshot()).toEqual(before);
    }
    // Rename tak menambah folder, jadi tetap boleh di batas.
    expect(await run(move(aFolder('computer', 'f0'), 'computer', 'lain'))).toEqual({
      moved: 0,
      removed: 0,
      rewritten: 0,
    });
  });
});

describe('balapan', () => {
  test('dua penerapan serentak dengan penanda sama: tepat satu berhasil', async () => {
    const { router } = await draft();
    const operation = move(aFile(router.id), 'router', 'b.npk');
    const { token } = await preview(operation);
    const results = await Promise.allSettled([apply(operation, token), apply(operation, token)]);
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as Failure] : []));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ code: 'CONFLICT', stale: true, message: STALE });
    expect(await paths()).toEqual(['router:b.npk', 'script:mikrotik/AC.rsc']);
    expect((await listClFiles(env)).find((file) => file.role === 'script')?.headRev).toBe(2);
  });

  test('penerapan serentak dengan penyimpanan skrip yang diubahnya: tepat satu berhasil', async () => {
    const { router, script } = await draft();
    for (let round = 0; round < 3; round++) {
      const current = await getClFile(env, { id: script.id });
      const operation = move(aFile(router.id), 'router', `putaran-${round}.npk`);
      const { token } = await preview(operation);
      const results = await Promise.allSettled([
        apply(operation, token),
        save('mikrotik/AC.rsc', 'script', `${current.text}\n:put ${round}`, current.headRev),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      // Rujukan selalu menunjuk jalur berkas yang tersimpan, siapa pun pemenangnya.
      const { path } = await getClFile(env, { id: router.id });
      expect((await getClFile(env, { id: script.id })).text).toContain(`/temp/${path}`);
    }
  });

  test('penerapan serentak dengan berkas baru di jalur tujuan: tepat satu berhasil', async () => {
    const source = await save('a.npk', 'router', 'sumber');
    const operation = move(aFile(source.id), 'router', 'b.npk');
    const { token } = await preview(operation);
    const results = await Promise.allSettled([
      apply(operation, token),
      save('b.npk', 'router', 'baru'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await paths()).filter((p) => p === 'router:b.npk')).toHaveLength(1);
  });

  test('rename murni mengubah sidik jari draf', async () => {
    const router = await save('a.npk', 'router');
    const script = await save('x.rsc', 'script');
    for (const operation of [
      move(aFile(router.id), 'router', 'b.npk'),
      // Hanya perannya yang berubah: jalur, revisi, dan isi sama.
      move(aFile(script.id), 'router', 'x.rsc'),
    ]) {
      const before = await draftFingerprint(env.DB);
      expect(await run(operation)).toEqual({ moved: 1, removed: 0, rewritten: 0 });
      expect((await draftFingerprint(env.DB)).files).not.toBe(before.files);
      // Penerbitan yang memegang sidik jari lama digagalkan penjaganya.
      expect(await errorOf(env.DB.batch(draftGuardStmts(env.DB, before)))).toMatchObject({
        kind: 'out_of_range',
      });
    }
  });
});

describe('bundel terbit', () => {
  test('bundel terbit sebelum rename tetap sama dan teksnya terunduh', async () => {
    env.DESKTOP_CATALOG_TOKEN = TOKEN;
    await save(
      'settings.json',
      'settings',
      settingsV2Json([{ brandId: brandIdOf('Mikrotik'), driver: 'mikrotik' }]),
    );
    const { router, script } = await draft();
    await publishClBundle(env, validatePublishClBundle({ note: 'awal' }), ACTOR);
    const before = await clBundleDetail(env, { number: '1' });

    await run(move(aFile(script.id), 'computer', 'lain/XR.rsc'));
    await run(move(aFile(router.id), 'router', 'fw/b.npk'));

    expect(await clBundleDetail(env, { number: '1' })).toEqual(before);
    const response = await app.request(
      `https://qc.test/api/desktop/countrylock/files/${await sha256Hex(SCRIPT)}`,
      { headers: { authorization: `Bearer ${TOKEN}` } },
      env,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(SCRIPT);
  });
});

describe('validasi masukan', () => {
  const valid = { type: 'move', target: { kind: 'file', id: 'f1' }, toArea: 'router', toPath: 'a' };

  test.each([
    ['bukan objek', null],
    ['jenis tak dikenal', { ...valid, type: 'copy' }],
    ['sasaran hilang', { ...valid, target: undefined }],
    ['id sasaran terlalu panjang', { ...valid, target: { kind: 'file', id: 'i'.repeat(101) } }],
    ['area folder tak dikenal', { ...valid, target: { kind: 'folder', area: 'x', path: 'a' } }],
    ['jalur folder kosong', { ...valid, target: { kind: 'folder', area: 'router', path: '' } }],
    ['toPath bukan teks', { ...valid, toPath: 1 }],
    ['toPath terlalu panjang', { ...valid, toPath: 'a'.repeat(201) }],
    ['toArea tak dikenal', { ...valid, toArea: 'x' }],
    ['pilihan folder tak dikenal', { ...valid, onFolderClash: 'overwrite' }],
    ['pilihan berkas bukan objek', { ...valid, onFileClash: ['overwrite'] }],
    ['pilihan berkas tak dikenal', { ...valid, onFileClash: { f1: 'merge' } }],
    [
      'pilihan berkas terlalu banyak',
      {
        ...valid,
        onFileClash: Object.fromEntries(Array.from({ length: 401 }, (_, i) => [`f${i}`, 'rename'])),
      },
    ],
    [
      'folder baru terlalu banyak',
      {
        ...valid,
        createFolders: Array.from({ length: 51 }, () => ({ area: 'router', path: 'a' })),
      },
    ],
    ['folder baru cacat', { ...valid, createFolders: [{ area: 'router' }] }],
  ])('%s ditolak VALIDATION', (_name, input) => {
    expect(() => validateClOperation(input)).toThrow(
      expect.objectContaining({ code: 'VALIDATION' }),
    );
  });

  test('hapus tidak membawa field pindah; penanda harus 64 heksadesimal', () => {
    expect(validateClOperation({ ...valid, type: 'delete' })).toEqual({
      type: 'delete',
      target: { kind: 'file', id: 'f1' },
    });
    expect(() => validateApplyClOperation({ operation: valid, token: 'x' })).toThrow();
    expect(validateApplyClOperation({ operation: valid, token: 'a'.repeat(64) }).operation).toEqual(
      valid as ClOperation,
    );
  });
});

describe('rute REST clOps', () => {
  type Reply = { ok: boolean; data?: { token?: string }; error?: { code: string } };

  test('view = FORBIDDEN; edit boleh; tercatat di audit ber-targetId', async () => {
    await seedRole(env, { id: 'r-e', name: 'CL edit', permissions: { countrylock: 'edit' } });
    await seedRole(env, { id: 'r-v', name: 'CL view', permissions: { countrylock: 'view' } });
    await seedUser(env, { id: 'u-e', email: 'cl-edit@gmail.com', roleIds: ['r-e'] });
    await seedUser(env, { id: 'u-v', email: 'cl-view@gmail.com', roleIds: ['r-v'] });
    const loose = await save('lepas.npk', 'router');
    await save('fw/a.npk', 'router');
    const folderIds = new Map((await listClFolders(env)).map((f) => [f.path, f.id]));
    const call = async (email: string, id: string, input: unknown) =>
      (await restCall(env, email, id, input)) as Reply;
    const through = async (operation: ClOperation) => {
      const shown = await call('cl-edit@gmail.com', 'clOps.preview', operation);
      const token = shown.data?.token ?? '';
      expect(
        (await call('cl-view@gmail.com', 'clOps.apply', { operation, token })).error?.code,
      ).toBe('FORBIDDEN');
      expect((await call('cl-edit@gmail.com', 'clOps.apply', { operation, token })).ok).toBe(true);
    };

    expect(
      (await call('cl-view@gmail.com', 'clOps.preview', remove(aFile(loose.id)))).error?.code,
    ).toBe('FORBIDDEN');
    await through(move(aFile(loose.id), 'router', 'pindah.npk'));
    await through(move(aFolder('router', 'fw'), 'router', 'fw2'));
    const renamedFolderId = (await listClFolders(env)).find((f) => f.path === 'fw2')?.id ?? '';
    await through(remove(aFolder('router', 'fw2')));
    await through(remove(aFile(loose.id)));

    const rows = (
      await env.DB.prepare(
        "SELECT action, target, target_id FROM audit_log WHERE actor = 'cl-edit@gmail.com' ORDER BY id",
      ).all<{ action: string; target: string; target_id: string }>()
    ).results;
    for (const row of rows) expect(row.target_id, row.action).toHaveLength(26);
    const of = (action: string) => rows.filter((row) => row.action === action);
    expect(of('countrylock.file_move').map((row) => row.target)).toEqual([
      'pindah.npk',
      'fw2/a.npk',
    ]);
    expect(of('countrylock.file_move')[0]?.target_id).toBe(loose.id);
    expect(of('countrylock.folder_move')).toMatchObject([
      { target: 'fw2', target_id: folderIds.get('fw') },
    ]);
    expect(of('countrylock.folder_remove')).toMatchObject([
      { target: 'fw2', target_id: renamedFolderId },
    ]);
    expect(of('countrylock.file_remove').map((row) => row.target)).toEqual([
      'fw2/a.npk',
      'pindah.npk',
    ]);
  });

  test('skrip yang ditulis ulang dan firmware yang berubah ikut tercatat', async () => {
    const { router, script, firmware } = await draft();
    await run(move(aFile(router.id), 'router', 'b.npk'));
    await run(move(aFile(script.id), 'computer', 'XR.rsc'));
    const rows = (
      await env.DB.prepare(
        'SELECT action, target_id FROM audit_log WHERE target_id IN (?, ?) ORDER BY id',
      )
        .bind(script.id, firmware.id)
        .all<{ action: string; target_id: string }>()
    ).results.map((row) => `${row.action}:${row.target_id === script.id ? 'skrip' : 'firmware'}`);
    expect(rows).toEqual([
      'countrylock.file_save:skrip',
      'countrylock.firmware_save:firmware',
      'countrylock.file_save:skrip',
      'countrylock.firmware_save:firmware',
      'countrylock.file_move:skrip',
    ]);
  });
});

describe('operasi massal', () => {
  const previewMany = (operation: ClBatchOperation) =>
    previewClBatch(env, validateClBatch(operation));
  const applyMany = (operation: ClBatchOperation, token: string) =>
    applyClBatch(env, validateApplyClBatch({ operation, token }), ACTOR);
  const moveMany = (ids: string[], toFolder: string): ClBatchOperation => ({
    type: 'move',
    targets: ids.map(aFile),
    toArea: 'router',
    toFolder,
  });

  async function pair() {
    const a = await save('a.npk', 'router', 'isi a');
    const b = await save('b.npk', 'router', 'isi b');
    const script = await save('mikrotik/AC.rsc', 'script', ':put /temp/a.npk\n:put /temp/b.npk');
    return { a, b, script };
  }

  test('diterapkan sekali: satu revisi skrip dan satu audit per berkas', async () => {
    const { a, b, script } = await pair();
    const operation = moveMany([a.id, b.id], 'MT');
    const shown = await previewMany(operation);
    expect(shown.folderClashes).toEqual([]);
    expect(shown.skipped).toEqual([]);
    env.clock.set(Date.parse('2026-12-04T01:00:00.000Z'));

    expect(await applyMany(operation, shown.token)).toEqual({ moved: 2, removed: 0, rewritten: 1 });

    expect(await paths()).toEqual(['router:MT/a.npk', 'router:MT/b.npk', 'script:mikrotik/AC.rsc']);
    expect(await getClFile(env, { id: script.id })).toMatchObject({
      headRev: 2,
      text: ':put /temp/MT/a.npk\n:put /temp/MT/b.npk',
    });
    const rows = (
      await env.DB.prepare(
        "SELECT action, target_id FROM audit_log WHERE ts = ? AND action = 'countrylock.file_move' ORDER BY target",
      )
        .bind('2026-12-04T01:00:00.000Z')
        .all<{ action: string; target_id: string }>()
    ).results;
    expect(rows.map((row) => row.target_id)).toEqual([a.id, b.id]);
  });

  test('hapus massal menghapus semua sasaran dan barisnya foldernya', async () => {
    await pair();
    await save('MT/c.npk', 'router', 'isi c');
    const loose = await save('lepas.npk', 'router', 'isi');
    const operation: ClBatchOperation = {
      type: 'delete',
      targets: [aFile(loose.id), aFolder('router', 'MT')],
    };
    const shown = await previewMany(operation);

    expect(await applyMany(operation, shown.token)).toMatchObject({ moved: 0, removed: 2 });

    expect(await paths()).toEqual(['router:a.npk', 'router:b.npk', 'script:mikrotik/AC.rsc']);
    expect(await folders()).not.toContain('router:MT');
  });

  test('data berubah sejak pratinjau = galat basi tanpa perubahan', async () => {
    const { a, b } = await pair();
    const operation = moveMany([a.id, b.id], 'MT');
    const shown = await previewMany(operation);
    await save('baru.npk', 'router', 'isi baru');
    const before = await snapshot();

    expect(await errorOf(applyMany(operation, shown.token))).toMatchObject({
      stale: true,
      message: STALE,
    });
    expect(await snapshot()).toEqual(before);
  });

  test('bentrok belum dipilih = VALIDATION tanpa perubahan', async () => {
    const { a } = await pair();
    await save('MT/a.npk', 'router', 'penghuni');
    const operation = moveMany([a.id], 'MT');
    const shown = await previewMany(operation);
    expect(shown.unresolved).toBe(1);
    const before = await snapshot();

    expect(await errorOf(applyMany(operation, shown.token))).toMatchObject({ code: 'VALIDATION' });
    expect(await snapshot()).toEqual(before);
  });

  const valid = {
    type: 'move',
    targets: [{ kind: 'file', id: 'f1' }],
    toArea: 'router',
    toFolder: '',
  };
  const control = String.fromCharCode(1);

  test('tujuan / sah', () => {
    expect(validateClBatch(valid)).toEqual(valid as ClBatchOperation);
  });

  test.each([
    ['sasaran bukan daftar', { ...valid, targets: { kind: 'file', id: 'f1' } }],
    ['sasaran kosong', { ...valid, targets: [] }],
    [
      'sasaran terlalu banyak',
      { ...valid, targets: Array.from({ length: CL_BATCH_TARGETS_MAX + 1 }, () => aFile('f1')) },
    ],
    ['satu sasaran rusak', { ...valid, targets: [aFile('f1'), { kind: 'folder', area: 'x' }] }],
    ['folder tujuan bukan teks', { ...valid, toFolder: 1 }],
    ['folder tujuan terlalu panjang', { ...valid, toFolder: 'a'.repeat(201) }],
    ['pilihan folder bukan peta', { ...valid, onFolderClash: 'merge' }],
    ['pilihan folder tak dikenal', { ...valid, onFolderClash: { k: 'overwrite' } }],
    ['kunci folder terlalu panjang', { ...valid, onFolderClash: { ['k'.repeat(421)]: 'merge' } }],
    ['pilihan berkas tak dikenal', { ...valid, onFileClash: { f1: 'merge' } }],
    ['karakter kontrol di id sasaran', { ...valid, targets: [aFile(`f${control}`)] }],
    ['karakter kontrol di jalur sasaran', { ...valid, targets: [aFolder('router', control)] }],
    ['karakter kontrol di folder tujuan', { ...valid, toFolder: control }],
    ['karakter kontrol di kunci pilihan', { ...valid, onFolderClash: { [control]: 'merge' } }],
    [
      'karakter kontrol di folder baru',
      { ...valid, createFolders: [{ area: 'router', path: control }] },
    ],
  ])('%s ditolak', (_name, input) => {
    expect(() => validateClBatch(input)).toThrow();
  });

  test('REST: view = FORBIDDEN, tubuh tak sah = VALIDATION, edit boleh', async () => {
    type Reply = { ok: boolean; data?: { token?: string }; error?: { code: string } };
    await seedRole(env, { id: 'r-e', name: 'CL edit', permissions: { countrylock: 'edit' } });
    await seedRole(env, { id: 'r-v', name: 'CL view', permissions: { countrylock: 'view' } });
    await seedUser(env, { id: 'u-e', email: 'cl-edit@gmail.com', roleIds: ['r-e'] });
    await seedUser(env, { id: 'u-v', email: 'cl-view@gmail.com', roleIds: ['r-v'] });
    const { a } = await pair();
    const call = async (email: string, id: string, input: unknown) =>
      (await restCall(env, email, id, input)) as Reply;
    const operation = moveMany([a.id], 'MT');

    expect((await call('cl-view@gmail.com', 'clOps.previewBatch', operation)).error?.code).toBe(
      'FORBIDDEN',
    );
    expect(
      (await call('cl-edit@gmail.com', 'clOps.previewBatch', { ...operation, targets: [] })).error
        ?.code,
    ).toBe('VALIDATION');
    const token = (await call('cl-edit@gmail.com', 'clOps.previewBatch', operation)).data?.token;
    expect(
      (await call('cl-view@gmail.com', 'clOps.applyBatch', { operation, token })).error?.code,
    ).toBe('FORBIDDEN');
    expect((await call('cl-edit@gmail.com', 'clOps.applyBatch', { operation, token })).ok).toBe(
      true,
    );
  });
});
