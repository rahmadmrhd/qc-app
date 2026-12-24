import type { ClFileDto } from '@shared/contract';
import { CL_TEXT_MAX_BYTES, hiddenCharLine, hiddenCharMessage } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FieldError } from '@/components/field-error';
import { FilePicker } from '@/components/file-dialog/file-picker';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api';
import { describeError } from '@/lib/api/describe-error';
import {
  type FileArea,
  folderClash,
  joinPath,
  newFileProblem,
  newNameProblem,
} from '../lib/file-tree';
import { AREA_LABELS, AREA_OPTIONS } from '../lib/labels';
import { languageOf } from '../lib/language';
import { readTextFile } from '../lib/read-text-file';
import { filesQueryOptions, foldersQueryOptions, useSaveFile } from '../queries';
import { CodeEditor } from './code-editor';
import { FolderField } from './folder-field';
import { ScriptWarnings } from './script-warnings';

const FORM_ID = 'cl-script-draft';
const NAME_ERROR_ID = 'cl-script-draft-name-error';
/** Nama bawaan skrip baru per area (spek 2026-12-04 §7.9). */
const DEFAULT_NAMES: Record<FileArea, string> = { computer: 'baru.rsc', router: 'baru.cfg' };
const DESCRIPTIONS: Record<FileArea, string> = {
  computer: 'Tulis isinya di editor atau ambil dari berkas teks. Skrip masuk draf begitu disimpan.',
  router:
    'Berkas teks yang dikirim ke folder transfer /temp di router jump. Ia tidak menjadi pilihan skrip firmware.',
};

/** Isi yang masuk daftar unggah, bukan ke server. */
export interface StagedScript {
  folder: string;
  name: string;
  text: string;
}

export interface ScriptDraftDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Folder awal ('' = akar area); dapat diubah di dialog. */
  initialFolder: string;
  /** Area awal; bawaan Komputer. */
  initialArea?: FileArea;
  /** Tampilkan pilihan Area (tombol Skrip baru di header, tanpa baris asal). */
  chooseArea?: boolean;
  /** Isi nama dengan nama bawaan area (`baru.rsc` / `baru.cfg`); nama bawaan ikut berganti bila area diganti. */
  suggestName?: boolean;
  /** Skrip sudah tersimpan sebagai berkas di draf; dialog menutup sendiri sesudahnya. */
  onSaved?: (file: ClFileDto) => void;
  /** Dipakai dialog unggah: tidak menyimpan apa pun, hasilnya dikembalikan ke daftar. */
  staged?: {
    /** Baris yang disunting; tanpa ini = skrip baru. */
    draft?: { name: string; text: string };
    /** Folder yang baru ada di daftar. */
    extraFolders: readonly string[];
    onStage: (script: StagedScript) => void;
  };
}

/**
 * Dialog skrip baru: folder, nama, dan isi yang ditulis di editor atau diambil dari berkas teks (dapat disunting sebelum
 * disimpan). Area Komputer menghasilkan skrip; area Router jump menghasilkan berkas teks router. Berkas tersimpan saat
 * Simpan ditekan; dengan `staged` isinya hanya masuk daftar unggah. Dirender di luar `<form>` pemanggil.
 */
