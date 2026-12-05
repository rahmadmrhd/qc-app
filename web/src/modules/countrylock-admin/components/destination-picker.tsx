import type { ClFileDto, ClFolderDto } from '@shared/contract';
import {
  CL_SETTINGS_FOLDER_MESSAGE,
  isReservedFolderPath,
  pathKey,
  validateNewClPath,
} from '@shared/countrylock-bundle';
import { Folder } from 'lucide-react';
import { useState } from 'react';
import { ActionButton } from '@/components/action-button';
import { FieldError } from '@/components/field-error';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { SelectedSubject } from '../lib/file-selection';
import {
  AREAS,
  baseNameOf,
  cleanFolder,
  type FileArea,
  filesUnder,
  folderClash,
  folderList,
  folderOf,
  folderRoomProblem,
  joinPath,
  treeGuides,
} from '../lib/file-tree';
import { AREA_LABELS } from '../lib/labels';
import { isUnder } from '../lib/upload-stage';
import { TreeGuides } from './tree-guides';

export interface Place {
  area: FileArea;
  /** Jalur folder; '' = akar area. */
  path: string;
}

/**
 * Folder baru dari pemilih yang ikut dibuat bila `destination` dipilih: yang berada di jalur tujuan (folder tujuan itu
 * sendiri atau induknya). Yang lain dibuang (spek 2026-12-04 §7.2).
 */
export function foldersOnPath(added: readonly Place[], destination: Place): Place[] {
  return added.filter(
    (item) =>
      item.area === destination.area && isUnder(pathKey(destination.path), pathKey(item.path)),
  );
}

export interface DestinationPickerProps {
  /** Berkas dan folder yang dipindah, beserta tempatnya sekarang. */
  subjects: readonly SelectedSubject[];
  files: readonly ClFileDto[];
  folders: readonly ClFolderDto[];
  picked: Place | null;
  onPick: (place: Place) => void;
  /** Folder baru yang dibuat di pemilih; hanya yang di jalur tujuan ikut dibuat (`foldersOnPath`). */
  added: readonly Place[];
  onAdd: (place: Place) => void;
}

/**
 * Pemilih folder tujuan operasi Pindah (spek 2026-12-04 §7.1): pohon kedua area dalam satu daftar pilihan, dengan
 * "Folder baru di <folder>". Folder yang dipindah, lokasi sekarang, dan area Komputer untuk berkas biner tidak dapat
 * dipilih; alasannya tertulis di barisnya.
 */
