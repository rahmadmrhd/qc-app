import type { ClArea } from '@shared/countrylock-bundle';
import type {
  ClFileClashChoice,
  ClOperation,
  ClOperationTarget,
} from '@shared/countrylock-operations';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { ActionButton } from '@/components/action-button';
import { FieldError } from '@/components/field-error';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { baseNameOf, filesUnder, folderOf, joinPath, renameProblem } from '../lib/file-tree';
import { AREA_LABELS } from '../lib/labels';
import {
  filesQueryOptions,
  foldersQueryOptions,
  useApplyClOperation,
  usePreviewClOperation,
} from '../queries';
import { DestinationPicker, foldersOnPath, type Place } from './destination-picker';
import { type FolderClashChoice, OperationPreview } from './operation-preview';

const FORM_ID = 'cl-operation';

export interface OperationIntent {
  type: 'rename' | 'move' | 'delete';
  target: ClOperationTarget;
  area: ClArea;
  path: string;
}

export interface OperationDialogProps {
  intent: OperationIntent | null;
  onOpenChange: (open: boolean) => void;
  /** Operasi berhasil diterapkan; dipanggil sesudah dialog diminta menutup. */
  onDone: () => void;
}

const VERBS: Record<OperationIntent['type'], { title: string; apply: string; done: string }> = {
  rename: { title: 'Ganti nama', apply: 'Ganti nama', done: 'diganti namanya' },
  move: { title: 'Pindah', apply: 'Pindahkan', done: 'dipindahkan' },
  delete: { title: 'Hapus', apply: 'Hapus', done: 'dihapus' },
};

const OUTDATED_CODES: readonly string[] = ['CONFLICT', 'VALIDATION', 'NOT_FOUND'];

/** Penerapan ditolak karena keadaan sudah lain dari pratinjaunya: pratinjau harus dihitung ulang. */
function isOutdated(error: unknown): boolean {
  return error instanceof ApiError && OUTDATED_CODES.includes(error.code);
}

/**
 * Dialog ganti nama, pindah, dan hapus berkas atau folder Country Lock (spek 2026-12-04 §7.2): isian, lalu pratinjau
 * dampak yang dihitung server; hapus langsung pratinjau. Semua perubahan diterapkan sekaligus dengan penanda pratinjau.
 */
export function OperationDialog({ intent, onOpenChange, onDone }: OperationDialogProps) {
  if (intent === null) return null;
  return (
    <OperationSteps
      key={JSON.stringify(intent)}
      intent={intent}
      onOpenChange={onOpenChange}
      onDone={onDone}
    />
  );
}

