// Kontrak murni operasi berkas Country Lock: pindah, ganti nama, dan hapus (spek
// `docs/superpowers/specs/2026-12-04-country-lock-profil-folder-design.md` §7). Murni seperti `countrylock-bundle.ts`.

import {
  CL_FILES_MAX,
  CL_FOLDERS_MAX,
  type ClArea,
  type ClRouterChange,
  pathKey,
  TEMP_REF_PATTERN,
  trimTrailingDots,
} from './countrylock-bundle';

/** Satu baris skrip yang berubah (nomor baris mulai 1; tanpa akhir baris). */
export interface ClRewriteLine {
  line: number;
  before: string;
  after: string;
}

/**
 * Mengganti rujukan `/temp/<jalur lama>` menurut `moves` (jalur lama -> jalur baru). Rujukan dikenali sama persis dengan
 * `extractTempRefs` (titik di akhir dipertahankan) dan harus cocok seluruh jalurnya, peka huruf besar/kecil. Satu kali
 * jalan, jadi rujukan berantai (`a` -> `b`, `b` -> `c`) tidak saling menimpa. Akhir baris (LF/CRLF) tidak berubah.
 */
export function rewriteTempRefs(
  text: string,
  moves: ReadonlyMap<string, string>,
): { text: string; lines: ClRewriteLine[] } {
  const lines: ClRewriteLine[] = [];
  const result = text.split('\n').map((before, index) => {
    const after = before.replace(TEMP_REF_PATTERN, (match, raw: string) => {
      const name = trimTrailingDots(raw);
      const target = moves.get(name);
      return target === undefined ? match : `/temp/${target}${raw.slice(name.length)}`;
    });
    if (after !== before) {
      lines.push({
        line: index + 1,
        before: before.replace(/\r$/, ''),
        after: after.replace(/\r$/, ''),
      });
    }
    return after;
  });
  return { text: result.join('\n'), lines };
}

export type ClOperationTarget =
  | { kind: 'file'; id: string }
  | { kind: 'folder'; area: ClArea; path: string };

export type ClFileClashChoice = 'overwrite' | 'rename';

export type ClOperation =
  | {
      type: 'move'; // rename = pindah
      target: ClOperationTarget;
      toArea: ClArea;
      toPath: string;
      onFolderClash?: 'merge' | 'rename';
      /** Kunci = id berkas yang dipindah. */
      onFileClash?: Record<string, ClFileClashChoice>;
      /** Folder baru dari pemilih pohon. Hanya induk `toPath` di `toArea` yang ikut dibuat; yang lain diabaikan. */
      createFolders?: { area: ClArea; path: string }[];
    }
  | { type: 'delete'; target: ClOperationTarget };

export interface ClOperationPreviewDto {
  /** Penanda keadaan dan operasi; wajib dikirim kembali saat menerapkan. */
  token: string;
  moves: { fileId: string; from: string; fromArea: ClArea; to: string; toArea: ClArea }[];
  removed: { fileId: string; path: string; area: ClArea }[];
  folderClash: {
    path: string;
    canMerge: boolean;
    choice: 'merge' | 'rename' | null;
    renamedTo: string | null;
  } | null;
  clashes: {
    fileId: string;
    from: string;
    to: string;
    canOverwrite: boolean;
    /** Alasan Timpa dilarang; kosong bila `canOverwrite`. */
    reason: string;
    choice: ClFileClashChoice | null;
    renamedTo: string | null;
  }[];
  overwritten: { fileId: string; path: string; area: ClArea }[];
  /** Bentrok yang belum dipilih; selama > 0 daftar perubahan kosong dan penerapan ditolak. */
  unresolved: number;
  scripts: { path: string; lines: ClRewriteLine[] }[];
  firmwares: { id: string; label: string; from: string; to: string | null }[];
  routerWork: ClRouterChange[];
  warnings: string[];
  blockers: string[];
}

export interface ApplyClOperationInput {
  operation: ClOperation;
  /** `token` dari pratinjau operasi yang sama. */
  token: string;
}

// --- Operasi massal (spek `2026-12-05-country-lock-berkas-ui-design.md` §5.2) ----------------------------------------

/** Paling banyak sasaran dalam satu operasi massal: semua berkas dan semua folder tersimpan. */
export const CL_BATCH_TARGETS_MAX = CL_FILES_MAX + CL_FOLDERS_MAX;

/** Kunci sebuah sasaran: `file:<id>` atau `folder:<area>:<kunci jalur>`. */
export function operationTargetKey(target: ClOperationTarget): string {
  return target.kind === 'file'
    ? `file:${target.id}`
    : `folder:${target.area}:${pathKey(target.path)}`;
}

export type ClBatchOperation =
  | {
      type: 'move';
      targets: ClOperationTarget[];
      toArea: ClArea;
      /** Folder tujuan; '' = `/`. Nama tiap sasaran tidak berubah. */
      toFolder: string;
      /** Kunci = `operationTargetKey` folder yang dipindah. */
      onFolderClash?: Record<string, 'merge' | 'rename'>;
      /** Kunci = id berkas yang dipindah. */
      onFileClash?: Record<string, ClFileClashChoice>;
      createFolders?: { area: ClArea; path: string }[];
    }
  | { type: 'delete'; targets: ClOperationTarget[] };

export interface ClBatchPreviewDto extends Omit<ClOperationPreviewDto, 'folderClash'> {
  folderClashes: (NonNullable<ClOperationPreviewDto['folderClash']> & {
    /** `operationTargetKey` folder yang dipindah. */
    key: string;
    from: string;
  })[];
  /** Sasaran yang sudah berada di folder tujuan, jadi tidak dipindah. */
  skipped: { area: ClArea; path: string }[];
}

export interface ApplyClBatchInput {
  operation: ClBatchOperation;
  /** `token` dari pratinjau operasi yang sama. */
  token: string;
}

export interface ApplyClOperationResult {
  /** Berkas yang jalur atau areanya berubah. */
  moved: number;
  /** Berkas yang ditandai terhapus, termasuk yang ditimpa. */
  removed: number;
  /** Berkas yang mendapat revisi baru: skrip yang rujukannya diubah, dan teks Router jump yang BOM-nya dibuang. */
  rewritten: number;
}
