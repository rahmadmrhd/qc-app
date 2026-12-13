export interface DiffSegment {
  text: string;
  changed: boolean;
}

/** Batas sel tabel LCS pada bagian tengah; di atasnya seluruh bagian tengah ditandai berubah. */
export const WORD_DIFF_MAX_CELLS = 40_000;

/** Satuan perbandingan: kata (huruf, angka, `_`) utuh, dan tiap karakter lain sendiri-sendiri. */
const TOKEN_PATTERN = /[\p{L}\p{N}_]+|[^\p{L}\p{N}_]/gu;

/** Token mana pada `a` dan `b` yang tidak termasuk urutan bersama terpanjang (LCS). */
function changedFlags(a: readonly string[], b: readonly string[]): [boolean[], boolean[]] {
  const left = new Array<boolean>(a.length).fill(true);
  const right = new Array<boolean>(b.length).fill(true);
  if (a.length * b.length > WORD_DIFF_MAX_CELLS) return [left, right];
  const width = b.length + 1;
  // length[i * width + j] = panjang LCS dari a mulai i dan b mulai j.
  const length = new Uint32Array((a.length + 1) * width);
  const at = (i: number, j: number) => length[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      length[i * width + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      left[i++] = false;
      right[j++] = false;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return [left, right];
}

/**
 * Menggeser tiap rentetan berubah ke kanan selama hasilnya setara, sehingga sisipan jalur terbaca sebagai `m/`, bukan
 * `/m`.
 */
function slideRight(tokens: readonly string[], flags: boolean[]): void {
  let start = 0;
  while (start < tokens.length) {
    if (!flags[start]) {
      start++;
      continue;
    }
    let end = start;
    while (flags[end]) end++;
    while (end < tokens.length && !flags[end] && tokens[start] === tokens[end]) {
      flags[start++] = false;
      flags[end++] = true;
      while (flags[end]) end++;
    }
    start = end;
  }
}

function segmentsOf(tokens: readonly string[], flags: readonly boolean[]): DiffSegment[] {
  const segments: { parts: string[]; changed: boolean }[] = [];
  tokens.forEach((token, index) => {
    const changed = flags[index] === true;
    const last = segments.at(-1);
    if (last?.changed === changed) last.parts.push(token);
    else segments.push({ parts: [token], changed });
  });
  return segments.map(({ parts, changed }) => ({ text: parts.join(''), changed }));
}

/** Membandingkan dua baris per kata (spek 2026-12-05 §5.4) untuk menyorot hanya bagian yang berubah. */
export function diffWords(
  before: string,
  after: string,
): { before: DiffSegment[]; after: DiffSegment[] } {
  const a: string[] = before.match(TOKEN_PATTERN) ?? [];
  const b: string[] = after.match(TOKEN_PATTERN) ?? [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++;
  }
  const [midA, midB] = changedFlags(a.slice(head, a.length - tail), b.slice(head, b.length - tail));
  const flagsOf = (tokens: readonly string[], middle: boolean[]): boolean[] => {
    const flags = new Array<boolean>(tokens.length).fill(false);
    middle.forEach((changed, index) => {
      flags[head + index] = changed;
    });
    slideRight(tokens, flags);
    return flags;
  };
  return {
    before: segmentsOf(a, flagsOf(a, midA)),
    after: segmentsOf(b, flagsOf(b, midB)),
  };
}
