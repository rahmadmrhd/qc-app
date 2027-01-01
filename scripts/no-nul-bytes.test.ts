import { test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { expectNoViolations } from './guard-hints';

// Byte NUL mentah di berkas sumber membuat git menganggapnya biner (diff, blame, dan review hilang).
// Tulis escape `'\u0000'` di literal string, bukan byte-nya. Berlaku untuk SEMUA berkas teks yang dilacak git;
// berkas biner sah dikecualikan menurut ekstensi.

const ROOT = join(import.meta.dir, '..');
const BINARY_EXT = new Set([
  '.ort',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.icns',
  '.bmp',
  '.avif',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.wasm',
  '.pdf',
  '.zip',
  '.gz',
  '.tgz',
  '.7z',
  '.mp3',
  '.mp4',
  '.webm',
  '.mov',
  '.wav',
  '.ogg',
  '.exe',
  '.dll',
  '.node',
  '.db',
  '.sqlite',
  '.pem',
  '.der',
  '.keystore',
  '.bin',
  '.dat',
  '.lock',
  '.lockb',
  '.sig',
]);

test('berkas teks yang dilacak git tidak memuat byte NUL mentah', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 })
    .toString('utf8')
    .split('\u0000')
    .filter(Boolean);
  const offenders: string[] = [];
  for (const file of files) {
    if (BINARY_EXT.has(extname(file).toLowerCase())) continue;
    let data: Buffer;
    try {
      data = readFileSync(join(ROOT, file));
    } catch {
      continue; // dihapus di working tree
    }
    const at = data.indexOf(0);
    if (at !== -1) {
      // nomor baris byte NUL pertama (menghitung LF sebelum posisinya)
      let line = 1;
      for (let i = 0; i < at; i++) if (data[i] === 10) line++;
      offenders.push(`${file}:${line}: byte NUL mentah`);
    }
  }
  expectNoViolations(offenders, {
    summary:
      'Berkas teks memuat byte NUL mentah (git menganggapnya biner: diff, blame, dan review hilang)',
    fix: [
      "ganti byte NUL itu dengan escape '\\u0000' di literal string (tulis escape-nya, bukan byte-nya); biasanya editor atau skrip penulis berkas yang menyisipkannya",
      'berkas biner yang sah (gambar, font, .wasm, dst.) dikecualikan menurut ekstensi lewat BINARY_EXT di scripts/no-nul-bytes.test.ts',
    ],
    id: 'nul-bytes',
  });
});
