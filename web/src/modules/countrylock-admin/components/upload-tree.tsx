import type { ClFileDto } from '@shared/contract';
import { Ellipsis, FileText, FileUp, Folder, FolderUp } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { ActionButton } from '@/components/action-button';
import { formatBytes } from '@/components/file-dialog/accept';
import { FilePicker } from '@/components/file-dialog/file-picker';
import { UploadProgress } from '@/components/file-dialog/upload-progress';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { cn } from '@/lib/utils';
import { baseNameOf, type FileArea, folderOf, treeGuides } from '../lib/file-tree';
import { AREA_LABELS } from '../lib/labels';
import {
  fixedPathOf,
  folderRunKey,
  type StagedFile,
  type StageRow,
  stagedPathOf,
  type UploadChoice,
  type UploadPlanRow,
} from '../lib/upload-stage';
import { dragReason, type StageDrag } from '../lib/use-stage-drag';
import type { ActionSheetState, FileAction } from './file-tree-list';
import { TreeGuides } from './tree-guides';

export type UploadRun =
  | { status: 'sending'; fraction: number }
  | { status: 'done'; note: string; path: string }
  | { status: 'failed'; note: string };

/** Isian "Ganti nama" yang sedang terbuka. */
export interface UploadEditing {
  kind: 'file' | 'folder';
  /** Id berkas atau jalur folder. */
  key: string;
  value: string;
}

export const UPLOAD_CHOICES: readonly { value: UploadChoice; label: string }[] = [
  { value: 'skip', label: 'Lewati' },
  { value: 'overwrite', label: 'Timpa' },
  { value: 'rename', label: 'Nama otomatis' },
];

export interface UploadTreeProps {
  area: FileArea;
  /** Folder tujuan dialog ('' = akar area). */
  base: string;
  rows: readonly StageRow[];
  /** Rencana simpan per berkas yang belum tersimpan. */
  plan: ReadonlyMap<string, UploadPlanRow>;
  runs: ReadonlyMap<string, UploadRun>;
  /** Keterangan pemakai berkas yang akan ditimpa ('' = tak ada). */
  usageOf: (existing: ClFileDto) => string;
  /** Peringatan yang ditampilkan di bawah baris berkas. */
  warningsOf: (item: StagedFile) => string[];
  /** Alasan folder baru yang kosong tak dapat dibuat; '' = tidak ada. */
  folderReason: (path: string) => string;
  saving: boolean;
  editing: UploadEditing | null;
  drag: StageDrag | null;
  grab: (source: Omit<StageDrag, 'target'>) => React.PointerEventHandler<HTMLElement>;
  /** Klik pegangan yang bukan ekor seretan: buka pemilih folder. */
  onHandleClick: (row: StageRow) => void;
  onEditingChange: (editing: UploadEditing | null) => void;
  onEditingCommit: () => void;
  onPick: (files: File[]) => void;
  onNewFolder: (parent: string) => void;
  onNewScript: (parent: string) => void;
  actionsOf: (row: StageRow) => readonly FileAction[];
  onResolve: (id: string, choice: UploadChoice) => void;
  onFix: (item: StagedFile) => void;
  onMenu: (sheet: ActionSheetState) => void;
}

const folderOfRow = (row: StageRow): string => (row.kind === 'folder' ? row.path : row.item.folder);

const pathOfRow = (row: StageRow): string =>
  row.kind === 'folder' ? row.path : stagedPathOf(row.item);

/**
 * Susunan daftar unggah sebagai pohon (spek 2026-12-04 §7.2 dan §7.7): tiap baris menunjukkan tujuan, bentrok beserta
 * pilihannya, galat nama, dan kemajuan simpan. Baris juga menjadi tujuan seret-lepas (`data-drop`).
 */
