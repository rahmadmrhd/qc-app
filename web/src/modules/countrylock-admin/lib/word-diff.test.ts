import { describe, expect, test } from 'vitest';
import { diffWords } from './word-diff';

const changed = (segments: { text: string; changed: boolean }[]) =>
  segments.filter((segment) => segment.changed).map((segment) => segment.text);

describe('diffWords', () => {
  test('hanya bagian yang disisipkan yang ditandai', () => {
    const diff = diffWords('/temp/ac.npk', '/temp/MIKROTIK/ac.npk');
    expect(diff.after).toEqual([
      { text: '/temp/', changed: false },
      { text: 'MIKROTIK/', changed: true },
      { text: 'ac.npk', changed: false },
    ]);
    expect(diff.before).toEqual([{ text: '/temp/ac.npk', changed: false }]);
  });

  test('beberapa perubahan dalam satu baris ditandai masing-masing', () => {
    const diff = diffWords('a=/temp/x b=/temp/y', 'a=/temp/m/x b=/temp/m/y');
    expect(changed(diff.after)).toEqual(['m/', 'm/']);
    expect(changed(diff.before)).toEqual([]);
  });

  test('satuannya kata utuh dan tiap tanda baca', () => {
    const diff = diffWords('get /temp/os/boot.cfg', 'get /temp/os/boot2.cfg');
    expect(changed(diff.before)).toEqual(['boot']);
    expect(changed(diff.after)).toEqual(['boot2']);
  });

  test('baris sama, kosong, dan huruf non-ASCII', () => {
    expect(diffWords('', '')).toEqual({ before: [], after: [] });
    expect(diffWords('sama', 'sama').after).toEqual([{ text: 'sama', changed: false }]);
    expect(changed(diffWords('nama=café', 'nama=cafés').after)).toEqual(['cafés']);
  });

  test('baris sangat panjang: bagian tengah ditandai sekaligus tanpa membeku', () => {
    const before = `AWAL ${'a;'.repeat(50_000)} AKHIR`;
    const after = `AWAL ${'b;'.repeat(50_000)} AKHIR`;
    const started = performance.now();
    const diff = diffWords(before, after);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(changed(diff.before)).toHaveLength(1);
    expect(changed(diff.after)).toHaveLength(1);
    expect(diff.after.map((segment) => segment.text).join('')).toBe(after);
    expect(diff.before.map((segment) => segment.text).join('')).toBe(before);
  });
});
