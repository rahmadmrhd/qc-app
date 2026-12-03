// Tes `qc guards` dan registri penjaga (`lib/guards.ts`). Semua proses luar palsu (`fakeExec`); beberapa tes registri membaca
// berkas sungguhan: berkas tes yang dirujuk harus ada, jangkarnya harus menjadi judul di docs/dev/guards.md, dan pesan
// gagal berkas tes itu harus menunjuk jangkarnya.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import guards from './commands/guards';
import {
  anchorUrl,
  failureExcerpt,
  GUARDS,
  guardIds,
  parseParallel,
  selectGuards,
} from './lib/guards';
import { fakeExec, TEST_ROOT, testContext } from './lib/testing';
import { UsageError } from './lib/types';

const REAL_ROOT = join(import.meta.dir, '..', '..');

/** Id jangkar yang disepakati di docs/dev/guards.md (`#<id>`). */
const FIXED_ANCHORS = new Set([
  'soft-delete',
  'migrations',
  'route-meta',
  'module-guide-coverage',
  'page-frame',
  'native-select',
  'raw-palette',
  'legacy-variants',
  'native-file-input',
  'mobile-navigation',
  'filter-limits',
  'api-snapshot',
  'activity-wiring',
  'deploy-files',
  'pwa-server-paths',
  'changelog-fragment',
  'route-tree',
  'nul-bytes',
  'raw-recursive-rm',
]);

const key = (argv: readonly string[]): string => argv.join(' ');

/** Berkas tes yang dijalankan satu penjaga (jalur absolut), atau `null` bila penjaganya berupa perintah. */
function testFileOf(guard: (typeof GUARDS)[number]): string | null {
  const file = guard.argv.find((part) => part.endsWith('.test.ts'));
  if (file === undefined) return null;
  // vitest dijalankan lewat `bun run --cwd web test <berkas>`: jalurnya relatif terhadap folder itu.
  const cwdFlag = guard.argv.indexOf('--cwd');
  const folder = cwdFlag === -1 ? guard.cwd : guard.argv[cwdFlag + 1];
  return folder ? join(REAL_ROOT, folder, file) : join(REAL_ROOT, file);
}

