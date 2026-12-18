import { WIDE_VIEWPORT_QUERY } from '@/lib/layout';

/**
 * Apakah dialog/lembar yang baru terbuka sebaiknya memfokus KONTAINERNYA (bukan elemen pertama)? Benar di ponsel
 * (< 768 px) dan perangkat sentuh murni, supaya papan ketik layar tidak muncul sendiri. Di desktop fokus bawaan Radix
 * (elemen pertama yang dapat difokus, atau `autoFocus` React) dipertahankan agar keyboard dan pembaca layar tetap
 * mendarat di kontrol pertama (review PR 217-221).
 */
export function shouldFocusContainerOnOpen(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  const narrow = !window.matchMedia(WIDE_VIEWPORT_QUERY).matches;
  const touchOnly =
    typeof navigator !== 'undefined' &&
    navigator.maxTouchPoints > 0 &&
    window.matchMedia('(pointer: coarse)').matches;
  return narrow || touchOnly;
}
