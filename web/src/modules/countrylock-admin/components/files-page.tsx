import type { ClFileDto } from '@shared/contract';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { type DataColumn, DataTable, LinkCell, type RowAction } from '@/components/data-table';
import { formatBytes } from '@/components/file-dialog/accept';
import { FilterBar } from '@/components/page/filter-bar';
import { ListPage } from '@/components/page/list-page';
import { ConfirmDeleteDialog } from '@/components/soft-delete/confirm-delete-dialog';
import { Badge } from '@/components/ui/badge';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { describeError } from '@/lib/api/describe-error';
import { formatStamp } from '@/lib/format-stamp';
import { useUrlSyncedText } from '@/modules/access/lib/use-url-synced-text';
import {
  baseNameOf,
  buildFileTree,
  type FileArea,
  folderKey,
  type TreeRow,
} from '../lib/file-tree';
import { AREA_HINTS, AREA_LABELS, ROLE_LABELS, tempTargetOf } from '../lib/labels';
import { draftQueryOptions, filesQueryOptions, useAfterUpload, useRemoveFile } from '../queries';
import { AddFileDialog, type AddFileMode } from './add-file-dialog';
import { BinaryUploadDialog } from './binary-upload';
import { ScriptDraftDialog } from './script-draft-dialog';
import { UsedBy } from './used-by';

const ROLE_COLOR = { settings: 'info', script: 'primary', router: 'secondary' } as const;
/** Lebar indentasi per tingkat folder. */
const INDENT_REM = 1.25;

export interface FilesPageProps {
  q: string;
  onSearchChange: (patch: { q?: string | undefined }) => void;
}

interface AddTarget {
  area: FileArea;
  folder: string;
  mode: AddFileMode;
  chooseArea: boolean;
}

interface FileIssueCount {
  errors: number;
  warnings: number;
  messages: string[];
}

function rowKeyOf(row: TreeRow): string {
  if (row.kind === 'area') return `area:${row.area}`;
  if (row.kind === 'folder') return `folder:${folderKey(row.area, row.folder)}`;
  return row.file.id;
}

function rowNameOf(row: TreeRow): string {
  if (row.kind === 'area') return AREA_LABELS[row.area];
  if (row.kind === 'folder') return row.folder;
  return row.file.path;
}

/**
 * Halaman Berkas draf bundel Country Lock (kit CRUD): pohon dua area, Komputer (pengaturan dan skrip) dan Router jump
 * (berkas yang dikirim ke folder transfer /temp), dengan folder dari awalan jalur. Baris area dan folder dapat dilipat
 * (klik baris atau tombol panah) dan punya aksi "Tambah berkas di sini"; baris berkas membuka editor. Lencana
 * peringatan per berkas dihitung dari temuan draf bundel (`clBundles.draft`); draf yang belum termuat atau gagal =
 * tanpa lencana. Cari di klien (maks. 400 berkas, `CL_FILES_MAX`). Halaman dijaga rute minimal `countrylock: edit`.
 */