export function ScriptDraftDialog({
  open,
  onOpenChange,
  initialFolder,
  initialArea = 'computer',
  chooseArea = false,
  suggestName = false,
  onSaved,
  staged,
}: ScriptDraftDialogProps) {
  const files = useQuery({ ...filesQueryOptions(), enabled: open });
  const folders = useQuery({ ...foldersQueryOptions(), enabled: open });
  const save = useSaveFile();
  const [area, setArea] = useState(initialArea);
  const [folder, setFolder] = useState(initialFolder);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Nomor pembacaan berkas: hasil yang terlambat (dialog sudah ditutup/dibuka lagi, atau berkas lain dipilih) dibuang.
  const reading = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  // `isPending` baru terbaca pada render berikutnya: dua Ctrl+S beruntun harus tetap satu kiriman.
  const sending = useRef(false);
  const isStaged = staged !== undefined;
  const draftName = staged?.draft?.name;
  const draftText = staged?.draft?.text;

  useEffect(() => {
    reading.current += 1;
    if (!open) return;
    sending.current = false;
    setArea(initialArea);
    setFolder(initialFolder);
    setName(draftName ?? (suggestName ? DEFAULT_NAMES[initialArea] : ''));
    setText(draftText ?? '');
    setNameError(null);
    setFileError(null);
    setError(null);
  }, [open, initialArea, initialFolder, suggestName, draftName, draftText]);

  const base = name.trim();
  const path = joinPath(folder, base);
  /** Nama yang belum disentuh pengguna: kosong atau masih nama bawaan area. */
  const untouched = (value: string) =>
    value.trim() === '' || (suggestName && value === DEFAULT_NAMES[area]);

  const changeArea = (next: FileArea) => {
    setName((previous) =>
      suggestName && previous === DEFAULT_NAMES[area] ? DEFAULT_NAMES[next] : previous,
    );
    setArea(next);
    setFolder('');
    setNameError(null);
  };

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
    setName((previous) => (untouched(previous) ? first.name : previous));
    setNameError(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending || sending.current) return;
    // Daftar unggah menampilkan bentrok nama sendiri (Lewati, Timpa, Nama otomatis): di sini cukup nama dan foldernya.
    const problem = isStaged
      ? (newNameProblem(base, path) ?? folderClash(files.data ?? [], folder))
      : newFileProblem(files.data ?? [], folders.data ?? [], base, path);
    setNameError(problem);
    setError(null);
    if (problem !== null) return;
    const hidden = hiddenCharLine(text);
    if (hidden !== null) {
      setError(hiddenCharMessage(hidden));
      return;
    }
    if (staged !== undefined) {
      if (new TextEncoder().encode(text).length > CL_TEXT_MAX_BYTES) {
        setError(`Isi melebihi ${CL_TEXT_MAX_BYTES / 1024} KB`);
        return;
      }
      // Dialog masih terpasang selama animasi menutup: Ctrl+S beruntun tak boleh menambah baris kembar.
      sending.current = true;
      staged.onStage({ folder, name: base, text });
      onOpenChange(false);
      return;
    }
    sending.current = true;
    save.mutate(
      area === 'router'
        ? { path, role: 'router', text, message: 'Berkas dibuat' }
        : { path, role: 'script', text, message: 'Skrip dibuat' },
      {
        onSuccess: (created) => {
          toast.success('Skrip dibuat');
          onSaved?.(created);
          onOpenChange(false);
        },
        onError: (failure) => {
          const pathMessage = failure instanceof ApiError ? failure.fields?.path : undefined;
          if (pathMessage) setNameError(pathMessage);
          else {
            setError(describeError(failure));
            toast.error(describeError(failure));
          }
        },
        onSettled: () => {
          sending.current = false;
        },
      },
    );
  };

  return (
    <FormDialogShell
      open={open}
      onOpenChange={onOpenChange}
      formId={FORM_ID}
      title={draftName === undefined ? 'Skrip baru' : 'Sunting skrip'}
      description={
        isStaged
          ? `Masuk ke daftar unggah ${AREA_LABELS[area]}. Belum disimpan.`
          : DESCRIPTIONS[area]
      }
      submitting={save.isPending}
      submitLabel={
        isStaged ? (draftName === undefined ? 'Tambahkan ke daftar' : 'Perbarui') : 'Simpan'
      }
      size="xl"
      autoFocusField={draftName === undefined}
    >
      <form ref={form} id={FORM_ID} onSubmit={submit} className="min-w-0 space-y-4">
        {chooseArea && !isStaged ? (
          <Select
            id="cl-script-draft-area"
            label="Area"
            options={AREA_OPTIONS}
            value={area}
            onValueChange={(value) => changeArea(value as FileArea)}
          />
        ) : null}
        <FolderField
          area={area}
          {...(staged === undefined ? {} : { extraFolders: staged.extraFolders })}
          value={folder}
          onChange={(next) => {
            setFolder(next);
            setNameError(null);
          }}
        />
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
            placeholder={area === 'router' ? 'mis. system.cfg' : 'mis. mikrotik-ac.rsc'}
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
            onSave={() => form.current?.requestSubmit()}
          />
        </div>
        {area === 'computer' ? <ScriptWarnings path={path} text={text} /> : null}
        {error === null ? null : (
          <Alert color="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </form>
    </FormDialogShell>
  );
}
