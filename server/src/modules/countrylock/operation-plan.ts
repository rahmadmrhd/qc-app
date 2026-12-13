import { appError } from '@server/core/errors';
import {
  applyFolderCasing,
  areaOfRole,
  autoRenameClPath,
  CL_FOLDERS_MESSAGE,
  CL_PATH_MAX,
  CL_SETTINGS_FOLDER_MESSAGE,
  CL_TEXT_MAX_BYTES,
  type ClArea,
  type ClFileRole,
  type ClRouterFileRef,
  exceedsFolderLimit,
  extractTempRefs,
  hiddenCharLine,
  hiddenCharMessage,
  isReservedFolderPath,
  parentFolders,
  pathKey,
  routerChanges,
  SETTINGS_PATH,
  stripBom,
  validateClPath,
  validateNewClPath,
} from '@shared/countrylock-bundle';
import {
  type ClBatchOperation,
  type ClBatchPreviewDto,
  type ClOperation,
  type ClOperationPreviewDto,
  type ClOperationTarget,
  operationTargetKey,
  rewriteTempRefs,
} from '@shared/countrylock-operations';
import { clRejectName } from '@shared/countrylock-reject';
import { PATH_CLASH_MESSAGE } from './folders-service';
import { sha256Hex } from './hash';

/**
 * Rencana operasi pindah, ganti nama, dan hapus berkas/folder Country Lock (spek
 * `2026-12-04-country-lock-profil-folder-design.md` §7). Murni: keadaan masuk, daftar perubahan keluar; pembacaan dan
 * penulisan basis data ada di `operations-service.ts`.
 */

/** Keadaan draf yang dipakai menyusun rencana: berkas hidup, folder tersimpan, dan firmware hidup. */
export interface ClPlanState {
  files: {
    id: string;
    path: string;
    role: ClFileRole;
    kind: 'text' | 'binary';
    headRev: number;
    /** sha256 revisi terbaru; hanya untuk menilai apakah isi di sebuah jalur router berganti. */
    sha256: string;
    text: string | null;
  }[];
  folders: { id: string; area: ClArea; path: string }[];
  firmwares: { id: string; label: string; scriptPath: string | null; updatedAt: string }[];
}

export interface ClPlan {
  preview: Omit<ClOperationPreviewDto, 'token'>;
  fileUpdates: { id: string; path: string; role: ClFileRole }[];
  /** Berkas yang ditandai terhapus: yang dihapus dan yang ditimpa. */
  fileRemovals: string[];
  rewrites: { fileId: string; text: string; message: string }[];
  firmwareUpdates: { id: string; scriptPath: string | null }[];
  /** Id baris folder yang dibuang: dihapus, atau melebur ke folder tujuan. */
  folderRemovals: string[];
  /** Baris folder yang dipindah atau diganti nama; id-nya tetap. */
  folderMoves: { id: string; area: ClArea; path: string }[];
  folderCreates: { area: ClArea; path: string }[];
}

/** Rencana operasi massal: daftar perubahan yang sama, dengan pratinjau massal. */
export type ClBatchPlan = Omit<ClPlan, 'preview'> & {
  preview: Omit<ClBatchPreviewDto, 'token'>;
};

type PlanFile = ClPlanState['files'][number];
type PlanFolder = ClPlanState['folders'][number];
type MoveOperation = Extract<ClOperation, { type: 'move' }>;
type Clash = ClPlan['preview']['clashes'][number];

const SETTINGS_BLOCKER = 'settings.json tidak dapat dipindah, diganti nama, atau dihapus';
const INTO_ITSELF_BLOCKER = 'Folder tidak dapat dipindah ke dalam dirinya sendiri';
const VARIABLE_WARNING = 'Jalur yang disusun skrip lewat variabel tidak dapat dideteksi.';
const FILE_NOT_FOUND = 'Berkas tidak ditemukan';
const FOLDER_NOT_FOUND = 'Folder tidak ditemukan';
const AREA_LABEL: Record<ClArea, string> = { computer: 'Komputer', router: 'Router jump' };
const REVISION_MESSAGE_MAX = 200;
const BOM_MESSAGE = 'BOM di awal dibuang';
const CLAIMED_REASON = 'Nama ini dipakai berkas lain yang ikut dipindah';

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byPath = (a: { path: string; id: string }, b: { path: string; id: string }): number =>
  compareText(pathKey(a.path), pathKey(b.path)) || compareText(a.id, b.id);
const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const folderPartOf = (path: string): string => parentFolders(path).at(-1) ?? '';
const prefixKey = (segments: readonly string[], index: number): string =>
  pathKey(segments.slice(0, index + 1).join('/'));
const isUnder = (key: string, folderKey: string): boolean => key.startsWith(`${folderKey}/`);

function emptyPlan(): ClPlan {
  return {
    preview: {
      moves: [],
      removed: [],
      folderClash: null,
      clashes: [],
      overwritten: [],
      unresolved: 0,
      scripts: [],
      firmwares: [],
      routerWork: [],
      warnings: [],
      blockers: [],
    },
    fileUpdates: [],
    fileRemovals: [],
    rewrites: [],
    firmwareUpdates: [],
    folderRemovals: [],
    folderMoves: [],
    folderCreates: [],
  };
}

/** Rencana tanpa perubahan: hanya bentrok yang perlu dipilih dan penghalangnya. */
function withheld(
  folderClash: ClPlan['preview']['folderClash'],
  clashes: Clash[],
  unresolved: number,
  blockers: readonly string[],
): ClPlan {
  const plan = emptyPlan();
  plan.preview.folderClash = folderClash;
  plan.preview.clashes = clashes;
  plan.preview.unresolved = unresolved;
  plan.preview.blockers = [...new Set(blockers)];
  return plan;
}

// --- Sasaran -----------------------------------------------------------------------------------------------------

interface Target {
  /** Berkas yang dikenai operasi, urut jalur. */
  files: PlanFile[];
  /** Folder yang dikenai (sasaran dan turunannya); kosong untuk sasaran berkas. */
  folders: PlanFolder[];
  /** Folder sasaran dengan penulisan tersimpannya; `null` untuk sasaran berkas. */
  root: { area: ClArea; path: string } | null;
}

