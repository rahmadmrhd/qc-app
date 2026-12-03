// Boleh tidaknya sebuah Tipe di-inject paralel (Multi-Device), dibaca proses utama dari katalog tersimpannya sendiri:
// renderer tidak dipercaya untuk hal ini.

import type { CatalogStore } from './catalog-store';

/** Batch yang akan dimulai: Merk (id), firmware terpilih, dan firmware yang ada di bundel aktif. */
export interface ParallelBatch {
  brandId: string;
  firmwareCode: string;
  firmwares: ReadonlyArray<{ brandId: string; code: string }>;
}

/**
 * `true` hanya bila Tipe `itemId` ada di katalog, dicentang "Boleh inject paralel", DAN cocok dengan batch: Merk Tipe sama
 * dengan Merk batch, dan bila Tipe punya firmware yang ada di bundel aktif, firmware batch sama dengannya (firmware di luar
 * bundel atau kosong berarti dipilih manual, jadi tak membatasi). Selain itu, juga bila tak ditemukan, `false`: renderer tak
 * dapat meminjam centang paralel Tipe lain.
 */
export function isParallelTipe(
  store: Pick<CatalogStore, 'read'>,
  itemId: string,
  batch: ParallelBatch,
): boolean {
  const item = store.read()?.catalog.items.find((entry) => entry.id === itemId);
  if (item?.parallelInject !== true) return false;
  if (item.brandId !== batch.brandId) return false;
  const code = item.firmware ?? '';
  const inBundle =
    code !== '' &&
    batch.firmwares.some(
      (firmware) => firmware.brandId === batch.brandId && firmware.code === code,
    );
  return !inBundle || code === batch.firmwareCode;
}
