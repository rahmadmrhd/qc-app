import type { SentAnswer } from './draft';

// Jawaban server yang mungkin belum diketahui salinan draft lain: halaman yang sudah ditinggalkan, halaman kedua, atau
// rekaman tersimpan. Diterapkan lewat `settleRow`. Hidup selama tab terbuka. Tanpa impor runtime (dipakai setup tes).
const answers = new Map<string, SentAnswer>();
const listeners = new Set<() => void>();

export const answerFor = (clientId: string) => answers.get(clientId);

export function recordAnswers(
  sent: readonly SentAnswer['sent'][],
  failed?: SentAnswer['failed'],
): void {
  for (const row of sent) answers.set(row.clientId, { sent: row, ...(failed ? { failed } : {}) });
}

export function announceAnswers(): void {
  for (const listener of listeners) listener();
}

/** Halaman draft yang sedang terbuka diberi tahu, termasuk yang baru dibuka sesudah jawabannya tiba. */
export function onAnswers(listener: () => void): () => void {
  listeners.add(listener);
  if (answers.size > 0) listener();
  return () => listeners.delete(listener);
}

/**
 * Lupakan jawaban: baris dikirim ulang, atau berkas `.qcsn` membawa `clientId` lama. Tanpa `ids` = semua.
 */
export function forgetAnswers(ids?: Iterable<string>): void {
  if (!ids) {
    answers.clear();
    return;
  }
  for (const id of ids) answers.delete(id);
}
