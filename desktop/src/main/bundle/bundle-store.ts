// Penyimpanan lokal bundel Country Lock, beralamat-isi (spek bundel §5.3, Ruling 1): `blobs/<sha256>` (berkas utuh; dedup
// antarversi dan nama Windows tak pernah berasal dari jalur manifest), `blobs/<sha256>.part` (unduhan sedang berjalan),
// `manifests/<nomor>.json`, dan `state.json`. Semua tulis atomik (berkas sementara lalu rename). Jalur SELALU dibangun dari
// nomor bulat atau sha256 yang lolos pola (tak pernah dari input mentah), jadi tak ada jalur yang keluar dari folder ini.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { ClManifest } from '@shared/countrylock-bundle';
import { parseClManifest } from '@shared/countrylock-manifest';

export interface BundleState {
  /** Nomor bundel yang dipakai. */
  active: number | null;
  /** Bundel sebelum `active`, cadangan pemulihan. */
  previous: number | null;
  /** Bundel yang sudah terunduh utuh dan menunggu dipakai. */
  ready: number | null;
  /** ETag manifest terakhir yang diterima server (tanpa kutip). */
  etag: string | null;
  syncedAt: string | null;
}

/**
 * Operasi berkas penyimpanan gagal: berkas yang ada (atau tak dapat dipastikan) tak terbaca, mis. `EBUSY`, `EPERM`, `EIO`
 * (bukan "tidak ada"), atau `writeState`/`removeBlob` gagal, mis. `ENOSPC`. Bukan bukti isi bundel rusak (keputusan
 * pemilik 2026-12-03): pemanggil tak boleh menghapus, menurunkan, atau jatuh ke bundel lain karenanya. Pesan aslinya tak
 * diteruskan (memuat jalur lokal). Namanya dari kasus baca; ia juga mencakup dua operasi tulis itu.
 */
export class BundleReadError extends Error {
  constructor() {
    super('Berkas bundel tidak dapat dibaca atau disimpan');
    this.name = 'BundleReadError';
  }
}

/**
 * Semua metode baca melempar `BundleReadError` untuk galat berkas selain `ENOENT`; `writeState` dan `removeBlob` (dipakai
 * saat bundel dimuat) melemparnya untuk galat tulis apa pun.
 */
export interface BundleStore {
  readState(): BundleState;
  writeState(state: BundleState): void;
  /** Manifest tersimpan yang lolos `parseClManifest` dan bernomor sama; selain itu `null`. */
  readManifest(number: number): ClManifest | null;
  writeManifest(manifest: ClManifest): void;
  /** Blob utuh dengan ukuran persis `size`? */
  hasBlob(sha256: string, size: number): boolean;
  readBlob(sha256: string): Buffer | null;
  /** Ukuran `.part` yang sedang berjalan (0 bila tak ada). */
  partSize(sha256: string): number;
  /** Jalur `.part` untuk ditulis pemanggil (folder dibuat); melempar bila sha256 tak sah. */
  partPath(sha256: string): string;
  /** Memindahkan `.part` menjadi blob bila ukurannya persis `size`; selain itu melempar dan `.part` tetap. */
  commitPart(sha256: string, size: number): void;
  removePart(sha256: string): void;
  /** Membuang blob utuh (mis. gagal verifikasi saat dimuat) agar sinkron berikutnya mengunduh ulang; tak sah/tak ada = diam. */
  removeBlob(sha256: string): void;
  /** Membuang manifest di luar `keepNumbers`, blob yang tak dirujuk manifest tersisa, `.part` yatim, dan sisa `.tmp`. */
  prune(keepNumbers: number[]): void;
}

const SHA256 = /^[0-9a-f]{64}$/;
const STATE_FILE = 'state.json';
const MANIFESTS_DIR = 'manifests';
const BLOBS_DIR = 'blobs';
const EMPTY_STATE: BundleState = {
  active: null,
  previous: null,
  ready: null,
  etag: null,
  syncedAt: null,
};

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const numberOrNull = (value: unknown): boolean => value === null || isNumber(value);
const stringOrNull = (value: unknown): boolean => value === null || typeof value === 'string';

/** Menjalankan satu operasi baca; `null` hanya bila berkasnya memang tidak ada. */
function readOrAbsent<T>(operation: () => T): T | null {
  try {
    return operation();
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return null;
    throw new BundleReadError();
  }
}

/** Menjalankan satu operasi tulis; galatnya digolongkan sebagai galat berkas penyimpanan. */
function writeOrFail(operation: () => void): void {
  try {
    operation();
  } catch {
    throw new BundleReadError();
  }
}

/** `JSON.parse` yang mengembalikan `undefined` untuk teks yang bukan JSON (isi rusak, bukan galat baca). */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function writeAtomic(path: string, data: string | Uint8Array): void {
  const temp = `${path}.tmp`;
  writeFileSync(temp, data);
  renameSync(temp, path);
}

