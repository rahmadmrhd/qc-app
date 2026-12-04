import type { ClFileDto } from '@shared/contract';
import { CL_BINARY_MAX_BYTES } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { formatBytes } from '@/components/file-dialog/accept';
import { FilePicker } from '@/components/file-dialog/file-picker';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { describeError } from '@/lib/api/describe-error';
import { type FileArea, joinPath, newFileProblem } from '../lib/file-tree';
import { AREA_HINTS, AREA_OPTIONS, tempTargetOf } from '../lib/labels';
import { uploadBinary } from '../lib/upload-chunks';
import { filesQueryOptions, foldersQueryOptions, useAfterUpload, useSaveFile } from '../queries';
import { FolderField } from './folder-field';

const FORM_ID = 'cl-add-file-form';
const MODE_OPTIONS = [
  { value: 'text', label: 'Ketik teks (isi disunting sesudahnya)' },
  { value: 'upload', label: 'Unggah berkas' },
];

export type AddFileMode = 'text' | 'upload';

export interface AddFileDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Area awal; `chooseArea` menampilkan pilihan area (tombol Tambah berkas di header, tanpa awalan). */
  area: FileArea;
  chooseArea?: boolean;
  /** Folder awal ('' = akar area); dapat diubah di dialog. */
  folder: string;
  /** Cara awal untuk area Router jump; area Komputer selalu skrip teks. */
  mode?: AddFileMode;
  /** Nama berkas yang sudah terisi saat dialog dibuka (mis. nama rujukan /temp dari skrip). */
  initialName?: string;
  /** Berkas sudah dibuat (teks kosong revisi 1, atau biner terunggah); pemanggil membukanya. */
  onCreated: (file: ClFileDto) => void;
}

/**
 * Dialog tambah berkas per area dan folder. Area Komputer = skrip teks; area Router jump = pilihan Ketik teks atau
 * Unggah berkas biner (maks. 64 MB). Jalur akhir = `folder/nama` (folder boleh kosong = akar area; folder yang belum ada
 * dibuat saat berkas disimpan). Ditolak: jalur tak sah, `settings.json`, jenis yang ditolak, dan jalur yang bentrok.
 */
