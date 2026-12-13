// Tes generator web (gen/web.ts) beserta templatnya. Titik sambung (route-meta-coverage, navigation, permissions,
// contract) dibaca dari berkas ASLI repo, jadi tes ini juga menjaga agar berkas itu tidak berubah bentuk tanpa
// memperbarui generator. Isi hasil dibangkitkan dikompilasi sintaksnya dengan Bun.Transpiler; pembuktian lolos
// typecheck, Biome, dan penjaga web dilakukan dengan membangkitkan ke pohon proyek sungguhan (lihat laporan tahap ini).
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import makePage from '../commands/make-page';
import { type Name, parseName } from '../lib/names';
import { ROOT_DIR } from '../lib/project';
import { templateVariables } from '../lib/render';
import { at, memoryFs, testContext } from '../lib/testing';
import { CliError, type Context } from '../lib/types';
import {
  DEFAULT_NAV_ICON,
  planWebComponent,
  planWebModule,
  planWebPage,
  planWebQuery,
  queryKindOfVerb,
  readTemplate,
  routeTreeSteps,
  type WebOutcome,
} from './web';

const real = (rel: string): string => readFileSync(join(ROOT_DIR, rel), 'utf8');
const name = (raw: string): Name => parseName(raw, 'nama');

/** Berkas titik sambung milik repo ASLI, ditaruh di berkas memori. */
function repoFiles(extra: Record<string, string> = {}): Record<string, string> {
  return {
    [at('web/src/app/route-meta-coverage.test.ts')]: real(
      'web/src/app/route-meta-coverage.test.ts',
    ),
    [at('web/src/app/navigation.ts')]: real('web/src/app/navigation.ts'),
    [at('shared/permissions.ts')]: real('shared/permissions.ts'),
    ...extra,
  };
}

function setup(files: Record<string, string> = repoFiles()): {
  ctx: Context;
  fs: ReturnType<typeof memoryFs>;
} {
  const fs = memoryFs(files);
  const { ctx } = testContext(makePage, [], { fs });
  return { ctx, fs };
}

const transpiler = new Bun.Transpiler({ loader: 'tsx' });
function expectCompilable(rel: string, code: string): void {
  expect(() => transpiler.transformSync(code), `${rel} tidak dapat dikompilasi`).not.toThrow();
}

function applied(outcome: WebOutcome, fs: ReturnType<typeof memoryFs>) {
  const result = outcome.plan.apply();
  return { result, read: (rel: string) => fs.files.get(at(rel)) as string };
}

const MODULE_FILES = [
  'web/src/modules/gadget/queries.ts',
  'web/src/modules/gadget/schemas.ts',
  'web/src/modules/gadget/components/gadget-table.tsx',
  'web/src/modules/gadget/components/gadget-table.test.tsx',
  'web/src/modules/gadget/components/gadget-view.tsx',
  'web/src/modules/gadget/components/gadget-view.test.tsx',
  'web/src/modules/gadget/components/gadget-form.tsx',
  'web/src/modules/gadget/components/gadget-form-page.tsx',
  'web/src/routes/_app/gadget/index.tsx',
  'web/src/routes/_app/gadget/new.tsx',
  'web/src/routes/_app/gadget/$gadgetId/index.tsx',
  'web/src/routes/_app/gadget/$gadgetId/edit.tsx',
];

describe('templat', () => {
  const dirs = ['module', 'page', 'component'];
  const files = dirs.flatMap((dir) =>
    readdirSync(join(import.meta.dir, '..', 'templates', 'web', dir)).map((f) => `${dir}/${f}`),
  );

  test('semua templat ada, berakhiran baris LF, dan tanpa CRLF', () => {
    expect(files.length).toBeGreaterThanOrEqual(17);
    for (const file of files) {
      const text = readTemplate(file);
      expect(text.endsWith('\n'), file).toBe(true);
      expect(text.includes('\r'), file).toBe(false);
    }
  });

  test('variabel tiap templat termasuk himpunan yang disediakan generator', () => {
    const moduleVars = new Set([
      'kebab',
      'camel',
      'pascal',
      'constant',
      'label',
      'Label',
      'title',
      'apiGroup',
      'dto',
      'saveInput',
      'typesModule',
      'permission',
      'idParam',
    ]);
    const pageVars = new Set([
      'module',
      'page',
      'pascal',
      'param',
      'title',
      'titleLower',
      'permission',
    ]);
    const componentVars = new Set(['module', 'kebab', 'pascal']);
    const allowed: Record<string, Set<string>> = {
      module: moduleVars,
      page: pageVars,
      component: componentVars,
    };
    for (const file of files) {
      const dir = file.split('/')[0] as string;
      for (const variable of templateVariables(readTemplate(file))) {
        expect(
          allowed[dir]?.has(variable),
          `${file}: variabel {{${variable}}} tidak disediakan`,
        ).toBe(true);
      }
    }
  });
});

