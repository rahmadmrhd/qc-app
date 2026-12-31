// Status bar Country Lock menempel di dasar layar (z-30): elemen lain yang menempel di dasar wajib menghitung
// `--status-bar-h`, kalau tidak tombolnya tertutup.
import { expect, test } from 'vitest';

const sources = import.meta.glob<string>(['../../**/*.tsx', '!../../**/*.test.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

/**
 * Di dalam popup, lembar modal, atau status bar itu sendiri: tidak bersaing dengan status bar. Saran Tipe ponsel
 * (z-50) sengaja menutupi status bar selagi mengetik.
 */
const EXEMPT = [
  'combobox.tsx',
  'ui/sheet.tsx',
  'file-drop-zone.tsx',
  'country-lock-status-view.tsx',
  'item-suggest-list.tsx',
];

test('setiap elemen fixed/sticky di dasar layar menghitung tinggi status bar', () => {
  const missing = Object.entries(sources)
    .filter(([file]) => !EXEMPT.some((name) => file.endsWith(name)))
    .flatMap(([file, source]) =>
      source
        .split('\n')
        .filter((line) => !/^\s*(\*|\/\/)/.test(line))
        .filter((line) => /(?<![\w-])(fixed|sticky)(?![\w-])/.test(line))
        .filter((line) => /(?<![\w:-])bottom-(\d|\[)/.test(line))
        .filter((line) => !line.includes('--status-bar-h'))
        .map((line) => `${file}: ${line.trim().slice(0, 60)}`),
    );
  expect(missing).toEqual([]);
});
