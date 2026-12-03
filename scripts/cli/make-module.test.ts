// Tes perintah `make:module` (perangkai gen/server.ts + gen/web.ts) di sistem berkas memori. Berkas titik sambung dibaca
// dari repo ASLI (tidak pernah ditulis). Pembuktian lolos typecheck dilakukan terpisah dengan membangkitkan ke tree
// sungguhan lalu memulihkannya.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import command from './commands/make-module';
import { SERVER_GEN_PATHS } from './gen/server';
import { ROOT_DIR } from './lib/project';
import { at, type ExecCall, fakeExec, memoryFs, testContext } from './lib/testing';

const real = (rel: string): string =>
  readFileSync(join(ROOT_DIR, rel), 'utf8').replaceAll('\r\n', '\n');

const WEB_ANCHOR_FILES = [
  'web/src/app/navigation.ts',
  'web/src/app/route-meta-coverage.test.ts',
  'shared/permissions.ts',
];

function repoFiles(extra: Record<string, string> = {}): Record<string, string> {
  const files: Record<string, string> = {};
  for (const rel of [...Object.values(SERVER_GEN_PATHS), ...WEB_ANCHOR_FILES]) {
    files[at(rel)] = real(rel);
  }
  files[at('server/migrations/0001_baseline.sql')] = '-- x\n';
  return { ...files, ...extra };
}

async function run(argv: string[], files: Record<string, string> = repoFiles(), exec = fakeExec()) {
  const fs = memoryFs(files);
  const before = new Map(fs.files);
  const t = testContext(command, argv, { fs, exec });
  let code: number | undefined;
  let error: Error | undefined;
  try {
    code = await command.run(t.ctx);
  } catch (caught) {
    error = caught as Error;
  }
  const read = (rel: string) => fs.files.get(at(rel)) as string;
  return { ...t, fs, before, code, error, read, calls: exec.calls as ExecCall[] };
}

const BASE = ['widget', '--permission', 'sticker'];

