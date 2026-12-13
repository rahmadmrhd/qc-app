import type { ClFileDto, ClFolderDto } from '@shared/contract';
import { parentFolders } from '@shared/countrylock-bundle';
import { type ClOperationTarget, operationTargetKey } from '@shared/countrylock-operations';
import { buildFileTree, type FileArea, type TreeRow } from './file-tree';

/** Satu sasaran operasi massal beserta tempatnya sekarang. */
export interface SelectedSubject {
  target: ClOperationTarget;
  area: FileArea;
  path: string;
}

/** Sasaran operasi sebuah baris pohon; `null` untuk baris area dan `settings.json`, yang tak dapat dipilih. */
export function targetOfRow(row: TreeRow): ClOperationTarget | null {
  if (row.kind === 'area') return null;
  if (row.kind === 'folder') return { kind: 'folder', area: row.area, path: row.folder };
  return row.file.role === 'settings' ? null : { kind: 'file', id: row.file.id };
}

/** Pohon penuh: tanpa lipatan dan tanpa pencarian. */
const fullTree = (files: readonly ClFileDto[], folders: readonly ClFolderDto[]): TreeRow[] =>
  buildFileTree(files, folders, new Set(), '');

/** Kunci semua sasaran yang ada; pilihan di luar daftar ini sudah basi. */
export function selectableKeys(
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
): string[] {
  return fullTree(files, folders).flatMap((row) => {
    const target = targetOfRow(row);
    return target === null ? [] : [operationTargetKey(target)];
  });
}

/** Baris berada di bawah folder terpilih: ikut terpilih dan tak dapat diubah sendiri. */
export function isCovered(row: TreeRow, selected: ReadonlySet<string>): boolean {
  if (row.kind === 'area') return false;
  const path = row.kind === 'folder' ? row.folder : row.file.path;
  return parentFolders(path).some((parent) =>
    selected.has(operationTargetKey({ kind: 'folder', area: row.area, path: parent })),
  );
}

/** Sasaran terpilih menurut urutan pohon, tanpa yang sudah tercakup foldernya. */
export function selectedSubjects(
  selected: ReadonlySet<string>,
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
): SelectedSubject[] {
  if (selected.size === 0) return [];
  return fullTree(files, folders).flatMap((row) => {
    const target = targetOfRow(row);
    if (row.kind === 'area' || target === null) return [];
    if (!selected.has(operationTargetKey(target)) || isCovered(row, selected)) return [];
    const path = row.kind === 'folder' ? row.folder : row.file.path;
    return [{ target, area: row.area, path }];
  });
}
