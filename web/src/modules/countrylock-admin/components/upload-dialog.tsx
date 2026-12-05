import type { ClFileDto } from '@shared/contract';
import { type ClArea, pathKey } from '@shared/countrylock-bundle';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ActionButton } from '@/components/action-button';
import { FileDropZone } from '@/components/file-dialog/file-drop-zone';
import {
  type DroppedFiles,
  ENTRY_LIMIT,
  type PickedFile,
  pickedFromFiles,
} from '@/components/file-dialog/read-dropped';
import type { RejectedFile } from '@/components/file-dialog/types';
import {
  FormDialog,
  FormDialogContent,
  FormDialogDescription,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogTitle,
} from '@/components/form-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api/describe-error';
import { newUuid } from '@/lib/uuid';
import { AREAS, baseNameOf, folderOf, folderProblem, joinPath } from '../lib/file-tree';
import { AREA_LABELS } from '../lib/labels';
import { saveStagedFile } from '../lib/upload-save';
import {
  buildStageRows,
  caseOnlyRefWarnings,
  discardStagedFolder,
  EMPTY_STAGE,
  type EmptyFolder,
  emptyNewFolders,
  fixedPathOf,
  fixStage,
  folderRunKey,
  isSent,
  isUnder,
  moveStagedFile,
  moveStagedFolder,
  newStagedFolderPath,
  planUploadStage,
  readStagedFiles,
  type StagedFile,
  type StageRow,
  stagedFolderPaths,
  stagedPathOf,
  type UploadAction,
  type UploadChoice,
  type UploadStage,
} from '../lib/upload-stage';
import { dragReason, useStageDrag } from '../lib/use-stage-drag';
import {
  draftQueryOptions,
  filesQueryOptions,
  firmwaresQueryOptions,
  foldersQueryOptions,
  useAfterUpload,
  useCreateClFolder,
} from '../queries';
import { type ActionSheetState, type FileAction, FileActionSheet } from './file-tree-list';
import { ScriptDraftDialog, type StagedScript } from './script-draft-dialog';
import { UploadMoveDialog, type UploadMoveSubject } from './upload-move-dialog';
import { UPLOAD_CHOICES, type UploadEditing, type UploadRun, UploadTree } from './upload-tree';

/** Asal dialog unggah: area, folder tujuan, dan (opsional) berkas yang sudah dijatuhkan atau nama yang dicari. */
export interface UploadRequest {
  area: ClArea;
  /** '' = akar area. */
  folder: string;
  /** Hasil seret-lepas di halaman: langsung dimasukkan ke daftar. */
  dropped?: DroppedFiles;
  /** Nama rujukan yang belum ada: diberikan ke berkas tunggal pertama yang dipilih. */
  suggestedName?: string;
}

export interface UploadDialogProps {
  /** `null` = tertutup. */
  request: UploadRequest | null;
  onClose: () => void;
}

/**
 * Satu dialog unggah untuk banyak berkas dan folder (spek 2026-12-04 §7.2): semuanya disusun dulu di daftar (pindah,
 * ganti nama, tulis skrip, atur nama bentrok) dan baru dikirim saat Simpan, satu per satu: berkas dulu, lalu folder
 * baru yang kosong. Tiap pembukaan mulai dari
 * daftar kosong; isi terakhir dipertahankan selama animasi menutup.
 */
export function UploadDialog({ request, onClose }: UploadDialogProps) {
  const [session, setSession] = useState<{
    key: number;
    open: boolean;
    request: UploadRequest;
  } | null>(null);
  if (request !== null && !session?.open) {
    setSession({ key: (session?.key ?? 0) + 1, open: true, request });
  } else if (request === null && session?.open) {
    setSession({ ...session, open: false });
  }
  if (session === null) return null;
  return (
    <UploadSession
      key={session.key}
      open={session.open}
      request={session.request}
      onClose={onClose}
    />
  );
}

const SUMMARY: readonly { action: UploadAction; label: string }[] = [
  { action: 'new', label: 'baru' },
  { action: 'overwrite', label: 'ditimpa' },
  { action: 'rename', label: 'nama otomatis' },
  { action: 'skip', label: 'dilewati' },
  { action: 'error', label: 'bermasalah' },
];

