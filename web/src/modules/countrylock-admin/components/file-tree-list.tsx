import { operationTargetKey } from '@shared/countrylock-operations';
import { ChevronDown, ChevronRight, Ellipsis, Folder } from 'lucide-react';
import { type MouseEvent, type ReactNode, useMemo } from 'react';
import { ACTIONS, ActionButton, type ActionKind } from '@/components/action-button';
import { LinkCell, type RowSelection, useRangeSelect } from '@/components/data-table';
import { useLongPressSelect } from '@/components/data-table/use-long-press-select';
import { formatBytes } from '@/components/file-dialog/accept';
import { isCardOpenClick } from '@/components/mobile/card-open';
import { useRegisterSelectMode } from '@/components/page/select-mode';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { runAfterOverlays } from '@/lib/nav-stack';
import { cn } from '@/lib/utils';
import { isCovered, targetOfRow } from '../lib/file-selection';
import { baseNameOf, folderKey, type TreeRow, treeGuides } from '../lib/file-tree';
import { AREA_LABELS } from '../lib/labels';
import { TreeGuides } from './tree-guides';

/** Satu aksi baris atau butir lembar "Tambah". */
export interface FileAction {
  id: string;
  action: ActionKind;
  /** Nama aksesibel di tombol ikon desktop (dan isi tooltipnya), mis. "Hapus MIKROTIK/a.rsc". */
  label: string;
  /** Teks di lembar ponsel, tempat judul lembar sudah menyebut barisnya. */
  short: string;
  onSelect: () => void;
  busy?: boolean;
  disabled?: boolean;
}

/** Isi lembar bawah: judul dan daftar aksinya. */
export interface ActionSheetState {
  title: string;
  actions: readonly FileAction[];
}