function resolveTarget(state: ClPlanState, target: ClOperationTarget): Target {
  if (target.kind === 'file') {
    const file = state.files.find((item) => item.id === target.id);
    if (file === undefined) throw appError('NOT_FOUND', FILE_NOT_FOUND);
    return { files: [file], folders: [], root: null };
  }
  const key = pathKey(target.path);
  const files = state.files
    .filter((file) => areaOfRole(file.role) === target.area && isUnder(pathKey(file.path), key))
    .sort(byPath);
  const folders = state.folders
    .filter(
      (folder) =>
        folder.area === target.area &&
        (pathKey(folder.path) === key || isUnder(pathKey(folder.path), key)),
    )
    .sort(byPath);
  if (files.length === 0 && folders.length === 0) throw appError('NOT_FOUND', FOLDER_NOT_FOUND);
  const row = folders.find((folder) => pathKey(folder.path) === key);
  return { files, folders, root: { area: target.area, path: row?.path ?? target.path } };
}

/**
 * Galat aturan nama pada bagian `path` yang diperkenalkan operasi (spek §5.2): bagian yang `kept` (tidak diganti, atau
 * folder yang sudah ada) tidak diperiksa dan baru ditahan saat Terbitkan. Panjang tetap dinilai atas seluruh jalur.
 */
function introducedNameProblem(path: string, kept: (index: number) => boolean): string | null {
  if (path.length > CL_PATH_MAX) return validateClPath(path);
  return validateNewClPath(
    path
      .split('/')
      .map((segment, index) => (kept(index) ? 'x' : segment))
      .join('/'),
  );
}

// --- Dampak ke skrip, firmware, dan router -----------------------------------------------------------------------

interface Change {
  file: PlanFile;
  /** `null` = ditandai terhapus. */
  next: { path: string; role: ClFileRole } | null;
}

function routerRefs(
  files: readonly { file: PlanFile; path: string; role: ClFileRole }[],
): ClRouterFileRef[] {
  // Isi berkas router tak pernah diubah operasi ini; sha256 membedakan jalur yang kini ditempati isi lain.
  return files
    .filter((item) => item.role === 'router')
    .map((item) => ({ fileId: item.file.id, path: item.path, sha256: item.file.sha256 }));
}

function revisionMessage(text: string, moves: ReadonlyMap<string, string>): string {
  const parts = extractTempRefs(text)
    .filter((ref) => moves.has(ref))
    .map((ref) => `/temp/${ref} → /temp/${moves.get(ref)}`);
  const message = Array.from(`Ubah rujukan: ${parts.join(', ')}`);
  return message.length <= REVISION_MESSAGE_MAX
    ? message.join('')
    : `${message.slice(0, REVISION_MESSAGE_MAX - 1).join('')}…`;
}

/**
 * Mengisi dampak perubahan berkas ke rencana: perbaikan rujukan skrip, skrip firmware, pekerjaan router, dan
 * peringatan. `oldFolders` = folder yang dipindah atau dihapus dengan penulisan lamanya (kosong untuk sasaran berkas).
 */
