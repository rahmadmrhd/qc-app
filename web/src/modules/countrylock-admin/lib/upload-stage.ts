import type { ClFileDto, ClFolderDto } from '@shared/contract';
import {
  applyFolderCasing,
  autoRenameClPath,
  CL_BINARY_MAX_BYTES,
  CL_FILES_MAX,
  CL_FOLDERS_MESSAGE,
  CL_SETTINGS_FOLDER_MESSAGE,
  CL_TEXT_MAX_BYTES,
  type ClIssue,
  exceedsFolderLimit,
  hasForbiddenControl,
  hiddenCharLine,
  hiddenCharMessage,
  isClTextContent,
  isReservedFolderPath,
  missingFolders,
  parentFolders,
  pathKey,
  SETTINGS_PATH,
  validateNewClPath,
} from '@shared/countrylock-bundle';
import { CL_REJECT_PREFIX, clRejectContent, clRejectName } from '@shared/countrylock-reject';
import { intakeFiles } from '@/components/file-dialog/intake';
import type { PickedFile } from '@/components/file-dialog/read-dropped';
import type { RejectedFile } from '@/components/file-dialog/types';
import {
  AREAS,
  areaOf,
  baseNameOf,
  type FileArea,
  folderClash,
  folderList,
  folderOf,
  joinPath,
} from './file-tree';
import { AREA_LABELS } from './labels';

/** Pilihan untuk nama yang sudah dipakai (spek 2026-12-04 §7.7). */
export type UploadChoice = 'skip' | 'overwrite' | 'rename';

/** Satu berkas di daftar unggah: belum dikirim sampai Simpan. */
export interface StagedFile {
  id: string;
  /** Folder tujuan relatif akar area ('' = akar). */
  folder: string;
  name: string;
  size: number;
  /** Berkas dari komputer apa adanya; `null` = ditulis atau disunting di dialog. */
  file: File | null;
  /** Isi teks; `null` = biner. */
  text: string | null;
  /** Biner hanya karena karakter tersembunyi: baris pertama yang memuatnya (agar area Komputer dapat menyebutnya). */
  hiddenLine?: number;
  /** Pilihan pengguna bila namanya bentrok; '' = belum dipilih (Lewati). */
  resolve: UploadChoice | '';
}

export interface UploadStage {
  items: readonly StagedFile[];
  /** Folder yang dibuat di daftar (boleh belum berisi). */
  folders: readonly string[];
}

export const EMPTY_STAGE: UploadStage = { items: [], folders: [] };

export type UploadAction = 'new' | 'overwrite' | 'rename' | 'skip' | 'error';

export interface UploadPlanRow {
  action: UploadAction;
  /** Jalur tujuan: bagian folder mengikuti penulisan tersimpan; nama otomatis untuk `rename`, jalur berkas untuk `overwrite`. */
  target: string;
  /** Galat (`error`), atau alasan Timpa terlarang pada bentrok. */
  reason: string;
  conflict: boolean;
  canOverwrite: boolean;
  /** Galat nama yang hilang setelah "Perbaiki". */
  canFix: boolean;
  /** Berkas bundel yang memakai jalur itu. */
  existing: ClFileDto | null;
}

export const stagedPathOf = (item: Pick<StagedFile, 'folder' | 'name'>): string =>
  joinPath(item.folder, item.name);

/** `path` sama dengan `folder` atau berada di dalamnya. */
export function isUnder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/** Semua folder yang tersirat di daftar: folder baru dan folder tiap berkas, beserta induknya. */
export function stagedFolderPaths(stage: UploadStage): string[] {
  const found = new Set<string>();
  for (const folder of [...stage.folders, ...stage.items.map((item) => item.folder)]) {
    if (folder === '') continue;
    for (const parent of parentFolders(folder)) found.add(parent);
    found.add(folder);
  }
  return [...found];
}

const SENT_ACTIONS: ReadonlySet<UploadAction> = new Set(['new', 'overwrite', 'rename']);

/** Baris rencana ini dikirim saat Simpan. */
export const isSent = (action: UploadAction): boolean => SENT_ACTIONS.has(action);

/** Folder baru yang akan disimpan sendiri: `path` di daftar, `target` jalur yang dibuat di server. */
export interface EmptyFolder {
  path: string;
  target: string;
  /** Alasan tak dapat dibuat (batas folder); '' = siap disimpan. */
  reason: string;
}

