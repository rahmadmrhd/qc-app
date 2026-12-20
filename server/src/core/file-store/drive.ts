import { type BridgeClient, getBridge, viaBridge } from '../bridge-client';
import type { Env } from '../env';
import { dropCachedFile } from '../file-cache';
import type {
  DeleteOptions,
  FileRange,
  FileRead,
  FileStore,
  PutOptions,
  StoredFile,
} from './types';

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Pembungkus tipis atas `BridgeClient` (perilaku Drive yang ada tidak berubah): semua panggilan lewat `viaBridge`
 * (kegagalan Google = `UNAVAILABLE`), hapus biasa = sampah + buang dari cache isi berkas. Folder Drive diikat saat
 * dibuat karena tiap jenis berkas punya foldernya sendiri.
 */
export function createDriveFileStore(
  env: Env,
  folderId: string,
  bridge: BridgeClient = getBridge(env),
): FileStore {
  return {
    storage: 'drive',
    async put(key, data, options: PutOptions = {}): Promise<StoredFile> {
      const bytes = data instanceof Uint8Array ? data : await collect(data);
      const result = await viaBridge(() =>
        bridge.uploadFile(folderId, key, options.mime ?? 'application/octet-stream', bytes),
      );
      return { ref: result.id, size: result.size, md5: result.md5Checksum };
    },
    async get(ref, range?: FileRange): Promise<FileRead | null> {
      const download = await viaBridge(() => bridge.downloadFile(ref, folderId, range));
      if (download === null) return null;
      return {
        mime: download.mime,
        size: download.size,
        ...(download.range === undefined ? {} : { range: download.range }),
        body: download.body,
      };
    },
    async delete(ref, options: DeleteOptions = {}) {
      await viaBridge(() =>
        options.permanent === true ? bridge.deleteFile(ref) : bridge.trashFile(ref),
      );
      await dropCachedFile(env, ref);
    },
    async exists(ref) {
      return (await viaBridge(() => bridge.fileInfo(ref, folderId))) !== null;
    },
  };
}