describe('make:module', () => {
  test('--dry-run: mencetak rencana kedua sisi, tanpa menulis dan tanpa menjalankan apa pun', async () => {
    const r = await run([...BASE, '--dry-run']);
    expect(r.error).toBeUndefined();
    expect(r.code).toBe(0);
    expect(r.fs.writes).toEqual([]);
    expect(r.calls).toEqual([]);
    const out = r.stdout();
    expect(out).toContain('akan dibuat: server/src/modules/widget/repo.ts');
    expect(out).toContain('akan dibuat: web/src/routes/_app/widget/index.tsx');
    expect(out).toContain('akan disisipi: shared/api.ts');
    expect(out).toContain('akan disisipi: web/src/app/navigation.ts');
    expect(out).toContain('bun run api:snapshot');
  });

  test('menulis kedua sisi sekali jalan; web memakai tipe dari shared/<modul>; tanpa soft delete = tanpa status', async () => {
    const r = await run(BASE);
    expect(r.error).toBeUndefined();
    expect(r.code).toBe(0);
    expect(r.read('web/src/modules/widget/queries.ts')).toContain(
      "import type { WidgetDto, SaveWidgetInput } from '@shared/widget';",
    );
    const table = r.read('web/src/modules/widget/components/widget-table.tsx');
    expect(table).not.toContain('status');
    expect(table).not.toMatch(/@@|\{\{(dto|typesModule)\}\}/);
    expect(r.read('web/src/modules/widget/components/widget-view.tsx')).not.toContain(
      'ActiveStatusBadge',
    );
    expect(r.read('shared/widget.ts')).not.toContain('status');
    // Peringatan "kontrak belum ada" tidak muncul: kontraknya dibuat dalam rencana yang sama.
    expect(r.stdout()).not.toContain('Id REST belum ada');
    expect(r.stdout()).not.toContain('Sisi web belum dibuat');
    expect(r.stdout()).not.toContain('EXPECTED_TABLES');
  });

  test('--soft-delete: web menampilkan status', async () => {
    const r = await run([...BASE, '--soft-delete']);
    expect(r.code).toBe(0);
    expect(r.read('web/src/modules/widget/components/widget-table.tsx')).toContain(
      'ActiveStatusBadge',
    );
    expect(r.read('web/src/modules/widget/components/widget-view.test.tsx')).toContain(
      "status: 'active',",
    );
    expect(r.read(SERVER_GEN_PATHS.softDelete)).toContain("'widgets',");
  });

  test('sesudah menulis: Biome (termasuk .tsx) lalu potret kontrak; langkah berikutnya konkret', async () => {
    const r = await run(BASE);
    expect(r.calls.map((call) => call.argv.slice(0, 4).join(' '))).toEqual([
      'bun x biome check',
      'bun run api:snapshot',
    ]);
    const biome = r.calls[0]?.argv ?? [];
    expect(biome).toContain('web/src/routes/_app/widget/$widgetId/index.tsx');
    expect(biome).toContain('server/src/modules/widget/service.ts');
    expect(new Set(biome).size).toBe(biome.length);
    const out = r.stdout();
    expect(out).toContain('bun run qc sync');
    expect(out).toContain('bun run qc check:fast');
    expect(out).toContain('bun run qc make:changelog both -m "feat(widget): modul widget"');
    expect(out).toContain('shared/permissions.ts: tambahkan kunci');
  });

  test('perintah lanjutan gagal: kode 1, berkas tetap ada, perintah yang harus diulang dicetak', async () => {
    const exec = fakeExec();
    const original = exec.run.bind(exec);
    exec.run = async (argv, options) => {
      const result = await original(argv, options);
      return argv.includes('api:snapshot') ? { ...result, code: 1, stderr: 'rusak' } : result;
    };
    const r = await run(BASE, repoFiles(), exec);
    expect(r.code).toBe(1);
    expect(r.read('shared/widget.ts')).toBeDefined();
    expect(r.stdout()).toContain('rusak');
    expect(r.stderr()).toContain('Berkas SUDAH ditulis');
  });

  test('sisi web menolak: sisi server juga tidak ditulis', async () => {
    const r = await run(BASE, repoFiles({ [at('web/src/modules/widget/queries.ts')]: 'x' }));
    expect(r.error?.message).toContain('Modul web "widget" sudah ada');
    expect(r.fs.writes).toEqual([]);
    expect(r.fs.files).toEqual(r.before);
    expect(r.calls).toEqual([]);
  });

  test('sisi server menolak, atau berkas tujuan sudah ada: tidak ada yang ditulis', async () => {
    const server = await run(BASE, repoFiles({ [at('server/src/modules/widget/repo.ts')]: 'x' }));
    expect(server.error?.message).toContain('sudah ada');
    expect(server.fs.writes).toEqual([]);
    const fragment = await run(
      [...BASE, '--with-fragment'],
      repoFiles({ [at('desktop/changelog.d/20261203-modul-widget.md')]: 'x' }),
    );
    expect(fragment.error?.message).toContain('tidak pernah menimpa');
    expect(fragment.fs.writes).toEqual([]);
    const routes = await run(['push', '--permission', 'sticker']);
    expect(routes.error?.message).toContain('pushRoutes sudah dipakai');
    expect(routes.fs.writes).toEqual([]);
  });

  test('--with-fragment membuat fragmen server dan desktop', async () => {
    const r = await run([...BASE, '--with-fragment']);
    expect(r.code).toBe(0);
    for (const component of ['server', 'desktop']) {
      expect(r.read(`${component}/changelog.d/20261203-modul-widget.md`)).toBe(
        'feat(widget): modul widget\n',
      );
    }
    expect(r.stdout()).not.toContain('make:changelog both');
  });

  test('--label dipakai untuk menu dan teks; label berbahaya ditolak', async () => {
    const r = await run([...BASE, '--label', 'Rak QR']);
    expect(r.read('web/src/app/navigation.ts')).toContain("label: 'Rak QR',");
    expect(r.read('server/src/modules/widget/service.ts')).toContain('Rak QR tidak ditemukan');
    for (const bad of ["a'b", 'a{{b}}', 'a<b', 'a`b', 'a\\b', '', '  ']) {
      const rejected = await run([...BASE, '--label', bad]);
      expect(rejected.error?.message, JSON.stringify(bad)).toContain('--label');
      expect(rejected.fs.writes).toEqual([]);
    }
  });

  test('--no-web, --no-server, dan --no-migration', async () => {
    const noWeb = await run([...BASE, '--no-web']);
    expect(noWeb.code).toBe(0);
    expect([...noWeb.fs.files.keys()].some((k) => k.includes('web/src/modules/widget'))).toBe(
      false,
    );
    expect(noWeb.stdout()).toContain('Sisi web belum dibuat');

    const noServer = await run([...BASE, '--no-server']);
    expect(noServer.code).toBe(0);
    expect([...noServer.fs.files.keys()].some((k) => k.includes('server/src/modules/widget'))).toBe(
      false,
    );
    expect(noServer.stdout()).toContain('Id REST belum ada');
    expect(noServer.calls.map((c) => c.argv[2])).toEqual(['biome']);

    const noMigration = await run([...BASE, '--no-migration']);
    expect(noMigration.code).toBe(0);
    expect([...noMigration.fs.files.keys()].some((k) => k.endsWith('_tabel_widgets.sql'))).toBe(
      false,
    );
    expect(noMigration.stdout()).toContain('Migrasi tidak dibuat');
  });

  test('--no-server sesudah --no-web: tipe dan status dibaca dari shared/<modul>.ts', async () => {
    const shared = 'export interface WidgetDto {\n  id: string;\n  name: string;\n}\n';
    const r = await run([...BASE, '--no-server'], repoFiles({ [at('shared/widget.ts')]: shared }));
    expect(r.code).toBe(0);
    expect(r.read('web/src/modules/widget/queries.ts')).toContain("from '@shared/widget';");
    expect(r.read('web/src/modules/widget/components/widget-table.tsx')).not.toContain('status');
  });

  test('opsi yang tidak didukung ditolak dengan alasan, tanpa menulis', async () => {
    const cases: Array<[string[], string]> = [
      [[...BASE, '--no-web', '--no-server'], 'tidak ada yang dibuat'],
      [[...BASE, '--no-server', '--soft-delete'], '--soft-delete'],
      [[...BASE, '--no-server', '--no-migration'], '--no-migration'],
      [['widget'], '--permission wajib'],
      [['widget', '--permission', 'gizmo'], 'belum ada'],
      [[...BASE, '--scope', 'bu'], 'tidak cocok'],
      [[...BASE, '--scope', 'semua'], '--scope harus'],
      [['widget', '--permission', 'handover'], 'modul berlokasi'],
      [['widget', '--permission', 'handover', '--no-web', '--soft-delete'], 'Soft delete'],
      [[...BASE, 'lagi'], 'Argumen berlebih'],
    ];
    for (const [argv, message] of cases) {
      const r = await run(argv);
      expect(r.error?.message, argv.join(' ')).toContain(message);
      expect(r.fs.writes, argv.join(' ')).toEqual([]);
    }
    const location = await run([
      'widget',
      '--permission',
      'handover',
      '--no-web',
      '--scope',
      'location',
    ]);
    expect(location.code).toBe(0);
  });

  test('nama modul sama dengan kunci izin boleh tanpa --permission', async () => {
    const r = await run(['serialservice', '--dry-run']);
    expect(r.error).toBeUndefined();
    expect(r.stdout()).toContain('izin "serialservice"');
  });

  test('nama yang bisa keluar dari folder proyek atau tak sah ditolak sebelum menyentuh disk', async () => {
    const bad = [
      '../x',
      '..',
      'a/b',
      'a\\b',
      'a.b',
      '/abs',
      'C:\\x',
      'con',
      'node_modules',
      'x y',
      'x\0y',
      "x'y",
      '1abc',
      'a'.repeat(41),
    ];
    for (const name of bad) {
      for (const argv of [
        [name, '--permission', 'sticker'],
        [...BASE, '--plural', name],
      ]) {
        const r = await run(argv);
        expect(r.error?.name, JSON.stringify(argv)).toBe('UsageError');
        expect(r.fs.writes).toEqual([]);
      }
    }
  });
});