/**
 * Menambahkan folder yang lahir karena `paths` ke `born` (folder yang sudah direncanakan lahir), bila masih dalam batas;
 * `false` = melewati batas dan `born` tidak berubah.
 */
function reserveFolders(
  born: string[],
  paths: readonly string[],
  folders: readonly ClFolderDto[],
  area: FileArea,
): boolean {
  const next = missingFolders([...born, ...paths], folders, area);
  if (exceedsFolderLimit(folders.length + born.length, next.length - born.length)) return false;
  born.splice(0, born.length, ...next);
  return true;
}

/**
 * Folder baru di daftar yang tidak berisi berkas apa pun (spek 2026-12-04 §7.7), tingkat terdalam saja karena membuat
 * folder ikut membuat induknya. Folder yang berisi baris lahir bersama berkasnya. `stage` memuat SEMUA baris, juga yang
 * sudah tersimpan. Batas folder dihitung sesudah folder yang lahir bersama berkas menurut `plan` (berkas disimpan dulu).
 */
export function emptyNewFolders(
  stage: UploadStage,
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
  area: FileArea,
  plan: ReadonlyMap<string, UploadPlanRow>,
): EmptyFolder[] {
  const existing = new Set(folderList(files, folders, area).map(pathKey));
  const stored = folders.filter((folder) => folder.area === area).map((folder) => folder.path);
  const empty = stagedFolderPaths(stage).filter(
    (path) =>
      !existing.has(pathKey(path)) &&
      !stage.items.some((item) => item.folder !== '' && isUnder(item.folder, path)),
  );
  const born = missingFolders(
    [...plan.values()].filter((row) => isSent(row.action)).map((row) => folderOf(row.target)),
    folders,
    area,
  );
  return empty
    .filter((path) => !empty.some((other) => other !== path && isUnder(other, path)))
    .sort()
    .map((path) => {
      const target = applyFolderCasing(path, stored);
      const fits = reserveFolders(born, [target], folders, area);
      return { path, target, reason: fits ? '' : CL_FOLDERS_MESSAGE };
    });
}

/** Kunci keadaan simpan sebuah folder daftar (berkas memakai id barisnya). */
export const folderRunKey = (path: string): string => `folder:${path}`;

const isSettingsPath = (path: string): boolean => pathKey(path) === pathKey(SETTINGS_PATH);

function fixSegment(segment: string): string {
  const cleaned = segment.replace(/[^A-Za-z0-9._-]/g, '-').replace(/\.+$/, '') || 'tanpa-nama';
  if (validateNewClPath(cleaned) === null) return cleaned;
  // Tersisa nama cadangan Windows (CON, NUL, ...): bagian sebelum titik pertama diberi akhiran.
  const dot = cleaned.indexOf('.');
  return dot < 0 ? `${cleaned}-1` : `${cleaned.slice(0, dot)}-1${cleaned.slice(dot)}`;
}

const fixFolder = (folder: string): string =>
  folder === '' ? '' : folder.split('/').map(fixSegment).join('/');

function nameProblemOf(item: StagedFile): string | null {
  if (item.name === '') return 'Nama berkas kosong';
  if (item.name.includes('/')) return 'Nama berkas tidak boleh memuat garis miring';
  return validateNewClPath(stagedPathOf(item));
}

/**
 * Rencana simpan tiap baris daftar unggah (spek 2026-12-04 §7.2 dan §7.7), tanpa menyentuh server: baru, timpa, nama
 * otomatis, dilewati (bawaan bila nama bentrok), atau galat. "Sudah dipakai" mencakup berkas dan folder KEDUA area
 * (seperti server), folder di daftar, dan nama yang sudah diambil baris sebelumnya; tak peka huruf besar/kecil. `stage`
 * hanya berisi baris yang belum tersimpan.
 */
