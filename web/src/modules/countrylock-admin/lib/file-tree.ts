import type { ClFileDto, ClFolderDto } from '@shared/contract';
import {
  areaOfRole,
  CL_FOLDERS_MESSAGE,
  CL_PATH_MAX,
  CL_SETTINGS_FOLDER_MESSAGE,
  type ClArea,
  exceedsFolderLimit,
  isReservedFolderPath,
  missingFolders,
  parentFolders,
  pathKey,
  SETTINGS_PATH,
  validateClPath,
  validateNewClPath,
} from '@shared/countrylock-bundle';
import { CL_REJECT_PREFIX, clRejectName } from '@shared/countrylock-reject';

/** Area berkas di bundel: yang dipakai komputer (pengaturan dan skrip) dan yang dikirim ke router jump. */
export type FileArea = ClArea;

export type TreeRow =
  | { kind: 'area'; area: FileArea; fileCount: number; open: boolean }
  | {
      kind: 'folder';
      area: FileArea;
      /** Jalur folder lengkap (`a/b`). */
      folder: string;
      /** Segmen terakhir (`b`). */
      name: string;
      /** Jumlah segmen jalur folder (folder tingkat pertama = 1). */
      depth: number;
      fileCount: number;
      open: boolean;
    }
  | {
      kind: 'file';
      area: FileArea;
      /** Folder berkas ('' = akar area). */
      folder: string;
      /** Jumlah segmen folder berkas (0 = akar area). */
      depth: number;
      file: ClFileDto;
    };

export const AREAS: readonly FileArea[] = ['computer', 'router'];

/** Pengaturan dan skrip dipakai komputer; berkas router dikirim ke router jump. */
export function areaOf(file: Pick<ClFileDto, 'role'>): FileArea {
  return areaOfRole(file.role);
}

/** Kunci keadaan lipat: `area` untuk area, `area:folder` untuk folder. */
export function folderKey(area: FileArea, folder: string): string {
  return folder === '' ? area : `${area}:${folder}`;
}

/** Folder berkas (`a/b` untuk `a/b/c.txt`; '' untuk berkas di akar). */
export function folderOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

