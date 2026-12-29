// Penjaga: inject (dan harness perangkat) tidak boleh memakai terminal interaktif, juga sebagai jalan
// cadangan (spek 2026-12-05 §5.1). Yang dipindai: pemanggilan metode `shell` milik klien SSH.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { stripComments } from '../../../../scripts/strip-comments';

const DESKTOP = fileURLToPath(new URL('../../../', import.meta.url));
const SHELL_CALL = /\.shell\s*(\?\.)?\(|\[\s*['"`]shell['"`]\s*\]/;

function sourcesUnder(folder: string): string[] {
  return readdirSync(join(DESKTOP, folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => join(DESKTOP, folder, name));
}

describe('tanpa terminal interaktif', () => {
  const files = [...sourcesUnder('src'), ...sourcesUnder('spike')];

  test('pemindai mengenali pemanggilan, dan mengabaikan komentar', () => {
    const call = ['client', 'shell({}, done)'].join('.');
    expect(SHELL_CALL.test(call)).toBe(true);
    expect(SHELL_CALL.test(stripComments(`// ${call}`))).toBe(false);
    expect(files.length).toBeGreaterThan(50);
  });

  const read = (file: string): string => stripComments(readFileSync(file, 'utf8'));
  const nameOf = (file: string): string => relative(DESKTOP, file).replaceAll('\\', '/');

  test('hanya terminal-session.ts yang membuka shell (spek 2026-12-30)', () => {
    const offenders = files.filter((file) => SHELL_CALL.test(read(file)));
    expect(offenders.map(nameOf)).toEqual(['src/main/ssh/terminal-session.ts']);
  });

  test('hanya host terminal yang mengimpor nilai dari terminal-session: jalur inject tidak', () => {
    // `import type` tidak membawa kode, jadi dibuang dulu.
    const importers = files.filter(
      (file) =>
        !file.endsWith('.test.ts') &&
        /from '[^']*\/terminal-session'/.test(read(file).replace(/import type [^;]*;/g, '')),
    );
    expect(importers.map(nameOf)).toEqual(['src/main/ssh/terminal-host.ts']);
  });
});