export function planUploadStage(
  stage: UploadStage,
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
  area: FileArea,
): ReadonlyMap<string, UploadPlanRow> {
  const fileByKey = new Map(
    files.filter((file) => !file.removed).map((file) => [pathKey(file.path), file]),
  );
  const folderKeys = new Set(
    [...AREAS.flatMap((each) => folderList(files, folders, each)), ...stagedFolderPaths(stage)].map(
      pathKey,
    ),
  );
  const listed = new Set(stage.items.map((item) => pathKey(stagedPathOf(item))));
  // Sama dengan server (`casedPath`): hanya folder TERSIMPAN area itu yang menentukan penulisan (spek §5.6).
  const stored = folders.filter((folder) => folder.area === area).map((folder) => folder.path);
  const claimed = new Set<string>();
  const taken = (candidate: string) => {
    const key = pathKey(candidate);
    return fileByKey.has(key) || folderKeys.has(key) || claimed.has(key) || listed.has(key);
  };

  const plan = new Map<string, UploadPlanRow>();
  // Folder yang lahir bersama baris-baris sebelumnya: batas folder dihitung menurut urutan daftar.
  const born: string[] = [];
  const overLimit = (row: UploadPlanRow) =>
    !reserveFolders(born, [folderOf(row.target)], folders, area);
  for (const item of stage.items) {
    const path = stagedPathOf(item);
    const key = pathKey(path);
    const existing = fileByKey.get(key) ?? null;
    const cased = applyFolderCasing(path, stored);
    const row: UploadPlanRow = {
      action: 'error',
      target: cased,
      reason: '',
      conflict: false,
      canOverwrite: false,
      canFix: false,
      existing,
    };
    plan.set(item.id, row);

    const invalid = nameProblemOf(item);
    if (invalid !== null) {
      row.reason = invalid;
      row.canFix =
        validateNewClPath(joinPath(fixFolder(item.folder), fixSegment(item.name))) === null;
      continue;
    }
    const rejected = clRejectName(item.name);
    if (rejected !== '') {
      row.reason = `${CL_REJECT_PREFIX}${rejected}`;
      continue;
    }
    if (area === 'computer' && item.text === null) {
      row.reason =
        item.hiddenLine === undefined
          ? 'Area Komputer hanya berisi teks'
          : hiddenCharMessage(item.hiddenLine);
      continue;
    }
    if (path.includes('/') && isReservedFolderPath(path)) {
      row.reason = CL_SETTINGS_FOLDER_MESSAGE;
      continue;
    }
    const blocked = folderClash(files, item.folder);
    if (blocked !== null) {
      row.reason = blocked;
      continue;
    }
    if (isSettingsPath(path) && existing === null) {
      row.reason = 'settings.json diatur lewat halaman Pengaturan Router';
      continue;
    }

    const isFolder = folderKeys.has(key);
    const twice = claimed.has(key);
    if (existing === null && !isFolder && !twice) {
      if (overLimit(row)) {
        row.reason = CL_FOLDERS_MESSAGE;
        continue;
      }
      claimed.add(key);
      row.action = 'new';
      continue;
    }
    if (twice) row.reason = 'Ada berkas lain di daftar dengan nama ini';
    else if (isFolder) row.reason = 'Ada folder bernama sama';
    else if (existing !== null && areaOf(existing) !== area) {
      row.reason = `Nama sudah dipakai di area ${AREA_LABELS[areaOf(existing)]}`;
    } else if (existing?.role === 'settings') {
      row.reason = 'settings.json hanya diubah lewat Pengaturan';
    } else if (existing?.kind === 'text' && item.text === null) {
      row.reason =
        item.hiddenLine === undefined
          ? 'Berkas teks tidak bisa ditimpa biner'
          : hiddenCharMessage(item.hiddenLine);
    }
    row.conflict = true;
    row.canOverwrite = row.reason === '';
    const chosen = item.resolve === '' ? 'skip' : item.resolve;
    row.action = chosen === 'overwrite' && !row.canOverwrite ? 'skip' : chosen;
    if (row.action === 'rename') row.target = autoRenameClPath(cased, taken, false);
    else if (row.action === 'overwrite') row.target = existing?.path ?? cased;
    if (row.action === 'skip') continue;
    if (overLimit(row)) {
      Object.assign(row, { action: 'error', conflict: false, reason: CL_FOLDERS_MESSAGE });
      continue;
    }
    claimed.add(pathKey(row.target));
  }
  return plan;
}

/**
 * Peringatan untuk berkas router yang akan (atau sudah) disimpan di `target`: ada skrip yang merujuk jalur itu dengan
 * huruf besar/kecil lain, padahal rujukan peka huruf (spek 2026-12-04 §5.6). Penulisan folder tidak mengikuti rujukan,
 * jadi yang diminta diperbaiki adalah skripnya. `issues` = temuan draf bundel.
 */
