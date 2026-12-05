import { pathKey } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { Folder } from 'lucide-react';
import { useId, useState } from 'react';
import { CREATE_OPTION_ID, type LinkOption } from '@/components/combobox';
import { LinkField } from '@/components/link-field';
import { cn } from '@/lib/utils';
import {
  baseNameOf,
  cleanFolder,
  type FileArea,
  folderClash,
  folderList,
  folderProblem,
  folderRoomProblem,
  treeGuides,
} from '../lib/file-tree';
import { AREA_LABELS } from '../lib/labels';
import { filesQueryOptions, foldersQueryOptions } from '../queries';
import { TreeGuides } from './tree-guides';

/** Id opsi "Akar area"; bukan jalur folder (jalur tak pernah diawali garis miring). */
const ROOT_ID = '/';

export interface FolderFieldProps {
  area: FileArea;
  /** Jalur folder terpilih; '' = akar area. */
  value: string;
  onChange: (path: string) => void;
  label?: string;
  /** Folder yang sudah dipilih di tempat lain tetapi belum tersimpan (mis. folder baru dalam daftar unggah). */
  extraFolders?: readonly string[];
  disabled?: boolean;
}

/** Keterangan tujuan: area dan folder; untuk router jump juga jalur `/temp` yang dipakai skrip. */
function destinationOf(area: FileArea, folder: string): string {
  const where = folder === '' ? AREA_LABELS[area] : `${AREA_LABELS[area]} / ${folder}`;
  if (area !== 'router') return where;
  return `${where} (/temp/${folder === '' ? '' : `${folder}/`})`;
}

/**
 * Pilih folder tujuan di satu area sebagai pohon (spek 2026-12-04 §7.1): "Akar area", semua folder area itu dengan garis
 * nesting, dan pencarian yang tetap menampilkan induk hasil. Jalur yang belum ada dapat dipakai lewat baris
 * "Tambah Folder"; memilihnya tidak membuat apa pun, folder lahir saat berkas disimpan.
 */
export function FolderField({
  area,
  value,
  onChange,
  label = 'Folder',
  extraFolders,
  disabled,
}: FolderFieldProps) {
  const id = useId();
  const files = useQuery(filesQueryOptions());
  const folders = useQuery(foldersQueryOptions());
  const [term, setTerm] = useState('');

  const existing = folderList(files.data ?? [], folders.data ?? [], area, extraFolders);
  const existingKeys = new Set(existing.map(pathKey));
  const all =
    value === '' || existingKeys.has(pathKey(value))
      ? existing
      : folderList(files.data ?? [], folders.data ?? [], area, [...(extraFolders ?? []), value]);

  const typed = cleanFolder(term);
  const query = pathKey(typed);
  const hits = query === '' ? all : all.filter((path) => pathKey(path).includes(query));
  // Induk hasil pencarian ikut tampil agar letaknya terbaca.
  const shown = new Set(
    hits.flatMap((path) =>
      path.split('/').map((_, index, parts) => parts.slice(0, index + 1).join('/')),
    ),
  );
  const rows = [
    ...(query === '' ? [{ path: '', depth: 0 }] : []),
    ...all
      .filter((path) => shown.has(path))
      .map((path) => ({ path, depth: path.split('/').length - (query === '' ? 0 : 1) })),
  ];
  const guides = treeGuides(rows.map((row) => row.depth));
  const options: LinkOption[] = rows.map((row, index) => {
    const name = row.path === '' ? 'Akar area' : baseNameOf(row.path);
    return {
      id: row.path === '' ? ROOT_ID : row.path,
      label: name,
      accessibleName: row.path === '' ? name : row.path,
      leading: (
        <span className="-my-1.5 flex items-center gap-1.5 self-stretch">
          <TreeGuides guides={guides[index] ?? []} />
          <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </span>
      ),
    };
  });

  const isNewTerm = typed !== '' && !all.some((path) => pathKey(path) === query);
  const roomProblem = (path: string) =>
    folderRoomProblem(folders.data ?? [], area, path, extraFolders);
  const termProblem = isNewTerm
    ? (folderProblem(files.data ?? [], typed) ?? roomProblem(typed))
    : null;
  const canCreate = isNewTerm && termProblem === null;
  const isNewValue = value !== '' && !existingKeys.has(pathKey(value));
  const valueProblem = isNewValue
    ? (folderProblem(files.data ?? [], value) ?? roomProblem(value))
    : folderClash(files.data ?? [], value);
  const problem = typed === '' ? valueProblem : termProblem;

  return (
    <div className="space-y-1">
      <LinkField
        id={id}
        label={label}
        value={value === '' ? null : value}
        labelOf={(path) => path}
        onChange={(picked) => onChange(picked === null || picked === ROOT_ID ? '' : picked)}
        options={options}
        placeholder="Akar area"
        loading={files.isPending || folders.isPending}
        searchDebounceMs={0}
        onSearchChange={setTerm}
        highlight
        preferredId={query === '' ? undefined : (hits[0] ?? CREATE_OPTION_ID)}
        createLabel={`Folder "${typed}"`}
        {...(canCreate ? { onCreate: () => onChange(typed) } : {})}
        {...(problem === null ? {} : { error: problem })}
        {...(disabled === undefined ? {} : { disabled })}
      />
      {problem !== null ? null : (
        <p className={cn('text-xs', isNewValue ? 'text-success-text' : 'text-muted-foreground')}>
          {isNewValue
            ? `Folder "${value}" belum ada dan dibuat otomatis saat disimpan.`
            : `Tujuan: ${destinationOf(area, value)}`}
        </p>
      )}
    </div>
  );
}
