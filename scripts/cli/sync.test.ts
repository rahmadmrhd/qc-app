// Tes `qc sync`: potret kontrak dan pohon rute. Berkas dalam memori, proses luar palsu; potret "sekarang" memakai kontrak
// nyata (`contractSnapshot()` murni, tanpa DB).
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { contractSnapshot, type SnapshotEntry } from '../../shared/api-snapshot';
import sync, { ROUTE_TREE_REL, ROUTE_TREE_SCRIPT, SNAPSHOT_REL } from './commands/sync';
import { at, fakeExec, memoryFs, TEST_ROOT, testContext } from './lib/testing';
import { UsageError } from './lib/types';

const SNAP = at(SNAPSHOT_REL);
const TREE = at(ROUTE_TREE_REL);
const current = contractSnapshot();
const fresh = `${JSON.stringify(current, null, 2)}\n`;
const SCRIPT_KEY = ['bun', '-e', ROUTE_TREE_SCRIPT].join(' ');

describe('qc sync: potret kontrak', () => {
  test('mutakhir: tidak menjalankan apa pun, kode 0', async () => {
    const fs = memoryFs({ [SNAP]: fresh });
    const exec = fakeExec();
    const t = testContext(sync, ['--only', 'snapshot'], { fs, exec });
    expect(await sync.run(t.ctx)).toBe(0);
    expect(exec.calls).toHaveLength(0);
    expect(t.stdout()).toContain('mutakhir');
  });

  test('basi karena rute baru: --check = kode 1 tanpa menulis; tanpa --check menjalankan api:snapshot', async () => {
    const stored = JSON.stringify(current.slice(1));
    const fs = memoryFs({ [SNAP]: stored });
    const exec = fakeExec();
    const checkRun = testContext(sync, ['--only', 'snapshot', '--check'], { fs, exec });
    expect(await sync.run(checkRun.ctx)).toBe(1);
    expect(exec.calls).toHaveLength(0);
    expect(checkRun.stdout()).toContain('1 rute baru');
    expect(checkRun.stdout()).toContain(`+ ${current[0]?.id}`);
    expect(fs.writes).toHaveLength(0);

    const apply = testContext(sync, ['--only', 'snapshot'], { fs, exec });
    expect(await sync.run(apply.ctx)).toBe(0);
    expect(exec.calls.map((call) => call.argv.join(' '))).toEqual(['bun run api:snapshot']);
    expect(exec.calls[0]?.cwd).toBe(TEST_ROOT);
  });

  test('berkas potret belum ada = basi', async () => {
    const t = testContext(sync, ['--only', 'snapshot', '--check'], { fs: memoryFs() });
    expect(await sync.run(t.ctx)).toBe(1);
    expect(t.stdout()).toContain('berkas belum ada');
  });

  test('kontrak tidak kompatibel mundur: tidak menimpa potret, kode 1', async () => {
    const ghost: SnapshotEntry = { id: 'zzz.hilang', verb: 'GET', path: '/zzz' };
    const fs = memoryFs({ [SNAP]: JSON.stringify([...current, ghost]) });
    const exec = fakeExec();
    const t = testContext(sync, ['--only', 'snapshot'], { fs, exec });
    expect(await sync.run(t.ctx)).toBe(1);
    expect(exec.calls).toHaveLength(0);
    expect(t.stderr()).toContain('TIDAK diperbarui');
    expect(t.stdout()).toContain('zzz.hilang');
  });
});

describe('qc sync: pohon rute', () => {
  const treeExec = (fs: ReturnType<typeof memoryFs>, next: string, extra = {}) =>
    fakeExec({
      [SCRIPT_KEY]: () => {
        fs.writeFile(TREE, next);
        return extra;
      },
    });

  test('tanpa perubahan: mutakhir, dijalankan di folder web', async () => {
    const fs = memoryFs({ [TREE]: 'pohon-lama\n' });
    const exec = treeExec(fs, 'pohon-lama\n');
    const t = testContext(sync, ['--only', 'route-tree'], { fs, exec });
    expect(await sync.run(t.ctx)).toBe(0);
    expect(exec.calls[0]?.cwd).toBe(join(TEST_ROOT, 'web'));
    expect(t.stdout()).toContain('mutakhir');
  });

  test('berubah tanpa --check: berkas diperbarui, kode 0, pengguna diingatkan commit', async () => {
    const fs = memoryFs({ [TREE]: 'pohon-lama\n' });
    const t = testContext(sync, ['--only', 'route-tree'], {
      fs,
      exec: treeExec(fs, 'pohon-baru\n'),
    });
    expect(await sync.run(t.ctx)).toBe(0);
    expect(fs.readFile(TREE)).toBe('pohon-baru\n');
    expect(t.stdout()).toContain('diperbarui');
    expect(t.stdout()).toContain('git status');
  });

  test('berubah dengan --check: kode 1 dan berkas dipulihkan ke isi semula', async () => {
    const fs = memoryFs({ [TREE]: 'pohon-lama\n' });
    const t = testContext(sync, ['--only', 'route-tree', '--check'], {
      fs,
      exec: treeExec(fs, 'pohon-baru\n'),
    });
    expect(await sync.run(t.ctx)).toBe(1);
    expect(fs.readFile(TREE)).toBe('pohon-lama\n');
    expect(t.stdout()).toContain('basi');
  });

  test('beda akhir baris saja (CRLF) tidak dianggap perubahan', async () => {
    const fs = memoryFs({ [TREE]: 'a\nb\n' });
    const t = testContext(sync, ['--only', 'route-tree', '--check'], {
      fs,
      exec: treeExec(fs, 'a\r\nb\r\n'),
    });
    expect(await sync.run(t.ctx)).toBe(0);
  });

  test('vite gagal: CliError dengan petunjuk', async () => {
    const fs = memoryFs({ [TREE]: 'x' });
    const exec = fakeExec({ [SCRIPT_KEY]: { code: 1, stderr: 'Cannot find package vite' } });
    const t = testContext(sync, ['--only', 'route-tree'], { fs, exec });
    await expect(sync.run(t.ctx)).rejects.toThrow('routeTree.gen.ts');
  });
});

describe('qc sync: argumen', () => {
  test('artefak tak dikenal dan argumen berlebih = UsageError', async () => {
    const bad = testContext(sync, ['--only', 'lain']);
    await expect(sync.run(bad.ctx)).rejects.toBeInstanceOf(UsageError);
    const extra = testContext(sync, ['sisa']);
    await expect(sync.run(extra.ctx)).rejects.toBeInstanceOf(UsageError);
  });

  test('tanpa --only mengerjakan keduanya dalam urutan snapshot lalu route-tree', async () => {
    const fs = memoryFs({ [SNAP]: fresh, [TREE]: 'p\n' });
    const exec = fakeExec({
      [SCRIPT_KEY]: () => {
        fs.writeFile(TREE, 'p\n');
        return {};
      },
    });
    const t = testContext(sync, ['--check'], { fs, exec });
    expect(await sync.run(t.ctx)).toBe(0);
    expect(t.stdout().indexOf('snapshot:')).toBeLessThan(t.stdout().indexOf('route-tree:'));
    expect(t.stdout()).toContain('Semua artefak terbangkit mutakhir');
  });
});