export function caseOnlyRefWarnings(issues: readonly ClIssue[], target: string): string[] {
  return issues.flatMap((issue) =>
    issue.code === 'TEMP_REF_MISSING' &&
    issue.ref !== undefined &&
    issue.ref !== target &&
    pathKey(issue.ref) === pathKey(target)
      ? [
          `Skrip ${issue.path} merujuk /temp/${issue.ref}, tetapi berkas ini disimpan sebagai /temp/${target}. Perbaiki rujukan di skrip.`,
        ]
      : [],
  );
}

// --- Mengubah susunan --------------------------------------------------------------------------------------------

/**
 * Pilihan bentrok melekat pada tempat baris itu berada. Setiap kali tempat atau namanya berubah pilihan dibuang, agar
 * "Timpa" yang dipilih untuk satu berkas tidak ikut menimpa berkas lain.
 */
export function moveStagedFile(stage: UploadStage, id: string, folder: string): UploadStage {
  return {
    ...stage,
    items: stage.items.map((item) => (item.id === id ? { ...item, folder, resolve: '' } : item)),
  };
}

/** Memindah atau mengganti nama folder daftar beserta isinya; tujuan yang sudah ada membuat isinya menyatu. */
export function moveStagedFolder(stage: UploadStage, from: string, to: string): UploadStage {
  const swap = (path: string) =>
    path !== '' && isUnder(path, from) ? `${to}${path.slice(from.length)}` : path;
  return {
    folders: [...new Set(stage.folders.map(swap))],
    items: stage.items.map((item) => {
      const folder = swap(item.folder);
      return folder === item.folder ? item : { ...item, folder, resolve: '' };
    }),
  };
}

export function discardStagedFolder(stage: UploadStage, folder: string): UploadStage {
  return {
    folders: stage.folders.filter((path) => !isUnder(path, folder)),
    items: stage.items.filter((item) => item.folder === '' || !isUnder(item.folder, folder)),
  };
}

/** "Perbaiki semua": karakter terlarang di nama dan folder diganti pada baris yang galatnya bisa diperbaiki. */
export function fixStage(
  stage: UploadStage,
  plan: ReadonlyMap<string, UploadPlanRow>,
): UploadStage {
  return {
    folders: [...new Set(stage.folders.map(fixFolder))],
    items: stage.items.map((item) =>
      plan.get(item.id)?.canFix
        ? { ...item, folder: fixFolder(item.folder), name: fixSegment(item.name), resolve: '' }
        : item,
    ),
  };
}

/** Jalur sebuah baris sesudah diperbaiki (teks tombol "Perbaiki"). */
export const fixedPathOf = (item: StagedFile): string =>
  joinPath(fixFolder(item.folder), fixSegment(item.name));

/** Jalur untuk "Folder baru" di daftar: `folder-baru`, berakhiran bila sudah dipakai. */
export function newStagedFolderPath(
  stage: UploadStage,
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
  area: FileArea,
  parent: string,
): string {
  const used = new Set(
    [
      ...folderList(files, folders, area, stagedFolderPaths(stage)),
      ...files.filter((file) => !file.removed).map((file) => file.path),
      ...stage.items.map(stagedPathOf),
    ].map(pathKey),
  );
  const first = joinPath(parent, 'folder-baru');
  return used.has(pathKey(first))
    ? autoRenameClPath(first, (candidate) => used.has(pathKey(candidate)), true)
    : first;
}

// --- Baris pohon ---------------------------------------------------------------------------------------------------

export type StageRow =
  | {
      kind: 'folder';
      /** '' = akar area. */
      path: string;
      depth: number;
      /** Belum ada di server: boleh diganti nama, dipindah, atau dikeluarkan. */
      isNew: boolean;
    }
  | { kind: 'file'; item: StagedFile; depth: number };

