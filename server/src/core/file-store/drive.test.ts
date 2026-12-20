import { describe, expect, test } from 'bun:test';
import { createFakeBridge } from '@server-test/fake-bridge';
import { createTestEnv } from '@server-test/test-env';
import { createMemoryFileCache, fileCacheKey } from '../file-cache';
import { defaultStorage, storeFor } from './index';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = async (stream: ReadableStream<Uint8Array>) => new Response(stream).text();

describe('DriveFileStore', () => {
  test('put/get/exists/delete mengikuti perilaku Drive yang ada', async () => {
    const bridge = createFakeBridge();
    const env = await createTestEnv({ BRIDGE: bridge, FILE_CACHE: createMemoryFileCache() });
    const folder = await bridge.createFolder('uji');
    const store = storeFor(env, 'drive', folder);
    expect(store.storage).toBe('drive');
    const stored = await store.put('berkas.txt', bytes('isi drive'), { mime: 'text/plain' });
    expect(stored.ref).not.toBe('berkas.txt');
    expect(stored.size).toBe(9);
    expect(stored.md5).toHaveLength(32);
    expect(await store.exists(stored.ref)).toBe(true);
    const read = await store.get(stored.ref);
    expect(read?.mime).toBe('text/plain');
    expect(await text(read?.body as ReadableStream<Uint8Array>)).toBe('isi drive');
    const part = await store.get(stored.ref, { start: 5, end: 8 });
    expect(await text(part?.body as ReadableStream<Uint8Array>)).toBe('rive');
    await store.delete(stored.ref);
    expect(await store.exists(stored.ref)).toBe(false);
    expect(await store.get(stored.ref)).toBeNull();
  });

  test('aliran dikumpulkan; delete biasa membuang salinan dari cache isi berkas', async () => {
    const bridge = createFakeBridge();
    const cache = createMemoryFileCache();
    const env = await createTestEnv({ BRIDGE: bridge, FILE_CACHE: cache });
    const folder = await bridge.createFolder('uji');
    const store = storeFor(env, 'drive', folder);
    const stored = await store.put('a.bin', new Response('xyz').body as ReadableStream<Uint8Array>);
    expect(stored.size).toBe(3);
    const key = fileCacheKey(folder, stored.ref);
    await cache.put(key, 'text/plain', 'eHl6');
    expect(await cache.get(key)).not.toBeNull();
    await store.delete(stored.ref);
    expect(await cache.get(key)).toBeNull();
  });

  test('delete permanent memakai deleteFile, bukan sampah', async () => {
    const bridge = createFakeBridge();
    const env = await createTestEnv({ BRIDGE: bridge });
    const folder = await bridge.createFolder('uji');
    const store = storeFor(env, 'drive', folder);
    const stored = await store.put('a.bin', bytes('x'));
    await store.delete(stored.ref, { permanent: true });
    expect(bridge.calls.some((call) => call.action === 'deleteFile')).toBe(true);
    expect(bridge.calls.some((call) => call.action === 'trashFile')).toBe(false);
  });
});

describe('storeFor / defaultStorage', () => {
  test('bawaan drive; FILES_STORAGE_DEFAULT local dihormati', async () => {
    expect(defaultStorage(await createTestEnv())).toBe('drive');
    expect(defaultStorage(await createTestEnv({ FILES_STORAGE_DEFAULT: 'local' }))).toBe('local');
  });

  test('drive tanpa folder dan local tanpa FILES_DIR menolak dengan pesan jelas', async () => {
    const env = await createTestEnv();
    expect(() => storeFor(env, 'drive')).toThrow('Folder Drive wajib');
    const { FILES_DIR: _omit, ...withoutDir } = env;
    expect(() => storeFor(withoutDir, 'local')).toThrow('FILES_DIR belum dikonfigurasi');
  });

  test('local memakai FILES_DIR milik env uji (folder sementara per env)', async () => {
    const a = await createTestEnv();
    const b = await createTestEnv();
    expect(storeFor(a, 'local').root).toBe(a.FILES_DIR as string);
    expect(a.FILES_DIR).not.toBe(b.FILES_DIR);
  });
});