describe('planWebModule', () => {
  test('dry-run: daftar berkas dan sisipan tepat, tanpa menulis apa pun', () => {
    const { ctx, fs } = setup();
    const outcome = planWebModule(ctx, { name: name('gadget'), permission: 'item', dryRun: true });
    const result = outcome.plan.apply();
    expect(result.dryRun).toBe(true);
    expect(result.created).toEqual(MODULE_FILES);
    expect(result.inserted.sort()).toEqual([
      'web/src/app/navigation.ts',
      'web/src/app/route-meta-coverage.test.ts',
    ]);
    expect(result.manual).toEqual([]);
    expect(fs.writes).toEqual([]);
    expect(outcome.created).toEqual(MODULE_FILES);
  });

  test('hasil: tanpa sisa {{...}}, LF, sintaks valid, id rute dan ROUTE_KINDS konsisten', () => {
    const { ctx, fs } = setup();
    const { read } = applied(planWebModule(ctx, { name: name('gadget'), permission: 'item' }), fs);
    const routeIds: string[] = [];
    for (const rel of MODULE_FILES) {
      const code = read(rel);
      expect(code, rel).not.toMatch(/\{\{\s*[A-Za-z_]\w*\s*\}\}/);
      expect(code.includes('\r'), rel).toBe(false);
      expect(code.endsWith('\n'), rel).toBe(true);
      expectCompilable(rel, code);
      const id = /createFileRoute\('([^']+)'\)/.exec(code)?.[1];
      if (id !== undefined) routeIds.push(id);
    }
    expect(routeIds.sort()).toEqual([
      '/_app/gadget/',
      '/_app/gadget/$gadgetId/',
      '/_app/gadget/$gadgetId/edit',
      '/_app/gadget/new',
    ]);
    const meta = read('web/src/app/route-meta-coverage.test.ts');
    const kinds = Object.fromEntries(
      [...meta.matchAll(/^ {2}'(\/gadget[^']*)': '([a-z-]+)',$/gm)].map((m) => [m[1], m[2]]),
    );
    expect(kinds).toEqual({
      '/gadget': 'index',
      '/gadget/$gadgetId': 'view',
      '/gadget/new': 'form-narrow',
      '/gadget/$gadgetId/edit': 'form-narrow',
    });
    // Baris pembuka tabel tidak berubah dan baris baru ada tepat di bawahnya.
    expect(meta).toContain(
      "const ROUTE_KINDS: Record<string, PageKind> = {\n  '/gadget': 'index',",
    );
  });

  test('butir menu masuk ke awal grup "Data Master" dengan izin dan ikon yang sudah diimpor', () => {
    const { ctx, fs } = setup();
    const { read } = applied(planWebModule(ctx, { name: name('gadget'), permission: 'item' }), fs);
    const nav = read('web/src/app/navigation.ts');
    expect(nav).toContain(
      `    label: 'Data Master',\n    items: [\n      {\n        label: 'Gadget',\n        to: '/gadget',\n        icon: ${DEFAULT_NAV_ICON},\n        permission: { module: 'item', level: 'view' },\n      },\n`,
    );
  });

  test('grup menu lain dan nama dua kata', () => {
    const { ctx, fs } = setup();
    const { read } = applied(
      planWebModule(ctx, {
        name: name('kategori-produk'),
        permission: 'item',
        navGroup: 'Laporan',
        icon: 'Tags',
      }),
      fs,
    );
    const nav = read('web/src/app/navigation.ts');
    expect(nav).toContain(
      "    label: 'Laporan',\n    items: [\n      {\n        label: 'Kategori Produk',",
    );
    expect(nav).toContain('icon: Tags,');
    expect(nav).toContain("to: '/kategori-produk'");
    expect(read('web/src/routes/_app/kategori-produk/$kategoriProdukId/index.tsx')).toContain(
      "createFileRoute('/_app/kategori-produk/$kategoriProdukId/')",
    );
    expect(
      read('web/src/modules/kategori-produk/components/kategori-produk-form-page.tsx'),
    ).toContain("export const KATEGORI_PRODUK_FORM_ID = 'kategori-produk-form';");
  });

  test('ikon yang belum diimpor memakai ikon bawaan dan memberi peringatan; izin tak dikenal memberi peringatan', () => {
    const { ctx } = setup();
    const outcome = planWebModule(ctx, {
      name: name('gadget'),
      permission: 'gizmo',
      icon: 'Rocket',
    });
    expect(outcome.warnings.some((w) => w.includes('Ikon "Rocket" belum diimpor'))).toBe(true);
    expect(outcome.warnings.some((w) => w.includes('Izin "gizmo" belum ada di MODULES'))).toBe(
      true,
    );
    // Id REST belum ada di kontrak: hanya peringatan bila shared/contract.ts ada di berkas; di sini tidak disediakan.
    expect(outcome.nextSteps.join('\n')).toContain(
      'bun run --cwd web test src/app/route-meta-coverage.test.ts',
    );
  });

  test('peringatan kontrak muncul bila id REST belum ada di shared/contract.ts', () => {
    const { ctx } = setup(repoFiles({ [at('shared/contract.ts')]: "'brands.list': 1" }));
    const outcome = planWebModule(ctx, { name: name('gadget'), permission: 'item' });
    expect(outcome.warnings.join('\n')).toContain('gadgets.list, gadgets.get, gadgets.save');
  });

  test('opsi apiGroup/dtoName/saveInputName dipakai di queries dan tipe', () => {
    const { ctx, fs } = setup();
    const { read } = applied(
      planWebModule(ctx, {
        name: name('gadget'),
        permission: 'item',
        apiGroup: 'widgets',
        dtoName: 'WidgetDto',
        saveInputName: 'SaveWidgetInput',
      }),
      fs,
    );
    const queries = read('web/src/modules/gadget/queries.ts');
    expect(queries).toContain("api('widgets.list', null)");
    expect(queries).toContain(
      "import type { WidgetDto, SaveWidgetInput } from '@shared/contract';",
    );
  });

  test('menolak: nama cadangan, modul sudah ada, grup menu tak dikenal, nama tipe/izin tak sah', () => {
    const { ctx } = setup();
    expect(() => planWebModule(ctx, { name: name('new'), permission: 'item' })).toThrow(CliError);
    expect(() => planWebModule(ctx, { name: name('delete'), permission: 'item' })).toThrow(
      CliError,
    );
    expect(() => planWebModule(ctx, { name: name('index'), permission: 'item' })).toThrow(CliError);
    expect(() => planWebModule(ctx, { name: name('gadget'), permission: 'Item' })).toThrow(
      'tidak sah',
    );
    expect(() =>
      planWebModule(ctx, { name: name('gadget'), permission: 'item', dtoName: 'dto' }),
    ).toThrow('dtoName');
    expect(() =>
      planWebModule(ctx, {
        name: name('gadget'),
        permission: 'item',
        navGroup: 'Lainnya' as never,
      }),
    ).toThrow('tidak dikenal');
    const existing = setup(repoFiles({ [at('web/src/modules/gadget/queries.ts')]: 'x' }));
    expect(() => planWebModule(existing.ctx, { name: name('gadget'), permission: 'item' })).toThrow(
      'sudah ada',
    );
    const single = setup(repoFiles({ [at('web/src/routes/_app/desktop.tsx')]: 'x' }));
    expect(() => planWebModule(single.ctx, { name: name('desktop'), permission: 'item' })).toThrow(
      'sudah ada',
    );
    // Path yang sudah dipakai rute di luar layout /_app (login, laporan publik) tidak boleh dipakai modul baru.
    const top = setup(
      repoFiles({
        [at('web/src/routes/login.tsx')]: 'x',
        [at('web/src/routes/laporan.$token.tsx')]: 'x',
      }),
    );
    for (const taken of ['login', 'laporan']) {
      expect(
        () => planWebModule(top.ctx, { name: name(taken), permission: 'item' }),
        taken,
      ).toThrow('sudah dipakai');
    }
  });

  test('titik sambung hilang menjadi langkah manual, bukan galat', () => {
    const { ctx, fs } = setup({
      [at('web/src/app/navigation.ts')]: 'export const NAV_GROUPS = [];\n',
      [at('web/src/app/route-meta-coverage.test.ts')]: '// kosong\n',
    });
    const { result } = applied(
      planWebModule(ctx, { name: name('gadget'), permission: 'item' }),
      fs,
    );
    expect(result.inserted).toEqual([]);
    expect(result.manual.some((m) => m.includes('ROUTE_KINDS'))).toBe(true);
    expect(result.manual.some((m) => m.includes('NAV_GROUPS'))).toBe(true);
    expect(result.created.length).toBe(MODULE_FILES.length);
  });

  test('langkah berikutnya: pohon rute, typecheck, biome (jalur ber-$ dikutip), changelog', () => {
    const { ctx } = setup();
    const steps = planWebModule(ctx, { name: name('gadget'), permission: 'item' }).nextSteps.join(
      '\n',
    );
    expect(steps).toContain('routeTree.gen.ts');
    expect(steps).toContain('bun run --cwd web typecheck');
    expect(steps).toContain("'web/src/routes/_app/gadget/$gadgetId/index.tsx'");
    expect(steps).toContain('make:changelog both');
    expect(routeTreeSteps([]).length).toBe(4);
  });
});

