import { test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expectNoViolations, findLines, type GuardHint } from './guard-hints';
import { stripComments } from './strip-comments';

// Aturan project (CLAUDE.md, "Aturan frontend"; keputusan pemilik 2026-11-20): jangan membuat `<input type="file">`
// baru. Lampiran berkas memakai `FileDialog` (`web/src/components/file-dialog/`); pemilih berkasnya satu-satunya
// pembuat input berkas (`FilePicker`). Pengecualian: impor `.qcsn` pada Serial Number (`import-export-bar.tsx`).
// Editor Markdown tidak boleh punya input berkas (gambar lewat `FileDialog`/drop/tempel).

const ROOT = join(import.meta.dir, '..');
const SCAN_DIR = 'web/src';
const IGNORED_DIRS = new Set(['node_modules', 'dist']);

/** Berkas yang boleh memuat input berkas (jalur relatif dari akar repo, pemisah `/`). */
const ALLOWED = new Set([
  'web/src/components/file-dialog/file-picker.tsx',
  'web/src/modules/serial/components/import-export-bar.tsx',
]);

/** `type="file"` (JSX), `type: 'file'` (objek/atribut), atau `.type = 'file'`. */
const FILE_INPUT = /type\s*[=:]\s*(["'`])file\1/;

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, found);
    else if (/\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path)) found.push(path);
  }
  return found;
}

const HINT: GuardHint = {
  summary: 'Input berkas baru (<input type="file">) dilarang di web/src',
  fix: [
    'lampiran gambar/PDF: pakai FileDialog (web/src/components/file-dialog/) dan unggahan latar useBackgroundUploads; tombol pilih berkas: FilePicker (file-dialog/file-picker.tsx), area seret-lepas: FileDropZone',
    'editor Markdown tidak boleh punya input berkas: gambar lewat FileDialog, seret-lepas, atau tempel (intakeFiles)',
    'satu-satunya pengecualian adalah ALLOWED di scripts/no-native-file-input.test.ts (FilePicker dan impor .qcsn); tambahkan di sana hanya dengan persetujuan pemilik',
  ],
  id: 'native-file-input',
};

test('tak ada <input type="file"> di web/src selain FilePicker dan impor .qcsn', () => {
  const violations: string[] = [];
  for (const file of walk(join(ROOT, SCAN_DIR))) {
    const rel = relative(ROOT, file).split('\\').join('/');
    if (ALLOWED.has(rel)) continue;
    const [first] = findLines(stripComments(readFileSync(file, 'utf8')), FILE_INPUT);
    if (first) violations.push(`${rel}:${first.line}: ${first.text}`);
  }
  expectNoViolations(violations, HINT);
});

test('pengecualian yang diizinkan masih ada dan memang memuat input berkas', () => {
  const stale: string[] = [];
  for (const rel of ALLOWED) {
    const path = join(ROOT, rel);
    if (!existsSync(path)) stale.push(`${rel}: berkas tidak ada`);
    else if (!FILE_INPUT.test(stripComments(readFileSync(path, 'utf8')))) {
      stale.push(`${rel}: tidak lagi memuat input berkas`);
    }
  }
  expectNoViolations(stale, {
    summary: 'Entri ALLOWED di scripts/no-native-file-input.test.ts basi',
    fix: 'hapus entri dari ALLOWED bila berkasnya dihapus atau tak lagi membuat input berkas (jangan biarkan pengecualian yang tak terpakai)',
    id: 'native-file-input',
  });
});
