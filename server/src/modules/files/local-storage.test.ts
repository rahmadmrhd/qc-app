// Penyimpanan berkas lokal (`FILES_STORAGE_DEFAULT=local`) dan `?size=`: unggah, baca, hapus, varian ukuran.
import { beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createLocalFileStore } from '@server/core/file-store';
import type { UserContext } from '@server/modules/access/context';
import { loadUserContext } from '@server/modules/access/context';
import { captureAppErrorAsync } from '@server-test/errors';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { isUlid } from '@shared/ids';
import sharp from 'sharp';
import * as resizeModule from './resize';
import { deleteFiles, readFile, uploadFile } from './service';
import { validateUploadFile } from './validate';

setDefaultTimeout(60_000);

const VIEWER = { email: 'admin@gmail.com', itemBuIds: null, canReadStickerFiles: true } as const;

let env: TestEnv;
let admin: UserContext;

const pngOf = (width: number, height: number): Promise<Uint8Array> =>
  sharp({ create: { width, height, channels: 3, background: '#336699' } })
    .png()
    .toBuffer()
    .then((buffer) => new Uint8Array(buffer));

async function setup(overrides: Parameters<typeof createTestEnv>[0] = {}) {
  env = await createTestEnv({ FILES_STORAGE_DEFAULT: 'local', FILE_CACHE: null, ...overrides });
  const ctx = await loadUserContext(env, 'admin@gmail.com');
  if (!ctx) throw new Error('admin hilang');
  admin = ctx;
}

async function uploadPng(width = 2000, height = 1000) {
  const bytes = await pngOf(width, height);
  const saved = await uploadFile(
    env,
    validateUploadFile({ mime: 'image/png', bytes, width, height }),
    admin,
  );
  return { saved, bytes };
}

/** Berkas sudah di tangan pemilik (agar `readFile` memeriksa aturan pemilik, bukan "unggahan sendiri"). */
async function claimAsLogo(id: string): Promise<void> {
  await env.DB.prepare("UPDATE files SET owner_type = 'qrlogo', owner_id = 'x' WHERE id = ?")
    .bind(id)
    .run();
}

const rowOf = (id: string) =>
  env.DB.prepare('SELECT drive_id, storage, size FROM files WHERE id = ?')
    .bind(id)
    .first<{ drive_id: string; storage: string; size: number }>();

beforeEach(async () => {
  await setup();
});