describe('planWebPage', () => {
  const withModule = (extra: Record<string, string> = {}) =>
    setup(
      repoFiles({
        [at('web/src/modules/gadget/queries.ts')]: 'export {};\n',
        [at('web/src/routes/_app/gadget/index.tsx')]:
          "beforeLoad: ({ context }) => requirePermission(context.queryClient, 'item', 'view'),\n",
        ...extra,
      }),
    );

  test('form: /gadget/pengaturan sempit, izin dari index.tsx modul, tercatat di ROUTE_KINDS', () => {
    const { ctx, fs } = withModule();
    const { read, result } = applied(
      planWebPage(ctx, { module: name('gadget'), page: name('pengaturan'), kind: 'form' }),
      fs,
    );
    expect(result.created).toEqual(['web/src/routes/_app/gadget/pengaturan.tsx']);
    const code = read('web/src/routes/_app/gadget/pengaturan.tsx');
    expect(code).toContain("createFileRoute('/_app/gadget/pengaturan')");
    expect(code).toContain("staticData: { crumb: 'Pengaturan', pageWidth: 'narrow' }");
    expect(code).toContain("'item', 'edit'");
    expectCompilable('pengaturan.tsx', code);
    expect(read('web/src/app/route-meta-coverage.test.ts')).toContain(
      "  '/gadget/pengaturan': 'form-narrow',",
    );
  });

  test('list: /gadget/arsip (index, dengan crumb) dan judul kustom', () => {
    const { ctx, fs } = withModule();
    const { read, result } = applied(
      planWebPage(ctx, {
        module: name('gadget'),
        page: name('arsip'),
        kind: 'list',
        title: 'Arsip Gadget',
      }),
      fs,
    );
    expect(result.created).toEqual(['web/src/routes/_app/gadget/arsip/index.tsx']);
    const code = read('web/src/routes/_app/gadget/arsip/index.tsx');
    // Rute index folder berakhiran garis miring; tanpa itu generator pohon rute menulis ulang berkasnya.
    expect(code).toContain("createFileRoute('/_app/gadget/arsip/')");
    expect(code).toContain("crumb: 'Arsip Gadget'");
    expect(code).not.toContain('pageWidth:');
    expectCompilable('arsip.tsx', code);
    expect(read('web/src/app/route-meta-coverage.test.ts')).toContain(
      "  '/gadget/arsip': 'index',",
    );
  });

  test('view: /gadget/part/$partId (view, crumb)', () => {
    const { ctx, fs } = withModule();
    const { read, result } = applied(
      planWebPage(ctx, { module: name('gadget'), page: name('part'), kind: 'view' }),
      fs,
    );
    expect(result.created).toEqual(['web/src/routes/_app/gadget/part/$partId.tsx']);
    const code = read('web/src/routes/_app/gadget/part/$partId.tsx');
    expect(code).toContain("createFileRoute('/_app/gadget/part/$partId')");
    expect(code).toContain('const { partId } = Route.useParams();');
    expectCompilable('part.tsx', code);
    expect(read('web/src/app/route-meta-coverage.test.ts')).toContain(
      "  '/gadget/part/$partId': 'view',",
    );
  });

  test('--permission menggantikan pembacaan dari index.tsx; tanpa keduanya = galat dengan petunjuk', () => {
    const noIndex = setup(repoFiles({ [at('web/src/modules/gadget/queries.ts')]: 'export {};\n' }));
    expect(() =>
      planWebPage(noIndex.ctx, { module: name('gadget'), page: name('x'), kind: 'form' }),
    ).toThrow('Kunci izin modul');
    const ok = planWebPage(noIndex.ctx, {
      module: name('gadget'),
      page: name('x'),
      kind: 'form',
      permission: 'qrcode',
    });
    expect(ok.created).toEqual(['web/src/routes/_app/gadget/x.tsx']);
  });

  test('menolak: modul tidak ada, nama cadangan, jenis salah, folder rute bentrok (form/view)', () => {
    const missing = setup();
    expect(() =>
      planWebPage(missing.ctx, {
        module: name('gadget'),
        page: name('x'),
        kind: 'form',
        permission: 'item',
      }),
    ).toThrow('tidak ditemukan');
    const { ctx } = withModule({ [at('web/src/routes/_app/gadget/arsip/index.tsx')]: 'x' });
    expect(() =>
      planWebPage(ctx, { module: name('gadget'), page: name('new'), kind: 'form' }),
    ).toThrow(CliError);
    expect(() =>
      planWebPage(ctx, { module: name('gadget'), page: name('x'), kind: 'grid' as never }),
    ).toThrow('tidak dikenal');
    expect(() =>
      planWebPage(ctx, { module: name('gadget'), page: name('arsip'), kind: 'form' }),
    ).toThrow('folder rute');
  });

  test('daftar dan View boleh berbagi folder; berkas rute bernama sama menolak keduanya', () => {
    const shared = withModule({ [at('web/src/routes/_app/gadget/part/index.tsx')]: 'x' });
    expect(
      planWebPage(shared.ctx, { module: name('gadget'), page: name('part'), kind: 'view' }).created,
    ).toEqual(['web/src/routes/_app/gadget/part/$partId.tsx']);
    const layout = withModule({ [at('web/src/routes/_app/gadget/part.tsx')]: 'x' });
    for (const kind of ['list', 'view'] as const) {
      expect(() =>
        planWebPage(layout.ctx, { module: name('gadget'), page: name('part'), kind }),
      ).toThrow('Sudah ada berkas rute');
    }
    const single = setup(repoFiles({ [at('web/src/routes/_app/desktop.tsx')]: 'x' }));
    expect(() =>
      planWebPage(single.ctx, {
        module: name('desktop'),
        page: name('x'),
        kind: 'form',
        permission: 'item',
      }),
    ).toThrow('berkas rute tunggal');
  });
});