/** Nama dasar jalur. */
export function baseNameOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? path : path.slice(index + 1);
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, 'id', { sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Urutan pohon: dibandingkan segmen demi segmen, sehingga induk selalu tepat di atas anak-anaknya. */
function comparePaths(a: string, b: string): number {
  const left = a.split('/');
  const right = b.split('/');
  for (const [index, segment] of left.entries()) {
    const other = right[index];
    if (other === undefined) return 1;
    const order = compareNames(segment, other);
    if (order !== 0) return order;
  }
  return left.length - right.length;
}

interface Node {
  /** Subfolder menurut nama segmen. */
  folders: Map<string, Node>;
  files: ClFileDto[];
  count: number;
}

function newNode(): Node {
  return { folders: new Map(), files: [], count: 0 };
}

/** Simpul folder `path` di bawah `root` (dibuat bila belum ada), beserta semua simpul yang dilewati. */
function nodesAlong(root: Node, path: string): Node[] {
  const nodes = [root];
  let node = root;
  for (const segment of path === '' ? [] : path.split('/')) {
    let next = node.folders.get(segment);
    if (!next) {
      next = newNode();
      node.folders.set(segment, next);
    }
    node = next;
    nodes.push(node);
  }
  return nodes;
}

/**
 * Mencatat `path` beserta induknya di `known` (kunci tanpa beda huruf -> penulisan) dan mengembalikan penulisannya.
 * Yang dicatat lebih dulu menang, jadi folder tersimpan dicatat sebelum awalan jalur berkas (spek 2026-12-04 §5.6:
 * satu folder tak tampil kembar hanya karena berkas lama menulisnya dengan huruf lain).
 */
function knownFolder(known: Map<string, string>, path: string): string {
  let current = '';
  for (const segment of path === '' ? [] : path.split('/')) {
    const candidate = joinPath(current, segment);
    const key = pathKey(candidate);
    current = known.get(key) ?? candidate;
    known.set(key, current);
  }
  return current;
}

/**
 * Pohon berkas draf untuk halaman Berkas: dua area (Komputer lebih dulu, lalu Router jump) selalu ada walau kosong.
 * Folder = folder tersimpan (`folders`, tampil walau kosong) digabung awalan jalur berkas (bertingkat, abjad, sebelum
 * berkas; yang hanya beda huruf besar/kecil disatukan memakai penulisan tersimpan, jalur berkasnya tetap); `collapsed`
 * berisi `folderKey`. Pencarian (`needle`, tak peka huruf besar/kecil) menyaring berkas dan hanya
 * menampilkan folder yang memuat hasil; saat mencari semua folder terbuka. Berkas lawan folder (`a` dan `a/b`) tampil
 * keduanya: berkas `a` di akar, folder `a` berisi `b`.
 */
export function buildFileTree(
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
  collapsed: ReadonlySet<string>,
  needle: string,
): TreeRow[] {
  const term = needle.trim().toLowerCase();
  const searching = term !== '';
  const roots: Record<FileArea, Node> = { computer: newNode(), router: newNode() };
  const known: Record<FileArea, Map<string, string>> = { computer: new Map(), router: new Map() };
  for (const folder of folders) knownFolder(known[folder.area], folder.path);
  for (const file of files) {
    if (file.removed) continue;
    if (searching && !file.path.toLowerCase().includes(term)) continue;
    const area = areaOf(file);
    const nodes = nodesAlong(roots[area], knownFolder(known[area], folderOf(file.path)));
    for (const node of nodes) node.count += 1;
    nodes.at(-1)?.files.push(file);
  }
  if (!searching) {
    for (const folder of folders) {
      nodesAlong(roots[folder.area], knownFolder(known[folder.area], folder.path));
    }
  }

  const rows: TreeRow[] = [];
  const emit = (area: FileArea, node: Node, prefix: string, depth: number) => {
    const names = [...node.folders.keys()].sort(compareNames);
    for (const name of names) {
      const child = node.folders.get(name) as Node;
      const folder = prefix === '' ? name : `${prefix}/${name}`;
      const open = searching || !collapsed.has(folderKey(area, folder));
      rows.push({
        kind: 'folder',
        area,
        folder,
        name,
        depth: depth + 1,
        fileCount: child.count,
        open,
      });
      if (open) emit(area, child, folder, depth + 1);
    }
    const sorted = [...node.files].sort((a, b) =>
      compareNames(baseNameOf(a.path), baseNameOf(b.path)),
    );
    for (const file of sorted) rows.push({ kind: 'file', area, folder: prefix, depth, file });
  };
  for (const area of AREAS) {
    const root = roots[area];
    const open = searching || !collapsed.has(folderKey(area, ''));
    rows.push({ kind: 'area', area, fileCount: root.count, open });
    if (open) emit(area, root, '', 0);
  }
  return rows;
}

/** Berkas hidup di dalam folder `path` sebuah area, termasuk subfoldernya. */
export function filesUnder(files: readonly ClFileDto[], area: FileArea, path: string): ClFileDto[] {
  const prefix = `${pathKey(path)}/`;
  return files.filter(
    (file) => !file.removed && areaOf(file) === area && pathKey(file.path).startsWith(prefix),
  );
}

/**
 * Semua folder satu area, urut pohon: folder tersimpan, awalan jalur berkas hidup, dan `extra` (folder yang baru dipilih
 * tetapi belum tersimpan), masing-masing beserta induknya.
 */
export function folderList(
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
  area: FileArea,
  extra: readonly string[] = [],
): string[] {
  const known = new Map<string, string>();
  for (const folder of folders) if (folder.area === area) knownFolder(known, folder.path);
  for (const file of files) {
    if (!file.removed && areaOf(file) === area) knownFolder(known, folderOf(file.path));
  }
  for (const path of extra) knownFolder(known, path);
  return [...known.values()].sort(comparePaths);
}

/** Alasan `path` tak dapat dipakai sebagai folder karena ia (atau induknya) sudah berupa berkas hidup, atau `null`. */
export function folderClash(files: readonly ClFileDto[], path: string): string | null {
  if (path === '') return null;
  const keys = new Set([...parentFolders(path), path].map(pathKey));
  const file = files.find((other) => !other.removed && keys.has(pathKey(other.path)));
  return file === undefined
    ? null
    : `"${file.path}" sudah berupa berkas, jadi tidak dapat dipakai sebagai folder`;
}

/** Alasan folder BARU `path` ditolak, atau `null` ('' = akar area): nama tidak sah, `settings.json`, atau bentrok berkas. */
export function folderProblem(files: readonly ClFileDto[], path: string): string | null {
  if (path === '') return null;
  return (
    validateNewClPath(path) ??
    (isReservedFolderPath(path) ? CL_SETTINGS_FOLDER_MESSAGE : null) ??
    folderClash(files, path)
  );
}

/**
 * Alasan folder `path` tak boleh ditambahkan karena batas jumlah folder (spek 2026-12-04 §7.1), atau `null`. `waiting` =
 * folder yang sudah menunggu dibuat dan ikut memakai tempat.
 */
export function folderRoomProblem(
  folders: readonly ClFolderDto[],
  area: FileArea,
  path: string,
  waiting: readonly string[] = [],
): string | null {
  const before = missingFolders(waiting, folders, area).length;
  const added = missingFolders([...waiting, path], folders, area).length - before;
  return exceedsFolderLimit(folders.length + before, added) ? CL_FOLDERS_MESSAGE : null;
}

/**
 * Alasan jalur berkas baru tak boleh dibuat, atau `null`: jalur sudah dipakai berkas hidup, satu jalur menjadi berkas
 * sekaligus folder bagi jalur lain (`a` dan `a/b`), atau sama dengan folder tersimpan di area mana pun; semuanya tak
 * peka huruf besar/kecil, seperti validasi di server.
 */
export function pathProblem(
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
  path: string,
): string | null {
  const key = pathKey(path);
  for (const file of files) {
    if (file.removed) continue;
    const other = pathKey(file.path);
    if (other === key) return `Sudah ada berkas bernama "${file.path}"`;
    if (key.startsWith(`${other}/`)) {
      return `"${file.path}" sudah berupa berkas, jadi tidak dapat dipakai sebagai folder`;
    }
    if (other.startsWith(`${key}/`)) {
      return `"${path}" sudah menjadi folder bagi berkas lain; pilih nama lain`;
    }
  }
  const folder = folders.find((entry) => pathKey(entry.path) === key);
  return folder === undefined ? null : `Sudah ada folder bernama "${folder.path}"; pilih nama lain`;
}

/** Isian folder tanpa spasi tepi dan garis miring di ujung; kosong = akar area. */
export function cleanFolder(folder: string): string {
  return folder.trim().replace(/^\/+|\/+$/g, '');
}

/** Jalur berkas dari folder (sudah bersih; '' = akar area) dan nama berkas. */
export function joinPath(folder: string, name: string): string {
  return folder === '' ? name : `${folder}/${name}`;
}

/**
 * Alasan NAMA berkas baru ditolak apa pun isi bundel, atau `null`: nama memuat garis miring, jalur tak sah, memakai nama
 * dokumen pengaturan, atau jenisnya termasuk daftar tolak.
 */
export function newNameProblem(name: string, path: string): string | null {
  if (name.includes('/') || name.includes('\\')) {
    return 'Nama berkas tidak boleh memuat garis miring; isi folder di kolom Folder';
  }
  const invalid = validateNewClPath(path);
  if (invalid !== null) return invalid;
  if (pathKey(path) === pathKey(SETTINGS_PATH)) {
    return 'settings.json diatur lewat halaman Pengaturan Router';
  }
  if (path.includes('/') && isReservedFolderPath(path)) return CL_SETTINGS_FOLDER_MESSAGE;
  const rejected = clRejectName(name);
  return rejected === '' ? null : `${CL_REJECT_PREFIX}${rejected}`;
}

/**
 * Alasan nama baru `name` pada "Ganti nama" ditolak, atau `null`. Seperti di server (spek §5.2), hanya yang berubah
 * diperiksa: nama yang tetap tak ditegur, dan folder yang sudah ada (digabung) tak diperiksa lagi. Daftar tolak hanya
 * mengenai nama berkas.
 */
export function renameProblem(
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
  subject: { kind: 'file' | 'folder'; area: FileArea; path: string },
  name: string,
): string | null {
  if (name === '' || name === baseNameOf(subject.path)) return null;
  if (name.includes('/') || name.includes('\\')) {
    return 'Nama tidak boleh memuat garis miring; pakai Pindah';
  }
  const next = joinPath(folderOf(subject.path), name);
  if (next.length > CL_PATH_MAX) return validateClPath(next);
  if (subject.kind === 'file') {
    const invalid = validateNewClPath(name);
    if (invalid !== null) return invalid;
    const rejected = clRejectName(name);
    return rejected === '' ? null : `${CL_REJECT_PREFIX}${rejected}`;
  }
  const merges =
    pathKey(next) !== pathKey(subject.path) &&
    folderList(files, folders, subject.area).some((other) => pathKey(other) === pathKey(next));
  return merges ? null : validateNewClPath(name);
}

/** Alasan berkas BARU `path` ditolak, atau `null`: namanya (`newNameProblem`) atau bentrok dengan bundel (`pathProblem`). */
export function newFileProblem(
  files: readonly ClFileDto[],
  folders: readonly ClFolderDto[],
  name: string,
  path: string,
): string | null {
  return newNameProblem(name, path) ?? pathProblem(files, folders, path);
}

/** Garis pendukung satu tingkat: potongan tegak (penuh, sampai tengah baris, atau tak ada) dan siku ke baris itu. */
export interface TreeGuide {
  vertical: 'full' | 'half' | 'none';
  elbow: boolean;
}

/**
 * Garis pendukung nesting untuk daftar baris pohon yang sudah rata (urut tampil), satu entri per tingkat di atas akar.
 * Garis tingkat itu menerus selama masih ada saudara sesudahnya sebelum pohon naik ke tingkat yang lebih dangkal.
 */
export function treeGuides(depths: readonly number[]): TreeGuide[][] {
  // Dibaca dari bawah: tingkat yang masih punya baris di bawah baris yang sedang diperiksa.
  const later = new Set<number>();
  const result: TreeGuide[][] = depths.map(() => []);
  for (let index = depths.length - 1; index >= 0; index -= 1) {
    const depth = depths[index] ?? 0;
    result[index] = Array.from({ length: depth }, (_, position) => {
      const level = position + 1;
      const own = level === depth;
      return { vertical: later.has(level) ? 'full' : own ? 'half' : 'none', elbow: own };
    });
    for (const level of later) if (level > depth) later.delete(level);
    if (depth > 0) later.add(depth);
  }
  return result;
}