describe('unggah, baca, hapus (driver lokal)', () => {
  test('unggah menulis ke disk dengan kunci = id; tanpa id Drive dan tanpa panggilan jembatan', async () => {
    const { saved, bytes } = await uploadPng(40, 20);
    expect(isUlid(saved.id)).toBe(true);
    expect(await rowOf(saved.id)).toMatchObject({
      drive_id: '',
      storage: 'local',
      size: bytes.length,
    });
    const stored = await createLocalFileStore(env.FILES_DIR as string).get(saved.id);
    expect(Buffer.from(await new Response(stored?.body).arrayBuffer())).toEqual(Buffer.from(bytes));
    expect(env.BRIDGE.calls).toEqual([]);
    expect(env.BRIDGE.state.files.size).toBe(0);
  });

  test('readFile membaca dari disk (tanpa jembatan); berkas yang hilang dari disk = NOT_FOUND', async () => {
    const { saved, bytes } = await uploadPng(40, 20);
    const content = await readFile(env, { id: saved.id }, VIEWER);
    expect(content).toMatchObject({ id: saved.id, mime: 'image/png' });
    expect(content.bytes).toEqual(bytes);
    expect(env.BRIDGE.calls).toEqual([]);
    await createLocalFileStore(env.FILES_DIR as string).delete(saved.id);
    expect((await captureAppErrorAsync(() => readFile(env, { id: saved.id }, VIEWER))).code).toBe(
      'NOT_FOUND',
    );
  });

  test('INSERT database gagal: berkas lokal dibuang', async () => {
    const realDb = env.DB;
    const failing = Object.create(realDb) as typeof realDb;
    failing.prepare = (sql: string) => {
      if (sql.startsWith('INSERT INTO files')) throw new Error('database mati');
      return realDb.prepare(sql);
    };
    env = { ...env, DB: failing };
    const realError = console.error;
    console.error = () => undefined;
    const bytes = await pngOf(10, 10);
    const error = await captureAppErrorAsync(() =>
      uploadFile(
        env,
        validateUploadFile({ mime: 'image/png', bytes, width: 10, height: 10 }),
        admin,
      ),
    );
    console.error = realError;
    expect(error.code).toBe('INTERNAL');
    const objects = join(env.FILES_DIR as string, 'objects');
    const leftovers = existsSync(objects)
      ? readdirSync(objects).flatMap((dir) => readdirSync(join(objects, dir)))
      : [];
    expect(leftovers).toEqual([]);
  });

  test('deleteFiles membuang berkas, varian ukuran (derived), dan barisnya', async () => {
    const { saved } = await uploadPng();
    await claimAsLogo(saved.id);
    await readFile(env, { id: saved.id, size: '320' }, VIEWER);
    const local = createLocalFileStore(env.FILES_DIR as string);
    expect(await local.getDerived(saved.id, 320)).not.toBeNull();
    await deleteFiles(env, [saved.id]);
    expect(await rowOf(saved.id)).toBeNull();
    expect(await local.get(saved.id)).toBeNull();
    expect(await local.getDerived(saved.id, 320)).toBeNull();
  });
});

