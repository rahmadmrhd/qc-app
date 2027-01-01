import type { StagingRow } from './draft';

// Penanda baris draft yang sudah tersimpan di server. Halaman yang sudah ditinggalkan atau halaman kedua yang masih
// memegang salinan lama tidak boleh menulisnya kembali. Hidup selama tab terbuka.
const savedRows = new Map<string, StagingRow>();
const listeners = new Set<(sent: StagingRow[]) => void>();

export const unsaved = <T>(rows: readonly T[]) =>
  rows.filter((row) => !savedRows.has((row as { clientId: string }).clientId));

export function markRowsSaved(sent: readonly StagingRow[]): void {
  for (const row of sent) savedRows.set(row.clientId, row);
}

export function announceSavedRows(sent: readonly StagingRow[]): void {
  for (const listener of listeners) listener([...sent]);
}

/** Halaman draft yang sedang terbuka diberi tahu, termasuk yang baru dibuka sesudah jawabannya tiba. */
export function onRowsSaved(listener: (sent: StagingRow[]) => void): () => void {
  listeners.add(listener);
  if (savedRows.size > 0) listener([...savedRows.values()]);
  return () => listeners.delete(listener);
}

/** Berkas `.qcsn` membawa `clientId` lama: baris yang diimpor lagi harus tetap tersimpan. Tanpa `ids` = semua. */
export function forgetSavedRows(ids?: Iterable<string>): void {
  if (!ids) {
    savedRows.clear();
    return;
  }
  for (const id of ids) savedRows.delete(id);
}
