import { pathKey } from '@shared/countrylock-bundle';
import {
  type ClBatchOperation,
  type ClBatchPreviewDto,
  type ClFileClashChoice,
  operationTargetKey,
} from '@shared/countrylock-operations';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { ActionButton } from '@/components/action-button';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { describeError } from '@/lib/api/describe-error';
import type { SelectedSubject } from '../lib/file-selection';
import { areaOf, baseNameOf, filesUnder, joinPath } from '../lib/file-tree';
import { AREA_LABELS } from '../lib/labels';
import { isUnder } from '../lib/upload-stage';
import { filesQueryOptions, useApplyClBatch, usePreviewClBatch } from '../queries';
import { DestinationPicker, foldersOnPath, type Place } from './destination-picker';
import { isOutdated, PreviewFrame, WithDraftLists } from './operation-parts';
import { type FolderClashChoice, OperationPreview } from './operation-preview';

const FORM_ID = 'cl-batch-operation';

export interface BatchIntent {
  type: 'move' | 'delete';
  subjects: readonly SelectedSubject[];
}

export interface BatchOperationDialogProps {
  intent: BatchIntent | null;
  onOpenChange: (open: boolean) => void;
  /** Operasi berhasil diterapkan; dipanggil sesudah dialog diminta menutup. */
  onDone: () => void;
}

const VERBS: Record<BatchIntent['type'], { title: string; apply: string; done: string }> = {
  move: { title: 'Pindahkan', apply: 'Pindahkan', done: 'dipindahkan' },
  delete: { title: 'Hapus', apply: 'Hapus', done: 'dihapus' },
};

const has = (choices: Readonly<Record<string, unknown>>): boolean =>
  Object.keys(choices).length > 0;

/**
 * Dialog pindah atau hapus massal berkas dan folder Country Lock (spek 2026-12-05 §5.2): pindah memilih satu folder
 * tujuan lalu pratinjau, hapus langsung pratinjau. Semua sasaran diterapkan sekaligus atau tidak sama sekali.
 */
export function BatchOperationDialog({ intent, onOpenChange, onDone }: BatchOperationDialogProps) {
  if (intent === null) return null;
  return (
    <BatchSteps
      key={JSON.stringify(intent)}
      intent={intent}
      onOpenChange={onOpenChange}
      onDone={onDone}
    />
  );
}

