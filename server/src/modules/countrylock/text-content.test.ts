import { beforeEach, describe, expect, test } from 'bun:test';
import { seedClBinaryFile } from '@server-test/countrylock-files';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { CL_TEXT_MAX_BYTES } from '@shared/countrylock-bundle';
import { startScheduler } from '../../jobs/runner';
import { clFileHistory, getClFile, getClRevision, listClFiles, saveClFile } from './files-service';
import { sha256Hex } from './hash';
import { decodeClText } from './text-content';
import { upgradeClTextFiles } from './text-upgrade';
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
const encode = (text: string) => new TextEncoder().encode(text);
// BOM, CRLF, huruf non-ASCII, tab, dan tanpa baris akhir: semuanya harus tersimpan apa adanya.
const AWKWARD = encode('\uFEFFhostname=a\r\n\tnama=é\r\nakhir');
const BINARY = Uint8Array.from([0, 1, 2, 3]);
const NOT_UTF8 = Uint8Array.from([0x61, 0xff, 0xfe, 0x62]);

type Failure = { code?: string; message: string };

async function errorOf(promise: Promise<unknown>): Promise<Failure> {
  return promise.then(
    () => {
      throw new Error('seharusnya gagal');
    },
    (error: Failure) => error,
  );
}

async function start(path: string, bytes: Uint8Array) {
  return startClUpload(
    env,
    validateStartClUpload({
      path,
      role: 'router',
      size: bytes.length,
      sha256: await sha256Hex(bytes),
    }),
    ACTOR,
  );
}

async function send(path: string, bytes: Uint8Array) {
  const session = await start(path, bytes);
  await putClUploadChunk(
    env,
    validateChunkClUpload({ id: session.uploadId, idx: '0', bytes }),
    ACTOR,
  );
  return session.uploadId;
}

const finish = (id: string) => finishClUpload(env, validateFinishClUpload({ id }), ACTOR);

const upload = async (path: string, bytes: Uint8Array) => finish(await send(path, bytes));

const driveCalls = (action: string) =>
  env.BRIDGE.calls.filter((call) => call.action === action).length;

const textOf = async (id: string) => (await getClFile(env, { id })).text;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-04T00:00:00.000Z'));
});

describe('decodeClText', () => {
  test('UTF-8 sah dibaca tanpa membuang BOM atau mengubah akhir baris', () => {
    const text = decodeClText(AWKWARD);
    expect(text?.startsWith('\uFEFF')).toBe(true);
    expect(encode(text ?? '')).toEqual(AWKWARD);
  });

  test('bukan UTF-8, berkarakter kontrol, atau lebih dari 200 KB = bukan teks', () => {
    expect(decodeClText(NOT_UTF8)).toBeNull();
    expect(decodeClText(BINARY)).toBeNull();
    expect(decodeClText(new Uint8Array(CL_TEXT_MAX_BYTES + 1).fill(0x61))).toBeNull();
    expect(decodeClText(new Uint8Array(CL_TEXT_MAX_BYTES).fill(0x61))).not.toBeNull();
  });
});

