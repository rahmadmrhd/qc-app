// Pemuat bundel Country Lock aktif untuk inject dan mode Multi (spek bundel §5.3, Ruling 2 dan 3). `BundleSession` membaca
// bundel dari `BundleStore`, memverifikasi ulang isinya (sha256 pengaturan dan skrip yang dirujuk firmware, ukuran berkas
// router) lalu menyimpannya dalam memori per nomor bundel, jadi satu batch tak pernah memegang dua bundel. Bundel `ready`
// (hasil sinkron) hanya dipromosikan menjadi `active` saat `isBusy()` false. Yang datang selama inject atau batch Multi
// menunggu pengguna menekan Terapkan (`apply`) atau aplikasi dibuka kembali (tandanya hanya di memori; keputusan pemilik
// 2026-12-23), kecuali bundel aktif tak dapat dimuat.
// Bundel aktif rusak dipulihkan ke `previous`; keduanya rusak = tak ada bundel (`CORRUPT` bila datanya ada, `NO_BUNDLE` bila
// memang kosong). Setiap promosi, pemulihan, atau temuan rusak diumumkan lewat `onChange` agar renderer tak memakai
// bundel lama diam-diam. Berkas yang tak terbaca, atau yang tak dapat ditulis/dibuang saat memuat (`BundleReadError`),
// BUKAN rusak: tak ada bundel untuk percobaan itu (`DISK`), tanpa jatuh ke bundel lain dan tanpa mengubah state (keputusan
// pemilik 2026-12-03).
// Skrip dibaca sebagai teks UTF-8 tanpa membuang BOM atau mengubah CRLF: sama byte-per-byte dengan yang
// diverifikasi sha256-nya.

import { createHash } from 'node:crypto';
import type { BundleDto } from '@countrylock/bundle-types';
import {
  type ClManifest,
  type ClSettings,
  parseSettingsFile,
  pathKey,
  SETTINGS_PATH,
} from '@shared/countrylock-bundle';
import { BundleReadError, type BundleStore } from './bundle-store';

export type BundleErrorCode = 'NO_BUNDLE' | 'CORRUPT' | 'SCRIPT_MISSING' | 'DISK';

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
  DISK: 'Berkas bundel di komputer ini tidak dapat dibaca atau disimpan. Periksa ruang disk dan pastikan berkasnya tidak dikunci program lain.',
};

export interface LoadedBundle {
  number: number;
  manifest: ClManifest;
  settings: ClSettings;
  firmwares: ClManifest['firmwares'];
  /** Isi skrip yang dirujuk firmware; kunci = jalur di manifest. Firmware tanpa skrip tak punya entri. */
  scripts: ReadonlyMap<string, string>;
}

export interface BundleSessionChange {
  corrupt: boolean;
  unreadable?: boolean;
}