export function createBundleStore(dir: string): BundleStore {
  const statePath = join(dir, STATE_FILE);
  const manifestsDir = join(dir, MANIFESTS_DIR);
  const blobsDir = join(dir, BLOBS_DIR);

  const manifestFile = (number: number): string | null =>
    isNumber(number) ? join(manifestsDir, `${number}.json`) : null;
  const blobFile = (sha256: string): string | null =>
    SHA256.test(sha256) ? join(blobsDir, sha256) : null;

  function sizeOf(path: string | null): number | null {
    if (!path) return null;
    const info = readOrAbsent(() => statSync(path));
    return info?.isFile() ? info.size : null;
  }

  function readManifest(number: number): ClManifest | null {
    const path = manifestFile(number);
    if (!path) return null;
    const text = readOrAbsent(() => readFileSync(path, 'utf8'));
    if (text === null) return null;
    const parsed = parseClManifest(text);
    return parsed.ok && parsed.manifest.number === number ? parsed.manifest : null;
  }

  return {
    readState() {
      const text = readOrAbsent(() => readFileSync(statePath, 'utf8'));
      if (text === null) return { ...EMPTY_STATE };
      const raw = parseJson(text) as Record<string, unknown> | null | undefined;
      if (
        typeof raw !== 'object' ||
        raw === null ||
        Array.isArray(raw) ||
        !numberOrNull(raw.active) ||
        !numberOrNull(raw.previous) ||
        !numberOrNull(raw.ready) ||
        !stringOrNull(raw.etag) ||
        !stringOrNull(raw.syncedAt)
      ) {
        return { ...EMPTY_STATE };
      }
      return {
        active: raw.active as number | null,
        previous: raw.previous as number | null,
        ready: raw.ready as number | null,
        etag: raw.etag as string | null,
        syncedAt: raw.syncedAt as string | null,
      };
    },
    writeState(state) {
      const text = JSON.stringify({
        active: state.active,
        previous: state.previous,
        ready: state.ready,
        etag: state.etag,
        syncedAt: state.syncedAt,
      });
      writeOrFail(() => {
        mkdirSync(dir, { recursive: true });
        writeAtomic(statePath, text);
      });
    },
    readManifest,
    writeManifest(manifest) {
      const path = manifestFile(manifest.number);
      if (!path) throw new Error('Nomor bundel tidak sah');
      mkdirSync(manifestsDir, { recursive: true });
      writeAtomic(path, JSON.stringify(manifest));
    },
    hasBlob(sha256, size) {
      return sizeOf(blobFile(sha256)) === size;
    },
    readBlob(sha256) {
      const path = blobFile(sha256);
      if (!path) return null;
      return readOrAbsent(() => readFileSync(path));
    },
    partSize(sha256) {
      const path = blobFile(sha256);
      return sizeOf(path ? `${path}.part` : null) ?? 0;
    },
    partPath(sha256) {
      const path = blobFile(sha256);
      if (!path) throw new Error('sha256 berkas bundel tidak sah');
      mkdirSync(blobsDir, { recursive: true });
      return `${path}.part`;
    },
    commitPart(sha256, size) {
      const path = blobFile(sha256);
      if (!path) throw new Error('sha256 berkas bundel tidak sah');
      const part = `${path}.part`;
      if (sizeOf(part) !== size) throw new Error('Ukuran unduhan tidak cocok');
      renameSync(part, path);
    },
    removePart(sha256) {
      const path = blobFile(sha256);
      if (!path) return;
      rmSync(`${path}.part`, { force: true });
    },
    removeBlob(sha256) {
      const path = blobFile(sha256);
      if (!path) return;
      writeOrFail(() => rmSync(path, { force: true }));
    },
    prune(keepNumbers) {
      const keep = new Set(keepNumbers.filter(isNumber));
      const keptShas = new Set<string>();
      if (existsSync(manifestsDir)) {
        for (const name of readdirSync(manifestsDir)) {
          const match = /^(\d+)\.json$/.exec(name);
          const number = match ? Number(match[1]) : Number.NaN;
          if (keep.has(number) && String(number) === match?.[1]) {
            for (const file of readManifest(number)?.files ?? []) keptShas.add(file.sha256);
            continue;
          }
          rmSync(join(manifestsDir, name), { force: true });
        }
      }
      if (existsSync(blobsDir)) {
        for (const name of readdirSync(blobsDir)) {
          if (keptShas.has(name)) continue;
          // blob tak dirujuk, `.part` yatim (juga `.part` milik sha yang dijaga: bundel itu sudah utuh), dan sisa `.tmp`
          rmSync(join(blobsDir, name), { force: true });
        }
      }
    },
  };
}
