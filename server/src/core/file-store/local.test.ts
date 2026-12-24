import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTempDirSync } from '@server-test/safe-rm';
import { newId } from '../id';
import { createLocalFileStore } from './local';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'qc-local-store-'));
});
afterEach(() => removeTempDirSync(root));

const bytes = (text: string) => new TextEncoder().encode(text);
const text = async (stream: ReadableStream<Uint8Array>) => new Response(stream).text();
const sha256 = (data: Uint8Array) => new Bun.CryptoHasher('sha256').update(data).digest('hex');

describe('LocalFileStore: kunci', () => {
  test('hanya id ULID atau sha256 yang diterima; sisanya ditolak di semua metode', async () => {
    const store = createLocalFileStore(root);
    const bad = [
      '../x',
      '../../etc/passwd',
      '',
      'abc',
      newId().toUpperCase(),
      newId().slice(1),
      `${newId()}/..`,
      'a'.repeat(64).toUpperCase(),
      'g'.repeat(64),
      'a'.repeat(63),
    ];
    for (const key of bad) {
      await expect(store.put(key, bytes('x'))).rejects.toThrow('Kunci berkas tidak valid');
      await expect(store.get(key)).rejects.toThrow('Kunci berkas tidak valid');
      await expect(store.delete(key)).rejects.toThrow('Kunci berkas tidak valid');
      await expect(store.exists(key)).rejects.toThrow('Kunci berkas tidak valid');
    }
    expect(existsSync(join(root, 'objects'))).toBe(false);
  });

  test('tata letak: objects/<2 karakter terakhir>/<id>, blobs/<2 huruf pertama>/<sha256>', async () => {
    const store = createLocalFileStore(root);
    const id = newId();
    await store.put(id, bytes('halo'));
    expect(readFileSync(join(root, 'objects', id.slice(-2), id), 'utf8')).toBe('halo');
    const blob = bytes('isi blob');
    const sha = sha256(blob);
    await store.put(sha, blob);
    expect(readFileSync(join(root, 'blobs', sha.slice(0, 2), sha))).toEqual(Buffer.from(blob));
  });

  test('derivedPath menolak id dan lebar tak valid', () => {
    const store = createLocalFileStore(root);
    const id = newId();
    expect(store.derivedPath(id, 320)).toBe(join(root, 'derived', id, '320.webp'));
    expect(() => store.derivedPath('../x', 320)).toThrow();
    expect(() => store.derivedPath(id, 0)).toThrow();
    expect(() => store.derivedPath(id, 1.5)).toThrow();
  });
});

describe('LocalFileStore: tulis atomik', () => {
  test('put mengembalikan ref dan ukuran; tmp/ tak menyisakan .partial', async () => {
    const store = createLocalFileStore(root);
    const id = newId();
    const stored = await store.put(id, bytes('abc'), { size: 3 });
    expect(stored).toEqual({ ref: id, size: 3 });
    expect(readdirSync(join(root, 'tmp'))).toEqual([]);
    expect(await store.exists(id)).toBe(true);
  });

  test('aliran ditulis utuh', async () => {
    const store = createLocalFileStore(root);
    const id = newId();
    const stream = new Response('satu dua tiga').body as ReadableStream<Uint8Array>;
    const stored = await store.put(id, stream);
    expect(stored.size).toBe(13);
    expect(await text((await store.get(id))?.body as ReadableStream<Uint8Array>)).toBe(
      'satu dua tiga',
    );
  });

  test('.partial tidak pernah terbaca sebagai berkas final: tulis terputus tak meninggalkan berkas', async () => {
    const store = createLocalFileStore(root);
    const id = newId();
    let sent = false;
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true;
          controller.enqueue(bytes('separuh'));
          return;
        }
        controller.error(new Error('jaringan putus'));
      },
    });
    await expect(store.put(id, broken)).rejects.toThrow('jaringan putus');
    expect(await store.exists(id)).toBe(false);
    expect(await store.get(id)).toBeNull();
    expect(readdirSync(join(root, 'tmp'))).toEqual([]);
  });

  test('sisa .partial di tmp/ tidak terlihat sebagai berkas milik id mana pun', async () => {
    const store = createLocalFileStore(root);
    const id = newId();
    mkdirSync(join(root, 'tmp'), { recursive: true });
    writeFileSync(join(root, 'tmp', `${id}.abc.partial`), 'sisa');
    expect(await store.exists(id)).toBe(false);
    expect(await store.get(id)).toBeNull();
  });

  test('ukuran tak sesuai ditolak dan tidak ada berkas tertulis', async () => {
    const store = createLocalFileStore(root);
    const id = newId();
    await expect(store.put(id, bytes('abc'), { size: 4 })).rejects.toThrow('Ukuran berkas');
    expect(await store.exists(id)).toBe(false);
    expect(readdirSync(join(root, 'tmp'))).toEqual([]);
  });

  test('blob: isi yang tak cocok dengan sha256-nya ditolak', async () => {
    const store = createLocalFileStore(root);
    const sha = sha256(bytes('asli'));
    await expect(store.put(sha, bytes('palsu'))).rejects.toThrow('sha256');
    expect(await store.exists(sha)).toBe(false);
    await store.put(sha, bytes('asli'));
    expect(await store.exists(sha)).toBe(true);
  });

  test('put serentak ke blob yang sama sukses semuanya', async () => {
    const store = createLocalFileStore(root);
    const blob = bytes('sama');
    const sha = sha256(blob);
    await Promise.all([store.put(sha, blob), store.put(sha, blob), store.put(sha, blob)]);
    expect(await text((await store.get(sha))?.body as ReadableStream<Uint8Array>)).toBe('sama');
    expect(readdirSync(join(root, 'tmp'))).toEqual([]);
  });
});

