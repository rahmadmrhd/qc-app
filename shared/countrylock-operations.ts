// Kontrak murni operasi berkas Country Lock: pindah, ganti nama, dan hapus (spek
// `docs/superpowers/specs/2026-12-04-country-lock-profil-folder-design.md` §7). Murni seperti `countrylock-bundle.ts`.

import { type ClArea, type ClRouterChange, TEMP_REF_PATTERN } from './countrylock-bundle';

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
      const name = raw.replace(/\.+$/, '');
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

export interface ApplyClOperationResult {
  /** Berkas yang jalur atau areanya berubah. */
  moved: number;
  /** Berkas yang ditandai terhapus, termasuk yang ditimpa. */
  removed: number;
  /** Berkas yang mendapat revisi baru: skrip yang rujukannya diubah, dan teks Router jump yang BOM-nya dibuang. */
  rewritten: number;
}