function addEffects(
  plan: ClPlan,
  state: ClPlanState,
  changes: readonly Change[],
  oldFolders: readonly { area: ClArea; path: string }[],
): void {
  const changeOf = new Map(changes.map((change) => [change.file.id, change]));
  const after = [...state.files].sort(byPath).flatMap((file) => {
    const change = changeOf.get(file.id);
    if (change === undefined) return [{ file, path: file.path, role: file.role }];
    return change.next === null ? [] : [{ file, ...change.next }];
  });

  const rewrites = new Map<string, string>();
  /** Jalur lama berkas yang keluar dari Router jump (dipindah ke Komputer atau dihapus). */
  const lost = new Set<string>();
  const routerTouched: Change[] = [];
  for (const change of changes) {
    if (change.file.role !== 'router') continue;
    // Berkas yang ditimpa tidak "dipindah atau dihapus": jalurnya tetap terisi.
    if (change.next === null) {
      if (after.some((item) => item.path === change.file.path && item.role === 'router')) continue;
      lost.add(change.file.path);
    } else if (change.next.role !== 'router') {
      lost.add(change.file.path);
    } else if (change.next.path !== change.file.path) {
      rewrites.set(change.file.path, change.next.path);
    }
    routerTouched.push(change);
  }
  const deleting = changes.every((change) => change.next === null);

  // Skrip yang tetap skrip: rujukannya diperbaiki.
  for (const item of after) {
    if (item.file.role !== 'script' || item.role !== 'script' || item.file.text === null) continue;
    const out = rewriteTempRefs(item.file.text, rewrites);
    if (out.lines.length === 0) continue;
    if (new TextEncoder().encode(out.text).length > CL_TEXT_MAX_BYTES) {
      plan.preview.blockers.push(
        `${item.path}: skrip melebihi ${CL_TEXT_MAX_BYTES / 1024} KB setelah rujukannya diubah`,
      );
      continue;
    }
    plan.rewrites.push({
      fileId: item.file.id,
      text: out.text,
      message: revisionMessage(item.file.text, rewrites),
    });
    plan.preview.scripts.push({ path: item.path, lines: out.lines });
  }

  // Teks Router jump yang menjadi skrip: BOM di awalnya dibuang lewat revisi baru (spek §7.10). Isinya hanya
  // memendek, jadi batas ukuran skrip tetap terpenuhi.
  for (const { file, next } of changes) {
    if (file.role !== 'router' || next?.role !== 'script' || file.text === null) continue;
    const text = stripBom(file.text);
    if (text === file.text) continue;
    plan.rewrites.push({ fileId: file.id, text, message: BOM_MESSAGE });
    plan.preview.warnings.push(`${next.path}: ${BOM_MESSAGE}`);
  }

  // Skrip firmware.
  for (const firmware of state.firmwares) {
    if (firmware.scriptPath === null) continue;
    const key = pathKey(firmware.scriptPath);
    const change = changes.find(
      (item) => item.file.role === 'script' && pathKey(item.file.path) === key,
    );
    if (change === undefined) continue;
    const next = change.next;
    if (next === null) {
      const taken = after.find((item) => item.role === 'script' && pathKey(item.path) === key);
      if (taken !== undefined) {
        plan.preview.warnings.push(
          `${firmware.label}: tetap menunjuk ${firmware.scriptPath}, kini berisi berkas yang dipindah`,
        );
        continue;
      }
      plan.preview.warnings.push(`Skrip firmware ${firmware.label} dikosongkan`);
    } else if (next.role !== 'script') {
      plan.preview.warnings.push(
        `Skrip firmware ${firmware.label} dikosongkan karena ${change.file.path} pindah ke Router jump`,
      );
    } else if (next.path === firmware.scriptPath) {
      continue;
    }
    const to = next !== null && next.role === 'script' ? next.path : null;
    plan.firmwareUpdates.push({ id: firmware.id, scriptPath: to });
    plan.preview.firmwares.push({
      id: firmware.id,
      label: firmware.label,
      from: firmware.scriptPath,
      to,
    });
  }

  plan.preview.routerWork = routerChanges(
    routerRefs(state.files.map((file) => ({ file, path: file.path, role: file.role }))),
    routerRefs(after),
  );

  if (routerTouched.length === 0) return;
  const scripts = after.filter((item) => item.role === 'script' && item.file.text !== null);
  for (const item of scripts) {
    for (const ref of extractTempRefs(item.file.text ?? '')) {
      if (!lost.has(ref)) continue;
      plan.preview.warnings.push(
        deleting
          ? `Skrip ${item.path} merujuk /temp/${ref} yang akan dihapus`
          : `Skrip ${item.path} masih merujuk /temp/${ref}; ubah manual`,
      );
    }
  }
  // Berkas teks Router jump tak pernah ditulis ulang (spek 2026-12-05 §5.8), jadi rujukan lamanya diperingatkan.
  const stale = new Set([...lost, ...rewrites.keys()]);
  for (const item of after) {
    if (item.role !== 'router' || item.file.text === null) continue;
    for (const ref of extractTempRefs(item.file.text)) {
      if (!stale.has(ref)) continue;
      plan.preview.warnings.push(
        deleting
          ? `Berkas router ${item.path} merujuk /temp/${ref} yang akan dihapus`
          : `Berkas router ${item.path} masih merujuk /temp/${ref}; ubah manual`,
      );
    }
  }
  plan.preview.warnings.push(VARIABLE_WARNING);

  const existing = new Set(
    state.files.filter((file) => file.role === 'router').map((file) => file.path),
  );
  const oldPrefixes = new Set<string>();
  for (const folder of oldFolders) {
    if (folder.area !== 'router') continue;
    oldPrefixes.add(folder.path);
    // Berkas lama dapat menulis foldernya dengan huruf besar/kecil berbeda dari baris folder.
    const depth = folder.path.split('/').length;
    const key = pathKey(folder.path);
    for (const change of routerTouched) {
      if (!isUnder(pathKey(change.file.path), key)) continue;
      oldPrefixes.add(change.file.path.split('/').slice(0, depth).join('/'));
    }
  }
  /** Folder lama berkas router yang dipindah atau dihapus ('' = akar), untuk jalur yang disusun dari variabel. */
  const touched = new Set([
    ...routerTouched.map((change) => folderPartOf(change.file.path)),
    ...oldPrefixes,
  ]);
  /** Bagian tetap rujukan ber-`$` (sebelum variabel pertama) berada di salah satu folder itu. */
  const builtUnder = (ref: string): boolean => {
    const segments = ref.split('/');
    const fixed = segments
      .slice(
        0,
        segments.findIndex((segment) => segment.includes('$')),
      )
      .join('/');
    return [...touched].some((folder) =>
      folder === '' ? fixed === '' : fixed === folder || isUnder(fixed, folder),
    );
  };
  for (const item of scripts) {
    if (item.file.role !== 'script') continue;
    for (const ref of extractTempRefs(item.file.text ?? '')) {
      if (existing.has(ref)) continue;
      const suspicious = ref.includes('$')
        ? builtUnder(ref)
        : [...oldPrefixes].some((prefix) => ref === prefix || isUnder(ref, prefix));
      if (!suspicious) continue;
      plan.preview.warnings.push(
        `Periksa skrip ${item.path}: memuat /temp/${ref} tanpa berkas yang cocok`,
      );
    }
  }
}

// --- Hapus -------------------------------------------------------------------------------------------------------

const rootsOf = (targets: readonly Target[]): { area: ClArea; path: string }[] =>
  targets.flatMap((target) => (target.root === null ? [] : [target.root]));

/** Menghapus semua berkas dan folder `targets` (tak saling tumpang tindih) dalam satu rencana. */
function planDelete(state: ClPlanState, targets: readonly Target[]): ClPlan {
  const files = targets.flatMap((target) => target.files).sort(byPath);
  const plan = emptyPlan();
  plan.fileRemovals = files.map((file) => file.id);
  plan.folderRemovals = targets
    .flatMap((target) => target.folders)
    .sort(byPath)
    .map((folder) => folder.id);
  plan.preview.removed = files.map((file) => ({
    fileId: file.id,
    path: file.path,
    area: areaOfRole(file.role),
  }));
  addEffects(
    plan,
    state,
    files.map((file) => ({ file, next: null })),
    rootsOf(targets),
  );
  return plan;
}

// --- Pindah dan rename -------------------------------------------------------------------------------------------

interface Item {
  file: PlanFile;
  /** Jalur tujuan yang diminta (penulisan folder sudah disesuaikan). */
  requested: string;
  /** Jalur tujuan; sesudah bentrok diselesaikan = jalur akhir. */
  to: string;
  /** Bentrok yang belum dipilih: nama akhirnya belum diketahui. */
  pending: boolean;
}

const itemOf = (file: PlanFile, to: string): Item => ({ file, requested: to, to, pending: false });

