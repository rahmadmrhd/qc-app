import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isUlid } from '@shared/ids';
import type {
  DiskSpace,
  FileRange,
  FileRead,
  LocalFileStore,
  PutOptions,
  StoredFile,
} from './types';

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

function isMissing(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'ENOENT';
}

/** Hanya id ULID atau sha256 yang menjadi jalur: input pengguna tak pernah ikut ke nama berkas (path traversal tertutup). */
function assertKey(key: string): void {
  if (!isUlid(key) && !(typeof key === 'string' && SHA256_PATTERN.test(key))) {
    throw new Error('Kunci berkas tidak valid');
  }
}

/**
 * Penyimpanan berkas di disk server. Tata letak (spek §3.3):
 * `objects/<2 karakter terakhir id>/<id>`, `blobs/<2 huruf pertama sha256>/<sha256>`, `derived/<id>/<lebar>.webp`, `tmp/`.
 */
export function createLocalFileStore(root: string): LocalFileStore {
  const pathOf = (key: string): string => {
    assertKey(key);
    const object: boolean = isUlid(key);
    return object
      ? join(root, 'objects', key.slice(-2), key)
      : join(root, 'blobs', key.slice(0, 2), key);
  };

  const derivedPath = (id: string, width: number): string => {
    if (!isUlid(id)) throw new Error('Id berkas tidak valid');
    if (!Number.isInteger(width) || width <= 0) throw new Error('Lebar tidak valid');
    return join(root, 'derived', id, `${width}.webp`);
  };

  async function put(
    key: string,
    data: Uint8Array | ReadableStream<Uint8Array>,
    options: PutOptions = {},
  ): Promise<StoredFile> {
    const target = pathOf(key);
    const tmpDir = join(root, 'tmp');
    await mkdir(tmpDir, { recursive: true });
    await mkdir(dirname(target), { recursive: true });
    // Nama sementara unik per penulisan: dua `put` serentak ke kunci yang sama (blob beralamat isi) tak saling merusak.
    const partial = join(tmpDir, `${key}.${crypto.randomUUID()}.partial`);
    const hasher = SHA256_PATTERN.test(key) ? new Bun.CryptoHasher('sha256') : null;
    const md5 = options.md5 === undefined ? null : new Bun.CryptoHasher('md5');
    let size = 0;
    const handle = await open(partial, 'wx');
    try {
      const write = async (chunk: Uint8Array) => {
        let offset = 0;
        while (offset < chunk.length) {
          const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset);
          offset += bytesWritten;
        }
        hasher?.update(chunk);
        md5?.update(chunk);
        size += chunk.length;
      };
      if (data instanceof Uint8Array) {
        await write(data);
      } else {
        const reader = data.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          await write(value);
        }
      }
      if (options.size !== undefined && options.size !== size) {
        throw new Error(`Ukuran berkas tidak sama (diharapkan ${options.size}, tertulis ${size})`);
      }
      if (hasher !== null && hasher.digest('hex') !== key) {
        throw new Error('Isi blob tidak cocok dengan sha256-nya');
      }
      if (md5 !== null && md5.digest('hex') !== options.md5?.toLowerCase()) {
        throw new Error('MD5 hasil tulis tidak sama dengan MD5 yang diharapkan');
      }
      await handle.sync();
    } catch (error) {
      await handle.close().catch(() => undefined);
      await rm(partial, { force: true });
      throw error;
    }
    await handle.close();
    try {
      // shortcut: folder induk tidak di-fsync setelah rename; kehilangan listrik tepat di momen itu dapat membuat berkas
      // hilang padahal barisnya sudah tercatat, tingkatkan bila itu terbukti terjadi.
      await rename(partial, target);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    return { ref: key, size };
  }

  async function get(ref: string, range?: FileRange): Promise<FileRead | null> {
    const path = pathOf(ref);
    let size: number;
    try {
      size = (await stat(path)).size;
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    const file = Bun.file(path);
    if (range === undefined) return { size, body: file.stream() };
    if (
      !Number.isInteger(range.start) ||
      !Number.isInteger(range.end) ||
      range.start < 0 ||
      range.start > range.end ||
      range.start >= size
    ) {
      throw new RangeError('Rentang byte di luar ukuran berkas');
    }
    const end = Math.min(range.end, size - 1);
    return {
      size,
      range: { start: range.start, end },
      body: file.slice(range.start, end + 1).stream(),
    };
  }

  return {
    storage: 'local',
    root,
    put,
    get,
    async delete(ref) {
      const path = pathOf(ref);
      await rm(path, { force: true });
      // Hasil resize ikut dibuang (hanya berkas berid; blob tak punya turunan).
      if (isUlid(ref)) await rm(join(root, 'derived', ref), { recursive: true, force: true });
    },
    async exists(ref) {
      try {
        return (await stat(pathOf(ref))).isFile();
      } catch (error) {
        if (isMissing(error)) return false;
        throw error;
      }
    },
    derivedPath,
    async putDerived(id, width, bytes) {
      const target = derivedPath(id, width);
      const tmpDir = join(root, 'tmp');
      await mkdir(tmpDir, { recursive: true });
      await mkdir(dirname(target), { recursive: true });
      const partial = join(tmpDir, `${id}.${crypto.randomUUID()}.partial`);
      try {
        await writeFile(partial, bytes);
        await rename(partial, target);
      } catch (error) {
        await rm(partial, { force: true });
        throw error;
      }
    },
    async getDerived(id, width) {
      try {
        return new Uint8Array(await readFile(derivedPath(id, width)));
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    async deleteDerived(id) {
      if (!isUlid(id)) throw new Error('Id berkas tidak valid');
      await rm(join(root, 'derived', id), { recursive: true, force: true });
    },
    async listBlobs() {
      const out: { sha256: string; modifiedAt: number }[] = [];
      let prefixes: string[];
      try {
        prefixes = await readdir(join(root, 'blobs'));
      } catch (error) {
        if (isMissing(error)) return out;
        throw error;
      }
      for (const prefix of prefixes) {
        for (const name of await readdir(join(root, 'blobs', prefix)).catch(() => [])) {
          // Hanya nama berbentuk sha256 yang berada di folder awalannya sendiri.
          if (!SHA256_PATTERN.test(name) || !name.startsWith(prefix)) continue;
          const info = await stat(join(root, 'blobs', prefix, name)).catch(() => null);
          if (info?.isFile()) out.push({ sha256: name, modifiedAt: info.mtimeMs });
        }
      }
      return out;
    },
    async diskSpace(): Promise<DiskSpace> {
      await mkdir(root, { recursive: true });
      const info = await statfs(root);
      return { totalBytes: info.bsize * info.blocks, freeBytes: info.bsize * info.bavail };
    },
  };
}