export interface BundleSession {
  /** Bundel aktif (setelah pergantian bila aman), atau melempar `BundleError` (`NO_BUNDLE`/`CORRUPT`/`DISK`). */
  ensure(): LoadedBundle;
  /** Bundel aktif tanpa pergantian dan tanpa mengubah state; `null` bila tak ada yang sah atau berkasnya bermasalah. */
  peek(): LoadedBundle | null;
  /**
   * Mempromosikan `ready` bila tak sibuk, memulihkan bila rusak, lalu mengembalikan bundel aktif (atau `null`, juga bila
   * berkasnya tak dapat dibaca atau disimpan).
   */
  refresh(): LoadedBundle | null;
  /** Menandai bundel `ready` yang datang selama inject atau batch: sesudahnya hanya `apply` yang memakainya. */
  holdReady(): void;
  /** Pengguna menekan Terapkan: seperti `refresh`, tetapi bundel yang ditandai `holdReady` ikut dipakai. */
  apply(): LoadedBundle | null;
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

/**
 * Hasil membaca isi bundel: `corrupt` = blob hilang atau gagal diverifikasi (mengunduh ulang dapat memperbaikinya),
 * `invalid` = isinya tak dapat dipakai (mis. `settings.json` ditolak pengurai).
 */
export type BundleContents =
  | { ok: true; bundle: LoadedBundle }
  | { ok: false; reason: 'corrupt' | 'invalid' };

const CORRUPT_CONTENTS: BundleContents = { ok: false, reason: 'corrupt' };
const INVALID_CONTENTS: BundleContents = { ok: false, reason: 'invalid' };

/**
 * Membaca dan memverifikasi isi bundel `manifest` dari blob di disk. Dipakai pemuat sesi DAN tahap verifikasi sinkron,
 * sehingga sinkron tak pernah menandai siap bundel yang tak dapat dimuat. Jalur `settings.json` dan skrip dicocokkan lewat
 * `pathKey`, sama dengan pengurai manifest dan server; kunci peta `scripts` tetap jalur yang dirujuk firmware.
 */
export function readBundleContents(store: BundleStore, manifest: ClManifest): BundleContents {
  try {
    const settingsFile = manifest.files.find(
      (file) => file.role === 'settings' && pathKey(file.path) === pathKey(SETTINGS_PATH),
    );
    if (!settingsFile) return INVALID_CONTENTS;
    const settingsBytes = readVerified(store, settingsFile);
    if (!settingsBytes) return CORRUPT_CONTENTS;
    const parsed = parseSettingsFile(DECODER.decode(settingsBytes));
    if (!parsed.ok) return INVALID_CONTENTS;

    for (const file of manifest.files) {
      if (file.role === 'router' && !store.hasBlob(file.sha256, file.size)) {
        // Ukuran salah (blob ada tetapi tak utuh) dibuang agar diunduh ulang; blob yang tak ada: tak berbuat apa-apa.
        store.removeBlob(file.sha256);
        return CORRUPT_CONTENTS;
      }
    }

    const scripts = new Map<string, string>();
    for (const firmware of manifest.firmwares) {
      const path = firmware.scriptPath;
      if (path === null || scripts.has(path)) continue;
      const file = manifest.files.find(
        (entry) => entry.role === 'script' && pathKey(entry.path) === pathKey(path),
      );
      if (!file) return INVALID_CONTENTS;
      const bytes = readVerified(store, file);
      if (!bytes) return CORRUPT_CONTENTS;
      scripts.set(path, DECODER.decode(bytes));
    }
    return {
      ok: true,
      bundle: {
        number: manifest.number,
        manifest,
        settings: parsed.settings,
        firmwares: manifest.firmwares,
        scripts,
      },
    };
  } catch (error) {
    // Berkas tak terbaca atau tak dapat dibuang bukan bukti isinya salah: diteruskan ke pemanggil.
    if (error instanceof BundleReadError) throw error;
    // Teks bukan UTF-8 yang sah (atau galat tak terduga): isinya tak dapat dipakai.
    return INVALID_CONTENTS;
  }
}

/** Memuat dan memverifikasi satu bundel dari disk; `null` bila ada yang rusak/hilang. */
function loadFromDisk(store: BundleStore, number: number): LoadedBundle | null {
  const manifest = store.readManifest(number);
  if (!manifest) return null;
  const contents = readBundleContents(store, manifest);
  return contents.ok ? contents.bundle : null;
}

export function createBundleSession(deps: {
  store: BundleStore;
  isBusy: () => boolean;
  /** Inject tunggal atau batch Multi berjalan (bagian dari `isBusy`, tanpa penerapan router). */
  isInjecting?: () => boolean;
  /**
   * Dipanggil sesudah `refresh`/`ensure` bila bundel di disk berganti (promosi, pemulihan), ditemukan rusak atau
   * berkasnya bermasalah, atau pulih darinya. `corrupt` = ada datanya tetapi tak satu pun dapat dimuat; `unreadable` =
   * berkas tak dapat dibaca atau disimpan (`corrupt` saat itu selalu salah: tak ada yang terbukti rusak).
   */
  onChange?: (change: BundleSessionChange) => void;
}): BundleSession {
  const { store } = deps;
  let held: LoadedBundle | null = null;
  let heldReady: number | null = null;
  let wasCorrupt = false;
  let wasUnreadable = false;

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

  function notify(change: BundleSessionChange): void {
    try {
      deps.onChange?.(change);
    } catch {
      // Pendengar (mis. jendela yang baru ditutup) tak boleh menggagalkan pemuatan bundel.
    }
  }

  function announce(corrupt: boolean): void {
    wasCorrupt = corrupt;
    wasUnreadable = false;
    notify({ corrupt });
  }

  interface Resolved {
    bundle: LoadedBundle | null;
    /** Ada data bundel tetapi tak satu pun dapat dimuat. */
    corrupt: boolean;
  }

  function switchAndResolve(): Resolved {
    const before = JSON.stringify(store.readState());
    if (!deps.isBusy()) {
      const state = store.readState();
      const waits =
        state.ready === heldReady && state.active !== null && load(state.active) !== null;
      if (state.ready !== null && !waits) {
        // Dibaca SEBELUM state diubah: bila tak terbaca, promosi tidak dicatat (dan bundel lama tak dipakai).
        const incoming = state.ready === state.active ? null : load(state.ready);
        const next =
          state.ready === state.active
            ? { ...state, ready: null }
            : { ...state, previous: state.active, active: state.ready, ready: null };
        store.writeState(next);
        held = incoming;
      }
    }
    const bundle = resolveActive({ recover: true });
    const after = store.readState();
    const corrupt = bundle === null && (after.active !== null || after.previous !== null);
    if (corrupt || corrupt !== wasCorrupt || wasUnreadable || JSON.stringify(after) !== before) {
      announce(corrupt);
    }
    return { bundle, corrupt };
  }

  /** `unreadable` = ada berkas yang tak dapat dibaca atau disimpan; percobaan berikutnya memuat ulang dari awal. */
  function attempt(): Resolved & { unreadable: boolean } {
    try {
      return { ...switchAndResolve(), unreadable: false };
    } catch (error) {
      if (!(error instanceof BundleReadError)) throw error;
      wasUnreadable = true;
      notify({ corrupt: false, unreadable: true });
      return { bundle: null, corrupt: false, unreadable: true };
    }
  }

  /** Dipanggil tiap status sinkron memuat `ready`: yang terlihat selama inject ditandai menunggu pengguna. */
  function holdReady(): void {
    if (!deps.isInjecting?.()) return;
    try {
      heldReady = store.readState().ready ?? heldReady;
    } catch (error) {
      if (!(error instanceof BundleReadError)) throw error;
    }
  }

  return {
    holdReady,
    apply() {
      if (!deps.isBusy()) heldReady = null;
      return attempt().bundle;
    },
    peek() {
      try {
        return held && store.readState().active === held.number
          ? held
          : resolveActive({ recover: false });
      } catch (error) {
        if (error instanceof BundleReadError) return null;
        throw error;
      }
    },
    refresh: () => attempt().bundle,
    ensure() {
      const { bundle, corrupt, unreadable } = attempt();
      if (bundle) return bundle;
      if (unreadable) throw new BundleError('DISK');
      throw new BundleError(corrupt ? 'CORRUPT' : 'NO_BUNDLE');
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