function OperationSteps({
  intent,
  onOpenChange,
  onDone,
}: OperationDialogProps & { intent: OperationIntent }) {
  const verb = VERBS[intent.type];
  const deleting = intent.type === 'delete';
  const files = useQuery(filesQueryOptions());
  const folders = useQuery(foldersQueryOptions());
  const apply = useApplyClOperation();
  const [reviewing, setReviewing] = useState(deleting);
  const [name, setName] = useState(baseNameOf(intent.path));
  const [picked, setPicked] = useState<Place | null>(null);
  const [added, setAdded] = useState<readonly Place[]>([]);
  const [folderChoice, setFolderChoice] = useState<FolderClashChoice | null>(null);
  const [fileChoices, setFileChoices] = useState<Record<string, ClFileClashChoice>>({});
  const [outdated, setOutdated] = useState<string | null>(null);

  const newName = name.trim();
  const nameProblem =
    intent.type === 'rename'
      ? renameProblem(
          files.data ?? [],
          folders.data ?? [],
          { kind: intent.target.kind, area: intent.area, path: intent.path },
          newName,
        )
      : null;
  const destination: Place | null =
    intent.type === 'rename'
      ? newName === '' || newName === baseNameOf(intent.path) || nameProblem !== null
        ? null
        : { area: intent.area, path: joinPath(folderOf(intent.path), newName) }
      : picked === null
        ? null
        : { area: picked.area, path: joinPath(picked.path, baseNameOf(intent.path)) };

  /** Folder baru dari pemilih yang benar-benar dikirim: hanya yang di jalur tujuan. */
  const createFolders = picked === null ? [] : foldersOnPath(added, picked);

  const operation: ClOperation | null = deleting
    ? { type: 'delete', target: intent.target }
    : destination === null
      ? null
      : {
          type: 'move',
          target: intent.target,
          toArea: destination.area,
          toPath: destination.path,
          ...(folderChoice === null ? {} : { onFolderClash: folderChoice }),
          ...(Object.keys(fileChoices).length === 0 ? {} : { onFileClash: fileChoices }),
          ...(createFolders.length === 0 ? {} : { createFolders }),
        };

  const preview = usePreviewClOperation(reviewing ? operation : null);
  const data = reviewing ? preview.data : undefined;
  const canApply =
    data !== undefined &&
    !preview.isPlaceholderData &&
    !preview.isFetching &&
    !preview.isError &&
    data.unresolved === 0 &&
    data.blockers.length === 0 &&
    !apply.isPending;

  /** Folder sasaran tanpa berkas hidup; belum diketahui selama daftar berkas belum termuat. */
  const emptyFolder =
    intent.target.kind === 'folder' &&
    files.data !== undefined &&
    filesUnder(files.data, intent.area, intent.path).length === 0;

  /** Tujuan berubah: pilihan bentrok lama tidak berlaku lagi. */
  const resetChoices = () => {
    setFolderChoice(null);
    setFileChoices({});
    setOutdated(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (operation !== null) setReviewing(true);
  };

  const run = () => {
    if (!canApply || operation === null) return;
    setOutdated(null);
    apply.mutate(
      { operation, token: data.token },
      {
        onSuccess: () => {
          toast.success(`${intent.path} ${verb.done}`);
          onOpenChange(false);
          onDone();
        },
        onError: (error) => {
          if (!isOutdated(error)) {
            toast.error(describeError(error));
            return;
          }
          setOutdated(describeError(error));
          void preview.refetch();
        },
      },
    );
  };

  const form = (
    <form id={FORM_ID} onSubmit={submit} className="min-w-0 space-y-3">
      {intent.type === 'rename' ? (
        <div className="space-y-1.5">
          <Label htmlFor="cl-operation-name" required>
            Nama baru
          </Label>
          <Input
            id="cl-operation-name"
            value={name}
            aria-required="true"
            autoComplete="off"
            onChange={(event) => {
              setName(event.target.value);
              resetChoices();
            }}
          />
          <p className="text-xs break-all text-muted-foreground">
            {`Di ${folderOf(intent.path) === '' ? `akar area ${AREA_LABELS[intent.area]}` : folderOf(intent.path)}`}
          </p>
          <FieldError errors={[nameProblem]} />
        </div>
      ) : files.data === undefined || folders.data === undefined ? (
        files.isError || folders.isError ? (
          <Alert color="destructive">
            <AlertDescription className="flex flex-wrap items-center gap-2">
              Daftar folder tidak dapat dimuat.
              <ActionButton
                action="refresh"
                label="Coba lagi"
                onClick={() => {
                  void files.refetch();
                  void folders.refetch();
                }}
              />
            </AlertDescription>
          </Alert>
        ) : (
          <p role="status" className="text-muted-foreground">
            Memuat folder…
          </p>
        )
      ) : (
        <DestinationPicker
          target={intent.target}
          area={intent.area}
          path={intent.path}
          files={files.data}
          folders={folders.data}
          picked={picked}
          onPick={(place) => {
            setPicked(place);
            resetChoices();
          }}
          added={added}
          onAdd={(place) => setAdded((previous) => [...previous, place])}
        />
      )}
    </form>
  );

  const review = (
    <div className="min-w-0 space-y-4">
      {outdated === null || preview.isError ? null : (
        <Alert color="warning">
          <AlertDescription>{outdated}</AlertDescription>
        </Alert>
      )}
      {preview.isError ? (
        <Alert color="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {describeError(preview.error)}
            <ActionButton
              action="refresh"
              label="Coba lagi"
              onClick={() => void preview.refetch()}
            />
          </AlertDescription>
        </Alert>
      ) : null}
      {preview.isFetching ? (
        <p role="status" className="text-muted-foreground">
          Menghitung pratinjau…
        </p>
      ) : null}
      {/* Pratinjau lama tidak ditampilkan bila yang baru gagal dihitung, mis. sasarannya sudah tak ada. */}
      {data === undefined || preview.isError || operation === null ? null : (
        <OperationPreview
          preview={data}
          operation={operation}
          area={intent.area}
          path={intent.path}
          emptyFolder={emptyFolder}
          added={createFolders}
          onFolderChoice={(choice) => {
            // Bentrok berkas dihitung ulang setelah folder tujuannya berbeda.
            setFolderChoice(choice);
            setFileChoices({});
            setOutdated(null);
          }}
          onFileChoice={(choices) => {
            setFileChoices(choices);
            setOutdated(null);
          }}
        />
      )}
    </div>
  );

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !apply.isPending) onOpenChange(false);
      }}
    >
      <DialogContent size="full-on-phone" className="sm:max-w-2xl">
        <DialogHeader className="pr-10 max-md:pr-12">
          <DialogTitle className="break-all">{`${verb.title} ${intent.path}`}</DialogTitle>
          <DialogDescription>
            {deleting
              ? 'Periksa dampaknya sebelum menghapus.'
              : 'Semua perubahan diterapkan sekaligus atau tidak sama sekali.'}
          </DialogDescription>
        </DialogHeader>
        {reviewing ? review : form}
        <DialogFooter>
          {reviewing && !deleting ? (
            <Button
              type="button"
              variant="ghost"
              color="secondary"
              className="touch:min-h-11 sm:mr-auto"
              disabled={apply.isPending}
              onClick={() => {
                setReviewing(false);
                setOutdated(null);
              }}
            >
              Kembali
            </Button>
          ) : null}
          <ActionButton
            action="cancel"
            disabled={apply.isPending}
            onClick={() => onOpenChange(false)}
          />
          {reviewing ? (
            <ActionButton
              key="apply"
              action={intent.type}
              label={verb.apply}
              color={deleting ? 'destructive' : 'primary'}
              variant="solid"
              busy={apply.isPending}
              disabled={!canApply}
              onClick={run}
            />
          ) : (
            <ActionButton
              key="preview"
              action={intent.type}
              type="submit"
              form={FORM_ID}
              label="Lihat pratinjau"
              color="primary"
              variant="solid"
              disabled={operation === null}
            />
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
