import { writeAudit } from '@server/core/audit';
import { batchGuarded } from '@server/core/cas';
import type { ActorRef } from '@server/core/context';
import type { DbStatement, Preparer } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { readObject } from '@server/core/validate';
import type { ClFolderDto, CreateClFolderInput } from '@shared/contract';
import {
  applyFolderCasing,
  areaOfRole,
  CL_FOLDERS_MESSAGE,
  CL_PATH_MAX,
  CL_SETTINGS_FOLDER_MESSAGE,
  type ClArea,
  exceedsFolderLimit,
  isReservedFolderPath,
  missingFolders,
  parentFolders,
  pathKey,
  validateNewClPath,
} from '@shared/countrylock-bundle';
import {
  CL_CONFLICTS,
  type ClFolderRecord,
  ensureFolderStmts,
  folderCasingGuardStmts,
  folderFileGuardStmts,
  folderLimitGuardStmts,
  insertFolderStmt,
  listFiles,
  listFolders,
  pathLockStmt,
} from './repo';

/**
 * Folder Country Lock tersimpan (spek `2026-12-04-country-lock-profil-folder-design.md` §5): per area, penulisan huruf
 * besar/kecilnya satu, dan tak boleh sejalur dengan berkas hidup mana pun. Semua penulis jalur berurutan lewat kunci
 * `pathLockStmt`.
 */

export const PATH_CLASH_MESSAGE = 'Jalur bentrok dengan berkas atau folder lain';
const FOLDER_EXISTS_MESSAGE = 'Folder sudah ada';
const STALE_MESSAGE = 'Daftar folder berubah. Muat ulang lalu coba lagi.';

function toFolderDto(folder: ClFolderRecord): ClFolderDto {
  return { id: folder.id, area: folder.area, path: folder.path, updatedAt: folder.updatedAt };
}

export function validateCreateClFolder(raw: unknown): CreateClFolderInput {
  const reader = readObject(raw);
  const area = reader.oneOf('area', ['computer', 'router'] as const);
  const path = reader.str('path', { required: true, max: CL_PATH_MAX });
  reader.done();
  return { area, path };
}

export async function listClFolders(env: Env): Promise<ClFolderDto[]> {
  return (await listFolders(env.DB)).map(toFolderDto);
}

/** `path` dengan bagian foldernya ditulis mengikuti folder yang sudah ada di area itu. */
export async function casedPath(env: Env, area: ClArea, path: string): Promise<string> {
  const folders = (await listFolders(env.DB)).filter((folder) => folder.area === area);
  return applyFolderCasing(
    path,
    folders.map((folder) => folder.path),
  );
}

/** Pemeriksaan ramah: berkas baru tak boleh sejalur dengan folder area mana pun. */
export async function assertNoFolderAt(env: Env, path: string, field: string): Promise<void> {
  const key = pathKey(path);
  if ((await listFolders(env.DB)).some((folder) => pathKey(folder.path) === key)) {
    throw appError('VALIDATION', PATH_CLASH_MESSAGE, { [field]: PATH_CLASH_MESSAGE });
  }
}

/** Menolak penambahan folder yang melewati batas (spek §7.1); yang tak menambah folder selalu boleh. */
export async function assertFolderRoom(
  env: Env,
  area: ClArea,
  paths: readonly string[],
  field: string,
): Promise<void> {
  const folders = await listFolders(env.DB);
  if (exceedsFolderLimit(folders.length, missingFolders(paths, folders, area).length)) {
    throw appError('VALIDATION', CL_FOLDERS_MESSAGE, { [field]: CL_FOLDERS_MESSAGE });
  }
}

/**
 * Menjalankan penulisan yang dapat menambah folder `paths`: diperiksa dulu, dan penulis yang kalah balapan pada penjaga
 * batas dijawab pesan batas, bukan "daftar berubah".
 */
export async function withFolderRoom<T>(
  env: Env,
  area: ClArea,
  paths: readonly string[],
  field: string,
  write: () => Promise<T>,
): Promise<T> {
  await assertFolderRoom(env, area, paths, field);
  try {
    return await write();
  } catch (error) {
    await assertFolderRoom(env, area, paths, field);
    throw error;
  }
}