export function DestinationPicker({
  subjects,
  files,
  folders,
  picked,
  onPick,
  added,
  onAdd,
}: DestinationPickerProps) {
  const [creating, setCreating] = useState<(Place & { value: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Sasaran memuat berkas biner, yang tidak dapat masuk area Komputer. */
  const binary = subjects
    .flatMap(({ target, area, path }) =>
      target.kind === 'file'
        ? files.filter((file) => file.id === target.id)
        : filesUnder(files, area, path),
    )
    .some((file) => file.kind === 'binary');
  const addedIn = (place: FileArea) =>
    added.filter((item) => item.area === place).map((item) => item.path);

  const isMoved = (place: Place) =>
    place.path !== '' &&
    subjects.some(
      ({ target, area, path }) =>
        target.kind === 'folder' &&
        place.area === area &&
        isUnder(pathKey(place.path), pathKey(path)),
    );
  const blockedReason = (place: Place): string => {
    if (isMoved(place)) return 'folder yang dipindah';
    return place.area === 'computer' && binary ? 'Komputer hanya berisi teks' : '';
  };
  const reasonOf = (place: Place): string => {
    const blocked = blockedReason(place);
    if (blocked !== '') return blocked;
    const current = subjects.every(
      ({ area, path }) => place.area === area && pathKey(place.path) === pathKey(folderOf(path)),
    );
    return current ? 'lokasi sekarang' : '';
  };

  const create = () => {
    if (creating === null) return;
    const name = cleanFolder(creating.value);
    const next = joinPath(creating.path, name);
    const waiting = addedIn(creating.area);
    const exists = folderList(files, folders, creating.area, waiting).some(
      (other) => pathKey(other) === pathKey(next),
    );
    // Hanya nama barunya yang diperiksa: folder induk lama yang namanya melanggar tetap boleh dipakai (spek §5.2).
    const problem =
      name === ''
        ? 'Isi nama folder'
        : name.includes('/')
          ? 'Nama folder tidak boleh memuat garis miring'
          : exists
            ? `Sudah ada berkas atau folder bernama ${next}`
            : (validateNewClPath(name) ??
              (isReservedFolderPath(next) ? CL_SETTINGS_FOLDER_MESSAGE : null) ??
              folderClash(files, next) ??
              // Folder baru ini akan menjadi tujuan, jadi yang ikut dihitung hanya induk barunya.
              folderRoomProblem(
                folders,
                creating.area,
                next,
                foldersOnPath(added, { area: creating.area, path: next }).map((item) => item.path),
              ));
    setError(problem);
    if (problem !== null) return;
    const place = { area: creating.area, path: next };
    onAdd(place);
    onPick(place);
    setCreating(null);
  };

  const list = (place: FileArea) => {
    const waiting = addedIn(place);
    const shown = ['', ...folderList(files, folders, place, waiting)];
    const guides = treeGuides(shown.map((item) => (item === '' ? 0 : item.split('/').length)));
    return (
      <ul
        key={place}
        aria-label={`Folder di ${AREA_LABELS[place]}`}
        className="overflow-hidden rounded-lg border text-sm"
      >
        {shown.map((item, index) => {
          const row = { area: place, path: item };
          const name = item === '' ? AREA_LABELS[place] : baseNameOf(item);
          const title = item === '' ? name : item;
          const reason = reasonOf(row);
          const note =
            reason !== ''
              ? reason
              : item === ''
                ? '/'
                : waiting.includes(item)
                  ? 'folder baru'
                  : '';
          const selected = picked !== null && picked.area === place && picked.path === item;
          return (
            <li key={item === '' ? '/' : item} className="border-b px-2 last:border-b-0">
              <div className="flex min-h-11 items-stretch">
                <TreeGuides guides={guides[index] ?? []} />
                <div className="flex min-w-0 flex-1 items-center gap-1.5 py-1">
                  <button
                    type="button"
                    aria-pressed={selected}
                    aria-label={note === '' ? title : `${title} (${note})`}
                    disabled={reason !== ''}
                    className={cn(
                      'touch:min-h-11 flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded px-1.5 text-left',
                      selected ? 'bg-primary/10 ring-1 ring-primary' : 'hover:bg-muted',
                      'disabled:text-muted-foreground disabled:hover:bg-transparent',
                    )}
                    onClick={() => onPick(row)}
                  >
                    <Folder className="size-4 shrink-0" aria-hidden="true" />
                    <span className={cn('break-all', item === '' && 'font-semibold')}>{name}</span>
                    {note === '' ? null : (
                      <span className="text-xs text-muted-foreground">{`(${note})`}</span>
                    )}
                  </button>
                  <ActionButton
                    compact
                    action="newFolder"
                    label={`Folder baru di ${title}`}
                    disabled={blockedReason(row) !== ''}
                    onClick={() => {
                      setCreating({ ...row, value: '' });
                      setError(null);
                    }}
                  />
                </div>
              </div>
              {creating !== null && creating.area === place && creating.path === item ? (
                <div className="space-y-1 pb-2">
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label="Nama folder baru"
                      value={creating.value}
                      autoFocus
                      autoComplete="off"
                      onChange={(event) => {
                        setCreating({ ...row, value: event.target.value });
                        setError(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return;
                        event.preventDefault();
                        create();
                      }}
                    />
                    <Button type="button" size="sm" onClick={create}>
                      OK
                    </Button>
                  </div>
                  <FieldError errors={[error]} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-1 text-sm font-medium">Folder tujuan</legend>
      {AREAS.map(list)}
    </fieldset>
  );
}