describe('planWebComponent', () => {
  test('komponen + tes (bawaan), isi valid dan memakai nama Pascal', () => {
    const { ctx, fs } = setup(repoFiles({ [at('web/src/modules/gadget/queries.ts')]: 'x' }));
    const { read, result } = applied(
      planWebComponent(ctx, { module: name('gadget'), component: name('status-card') }),
      fs,
    );
    expect(result.created).toEqual([
      'web/src/modules/gadget/components/status-card.tsx',
      'web/src/modules/gadget/components/status-card.test.tsx',
    ]);
    const component = read('web/src/modules/gadget/components/status-card.tsx');
    expect(component).toContain('export function StatusCard(');
    expectCompilable('status-card.tsx', component);
    const test = read('web/src/modules/gadget/components/status-card.test.tsx');
    expect(test).toContain("import { StatusCard } from './status-card';");
    expectCompilable('status-card.test.tsx', test);
  });

  test('withTest false: hanya komponen; modul tidak ada = galat', () => {
    const { ctx } = setup(repoFiles({ [at('web/src/modules/gadget/queries.ts')]: 'x' }));
    const outcome = planWebComponent(ctx, {
      module: name('gadget'),
      component: name('kartu'),
      withTest: false,
    });
    expect(outcome.created).toEqual(['web/src/modules/gadget/components/kartu.tsx']);
    expect(() => planWebComponent(ctx, { module: name('lain'), component: name('kartu') })).toThrow(
      'tidak ditemukan',
    );
    expect(() =>
      planWebComponent(ctx, { module: name('gadget'), component: name('delete') }),
    ).not.toThrow();
  });

  test('menolak menimpa komponen yang sudah ada', () => {
    const { ctx } = setup(
      repoFiles({
        [at('web/src/modules/gadget/queries.ts')]: 'x',
        [at('web/src/modules/gadget/components/kartu.tsx')]: 'ada',
      }),
    );
    const outcome = planWebComponent(ctx, { module: name('gadget'), component: name('kartu') });
    expect(() => outcome.plan.apply()).toThrow('Berkas sudah ada');
  });
});

