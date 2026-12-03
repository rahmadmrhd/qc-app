import { test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { expectNoViolations, findLines, type GuardHint } from './guard-hints';
import { stripComments } from './strip-comments';

// Aturan project (CLAUDE.md, "Aturan frontend"; keputusan pemilik 2026-11-11): jangan pernah memakai elemen
// `<select>` HTML bawaan. Pilihan memakai `Select`/`MultiSelect` (`web/src/components/select.tsx`) atau
// `LinkField`/`LinkMultiField` (field relasi); semuanya lewat inti `web/src/components/combobox.tsx`.

const ROOT = join(import.meta.dir, '..');
const SCAN_DIR = 'web/src';
const IGNORED_DIRS = new Set(['node_modules', 'dist']);

const FORBIDDEN: Array<{ name: string; pattern: RegExp }> = [
  { name: '<select>', pattern: /<select[\s>]/ },
  { name: '<option>', pattern: /<option[\s>]/ },
  { name: '<optgroup>', pattern: /<optgroup[\s>]/ },
  { name: 'NativeSelect', pattern: /\bNativeSelect\b/ },
  { name: 'ui/select (Radix Select)', pattern: /components\/ui\/select(?![A-Za-z0-9_-])/ },
];

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, found);
    else if (path.endsWith('.tsx') || path.endsWith('.ts')) found.push(path);
  }
  return found;
}

const HINT: GuardHint = {
  summary: 'Elemen <select> bawaan (atau NativeSelect/ui/select) dilarang di web/src',
  fix: [
    'enum atau daftar tetap (status, urutan, mode): pakai Select/MultiSelect dari web/src/components/select.tsx',
    'field yang merujuk record model lain (merk, BU, lokasi, role, dst.): pakai LinkField/LinkMultiField dari web/src/components/link-field.tsx',
    'jangan membuat pembungkus <select> baru; tes memilih opsi lewat pickSelect/pickLink (web/src/test/link-field.ts), bukan userEvent.selectOptions',
  ],
  id: 'native-select',
};

test('tak ada <select>/<option>/<optgroup> bawaan, NativeSelect, atau ui/select di web/src', () => {
  const violations: string[] = [];
  for (const file of walk(join(ROOT, SCAN_DIR))) {
    const source = stripComments(readFileSync(file, 'utf8'));
    for (const { name, pattern } of FORBIDDEN) {
      const [first] = findLines(source, pattern);
      if (first)
        violations.push(`${relative(ROOT, file).split(sep).join('/')}:${first.line}: ${name}`);
    }
  }
  expectNoViolations(violations, HINT);
});

test('komponen pengganti tersedia', () => {
  const missing = ['select.tsx', 'combobox.tsx', 'link-field.tsx']
    .filter((file) => !existsSync(join(ROOT, 'web/src/components', file)))
    .map((file) => `web/src/components/${file} hilang`);
  expectNoViolations(missing, {
    summary: 'Komponen pengganti <select> tidak ada',
    fix: 'pulihkan berkasnya (select.tsx, combobox.tsx, link-field.tsx di web/src/components); penjaga ini mengandalkan ketiganya sebagai pengganti <select>',
    id: 'native-select',
  });
});
