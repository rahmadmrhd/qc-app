// Boleh tidaknya sebuah Tipe di-inject paralel (Multi-Device), dibaca proses utama dari katalog tersimpannya sendiri:
// renderer tidak dipercaya untuk hal ini.

import type { CatalogStore } from './catalog-store';

/** `true` hanya bila Tipe `itemId` ada di katalog dan dicentang "Boleh inject paralel"; selain itu (juga tak ditemukan) `false`. */
export function isParallelTipe(store: Pick<CatalogStore, 'read'>, itemId: string): boolean {
  return store.read()?.catalog.items.find((item) => item.id === itemId)?.parallelInject === true;
}