/** Catatan hasil satu baris; jalur akhir dari server disebut bila berbeda dari tempatnya di daftar. */
function doneNote(action: UploadAction, saved: ClFileDto, listed: string): string {
  const elsewhere = saved.path !== listed;
  if (action === 'overwrite') {
    return `Ditimpa${elsewhere ? ` ${saved.path}` : ''} (revisi ${saved.headRev})`;
  }
  return elsewhere ? `Tersimpan sebagai ${saved.path}` : 'Tersimpan';
}

function UploadSession({
  open,
  request,
  onClose,
}: {
  open: boolean;
  request: UploadRequest;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const files = useQuery(filesQueryOptions());
  const folders = useQuery(foldersQueryOptions());
  const firmwares = useQuery(firmwaresQueryOptions());
  // Hanya untuk peringatan rujukan: draf yang belum termuat atau gagal = tanpa peringatan.
  const draft = useQuery(draftQueryOptions());
  const afterUpload = useAfterUpload();
  const createFolder = useCreateClFolder();

  const [area, setArea] = useState<ClArea>(request.area);
  const [base, setBase] = useState(request.folder);
  const [stage, setStage] = useState<UploadStage>(EMPTY_STAGE);
  const [runs, setRuns] = useState<ReadonlyMap<string, UploadRun>>(new Map());
  const [rejected, setRejected] = useState<readonly RejectedFile[]>([]);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<UploadEditing | null>(null);
  // `open` terpisah agar judul dan isi dialog skrip tidak berubah selama animasi menutup.
  const [script, setScript] = useState<{ open: boolean; id: string | null; folder: string }>({
    open: false,
    id: null,
    folder: '',
  });
  const [moving, setMoving] = useState<UploadMoveSubject | null>(null);
  const [sheet, setSheet] = useState<ActionSheetState | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  // Pembacaan berkas berjalan di luar render: susunan terbaru dibaca dari ref.
  const stageRef = useRef(stage);
  const runsRef = useRef(runs);
  runsRef.current = runs;
  const commit = useCallback((next: UploadStage) => {
    stageRef.current = next;
    setStage(next);
  }, []);
  const reading = useRef<Promise<void>>(Promise.resolve());
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);

  const pending: UploadStage = {
    folders: stage.folders,
    items: stage.items.filter((item) => runs.get(item.id)?.status !== 'done'),
  };
  const allFiles = files.data ?? [];
  const allFolders = folders.data ?? [];
  const ready = files.data !== undefined && folders.data !== undefined;
  const plan = planUploadStage(pending, allFiles, allFolders, area);
  const rows = buildStageRows(stage, allFiles, allFolders, area);
  const staged = stagedFolderPaths(stage);

  const queue = ready
    ? pending.items.filter((item) => isSent(plan.get(item.id)?.action ?? 'skip'))
    : [];
  const newFolders = emptyNewFolders(stage, allFiles, allFolders, area, plan).filter(
    (folder) => runs.get(folderRunKey(folder.path))?.status !== 'done',
  );
  const folderQueue = ready ? newFolders.filter((folder) => folder.reason === '') : [];
  const total = queue.length + folderQueue.length;
  const sendKeys = [
    ...queue.map((item) => item.id),
    ...folderQueue.map((folder) => folderRunKey(folder.path)),
  ];
  const failed = sendKeys.filter((key) => runs.get(key)?.status === 'failed').length;
  const done = [...runs.values()].filter((run) => run.status === 'done').length;
  const conflicts = pending.items.filter((item) => plan.get(item.id)?.conflict);
  const fixable = pending.items.filter((item) => plan.get(item.id)?.canFix);

  // --- Berkas masuk ---

  const addFiles = useCallback(
    (picked: readonly PickedFile[], folder: string, suggested?: string) => {
      reading.current = reading.current
        .then(async () => {
          const current = await client.ensureQueryData(filesQueryOptions());
          const previous = stageRef.current;
          const result = await readStagedFiles(picked, {
            base: folder,
            files: current,
            items: previous.items.filter((item) => runsRef.current.get(item.id)?.status !== 'done'),
          });
          let items = result.items;
          const [only] = items;
          if (
            suggested !== undefined &&
            stageRef.current.items.length === 0 &&
            only !== undefined &&
            items.length === 1 &&
            result.rejected.length === 0
          ) {
            items = [{ ...only, name: suggested }];
          }
          commit({ ...stageRef.current, items: [...stageRef.current.items, ...items] });
          if (result.rejected.length > 0) {
            setRejected((list) => [...list, ...result.rejected]);
          }
          const skipped = [
            result.rejected.length > 0 ? `${result.rejected.length} berkas ditolak` : '',
            result.skipped > 0
              ? `${result.skipped} tidak dimuat (maksimal 400 berkas per bundel)`
              : '',
            result.empty > 0 ? `${result.empty} berkas kosong dilewati` : '',
            result.large > 0 ? `${result.large} melebihi 64 MB` : '',
          ].filter(Boolean);
          if (skipped.length > 0) toast.warning(`${skipped.join(', ')}.`);
          else if (items.length > 0) toast.success(`${items.length} berkas dimasukkan ke daftar.`);
        })
        .catch((error: unknown) => {
          toast.error(describeError(error));
        });
    },
    [client, commit],
  );

  const receive = useCallback(
    (dropped: DroppedFiles, folder: string, suggested?: string) => {
      if (dropped.failed) toast.error('Sebagian berkas tidak dapat dibaca.');
      if (dropped.truncated) {
        toast.warning(`Hanya ${ENTRY_LIMIT} berkas pertama yang dibaca; sisanya tidak dimasukkan.`);
      }
      if (dropped.files.length > 0) addFiles(dropped.files, folder, suggested);
    },
    [addFiles],
  );

  const droppedHandled = useRef(false);
  useEffect(() => {
    if (droppedHandled.current || request.dropped === undefined) return;
    droppedHandled.current = true;
    receive(request.dropped, request.folder, request.suggestedName);
  }, [request, receive]);

  // --- Mengubah susunan ---

  const resolve = (ids: readonly string[], choice: UploadChoice) =>
    commit({
      ...stageRef.current,
      items: stageRef.current.items.map((item) =>
        ids.includes(item.id) ? { ...item, resolve: choice } : item,
      ),
    });

  const resolveAll = (choice: UploadChoice) => {
    const blocked =
      choice === 'overwrite'
        ? conflicts.filter((item) => !plan.get(item.id)?.canOverwrite).map((item) => item.id)
        : [];
    commit({
      ...stageRef.current,
      items: stageRef.current.items.map((item) => {
        if (!conflicts.some((other) => other.id === item.id)) return item;
        return { ...item, resolve: blocked.includes(item.id) ? 'skip' : choice };
      }),
    });
    if (blocked.length > 0) {
      toast.warning(`${blocked.length} berkas tidak bisa ditimpa, tetap dilewati.`);
    }
  };

  const fix = (target: StagedFile) => {
    const path = fixedPathOf(target);
    commit({
      ...stageRef.current,
      items: stageRef.current.items.map((item) =>
        item.id === target.id
          ? { ...item, folder: folderOf(path), name: baseNameOf(path), resolve: '' }
          : item,
      ),
    });
  };

  const newFolder = (parent: string) => {
    const path = newStagedFolderPath(stageRef.current, allFiles, allFolders, area, parent);
    commit({ ...stageRef.current, folders: [...stageRef.current.folders, path] });
    setEditing({ kind: 'folder', key: path, value: baseNameOf(path) });
  };

  const commitEditing = () => {
    if (editing === null) return;
    const value = editing.value.trim();
    if (editing.kind === 'file') {
      commit({
        ...stageRef.current,
        items: stageRef.current.items.map((item) =>
          item.id === editing.key && item.name !== value
            ? { ...item, name: value, resolve: '' }
            : item,
        ),
      });
    } else {
      const next = joinPath(folderOf(editing.key), value);
      const problem =
        value === ''
          ? 'Isi nama folder'
          : value.includes('/')
            ? 'Nama folder tidak boleh memuat garis miring'
            : folderProblem(allFiles, next);
      if (problem !== null) {
        toast.error(problem);
        return;
      }
      if (next !== editing.key) commit(moveStagedFolder(stageRef.current, editing.key, next));
    }
    setEditing(null);
  };

  const move = (subject: UploadMoveSubject, target: string, added: readonly string[]) => {
    const current = { ...stageRef.current, folders: [...stageRef.current.folders, ...added] };
    commit(
      subject.kind === 'file'
        ? moveStagedFile(current, subject.key, target)
        : moveStagedFolder(current, subject.key, joinPath(target, baseNameOf(subject.path))),
    );
  };

  const drag = useStageDrag((source, target) =>
    commit(
      source.kind === 'file'
        ? moveStagedFile(stageRef.current, source.key, target)
        : moveStagedFolder(stageRef.current, source.key, joinPath(target, baseNameOf(source.key))),
    ),
  );

  const stageScript = (id: string | null, result: StagedScript) => {
    const size = new TextEncoder().encode(result.text).length;
    const current = stageRef.current;
    if (id === null) {
      const added: StagedFile = { id: newUuid(), file: null, resolve: '', size, ...result };
      commit({ ...current, items: [...current.items, added] });
      return;
    }
    commit({
      ...current,
      items: current.items.map((item) => {
        if (item.id !== id) return item;
        const moved = item.folder !== result.folder || item.name !== result.name;
        const edited = item.text !== result.text;
        return {
          ...item,
          folder: result.folder,
          name: result.name,
          resolve: moved ? '' : item.resolve,
          // Isi yang tak disunting tetap berkas aslinya (dikirim byte demi byte).
          ...(edited ? { text: result.text, file: null, size } : {}),
        };
      }),
    });
  };

  const switchArea = (next: ClArea) => {
    if (next === area || saving) return;
    // Yang sudah tersimpan milik area lama: folder yang lahir karenanya tidak boleh dibuat lagi di area tujuan.
    const saved = [
      ...stageRef.current.items
        .filter((item) => runs.get(item.id)?.status === 'done')
        .map((item) => item.folder),
      ...stagedFolderPaths(stageRef.current).filter(
        (path) => runs.get(folderRunKey(path))?.status === 'done',
      ),
    ];
    setArea(next);
    setBase('');
    commit({
      folders: stageRef.current.folders.filter(
        (folder) => !saved.some((path) => path !== '' && isUnder(path, folder)),
      ),
      items: stageRef.current.items
        .filter((item) => runs.get(item.id)?.status !== 'done')
        .map((item) => ({ ...item, resolve: '' })),
    });
    setRuns(new Map());
    setEditing(null);
  };

  // --- Aksi baris ---

  const actionsOf = (row: StageRow): FileAction[] => {
    if (row.kind === 'folder') {
      const { path } = row;
      if (path === '') return [];
      const actions: FileAction[] = [
        {
          id: 'script',
          action: 'newScript',
          label: `Skrip baru di ${path}`,
          short: 'Skrip baru',
          onSelect: () => setScript({ open: true, id: null, folder: path }),
        },
        {
          id: 'folder',
          action: 'newFolder',
          label: `Folder baru di ${path}`,
          short: 'Folder baru',
          onSelect: () => newFolder(path),
        },
      ];
      if (!row.isNew || runs.get(folderRunKey(path))?.status === 'done') return actions;
      return [
        ...actions,
        {
          id: 'rename',
          action: 'rename',
          label: `Ganti nama ${path}`,
          short: 'Ganti nama',
          onSelect: () => setEditing({ kind: 'folder', key: path, value: baseNameOf(path) }),
        },
        {
          id: 'move',
          action: 'move',
          label: `Pindah ${path}`,
          short: 'Pindah',
          onSelect: () => setMoving({ kind: 'folder', key: path, path }),
        },
        {
          id: 'discard',
          action: 'cancel',
          label: `Keluarkan ${path} dari daftar`,
          short: 'Keluarkan dari daftar',
          onSelect: () => commit(discardStagedFolder(stageRef.current, path)),
        },
      ];
    }
    const { item } = row;
    if (runs.get(item.id)?.status === 'done') return [];
    const path = stagedPathOf(item);
    const actions: FileAction[] = [
      {
        id: 'rename',
        action: 'rename',
        label: `Ganti nama ${path}`,
        short: 'Ganti nama',
        onSelect: () => setEditing({ kind: 'file', key: item.id, value: item.name }),
      },
      {
        id: 'move',
        action: 'move',
        label: `Pindah ${path}`,
        short: 'Pindah',
        onSelect: () => setMoving({ kind: 'file', key: item.id, path }),
      },
      {
        id: 'discard',
        action: 'cancel',
        label: `Keluarkan ${path} dari daftar`,
        short: 'Keluarkan dari daftar',
        onSelect: () =>
          commit({
            ...stageRef.current,
            items: stageRef.current.items.filter((other) => other.id !== item.id),
          }),
      },
    ];
    if (item.text === null) return actions;
    return [
      {
        id: 'edit',
        action: 'edit',
        label: `Sunting ${path}`,
        short: 'Sunting',
        onSelect: () => setScript({ open: true, id: item.id, folder: item.folder }),
      },
      ...actions,
    ];
  };

  const usageOf = (existing: ClFileDto): string => {
    const users =
      area === 'router'
        ? (existing.usedBy ?? [])
        : (firmwares.data ?? [])
            .filter((firmware) => firmware.scriptPath === existing.path)
            .map((firmware) => firmware.code);
    return users.length === 0 ? '' : ` · dipakai ${users.join(', ')}`;
  };

  const warningsOf = (item: StagedFile): string[] => {
    if (area !== 'router') return [];
    const run = runs.get(item.id);
    const row = plan.get(item.id);
    const target =
      run?.status === 'done' ? run.path : row && isSent(row.action) ? row.target : null;
    return target === null ? [] : caseOnlyRefWarnings(draft.data?.issues ?? [], target);
  };

  // --- Simpan ---

  const setRun = (id: string, run: UploadRun) =>
    setRuns((previous) => new Map(previous).set(id, run));

  /** Folder yang sudah lahir lebih dulu (dibuat orang lain) dihitung tersimpan. */
  const saveFolder = async (folder: EmptyFolder, signal: AbortSignal): Promise<boolean> => {
    const key = folderRunKey(folder.path);
    const finished = (note: string) => setRun(key, { status: 'done', note, path: folder.target });
    setRun(key, { status: 'sending', fraction: 0 });
    try {
      await createFolder.mutateAsync({ area, path: folder.target });
      finished(
        folder.target === folder.path ? 'Folder dibuat' : `Folder dibuat sebagai ${folder.target}`,
      );
    } catch (error) {
      if (signal.aborted) return false;
      const fresh = (await folders.refetch()).data ?? [];
      if (
        fresh.some((other) => other.area === area && pathKey(other.path) === pathKey(folder.target))
      ) {
        finished('Folder sudah ada');
        return true;
      }
      setRun(key, { status: 'failed', note: `Gagal: ${describeError(error)}` });
      return false;
    }
    return true;
  };

  /**
   * Sesudah satu putaran Simpan: tidak ada baris maupun folder baru yang tersisa belum tersimpan berarti dialog selesai
   * dan menutup sendiri (spek 2026-12-05 §5.6). Dibaca dari susunan terbaru, bukan dari render saat Simpan ditekan.
   */
  const closeWhenFinished = (saved: ReadonlySet<string>) => {
    const latest = stageRef.current;
    const unsaved =
      latest.items.some((item) => !saved.has(item.id)) ||
      emptyNewFolders(latest, allFiles, allFolders, area, plan).some(
        (folder) => !saved.has(folderRunKey(folder.path)),
      );
    if (unsaved) return;
    const fileCount = latest.items.length;
    const folderCount = saved.size - fileCount;
    const counted = [
      fileCount > 0 ? `${fileCount} berkas` : '',
      folderCount > 0 ? `${folderCount} folder` : '',
    ].filter(Boolean);
    toast.success(`${counted.join(' dan ')} tersimpan`);
    onClose();
  };

  const save = async () => {
    if (sending.current !== null || total === 0) return;
    const controller = new AbortController();
    sending.current = controller;
    setSaving(true);
    setEditing(null);
    // Baris yang dilewati keluar dari daftar saat Simpan ditekan (spek 2026-12-05 §5.5). Baris gagal yang jadi bentrok
    // sesudah daftar diambil ulang belum "dilewati" selama pengunggah tidak memilih Lewati sendiri (§5.6).
    const kept: UploadStage = {
      ...stageRef.current,
      items: stageRef.current.items.filter(
        (item) =>
          plan.get(item.id)?.action !== 'skip' ||
          (runs.get(item.id)?.status === 'failed' && item.resolve !== 'skip'),
      ),
    };
    commit(kept);
    // Yang sudah tersimpan, termasuk dari putaran sebelumnya.
    const saved = new Set([...runs].filter(([, run]) => run.status === 'done').map(([key]) => key));
    // Dihitung dari susunan sesudah baris dilewati keluar: folder baru yang isinya hanya baris itu kini kosong dan
    // ikut dibuat.
    const emptied = emptyNewFolders(kept, allFiles, allFolders, area, plan).filter(
      (folder) => folder.reason === '' && !saved.has(folderRunKey(folder.path)),
    );
    // Rencana dipakai apa adanya untuk seluruh putaran: nama tujuan sudah dibagi tanpa saling bertabrakan.
    let broken = false;
    for (const item of queue) {
      const row = plan.get(item.id);
      if (row === undefined || controller.signal.aborted) break;
      setRun(item.id, { status: 'sending', fraction: 0 });
      try {
        const stored = await saveStagedFile(item, row, area, {
          signal: controller.signal,
          onProgress: (fraction) => setRun(item.id, { status: 'sending', fraction }),
        });
        afterUpload(stored);
        const note = doneNote(row.action, stored, stagedPathOf(item));
        setRun(item.id, { status: 'done', note, path: stored.path });
        saved.add(item.id);
      } catch (error) {
        if (controller.signal.aborted) break;
        broken = true;
        setRun(item.id, { status: 'failed', note: `Gagal: ${describeError(error)}` });
      }
    }
    for (const folder of emptied) {
      if (controller.signal.aborted) break;
      if (await saveFolder(folder, controller.signal)) saved.add(folderRunKey(folder.path));
      else broken = true;
    }
    // Gagal bisa berarti daftar draf sudah berubah (mis. revisi basi): ambil lagi sebelum diulang.
    if (broken) {
      void files.refetch();
      void folders.refetch();
    }
    sending.current = null;
    setSaving(false);
    if (!controller.signal.aborted) closeWhenFinished(saved);
  };

  const close = () => {
    if (saving) {
      toast.info('Tunggu sampai penyimpanan selesai.');
      return;
    }
    // Semua jalan tutup lewat sini (tombol, Escape, tombol kembali ponsel): susunan yang belum disimpan ditanyakan.
    // Baris yang dilewati tidak dihitung: tak ada yang hilang bersamanya.
    if (
      pending.items.some((item) => plan.get(item.id)?.action !== 'skip') ||
      newFolders.length > 0
    ) {
      setConfirmClose(true);
      return;
    }
    onClose();
  };

  // --- Keterangan footer ---

  const status = (): string => {
    const current = drag.drag;
    if (current !== null) {
      if (current.target === null) return `Seret ${current.label} ke folder tujuan`;
      const reason = dragReason(current, current.target);
      if (reason !== '') return `Tidak bisa: ${reason}`;
      return `Lepaskan untuk memindahkan ${current.label} ke ${current.target || `/ (${AREA_LABELS[area]})`}`;
    }
    const counts = SUMMARY.map(({ action, label }) => {
      const total = pending.items.filter(
        (item) => runs.get(item.id)?.status !== 'failed' && plan.get(item.id)?.action === action,
      ).length;
      return total === 0 ? '' : `${total} ${label}`;
    });
    const waiting = newFolders.filter(
      (folder) => folder.reason === '' && runs.get(folderRunKey(folder.path))?.status !== 'failed',
    ).length;
    if (waiting > 0) counts.push(`${waiting} folder baru`);
    const refused = newFolders.filter((folder) => folder.reason !== '').length;
    if (refused > 0) counts.push(`${refused} folder bermasalah`);
    if (done > 0) counts.push(`${done} tersimpan`);
    const stuck = [
      ...pending.items.map((item) => item.id),
      ...newFolders.map((folder) => folderRunKey(folder.path)),
    ].filter((key) => runs.get(key)?.status === 'failed').length;
    if (stuck > 0) counts.push(`${stuck} gagal`);
    return counts.filter(Boolean).join(' · ') || 'Belum ada berkas di daftar';
  };

  const parts = [
    queue.length > 0 || folderQueue.length === 0 ? `${queue.length} berkas` : '',
    folderQueue.length > 0 ? `${folderQueue.length} folder` : '',
  ].filter(Boolean);
  const saveLabel =
    failed > 0 && failed === total ? 'Ulangi yang gagal' : `Simpan ${parts.join(' dan ')}`;
  const scriptItem = stage.items.find((item) => item.id === script.id);

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
      >
        <FormDialogContent
          className="data-[size=default]:sm:max-w-4xl"
          onOpenAutoFocus={(event) => {
            // Isian pertama di dialog ini adalah input berkas tersembunyi: fokus ke dialognya saja.
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus();
          }}
          onEscapeKeyDown={(event) => {
            // Escape membatalkan isian atau seretan yang sedang berjalan, bukan menutup dialog.
            if (editing !== null) {
              event.preventDefault();
              setEditing(null);
            } else if (drag.drag !== null) {
              event.preventDefault();
              drag.cancel();
            }
          }}
          // Berkas yang meleset dari kotak unggah tidak boleh membuat peramban membukanya (daftar akan hilang).
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes('Files')) event.preventDefault();
          }}
          onDrop={(event) => {
            if (!event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <FormDialogHeader className="pr-10 max-md:pr-12">
            <FormDialogTitle>Unggah berkas</FormDialogTitle>
            <FormDialogDescription>
              {`${base === '' ? '' : `Masuk ke ${base}. `}Belum ada yang dikirim sebelum Anda menekan Simpan.${
                request.suggestedName === undefined
                  ? ''
                  : ` Berkas tunggal yang dipilih diberi nama ${request.suggestedName}.`
              }`}
            </FormDialogDescription>
          </FormDialogHeader>
          <FileDropZone
            className="min-w-0"
            disabled={saving}
            onEntries={(dropped, target) =>
              receive(dropped, dropFolderOf(target) ?? base, request.suggestedName)
            }
            labelFor={(target) =>
              `Lepaskan untuk memasukkan ke ${(dropFolderOf(target) ?? base) || `/ (${AREA_LABELS[area]})`}`
            }
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">Area:</span>
                {AREAS.map((value) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant={area === value ? 'solid' : 'outline'}
                    color={area === value ? 'primary' : 'secondary'}
                    aria-pressed={area === value}
                    disabled={saving}
                    onClick={() => switchArea(value)}
                  >
                    {AREA_LABELS[value]}
                  </Button>
                ))}
              </div>
              {files.isLoadingError || folders.isLoadingError ? (
                <Alert color="destructive">
                  <AlertDescription className="flex flex-wrap items-center gap-2">
                    Daftar berkas draf tidak dapat dimuat, jadi belum bisa menyimpan.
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
              ) : null}
              {conflicts.length === 0 ? null : (
                <Alert color="warning">
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">{`${conflicts.length} nama bentrok`}</p>
                    <fieldset
                      aria-label="Untuk semuanya"
                      className="flex flex-wrap items-center gap-1"
                    >
                      <span aria-hidden="true">Untuk semuanya:</span>
                      {UPLOAD_CHOICES.map((choice) => (
                        <Button
                          key={choice.value}
                          type="button"
                          size="sm"
                          variant="outline"
                          color="secondary"
                          disabled={saving}
                          onClick={() => resolveAll(choice.value)}
                        >
                          {choice.label}
                        </Button>
                      ))}
                    </fieldset>
                  </AlertDescription>
                </Alert>
              )}
              {fixable.length === 0 ? null : (
                <Alert color="destructive">
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">{`${fixable.length} nama tidak sah (tidak ikut disimpan)`}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      color="primary"
                      disabled={saving}
                      onClick={() => commit(fixStage(stageRef.current, plan))}
                    >
                      Perbaiki semua nama
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              {rejected.length === 0 ? null : (
                <Alert color="destructive">
                  <AlertDescription className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-medium">{`${rejected.length} berkas ditolak`}</p>
                      <ActionButton
                        compact
                        action="cancel"
                        label="Tutup daftar berkas ditolak"
                        onClick={() => setRejected([])}
                      />
                    </div>
                    <ul className="max-h-32 overflow-y-auto">
                      {rejected.map((entry, index) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: daftar hanya bertambah atau dikosongkan
                        <li key={index} className="break-all">
                          {entry.name} <span>({entry.reason})</span>
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs">
                      Gambar, video, audio, PDF, dokumen kantor, program komputer, font, dan berkas
                      sistem tidak diterima.
                    </p>
                  </AlertDescription>
                </Alert>
              )}
              <UploadTree
                area={area}
                base={base}
                rows={rows}
                plan={plan}
                runs={runs}
                usageOf={usageOf}
                warningsOf={warningsOf}
                folderReason={(path) =>
                  newFolders.find((folder) => folder.path === path)?.reason ?? ''
                }
                saving={saving}
                editing={editing}
                drag={drag.drag}
                grab={drag.grab}
                onHandleClick={(row) => {
                  if (drag.wasDragged()) return;
                  if (row.kind === 'folder') {
                    setMoving({ kind: 'folder', key: row.path, path: row.path });
                  } else {
                    setMoving({ kind: 'file', key: row.item.id, path: stagedPathOf(row.item) });
                  }
                }}
                onEditingChange={setEditing}
                onEditingCommit={commitEditing}
                onPick={(picked) => addFiles(pickedFromFiles(picked), base, request.suggestedName)}
                onNewFolder={newFolder}
                onNewScript={(parent) => setScript({ open: true, id: null, folder: parent })}
                actionsOf={actionsOf}
                onResolve={(id, choice) => resolve([id], choice)}
                onFix={fix}
                onMenu={setSheet}
              />
            </div>
          </FileDropZone>
          <FormDialogFooter>
            <p role="status" className="mr-auto self-center text-sm text-muted-foreground">
              {status()}
            </p>
            <ActionButton
              action="cancel"
              label={done > 0 && total === 0 ? 'Tutup' : 'Batal'}
              onClick={close}
            />
            <ActionButton
              action="save"
              label={saveLabel}
              busy={saving}
              disabled={total === 0}
              onClick={() => {
                void save();
              }}
            />
          </FormDialogFooter>
        </FormDialogContent>
      </FormDialog>
      <AlertDialog open={confirmClose && open} onOpenChange={setConfirmClose}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Buang daftar unggah?</AlertDialogTitle>
            <AlertDialogDescription>
              Masih ada berkas atau folder baru yang belum disimpan. Kalau ditutup sekarang, susunan
              itu hilang.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Tetap di sini</AlertDialogCancel>
            <Button
              type="button"
              variant="soft"
              color="destructive"
              onClick={() => {
                setConfirmClose(false);
                onClose();
              }}
            >
              Tutup dan buang
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <FileActionSheet sheet={sheet} onClose={() => setSheet(null)} />
      <ScriptDraftDialog
        open={script.open}
        onOpenChange={(next) => {
          if (!next) setScript((previous) => ({ ...previous, open: false }));
        }}
        initialArea={area}
        initialFolder={script.folder}
        suggestName
        staged={{
          ...(scriptItem?.text == null
            ? {}
            : { draft: { name: scriptItem.name, text: scriptItem.text } }),
          extraFolders: staged,
          onStage: (result) => stageScript(script.id, result),
        }}
      />
      {moving === null ? null : (
        <UploadMoveDialog
          subject={moving}
          area={area}
          files={allFiles}
          folders={allFolders}
          staged={staged}
          onMove={(target, added) => move(moving, target, added)}
          onClose={() => setMoving(null)}
        />
      )}
    </>
  );
}

/** Folder tujuan di bawah penunjuk saat seret-lepas di dalam dialog; `null` = bukan di baris pohon. */
function dropFolderOf(target: Element): string | null {
  return target.closest('[data-drop]')?.getAttribute('data-drop')?.slice(2) ?? null;
}
