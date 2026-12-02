// Pemuat bundel Country Lock aktif untuk inject dan mode Multi (spek bundel §5.3, Ruling 2 dan 3). `BundleSession` membaca
// bundel dari `BundleStore`, memverifikasi ulang isinya (sha256 pengaturan dan skrip yang dirujuk firmware, ukuran berkas
// router) lalu menyimpannya dalam memori per nomor bundel, jadi satu batch tak pernah memegang dua bundel. Bundel `ready`
// (hasil sinkron) hanya dipromosikan menjadi `active` saat `isBusy()` false (tak ada inject/Multi/prepare berjalan).
// Bundel aktif rusak dipulihkan ke `previous`; keduanya rusak = tak ada bundel (`CORRUPT` bila datanya ada, `NO_BUNDLE` bila
// memang kosong). Skrip dibaca sebagai teks UTF-8 tanpa membuang BOM atau mengubah CRLF: sama byte-per-byte dengan yang
// diverifikasi sha256-nya.

import { createHash } from 'node:crypto';
import type { BundleDto } from '@countrylock/bundle-types';
import {
  type ClManifest,
  type ClSettings,
  parseSettingsFile,
  SETTINGS_PATH,
} from '@shared/countrylock-bundle';
import type { BundleStore } from './bundle-store';

export type BundleErrorCode = 'NO_BUNDLE' | 'CORRUPT' | 'SCRIPT_MISSING';

export class BundleError extends Error {
  constructor(
    readonly code: BundleErrorCode,
    message?: string,
  ) {
    super(message ?? BUNDLE_ERROR_MESSAGES[code]);
    this.name = 'BundleError';
  }
}

/** Pesan untuk pengguna per kode galat bundel (dipakai runner inject dan IPC). */
export const BUNDLE_ERROR_MESSAGES: Record<BundleErrorCode, string> = {
  NO_BUNDLE: 'Belum ada bundel Country Lock. Hubungkan ke server untuk menyinkronkan.',
  CORRUPT: 'Bundel Country Lock di komputer ini rusak. Sinkronkan ulang.',
  SCRIPT_MISSING: 'Firmware ini belum punya skrip di bundel aktif.',
};

export interface LoadedBundle {
  number: number;
  manifest: ClManifest;
  settings: ClSettings;
  firmwares: ClManifest['firmwares'];
  /** Isi skrip yang dirujuk firmware; kunci = jalur di manifest. Firmware tanpa skrip tak punya entri. */
  scripts: ReadonlyMap<string, string>;
}

export interface BundleSession {
  /** Bundel aktif (setelah pergantian bila aman), atau melempar `BundleError` (`NO_BUNDLE`/`CORRUPT`). */
  ensure(): LoadedBundle;
  /** Bundel aktif tanpa pergantian dan tanpa menulis apa pun; `null` bila tak ada yang sah. */
  peek(): LoadedBundle | null;
  /** Mempromosikan `ready` bila tak sibuk, memulihkan bila rusak, lalu mengembalikan bundel aktif (atau `null`). */
  refresh(): LoadedBundle | null;
}

const DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * Membaca blob dan memverifikasi ukuran + sha256. Blob yang ADA tetapi gagal diverifikasi dibuang (`removeBlob`, keputusan
 * pemilik 2026-12-03): kalau dibiarkan, `hasBlob` (hanya cek ukuran) di sinkron berikutnya menganggapnya utuh dan tak pernah
 * mengunduh ulang. Blob yang memang tak ada tak perlu dibuang.
 */
function readVerified(store: BundleStore, file: { sha256: string; size: number }): Buffer | null {
  const bytes = store.readBlob(file.sha256);
  if (!bytes) return null;
  if (
    bytes.length === file.size &&
    createHash('sha256').update(bytes).digest('hex') === file.sha256
  ) {
    return bytes;
  }
  store.removeBlob(file.sha256);
  return null;
}