/** Susunan letak satu sasaran pindah: perubahan berkas dan folder, belum termasuk dampaknya. */
interface Layout {
  folderClash: ClPlan['preview']['folderClash'];
  clashes: Clash[];
  unresolved: number;
  blockers: string[];
  /** Jalur berkas yang diminta; hanya diisi bila sasaran tertahan. */
  requested: string[];
  changes: Change[];
  moves: ClPlan['preview']['moves'];
  overwritten: PlanFile[];
  folderRemovals: string[];
  folderMoves: ClPlan['folderMoves'];
  folderCreates: ClPlan['folderCreates'];
}

/** Konteks satu sasaran di dalam operasi massal (spek 2026-12-05 §5.2). */
interface BatchContext {
  /** Id semua berkas terpilih: tak boleh ditimpa. */
  protectedIds: ReadonlySet<string>;
  /** Kunci jalur yang diminta sasaran yang tertahan. */
  claimedKeys: ReadonlySet<string>;
}

const emptyLayout = (): Layout => ({
  folderClash: null,
  clashes: [],
  unresolved: 0,
  blockers: [],
  requested: [],
  changes: [],
  moves: [],
  overwritten: [],
  folderRemovals: [],
  folderMoves: [],
  folderCreates: [],
});

const heldLayout = (
  folderClash: Layout['folderClash'],
  clashes: Clash[],
  unresolved: number,
  blockers: string[],
  requested: string[] = [],
): Layout => ({ ...emptyLayout(), folderClash, clashes, unresolved, blockers, requested });

/** Sasaran tertahan: ada bentrok belum dipilih atau penghalang, jadi tak ada yang berubah. */
const isHeld = (layout: Layout): boolean => layout.unresolved > 0 || layout.blockers.length > 0;

/**
 * Aturan letak satu sasaran: jalur tujuan, bentrok, aturan nama, dan folder. `batch` diisi pada operasi massal; batas
 * jumlah folder lalu dinilai sekali atas hasil akhirnya, bukan di sini.
 */
