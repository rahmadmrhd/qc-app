import type { EditorState } from '@codemirror/state';

/** Karakter sebelum `#` yang menjadikannya awal komentar; `#` di tengah kata (mis. `${#x}`) bukan komentar. */
const COMMENT_LEAD = /[\s;]/;

/**
 * Rentang lipat blok `{ ... }` untuk skrip shell dan RouterOS, yang penyorotnya tak membawa informasi lipat: dari
 * sesudah kurung pembuka terluar yang belum tertutup di baris ini sampai sebelum penutupnya. Kurung di dalam string
 * dan komentar diabaikan; kutip tunggal hanya dianggap string bila pasangannya ada di baris yang sama.
 */
export function braceFold(
  state: EditorState,
  lineStart: number,
  lineEnd: number,
): { from: number; to: number } | null {
  const { doc } = state;
  const open: number[] = [];
  let quote = '';
  const first = doc.lineAt(lineStart).number;
  for (let number = first; number <= doc.lines; number += 1) {
    const line = doc.line(number);
    const { text } = line;
    const start = number === first ? lineStart - line.from : 0;
    for (let index = start; index < text.length; index += 1) {
      const char = text[index] as string;
      if (char === '\\' && quote !== "'") {
        index += 1;
        continue;
      }
      if (quote !== '') {
        if (char === quote) quote = '';
        continue;
      }
      if (char === '#' && (index === 0 || COMMENT_LEAD.test(text[index - 1] as string))) break;
      if (char === '"' || (char === "'" && text.includes("'", index + 1))) quote = char;
      else if (char === '{') open.push(line.from + index);
      else if (char === '}') {
        const from = open.pop();
        if (from !== undefined && open.length === 0 && line.from > lineEnd) {
          return { from: from + 1, to: line.from + index };
        }
      }
    }
    if (number === first && open.length === 0) return null;
  }
  return null;
}
