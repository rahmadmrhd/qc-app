/**
 * Kemajuan unduhan service worker baru. Workbox menulis entri pra-cache satu per satu ke Cache Storage selama
 * pemasangan, jadi halaman dapat menghitungnya sendiri tanpa pesan dari service worker.
 */

const ENTRY = /\{url:"([^"]+)",revision:(?:null|"([^"]+)")\}/g;

/** Kunci cache Workbox untuk setiap entri pra-cache di `sw.js` (entri berevisi memakai query `__WB_REVISION__`). */
export function precacheKeys(source: string, base: string): string[] {
  return [...source.matchAll(ENTRY)].map(([, path, revision]) => {
    const url = new URL(path as string, base);
    if (revision) url.searchParams.set('__WB_REVISION__', revision);
    return url.href;
  });
}

/** Daftar kunci pra-cache milik service worker di `scriptUrl`; kosong bila tidak terbaca. */
export async function loadPrecacheKeys(win: Window, scriptUrl: string): Promise<string[]> {
  try {
    const response = await win.fetch(scriptUrl, { cache: 'no-store' });
    return response.ok ? precacheKeys(await response.text(), scriptUrl) : [];
  } catch {
    return [];
  }
}

/** Jumlah `keys` yang sudah tersimpan; undefined bila Cache Storage tidak dapat dibaca. */
export async function countCached(win: Window, keys: string[]): Promise<number | undefined> {
  try {
    const cached = new Set<string>();
    for (const name of await win.caches.keys()) {
      if (!name.startsWith('workbox-precache')) continue;
      const cache = await win.caches.open(name);
      for (const request of await cache.keys()) cached.add(request.url);
    }
    return keys.filter((key) => cached.has(key)).length;
  } catch {
    return undefined;
  }
}