function layoutMove(
  state: ClPlanState,
  target: Target,
  operation: MoveOperation,
  batch?: BatchContext,
): Layout {
  const { toArea, toPath } = operation;
  const root = target.root;
  const rootKey = root === null ? '' : pathKey(root.path);
  if (root !== null && root.area === toArea && isUnder(pathKey(toPath), rootKey)) {
    return heldLayout(null, [], 0, [INTO_ITSELF_BLOCKER]);
  }
  const claimed = (key: string): boolean => batch?.claimedKeys.has(key) === true;

  const blockers: string[] = [];
  const movingFiles = new Set(target.files.map((file) => file.id));
  const movingFolders = new Set(target.folders.map((folder) => folder.id));
  const otherFiles = state.files.filter((file) => !movingFiles.has(file.id));
  const otherFolders = state.folders.filter((folder) => !movingFolders.has(folder.id));
  const fileByKey = new Map(otherFiles.map((file) => [pathKey(file.path), file]));

  /** Penulisan folder yang berlaku per area: folder yang tidak ikut dipindah, lalu yang akan ada. */
  const known: Record<ClArea, string[]> = { computer: [], router: [] };
  for (const folder of otherFolders) known[folder.area].push(folder.path);

  /** Kunci folder yang sudah terpakai per area, termasuk induk berkas yang tak punya baris folder. */
  const folderKeys: Record<ClArea, Set<string>> = { computer: new Set(), router: new Set() };
  for (const folder of otherFolders) folderKeys[folder.area].add(pathKey(folder.path));
  for (const file of otherFiles) {
    for (const parent of parentFolders(file.path))
      folderKeys[areaOfRole(file.role)].add(pathKey(parent));
  }
  const anyFolder = (key: string): boolean =>
    folderKeys.computer.has(key) || folderKeys.router.has(key);

  const creates = new Map<string, { area: ClArea; path: string }>();
  const planned = (area: ClArea, key: string): boolean => creates.has(`${area}/${key}`);
  const addCreate = (area: ClArea, path: string): void => {
    for (const item of [...parentFolders(path), path]) {
      const key = pathKey(item);
      if (known[area].some((other) => pathKey(other) === key)) continue;
      known[area].push(item);
      creates.set(`${area}/${key}`, { area, path: item });
    }
  };

  /** Awalan `segments` sampai `index` sudah menjadi folder di `area`, atau sama dengan awalan tempat asal. */
  const oldParent = (
    area: ClArea,
    segments: readonly string[],
    index: number,
    source: readonly string[] = [],
  ): boolean => {
    const key = prefixKey(segments, index);
    return (
      folderKeys[area].has(key) || (index < source.length - 1 && key === prefixKey(source, index))
    );
  };

  // Folder baru dari pemilih pohon: hanya induk jalur tujuan di area tujuan yang dipakai, entri lain diabaikan
  // seluruhnya (spek §7.2). Folder sasarannya sendiri dibuat oleh pemindahannya, dan gabung atau Nama otomatis hanya
  // mengubah bagian terakhir jalur, jadi induknya tetap. Dibuat lebih dulu agar tujuan mengikuti penulisannya.
  const onDestination = new Set(parentFolders(toPath).map(pathKey));
  const requested = (operation.createFolders ?? [])
    .filter((folder) => folder.area === toArea && onDestination.has(pathKey(folder.path)))
    .sort((a, b) => compareText(a.path, b.path));
  const pickedFolders: string[] = [];
  for (const folder of requested) {
    const cased = applyFolderCasing(folder.path, known[folder.area]);
    const segments = cased.split('/');
    const problem =
      introducedNameProblem(cased, (index) => oldParent(folder.area, segments, index)) ??
      (isReservedFolderPath(cased) ? CL_SETTINGS_FOLDER_MESSAGE : null);
    if (problem !== null) {
      blockers.push(`${folder.path}: ${problem}`);
      continue;
    }
    addCreate(folder.area, cased);
    pickedFolders.push(cased);
  }

  if (toArea === 'computer') {
    // Berkas Router jump yang akan menjadi skrip: harus teks, tanpa karakter tersembunyi (spek §7.10).
    for (const file of target.files) {
      if (file.role !== 'router') continue;
      const line = file.text === null ? null : hiddenCharLine(file.text);
      if (file.kind === 'binary') blockers.push(`${file.path}: area Komputer hanya berisi teks`);
      else if (line !== null) blockers.push(`${file.path}: ${hiddenCharMessage(line)}`);
    }
  }

  const sourcePath = root?.path ?? (target.files[0] as PlanFile).path;
  const sourceArea = root?.area ?? areaOfRole((target.files[0] as PlanFile).role);
  const sourceSegments = sourcePath.split('/');
  const cased = applyFolderCasing(toPath, known[toArea]);
  if (sourceArea === toArea && (toPath === sourcePath || cased === sourcePath)) {
    // Tujuan sama dengan tempat sekarang: hanya folder baru dari pemilih pohon (bila ada).
    const fileKeys = new Set(state.files.map((file) => pathKey(file.path)));
    for (const path of pickedFolders) {
      if ([...parentFolders(path), path].some((item) => fileKeys.has(pathKey(item)))) {
        blockers.push(`${path}: ${PATH_CLASH_MESSAGE}`);
      }
    }
    if (exceedsFolderLimit(state.folders.length, creates.size)) blockers.push(CL_FOLDERS_MESSAGE);
    if (blockers.length > 0) return heldLayout(null, [], 0, blockers);
    return { ...emptyLayout(), folderCreates: [...creates.values()] };
  }

  const sameArea = sourceArea === toArea;
  /** Awalan tempat asal hanya "sudah ada" di area asalnya: di area lain foldernya baru dibuat (spek §5.2). */
  const keptSource = sameArea ? sourceSegments : [];

  /** Bagian jalur folder sasaran (sebanyak `segments`) yang tidak diperkenalkan operasi ini. */
  const rootKept = (segments: readonly string[], index: number): boolean =>
    index === segments.length - 1
      ? (sameArea && baseName(cased) === baseName(sourcePath)) ||
        folderKeys[toArea].has(prefixKey(segments, index))
      : oldParent(toArea, segments, index, keptSource);

  // Folder sasaran: bentrok folder, lalu jalur tiap folder dan berkas di dalamnya.
  let folderClash: ClPlan['preview']['folderClash'] = null;
  const folderMoves: ClPlan['folderMoves'] = [];
  const folderRemovals: string[] = [];
  /** Jalur baru folder yang dipindah (bukan yang melebur ke folder tujuan). */
  const movedFolders: string[] = [];
  let destination: string[] = [];
  /** Bagian folder jalur di dalam folder yang dipindah: di area yang sama hanya folder sasarannya yang bisa baru. */
  const insideKept = (segments: readonly string[], index: number): boolean =>
    index < destination.length
      ? rootKept(destination, index)
      : sameArea || folderKeys[toArea].has(prefixKey(segments, index));
  let items: Item[];
  if (root === null) {
    items = [itemOf(target.files[0] as PlanFile, cased)];
  } else {
    let folder = cased;
    const key = pathKey(cased);
    const exists = folderKeys[toArea].has(key);
    const usedByFile = fileByKey.has(key) || claimed(key);
    if (exists || usedByFile) {
      const canMerge = exists && !usedByFile;
      const renamed = autoRenameClPath(
        cased,
        (candidate) => {
          const other = pathKey(candidate);
          return fileByKey.has(other) || folderKeys[toArea].has(other) || claimed(other);
        },
        true,
      );
      const wanted = operation.onFolderClash;
      const choice = wanted === 'rename' || (wanted === 'merge' && canMerge) ? wanted : null;
      folderClash = {
        path: cased,
        canMerge,
        choice,
        renamedTo: choice === 'rename' ? renamed : null,
      };
      if (choice === null) {
        const segments = cased.split('/');
        const problem = introducedNameProblem(cased, (index) => rootKept(segments, index));
        if (problem !== null) blockers.push(`${toPath}: ${problem}`);
        return heldLayout(folderClash, [], 1, blockers);
      }
      if (choice === 'rename') folder = renamed;
      else {
        folder =
          otherFolders.find((item) => item.area === toArea && pathKey(item.path) === key)?.path ??
          cased;
      }
    }
    destination = folder.split('/');
    const depth = sourceSegments.length;
    const rebase = (path: string): string =>
      applyFolderCasing([folder, ...path.split('/').slice(depth)].join('/'), known[toArea]);
    const targetRows = new Set(
      otherFolders.filter((item) => item.area === toArea).map((item) => pathKey(item.path)),
    );
    // Urut jalur: induk selalu lebih dulu, sehingga penulisannya berlaku bagi turunannya.
    const sources = target.folders.length > 0 ? target.folders : [{ id: '', path: root.path }];
    for (const source of sources) {
      const next = rebase(source.path);
      const nextKey = pathKey(next);
      if (targetRows.has(nextKey) || folderMoves.some((item) => pathKey(item.path) === nextKey)) {
        if (source.id !== '') folderRemovals.push(source.id);
        continue;
      }
      const parent = parentFolders(next).at(-1);
      if (parent !== undefined) addCreate(toArea, parent);
      movedFolders.push(next);
      if (source.id === '') {
        addCreate(toArea, next);
        continue;
      }
      // Baris lama dipakai (id tetap), juga bila folder yang sama baru saja dipilih untuk dibuat.
      creates.delete(`${toArea}/${nextKey}`);
      known[toArea] = [...known[toArea].filter((item) => pathKey(item) !== nextKey), next];
      folderMoves.push({ id: source.id, area: toArea, path: next });
    }
    items = target.files.map((file) => itemOf(file, rebase(file.path)));
  }

  // Bentrok berkas.
  const clashes: Clash[] = [];
  const overwritten: PlanFile[] = [];
  const wantedKeys = new Set(items.map((item) => pathKey(item.to)));
  const assigned = new Set<string>();
  const movedFolderKeys = new Set(movedFolders.map(pathKey));
  const taken = (candidate: string): boolean => {
    const key = pathKey(candidate);
    return (
      fileByKey.has(key) ||
      anyFolder(key) ||
      planned('computer', key) ||
      planned('router', key) ||
      wantedKeys.has(key) ||
      assigned.has(key) ||
      movedFolderKeys.has(key) ||
      claimed(key)
    );
  };
  for (const item of items) {
    const key = pathKey(item.to);
    const occupant = fileByKey.get(key);
    const asFolder = anyFolder(key);
    if (occupant === undefined && !asFolder && !claimed(key)) continue;
    let reason = '';
    if (asFolder) reason = 'Ada folder bernama sama';
    else if (occupant?.role === 'settings') reason = `${SETTINGS_PATH} tidak dapat ditimpa`;
    else if (claimed(key) || occupant === undefined || batch?.protectedIds.has(occupant.id)) {
      reason = CLAIMED_REASON;
    } else if (areaOfRole(occupant.role) !== toArea) {
      reason = `Nama sudah dipakai di area ${AREA_LABEL[areaOfRole(occupant.role)]}`;
    } else if (occupant.kind === 'text' && item.file.kind === 'binary') {
      reason = 'Berkas teks tidak bisa ditimpa biner';
    }
    const canOverwrite = reason === '';
    const wanted = operation.onFileClash?.[item.file.id];
    const choice = wanted === 'rename' || (wanted === 'overwrite' && canOverwrite) ? wanted : null;
    if (wanted === 'overwrite' && !canOverwrite) blockers.push(`${item.to}: ${reason}`);
    const clash: Clash = {
      fileId: item.file.id,
      from: item.file.path,
      to: item.to,
      canOverwrite,
      reason,
      choice,
      renamedTo: null,
    };
    if (choice === 'rename') {
      item.to = autoRenameClPath(item.to, taken, false);
      assigned.add(pathKey(item.to));
      clash.renamedTo = item.to;
    } else if (choice === 'overwrite') {
      // Berkas yang dipindah menempati jalur tujuan apa adanya, agar rujukan dan skrip firmware tetap cocok.
      const replaced = occupant as PlanFile;
      overwritten.push(replaced);
      item.to = replaced.path;
    } else {
      item.pending = true;
    }
    clashes.push(clash);
  }

  const changed = items.filter(
    (item) => item.to !== item.file.path || areaOfRole(item.file.role) !== toArea,
  );
  const removedIds = new Set(overwritten.map((file) => file.id));
  const finalFileKeys = new Set([
    ...otherFiles.filter((file) => !removedIds.has(file.id)).map((file) => pathKey(file.path)),
    ...items.map((item) => pathKey(item.to)),
  ]);
  const underFile = (path: string): boolean =>
    parentFolders(path).some((parent) => finalFileKeys.has(pathKey(parent)));

  for (const path of movedFolders) {
    const segments = path.split('/');
    const problem =
      introducedNameProblem(path, (index) => insideKept(segments, index)) ??
      (isReservedFolderPath(path) ? CL_SETTINGS_FOLDER_MESSAGE : null);
    if (problem !== null) blockers.push(`${path}: ${problem}`);
  }
  for (const path of [...movedFolders, ...pickedFolders]) {
    if (underFile(path) || finalFileKeys.has(pathKey(path))) {
      blockers.push(`${path}: ${PATH_CLASH_MESSAGE}`);
    }
  }

  for (const item of changed) {
    const path = item.to;
    const segments = path.split('/');
    const source = item.file.path.split('/');
    // Akhiran "Nama otomatis" bukan nama baru: yang dinilai nama yang diminta (spek §7.8).
    const sameName = baseName(item.requested) === baseName(item.file.path);
    let problem = introducedNameProblem(path, (index) => {
      const isName = index === segments.length - 1;
      // Isi folder yang dipindah: nama berkasnya tetap.
      if (root !== null) return isName || insideKept(segments, index);
      return isName ? sameName : oldParent(toArea, segments, index, sameArea ? source : []);
    });
    if (problem === null && !item.pending) {
      const isSettingsName = pathKey(path) === pathKey(SETTINGS_PATH);
      const underSettings = path.includes('/') && isReservedFolderPath(path);
      if (isSettingsName || underSettings) problem = CL_SETTINGS_FOLDER_MESSAGE;
      else if (underFile(path)) problem = PATH_CLASH_MESSAGE;
    }
    if (problem !== null) {
      blockers.push(`${path}: ${problem}`);
      continue;
    }
    const rejected = sameName ? '' : clRejectName(baseName(path));
    if (rejected !== '') blockers.push(`${path} ditolak: ${rejected}`);
  }
  for (const item of changed) {
    for (const parent of parentFolders(item.to)) addCreate(toArea, parent);
  }
  if (
    batch === undefined &&
    exceedsFolderLimit(state.folders.length, creates.size - folderRemovals.length)
  ) {
    blockers.push(CL_FOLDERS_MESSAGE);
  }

  const unresolved = clashes.filter((clash) => clash.choice === null).length;
  if (unresolved > 0 || blockers.length > 0) {
    return heldLayout(
      folderClash,
      clashes,
      unresolved,
      blockers,
      items.map((item) => item.requested),
    );
  }

  return {
    ...emptyLayout(),
    folderClash,
    clashes,
    folderRemovals,
    folderMoves,
    folderCreates: [...creates.values()],
    overwritten,
    changes: changed.map((item) => {
      const role: ClFileRole =
        toArea === 'router' ? 'router' : item.file.role === 'router' ? 'script' : item.file.role;
      return { file: item.file, next: { path: item.to, role } };
    }),
    moves: changed.map((item) => ({
      fileId: item.file.id,
      from: item.file.path,
      fromArea: areaOfRole(item.file.role),
      to: item.to,
      toArea,
    })),
  };
}

