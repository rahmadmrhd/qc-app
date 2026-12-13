import type { ClFileDto } from '@shared/contract';
import type { ClIssue } from '@shared/countrylock-bundle';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ACTIONS, ActionButton } from '@/components/action-button';
import { BulkBar, usePruneSelection, useRowSelection } from '@/components/data-table';
import { FileDropZone } from '@/components/file-dialog/file-drop-zone';
import { FilterBar } from '@/components/page/filter-bar';
import { ListPage } from '@/components/page/list-page';
import { ListState } from '@/components/page/list-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { useUrlSyncedText } from '@/modules/access/lib/use-url-synced-text';
import { can } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { selectableKeys, selectedSubjects } from '../lib/file-selection';
import { areaOf, buildFileTree, type FileArea, type TreeRow } from '../lib/file-tree';
import { AREA_LABELS, tempTargetOf } from '../lib/labels';
import {
  draftQueryOptions,
  filesQueryOptions,
  firmwaresQueryOptions,
  foldersQueryOptions,
  useAfterUpload,
} from '../queries';
import { type BatchIntent, BatchOperationDialog } from './batch-operation-dialog';
import { BinaryUploadDialog } from './binary-upload';
import {
  type ActionSheetState,
  type FileAction,
  FileActionSheet,
  FileTreeList,
} from './file-tree-list';
import { IssueBadge } from './issue-badge';
import { NewFolderDialog } from './new-folder-dialog';
import { OperationDialog, type OperationIntent } from './operation-dialog';
import { PublishDialog } from './publish-dialog';
import { ScriptDraftDialog } from './script-draft-dialog';
import { UploadDialog, type UploadRequest } from './upload-dialog';

/** Keterangan baris area di pohon. */
const AREA_ROW_HINTS: Record<FileArea, string> = {
  computer: 'Pengaturan dan skrip',
  router: 'Dikirim ke /temp di router jump',
};

export interface FilesPageProps {
  q: string;
  onSearchChange: (patch: { q?: string | undefined }) => void;
}

/** Baris asal sebuah dialog: area, folder, dan apakah areanya masih boleh dipilih (aksi di header). */
interface Target {
  area: FileArea;
  folder: string;
  chooseArea: boolean;
}

const HEADER_TARGET: Target = { area: 'computer', folder: '', chooseArea: true };
/** Unggah tanpa baris asal (header, tombol melayang, seret-lepas di luar pohon) mulai di akar Router jump. */
const HEADER_UPLOAD: UploadRequest = { area: 'router', folder: '' };

/** Area dan folder baris pohon di bawah penunjuk saat berkas diseret ke halaman. */
function dropPlaceOf(target: Element): Pick<UploadRequest, 'area' | 'folder'> {
  const row = target.closest('[data-drop-area]');
  if (row === null) return HEADER_UPLOAD;
  return {
    area: row.getAttribute('data-drop-area') as FileArea,
    folder: row.getAttribute('data-drop-folder') ?? '',
  };
}

/**
 * Halaman Berkas draf bundel Country Lock (kit CRUD, spek 2026-12-04 §7.9): pohon dua area, Komputer (pengaturan dan
 * skrip) dan Router jump (berkas yang dikirim ke folder transfer /temp), dengan folder tersimpan di server. Tiap area
 * dan folder punya Unggah, Skrip baru, dan Folder baru; baris berkas membuka editor. Lencana peringatan per berkas
 * dihitung dari temuan draf bundel (`clBundles.draft`); draf yang belum termuat atau gagal = tanpa lencana. Cari di klien
 * (maks. 400 berkas, `CL_FILES_MAX`). Berkas dan folder juga dapat diseret ke baris pohon: dialog unggah terbuka
 * dengan tujuan baris itu. Halaman dijaga rute minimal `countrylock: edit`; Terbitkan butuh `manage`.
 */