describe('registri penjaga', () => {
  test('id unik dan jangkar hanya dari himpunan yang disepakati', () => {
    expect(new Set(guardIds()).size).toBe(GUARDS.length);
    for (const guard of GUARDS) {
      if (guard.anchor !== null) expect(FIXED_ANCHORS.has(guard.anchor)).toBe(true);
    }
  });

  test('tiap berkas tes yang dirujuk ada di repositori', () => {
    for (const guard of GUARDS) {
      const file = testFileOf(guard);
      if (file !== null) expect([file, existsSync(file)]).toEqual([file, true]);
    }
  });

  test('tiap penjaga punya jangkar yang ada sebagai judul di docs/dev/guards.md', () => {
    const doc = readFileSync(join(REAL_ROOT, 'docs', 'dev', 'guards.md'), 'utf8');
    const headings = new Set([...doc.matchAll(/^## ([a-z-]+)\r?$/gm)].map((match) => match[1]));
    for (const guard of GUARDS) {
      expect([guard.id, headings.has(guard.anchor ?? '(tanpa jangkar)')]).toEqual([guard.id, true]);
    }
  });

  test('pesan gagal tiap berkas tes penjaga menunjuk jangkarnya', () => {
    for (const guard of GUARDS) {
      const file = testFileOf(guard);
      // migration-names belum memuat penunjuk ke dokumen di pesannya.
      if (file === null || guard.id === 'migration-names') continue;
      const source = readFileSync(file, 'utf8');
      const points =
        source.includes(`id: '${guard.anchor}'`) || source.includes(`guards.md#${guard.anchor}`);
      expect([guard.id, points]).toEqual([guard.id, true]);
    }
  });

  test('semua jangkar dari tugas ada: soft delete, migrasi, halaman, kontrak, deploy', () => {
    const anchors = new Set(GUARDS.map((guard) => guard.anchor));
    for (const wanted of [
      'soft-delete',
      'migrations',
      'route-meta',
      'module-guide-coverage',
      'page-frame',
      'native-select',
      'raw-palette',
      'legacy-variants',
      'native-file-input',
      'mobile-navigation',
      'filter-limits',
      'api-snapshot',
      'activity-wiring',
      'deploy-files',
      'pwa-server-paths',
      'route-tree',
      'nul-bytes',
      'raw-recursive-rm',
    ]) {
      expect(anchors.has(wanted)).toBe(true);
    }
  });

  test('anchorUrl menunjuk docs/dev/guards.md#jangkar', () => {
    const softDelete = GUARDS.find((guard) => guard.id === 'soft-delete');
    expect(anchorUrl(softDelete as (typeof GUARDS)[number])).toBe('docs/dev/guards.md#soft-delete');
    expect(anchorUrl({ id: 'x', title: 'x', argv: [], anchor: null })).toBeNull();
  });

  test('selectGuards: kosong = semua, id tak dikenal = UsageError yang menyebut daftar', () => {
    expect(selectGuards([])).toHaveLength(GUARDS.length);
    expect(selectGuards(['page-frame']).map((guard) => guard.id)).toEqual(['page-frame']);
    expect(() => selectGuards(['tidak-ada'])).toThrow(UsageError);
    expect(() => selectGuards(['tidak-ada'])).toThrow('soft-delete');
  });

  test('--only activity-wiring memilih tes server dan web; id web dapat dipilih sendiri', () => {
    expect(selectGuards(['activity-wiring']).map((guard) => guard.id)).toEqual([
      'activity-wiring',
      'activity-wiring-web',
    ]);
    expect(selectGuards(['activity-wiring-web']).map((guard) => guard.id)).toEqual([
      'activity-wiring-web',
    ]);
    const files = selectGuards(['activity-wiring']).map((guard) => testFileOf(guard));
    expect(files).toEqual([
      join(REAL_ROOT, 'server', 'src/core/audit-target.test.ts'),
      join(REAL_ROOT, 'web', 'src/modules/activity/activity-wiring.test.ts'),
    ]);
  });

  test('tes cakupan panduan dijalankan tepat sekali', () => {
    const runs = GUARDS.filter((guard) =>
      guard.argv.some((part) => part.endsWith('module-coverage.test.ts')),
    );
    expect(runs.map((guard) => guard.id)).toEqual(['module-guide-coverage']);
  });

  test('route-tree memakai qc sync --check yang sudah ada', () => {
    expect(selectGuards(['route-tree'])[0]?.argv).toEqual([
      'bun',
      'run',
      'qc',
      'sync',
      '--check',
      '--only',
      'route-tree',
    ]);
  });

  test('parseParallel membatasi 1 sampai 16', () => {
    expect(parseParallel(undefined)).toBe(3);
    expect(parseParallel('8')).toBe(8);
    for (const bad of ['0', '17', 'x', '1.5', '-2']) {
      expect(() => parseParallel(bad)).toThrow(UsageError);
    }
  });
});

describe('failureExcerpt', () => {
  test('mulai dari baris galat pertama dan membuang kode warna', () => {
    const output = [
      'bun test v1.4',
      'noise',
      '\u001b[31merror: gagal besar\u001b[0m',
      'detail 1',
      'detail 2',
    ].join('\n');
    const { lines, more } = failureExcerpt(output);
    expect(lines[0]).toBe('error: gagal besar');
    expect(lines).toContain('detail 2');
    expect(lines).not.toContain('noise');
    expect(more).toBe(0);
  });

  test('tanpa penanda galat: ekor keluaran; dipotong dengan hitungan sisa', () => {
    const output = Array.from({ length: 100 }, (_, i) => `baris ${i}`).join('\n');
    const { lines, more } = failureExcerpt(output, 10);
    expect(lines).toHaveLength(10);
    expect(lines[0]).toBe('baris 90');
    expect(more).toBe(0);
    const marked = ['error: x', ...Array.from({ length: 50 }, (_, i) => `d${i}`)].join('\n');
    const cut = failureExcerpt(marked, 10);
    expect(cut.lines).toHaveLength(10);
    expect(cut.more).toBe(41);
  });
});

describe('qc guards', () => {
  test('semua lolos: tiap penjaga dijalankan sekali dengan cwd benar, kode 0', async () => {
    const exec = fakeExec();
    const t = testContext(guards, [], { exec });
    expect(await guards.run(t.ctx)).toBe(0);
    expect(exec.calls).toHaveLength(GUARDS.length);
    const softDelete = exec.calls.find((call) =>
      call.argv.includes('src/core/soft-delete-guard.test.ts'),
    );
    expect(softDelete?.cwd).toBe(join(TEST_ROOT, 'server'));
    // bun test dipasang batas waktu per tes yang cukup untuk Windows
    expect(softDelete?.argv).toContain('--timeout');
    expect(t.stdout()).toContain(`Semua ${GUARDS.length} penjaga lolos`);
  });

  test('satu gagal: kode 1, memuat file:baris dari keluaran, jangkar, petunjuk, dan perintah ulang', async () => {
    const soft = GUARDS.find((guard) => guard.id === 'soft-delete');
    const exec = fakeExec({
      [key(soft?.argv ?? [])]: {
        code: 1,
        stdout:
          'noise\nerror: FROM tidak tersaring di server/src/modules/x/repo.ts:12\nrincian lain',
      },
    });
    const t = testContext(guards, [], { exec });
    expect(await guards.run(t.ctx)).toBe(1);
    const out = t.stdout();
    expect(out).toContain('GAGAL soft-delete');
    expect(out).toContain('repo.ts:12');
    expect(out).toContain('docs/dev/guards.md#soft-delete');
    expect(out).toContain('guard:soft-delete');
    expect(out).toContain('Ulangi :');
    expect(t.stderr()).toContain('1 dari');
    // penjaga lain tetap dijalankan sampai habis
    expect(exec.calls).toHaveLength(GUARDS.length);
  });

  test('--only menjalankan hanya penjaga itu; id tak dikenal = UsageError', async () => {
    const exec = fakeExec();
    const t = testContext(guards, ['--only', 'page-frame', '--only', 'raw-palette'], { exec });
    expect(await guards.run(t.ctx)).toBe(0);
    expect(exec.calls.map((call) => call.argv[2])).toEqual([
      'scripts/page-frame.test.ts',
      'scripts/no-raw-palette.test.ts',
    ]);
    const bad = testContext(guards, ['--only', 'xyz'], { exec: fakeExec() });
    await expect(guards.run(bad.ctx)).rejects.toBeInstanceOf(UsageError);
  });

  // Tes vitest memuat vite.config.ts yang membangkitkan ulang pohon rute: bila berjalan bersamaan, pemeriksaan route-tree
  // bisa membaca berkas yang sudah dibangkitkan ulang dan lolos padahal yang tersimpan basi.
  test('route-tree selesai sebelum penjaga lain dimulai, walau --parallel besar', async () => {
    const events: string[] = [];
    const base = fakeExec();
    const exec: typeof base = {
      calls: base.calls,
      async run(argv, options) {
        const name = argv.includes('route-tree') ? 'route-tree' : 'lain';
        events.push(`mulai ${name}`);
        const result = await base.run(argv, options);
        if (name === 'route-tree') await new Promise((done) => setTimeout(done, 20));
        events.push(`selesai ${name}`);
        return result;
      },
    };
    const t = testContext(guards, ['--parallel', '16'], { exec });
    expect(await guards.run(t.ctx)).toBe(0);
    expect(events.slice(0, 2)).toEqual(['mulai route-tree', 'selesai route-tree']);
    expect(exec.calls).toHaveLength(GUARDS.length);
    // hasil tetap dicetak menurut urutan registri, bukan urutan jalan
    const printed = guardIds().map((id) => t.stdout().indexOf(`${id} (`));
    expect(printed).toEqual([...printed].sort((x, y) => x - y));
  });

  test('program tidak ditemukan dilaporkan jelas', async () => {
    const exec = fakeExec({
      [key(GUARDS[0]?.argv ?? [])]: { code: 127, notFound: true },
    });
    const t = testContext(guards, ['--only', GUARDS[0]?.id ?? ''], { exec });
    expect(await guards.run(t.ctx)).toBe(1);
    expect(t.stdout()).toContain('tidak ditemukan di PATH');
  });

  test('--list mencetak semua id tanpa menjalankan apa pun', async () => {
    const exec = fakeExec();
    const t = testContext(guards, ['--list'], { exec });
    expect(await guards.run(t.ctx)).toBe(0);
    expect(exec.calls).toHaveLength(0);
    for (const id of guardIds()) expect(t.stdout()).toContain(id);
  });

  test('argumen berlebih dan --parallel salah = UsageError', async () => {
    const extra = testContext(guards, ['sisa']);
    await expect(guards.run(extra.ctx)).rejects.toBeInstanceOf(UsageError);
    const bad = testContext(guards, ['--parallel', '99']);
    await expect(guards.run(bad.ctx)).rejects.toBeInstanceOf(UsageError);
  });
});