describe('jenis hasil unggahan ditentukan isinya', () => {
  test('unggahan baru berisi teks menjadi berkas teks router, byte demi byte, tanpa Drive', async () => {
    const file = await upload('ubnt/system.M.cfg', AWKWARD);
    expect(file).toMatchObject({
      role: 'router',
      kind: 'text',
      headRev: 1,
      size: AWKWARD.length,
      sha256: await sha256Hex(AWKWARD),
    });
    const text = await textOf(file.id);
    expect(encode(text ?? '')).toEqual(AWKWARD);
    expect(await sha256Hex(text ?? '')).toBe(file.sha256);
    expect(driveCalls('uploadFile')).toBe(0);
  });

  test.each([
    ['karakter kontrol', BINARY],
    ['bukan UTF-8', NOT_UTF8],
    ['lebih dari 200 KB', new Uint8Array(CL_TEXT_MAX_BYTES + 1).fill(0x61)],
  ])('unggahan baru %s tetap biner di Drive', async (_nama, bytes) => {
    const file = await upload('a.cfg', bytes);
    expect(file.kind).toBe('binary');
    expect(await textOf(file.id)).toBeNull();
    expect(driveCalls('uploadFile')).toBe(1);
  });

  test('berkas teks boleh diganti unggahan teks: revisi teks baru', async () => {
    const first = await upload('a.cfg', encode('satu'));
    env.clock.set(Date.parse('2026-12-04T01:00:00.000Z'));
    const second = await upload('a.cfg', AWKWARD);
    expect(second).toMatchObject({ id: first.id, kind: 'text', headRev: 2 });
    expect(encode((await textOf(first.id)) ?? '')).toEqual(AWKWARD);
    expect((await getClRevision(env, { id: first.id, seq: '1' })).text).toBe('satu');
  });

  test('berkas teks yang dibuat lewat editor juga dapat diganti unggahan teks', async () => {
    const made = await saveClFile(
      env,
      validateSaveClFile({ path: 'b.cfg', role: 'router', text: 'lama' }),
      ACTOR,
    );
    expect(await upload('b.cfg', encode('baru'))).toMatchObject({ id: made.id, headRev: 2 });
    expect(await textOf(made.id)).toBe('baru');
  });

  test('berkas teks diganti isi bukan teks = VALIDATION, sesi dibatalkan, berkas tetap', async () => {
    const file = await upload('a.cfg', encode('satu'));
    const id = await send('a.cfg', BINARY);
    expect((await errorOf(finish(id))).code).toBe('VALIDATION');
    const session = await env.DB.prepare('SELECT state FROM cl_uploads WHERE id = ?')
      .bind(id)
      .first<{ state: string }>();
    expect(session?.state).toBe('aborted');
    expect((await listClFiles(env))[0]).toMatchObject({ id: file.id, kind: 'text', headRev: 1 });
    expect(driveCalls('uploadFile')).toBe(0);
  });

  test('berkas biner tetap biner walau penggantinya teks', async () => {
    const file = await upload('a.npk', BINARY);
    expect(await upload('a.npk', encode('teks'))).toMatchObject({
      id: file.id,
      kind: 'binary',
      headRev: 2,
    });
    expect(await textOf(file.id)).toBeNull();
  });

  test('unggahan tak dapat mengganti skrip (peran tak berubah)', async () => {
    await saveClFile(env, validateSaveClFile({ path: 's.rsc', role: 'script', text: 'a' }), ACTOR);
    expect((await errorOf(start('s.rsc', encode('b')))).code).toBe('VALIDATION');
  });
});