export function AddFileDialog({
  open,
  onOpenChange,
  area: initialArea,
  chooseArea = false,
  folder,
  mode,
  initialName = '',
  onCreated,
}: AddFileDialogProps) {
  const files = useQuery({ ...filesQueryOptions(), enabled: open });
  const folders = useQuery({ ...foldersQueryOptions(), enabled: open });
  const save = useSaveFile();
  const afterUpload = useAfterUpload();
  const [area, setArea] = useState(initialArea);
  const [chosenFolder, setChosenFolder] = useState(folder);
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<AddFileMode>(mode ?? 'text');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const uploading = progress !== null;
  const effectiveMode: AddFileMode = area === 'router' ? chosen : 'text';

  useEffect(() => {
    if (open) {
      setArea(initialArea);
      setChosenFolder(folder);
      setName(initialName);
      setChosen(mode ?? 'text');
      setFile(null);
      setProgress(null);
      setError(null);
    } else {
      controller.current?.abort();
    }
  }, [open, initialArea, folder, mode, initialName]);

  const fullPath = (base: string) => joinPath(chosenFolder, base);

  const pick = (picked: File[]) => {
    const first = picked[0];
    if (!first) return;
    setError(null);
    if (first.size === 0) {
      setError('Berkas kosong');
      return;
    }
    if (first.size > CL_BINARY_MAX_BYTES) {
      setError(`Ukuran melebihi ${formatBytes(CL_BINARY_MAX_BYTES)}`);
      return;
    }
    setFile(first);
    if (name.trim() === '') setName(first.name);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (uploading) return;
    const base = name.trim();
    const target = fullPath(base);
    const problem = newFileProblem(files.data ?? [], folders.data ?? [], base, target);
    if (problem !== null) {
      setError(problem);
      return;
    }
    if (effectiveMode === 'upload' && !file) {
      setError('Pilih berkas yang akan diunggah');
      return;
    }
    setError(null);
    if (effectiveMode === 'text') {
      save.mutate(
        {
          path: target,
          role: area === 'router' ? 'router' : 'script',
          text: '',
          message: 'Berkas dibuat',
        },
        {
          onSuccess: (created) => {
            onCreated(created);
            onOpenChange(false);
          },
          onError: (failure) => setError(describeError(failure)),
        },
      );
      return;
    }
    if (!file) return;
    setProgress(0);
    const abort = new AbortController();
    controller.current = abort;
    try {
      const saved = await uploadBinary(file, target, {
        signal: abort.signal,
        onProgress: (sent, total) => setProgress(Math.round((sent / total) * 100)),
      });
      afterUpload(saved);
      if (abort.signal.aborted) {
        toast.info(`${saved.path} sempat selesai diunggah sebelum dibatalkan`);
        return;
      }
      toast.success(`${saved.path} diunggah`);
      onCreated(saved);
      onOpenChange(false);
    } catch (failure) {
      if (!abort.signal.aborted) setError(describeError(failure));
    } finally {
      setProgress(null);
      controller.current = null;
    }
  };

  const title = area === 'router' ? 'Tambah berkas router jump' : 'Skrip baru';
  const preview = name.trim() === '' ? null : fullPath(name.trim());

  return (
    <FormDialogShell
      open={open}
      onOpenChange={onOpenChange}
      formId={FORM_ID}
      title={title}
      description={AREA_HINTS[area]}
      submitting={save.isPending || uploading}
      submitLabel={effectiveMode === 'upload' ? 'Unggah' : 'Buat'}
    >
      <form id={FORM_ID} onSubmit={(event) => void submit(event)} className="space-y-4">
        {chooseArea ? (
          <Select
            id="cl-add-area"
            label="Area"
            options={AREA_OPTIONS}
            value={area}
            disabled={uploading}
            onValueChange={(value) => {
              setArea(value as FileArea);
              setChosenFolder('');
            }}
          />
        ) : null}
        {area === 'router' ? (
          <Select
            id="cl-add-mode"
            label="Cara menambah"
            options={MODE_OPTIONS}
            value={chosen}
            disabled={uploading}
            onValueChange={(value) => setChosen(value as AddFileMode)}
          />
        ) : null}
        <FolderField
          area={area}
          value={chosenFolder}
          onChange={setChosenFolder}
          disabled={uploading}
        />
        {effectiveMode === 'upload' ? (
          <div className="space-y-1.5">
            <Label>Berkas</Label>
            <div className="flex flex-wrap items-center gap-3">
              <FilePicker accept={[]} anyType disabled={uploading} onFiles={pick}>
                Pilih berkas
              </FilePicker>
              <span className="min-w-0 truncate text-sm text-muted-foreground">
                {file ? `${file.name} (${formatBytes(file.size)})` : 'Belum ada berkas dipilih'}
              </span>
            </div>
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="cl-add-name" required>
            Nama berkas
          </Label>
          <Input
            id="cl-add-name"
            value={name}
            required
            aria-required="true"
            disabled={uploading}
            autoComplete="off"
            placeholder={area === 'router' ? 'mis. system.npk' : 'mis. mikrotik-ac.txt'}
            onChange={(event) => setName(event.target.value)}
          />
          {preview !== null ? (
            <p className="text-xs text-muted-foreground">
              Jalur di bundel: <code>{preview}</code>
              {area === 'router' ? (
                <>
                  {' '}
                  (dikirim ke folder transfer <code>{tempTargetOf(preview)}</code> di router jump)
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        {progress === null ? null : (
          <div className="space-y-1">
            <progress
              className="h-2 w-full"
              value={progress}
              max={100}
              aria-label="Kemajuan unggahan"
            />
            <p className="text-sm text-muted-foreground">
              Mengunggah… {progress}%. Tutup dialog (X atau Esc) untuk membatalkan.
            </p>
          </div>
        )}
        {error === null ? null : (
          <Alert color="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </form>
    </FormDialogShell>
  );
}