describe('planWebQuery', () => {
  const queriesPath = 'web/src/modules/gadget/queries.ts';

  test('queries.ts belum ada: dibuat lengkap dengan impor', () => {
    const { ctx, fs } = setup(repoFiles({ [at('web/src/modules/gadget/schemas.ts')]: 'x' }));
    const { read, result } = applied(
      planWebQuery(ctx, { module: name('gadget'), apiId: 'gadgets.archive', kind: 'mutation' }),
      fs,
    );
    expect(result.created).toEqual([queriesPath]);
    const code = read(queriesPath);
    expect(code).toContain("import type { ApiInput } from '@shared/contract';");
    expect(code).toContain('export function useGadgetsArchive() {');
    expect(code).toContain("api('gadgets.archive', input)");
    expect(code).toContain("queryKey: ['gadgets'] });");
    expectCompilable(queriesPath, code);
  });

  test('queries.ts sudah ada: fungsi disisipkan di akhir, hanya impor yang kurang ditambahkan, tak bisa ganda', () => {
    const original =
      "// kepala\nimport { api } from '@/lib/api';\n\nexport function lama() {\n  return api('x', null);\n}\n";
    const { ctx, fs } = setup(repoFiles({ [at(queriesPath)]: original }));
    const { result } = applied(
      planWebQuery(ctx, { module: name('gadget'), apiId: 'gadgets.recent', kind: 'query' }),
      fs,
    );
    expect(result.manual).toEqual([]);
    const code = fs.files.get(at(queriesPath)) as string;
    expect(
      code.startsWith(
        "// kepala\nimport type { ApiInput } from '@shared/contract';\nimport { queryOptions } from '@tanstack/react-query';\nimport { api } from '@/lib/api';\n",
      ),
    ).toBe(true);
    expect(code.match(/from '@\/lib\/api';/g)).toHaveLength(1);
    expect(code).toContain(
      "export function gadgetsRecentQueryOptions(input: ApiInput<'gadgets.recent'>) {",
    );
    expect(code).toContain("queryKey: ['gadgets', 'recent', input] as const,");
    expect(code.indexOf('export function lama')).toBeLessThan(
      code.indexOf('export function gadgetsRecentQueryOptions'),
    );
    expectCompilable(queriesPath, code);
    // Kedua kali: fungsi yang sama sudah diekspor.
    expect(() =>
      planWebQuery(ctx, { module: name('gadget'), apiId: 'gadgets.recent', kind: 'query' }),
    ).toThrow('sudah mengekspor');
  });

  test('queries.ts tanpa impor sama sekali: impor menjadi langkah manual', () => {
    const { ctx, fs } = setup(repoFiles({ [at(queriesPath)]: 'export const x = 1;\n' }));
    const { result } = applied(
      planWebQuery(ctx, { module: name('gadget'), apiId: 'gadgets.recent', kind: 'query' }),
      fs,
    );
    expect(result.manual.join('\n')).toContain("import type { ApiInput } from '@shared/contract';");
  });

  test('menyisipkan juga ke queries.ts nyata modul customer (titik sambung bekerja pada berkas asli)', () => {
    const { ctx, fs } = setup(
      repoFiles({
        [at('web/src/modules/customer/queries.ts')]: real('web/src/modules/customer/queries.ts'),
      }),
    );
    const outcome = planWebQuery(ctx, {
      module: name('customer'),
      apiId: 'customers.archive',
      kind: 'mutation',
    });
    const before = real('web/src/modules/customer/queries.ts').replaceAll('\r\n', '\n');
    const { result } = applied(outcome, fs);
    expect(result.manual).toEqual([]);
    const code = (fs.files.get(at('web/src/modules/customer/queries.ts')) as string).replaceAll(
      '\r\n',
      '\n',
    );
    expect(code.endsWith('}\n')).toBe(true);
    expect(code).toContain('export function useCustomersArchive() {');
    // customer/queries.ts belum mengimpor ApiInput: hanya itu yang ditambahkan (hook dan api sudah ada).
    const added = code
      .split('\n')
      .filter((line) => line.startsWith('import ') && !before.includes(line));
    expect(added).toEqual(["import type { ApiInput } from '@shared/contract';"]);
    expectCompilable('customer/queries.ts', code);
  });

  test('id tidak sah, modul tidak ada, dan pemetaan verba', () => {
    const { ctx } = setup();
    for (const bad of ['gadgets', 'Gadgets.list', 'gadgets.list@2', 'a.b.c', '']) {
      expect(
        () => planWebQuery(ctx, { module: name('gadget'), apiId: bad, kind: 'query' }),
        bad,
      ).toThrow(CliError);
    }
    expect(() =>
      planWebQuery(ctx, { module: name('lain'), apiId: 'gadgets.list', kind: 'query' }),
    ).toThrow('tidak ditemukan');
    expect(queryKindOfVerb('GET')).toBe('query');
    expect(queryKindOfVerb('post')).toBe('mutation');
    expect(queryKindOfVerb('DELETE')).toBe('mutation');
  });
});

