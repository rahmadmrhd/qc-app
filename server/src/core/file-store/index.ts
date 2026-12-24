import type { Env } from '../env';
import { createDriveFileStore } from './drive';
import { createLocalFileStore } from './local';
import type { FileStorage, FileStore } from './types';

export { createDriveFileStore } from './drive';
export { createLocalFileStore } from './local';
export * from './types';

/** Driver untuk unggahan BARU (`FILES_STORAGE_DEFAULT`; bawaan `drive`). Berkas lama dibaca menurut `files.storage`. */
export function defaultStorage(env: Env): FileStorage {
  return env.FILES_STORAGE_DEFAULT ?? 'drive';
}

/**
 * Penyimpanan untuk satu driver. `driveFolderId` WAJIB untuk `drive` (tiap jenis berkas punya folder Drive sendiri,
 * diselesaikan pemanggil) dan diabaikan untuk `local`.
 */
export function storeFor(env: Env, storage: 'local'): ReturnType<typeof createLocalFileStore>;
export function storeFor(env: Env, storage: FileStorage, driveFolderId?: string): FileStore;
export function storeFor(env: Env, storage: FileStorage, driveFolderId?: string): FileStore {
  if (storage === 'local') {
    if (env.FILES_DIR === undefined || env.FILES_DIR === '') {
      throw new Error('FILES_DIR belum dikonfigurasi (penyimpanan berkas lokal)');
    }
    return createLocalFileStore(env.FILES_DIR);
  }
  if (driveFolderId === undefined || driveFolderId === '') {
    throw new Error('Folder Drive wajib untuk penyimpanan berkas Drive');
  }
  return createDriveFileStore(env, driveFolderId);
}
