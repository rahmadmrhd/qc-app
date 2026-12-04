import type { ClFileDto } from '@shared/contract';
import { pathKey, SETTINGS_PATH, validateNewClPath } from '@shared/countrylock-bundle';

/** Area berkas di bundel: yang dipakai komputer (pengaturan dan skrip) dan yang dikirim ke router jump. */
export type FileArea = 'computer' | 'router';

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
  return file.role === 'router' ? 'router' : 'computer';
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

interface Node {
  /** Subfolder menurut nama segmen. */
  folders: Map<string, Node>;
  files: ClFileDto[];
  count: number;
}

function newNode(): Node {
  return { folders: new Map(), files: [], count: 0 };
}

/**
 * Pohon berkas draf untuk halaman Berkas: dua area (Komputer lebih dulu, lalu Router jump) selalu ada walau kosong.
 * Folder = awalan jalur sebelum `/` terakhir (bertingkat, abjad, sebelum berkas); `collapsed` berisi `folderKey`. Pencarian
 * (`needle`, tak peka huruf besar/kecil) menyaring berkas dan hanya menampilkan folder yang memuat hasil; saat mencari
 * semua folder terbuka. Berkas lawan folder (`a` dan `a/b`) tampil keduanya: berkas `a` di akar, folder `a` berisi `b`.
 */
export function buildFileTree(
  files: readonly ClFileDto[],
  collapsed: ReadonlySet<string>,
  needle: string,
): TreeRow[] {
  const term = needle.trim().toLowerCase();
  const searching = term !== '';
  const roots: Record<FileArea, Node> = { computer: newNode(), router: newNode() };
  for (const file of files) {
    if (file.removed) continue;
    if (searching && !file.path.toLowerCase().includes(term)) continue;
    let node = roots[areaOf(file)];
    node.count += 1;
    const folder = folderOf(file.path);
    if (folder !== '') {
      for (const segment of folder.split('/')) {
        let next = node.folders.get(segment);
        if (!next) {
          next = newNode();
          node.folders.set(segment, next);
        }
        node = next;
        node.count += 1;
      }
    }
    node.files.push(file);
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

/** Semua folder (termasuk induk bertingkat) yang dipakai berkas hidup di satu area, urut abjad; untuk saran isian Folder. */
export function folderSuggestions(files: readonly ClFileDto[], area: FileArea): string[] {
  const folders = new Set<string>();
  for (const file of files) {
    if (file.removed || areaOf(file) !== area) continue;
    const segments = folderOf(file.path).split('/').filter(Boolean);
    for (let length = 1; length <= segments.length; length += 1) {
      folders.add(segments.slice(0, length).join('/'));
    }
  }
  return [...folders].sort(compareNames);
}

/**
 * Alasan jalur baru tak boleh dibuat, atau `null`: jalur sudah dipakai berkas hidup, atau satu jalur menjadi berkas
 * sekaligus folder bagi jalur lain (`a` dan `a/b`); semuanya tak peka huruf besar/kecil, seperti validasi draf di server.
 */
export function pathProblem(files: readonly ClFileDto[], path: string): string | null {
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
  return null;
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
 * Alasan berkas BARU bernama `name` dengan jalur `path` ditolak, atau `null`: nama memuat garis miring, jalur tak sah,
 * memakai nama dokumen pengaturan, atau bentrok dengan berkas hidup (`pathProblem`).
 */
export function newFileProblem(
  files: readonly ClFileDto[],
  name: string,
  path: string,
): string | null {
  if (name.includes('/') || name.includes('\\')) {
    return 'Nama berkas tidak boleh memuat garis miring; isi folder di kolom Folder';
  }
  return (
    validateNewClPath(path) ??
    (pathKey(path) === pathKey(SETTINGS_PATH)
      ? 'settings.json diatur lewat halaman Pengaturan Router'
      : null) ??
    pathProblem(files, path)
  );
}

/** Alasan nama dasar berkas router sudah dipakai berkas router lain (keduanya saling menimpa di /temp), atau `null`. */
export function routerNameProblem(files: readonly ClFileDto[], path: string): string | null {
  const name = baseNameOf(path);
  const clash = files.find(
    (file) =>
      !file.removed &&
      file.role === 'router' &&
      file.path !== path &&
      baseNameOf(file.path) === name,
  );
  return clash === undefined
    ? null
    : `Nama "${name}" sudah dipakai berkas router "${clash.path}"; keduanya akan saling menimpa di folder transfer /temp`;
}