/** Rencana pindah dari susunan yang tak tertahan: daftar perubahan beserta dampaknya atas keadaan asli. */
function planFromLayouts(
  state: ClPlanState,
  layouts: readonly Layout[],
  oldFolders: readonly { area: ClArea; path: string }[],
): ClPlan {
  const changes = layouts.flatMap((layout) => layout.changes);
  const overwritten = layouts.flatMap((layout) => layout.overwritten);
  const plan = emptyPlan();
  plan.preview.clashes = layouts.flatMap((layout) => layout.clashes);
  plan.folderRemovals = layouts.flatMap((layout) => layout.folderRemovals);
  plan.folderMoves = layouts.flatMap((layout) => layout.folderMoves);
  plan.folderCreates = layouts.flatMap((layout) => layout.folderCreates);
  plan.fileRemovals = overwritten.map((file) => file.id);
  plan.preview.overwritten = overwritten.map((file) => ({
    fileId: file.id,
    path: file.path,
    area: areaOfRole(file.role),
  }));
  plan.fileUpdates = changes.map((change) => ({
    id: change.file.id,
    ...(change.next as { path: string; role: ClFileRole }),
  }));
  plan.preview.moves = layouts.flatMap((layout) => layout.moves);
  addEffects(
    plan,
    state,
    [...changes, ...overwritten.map((file) => ({ file, next: null }))],
    oldFolders,
  );
  return plan;
}

