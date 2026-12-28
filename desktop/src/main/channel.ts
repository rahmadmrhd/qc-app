// Dua kanal desktop: rilis dan beta (spek 2026-12-29-desktop-beta-design.md). `__QC_CHANNEL__` disuntik saat build
// (`scripts/build.ts --beta`); tanpa itu = rilis.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_SERVER_URL } from './settings';

declare const __QC_CHANNEL__: string | undefined;

export const IS_BETA = typeof __QC_CHANNEL__ === 'string' && __QC_CHANNEL__ === 'beta';

/** Sama dengan `appId` di electron-builder(.beta).yml: menentukan nama dan ikon taskbar serta notifikasi. */
export const APP_ID = IS_BETA ? 'RHDev.QC-beta' : 'RHDev.QC';
export const APP_TITLE = IS_BETA ? 'QC App Beta' : 'QC App (Desktop)';
/** Skema tautan milik kanal ini: web production membuka `qc://`, web staging `qc-beta://`. */
export const DEEP_LINK = IS_BETA ? 'qc-beta' : 'qc';

/** Cache unduhan updater: kanal berbagi cache = saling menghapus installer yang menunggu. */
export const UPDATER_CACHE_DIR = IS_BETA ? 'qc-app-beta-updater' : 'qc-app-updater';

export const BETA_SERVERS = {
  staging: 'https://qc-dev.rhd.my.id',
  production: DEFAULT_SERVER_URL,
} as const;
export type BetaServer = keyof typeof BETA_SERVERS;

/** Pilihan server beta yang tersimpan; tak ada atau rusak = staging (production harus dipilih sengaja). */
export function readBetaServer(file: string): BetaServer {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as { server?: unknown };
    return value.server === 'production' ? 'production' : 'staging';
  } catch {
    return 'staging';
  }
}

export function writeBetaServer(file: string, server: BetaServer): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ server })}\n`, 'utf8');
}