function BatchSteps({
  intent,
  onOpenChange,
  onDone,
}: BatchOperationDialogProps & { intent: BatchIntent }) {
  const { subjects } = intent;
  const verb = VERBS[intent.type];
  const deleting = intent.type === 'delete';
  const files = useQuery(filesQueryOptions());
  const apply = useApplyClBatch();
  const [reviewing, setReviewing] = useState(deleting);
  const [picked, setPicked] = useState<Place | null>(null);
  const [added, setAdded] = useState<readonly Place[]>([]);
  const [folderChoices, setFolderChoices] = useState<Record<string, FolderClashChoice>>({});
  const [fileChoices, setFileChoices] = useState<Record<string, ClFileClashChoice>>({});
  const [outdated, setOutdated] = useState<string | null>(null);

  const targets = subjects.map((subject) => subject.target);
  /** Folder baru dari pemilih yang benar-benar dikirim: hanya yang di jalur tujuan. */
  const createFolders = picked === null ? [] : foldersOnPath(added, picked);
  const operation: ClBatchOperation | null = deleting
    ? { type: 'delete', targets }
    : picked === null
      ? null
      : {
          type: 'move',
          targets,
          toArea: picked.area,
          toFolder: picked.path,
          ...(has(folderChoices) ? { onFolderClash: folderChoices } : {}),
          ...(has(fileChoices) ? { onFileClash: fileChoices } : {}),
          ...(createFolders.length === 0 ? {} : { createFolders }),
        };

  const preview = usePreviewClBatch(reviewing ? operation : null);
  const data = reviewing ? preview.data : undefined;
  const canApply =
    data !== undefined &&
    !preview.isPlaceholderData &&
    !preview.isFetching &&
    !preview.isError &&
    data.unresolved === 0 &&
    data.blockers.length === 0 &&
    data.skipped.length < subjects.length &&
    !apply.isPending;

  /** Baris folder sasaran tanpa berkas, yang tak ada di daftar perubahan berkas. */
  const emptyFolders = (shown: ClBatchPreviewDto, current: ClBatchOperation): string[] => {
    const loaded = files.data;
    if (loaded === undefined) return [];
    const empty = subjects.filter(
      ({ target, area, path }) =>
        target.kind === 'folder' && filesUnder(loaded, area, path).length === 0,
    );
    if (current.type === 'delete') return empty.map((subject) => subject.path);
    const skipped = new Set(shown.skipped.map((item) => `${item.area}:${pathKey(item.path)}`));
    return empty
      .filter(({ area, path }) => !skipped.has(`${area}:${pathKey(path)}`))
      .map(({ target, area, path }) => {
        const key = operationTargetKey(target);
        const renamed = shown.folderClashes.find((clash) => clash.key === key)?.renamedTo;
        const to = renamed ?? joinPath(current.toFolder, baseNameOf(path));
        const suffix = current.toArea === area ? '' : ` (${AREA_LABELS[current.toArea]})`;
        return `${path} → ${to} (folder kosong)${suffix}`;
      });
  };

  /** Folder tujuan satu sasaran berubah: pilihan bentrok berkas di dalam sasaran itu dihitung ulang. */
  const chooseFolder = (key: string, choice: FolderClashChoice) => {
    const source = subjects.find((subject) => operationTargetKey(subject.target) === key);
    setFolderChoices((previous) => ({ ...previous, [key]: choice }));
    setFileChoices((previous) => {
      if (source === undefined) return {};
      const inside = new Set(
        (files.data ?? [])
          .filter(
            (file) =>
              areaOf(file) === source.area && isUnder(pathKey(file.path), pathKey(source.path)),
          )
          .map((file) => file.id),
      );
      return Object.fromEntries(Object.entries(previous).filter(([id]) => !inside.has(id)));
    });
    setOutdated(null);
  };

  /** Tujuan berubah: pilihan bentrok lama tidak berlaku lagi. */
  const resetChoices = () => {
    setFolderChoices({});
    setFileChoices({});
    setOutdated(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (operation !== null) setReviewing(true);
  };

  const run = () => {
    if (!canApply || operation === null) return;
    const moving = subjects.length - data.skipped.length;
    setOutdated(null);
    apply.mutate(
      { operation, token: data.token },
      {
        onSuccess: (result) => {
          const count = deleting ? result.removed : result.moved;
          toast.success(
            count === 0 ? `${moving} pilihan ${verb.done}` : `${count} berkas ${verb.done}`,
          );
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

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !apply.isPending) onOpenChange(false);
      }}
    >
      <DialogContent size="full-on-phone" className="sm:max-w-2xl">
        <DialogHeader className="pr-10 max-md:pr-12">
          <DialogTitle>{`${verb.title} ${subjects.length} pilihan`}</DialogTitle>
          <DialogDescription>
            {deleting
              ? 'Periksa dampaknya sebelum menghapus.'
              : 'Semua perubahan diterapkan sekaligus atau tidak sama sekali.'}
          </DialogDescription>
        </DialogHeader>
        {reviewing ? (
          <PreviewFrame outdated={outdated} preview={preview}>
            {data === undefined || operation === null ? null : (
              <OperationPreview
                preview={data}
                type={operation.type}
                folderClashes={data.folderClashes}
                folderChoices={folderChoices}
                fileChoices={fileChoices}
                emptyFolders={emptyFolders(data, operation)}
                added={createFolders}
                skipped={data.skipped.map((item) => item.path)}
                onFolderChoice={chooseFolder}
                onFileChoice={(choices) => {
                  setFileChoices(choices);
                  setOutdated(null);
                }}
              />
            )}
          </PreviewFrame>
        ) : (
          <form id={FORM_ID} onSubmit={submit} className="min-w-0 space-y-3">
            <WithDraftLists>
              {(loadedFiles, loadedFolders) => (
                <DestinationPicker
                  subjects={subjects}
                  files={loadedFiles}
                  folders={loadedFolders}
                  picked={picked}
                  onPick={(place) => {
                    setPicked(place);
                    resetChoices();
                  }}
                  added={added}
                  onAdd={(place) => setAdded((previous) => [...previous, place])}
                />
              )}
            </WithDraftLists>
          </form>
        )}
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