describe('titik sambung web: dipakai berulang dan berkas CRLF', () => {
  const MODULES = ['gadget', 'widget', 'gizmo'];
  const SHARED = ['web/src/app/navigation.ts', 'web/src/app/route-meta-coverage.test.ts'];

  for (const eol of ['LF', 'CRLF'] as const) {
    test(`planWebModule tiga kali lalu planWebQuery tiga kali, berkas tujuan ${eol}`, () => {
      const convert = (text: string) => {
        const lf = text.replaceAll('\r\n', '\n');
        return eol === 'CRLF' ? lf.replaceAll('\n', '\r\n') : lf;
      };
      const { ctx, fs } = setup(
        Object.fromEntries(
          Object.entries(repoFiles()).map(([path, text]) => [path, convert(text)]),
        ),
      );
      for (const raw of MODULES) {
        const outcome = planWebModule(ctx, { name: name(raw), permission: 'item' });
        const { result } = applied(outcome, fs);
        expect(result.manual, raw).toEqual([]);
        expect([...new Set(result.inserted)].sort(), raw).toEqual(SHARED);
      }
      const queries = 'web/src/modules/gadget/queries.ts';
      fs.writeFile(at(queries), convert(fs.files.get(at(queries)) as string));
      for (const method of ['archive', 'merge', 'flag']) {
        const outcome = planWebQuery(ctx, {
          module: name('gadget'),
          apiId: `gadgets.${method}`,
          kind: 'mutation',
        });
        expect(applied(outcome, fs).result.manual, method).toEqual([]);
      }
      for (const rel of [...SHARED, queries]) {
        const text = fs.files.get(at(rel)) as string;
        if (eol === 'CRLF') expect(/(?<!\r)\n/.test(text), rel).toBe(false);
        else expect(text, rel).not.toContain('\r');
      }
      const navigation = fs.files.get(at('web/src/app/navigation.ts')) as string;
      for (const raw of MODULES) expect(navigation).toContain(`to: '/${raw}',`);
      const code = fs.files.get(at(queries)) as string;
      for (const fn of ['useGadgetsArchive', 'useGadgetsMerge', 'useGadgetsFlag']) {
        expect(code).toContain(`export function ${fn}()`);
      }
    });
  }
});
