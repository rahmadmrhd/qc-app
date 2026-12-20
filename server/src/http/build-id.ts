import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BUILD_ID_FILE, isBuildId } from '@shared/build-id';

const cache = new Map<string, string | null>();

/** Id build web di `<staticDir>/build-id.txt` (dibaca sekali per folder); tak ada atau tak sah = null (header tak dikirim). */
export function readBuildId(staticDir: string | undefined): string | null {
  if (staticDir === undefined) return null;
  const root = resolve(staticDir);
  const hit = cache.get(root);
  if (hit !== undefined) return hit;
  let id: string | null = null;
  try {
    const text = readFileSync(join(root, BUILD_ID_FILE), 'utf8').trim();
    id = isBuildId(text) ? text : null;
  } catch {
    id = null;
  }
  cache.set(root, id);
  return id;
}

export function resetBuildIdCacheForTests(): void {
  cache.clear();
}
