// Merangkai pembaruan otomatis di proses utama (spek desktop 5.5, rencana bagian 4): menyiapkan konfigurasi updater,
// provider kustom ke server QC, dan pengendali berkala. Dipisah dari `index.ts` agar dapat diuji dengan updater palsu.
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReleaseArch } from '@shared/desktop-release';
import { UPDATER_CACHE_DIR } from '../channel';
import { createUpdateProviderOptions } from './app-update-provider';
import {
  type AppUpdater,
  type AppUpdaterDeps,
  type AppUpdaterLike,
  createAppUpdater,
} from './app-updater';

/** Subset `autoUpdater` yang disentuh perakitan ini, di atas yang dipakai pengendali. */
export interface ConfigurableUpdater extends AppUpdaterLike {
  logger: unknown;
  updateConfigPath: string | null;
  setFeedURL(options: unknown): void;
}

export interface StartAppUpdateDeps {
  /** Memuat `autoUpdater` electron-updater (impor dinamis di produksi; palsu di tes). */
  loadUpdater: () => Promise<ConfigurableUpdater>;
  /** Folder untuk `app-update.yml` buatan kita (mis. `<userData>/updater`). */
  configDir: string;
  serverUrl: string;
  publicKeyPem: string;
  installedVersion: string;
  arch: ReleaseArch;
  fetchImpl: typeof fetch;
  dialog: AppUpdaterDeps['dialog'];
  isBusy: () => boolean;
  /** Diteruskan apa adanya ke `AppUpdaterDeps.busyMessage` (K13, perbaikan final putaran whole-branch). */
  busyMessage?: () => string;
  log: (message: string) => void;
  /** `app.baseCachePath` electron-updater (Windows: `%LOCALAPPDATA%`), tempat berkas sementara unduhan. */
  cacheBase?: string;
  onState?: AppUpdaterDeps['onState'];
  installHold?: AppUpdaterDeps['installHold'];
  restartHold?: AppUpdaterDeps['restartHold'];
  markRelaunch?: AppUpdaterDeps['markRelaunch'];
  clearRelaunch?: AppUpdaterDeps['clearRelaunch'];
}

/**
 * Ukuran berkas sementara terbesar di `<cache>/pending` yang berubah sejak `since`. electron-updater menamainya
 * `temp-<installer>` (atau `<n>-temp-<installer>` bila yang lama terkunci). Tak ada berkas = 0.
 */
export function pendingBytes(pendingDir: string, since: number): number {
  let size = 0;
  let newest = -1;
  try {
    for (const name of readdirSync(pendingDir)) {
      if (!name.includes('temp-')) continue;
      const stat = statSync(join(pendingDir, name));
      // Sisa unduhan lama tak dihitung; 2 dtk = ketelitian waktu berkas.
      if (stat.mtimeMs >= since - 2000 && stat.mtimeMs > newest) {
        newest = stat.mtimeMs;
        size = stat.size;
      }
    }
  } catch {
    // Folder belum ada atau berkas baru saja diganti nama.
  }
  return size;
}

export async function startAppUpdate(deps: StartAppUpdateDeps): Promise<AppUpdater> {
  const updater = await deps.loadUpdater();
  // `electron-updater` membaca `updaterCacheDirName` dari app-update.yml saat mengunduh dan gagal bila berkasnya tak
  // ada. Build kita `publish: null` (tak ada berkas bawaan builder), jadi kita menulisnya sendiri dan mengarahkan updater
  // lewat setter publik `updateConfigPath` (dijaga tes kontrak `updater-contract.test.ts`).
  mkdirSync(deps.configDir, { recursive: true });
  const configPath = join(deps.configDir, 'app-update.yml');
  writeFileSync(configPath, `provider: custom\nupdaterCacheDirName: ${UPDATER_CACHE_DIR}\n`);
  updater.updateConfigPath = configPath;
  updater.logger = {
    info: (message: unknown) => deps.log(String(message)),
    warn: (message: unknown) => deps.log(String(message)),
    error: (message: unknown) => deps.log(String(message)),
  };
  let checkFailed = false;
  updater.setFeedURL(
    createUpdateProviderOptions({
      serverUrl: deps.serverUrl,
      publicKeyPem: deps.publicKeyPem,
      installedVersion: deps.installedVersion,
      arch: deps.arch,
      fetchImpl: deps.fetchImpl,
      log: deps.log,
      onChecked: (failed) => {
        checkFailed = failed;
      },
    }),
  );
  const controller = createAppUpdater({
    updater,
    dialog: deps.dialog,
    isBusy: deps.isBusy,
    busyMessage: deps.busyMessage,
    lastCheckFailed: () => checkFailed,
    log: deps.log,
    onState: deps.onState,
    installHold: deps.installHold,
    restartHold: deps.restartHold,
    markRelaunch: deps.markRelaunch,
    clearRelaunch: deps.clearRelaunch,
    downloadedBytes: deps.cacheBase
      ? (since) => pendingBytes(join(deps.cacheBase as string, UPDATER_CACHE_DIR, 'pending'), since)
      : undefined,
    setTimer: (fn, ms) => {
      const handle = setTimeout(fn, ms);
      handle.unref();
      return handle;
    },
    clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
  });
  controller.start();
  return controller;
}
