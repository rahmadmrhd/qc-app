// Tes perintah make:page dan make:component (generator web). Logika perencanaannya diuji di gen/web.test.ts; di sini yang
// diuji perilaku perintah: argumen, --dry-run, menolak menimpa, dan keluaran.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import makeComponent from './commands/make-component';
import makePage from './commands/make-page';
import { ROOT_DIR } from './lib/project';
import { at, memoryFs, testContext } from './lib/testing';
import { CliError, type Command, UsageError } from './lib/types';

const real = (rel: string): string => readFileSync(join(ROOT_DIR, rel), 'utf8');

const BASE_FILES = {
  [at('web/src/app/route-meta-coverage.test.ts')]: real('web/src/app/route-meta-coverage.test.ts'),
  [at('web/src/modules/gadget/queries.ts')]: 'export {};\n',
  [at('web/src/routes/_app/gadget/index.tsx')]:
    "beforeLoad: ({ context }) => requirePermission(context.queryClient, 'item', 'view'),\n",
};

async function run(command: Command, argv: string[], files: Record<string, string> = BASE_FILES) {
  const fs = memoryFs(files);
  const t = testContext(command, argv, { fs });
  const code = await command.run(t.ctx);
  return { ...t, fs, code };
}

describe('make:page', () => {
  test('bawaan = form: membuat berkas rute dan mencatat jenis di ROUTE_KINDS', async () => {
    const { fs, code, stdout } = await run(makePage, ['gadget', 'pengaturan']);
    expect(code).toBe(0);
    expect(fs.files.has(at('web/src/routes/_app/gadget/pengaturan.tsx'))).toBe(true);
    expect(fs.files.get(at('web/src/app/route-meta-coverage.test.ts'))).toContain(
      "'/gadget/pengaturan': 'form-narrow',",
    );
    const out = stdout();
    expect(out).toContain('dibuat: web/src/routes/_app/gadget/pengaturan.tsx');
    expect(out).toContain('disisipi: web/src/app/route-meta-coverage.test.ts');
    expect(out).toContain('bun run --cwd web test src/app/route-meta-coverage.test.ts');
  });

  test('--kind list dan --title', async () => {
    const { fs } = await run(makePage, [
      'gadget',
      'arsip',
      '--kind',
      'list',
      '--title',
      'Arsip Gadget',
    ]);
    const code = fs.files.get(at('web/src/routes/_app/gadget/arsip/index.tsx')) as string;
    expect(code).toContain("crumb: 'Arsip Gadget'");
  });

  test('--dry-run tidak menulis apa pun', async () => {
    const { fs, stdout, code } = await run(makePage, [
      'gadget',
      'part',
      '--kind=view',
      '--dry-run',
    ]);
    expect(code).toBe(0);
    expect(fs.writes).toEqual([]);
    expect(stdout()).toContain('akan dibuat: web/src/routes/_app/gadget/part/$partId.tsx');
  });

  test('menolak menimpa berkas yang sudah ada (tanpa menulis apa pun)', async () => {
    const files = { ...BASE_FILES, [at('web/src/routes/_app/gadget/pengaturan.tsx')]: 'ada' };
    const fs = memoryFs(files);
    const t = testContext(makePage, ['gadget', 'pengaturan'], { fs });
    await expect(Promise.resolve().then(() => makePage.run(t.ctx))).rejects.toThrow(
      'Berkas sudah ada',
    );
    expect(fs.writes).toEqual([]);
  });

  test('salah pakai: argumen kurang, berlebih, nama tak sah, --kind salah', async () => {
    for (const argv of [
      [],
      ['gadget'],
      ['gadget', 'a', 'b'],
      ['gadget', '../x'],
      ['../gadget', 'x'],
      ['gadget', 'x', '--kind', 'grid'],
    ]) {
      await expect(run(makePage, argv), argv.join(' ')).rejects.toThrow(UsageError);
    }
  });

  test('modul tidak ada = CliError dengan petunjuk make:module', async () => {
    await expect(run(makePage, ['lain', 'x'], {})).rejects.toThrow(CliError);
  });
});

describe('make:component', () => {
  test('membuat komponen dan tes; --no-test hanya komponen', async () => {
    const both = await run(makeComponent, ['gadget', 'status-card']);
    expect(both.fs.files.has(at('web/src/modules/gadget/components/status-card.tsx'))).toBe(true);
    expect(both.fs.files.has(at('web/src/modules/gadget/components/status-card.test.tsx'))).toBe(
      true,
    );
    expect(both.stdout()).toContain(
      'bun run --cwd web test src/modules/gadget/components/status-card.test.tsx',
    );
    const only = await run(makeComponent, ['gadget', 'kartu', '--no-test']);
    expect(only.fs.files.has(at('web/src/modules/gadget/components/kartu.tsx'))).toBe(true);
    expect(only.fs.files.has(at('web/src/modules/gadget/components/kartu.test.tsx'))).toBe(false);
  });

  test('--dry-run tidak menulis apa pun; menolak menimpa', async () => {
    const dry = await run(makeComponent, ['gadget', 'kartu', '--dry-run']);
    expect(dry.fs.writes).toEqual([]);
    expect(dry.stdout()).toContain('akan dibuat: web/src/modules/gadget/components/kartu.tsx');
    const files = {
      ...BASE_FILES,
      [at('web/src/modules/gadget/components/kartu.test.tsx')]: 'ada',
    };
    await expect(run(makeComponent, ['gadget', 'kartu'], files)).rejects.toThrow(
      'Berkas sudah ada',
    );
  });

  test('salah pakai dan modul tidak ada', async () => {
    for (const argv of [[], ['gadget'], ['gadget', 'a', 'b'], ['gadget', 'a b']]) {
      await expect(run(makeComponent, argv), argv.join(' ')).rejects.toThrow(UsageError);
    }
    await expect(run(makeComponent, ['lain', 'kartu'], {})).rejects.toThrow(CliError);
  });
});