function planMove(state: ClPlanState, target: Target, operation: MoveOperation): ClPlan {
  const layout = layoutMove(state, target, operation);
  const { folderClash, clashes } = layout;
  if (isHeld(layout)) return withheld(folderClash, clashes, layout.unresolved, layout.blockers);
  const plan = planFromLayouts(state, [layout], rootsOf([target]));
  if (plan.preview.blockers.length > 0) {
    return withheld(folderClash, clashes, 0, plan.preview.blockers);
  }
  plan.preview.folderClash = folderClash;
  return plan;
}

/**
 * Menyusun rencana sebuah operasi atas keadaan draf. Sasaran yang tak ada = `NOT_FOUND`. Bila ada penghalang atau bentrok
 * yang belum dipilih, semua daftar perubahan kosong.
 */
export function planClOperation(state: ClPlanState, operation: ClOperation): ClPlan {
  const target = resolveTarget(state, operation.target);
  if (target.files.some((file) => file.role === 'settings')) {
    return withheld(null, [], 0, [SETTINGS_BLOCKER]);
  }
  return operation.type === 'delete'
    ? planDelete(state, [target])
    : planMove(state, target, operation);
}

// --- Massal ------------------------------------------------------------------------------------------------------

type BatchMove = Extract<ClBatchOperation, { type: 'move' }>;

interface Selected {
  key: string;
  ref: ClOperationTarget;
  area: ClArea;
  /** Jalur sasaran dengan penulisan tersimpannya. */
  path: string;
  target: Target;
}

/**
 * Sasaran operasi massal pada keadaan asli, urut jalur: yang kembar dan yang sudah tercakup folder terpilih dibuang.
 * Sasaran yang tak ada = `NOT_FOUND`.
 */
function selectTargets(state: ClPlanState, refs: readonly ClOperationTarget[]): Selected[] {
  const byKey = new Map<string, Selected>();
  for (const ref of refs) {
    const target = resolveTarget(state, ref);
    const place = target.root ?? {
      area: areaOfRole((target.files[0] as PlanFile).role),
      path: (target.files[0] as PlanFile).path,
    };
    const key = operationTargetKey(ref);
    byKey.set(key, { key, ref, area: place.area, path: place.path, target });
  }
  const all = [...byKey.values()];
  const folders = all.filter((item) => item.ref.kind === 'folder');
  return all
    .filter(
      (item) =>
        !folders.some(
          (folder) =>
            folder.area === item.area && isUnder(pathKey(item.path), pathKey(folder.path)),
        ),
    )
    .sort((a, b) => compareText(pathKey(a.path), pathKey(b.path)) || compareText(a.key, b.key));
}

/** Keadaan sesudah satu susunan diterapkan, agar sasaran berikutnya melihatnya. Folder baru ber-id sementara. */
function applyLayout(state: ClPlanState, layout: Layout, nextId: () => string): ClPlanState {
  const removed = new Set(layout.overwritten.map((file) => file.id));
  const changed = new Map(layout.changes.map((change) => [change.file.id, change.next]));
  const gone = new Set(layout.folderRemovals);
  const moved = new Map(layout.folderMoves.map((folder) => [folder.id, folder]));
  return {
    firmwares: state.firmwares,
    files: state.files
      .filter((file) => !removed.has(file.id))
      .map((file) => {
        const next = changed.get(file.id);
        return next ? { ...file, ...next } : file;
      }),
    folders: [
      ...state.folders
        .filter((folder) => !gone.has(folder.id))
        .map((folder) => moved.get(folder.id) ?? folder),
      ...layout.folderCreates.map((folder) => ({ id: nextId(), ...folder })),
    ],
  };
}

function batchPlan(
  plan: ClPlan,
  folderClashes: ClBatchPlan['preview']['folderClashes'] = [],
  skipped: ClBatchPlan['preview']['skipped'] = [],
): ClBatchPlan {
  const { folderClash: _, ...preview } = plan.preview;
  return { ...plan, preview: { ...preview, folderClashes, skipped } };
}