describe('LocalFileStore: baca dan hapus', () => {
  test('get berkas tidak ada = null', async () => {
    expect(await createLocalFileStore(root).get(newId())).toBeNull();
  });

  test('Range: rentang dijepit ke ukuran, rentang tak sah menolak', async () => {
    const store = createLocalFileStore(root);
    const id = newId();
    await store.put(id, bytes('0123456789'));
    const part = await store.get(id, { start: 2, end: 5 });
    expect(part?.size).toBe(10);
    expect(part?.range).toEqual({ start: 2, end: 5 });
    expect(await text(part?.body as ReadableStream<Uint8Array>)).toBe('2345');
    const clamped = await store.get(id, { start: 7, end: 99 });
    expect(clamped?.range).toEqual({ start: 7, end: 9 });
    expect(await text(clamped?.body as ReadableStream<Uint8Array>)).toBe('789');
    await expect(store.get(id, { start: 10, end: 12 })).rejects.toThrow(RangeError);
    await expect(store.get(id, { start: 5, end: 2 })).rejects.toThrow(RangeError);
    await expect(store.get(id, { start: -1, end: 2 })).rejects.toThrow(RangeError);
  });

  test('delete membuang berkas dan seluruh folder derived/<id>; aman diulang', async () => {
    const store = createLocalFileStore(root);
    const id = newId();
    await store.put(id, bytes('asli'));
    const derived = store.derivedPath(id, 320);
    mkdirSync(join(derived, '..'), { recursive: true });
    writeFileSync(derived, 'kecil');
    writeFileSync(store.derivedPath(id, 640), 'sedang');
    await store.delete(id);
    expect(await store.exists(id)).toBe(false);
    expect(existsSync(join(root, 'derived', id))).toBe(false);
    await store.delete(id);
  });

  test('delete tidak menyentuh berkas lain', async () => {
    const store = createLocalFileStore(root);
    const a = newId();
    const b = newId();
    await store.put(a, bytes('a'));
    await store.put(b, bytes('b'));
    await store.delete(a);
    expect(await store.exists(b)).toBe(true);
  });

  test('diskSpace melaporkan ukuran filesystem', async () => {
    const space = await createLocalFileStore(join(root, 'baru')).diskSpace();
    expect(space.totalBytes).toBeGreaterThan(0);
    expect(space.freeBytes).toBeLessThanOrEqual(space.totalBytes);
  });
});

describe('LocalFileStore: turunan (derived)', () => {
  test('putDerived/getDerived/deleteDerived: atomik, tanpa .partial tersisa, delete membuang semua lebar', async () => {
    const store = createLocalFileStore(root);
    const id = newId();
    expect(await store.getDerived(id, 320)).toBeNull();
    await store.putDerived(id, 320, bytes('a'));
    await store.putDerived(id, 640, bytes('bb'));
    await store.putDerived(id, 320, bytes('ccc'));
    expect(await store.getDerived(id, 320)).toEqual(bytes('ccc'));
    expect(await store.getDerived(id, 640)).toEqual(bytes('bb'));
    expect(readdirSync(join(root, 'tmp'))).toEqual([]);
    await store.deleteDerived(id);
    expect(await store.getDerived(id, 320)).toBeNull();
    await store.deleteDerived(id); // aman diulang
  });

  test('id dan lebar tak valid ditolak', async () => {
    const store = createLocalFileStore(root);
    await expect(store.putDerived('../x', 320, bytes('a'))).rejects.toThrow(
      'Id berkas tidak valid',
    );
    await expect(store.getDerived(newId(), 0)).rejects.toThrow('Lebar tidak valid');
    await expect(store.deleteDerived('../x')).rejects.toThrow('Id berkas tidak valid');
  });
});

describe('LocalFileStore: listBlobs', () => {
  test('mendaftar blob dengan waktu ubah; kosong bila belum ada folder; mengabaikan nama lain', async () => {
    const store = createLocalFileStore(root);
    expect(await store.listBlobs()).toEqual([]);
    const blob = bytes('isi');
    const sha = sha256(blob);
    await store.put(sha, blob);
    mkdirSync(join(root, 'blobs', 'zz'), { recursive: true });
    writeFileSync(join(root, 'blobs', 'zz', 'bukan-sha'), 'x');
    const list = await store.listBlobs();
    expect(list.map((entry) => entry.sha256)).toEqual([sha]);
    expect(Date.now() - (list[0]?.modifiedAt ?? 0)).toBeLessThan(60_000);
  });
});