/**
 * Pernyataan `batch()` yang menjamin folder-folder `folders` ada di area itu dengan penulisan persis, dalam batas jumlah
 * folder. Pasang sesudah `pathLockStmt` (atau `pathClashGuardStmts`), dan jalankan `batch()`-nya lewat `withFolderRoom`.
 */
export function requireFolderStmts(
  db: Preparer,
  area: ClArea,
  folders: readonly string[],
  now: string,
): DbStatement[] {
  return [
    ...folderLimitGuardStmts(db, area, folders),
    ...ensureFolderStmts(db, area, folders, now),
    ...folderCasingGuardStmts(db, area, folders),
  ];
}

/** Membuat folder (beserta folder induk yang belum ada). */
export async function createClFolder(
  env: Env,
  input: CreateClFolderInput,
  actor: ActorRef,
): Promise<ClFolderDto> {
  const problem =
    validateNewClPath(input.path) ??
    (isReservedFolderPath(input.path) ? CL_SETTINGS_FOLDER_MESSAGE : null);
  if (problem !== null) throw appError('VALIDATION', problem, { path: problem });
  const path = await casedPath(env, input.area, input.path);
  const parents = parentFolders(path);
  const chain = [...parents, path];
  const chainKeys = new Set(chain.map(pathKey));
  if ((await listFiles(env.DB)).some((file) => chainKeys.has(pathKey(file.path)))) {
    throw appError('VALIDATION', PATH_CLASH_MESSAGE, { path: PATH_CLASH_MESSAGE });
  }
  const exists = (await listFolders(env.DB)).some(
    (folder) => folder.area === input.area && pathKey(folder.path) === pathKey(path),
  );
  if (exists) throw appError('CONFLICT', FOLDER_EXISTS_MESSAGE, { path: FOLDER_EXISTS_MESSAGE });

  const now = nowIso(env);
  const folder: ClFolderRecord = {
    id: newId(),
    area: input.area,
    path,
    createdAt: now,
    updatedAt: now,
  };
  await withFolderRoom(env, input.area, [path], 'path', () =>
    batchGuarded(
      env.DB,
      [
        pathLockStmt(env.DB),
        ...folderLimitGuardStmts(env.DB, input.area, chain),
        ...requireFolderStmts(env.DB, input.area, parents, now),
        insertFolderStmt(env.DB, folder),
        ...folderFileGuardStmts(env.DB, chain),
        writeAudit(env.DB, {
          ts: now,
          actor: actor.email,
          action: 'countrylock.folder_create',
          target: path,
          targetId: folder.id,
          before: null,
          after: { area: folder.area, path: folder.path },
        }),
      ],
      CL_CONFLICTS,
      STALE_MESSAGE,
    ),
  );
  return toFolderDto(folder);
}

/**
 * Mengisi folder untuk berkas yang sudah ada sebelum folder disimpan. Idempoten, dipanggil saat server start. Bila berkas
 * lama menulis satu folder dengan huruf besar/kecil berbeda, penulisan pada berkas pertama (urut jalur) yang dipakai;
 * jalur berkas tidak diubah.
 */
export async function backfillClFolders(env: Env): Promise<{ inserted: number }> {
  const files = await listFiles(env.DB);
  const fileKeys = new Set(files.map((file) => pathKey(file.path)));
  const known: Record<ClArea, string[]> = { computer: [], router: [] };
  for (const folder of await listFolders(env.DB)) known[folder.area].push(folder.path);
  const missing: { area: ClArea; path: string }[] = [];
  for (const file of files) {
    const area = areaOfRole(file.role);
    for (const parent of parentFolders(applyFolderCasing(file.path, known[area]))) {
      const key = pathKey(parent);
      if (
        isReservedFolderPath(parent) ||
        fileKeys.has(key) ||
        known[area].some((path) => pathKey(path) === key)
      )
        continue;
      known[area].push(parent);
      missing.push({ area, path: parent });
    }
  }
  if (missing.length === 0) return { inserted: 0 };
  const now = nowIso(env);
  await env.DB.batch([
    pathLockStmt(env.DB),
    ...missing.flatMap(({ area, path }) => ensureFolderStmts(env.DB, area, [path], now)),
  ]);
  return { inserted: missing.length };
}
