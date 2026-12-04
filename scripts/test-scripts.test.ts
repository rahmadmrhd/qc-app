// Pelari `scripts/test-scripts.ts` harus memberi tiap tes waktu lebih dari 5 dtk bawaan Bun: di Windows yang sibuk, tes
// pemindai dan tes yang memanggil proses gagal karena lambat, bukan karena salah. Pelarinya dijalankan sungguhan di folder
// sementara; jangan mengimpornya (ia menjalankan seluruh `scripts/`).
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTempDirSync } from '../server/test-support/safe-rm';

const RUNNER = join(import.meta.dir, 'test-scripts.ts');
const SLOW_TEST = `import { test } from 'bun:test';
test('lambat', () => new Promise((done) => setTimeout(done, 5_500)));
`;

test('tes yang butuh lebih dari 5 dtk tetap lolos lewat pelari scripts/', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qc-test-scripts-'));
  try {
    mkdirSync(join(dir, 'scripts'));
    writeFileSync(join(dir, 'scripts', 'lambat.test.ts'), SLOW_TEST);
    const run = Bun.spawnSync([process.execPath, RUNNER], { cwd: dir });
    const output = `${run.stdout.toString()}${run.stderr.toString()}`;
    expect([run.exitCode, output.includes('1 pass')]).toEqual([0, true]);
  } finally {
    removeTempDirSync(dir);
  }
}, 60_000);
