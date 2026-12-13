import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTempDirSync } from '../server/test-support/safe-rm';
import { checkInjectScripts } from './cl-check-inject-scripts';

const FIXTURES = join(import.meta.dir, '..', 'countrylock', 'fixtures', 'country-lock2');

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-cl-check-'));
});
afterEach(() => {
  removeTempDirSync(dir);
});

function run(...argv: string[]) {
  const lines: string[] = [];
  const code = checkInjectScripts(argv, (line) => lines.push(line));
  return { code, lines };
}

function file(name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

describe('checkInjectScripts', () => {
  test('skrip contoh: semua OK, kode 0', () => {
    const mikrotik = run('--driver', 'mikrotik', join(FIXTURES, 'MIKROTIK'));
    expect(mikrotik.code).toBe(0);
    expect(mikrotik.lines).toHaveLength(8);
    const ubiquiti = run('--driver', 'ubiquiti', join(FIXTURES, 'UBIQUITI'));
    expect(ubiquiti.code).toBe(0);
    expect(ubiquiti.lines).toHaveLength(9);
    for (const line of [...mikrotik.lines, ...ubiquiti.lines]) expect(line).toStartWith('OK ');
  });

  test('skrip buruk: kode 1, tiap temuan menyebut berkas dan baris tanpa isi baris', () => {
    const bad = file('buruk.txt', 'true\ncd /tmp/rahasia1\ncat <<EOF\n');
    const good = file('baik.txt', 'true\n');
    const result = run('--driver', 'ubiquiti', bad, good);
    expect(result.code).toBe(1);
    expect(result.lines).toHaveLength(3);
    expect(result.lines[0]).toStartWith(`${bad}: Skrip tidak dapat dikirim: baris 2: `);
    expect(result.lines[1]).toStartWith(`${bad}: Skrip tidak dapat dikirim: baris 3: `);
    expect(result.lines[2]).toBe(`OK ${good}`);
    expect(result.lines.join('\n')).not.toContain('rahasia1');
  });

  test('folder diperiksa sampai subfolder', () => {
    mkdirSync(join(dir, 'a', 'b'), { recursive: true });
    const inner = file(join('a', 'b', 'x.txt'), '/ip a\n');
    expect(run('--driver', 'mikrotik', dir)).toEqual({ code: 0, lines: [`OK ${inner}`] });
  });

  test('argumen salah, berkas tak ada, atau tak ada yang diperiksa: kode 2, tidak pernah OK', () => {
    const good = file('baik.txt', '/ip a\n');
    mkdirSync(join(dir, 'kosong'));
    for (const argv of [
      [],
      [good],
      ['--driver', 'cisco', good],
      ['--driver', 'mikrotik'],
      ['--driver', 'mikrotik', '--aneh', good],
      ['--driver', 'mikrotik', good, join(dir, 'tidak-ada.txt')],
      ['--driver', 'mikrotik', join(dir, 'kosong')],
    ]) {
      const result = run(...argv);
      expect(result.code).toBe(2);
      expect(result.lines.some((line) => line.startsWith('OK '))).toBe(false);
    }
  });

  test('berkas yang bukan teks UTF-8 ditolak', () => {
    const binary = join(dir, 'biner.txt');
    writeFileSync(binary, new Uint8Array([0x2f, 0xff, 0xfe, 0x00]));
    expect(run('--driver', 'mikrotik', binary).code).toBe(2);
  });

  test('dijalankan sebagai perintah: kode keluar mengikuti hasil', () => {
    const bad = file('buruk.txt', 'cd /tmp\n');
    const result = Bun.spawnSync([
      process.execPath,
      join(import.meta.dir, 'cl-check-inject-scripts.ts'),
      '--driver',
      'ubiquiti',
      bad,
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toContain('baris 1');
  });
});