export function FilesPage({ q, onSearchChange }: FilesPageProps) {
  const stack = useStackNavigation();
  const list = useQuery(filesQueryOptions());
  const draft = useQuery(draftQueryOptions());
  const remove = useRemoveFile();
  const afterUpload = useAfterUpload();
  const [text, setText] = useUrlSyncedText(q, (value) => onSearchChange({ q: value || undefined }));
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [addTarget, setAddTarget] = useState<AddTarget | null>(null);
  // Folder awal dialog "Unggah berkas teks" area Komputer ('' = akar area); `null` = tertutup.
  const [scriptFolder, setScriptFolder] = useState<string | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<ClFileDto | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ClFileDto | null>(null);

  const needle = text.trim().toLowerCase();
  const searching = needle !== '';
  const rows = useMemo(
    () => buildFileTree(list.data ?? [], collapsed, needle),
    [list.data, collapsed, needle],
  );
  const fileTotal = rows.filter((row) => row.kind === 'file').length;
  const issuesByPath = useMemo(() => {
    const map = new Map<string, FileIssueCount>();
    for (const issue of draft.data?.issues ?? []) {
      if (issue.path === undefined) continue;
      const entry = map.get(issue.path) ?? { errors: 0, warnings: 0, messages: [] };
      if (issue.severity === 'error') entry.errors += 1;
      else entry.warnings += 1;
      entry.messages.push(issue.message);
      map.set(issue.path, entry);
    }
    return map;
  }, [draft.data]);

  const toggle = (key: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const rowToggleKey = (row: TreeRow): string | null =>
    row.kind === 'area'
      ? folderKey(row.area, '')
      : row.kind === 'folder'
        ? folderKey(row.area, row.folder)
        : null;
  const openFile = (id: string) =>
    stack.push({ to: '/countrylock/files/$fileId', params: { fileId: id } });
  // Klik baris: berkas membuka editor; area dan folder melipat/membuka (saat mencari semuanya terbuka).
  const openRow = (row: TreeRow) => {
    if (row.kind === 'file') {
      openFile(row.file.id);
      return;
    }
    const key = rowToggleKey(row);
    if (key !== null && !searching) toggle(key);
  };

  const toggleButton = (row: TreeRow & { kind: 'area' | 'folder' }) => {
    const name = rowNameOf(row);
    return (
      <button
        type="button"
        aria-expanded={row.open}
        aria-label={`${row.open ? 'Lipat' : 'Buka'} ${name}`}
        disabled={searching}
        className="touch:size-11 inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted disabled:opacity-60"
        onClick={() => {
          const key = rowToggleKey(row);
          if (key !== null) toggle(key);
        }}
      >
        {row.open ? (
          <ChevronDown className="size-4" aria-hidden="true" />
        ) : (
          <ChevronRight className="size-4" aria-hidden="true" />
        )}
      </button>
    );
  };

  const pathCell = (row: TreeRow) => {
    if (row.kind === 'area') {
      return (
        <span className="flex items-start gap-1.5">
          {toggleButton(row)}
          <span className="flex flex-col">
            <span className="font-semibold">
              {AREA_LABELS[row.area]}{' '}
              <span className="font-normal text-muted-foreground">({row.fileCount} berkas)</span>
            </span>
            <span className="text-xs text-muted-foreground">
              {AREA_HINTS[row.area]}
              {row.fileCount === 0 ? '. Belum ada berkas.' : ''}
            </span>
          </span>
        </span>
      );
    }
    if (row.kind === 'folder') {
      return (
        <span
          className="flex items-center gap-1.5"
          style={{ paddingLeft: `${row.depth * INDENT_REM}rem` }}
        >
          {toggleButton(row)}
          <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="font-medium">{row.name}</span>
          <span className="text-xs text-muted-foreground">({row.fileCount} berkas)</span>
        </span>
      );
    }
    const { file } = row;
    const counts = issuesByPath.get(file.path);
    const total = counts === undefined ? 0 : counts.errors + counts.warnings;
    return (
      <span className="flex flex-col" style={{ paddingLeft: `${(row.depth + 1) * INDENT_REM}rem` }}>
        <span className="flex flex-wrap items-center gap-2">
          <LinkCell to="/countrylock/files/$fileId" params={{ fileId: file.id }} title={file.path}>
            {baseNameOf(file.path)}
          </LinkCell>
          {counts !== undefined && total > 0 ? (
            <Badge
              variant="soft"
              color={counts.errors > 0 ? 'destructive' : 'warning'}
              title={counts.messages.join('\n')}
            >
              {total} peringatan
            </Badge>
          ) : null}
        </span>
        {file.role === 'router' ? (
          <span className="text-xs text-muted-foreground">
            Dikirim ke folder transfer {tempTargetOf(file.path)}
          </span>
        ) : null}
        {file.role === 'settings' ? (
          <span className="text-xs text-muted-foreground">
            Wajib ada; diubah lewat Pengaturan Router, tidak dapat dihapus.
          </span>
        ) : null}
        <UsedBy file={file} />
      </span>
    );
  };

  const fileOnly = (render: (file: ClFileDto) => React.ReactNode) => (row: TreeRow) =>
    row.kind === 'file' ? render(row.file) : null;

  const columns: DataColumn<TreeRow>[] = [
    { id: 'path', header: 'Nama berkas', mobile: 'title', cell: pathCell },
    {
      id: 'role',
      header: 'Peran',
      mobile: 'badge',
      cell: fileOnly((file) => (
        <Badge variant="soft" color={ROLE_COLOR[file.role]}>
          {ROLE_LABELS[file.role]}
        </Badge>
      )),
    },
    {
      id: 'kind',
      header: 'Jenis',
      cell: fileOnly((file) => (file.kind === 'binary' ? 'Biner' : 'Teks')),
    },
    {
      id: 'rev',
      header: 'Versi',
      align: 'right',
      cell: fileOnly((file) => `Revisi ${file.headRev}`),
    },
    {
      id: 'size',
      header: 'Ukuran',
      align: 'right',
      cell: fileOnly((file) => formatBytes(file.size)),
    },
    {
      id: 'updated',
      header: 'Diubah',
      className: 'text-sm text-muted-foreground',
      cell: fileOnly((file) => `${formatStamp(file.updatedAt)} oleh ${file.updatedBy}`),
    },
  ];

  const addActions = (area: FileArea, folder: string): RowAction[] => {
    const scope = folder === '' ? AREA_LABELS[area] : folder;
    if (area === 'computer') {
      return [
        {
          id: 'add',
          action: 'create',
          label: `Tambah skrip di ${scope}`,
          shortLabel: 'Tambah skrip di sini',
          onSelect: () => undefined,
          submenu: [
            {
              id: 'add-text',
              action: 'create',
              label: `Skrip baru di ${scope}`,
              shortLabel: 'Skrip baru',
              onSelect: () => setAddTarget({ area, folder, mode: 'text', chooseArea: false }),
            },
            {
              id: 'add-upload',
              action: 'upload',
              label: `Unggah berkas teks di ${scope}`,
              shortLabel: 'Unggah berkas teks',
              onSelect: () => setScriptFolder(folder),
            },
          ],
        },
      ];
    }
    return [
      {
        id: 'add',
        action: 'create',
        label: `Tambah berkas di ${scope}`,
        shortLabel: 'Tambah berkas di sini',
        onSelect: () => undefined,
        submenu: [
          {
            id: 'add-text',
            action: 'create',
            label: `Berkas teks di ${scope}`,
            shortLabel: 'Berkas teks',
            onSelect: () => setAddTarget({ area, folder, mode: 'text', chooseArea: false }),
          },
          {
            id: 'add-upload',
            action: 'upload',
            label: `Unggah berkas di ${scope}`,
            shortLabel: 'Unggah berkas',
            onSelect: () => setAddTarget({ area, folder, mode: 'upload', chooseArea: false }),
          },
        ],
      },
    ];
  };

  const actions = (row: TreeRow): RowAction[] => {
    if (row.kind === 'area') return addActions(row.area, '');
    if (row.kind === 'folder') return addActions(row.area, row.folder);
    const { file } = row;
    return [
      {
        id: 'replace',
        action: 'upload',
        label: `Ganti berkas ${file.path}`,
        shortLabel: 'Ganti berkas',
        hidden: file.kind !== 'binary',
        onSelect: () => setReplaceTarget(file),
      },
      {
        id: 'delete',
        action: 'delete',
        label: `Hapus ${file.path}`,
        shortLabel: 'Hapus',
        // settings.json wajib ada (bundel tidak dapat terbit tanpanya); editor berkas juga menyembunyikannya.
        hidden: file.role === 'settings',
        busy: remove.isPending && remove.variables === file.id,
        disabled: remove.isPending,
        onSelect: () => setDeleteTarget(file),
      },
    ];
  };

  const confirmDelete = () => {
    const target = deleteTarget;
    if (!target) return;
    remove.mutate(target.id, {
      onSuccess: () => toast.success(`${target.path} dihapus`),
      onError: (error) => toast.error(describeError(error)),
      onSettled: () => setDeleteTarget(null),
    });
  };

  return (
    <>
      <ListPage
        title="Berkas Country Lock"
        count={list.isSuccess && (fileTotal > 0 || searching) ? `${fileTotal} berkas` : undefined}
        createAction={{
          label: 'Tambah berkas',
          onClick: () =>
            setAddTarget({ area: 'computer', folder: '', mode: 'text', chooseArea: true }),
        }}
        filters={
          <FilterBar
            search={{
              value: text,
              onChange: setText,
              placeholder: 'Cari nama berkas',
              label: 'Cari berkas',
            }}
          />
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">
          Draf bundel: setiap Simpan menambah satu revisi. Bundel baru dibuat lewat Terbitkan di
          halaman Bundel Country Lock.
        </p>
        <DataTable
          rows={rows}
          rowKey={rowKeyOf}
          columns={columns}
          label="Daftar berkas Country Lock"
          onOpen={openRow}
          selectLabel={rowNameOf}
          actions={actions}
          empty="Belum ada berkas."
          isLoading={list.isPending}
          isError={list.isLoadingError}
          onRetry={() => void list.refetch()}
        />
      </ListPage>
      <AddFileDialog
        open={addTarget !== null}
        onOpenChange={(next) => {
          if (!next) setAddTarget(null);
        }}
        area={addTarget?.area ?? 'computer'}
        chooseArea={addTarget?.chooseArea ?? false}
        folder={addTarget?.folder ?? ''}
        {...(addTarget === null ? {} : { mode: addTarget.mode })}
        onCreated={(file) => openFile(file.id)}
      />
      <ScriptDraftDialog
        open={scriptFolder !== null}
        onOpenChange={(next) => {
          if (!next) setScriptFolder(null);
        }}
        initialFolder={scriptFolder ?? ''}
        onSaved={(file) => openFile(file.id)}
      />
      <BinaryUploadDialog
        open={replaceTarget !== null}
        onOpenChange={(next) => {
          if (!next) setReplaceTarget(null);
        }}
        {...(replaceTarget === null ? {} : { fixedPath: replaceTarget.path })}
        title="Ganti berkas"
        onUploaded={afterUpload}
      />
      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        count={1}
        subject={deleteTarget ? `berkas ${deleteTarget.path}` : 'berkas'}
        permanent
        usage="Riwayat revisinya tetap tersimpan di server; berkas dapat dibuat lagi dengan nama yang sama. Bundel yang sudah terbit tidak terpengaruh."
        onConfirm={confirmDelete}
        busy={remove.isPending}
      />
    </>
  );
}
