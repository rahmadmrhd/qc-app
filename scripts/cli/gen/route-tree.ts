// Membangkitkan `web/src/routeTree.gen.ts` TANPA menjalankan Vite/vitest: memakai generator yang sama dengan plugin
// `tanstackRouter` di web/vite.config.ts (@tanstack/router-generator, terpasang sebagai dependensi plugin itu, bukan
// dependensi langsung proyek, jadi dicari lewat jalur plugin). Hasilnya byte-identik dengan keluaran plugin (dibuktikan
// 2026-12-03 pada pohon rute dengan modul contoh) dan selesai dalam beberapa detik, bukan puluhan detik seperti vitest.
//
// Pemakaian: `bun run scripts/cli/gen/route-tree.ts` (dari akar repo). Setelah itu `bun run --cwd web typecheck`.
// Pilihan generator HARUS sama dengan yang di web/vite.config.ts (dijaga gen/route-tree.test.ts).

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ROOT_DIR } from '../lib/project';

/** Pilihan plugin `tanstackRouter(...)` di web/vite.config.ts. */
export const ROUTER_PLUGIN_OPTIONS = { target: 'react', autoCodeSplitting: true } as const;

export const ROUTE_TREE_FILE = 'src/routeTree.gen.ts';

export interface RegenerateResult {
  /** Isi `routeTree.gen.ts` berubah. */
  changed: boolean;
  /** Jalur absolut berkas pohon rute. */
  file: string;
}

interface GeneratorModule {
  Generator: new (options: { config: unknown; root: string }) => { run(): Promise<void> };
  getConfig: (options: Record<string, unknown>, root: string) => unknown;
}

/** Memuat `@tanstack/router-generator` lewat plugin yang menjadi dependensi `web/`. */
function loadGenerator(webDir: string): GeneratorModule {
  const fromWeb = createRequire(join(webDir, 'package.json'));
  let pluginPackage: string;
  try {
    pluginPackage = fromWeb.resolve('@tanstack/router-plugin/package.json');
  } catch {
    throw new Error(
      '@tanstack/router-plugin tidak ditemukan dari web/: jalankan "bun install" dulu di akar repo.',
    );
  }
  return createRequire(pluginPackage)('@tanstack/router-generator') as GeneratorModule;
}

/** Membangkitkan ulang pohon rute `webDir` (folder `web/`). */
export async function regenerateRouteTree(webDir: string): Promise<RegenerateResult> {
  const file = join(webDir, ROUTE_TREE_FILE);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const { Generator, getConfig } = loadGenerator(webDir);
  const config = getConfig({ ...ROUTER_PLUGIN_OPTIONS }, webDir);
  await new Generator({ config, root: webDir }).run();
  const after = existsSync(file) ? readFileSync(file, 'utf8') : '';
  return { changed: before !== after, file };
}

if (import.meta.main) {
  const { changed, file } = await regenerateRouteTree(join(ROOT_DIR, 'web'));
  console.log(
    changed
      ? `routeTree.gen.ts dibangkitkan ulang: ${file} (ikut di-commit)`
      : 'routeTree.gen.ts sudah mutakhir.',
  );
}