describe('?size= (varian ukuran)', () => {
  test('thumb = 320 lebar WebP; ETag-key id berbeda per varian; varian disimpan di derived', async () => {
    const { saved } = await uploadPng(2000, 1000);
    await claimAsLogo(saved.id);
    const thumb = await readFile(env, { id: saved.id, size: 'thumb' }, VIEWER);
    expect(thumb.mime).toBe('image/webp');
    expect(thumb.id).toBe(`${saved.id}-320`);
    const meta = await sharp(thumb.bytes).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 320, 160]);
    const local = createLocalFileStore(env.FILES_DIR as string);
    expect(await local.getDerived(saved.id, 320)).toEqual(thumb.bytes);
    expect((await readFile(env, { id: saved.id, size: 'original' }, VIEWER)).id).toBe(saved.id);
    expect((await readFile(env, { id: saved.id }, VIEWER)).id).toBe(saved.id);
  });

  test('angka dibulatkan ke atas ke daftar tetap; di atas 1280 dan tak berbentuk angka = VALIDATION', async () => {
    const { saved } = await uploadPng(2000, 1000);
    await claimAsLogo(saved.id);
    const widthOf = async (size: string) =>
      (await sharp((await readFile(env, { id: saved.id, size }, VIEWER)).bytes).metadata()).width;
    expect(await widthOf('100')).toBe(160);
    expect(await widthOf('161')).toBe(320);
    expect(await widthOf('641')).toBe(1280);
    expect(await widthOf('1280')).toBe(1280);
    for (const bad of ['1281', '0', '-5', 'abc', '3.5', '999999999999']) {
      const error = await captureAppErrorAsync(() =>
        readFile(env, { id: saved.id, size: bad }, VIEWER),
      );
      expect(error.code).toBe('VALIDATION');
    }
  });

  test('gambar lebih kecil dari lebar sasaran tidak diperbesar', async () => {
    const { saved } = await uploadPng(100, 50);
    await claimAsLogo(saved.id);
    const sized = await readFile(env, { id: saved.id, size: '1280' }, VIEWER);
    const meta = await sharp(sized.bytes).metadata();
    expect([meta.width, meta.height]).toEqual([100, 50]);
  });

  test('berkas non-gambar + size = VALIDATION; tanpa hak baca tetap NOT_FOUND (tidak membuka keberadaan)', async () => {
    const id = '01hzzzzzzzzzzzzzzzzzzzzzzz';
    await env.DB.prepare(
      "INSERT INTO files (id, drive_id, mime, size, width, height, owner_type, owner_id, created_at, created_by, status, storage) VALUES (?, '', 'application/pdf', 4, 0, 0, 'postel', 'p1', '2026-01-01T00:00:00.000Z', 'x@gmail.com', 'active', 'local')",
    )
      .bind(id)
      .run();
    await createLocalFileStore(env.FILES_DIR as string).put(id, new Uint8Array([1, 2, 3, 4]));
    const postel = { ...VIEWER, canReadPostelFiles: true };
    expect(
      (await captureAppErrorAsync(() => readFile(env, { id, size: '320' }, postel))).code,
    ).toBe('VALIDATION');
    expect((await readFile(env, { id }, postel)).bytes).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(
      (await captureAppErrorAsync(() => readFile(env, { id, size: '320' }, VIEWER))).code,
    ).toBe('NOT_FOUND');
  });

  test('permintaan serentak ke varian yang sama = satu resize dan hasil identik', async () => {
    const { saved } = await uploadPng(2000, 1000);
    await claimAsLogo(saved.id);
    const spy = spyOn(resizeModule, 'resizeImage');
    try {
      const results = await Promise.all(
        Array.from({ length: 6 }, () => readFile(env, { id: saved.id, size: '640' }, VIEWER)),
      );
      expect(spy).toHaveBeenCalledTimes(1);
      for (const result of results) expect(result.bytes).toEqual(results[0]?.bytes as Uint8Array);
      // Permintaan berikutnya dilayani dari derived tanpa resize lagi.
      await readFile(env, { id: saved.id, size: '640' }, VIEWER);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  test('derived yang sudah ada dipakai walau berkas asli sudah tidak ada', async () => {
    const { saved } = await uploadPng(2000, 1000);
    await claimAsLogo(saved.id);
    const first = await readFile(env, { id: saved.id, size: '160' }, VIEWER);
    const local = createLocalFileStore(env.FILES_DIR as string);
    await local.delete(saved.id); // juga membuang derived
    await local.putDerived(saved.id, 160, first.bytes);
    expect((await readFile(env, { id: saved.id, size: '160' }, VIEWER)).bytes).toEqual(first.bytes);
  });
});

describe('berkas Drive dengan ?size=', () => {
  beforeEach(async () => {
    await setup({ FILES_STORAGE_DEFAULT: 'drive' });
  });

  test('asli di Drive, varian ditulis ke disk lokal; hapus berkas ikut membuang derived', async () => {
    const { saved } = await uploadPng(2000, 1000);
    expect(await rowOf(saved.id)).toMatchObject({ storage: 'drive' });
    await claimAsLogo(saved.id);
    const sized = await readFile(env, { id: saved.id, size: '320' }, VIEWER);
    expect(sized.mime).toBe('image/webp');
    const local = createLocalFileStore(env.FILES_DIR as string);
    expect(await local.getDerived(saved.id, 320)).not.toBeNull();
    expect(await local.get(saved.id)).toBeNull(); // asli tetap hanya di Drive
    await deleteFiles(env, [saved.id]);
    expect(await local.getDerived(saved.id, 320)).toBeNull();
    expect(env.BRIDGE.calls.some((call) => call.action === 'trashFile')).toBe(true);
  });

  test('tanpa FILES_DIR varian tetap disajikan (tidak disimpan)', async () => {
    const { saved } = await uploadPng(2000, 1000);
    await claimAsLogo(saved.id);
    const { FILES_DIR: _omit, ...withoutDir } = env;
    const sized = await readFile(withoutDir as TestEnv, { id: saved.id, size: '160' }, VIEWER);
    expect((await sharp(sized.bytes).metadata()).width).toBe(160);
  });
});
