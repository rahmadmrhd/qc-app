import { describe, expect, test } from 'bun:test';
import { rewriteTempRefs } from './countrylock-operations';

describe('rewriteTempRefs', () => {
  test('hanya rujukan yang persis cocok yang diganti', () => {
    const moves = new Map([['a.npk', 'MIKROTIK/a.npk']]);
    const input =
      '/file print file=/temp/a.npk\n:put "/temp/a.npk.bak" /disk/temp/a.npk /temp/A.npk\n# unggah /temp/a.npk.';
    const out = rewriteTempRefs(input, moves);
    expect(out.text).toBe(
      '/file print file=/temp/MIKROTIK/a.npk\n:put "/temp/a.npk.bak" /disk/temp/a.npk /temp/A.npk\n# unggah /temp/MIKROTIK/a.npk.',
    );
    expect(out.lines.map((l) => l.line)).toEqual([1, 3]);
    expect(out.lines[1]).toEqual({
      line: 3,
      before: '# unggah /temp/a.npk.',
      after: '# unggah /temp/MIKROTIK/a.npk.',
    });
  });

  test('dua berkas bertukar rujukan sekaligus tidak saling menimpa', () => {
    const out = rewriteTempRefs(
      '/temp/a /temp/b',
      new Map([
        ['a', 'b'],
        ['b', 'c'],
      ]),
    );
    expect(out.text).toBe('/temp/b /temp/c');
    expect(out.lines).toHaveLength(1);
  });

  test('akhir baris CRLF dipertahankan dan tidak ikut di baris pratinjau', () => {
    const out = rewriteTempRefs('a\r\n/temp/x.npk\r\nb\r\n', new Map([['x.npk', 'y.npk']]));
    expect(out.text).toBe('a\r\n/temp/y.npk\r\nb\r\n');
    expect(out.lines).toEqual([{ line: 2, before: '/temp/x.npk', after: '/temp/y.npk' }]);
  });

  test('jalur yang disusun lewat variabel dan awalan folder tidak diubah', () => {
    const input = '"/temp/MIKROTIK/$f" /temp/MIKROTIK /temp/MIKROTIK/{ipTarget}';
    const out = rewriteTempRefs(input, new Map([['MIKROTIK/a.npk', 'MT/a.npk']]));
    expect(out).toEqual({ text: input, lines: [] });
  });

  test('tanpa perpindahan teksnya utuh', () => {
    expect(rewriteTempRefs('/temp/a', new Map())).toEqual({ text: '/temp/a', lines: [] });
  });
});

describe('rewriteTempRefs: deretan titik yang panjang', () => {
  test('tidak membuat penulisan ulang macet dan titik di akhir tetap utuh', () => {
    const dots = '.'.repeat(80_000);
    const start = performance.now();
    const out = rewriteTempRefs(`/temp/a${dots}b /temp/lama...`, new Map([['lama', 'baru']]));
    expect(performance.now() - start).toBeLessThan(1000);
    expect(out.text).toBe(`/temp/a${dots}b /temp/baru...`);
  });
});