export function UploadTree(props: UploadTreeProps) {
  const { area, base, rows, saving, onPick } = props;
  const desktop = useIsDesktop();
  const guides = useMemo(() => treeGuides(rows.map((row) => row.depth)), [rows]);

  const pickers = (labelled: boolean) => (
    <>
      <FilePicker
        accept={[]}
        anyType
        multiple
        disabled={saving}
        onFiles={onPick}
        {...(labelled ? {} : { iconLabel: 'Pilih berkas' })}
      >
        {labelled ? 'Pilih berkas' : <FileUp aria-hidden />}
      </FilePicker>
      <FilePicker
        accept={[]}
        anyType
        multiple
        directory
        disabled={saving}
        onFiles={onPick}
        {...(labelled ? {} : { iconLabel: 'Pilih folder' })}
      >
        {labelled ? 'Pilih folder' : <FolderUp aria-hidden />}
      </FilePicker>
    </>
  );

  return (
    // `overflow-clip`, bukan `hidden`: kepala pohon harus tetap bisa menempel di penggulir dialog.
    <div className="overflow-clip rounded-lg border text-sm">
      <div className="sticky top-[var(--dialog-header-height,0px)] z-10 flex flex-wrap items-center gap-1.5 border-b bg-popover px-2 py-1.5">
        <p className="mr-auto font-medium">Susunan yang akan disimpan</p>
        {pickers(false)}
        <ActionButton
          compact
          action="newFolder"
          label="Folder baru"
          disabled={saving}
          onClick={() => props.onNewFolder(base)}
        />
        <ActionButton
          compact
          action="newScript"
          label="Skrip baru"
          disabled={saving}
          onClick={() => props.onNewScript(base)}
        />
      </div>
      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
          <p className="font-medium">
            {desktop ? 'Seret berkas atau folder ke sini' : 'Belum ada berkas'}
          </p>
          <p className="max-w-sm text-xs text-muted-foreground">
            {desktop
              ? 'Isi folder dimuat semua, termasuk subfolder. Skrip juga bisa ditulis langsung di sini.'
              : 'Pilih berkas atau folder, atau tulis skrip langsung. Pilih folder bergantung pada peramban ponsel.'}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {pickers(true)}
            <Button
              type="button"
              variant="outline"
              color="primary"
              onClick={() => props.onNewScript(base)}
            >
              Tulis skrip
            </Button>
          </div>
        </div>
      ) : (
        <ul aria-label={`Daftar unggah ${AREA_LABELS[area]}`}>
          {rows.map((row, index) => (
            <UploadRow
              key={row.kind === 'folder' ? `folder:${row.path}` : row.item.id}
              {...props}
              row={row}
              guides={guides[index] ?? []}
              desktop={desktop}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function UploadRow({
  row,
  guides,
  desktop,
  ...props
}: UploadTreeProps & {
  row: StageRow;
  guides: ReturnType<typeof treeGuides>[number];
  desktop: boolean;
}) {
  const { area, editing, drag, saving } = props;
  const path = pathOfRow(row);
  const folder = folderOfRow(row);
  const run = props.runs.get(row.kind === 'file' ? row.item.id : folderRunKey(row.path));
  const done = run?.status === 'done';
  const key = row.kind === 'folder' ? row.path : row.item.id;
  const renaming = editing !== null && editing.kind === row.kind && editing.key === key;
  const movable = !done && (row.kind === 'file' || row.isNew);
  const actions = saving || editing !== null ? [] : props.actionsOf(row);
  const isTarget =
    drag !== null &&
    row.kind === 'folder' &&
    drag.target === folder &&
    dragReason(drag, folder) === '';
  const title = row.kind === 'folder' && row.path === '' ? AREA_LABELS[area] : path;

  const name = (): ReactNode => {
    if (row.kind === 'file') return row.item.name === '' ? '(tanpa nama)' : row.item.name;
    return row.path === '' ? AREA_LABELS[area] : baseNameOf(row.path);
  };

  const note = (): string => {
    if (row.kind === 'file') {
      if (desktop) return '';
      return `${row.item.text === null ? 'Biner' : 'Teks'} · ${formatBytes(row.item.size)}`;
    }
    if (row.path === '') {
      return area === 'router' ? 'menjadi /temp/ di router' : 'pengaturan dan skrip';
    }
    return row.isNew ? 'folder baru' : 'sudah ada';
  };

  let dataPath = path;
  if (row.kind === 'folder') dataPath = `${row.path}/`;

  return (
    <li
      data-slot="upload-row"
      data-path={dataPath}
      data-drop={`f:${folder}`}
      className={cn(
        'flex items-stretch border-b px-2 last:border-b-0',
        row.kind === 'folder' && 'bg-muted/40',
        isTarget && 'bg-primary/10 ring-1 ring-primary ring-inset',
      )}
    >
      <TreeGuides guides={guides} />
      <div className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-1 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {row.kind === 'folder' ? (
            <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          {renaming ? (
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <Input
                aria-label="Nama baru"
                value={editing.value}
                autoFocus
                autoComplete="off"
                onChange={(event) =>
                  props.onEditingChange({ ...editing, value: event.target.value })
                }
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  props.onEditingCommit();
                }}
              />
              <Button type="button" size="sm" onClick={props.onEditingCommit}>
                OK
              </Button>
            </span>
          ) : (
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={cn('break-all', row.kind === 'folder' && 'font-semibold')}>
                {name()}
              </span>
              {note() === '' ? null : (
                <span className="text-xs text-muted-foreground">{note()}</span>
              )}
            </span>
          )}
          {desktop && row.kind === 'file' ? (
            <>
              <Badge
                variant="soft"
                color={row.item.text === null ? 'secondary' : 'info'}
                className="w-14 shrink-0 justify-center"
              >
                {row.item.text === null ? 'Biner' : 'Teks'}
              </Badge>
              <span className="w-16 shrink-0 text-right">{formatBytes(row.item.size)}</span>
            </>
          ) : null}
          {desktop ? (
            <div className="flex shrink-0 justify-end gap-1">
              {actions.map((entry) => (
                <ActionButton
                  key={entry.id}
                  compact
                  action={entry.action}
                  label={entry.label}
                  onClick={entry.onSelect}
                />
              ))}
            </div>
          ) : actions.length === 0 ? null : (
            <Button
              type="button"
              variant="ghost"
              color="secondary"
              size="icon"
              className="size-11 shrink-0"
              aria-label={`Aksi untuk ${title}`}
              aria-haspopup="dialog"
              onClick={() => props.onMenu({ title, actions })}
            >
              <Ellipsis aria-hidden />
            </Button>
          )}
          {movable && path !== '' && !saving && editing === null ? (
            <ActionButton
              compact
              action="drag"
              label={`Pindahkan ${path} (seret, atau tekan untuk memilih folder)`}
              className="touch:size-11 shrink-0 cursor-grab touch-none"
              onPointerDown={props.grab({
                kind: row.kind,
                key,
                label: path,
                from: row.kind === 'folder' ? folderOf(row.path) : row.item.folder,
              })}
              onClick={() => props.onHandleClick(row)}
            />
          ) : (
            <span aria-hidden="true" className="touch:w-11 w-8 shrink-0" />
          )}
        </div>
        {row.kind === 'file' && !done ? <PlanLine {...props} item={row.item} /> : null}
        {row.kind === 'folder' && !done && props.folderReason(row.path) !== '' ? (
          <p className="text-xs text-destructive-text">{props.folderReason(row.path)}</p>
        ) : null}
        {run?.status === 'sending' ? (
          <UploadProgress phase="uploading" fraction={run.fraction} />
        ) : null}
        {run?.status === 'done' ? <p className="text-xs text-success-text">{run.note}</p> : null}
        {row.kind === 'file'
          ? props.warningsOf(row.item).map((warning) => (
              <p key={warning} className="break-all text-xs text-warning-text">
                {warning}
              </p>
            ))
          : null}
        {run?.status === 'failed' ? (
          <p className="text-xs text-destructive-text">{run.note}</p>
        ) : null}
      </div>
    </li>
  );
}

/** Keterangan di bawah baris berkas: galat nama, atau bentrok beserta pilihan dan akibatnya. */
function PlanLine({
  item,
  ...props
}: Omit<UploadTreeProps, 'rows'> & {
  item: StagedFile;
}) {
  const plan = props.plan.get(item.id);
  if (plan === undefined) return null;
  if (plan.action === 'error') {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-destructive-text">{plan.reason}</span>
        {plan.canFix ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="primary"
            disabled={props.saving}
            onClick={() => props.onFix(item)}
          >
            {`Perbaiki: ${fixedPathOf(item)}`}
          </Button>
        ) : null}
      </div>
    );
  }
  if (!plan.conflict) return null;
  const { existing } = plan;
  return (
    <div className="space-y-1 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-warning-text">
          {plan.reason === '' ? `Sudah ada (revisi ${existing?.headRev})` : plan.reason}
        </span>
        <fieldset aria-label={`Pilihan untuk ${stagedPathOf(item)}`} className="flex gap-1">
          {UPLOAD_CHOICES.map((choice) => (
            <Button
              key={choice.value}
              type="button"
              size="sm"
              variant={plan.action === choice.value ? 'solid' : 'outline'}
              color={plan.action === choice.value ? 'primary' : 'secondary'}
              aria-pressed={plan.action === choice.value}
              disabled={props.saving || (choice.value === 'overwrite' && !plan.canOverwrite)}
              onClick={() => props.onResolve(item.id, choice.value)}
            >
              {choice.label}
            </Button>
          ))}
        </fieldset>
      </div>
      {plan.action === 'rename' ? (
        <p className="text-muted-foreground">
          {`→ disimpan sebagai ${baseNameOf(plan.target)}${
            props.area === 'router' ? ' (belum dirujuk, jadi belum ikut bundel)' : ''
          }`}
        </p>
      ) : null}
      {plan.action === 'overwrite' && existing !== null ? (
        <p className="text-muted-foreground">
          {`→ menjadi revisi ${existing.headRev + 1}, riwayat tetap${props.usageOf(existing)}`}
        </p>
      ) : null}
    </div>
  );
}
