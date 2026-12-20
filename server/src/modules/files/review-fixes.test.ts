// Perbaikan review penyimpanan berkas lokal: galat I/O FILES_DIR best-effort (A5), klaim bersyarat semua jenis pemilik (A6),
// pembatasan antrean dan baca-dalam-semafor pada resize (B1), pembuangan berkas job yang belum terpasang (A7/A8).
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '@server/core/id';
import type { UserContext } from '@server/modules/access/context';
import { loadUserContext } from '@server/modules/access/context';
import { captureAppErrorAsync } from '@server-test/errors';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import sharp from 'sharp';
import { discardPlaced, discardUnattachedPlaced } from './placement';
import { insertFileStmt } from './repo';
import { RESIZE_CONCURRENCY, RESIZE_MAX_WAITING, resizeWith } from './resize';
import { attachFiles, readFile, uploadFile } from './service';
import { validateUploadFile } from './validate';

setDefaultTimeout(60_000);

let env: TestEnv;
let admin: UserContext;
const VIEWER = { email: 'admin@gmail.com', itemBuIds: null, canReadStickerFiles: true } as const;

const pngOf = (w: number, h: number): Promise<Uint8Array> =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#336699' } })
    .png()
    .toBuffer()
    .then((b) => new Uint8Array(b));

beforeEach(async () => {
  env = await createTestEnv({ FILES_STORAGE_DEFAULT: 'drive' });
  const ctx = await loadUserContext(env, 'admin@gmail.com');
  if (!ctx) throw new Error('admin hilang');
  admin = ctx;
});
afterEach(() => spyOn(console, 'error').mockRestore());

async function uploadPng() {
  const bytes = await pngOf(900, 500);
  return uploadFile(
    env,
    validateUploadFile({ mime: 'image/png', bytes, width: 900, height: 500 }),
    admin,
  );
}

/** Membuat `derived` berupa BERKAS biasa: semua akses ke `derived/<id>/...` gagal ENOTDIR (galat I/O, bukan "tidak ada"). */
async function breakDerived(): Promise<void> {
  const root = env.FILES_DIR as string;
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'derived'), 'bukan folder');
}

describe('A5: galat I/O FILES_DIR tidak merusak berkas Drive', () => {
  test('?size= pada berkas Drive tetap disajikan walau cache varian tak terbaca/tertulis', async () => {
    spyOn(console, 'error').mockImplementation(() => undefined);
    const saved = await uploadPng();
    await env.DB.prepare("UPDATE files SET owner_type = 'qrlogo', owner_id = 'x' WHERE id = ?")
      .bind(saved.id)
      .run();
    await breakDerived();
    const content = await readFile(env, { id: saved.id, size: '320' }, VIEWER);
    expect(content.mime).toBe('image/webp');
    expect((await sharp(content.bytes).metadata()).width).toBe(320);
  });

  test('discardPlaced berkas Drive tidak gagal karena varian lokal tak dapat dibuang', async () => {
    spyOn(console, 'error').mockImplementation(() => undefined);
    const saved = await uploadPng();
    const row = await env.DB.prepare('SELECT drive_id FROM files WHERE id = ?')
      .bind(saved.id)
      .first<{ drive_id: string }>();
    await breakDerived();
    await discardPlaced(env, { id: saved.id, storage: 'drive', driveId: row?.drive_id ?? '' });
    // Berkas Drive memang sudah dibuang (sampah) walau pembersihan varian gagal.
    expect(env.BRIDGE.calls.filter((call) => call.action === 'trashFile')).toHaveLength(1);
  });
});