/** Memuat dan memverifikasi satu bundel dari disk; `null` bila ada yang rusak/hilang. */
function loadFromDisk(store: BundleStore, number: number): LoadedBundle | null {
  const manifest = store.readManifest(number);
  if (!manifest) return null;
  try {
    const settingsFile = manifest.files.find(
      (file) => file.role === 'settings' && file.path === SETTINGS_PATH,
    );
    if (!settingsFile) return null;
    const settingsBytes = readVerified(store, settingsFile);
    if (!settingsBytes) return null;
    const parsed = parseSettingsFile(DECODER.decode(settingsBytes));
    if (!parsed.ok) return null;

    for (const file of manifest.files) {
      if (file.role === 'router' && !store.hasBlob(file.sha256, file.size)) {
        // Ukuran salah (blob ada tetapi tak utuh) dibuang agar diunduh ulang; blob yang tak ada: tak berbuat apa-apa.
        store.removeBlob(file.sha256);
        return null;
      }
    }

    const scripts = new Map<string, string>();
    for (const firmware of manifest.firmwares) {
      const path = firmware.scriptPath;
      if (path === null || scripts.has(path)) continue;
      const file = manifest.files.find((entry) => entry.role === 'script' && entry.path === path);
      if (!file) return null;
      const bytes = readVerified(store, file);
      if (!bytes) return null;
      scripts.set(path, DECODER.decode(bytes));
    }
    return {
      number,
      manifest,
      settings: parsed.settings,
      firmwares: manifest.firmwares,
      scripts,
    };
  } catch {
    return null;
  }
}

export function createBundleSession(deps: {
  store: BundleStore;
  isBusy: () => boolean;
}): BundleSession {
  const { store } = deps;
  let held: LoadedBundle | null = null;

  /** Bundel `number` dari cache memori atau disk. */
  function load(number: number): LoadedBundle | null {
    if (held?.number === number) return held;
    return loadFromDisk(store, number);
  }

  function resolveActive(options: { recover: boolean }): LoadedBundle | null {
    const state = store.readState();
    if (state.active !== null) {
      const bundle = load(state.active);
      if (bundle) {
        held = bundle;
        return bundle;
      }
    }
    if (state.previous !== null && state.previous !== state.active) {
      const bundle = load(state.previous);
      if (bundle) {
        if (options.recover) {
          // `etag` dikosongkan: manifest terbaru di server (yang baru saja rusak) harus diambil penuh pada sinkron
          // berikutnya, bukan dijawab 304 lalu hanya memeriksa blob bundel `previous`.
          store.writeState({ ...state, active: state.previous, previous: null, etag: null });
          held = bundle;
        }
        return bundle;
      }
    }
    return null;
  }

  function refresh(): LoadedBundle | null {
    if (!deps.isBusy()) {
      const state = store.readState();
      if (state.ready !== null) {
        const next =
          state.ready === state.active
            ? { ...state, ready: null }
            : { ...state, previous: state.active, active: state.ready, ready: null };
        store.writeState(next);
        held = null;
      }
    }
    return resolveActive({ recover: true });
  }

  return {
    peek: () =>
      held && store.readState().active === held.number ? held : resolveActive({ recover: false }),
    refresh,
    ensure() {
      const bundle = refresh();
      if (bundle) return bundle;
      const state = store.readState();
      if (state.active !== null || state.previous !== null) {
        throw new BundleError('CORRUPT', 'Bundel Country Lock rusak');
      }
      throw new BundleError('NO_BUNDLE', 'Belum ada bundel Country Lock');
    },
  };
}

/** DTO untuk renderer: `settings.router.password` dikosongkan (sandi router tak pernah sampai ke renderer). */
export function toBundleDto(bundle: LoadedBundle): BundleDto {
  return {
    number: bundle.number,
    computerHash: bundle.manifest.computerHash,
    routerHash: bundle.manifest.routerHash,
    settings: { ...bundle.settings, router: { ...bundle.settings.router, password: '' } },
    firmwares: bundle.firmwares,
    routerFileCount: bundle.manifest.files.filter((file) => file.role === 'router').length,
  };
}