const compareNames = (a: string, b: string): number =>
  a.localeCompare(b, 'id', { sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);

/** Pohon daftar unggah: akar area, folder (menurut nama) lalu berkas (menurut nama). Daftar kosong = tanpa baris. */
export function buildStageRows(
  stage: UploadStage,
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
  area: FileArea,
): StageRow[] {
  const staged = stagedFolderPaths(stage);
  if (staged.length === 0 && stage.items.length === 0) return [];
  const existing = new Set(folderList(files, folders, area).map(pathKey));
  const rows: StageRow[] = [{ kind: 'folder', path: '', depth: 0, isNew: false }];
  const emit = (parent: string, depth: number) => {
    const children = staged
      .filter((path) => folderOf(path) === parent)
      .sort((a, b) => compareNames(baseNameOf(a), baseNameOf(b)));
    for (const path of children) {
      rows.push({ kind: 'folder', path, depth, isNew: !existing.has(pathKey(path)) });
      emit(path, depth + 1);
    }
    const inside = stage.items
      .filter((item) => item.folder === parent)
      .sort((a, b) => compareNames(a.name, b.name));
    for (const item of inside) rows.push({ kind: 'file', item, depth });
  };
  emit('', 1);
  return rows;
}

// --- Berkas yang masuk -----------------------------------------------------------------------------------------------

export interface IntakeResult {
  items: StagedFile[];
  /** Ditolak menurut jenis (spek §7.8); tidak dihitung ke batas. */
  rejected: RejectedFile[];
  /** Tidak dimuat karena batas jumlah berkas. */
  skipped: number;
  empty: number;
  large: number;
}

/** Alasan jenis berkas ditolak: nama, lalu isi, lalu jenis yang dilaporkan peramban. */
async function rejectionOf(file: File): Promise<string> {
  const byName = clRejectName(file.name);
  if (byName !== '') return byName;
  if (file.size > 0) {
    const byContent = clRejectContent(new Uint8Array(await file.slice(0, 64).arrayBuffer()));
    if (byContent !== '') return byContent;
  }
  return /^(image|video|audio)\//.test(file.type) ? `dikenali peramban sebagai ${file.type}` : '';
}

/** Isi teks menurut aturan server (§7.6), BOM dipertahankan; `text: null` = biner. */
async function textOf(file: File): Promise<Pick<StagedFile, 'text' | 'hiddenLine'>> {
  if (file.size > CL_TEXT_MAX_BYTES) return { text: null };
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      await file.arrayBuffer(),
    );
    if (isClTextContent(text, file.size)) return { text };
    const line = hasForbiddenControl(text) ? null : hiddenCharLine(text);
    return line === null ? { text: null } : { text: null, hiddenLine: line };
  } catch {
    return { text: null };
  }
}

/**
 * Memeriksa berkas yang dipilih atau dijatuhkan: jenis terlarang masuk daftar ditolak, berkas kosong dan yang melebihi
 * 64 MB dilewati, dan jumlahnya dibatasi `CL_FILES_MAX` sekali unggah (batas bundel; berkas BARU juga dibatasi sisa
 * tempat di bundel, sedangkan yang menimpa tidak memakai tempat). `base` = folder tujuan.
 */
export async function readStagedFiles(
  picked: readonly PickedFile[],
  target: { base: string; files: readonly ClFileDto[]; items: readonly StagedFile[] },
): Promise<IntakeResult> {
  const rejected: RejectedFile[] = [];
  const folderByFile = new Map<File, string>();
  const accepted: File[] = [];
  for (const { file, folder } of picked) {
    const reason = await rejectionOf(file);
    if (reason !== '') rejected.push({ name: joinPath(folder, file.name), reason });
    else {
      folderByFile.set(file, folder);
      accepted.push(file);
    }
  }
  const { queued } = intakeFiles(accepted, {
    accept: [],
    anyType: true,
    maxBytes: CL_BINARY_MAX_BYTES,
    room: Number.POSITIVE_INFINITY,
  });

  const live = target.files.filter((file) => !file.removed);
  const liveKeys = new Set(live.map((file) => pathKey(file.path)));
  const isNew = (item: Pick<StagedFile, 'folder' | 'name'>) =>
    !liveKeys.has(pathKey(stagedPathOf(item)));
  let room = CL_FILES_MAX - live.length - target.items.filter(isNew).length;
  const items: StagedFile[] = [];
  let skipped = 0;
  for (const { key, file } of queued) {
    const folder = [target.base, folderByFile.get(file) ?? ''].filter(Boolean).join('/');
    const fresh = isNew({ folder, name: file.name });
    if (target.items.length + items.length >= CL_FILES_MAX || (fresh && room <= 0)) {
      skipped += 1;
      continue;
    }
    if (fresh) room -= 1;
    items.push({
      id: key,
      folder,
      name: file.name,
      size: file.size,
      file,
      ...(await textOf(file)),
      resolve: '',
    });
  }
  return {
    items,
    rejected,
    skipped,
    empty: accepted.filter((file) => file.size === 0).length,
    large: accepted.filter((file) => file.size > CL_BINARY_MAX_BYTES).length,
  };
}
