import type { ClFileDto } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { FieldError } from '@/components/field-error';
import { FilePicker } from '@/components/file-dialog/file-picker';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api';
import { describeError } from '@/lib/api/describe-error';
import { cleanFolder, joinPath, newFileProblem } from '../lib/file-tree';
import { languageOf } from '../lib/language';
import { readTextFile } from '../lib/read-text-file';
import { filesQueryOptions, useSaveFile } from '../queries';
import { CodeEditor } from './code-editor';
import { ScriptWarnings } from './script-warnings';

const FORM_ID = 'cl-script-draft';
const NAME_ERROR_ID = 'cl-script-draft-name-error';

export interface ScriptDraftDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Folder awal ('' = akar area Komputer); dapat diubah di dialog. */
  initialFolder: string;
  /** Skrip sudah tersimpan sebagai berkas di draf; dialog menutup sendiri sesudahnya. */
  onSaved: (file: ClFileDto) => void;
}

/**
 * Dialog skrip baru di area Komputer: folder, nama, dan isi yang ditulis di editor atau diambil dari berkas teks (dapat
 * disunting sebelum disimpan). Skrip tersimpan saat Simpan ditekan. Dirender di luar `<form>` pemanggil.
 */
export function ScriptDraftDialog({
  open,
  onOpenChange,
  initialFolder,
  onSaved,
}: ScriptDraftDialogProps) {
  const files = useQuery({ ...filesQueryOptions(), enabled: open });
  const save = useSaveFile();
  const [folder, setFolder] = useState(initialFolder);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Nomor pembacaan berkas: hasil yang terlambat (dialog sudah ditutup/dibuka lagi, atau berkas lain dipilih) dibuang.
  const reading = useRef(0);

  useEffect(() => {
    reading.current += 1;
    if (!open) return;
    setFolder(initialFolder);
    setName('');
    setText('');
    setNameError(null);
    setFileError(null);
    setError(null);
  }, [open, initialFolder]);

  const base = name.trim();
  const path = joinPath(cleanFolder(folder), base);

  const pick = async (picked: File[]) => {
    const first = picked[0];
    if (!first) return;
    reading.current += 1;
    const current = reading.current;
    setFileError(null);
    const result = await readTextFile(first);
    if (current !== reading.current) return;
    if (!result.ok) {
      setFileError(`${first.name}: ${result.message}`);
      return;
    }
    setText(result.text);
    setName((previous) => (previous.trim() === '' ? first.name : previous));
    setNameError(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const problem = newFileProblem(files.data ?? [], base, path);
    setNameError(problem);
    setError(null);
    if (problem !== null) return;
    save.mutate(
      { path, role: 'script', text, message: 'Skrip dibuat' },
      {
        onSuccess: (created) => {
          onSaved(created);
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
      title="Skrip baru"
      description="Tulis isinya di editor atau ambil dari berkas teks. Skrip masuk draf begitu disimpan."
      submitting={save.isPending}
      submitLabel="Simpan"
      size="xl"
    >
      <form id={FORM_ID} onSubmit={submit} className="min-w-0 space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="cl-script-draft-folder">Folder</Label>
          <Input
            id="cl-script-draft-folder"
            value={folder}
            autoComplete="off"
            placeholder="Kosong = langsung di area Komputer, mis. MIKROTIK"
            onChange={(event) => {
              setFolder(event.target.value);
              setNameError(null);
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cl-script-draft-name" required>
            Nama
          </Label>
          <Input
            id="cl-script-draft-name"
            value={name}
            required
            aria-required="true"
            aria-invalid={nameError !== null}
            aria-describedby={nameError === null ? undefined : NAME_ERROR_ID}
            autoComplete="off"
            placeholder="mis. mikrotik-ac.rsc"
            onChange={(event) => {
              setName(event.target.value);
              setNameError(null);
            }}
          />
          <div id={NAME_ERROR_ID}>
            <FieldError errors={[nameError]} />
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">Isi</p>
            <FilePicker accept={[]} anyType onFiles={(picked) => void pick(picked)}>
              Ambil dari berkas
            </FilePicker>
          </div>
          <FieldError errors={[fileError]} />
          <CodeEditor
            value={text}
            onChange={setText}
            language={languageOf(base)}
            label="Isi skrip"
          />
        </div>
        <ScriptWarnings path={path} text={text} />
        {error === null ? null : (
          <Alert color="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </form>
    </FormDialogShell>
  );
}
