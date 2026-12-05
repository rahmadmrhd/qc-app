import type { EditorState, Text } from '@codemirror/state';

/** Karakter sebelum `#` yang menjadikannya awal komentar; `#` di tengah kata (mis. `${#x}`) bukan komentar. */
const COMMENT_LEAD = /[\s;]/;

interface Range {
  from: number;
  to: number;
}

/**
 * Rentang lipat tiap baris (nomor baris -> rentang) dalam satu kali telusur. Kurung di dalam string dan komentar
 * diabaikan; kutip tunggal hanya dianggap string bila pasangannya ada di baris yang sama. `multiline` = string berkutip
 * ganda boleh melewati akhir baris; tanpa itu hanya bila barisnya disambung dengan `\`.
 */
function foldsOf(doc: Text, multiline: boolean): ReadonlyMap<number, Range> {
  const folds = new Map<number, Range>();
  const open: { pos: number; line: number }[] = [];
  let quote = '';
  let number = 0;
  let lineStart = 0;
  for (const text of doc.iterLines()) {
    number += 1;
    let continued = false;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index] as string;
      if (char === '\\' && quote !== "'") {
        continued = index === text.length - 1;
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
    // Kutip yang lupa ditutup tidak boleh menghilangkan lipatan semua baris di bawahnya.
    if (!multiline && !continued) quote = '';
    lineStart += text.length + 1;
  }
  return folds;
}

function folder(multiline: boolean) {
  // `foldGutter` bertanya per baris terlihat: satu versi dokumen cukup ditelusuri sekali.
  const cache = new WeakMap<Text, ReadonlyMap<number, Range>>();
  return (state: EditorState, lineStart: number, _lineEnd: number): Range | null => {
    const { doc } = state;
    let folds = cache.get(doc);
    if (folds === undefined) {
      folds = foldsOf(doc, multiline);
      cache.set(doc, folds);
    }
    return folds.get(doc.lineAt(lineStart).number) ?? null;
  };
}

/**
 * Rentang lipat blok `{ ... }` skrip shell, yang penyorotnya tak membawa informasi lipat: dari sesudah kurung pembuka
 * terluar yang belum tertutup di baris ini sampai sebelum penutupnya.
 */
export const braceFold = folder(true);

/** Sama untuk skrip RouterOS, yang string-nya berakhir di ujung baris kecuali barisnya disambung. */
export const routerOsBraceFold = folder(false);
