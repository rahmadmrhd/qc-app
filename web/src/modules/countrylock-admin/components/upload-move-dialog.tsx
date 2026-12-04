import type { ClFileDto, ClFolderDto } from '@shared/contract';
import { pathKey } from '@shared/countrylock-bundle';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ActionButton } from '@/components/action-button';
import { FieldError } from '@/components/field-error';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  baseNameOf,
  cleanFolder,
  type FileArea,
  folderList,
  folderOf,
  folderProblem,
  joinPath,
  treeGuides,
} from '../lib/file-tree';
import { isUnder } from '../lib/upload-stage';
import { TreeGuides } from './tree-guides';

const FORM_ID = 'cl-upload-move';

/** Baris daftar unggah yang akan dipindah. */
export interface UploadMoveSubject {
  kind: 'file' | 'folder';
  /** Id berkas atau jalur folder. */
  key: string;
  /** Jalur lengkapnya di daftar. */
  path: string;
}

export interface UploadMoveDialogProps {
  subject: UploadMoveSubject;
  area: FileArea;
  files: readonly ClFileDto[];
  folders: readonly ClFolderDto[];
  /** Folder yang hanya ada di daftar unggah. */
  staged: readonly string[];
  /** `added` = folder baru yang dibuat di pemilih. */
  onMove: (target: string, added: readonly string[]) => void;
  onClose: () => void;
}

/**
 * Pemilih folder tujuan sebagai pohon untuk "Pindah" di daftar unggah (spek 2026-12-04 §7.2): hanya mengubah susunan
 * yang belum disimpan. Dipasang hanya saat dipakai, sehingga isiannya selalu mulai bersih.
 */
export function UploadMoveDialog({
  subject,
  area,
  files,
  folders,
  staged,
  onMove,
  onClose,
}: UploadMoveDialogProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const [added, setAdded] = useState<readonly string[]>([]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState<{ parent: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const all = folderList(files, folders, area, [...staged, ...added]);
  const hidden = (path: string) =>
    [...collapsed].some((closed) => path !== closed && isUnder(path, closed));
  const shown = ['', ...all.filter((path) => !hidden(path))];
  const depthOf = (path: string) => (path === '' ? 0 : path.split('/').length);
  const guides = treeGuides(shown.map(depthOf));
  // Daftar folder memakai penulisan tersimpan, sedangkan baris yang dipindah bisa ditulis dengan huruf lain.
  const current = pathKey(folderOf(subject.path));
  const isMoved = (path: string) =>
    subject.kind === 'folder' && path !== '' && isUnder(pathKey(path), pathKey(subject.path));
  const reasonOf = (path: string): string => {
    if (isMoved(path)) return 'folder yang dipindah';
    return pathKey(path) === current ? 'lokasi sekarang' : '';
  };
  const merged =
    picked !== null &&
    subject.kind === 'folder' &&
    all.some((path) => pathKey(path) === pathKey(joinPath(picked, baseNameOf(subject.path))));

  const create = () => {
    if (creating === null) return;
    const name = cleanFolder(creating.value);
    const path = joinPath(creating.parent, name);
    const problem =
      name === ''
        ? 'Isi nama folder'
        : name.includes('/')
          ? 'Nama folder tidak boleh memuat garis miring'
          : folderProblem(files, path);
    setError(problem);
    if (problem !== null) return;
    setAdded((previous) => [...previous, path]);
    setCollapsed((previous) => new Set([...previous].filter((key) => key !== creating.parent)));
    setPicked(path);
    setCreating(null);
  };

  const toggle = (path: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (picked === null) return;
    onMove(picked, added);
    onClose();
  };

  return (
    <FormDialogShell
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      formId={FORM_ID}
      title={`Pindahkan ${baseNameOf(subject.path)}`}
      description="Belum disimpan; hanya susunannya yang berubah."
      submitLabel="Pindahkan"
      submitDisabled={picked === null}
    >
      <form id={FORM_ID} onSubmit={submit} className="min-w-0 space-y-3">
        <ul aria-label="Folder tujuan" className="overflow-hidden rounded-lg border text-sm">
          {shown.map((path, index) => {
            const name = path === '' ? 'Akar area' : baseNameOf(path);
            const title = path === '' ? name : path;
            const reason = reasonOf(path);
            const hasChildren = path !== '' && all.some((other) => folderOf(other) === path);
            const Chevron = collapsed.has(path) ? ChevronRight : ChevronDown;
            return (
              <li key={path === '' ? '/' : path} className="border-b px-2 last:border-b-0">
                <div className="flex min-h-11 items-stretch">
                  <TreeGuides guides={guides[index] ?? []} />
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 py-1">
                    {hasChildren ? (
                      <button
                        type="button"
                        aria-expanded={!collapsed.has(path)}
                        aria-label={`Buka atau lipat ${title}`}
                        className="touch:size-11 inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted"
                        onClick={() => toggle(path)}
                      >
                        <Chevron className="size-4" aria-hidden="true" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-pressed={picked === path}
                      aria-label={reason === '' ? name : `${name} (${reason})`}
                      disabled={reason !== ''}
                      className={cn(
                        'touch:min-h-11 flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 text-left',
                        picked === path ? 'bg-primary/10 ring-1 ring-primary' : 'hover:bg-muted',
                        'disabled:text-muted-foreground disabled:hover:bg-transparent',
                      )}
                      onClick={() => setPicked(path)}
                    >
                      <Folder className="size-4 shrink-0" aria-hidden="true" />
                      <span className="break-all">{name}</span>
                      {reason === '' ? null : <span className="text-xs">{`(${reason})`}</span>}
                    </button>
                    <ActionButton
                      compact
                      action="newFolder"
                      label={`Folder baru di ${title}`}
                      disabled={isMoved(path)}
                      onClick={() => {
                        setCreating({ parent: path, value: '' });
                        setError(null);
                      }}
                    />
                  </div>
                </div>
                {creating?.parent === path ? (
                  <div className="space-y-1 pb-2">
                    <div className="flex items-center gap-2">
                      <Input
                        aria-label="Nama folder baru"
                        value={creating.value}
                        autoFocus
                        autoComplete="off"
                        onChange={(event) => {
                          setCreating({ parent: path, value: event.target.value });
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
        {merged ? (
          <Alert color="warning">
            <AlertTitle>Folder bernama sama sudah ada</AlertTitle>
            <AlertDescription>
              Isinya akan digabung. Nama berkas yang bentrok bisa diatur di daftar unggah.
            </AlertDescription>
          </Alert>
        ) : null}
      </form>
    </FormDialogShell>
  );
}
