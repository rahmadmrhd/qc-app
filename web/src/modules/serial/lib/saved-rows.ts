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

// Baris yang kirimannya belum dijawab. Halaman draft lain menguncinya: diubah lalu disimpan dengan `clientId` yang sama,
// server menganggapnya kiriman ulang dan isi barunya hilang. Di memori saja: muat ulang memakai `sentKey`.
let sending: ReadonlySet<string> = new Set();
const sendingListeners = new Set<() => void>();

export const sendingRows = () => sending;

function publishSending(next: ReadonlySet<string>): void {
  sending = next;
  for (const listener of sendingListeners) listener();
}

export function subscribeSending(listener: () => void): () => void {
  sendingListeners.add(listener);
  return () => sendingListeners.delete(listener);
}

/** Dipanggil sebelum kirim; fungsi kembaliannya wajib dipanggil di `finally`. */
export function markSending(ids: readonly string[]): () => void {
  const mine = new Set(ids);
  publishSending(new Set([...sending, ...mine]));
  return () => publishSending(new Set([...sending].filter((id) => !mine.has(id))));
}

export const resetSendingForTests = () => publishSending(new Set());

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
