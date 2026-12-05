import type { ClFolderDto } from '@shared/contract';
import { pathKey } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { FieldError } from '@/components/field-error';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api';
import { describeError } from '@/lib/api/describe-error';
import {
  type FileArea,
  folderList,
  folderProblem,
  folderRoomProblem,
  joinPath,
} from '../lib/file-tree';
import { AREA_OPTIONS } from '../lib/labels';
import { filesQueryOptions, foldersQueryOptions, useCreateClFolder } from '../queries';
import { FolderField } from './folder-field';

const FORM_ID = 'cl-new-folder';
const NAME_ERROR_ID = 'cl-new-folder-name-error';

export interface NewFolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Area awal; dapat diganti di dialog (folder induk lalu kembali ke akar). */
  area: FileArea;
  /** Folder induk awal ('' = akar area). */
  initialParent: string;
  onCreated: (folder: ClFolderDto) => void;
}

function nameProblem(name: string): string | null {
  if (name === '') return 'Nama folder wajib diisi';
  return name.includes('/') || name.includes('\\')
    ? 'Nama folder tidak boleh memuat garis miring; pilih Folder induk'
    : null;
}

/** Dialog Folder baru di salah satu area: area, folder induk, dan nama. Dirender di luar `<form>` pemanggil. */
export function NewFolderDialog({
  open,
  onOpenChange,
  area: initialArea,
  initialParent,
  onCreated,
}: NewFolderDialogProps) {
  const files = useQuery({ ...filesQueryOptions(), enabled: open });
  const folders = useQuery({ ...foldersQueryOptions(), enabled: open });
  const create = useCreateClFolder();
  const [area, setArea] = useState(initialArea);
  const [parent, setParent] = useState(initialParent);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setArea(initialArea);
    setParent(initialParent);
    setName('');
    setNameError(null);
    setError(null);
  }, [open, initialArea, initialParent]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (create.isPending) return;
    const base = name.trim();
    const path = joinPath(parent, base);
    const known = folderList(files.data ?? [], folders.data ?? [], area);
    const problem =
      nameProblem(base) ??
      folderProblem(files.data ?? [], path) ??
      (known.some((other) => pathKey(other) === pathKey(path)) ? 'Folder sudah ada' : null) ??
      folderRoomProblem(folders.data ?? [], area, path);
    setNameError(problem);
    setError(null);
    if (problem !== null) return;
    create.mutate(
      { area, path },
      {
        onSuccess: (folder) => {
          toast.success(`Folder ${folder.path} dibuat`);
          onCreated(folder);
          onOpenChange(false);
        },
        onError: (failure) => {
          const pathMessage = failure instanceof ApiError ? failure.fields?.path : undefined;
          if (pathMessage) setNameError(pathMessage);
          else setError(describeError(failure));
        },
      },
    );
  };

  return (
    <FormDialogShell
      open={open}
      onOpenChange={onOpenChange}
      formId={FORM_ID}
      title="Folder baru"
      description="Folder tetap ada walau belum berisi berkas."
      submitting={create.isPending}
      submitLabel="Buat"
    >
      <form id={FORM_ID} onSubmit={submit} className="space-y-4">
        <Select
          id="cl-new-folder-area"
          label="Area"
          options={AREA_OPTIONS}
          value={area}
          onValueChange={(value) => {
            setArea(value as FileArea);
            setParent('');
            setNameError(null);
          }}
        />
        <FolderField
          area={area}
          label="Folder induk"
          value={parent}
          onChange={(path) => {
            setParent(path);
            setNameError(null);
          }}
        />
        <div className="space-y-1.5">
          <Label htmlFor="cl-new-folder-name" required>
            Nama
          </Label>
          <Input
            id="cl-new-folder-name"
            value={name}
            required
            aria-required="true"
            aria-invalid={nameError !== null}
            aria-describedby={nameError === null ? undefined : NAME_ERROR_ID}
            autoComplete="off"
            onChange={(event) => {
              setName(event.target.value);
              setNameError(null);
            }}
          />
          <div id={NAME_ERROR_ID}>
            <FieldError errors={[nameError]} />
          </div>
        </div>
        {error === null ? null : (
          <Alert color="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </form>
    </FormDialogShell>
  );
}
