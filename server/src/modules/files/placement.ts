import { getBridge, viaBridge } from '@server/core/bridge-client';
import { base64ToBytes, bytesToBase64 } from '@server/core/bytes';
import type { Env } from '@server/core/env';
import { cachedFileContent, dropCachedFile } from '@server/core/file-cache';
import { defaultStorage, type FileStorage, storeFor } from '@server/core/file-store';
import { folderIdOf, SETTING_DRIVE_FOLDER_ID } from '@server/core/settings';
import { isUlid } from '@shared/ids';
import { ensureDriveFolder } from './service';

/** Bagian baris `files` yang menentukan letak isi berkas. */
export interface PlacedFile {
  id: string;
  storage: FileStorage;
  /** Hanya Drive; berkas lokal tidak punya (lokasi diturunkan dari `id`). */
  driveId: string;
}

/** Folder Drive lampiran (`SETTING_DRIVE_FOLDER_ID`), dibuat bila belum ada. */
export async function attachmentsFolder(env: Env): Promise<string> {
  return (await folderIdOf(env, SETTING_DRIVE_FOLDER_ID)) || (await ensureDriveFolder(env));
}

/**
 * Menaruh isi berkas BARU `id` di penyimpanan default (`FILES_STORAGE_DEFAULT`). Lokal: kunci = `id`, tanpa id Drive.
 * Drive: perilaku lama (`createFile` ke folder; `driveFolder` bawaan folder lampiran, hanya dicari bila Drive dipakai).
 * Pemanggil mencatat hasilnya di baris `files` dan memanggil `discardPlaced` bila pencatatan gagal.
 */
export async function placeNewFile(
  env: Env,
  file: {
    id: string;
    name: string;
    mime: string;
    bytes: Uint8Array;
    driveFolder?: () => Promise<string>;
  },
): Promise<{ storage: FileStorage; driveId: string }> {
  const storage = defaultStorage(env);
  if (storage === 'local') {
    await storeFor(env, 'local').put(file.id, file.bytes, { size: file.bytes.length });
    return { storage, driveId: '' };
  }
  const folderId = await (file.driveFolder ?? (() => attachmentsFolder(env)))();
  const bridge = getBridge(env);
  const driveId = await viaBridge(() =>
    bridge.createFile(folderId, file.name, file.mime, bytesToBase64(file.bytes)),
  );
  return { storage, driveId };
}

/**
 * Membuang isi satu berkas menurut penyimpanannya. Lokal: berkas + `derived/<id>/`. Drive: sampah (atau hapus permanen
 * dengan `permanent`), cache isi dibuang, dan hasil resize lokalnya (bila `FILES_DIR` ada) ikut dibuang. Melempar bila
 * pembuangan gagal (pemanggil memutuskan mengulang atau mengabaikan).
 */
export async function discardPlaced(
  env: Env,
  file: PlacedFile,
  options: { permanent?: boolean } = {},
): Promise<void> {
  if (file.storage === 'local') {
    await storeFor(env, 'local').delete(file.id);
    return;
  }
  const bridge = getBridge(env);
  await viaBridge(() =>
    options.permanent === true ? bridge.deleteFile(file.driveId) : bridge.trashFile(file.driveId),
  );
  await dropCachedFile(env, file.driveId);
  // Hasil resize `?size=` berkas Drive disimpan di disk lokal; ikut dibuang agar tak yatim.
  // (`id` kosong = berkas yang belum punya baris `files`, jadi belum punya turunan.)
  if (env.FILES_DIR !== undefined && env.FILES_DIR !== '' && isUlid(file.id)) {
    await storeFor(env, 'local').deleteDerived(file.id);
  }
}

/**
 * Isi berkas menurut penyimpanannya; `null` bila tak ada. Lokal dibaca langsung dari disk (tanpa `cachedFileContent`:
 * page cache OS cukup); Drive lewat cache isi seperti semula, di `driveFolderId` yang diberikan pemanggil.
 */
export async function readPlaced(
  env: Env,
  file: PlacedFile & { mime: string },
  driveFolderId: string,
): Promise<Uint8Array | null> {
  if (file.storage === 'local') {
    const read = await storeFor(env, 'local').get(file.id);
    return read === null ? null : new Uint8Array(await new Response(read.body).arrayBuffer());
  }
  if (driveFolderId === '' || file.driveId === '') return null;
  const bridge = getBridge(env);
  const content = await cachedFileContent(env, driveFolderId, file.driveId, async () => {
    const read = await viaBridge(() => bridge.readFile(file.driveId, driveFolderId));
    return read ? { mime: file.mime, base64: read.base64 } : null;
  });
  return content ? base64ToBytes(content.base64) : null;
}
