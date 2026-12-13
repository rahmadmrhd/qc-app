// Navigasi kandidat rotasi interface (G2, fase 6 potongan): geser ◀/▶ dengan wraparound. Dipakai baris Interface
// (`single-device-form.tsx`) dan butir palet perintah "Interface: sebelumnya"/"berikutnya" (Task 7 Step 19) --
// satu definisi agar logika indeksnya tak diduplikasi di dua tempat.

/**
 * `activePort` tak ada di `candidates` (null, atau belum/sudah tak lagi jadi kandidat) diperlakukan sebagai
 * "belum ada posisi": ◀ dan ▶ SAMA-SAMA jatuh ke kandidat pertama (lebih dapat ditebak daripada ◀ melompat ke
 * kandidat terakhir padahal belum pernah ke mana pun).
 */
export function shiftCandidate(
  candidates: readonly string[],
  activePort: string | null,
  direction: 'prev' | 'next',
): string | null {
  if (candidates.length === 0) return null;
  const current = activePort !== null ? candidates.indexOf(activePort) : -1;
  if (current === -1) return candidates[0] ?? null;
  const index =
    direction === 'next'
      ? (current + 1) % candidates.length
      : (current - 1 + candidates.length) % candidates.length;
  return candidates[index] ?? null;
}
