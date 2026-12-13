// Letak berkas dan struktur proyek yang diketahui CLI.
import { join } from 'node:path';
import { ROOT_DIR } from '../../paths';
import type { Fs } from './types';

export { ROOT_DIR };

export const PATHS = {
  serverEnv: 'server/.env',
  serverEnvExample: 'server/.env.example',
  serverEnvTest: 'server/.env.test',
  serverEnvTestExample: 'server/.env.test.example',
  migrationsDir: 'server/migrations',
  webModulesDir: 'web/src/modules',
  serverModulesDir: 'server/src/modules',
  nodeModulesDir: 'node_modules',
  serverNodeModulesDir: 'server/node_modules',
  serverDist: 'server/dist',
} as const;

/** Folder fragmen changelog: `server/changelog.d` atau `desktop/changelog.d`. */
export function changelogDir(component: string): string {
  return `${component}/changelog.d`;
}

export interface ModuleList {
  /** Nama folder di `web/src/modules`. */
  web: string[];
  /** Nama folder di `server/src/modules`. */
  server: string[];
  /** Gabungan tanpa duplikat, urut abjad. */
  all: string[];
}

/** Daftar modul yang ada (folder langsung di bawah `modules/` web dan server). */
export function listModules(fs: Fs, root: string): ModuleList {
  const dirs = (rel: string) =>
    fs
      .readDir(join(root, rel))
      .filter((entry) => entry.isDir)
      .map((entry) => entry.name)
      .sort();
  const web = dirs(PATHS.webModulesDir);
  const server = dirs(PATHS.serverModulesDir);
  return { web, server, all: [...new Set([...web, ...server])].sort() };
}