describe('upgradeClTextFiles', () => {
  test('biner yang seluruh revisinya teks menjadi teks; id, jalur, riwayat, dan waktu tetap; idempoten', async () => {
    const id = await seedClBinaryFile(env, { path: 'ubnt/system.cfg', revisions: [BINARY] });
    const textId = await seedClBinaryFile(env, {
      path: 'ubnt/system.M.cfg',
      revisions: [encode('lama'), AWKWARD],
    });
    const before = (await listClFiles(env)).find((file) => file.id === textId);
    env.clock.set(Date.parse('2026-12-05T00:00:00.000Z'));
    expect(await upgradeClTextFiles(env)).toEqual({ converted: 1 });
    const after = (await listClFiles(env)).find((file) => file.id === textId);
    expect(after).toEqual({ ...before, kind: 'text' } as typeof after);
    expect(encode((await textOf(textId)) ?? '')).toEqual(AWKWARD);
    expect((await getClRevision(env, { id: textId, seq: '1' })).text).toBe('lama');
    expect(await clFileHistory(env, { id: textId })).toHaveLength(2);
    expect((await listClFiles(env)).find((file) => file.id === id)?.kind).toBe('binary');
    const audit = await env.DB.prepare(
      "SELECT actor, target_id FROM audit_log WHERE action = 'countrylock.file_text'",
    ).all<{ actor: string; target_id: string }>();
    expect(audit.results).toEqual([{ actor: 'system', target_id: textId }]);

    // Putaran berikutnya tak membaca Drive lagi, juga untuk biner kecil sejati.
    const downloads = driveCalls('downloadFile');
    expect(await upgradeClTextFiles(env)).toEqual({ converted: 0 });
    expect(driveCalls('downloadFile')).toBe(downloads);
  });

  test('satu revisi bukan teks menahan seluruh berkas sebagai biner', async () => {
    const id = await seedClBinaryFile(env, {
      path: 'campur.cfg',
      revisions: [BINARY, encode('teks')],
    });
    expect(await upgradeClTextFiles(env)).toEqual({ converted: 0 });
    expect((await listClFiles(env))[0]).toMatchObject({ id, kind: 'binary' });
    const downloads = driveCalls('downloadFile');
    await upgradeClTextFiles(env);
    expect(driveCalls('downloadFile')).toBe(downloads);
  });

  test('revisi di atas 200 KB: Drive tak dibaca sama sekali', async () => {
    await seedClBinaryFile(env, {
      path: 'besar.bin',
      revisions: [new Uint8Array(CL_TEXT_MAX_BYTES + 1).fill(0x61)],
    });
    expect(await upgradeClTextFiles(env)).toEqual({ converted: 0 });
    expect(driveCalls('downloadFile')).toBe(0);
  });

  test('Drive gagal: tak melempar, dilewati, dan dicoba lagi pada putaran berikutnya', async () => {
    await seedClBinaryFile(env, { path: 'a.cfg', revisions: [encode('a')] });
    env.BRIDGE.failNext('downloadFile', new Error('Drive mati'));
    expect(await upgradeClTextFiles(env)).toEqual({ converted: 0 });
    expect((await listClFiles(env))[0]?.kind).toBe('binary');
    expect(await upgradeClTextFiles(env)).toEqual({ converted: 1 });
  });

  test('dijalankan penjadwal server', async () => {
    await seedClBinaryFile(env, { path: 'a.cfg', revisions: [encode('a')] });
    const stop = startScheduler(env, { intervalMs: 60_000 });
    try {
      const deadline = Date.now() + 15_000;
      while ((await listClFiles(env))[0]?.kind !== 'text' && Date.now() < deadline) {
        await Bun.sleep(100);
      }
    } finally {
      await stop();
    }
    expect((await listClFiles(env))[0]?.kind).toBe('text');
  });
});

describe('karakter tersembunyi dan jenis berkas (spek 2026-12-04 §7.6 dan §7.10)', () => {
  const HIDDEN = encode('hostname=a\u200Bb');

  test('bukan teks, sedangkan BOM di awal tetap teks', () => {
    expect(decodeClText(HIDDEN)).toBeNull();
    expect(decodeClText(encode('\uFEFFa'))).toBe('\uFEFFa');
  });

  test('biner lama yang memuatnya tidak diubah menjadi teks', async () => {
    const id = await seedClBinaryFile(env, { path: 'ubnt/lama.cfg', revisions: [HIDDEN] });
    expect(await upgradeClTextFiles(env)).toEqual({ converted: 0 });
    expect((await listClFiles(env))[0]).toMatchObject({ id, kind: 'binary' });
  });

  test('unggahan router yang memuatnya disimpan biner; berkas teks tidak menerimanya', async () => {
    expect((await upload('os/rahasia.cfg', HIDDEN)).kind).toBe('binary');
    expect((await upload('os/teks.cfg', encode('bersih'))).kind).toBe('text');
    const failure = await errorOf(upload('os/teks.cfg', HIDDEN));
    expect(failure.code).toBe('VALIDATION');
    expect(failure.message).toContain('karakter tersembunyi');
  });
});
