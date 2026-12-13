// Akhiran baris diatur repositori, bukan pengaturan Git tiap mesin: Biome dan tes yang membaca sumber mengharapkan LF,
// sedangkan Git for Windows sering memakai `core.autocrlf=true`. Contoh skrip router tetap byte demi byte (CRLF) lewat
// `countrylock/.gitattributes`.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');

function git(...args: string[]): string[] {
  const result = Bun.spawnSync(['git', ...args], { cwd: ROOT });
  if (result.exitCode !== 0) throw new Error(`git ${args[0]} gagal: ${result.stderr.toString()}`);
  return result.stdout.toString().split('\n').filter(Boolean);
}

/** Atribut `text` dan `eol` yang berlaku bagi satu jalur menurut Git. */
function attributesOf(path: string): Record<string, string> {
  const lines = git('check-attr', 'text', 'eol', '--', path);
  return Object.fromEntries(lines.map((line) => line.trimEnd().split(': ').slice(1)));
}

describe('akhiran baris (.gitattributes)', () => {
  test('berkas teks disimpan dan di-checkout sebagai LF di semua mesin', () => {
    for (const path of ['web/src/main.tsx', 'bun.lock', 'deploy/deploy.sh', 'Dockerfile']) {
      expect([path, attributesOf(path)]).toEqual([path, { text: 'auto', eol: 'lf' }]);
    }
  });

  test('contoh skrip router tidak dikonversi', () => {
    const path = 'countrylock/fixtures/country-lock2/MIKROTIK/mikrotik-2.txt';
    expect(attributesOf(path).text).toBe('unset');
  });

  test('tidak ada berkas ber-CRLF yang tersimpan di luar berkas yang ditandai -text', () => {
    const crlf = git('ls-files', '--eol').filter(
      (line) => /^i\/(?:crlf|mixed)/.test(line) && !line.includes('attr/-text'),
    );
    expect(crlf).toEqual([]);
  });
});
