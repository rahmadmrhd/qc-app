import type { EditorState, Text } from '@codemirror/state';

/** Karakter sebelum `#` yang menjadikannya awal komentar; `#` di tengah kata (mis. `${#x}`) bukan komentar. */
const COMMENT_LEAD = /[\s;]/;

interface Range {
  from: number;
  to: number;
}

/**
 * Rentang lipat tiap baris (nomor baris -> rentang) dalam satu kali telusur. Kurung di dalam string dan komentar
 * diabaikan; kutip tunggal hanya dianggap string bila pasangannya ada di baris yang sama.
 */
function foldsOf(doc: Text): ReadonlyMap<number, Range> {
  const folds = new Map<number, Range>();
  const open: { pos: number; line: number }[] = [];
  let quote = '';
  let number = 0;
  let lineStart = 0;
  for (const text of doc.iterLines()) {
    number += 1;
    for (let index = 0; index < text.length; index += 1) {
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
      else if (char === '{') open.push({ pos: lineStart + index, line: number });
      else if (char === '}') {
        const start = open.pop();
        // Hanya pembuka terluar sebuah baris yang melipat baris itu.
        if (start && start.line < number && open.at(-1)?.line !== start.line) {
          folds.set(start.line, { from: start.pos + 1, to: lineStart + index });
        }
      }
    }
    lineStart += text.length + 1;
  }
  return folds;
}

// `foldGutter` bertanya per baris terlihat: satu versi dokumen cukup ditelusuri sekali.
const cache = new WeakMap<Text, ReadonlyMap<number, Range>>();

/**
 * Rentang lipat blok `{ ... }` untuk skrip shell dan RouterOS, yang penyorotnya tak membawa informasi lipat: dari
 * sesudah kurung pembuka terluar yang belum tertutup di baris ini sampai sebelum penutupnya.
 */
export function braceFold(state: EditorState, lineStart: number, _lineEnd: number): Range | null {
  const { doc } = state;
  let folds = cache.get(doc);
  if (folds === undefined) {
    folds = foldsOf(doc);
    cache.set(doc, folds);
  }
  return folds.get(doc.lineAt(lineStart).number) ?? null;
}