describe('A6: klaim unggahan yatim dijaga untuk semua jenis pemilik', () => {
  test('berkas yang keburu pending_delete gagal dipasang ke item/stiker/logo: batch dibatalkan, pemilik tak berubah', async () => {
    for (const ownerType of ['item', 'sticker', 'qrlogo'] as const) {
      const saved = await uploadPng();
      // plan dibuat saat berkas masih aktif...
      const { planAttachFiles } = await import('./service');
      const statements = await planAttachFiles(env, [saved.id], ownerType, 'pemilik-1');
      // ...lalu penyapu menandainya pending_delete sebelum batch dijalankan.
      await env.DB.prepare("UPDATE files SET status = 'pending_delete' WHERE id = ?")
        .bind(saved.id)
        .run();
      await expect(env.DB.batch(statements)).rejects.toThrow();
      const row = await env.DB.prepare('SELECT owner_type FROM files WHERE id = ?')
        .bind(saved.id)
        .first<{ owner_type: string }>();
      expect(row?.owner_type).toBe('');
    }
  });

  test('klaim normal tetap berhasil', async () => {
    const saved = await uploadPng();
    await attachFiles(env, [saved.id], 'item', 'pemilik-1');
    const row = await env.DB.prepare('SELECT owner_type, owner_id FROM files WHERE id = ?')
      .bind(saved.id)
      .first<{ owner_type: string; owner_id: string }>();
    expect(row).toEqual({ owner_type: 'item', owner_id: 'pemilik-1' });
  });
});

describe('B1: resize membaca asli di dalam semafor dan membatasi antrean', () => {
  test('pembacaan asli hanya terjadi saat slot didapat: paling banyak RESIZE_CONCURRENCY pembaca aktif', async () => {
    const png = await pngOf(100, 100);
    let reading = 0;
    let maxReading = 0;
    const read = async () => {
      reading++;
      maxReading = Math.max(maxReading, reading);
      await new Promise((resolve) => setTimeout(resolve, 20));
      reading--;
      return png;
    };
    await Promise.all(Array.from({ length: RESIZE_CONCURRENCY * 3 }, () => resizeWith(read, 160)));
    expect(maxReading).toBeLessThanOrEqual(RESIZE_CONCURRENCY);
  });

  test('antrean penuh = UNAVAILABLE "Server sibuk"; yang sudah antre tetap selesai', async () => {
    const png = await pngOf(50, 50);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = async () => {
      await gate;
      return png;
    };
    const total = RESIZE_CONCURRENCY + RESIZE_MAX_WAITING;
    const pending = Array.from({ length: total }, () => resizeWith(slow, 160));
    const error = await captureAppErrorAsync(() => resizeWith(slow, 160));
    expect(error?.code).toBe('UNAVAILABLE');
    expect(error?.message).toContain('Server sibuk');
    release();
    expect((await Promise.all(pending)).length).toBe(total);
  });

  test('asli tak ada = NOT_FOUND', async () => {
    const error = await captureAppErrorAsync(() => resizeWith(async () => null, 160));
    expect(error?.code).toBe('NOT_FOUND');
  });
});

describe('A7/A8: berkas hasil unggah job dibuang hanya bila belum terpasang', () => {
  async function seedLocalPlaced(): Promise<string> {
    const id = newId();
    const store = (await import('@server/core/file-store')).storeFor(env, 'local');
    await store.put(id, new Uint8Array([1, 2, 3]), { size: 3 });
    return id;
  }

  test('fileId tercatat tanpa penanda placed tetap dibuang bila tak ada baris files aktif', async () => {
    const id = await seedLocalPlaced();
    await discardUnattachedPlaced(env, { fileId: id });
    const store = (await import('@server/core/file-store')).storeFor(env, 'local');
    expect(await store.exists(id)).toBe(false);
  });

  test('berkas yang sudah terpasang di baris files aktif TIDAK dibuang', async () => {
    const id = await seedLocalPlaced();
    await env.DB.batch([
      insertFileStmt(env.DB, {
        id,
        driveId: '',
        storage: 'local',
        mime: 'image/webp',
        size: 3,
        width: 1,
        height: 1,
        ownerType: 'serialproof',
        ownerId: 'serial-1',
        createdAt: new Date(env.clock.now()).toISOString(),
        createdBy: 'a@gmail.com',
        status: 'active',
      }),
    ]);
    await discardUnattachedPlaced(env, { fileId: id });
    const store = (await import('@server/core/file-store')).storeFor(env, 'local');
    expect(await store.exists(id)).toBe(true);
  });

  test('tanpa fileId maupun driveId = tidak melakukan apa pun', async () => {
    await discardUnattachedPlaced(env, {});
  });
});
