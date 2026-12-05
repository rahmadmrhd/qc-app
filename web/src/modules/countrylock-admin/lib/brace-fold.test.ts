import { EditorState } from '@codemirror/state';
import { describe, expect, test } from 'vitest';
import { braceFold, routerOsBraceFold } from './brace-fold';

/** Isi yang akan dilipat bila lipatan diminta pada baris `number`; `null` = baris itu tak dapat dilipat. */
function foldedAt(doc: string, number = 1, fold = braceFold): string | null {
  const state = EditorState.create({ doc });
  const line = state.doc.line(number);
  const range = fold(state, line.from, line.to);
  return range === null ? null : state.sliceDoc(range.from, range.to);
}

describe('braceFold', () => {
  test('melipat isi antara kurung kurawal pembuka dan penutupnya', () => {
    expect(foldedAt(':if (x) do={\n  :put 1\n}')).toBe('\n  :put 1\n');
  });

  test('kurung di dalam string dan komentar diabaikan', () => {
    expect(foldedAt(':put "{"\n}')).toBeNull();
    expect(foldedAt('# {\n}')).toBeNull();
    expect(foldedAt('a={ :put "}" # }\n}')).toBe(' :put "}" # }\n');
    expect(foldedAt("f() {\n  echo '}'\n}")).toBe("\n  echo '}'\n");
    expect(foldedAt('a={\n  :put "x\\"}"\n}')).toBe('\n  :put "x\\"}"\n');
  });

  test('tanda # di tengah kata bukan komentar; kutip tunggal tanpa pasangan bukan string', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: contoh skrip shell, bukan templat
    expect(foldedAt('echo ${#x}; f() {\n}')).toBe('\n');
    expect(foldedAt("comment=it's {\n}")).toBe('\n');
  });

  test('pasangan sebaris dan kurung tanpa penutup tidak dilipat', () => {
    expect(foldedAt('ssid={nama}\nbaris')).toBeNull();
    expect(foldedAt('a={\nb')).toBeNull();
  });

  test('beberapa pembuka di satu baris: dilipat sampai penutup yang terluar', () => {
    expect(foldedAt('a={ b={\n x\n }\n}')).toBe(' b={\n x\n }\n');
  });

  test('ribuan kurung tak tertutup: dokumen cukup ditelusuri sekali, bukan sekali per baris', () => {
    const state = EditorState.create({ doc: 'a={\n'.repeat(6000) });
    const found: unknown[] = [];
    const start = performance.now();
    for (let number = 1; number <= state.doc.lines; number += 1) {
      const line = state.doc.line(number);
      found.push(braceFold(state, line.from, line.to));
    }
    const spent = performance.now() - start;
    expect(found.filter((range) => range !== null)).toHaveLength(0);
    expect(spent).toBeLessThan(1000);
  });

  test('RouterOS: kutip yang tak ditutup hanya mengenai barisnya sendiri', () => {
    const typo = ':put "abc\n:if (x) do={\n y\n}';
    expect(foldedAt(typo, 2, routerOsBraceFold)).toBe('\n y\n');
    // Shell memang mengenal string lintas baris: kurung sesudahnya masih di dalam string.
    expect(foldedAt(typo, 2)).toBeNull();
  });

  test('RouterOS: string yang disambung dengan garis miring terbalik tetap string', () => {
    const joined = 'a={ :put "x\\\n}"\n}';
    expect(foldedAt(joined, 1, routerOsBraceFold)).toBe(' :put "x\\\n}"\n');
  });

  test('penutup di awal baris tidak mengacaukan pembuka sesudahnya', () => {
    expect(foldedAt('a={\n} else={\n y\n}', 2)).toBe('\n y\n');
  });
});