/** Lembar bawah ponsel: aksi berikon dan berlabel. Aksi dijalankan setelah lembar selesai menutup. */
export function FileActionSheet({
  sheet,
  onClose,
}: {
  sheet: ActionSheetState | null;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={sheet !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent side="bottom" aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle className="break-all pr-8">{sheet?.title}</SheetTitle>
        </SheetHeader>
        <ul className="space-y-1 px-4 pb-4">
          {sheet?.actions.map((entry) => {
            const Icon = ACTIONS[entry.action].icon;
            return (
              <li key={entry.id}>
                <Button
                  type="button"
                  variant="ghost"
                  color={entry.action === 'delete' ? 'destructive' : 'secondary'}
                  className="h-11 w-full justify-start gap-3"
                  disabled={entry.disabled || entry.busy}
                  onClick={() => {
                    onClose();
                    runAfterOverlays(entry.onSelect);
                  }}
                >
                  <Icon aria-hidden />
                  {entry.short}
                </Button>
              </li>
            );
          })}
        </ul>
      </SheetContent>
    </Sheet>
  );
}

export function rowKeyOf(row: TreeRow): string {
  if (row.kind === 'area') return `area:${row.area}`;
  if (row.kind === 'folder') return `folder:${folderKey(row.area, row.folder)}`;
  return row.file.id;
}

/** Nama baris untuk label aksi: area, jalur folder, atau jalur berkas. */
export function rowTitleOf(row: TreeRow): string {
  if (row.kind === 'area') return AREA_LABELS[row.area];
  if (row.kind === 'folder') return row.folder;
  return row.file.path;
}

/** Tingkat garis pohon: area di akar, folder menurut jumlah segmennya, berkas satu tingkat di bawah foldernya. */
function guideDepthOf(row: TreeRow): number {
  if (row.kind === 'area') return 0;
  return row.kind === 'folder' ? row.depth : row.depth + 1;
}

export interface FileTreeListProps {
  rows: readonly TreeRow[];
  /** Saat mencari semua folder terbuka dan tak dapat dilipat. */
  searching: boolean;
  onToggle: (key: string) => void;
  onOpenFile: (id: string) => void;
  actionsOf: (row: TreeRow) => readonly FileAction[];
  hintOf: (row: TreeRow) => string;
  /** Lencana di samping nama berkas (mis. peringatan draf). */
  badgeOf: (row: TreeRow & { kind: 'file' }) => ReactNode;
  onMenu: (sheet: ActionSheetState) => void;
  /** Pilihan untuk pindah dan hapus massal; kuncinya `operationTargetKey`. */
  selection: RowSelection;
}

/** Kunci pilihan sebuah baris; `null` = baris yang tak dapat dipilih. */
function selectKeyOf(row: TreeRow): string | null {
  const target = targetOfRow(row);
  return target === null ? null : operationTargetKey(target);
}

/**
 * Pohon halaman Berkas (spek 2026-12-04 §7.9): baris area, folder, dan berkas dengan garis nesting. Klik badan baris
 * melipat/membuka area dan folder atau membuka editor berkas. Desktop: jenis, revisi, ukuran, dan tombol ikon
 * bertooltip. Ponsel: ringkasan di bawah nama dan satu tombol ⋯ yang membuka lembar bawah.
 *
 * Pilih massal (spek 2026-12-05 §5.2): berkas dan folder berkotak centang (desktop selalu, ponsel di mode pilih lewat
 * tekan lama atau "Pilih" di lembar baris). Folder terpilih mengunci seluruh isinya.
 */
export function FileTreeList({
  rows,
  searching,
  onToggle,
  onOpenFile,
  actionsOf,
  hintOf,
  badgeOf,
  onMenu,
  selection,
}: FileTreeListProps) {
  const desktop = useIsDesktop();
  const guides = useMemo(() => treeGuides(rows.map(guideDepthOf)), [rows]);
  const isSelected = (key: string) => selection.selected.has(key);
  /** Baris tampil yang pilihannya dapat diubah, urut tampil (rentang Shift+klik dan pilih tarik). */
  const selectableIds = rows.flatMap((row) => {
    const key = selectKeyOf(row);
    return key === null || isCovered(row, selection.selected) ? [] : [key];
  });
  const allSelected = selectableIds.length > 0 && selectableIds.every(isSelected);
  const { selecting, bind, exit } = useLongPressSelect(selection, !desktop, { ids: selectableIds });
  const { checkboxProps } = useRangeSelect({
    ids: selectableIds,
    isSelected,
    apply: (ids, on) => {
      selection.setAll(ids, on);
      return undefined;
    },
  });
  useRegisterSelectMode(selecting, {
    count: selection.count,
    allSelected,
    exit,
    toggleAll: () => {
      if (allSelected) selection.clear();
      else selection.setAll(selectableIds, true);
    },
  });

  const toggleKeyOf = (row: TreeRow & { kind: 'area' | 'folder' }) =>
    folderKey(row.area, row.kind === 'area' ? '' : row.folder);

  const open = (row: TreeRow) => {
    if (row.kind === 'file') onOpenFile(row.file.id);
    else if (!searching) onToggle(toggleKeyOf(row));
  };

  const group = (row: TreeRow & { kind: 'area' | 'folder' }) => {
    const Chevron = row.open ? ChevronDown : ChevronRight;
    return (
      <>
        <button
          type="button"
          aria-expanded={row.open}
          aria-label={`${row.open ? 'Lipat' : 'Buka'} ${rowTitleOf(row)}`}
          data-no-longpress=""
          disabled={searching}
          className="touch:size-11 inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted disabled:opacity-60"
          onClick={() => onToggle(toggleKeyOf(row))}
        >
          <Chevron className="size-4" aria-hidden="true" />
        </button>
        {row.kind === 'folder' ? (
          <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : null}
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold break-all">
            {row.kind === 'area' ? `${AREA_LABELS[row.area]} (${row.fileCount})` : row.name}
          </span>
          <span className="text-xs text-muted-foreground">{hintOf(row)}</span>
        </span>
      </>
    );
  };

  const fileCell = (row: TreeRow & { kind: 'file' }) => {
    const { file } = row;
    const hint = hintOf(row);
    return (
      <span className="flex min-w-0 flex-col pl-1">
        <span className="flex flex-wrap items-center gap-2">
          <LinkCell to="/countrylock/files/$fileId" params={{ fileId: file.id }} title={file.path}>
            {baseNameOf(file.path)}
          </LinkCell>
          {badgeOf(row)}
        </span>
        {desktop ? null : (
          <span className="text-xs">
            {`${file.kind === 'binary' ? 'Biner' : 'Teks'} · Revisi ${file.headRev} · ${formatBytes(file.size)}`}
          </span>
        )}
        {hint === '' ? null : (
          <span className="text-xs wrap-anywhere text-muted-foreground">{hint}</span>
        )}
      </span>
    );
  };

  return (
    <ul
      aria-label="Daftar berkas Country Lock"
      className="overflow-hidden rounded-lg border text-sm"
    >
      {rows.map((row, index) => {
        const title = rowTitleOf(row);
        const actions = actionsOf(row);
        const key = selectKeyOf(row);
        const covered = isCovered(row, selection.selected);
        const binding = key === null || covered ? {} : bind(key);
        /** Mode pilih: ketukan mengubah pilihan, kecuali pada tombol di dalam baris (lipat, lencana). */
        const captureClick = (event: MouseEvent<HTMLElement>) => {
          if ((event.target as HTMLElement).closest('[data-no-longpress]')) return;
          if (selecting && covered && row.kind === 'file') {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          binding.onClickCapture?.(event);
        };
        /** Lembar ⋯ baris yang dapat dipilih memuat "Pilih": jalan masuk mode pilih tanpa gestur. */
        const menu =
          key === null || covered
            ? actions
            : [
                ...actions,
                {
                  id: 'select',
                  action: 'select' as const,
                  label: `Pilih ${title}`,
                  short: 'Pilih',
                  onSelect: () => selection.setAll([key], true),
                },
              ];
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: jalur keyboard = tombol lipat dan tautan nama berkas di dalam baris
          <li
            key={rowKeyOf(row)}
            data-slot="file-row"
            data-drop-area={row.area}
            data-drop-folder={row.kind === 'area' ? '' : row.folder}
            {...binding}
            className={cn(
              'flex cursor-pointer items-stretch border-b px-2 last:border-b-0',
              row.kind === 'file' ? 'hover:bg-muted/50' : 'bg-muted/40 hover:bg-muted',
              !desktop &&
                key !== null &&
                '[-webkit-touch-callout:none] data-[pressing]:select-none',
              selecting && 'select-none',
            )}
            onClickCapture={captureClick}
            onClick={(event) => {
              if (isCardOpenClick(event)) open(row);
            }}
          >
            {desktop || selecting ? (
              <div
                data-select-lane={key === null ? undefined : ''}
                className={cn(
                  'flex shrink-0 items-center justify-center',
                  desktop ? 'w-6' : 'w-11 touch-none',
                )}
              >
                {key === null ? null : (
                  <Checkbox
                    aria-label={`Pilih ${row.kind === 'folder' ? `folder ${title}` : title}`}
                    checked={covered || isSelected(key)}
                    disabled={covered}
                    onCheckedChange={() => selection.toggle(key)}
                    {...checkboxProps(key)}
                  />
                )}
              </div>
            ) : null}
            <TreeGuides guides={guides[index] ?? []} />
            <div className="flex min-h-12 min-w-0 flex-1 items-center gap-3 py-1.5">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {row.kind === 'file' ? fileCell(row) : group(row)}
              </div>
              {desktop && row.kind === 'file' ? (
                <>
                  <Badge
                    variant="soft"
                    color={row.file.kind === 'binary' ? 'secondary' : 'info'}
                    className="w-14 shrink-0 justify-center"
                  >
                    {row.file.kind === 'binary' ? 'Biner' : 'Teks'}
                  </Badge>
                  <span className="w-20 shrink-0 text-muted-foreground">
                    Revisi {row.file.headRev}
                  </span>
                  <span className="w-16 shrink-0 text-right">{formatBytes(row.file.size)}</span>
                </>
              ) : null}
              {desktop ? (
                <div className="touch:w-72 flex w-56 shrink-0 justify-end gap-1">
                  {actions.map((entry) => (
                    <ActionButton
                      key={entry.id}
                      compact
                      action={entry.action}
                      label={entry.label}
                      {...(entry.busy === undefined ? {} : { busy: entry.busy })}
                      {...(entry.disabled === undefined ? {} : { disabled: entry.disabled })}
                      onClick={entry.onSelect}
                    />
                  ))}
                </div>
              ) : selecting ? null : (
                <Button
                  type="button"
                  variant="ghost"
                  color="secondary"
                  size="icon"
                  className="size-11 shrink-0"
                  aria-label={`Aksi untuk ${title}`}
                  aria-haspopup="dialog"
                  onClick={() => onMenu({ title, actions: menu })}
                >
                  <Ellipsis aria-hidden />
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