export function FilesPage({ q, onSearchChange }: FilesPageProps) {
  const me = useMe();
  const desktop = useIsDesktop();
  const stack = useStackNavigation();
  const list = useQuery(filesQueryOptions());
  const folders = useQuery(foldersQueryOptions());
  const firmwares = useQuery(firmwaresQueryOptions());
  const draft = useQuery(draftQueryOptions());
  const afterUpload = useAfterUpload();
  const [text, setText] = useUrlSyncedText(q, (value) => onSearchChange({ q: value || undefined }));
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [uploadRequest, setUploadRequest] = useState<UploadRequest | null>(null);
  const [scriptTarget, setScriptTarget] = useState<(Target & { suggestName: boolean }) | null>(
    null,
  );
  const [folderTarget, setFolderTarget] = useState<Target | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [sheet, setSheet] = useState<ActionSheetState | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<ClFileDto | null>(null);
  const [operation, setOperation] = useState<OperationIntent | null>(null);
  const [batch, setBatch] = useState<BatchIntent | null>(null);
  const canPublish = can(me, 'countrylock', 'manage');

  const needle = text.trim().toLowerCase();
  const searching = needle !== '';
  const rows = useMemo(
    () => buildFileTree(list.data ?? [], folders.data ?? [], collapsed, needle),
    [list.data, folders.data, collapsed, needle],
  );
  const fileTotal = rows.filter((row) => row.kind === 'file').length;
  // Pencarian menyembunyikan baris, jadi pilihannya dikosongkan; melipat folder tidak.
  const selection = useRowSelection(needle);
  const selectable = useMemo(
    () => selectableKeys(list.data ?? [], folders.data ?? []),
    [list.data, folders.data],
  );
  usePruneSelection(selection, selectable, list.isSuccess && folders.isSuccess);
  const subjects = useMemo(
    () => selectedSubjects(selection.selected, list.data ?? [], folders.data ?? []),
    [selection.selected, list.data, folders.data],
  );
  const issuesByPath = useMemo(() => {
    const map = new Map<string, ClIssue[]>();
    for (const issue of draft.data?.issues ?? []) {
      if (issue.path === undefined) continue;
      map.set(issue.path, [...(map.get(issue.path) ?? []), issue]);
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
  const openFile = (id: string) =>
    stack.push({ to: '/countrylock/files/$fileId', params: { fileId: id } });
  /** Skrip baru di sebuah baris atau header: nama bawaan terisi. */
  const newScript = (target: Target) => setScriptTarget({ ...target, suggestName: true });
  /** Ganti nama, pindah, dan hapus sebuah berkas atau folder; `scope` = sebutannya di label tombol. */
  const operationActions = (subject: Omit<OperationIntent, 'type'>, scope: string): FileAction[] =>
    (['rename', 'move', 'delete'] as const).map((type) => {
      const short = ACTIONS[type].label;
      return {
        id: type,
        action: type,
        label: `${short} ${scope}`,
        short,
        onSelect: () => setOperation({ ...subject, type }),
      };
    });
  const placeActions = (area: FileArea, folder: string): FileAction[] => {
    const scope = folder === '' ? AREA_LABELS[area] : folder;
    const target: Target = { area, folder, chooseArea: false };
    return [
      {
        id: 'upload',
        action: 'upload',
        label: `Unggah ke ${scope}`,
        short: 'Unggah',
        onSelect: () => setUploadRequest({ area, folder }),
      },
      {
        id: 'script',
        action: 'newScript',
        label: `Skrip baru di ${scope}`,
        short: 'Skrip baru',
        onSelect: () => newScript(target),
      },
      {
        id: 'folder',
        action: 'newFolder',
        label: `Folder baru di ${scope}`,
        short: 'Folder baru',
        onSelect: () => setFolderTarget(target),
      },
    ];
  };

  const fileActions = (file: ClFileDto): FileAction[] => {
    const actions: FileAction[] = [
      {
        id: 'open',
        action: file.kind === 'text' ? 'edit' : 'view',
        label: `${file.kind === 'text' ? 'Sunting' : 'Lihat'} ${file.path}`,
        short: file.kind === 'text' ? 'Sunting' : 'Lihat',
        onSelect: () => openFile(file.id),
      },
    ];
    if (file.kind === 'binary') {
      actions.push({
        id: 'replace',
        action: 'upload',
        label: `Ganti berkas ${file.path}`,
        short: 'Ganti berkas',
        onSelect: () => setReplaceTarget(file),
      });
    }
    // settings.json wajib ada (bundel tidak dapat terbit tanpanya); editor berkas juga menyembunyikan aksi ini.
    if (file.role !== 'settings') {
      const subject = { target: { kind: 'file', id: file.id } as const, path: file.path };
      actions.push(...operationActions({ ...subject, area: areaOf(file) }, file.path));
    }
    return actions;
  };

  const actionsOf = (row: TreeRow): FileAction[] => {
    if (row.kind === 'area') return placeActions(row.area, '');
    if (row.kind === 'folder') {
      const { area, folder } = row;
      const target = { kind: 'folder', area, path: folder } as const;
      return [
        ...placeActions(area, folder),
        ...operationActions({ target, area, path: folder }, `folder ${folder}`),
      ];
    }
    return fileActions(row.file);
  };

  const hintOf = (row: TreeRow): string => {
    if (row.kind === 'area') {
      return `${AREA_ROW_HINTS[row.area]}${row.fileCount === 0 ? '. Belum ada berkas.' : ''}`;
    }
    if (row.kind === 'folder') return `${row.fileCount} berkas`;
    const { file } = row;
    if (file.role === 'settings') return 'Wajib ada; tidak dapat dipindah atau dihapus';
    if (file.role === 'router') {
      const target = tempTargetOf(file.path);
      if (file.usedBy === undefined) return target;
      return file.usedBy.length === 0
        ? `${target} · tidak ikut bundel`
        : `${target} · dipakai ${file.usedBy.join(', ')}`;
    }
    return (firmwares.data ?? [])
      .filter((firmware) => firmware.scriptPath === file.path)
      .map((firmware) => `skrip firmware ${firmware.code}`)
      .join(', ');
  };

  const badgeOf = (row: TreeRow & { kind: 'file' }) => (
    <IssueBadge path={row.file.path} issues={issuesByPath.get(row.file.path) ?? []} />
  );

  /** Tombol melayang ponsel: satu lembar berisi semua cara menambah. */
  const openAddSheet = () => {
    const actions: FileAction[] = [
      {
        id: 'upload',
        action: 'upload',
        label: 'Unggah berkas atau folder',
        short: 'Unggah berkas atau folder',
        onSelect: () => setUploadRequest(HEADER_UPLOAD),
      },
      {
        id: 'script',
        action: 'newScript',
        label: 'Skrip baru',
        short: 'Skrip baru',
        onSelect: () => newScript(HEADER_TARGET),
      },
      {
        id: 'folder',
        action: 'newFolder',
        label: 'Folder baru',
        short: 'Folder baru',
        onSelect: () => setFolderTarget(HEADER_TARGET),
      },
    ];
    if (canPublish) {
      actions.push({
        id: 'publish',
        action: 'export',
        label: 'Terbitkan bundel',
        short: 'Terbitkan bundel',
        onSelect: () => setPublishOpen(true),
      });
    }
    setSheet({ title: 'Tambah', actions });
  };

  const loadFailed = list.isLoadingError || folders.isLoadingError;

  return (
    <>
      <ListPage
        title="Berkas Country Lock"
        count={list.isSuccess && (fileTotal > 0 || searching) ? `${fileTotal} berkas` : undefined}
        {...(desktop
          ? {
              actions: (
                <>
                  {canPublish ? (
                    <ActionButton
                      action="export"
                      label="Terbitkan bundel"
                      variant="outline"
                      onClick={() => setPublishOpen(true)}
                    />
                  ) : null}
                  <ActionButton action="newFolder" onClick={() => setFolderTarget(HEADER_TARGET)} />
                  <ActionButton action="newScript" onClick={() => newScript(HEADER_TARGET)} />
                  <ActionButton
                    action="upload"
                    label="Unggah berkas"
                    color="primary"
                    variant="solid"
                    onClick={() => setUploadRequest(HEADER_UPLOAD)}
                  />
                </>
              ),
            }
          : { createAction: { label: 'Tambah atau unggah', onClick: openAddSheet } })}
        bulkBar={
          <BulkBar count={subjects.length} onClear={selection.clear}>
            <ActionButton action="move" onClick={() => setBatch({ type: 'move', subjects })} />
            <ActionButton action="delete" onClick={() => setBatch({ type: 'delete', subjects })} />
          </BulkBar>
        }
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
        <FileDropZone
          onEntries={(dropped, target) => setUploadRequest({ ...dropPlaceOf(target), dropped })}
          labelFor={(target) => {
            const { area, folder } = dropPlaceOf(target);
            const where = folder === '' ? AREA_LABELS[area] : `${AREA_LABELS[area]} / ${folder}`;
            return `Lepaskan untuk mengunggah ke ${where}`;
          }}
        >
          <p className="mb-3 text-sm text-muted-foreground">
            Draf bundel: setiap Simpan menambah satu revisi. Bundel baru dibuat lewat Terbitkan
            bundel.
          </p>
          <ListState
            isError={loadFailed}
            isEmpty={loadFailed}
            onRetry={() => {
              void list.refetch();
              void folders.refetch();
            }}
          >
            {list.isPending ? (
              <div role="status" aria-label="Memuat berkas" className="space-y-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : (
              <FileTreeList
                rows={rows}
                searching={searching}
                onToggle={toggle}
                onOpenFile={openFile}
                actionsOf={actionsOf}
                hintOf={hintOf}
                badgeOf={badgeOf}
                onMenu={setSheet}
                selection={selection}
              />
            )}
          </ListState>
        </FileDropZone>
      </ListPage>
      <FileActionSheet sheet={sheet} onClose={() => setSheet(null)} />
      <UploadDialog request={uploadRequest} onClose={() => setUploadRequest(null)} />
      <ScriptDraftDialog
        open={scriptTarget !== null}
        onOpenChange={(next) => {
          if (!next) setScriptTarget(null);
        }}
        initialArea={scriptTarget?.area ?? 'computer'}
        chooseArea={scriptTarget?.chooseArea ?? false}
        initialFolder={scriptTarget?.folder ?? ''}
        suggestName={scriptTarget?.suggestName ?? false}
        onSaved={(file) => openFile(file.id)}
      />
      <NewFolderDialog
        open={folderTarget !== null}
        onOpenChange={(next) => {
          if (!next) setFolderTarget(null);
        }}
        area={folderTarget?.area ?? 'computer'}
        initialParent={folderTarget?.folder ?? ''}
        onCreated={() => undefined}
      />
      <PublishDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        onPublished={(bundle) =>
          stack.push({
            to: '/countrylock/bundles/$number',
            params: { number: String(bundle.number) },
          })
        }
      />
      <BinaryUploadDialog
        open={replaceTarget !== null}
        onOpenChange={(next) => {
          if (!next) setReplaceTarget(null);
        }}
        target={replaceTarget}
        onUploaded={afterUpload}
      />
      <BatchOperationDialog
        intent={batch}
        onOpenChange={(next) => {
          if (!next) setBatch(null);
        }}
        onDone={selection.clear}
      />
      <OperationDialog
        intent={operation}
        onOpenChange={(next) => {
          if (!next) setOperation(null);
        }}
        onDone={() => undefined}
      />
    </>
  );
}