function planBatchMove(
  state: ClPlanState,
  selected: readonly Selected[],
  operation: BatchMove,
): ClBatchPlan {
  const { toArea, toFolder } = operation;
  const toKey = pathKey(toFolder);
  const inPlace = (item: Selected): boolean =>
    item.area === toArea && pathKey(folderPartOf(item.path)) === toKey;
  const skipped = selected.filter(inPlace).map(({ area, path }) => ({ area, path }));
  const moving = selected.filter((item) => !inPlace(item));

  // Diperiksa lebih dulu agar tak ada sasaran lain yang sempat disusun ke dalam folder yang tak akan bisa dipindah.
  const intoItself = moving.filter(
    (item) =>
      item.ref.kind === 'folder' &&
      item.area === toArea &&
      (toKey === pathKey(item.path) || isUnder(toKey, pathKey(item.path))),
  );
  if (intoItself.length > 0) {
    const blockers = intoItself.map((item) => `${item.path}: ${INTO_ITSELF_BLOCKER}`);
    return batchPlan(withheld(null, [], 0, blockers), [], skipped);
  }

  // Yang keluar dari dalam folder tujuan lebih dulu, agar yang masuk ke sana tidak bentrok dengan yang sedang pergi.
  const inside = (item: Selected): boolean =>
    item.area === toArea && (toKey === '' || isUnder(pathKey(item.path), toKey));
  const ordered = [...moving].sort((a, b) => Number(inside(b)) - Number(inside(a)));

  const protectedIds = new Set(
    selected.flatMap((item) => item.target.files.map((file) => file.id)),
  );
  const claimedKeys = new Set<string>();
  const applied: Layout[] = [];
  const roots: Target[] = [];
  const clashes: Clash[] = [];
  const folderClashes: ClBatchPlan['preview']['folderClashes'] = [];
  /** Penghalang per pesan asli, agar penghalang yang sama (mis. folder baru) tidak terulang per sasaran. */
  const blockers = new Map<string, string>();
  let unresolved = 0;
  let draft = state;
  let temporary = 0;
  for (const item of ordered) {
    const name = baseName(item.path);
    const folderChoice = operation.onFolderClash?.[item.key];
    const layout = layoutMove(
      draft,
      item.target,
      {
        type: 'move',
        target: item.ref,
        toArea,
        toPath: toFolder === '' ? name : `${toFolder}/${name}`,
        ...(folderChoice === undefined ? {} : { onFolderClash: folderChoice }),
        ...(operation.onFileClash === undefined ? {} : { onFileClash: operation.onFileClash }),
        ...(operation.createFolders === undefined
          ? {}
          : { createFolders: operation.createFolders }),
      },
      { protectedIds, claimedKeys },
    );
    clashes.push(...layout.clashes);
    if (layout.folderClash !== null) {
      folderClashes.push({ ...layout.folderClash, key: item.key, from: item.path });
    }
    for (const message of layout.blockers) {
      if (blockers.has(message)) continue;
      const own = message.startsWith(`${item.path}:`);
      blockers.set(message, own ? message : `${item.path}: ${message}`);
    }
    unresolved += layout.unresolved;
    if (isHeld(layout)) {
      for (const path of layout.requested) claimedKeys.add(pathKey(path));
      continue;
    }
    applied.push(layout);
    roots.push(item.target);
    draft = applyLayout(draft, layout, () => `tmp:${temporary++}`);
  }

  const held = (messages: readonly string[]): ClBatchPlan =>
    batchPlan(withheld(null, clashes, unresolved, messages), folderClashes, skipped);
  if (unresolved > 0 || blockers.size > 0) return held([...blockers.values()]);
  const plan = planFromLayouts(state, applied, rootsOf(roots));
  if (
    exceedsFolderLimit(state.folders.length, plan.folderCreates.length - plan.folderRemovals.length)
  ) {
    return held([CL_FOLDERS_MESSAGE]);
  }
  if (plan.preview.blockers.length > 0) return held(plan.preview.blockers);
  return batchPlan(plan, folderClashes, skipped);
}

/**
 * Menyusun rencana operasi massal atas keadaan draf (spek 2026-12-05 §5.2). Aturan tiap sasaran sama dengan operasi satu
 * sasaran; dampaknya dihitung sekali atas gabungan perubahan. Satu penghalang atau bentrok menahan seluruhnya.
 */
export function planClBatch(state: ClPlanState, operation: ClBatchOperation): ClBatchPlan {
  const selected = selectTargets(state, operation.targets);
  if (selected.some((item) => item.target.files.some((file) => file.role === 'settings'))) {
    return batchPlan(withheld(null, [], 0, [SETTINGS_BLOCKER]));
  }
  return operation.type === 'delete'
    ? batchPlan(
        planDelete(
          state,
          selected.map((item) => item.target),
        ),
      )
    : planBatchMove(state, selected, operation);
}

// --- Penanda usang -----------------------------------------------------------------------------------------------

const canonicalTarget = (target: ClOperationTarget): string[] =>
  target.kind === 'file' ? ['file', target.id] : ['folder', target.area, target.path];

const canonicalChoices = (choices: Record<string, string> | undefined): [string, string][] =>
  Object.entries(choices ?? {}).sort(([a], [b]) => compareText(a, b));

const canonicalFolders = (folders: readonly { area: ClArea; path: string }[] = []): string[] =>
  folders.map((folder) => JSON.stringify([folder.area, folder.path])).sort();

function canonicalOperation(operation: ClOperation): unknown {
  const target = canonicalTarget(operation.target);
  if (operation.type === 'delete') return ['delete', target];
  return [
    'move',
    target,
    operation.toArea,
    operation.toPath,
    operation.onFolderClash ?? '',
    canonicalChoices(operation.onFileClash),
    canonicalFolders(operation.createFolders),
  ];
}

/** Sasaran dan pilihan diurut, jadi urutan kiriman klien tidak mengubah penanda. */
function canonicalBatch(operation: ClBatchOperation): unknown {
  const targets = operation.targets.map((target) => JSON.stringify(canonicalTarget(target))).sort();
  if (operation.type === 'delete') return ['batch-delete', targets];
  return [
    'batch-move',
    targets,
    operation.toArea,
    operation.toFolder,
    canonicalChoices(operation.onFolderClash),
    canonicalChoices(operation.onFileClash),
    canonicalFolders(operation.createFolders),
  ];
}

/**
 * Penanda pratinjau: sha256 atas keadaan draf (tanpa isi teks; perubahan isi menaikkan `headRev`) dan operasinya,
 * termasuk pilihan bentrok. Penerapan dengan keadaan atau operasi lain menghasilkan penanda lain.
 */
function tokenOf(state: ClPlanState, operation: unknown): Promise<string> {
  const byId = <T extends { id: string }>(list: readonly T[]): T[] =>
    [...list].sort((a, b) => compareText(a.id, b.id));
  return sha256Hex(
    JSON.stringify({
      files: byId(state.files).map((file) => [
        file.id,
        file.path,
        file.role,
        file.kind,
        file.headRev,
      ]),
      folders: byId(state.folders).map((folder) => [folder.id, folder.area, folder.path]),
      firmwares: byId(state.firmwares).map((firmware) => [
        firmware.id,
        firmware.label,
        firmware.scriptPath,
        firmware.updatedAt,
      ]),
      operation,
    }),
  );
}

export const planToken = (state: ClPlanState, operation: ClOperation): Promise<string> =>
  tokenOf(state, canonicalOperation(operation));

export const batchToken = (state: ClPlanState, operation: ClBatchOperation): Promise<string> =>
  tokenOf(state, canonicalBatch(operation));
