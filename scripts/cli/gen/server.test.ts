// Tes generator server (`gen/server.ts`). Titik sambung dicocokkan dengan salinan BERKAS NYATA repo (dibaca dari disk,
// tidak ditulis), jadi tes ini gagal bila berkas besar berubah bentuk sehingga generator tak lagi dapat menyisipkan
// (anchor hilang atau ganda). Hasil render dicek tidak menyisakan `{{...}}` atau penanda `@@`.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scanSource } from '../../../server/src/core/soft-delete-scan';
import { ROOT_DIR } from '../../paths';
import { printPlan } from '../lib/files';
import { parseName } from '../lib/names';
import { templateVariables } from '../lib/render';
import { at, memoryFs, TEST_ROOT } from '../lib/testing';
import { CliError, UsageError } from '../lib/types';
import {
  ANCHORS,
  applyTags,
  classifyModule,
  exemptEntriesFor,
  groupVersionsInsertion,
  moduleVars,
  pathsToFormat,
  planServerModule,
  planServerRoute,
  pluralizeName,
  postApplySteps,
  realTemplateLoader,
  resolvePermission,
  SERVER_GEN_PATHS,
  usedVerbPaths,
} from './server';

const uniq = (list: string[]) => [...new Set(list)].sort();

const NOW = new Date('2026-12-03T14:15:30Z');

/** Salinan berkas nyata yang disisipi generator (+ satu modul nyata untuk make:route). */
function realFiles(extra: string[] = []): Record<string, string> {
  const files: Record<string, string> = {};
  for (const rel of [...Object.values(SERVER_GEN_PATHS), ...extra]) {
    files[at(rel)] = readFileSync(join(ROOT_DIR, rel), 'utf8').replaceAll('\r\n', '\n');
  }
  // Migrasi nyata: pemeriksaan "nama tabel sudah dipakai" harus jalan terhadap skema yang sebenarnya.
  for (const file of readdirSync(join(ROOT_DIR, 'server/migrations'))) {
    if (!file.endsWith('.sql')) continue;
    const rel = `server/migrations/${file}`;
    files[at(rel)] = readFileSync(join(ROOT_DIR, rel), 'utf8').replaceAll('\r\n', '\n');
  }
  return files;
}

/** Semua akhir baris menjadi CRLF (meniru checkout core.autocrlf=true). */
function toCrlf(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([path, text]) => [path, text.replaceAll('\n', '\r\n')]),
  );
}

/** `true` bila ada baris baru tanpa CR (campuran atau LF). */
const hasBareLf = (text: string) => /(?<!\r)\n/.test(text);

const anchorProblemsOf = (manual: string[]) =>
  manual.filter((text) => text.includes('titik sambung') || text.includes('tidak ditemukan'));

function context(fs: ReturnType<typeof memoryFs>) {
  return { fs, root: TEST_ROOT, now: () => NOW };
}

const WIDGET = parseName('widget', 'nama modul');

describe('nama dan izin', () => {
  test('jamak bahasa Inggris untuk kata terakhir', () => {
    const plural = (raw: string) => pluralizeName(parseName(raw, 'x')).camel;
    expect(plural('widget')).toBe('widgets');
    expect(plural('category')).toBe('categories');
    expect(plural('box')).toBe('boxes');
    expect(plural('stickerType')).toBe('stickerTypes');
    expect(plural('day')).toBe('days');
  });

  test('klasifikasi kunci izin dan kunci tak dikenal', () => {
    expect(classifyModule('sticker')).toBe('global');
    expect(classifyModule('handover')).toBe('location');
    expect(classifyModule('item')).toBe('bu');
    expect(classifyModule('tidakada')).toBeNull();
  });

  test('kunci izin baru ditolak dengan langkah manual', () => {
    try {
      resolvePermission({ module: 'laporan' });
      throw new Error('seharusnya ditolak');
    } catch (error) {
      expect(error).toBeInstanceOf(CliError);
      expect((error as CliError).hints.join('\n')).toContain('MODULE_LABELS');
    }
  });

  test('level bawaan menurut MODULE_LEVELS dan penolakan level yang tak ada', () => {
    expect(resolvePermission({ module: 'item' })).toMatchObject({
      read: 'view',
      write: 'edit',
      manage: 'manage',
    });
    // `access` hanya none/view/manage: tulis jatuh ke level tertinggi.
    expect(resolvePermission({ module: 'access' })).toMatchObject({
      read: 'view',
      write: 'manage',
      manage: 'manage',
    });
    // `qc` hanya none/edit.
    expect(resolvePermission({ module: 'qc' })).toMatchObject({ read: 'edit', write: 'edit' });
    expect(() => resolvePermission({ module: 'qc', manage: 'manage' })).toThrow(UsageError);
    expect(() => resolvePermission({ module: 'item', read: 'none' })).toThrow(UsageError);
  });

  test('applyTags: flag dipertahankan atau dibuang, flag tak dikenal = galat', () => {
    const text = 'a\n  @@loc: b\n  @@glob: c\n@@loc:\nd';
    expect(applyTags(text, { loc: true, glob: false })).toBe('a\n  b\n\nd');
    expect(applyTags(text, { loc: false, glob: true })).toBe('a\n  c\nd');
    expect(() => applyTags('@@zzz: x', { loc: true })).toThrow(/zzz/);
  });
});

describe('templat', () => {
  const variants: Array<{ label: string; soft: boolean; module: string }> = [
    { label: 'tanpa soft delete (global)', soft: false, module: 'sticker' },
    { label: 'dengan soft delete (global)', soft: true, module: 'sticker' },
    { label: 'berlokasi', soft: false, module: 'handover' },
  ];

  for (const variant of variants) {
    test(`render lengkap tanpa sisa variabel/penanda: ${variant.label}`, async () => {
      const fs = memoryFs(realFiles());
      const built = await planServerModule(
        context(fs),
        {
          name: WIDGET,
          softDelete: variant.soft,
          permission: { module: variant.module },
          dryRun: false,
        },
        realTemplateLoader,
      );
      printPlan({ ...noopOut }, built.plan.apply());
      const contents = built.created.map((rel) => [rel, fs.files.get(at(rel)) as string] as const);
      expect(contents.length).toBe(7);
      for (const [rel, content] of contents) {
        expect(content, rel).not.toMatch(/\{\{\s*[A-Za-z_]/);
        expect(content, rel).not.toContain('@@');
        expect(content, rel).not.toContain('\r');
        expect(content.endsWith('\n'), rel).toBe(true);
      }
    });
  }

  test('semua variabel templat tersedia di moduleVars', () => {
    const vars = moduleVars(
      WIDGET,
      pluralizeName(WIDGET),
      resolvePermission({ module: 'item' }),
      '2026-12-03',
    );
    for (const variant of ['plain', 'soft']) {
      for (const kind of [
        'shared.ts',
        'repo.ts',
        'service.ts',
        'validate.ts',
        'routes.ts',
        'rest.test.ts',
        'migration.sql',
      ]) {
        const text = realTemplateLoader(`${variant}/${kind}.tpl`);
        for (const name of templateVariables(text)) {
          expect(Object.hasOwn(vars, name), `${variant}/${kind}: {{${name}}}`).toBe(true);
        }
      }
    }
  });
});

const noopOut = {
  line() {},
  heading() {},
  step() {},
  success() {},
  warn() {},
  error() {},
  dim() {},
};

describe('planServerModule: penyisipan ke berkas nyata', () => {
  for (const variant of [
    { label: 'tanpa soft delete', soft: false, module: 'sticker', inserted: 9 },
    { label: 'dengan soft delete', soft: true, module: 'sticker', inserted: 12 },
  ]) {
    test(`semua titik sambung cocok tepat sekali (${variant.label}) dan kedua kali dilewati`, async () => {
      const fs = memoryFs(realFiles());
      const built = await planServerModule(context(fs), {
        name: WIDGET,
        softDelete: variant.soft,
        permission: { module: variant.module },
        dryRun: false,
      });
      const result = built.plan.apply();
      // Tidak ada langkah manual berupa "titik sambung" (itu tanda anchor hilang/ganda).
      const anchorProblems = result.manual.filter(
        (text) => text.includes('titik sambung') || text.includes('tidak ditemukan'),
      );
      expect(anchorProblems).toEqual([]);
      expect(result.created).toHaveLength(7);
      expect(uniq(result.inserted)).toEqual(
        [
          SERVER_GEN_PATHS.contract,
          SERVER_GEN_PATHS.api,
          SERVER_GEN_PATHS.apiVersions,
          SERVER_GEN_PATHS.routes,
          SERVER_GEN_PATHS.apiTest,
          SERVER_GEN_PATHS.bodyTest,
          SERVER_GEN_PATHS.seedData,
          ...(variant.soft
            ? [SERVER_GEN_PATHS.softDelete, SERVER_GEN_PATHS.softDeletePending]
            : []),
        ].sort(),
      );
      expect(uniq(built.touched)).toEqual(uniq(result.inserted));
      expect(variant.inserted).toBeGreaterThan(0);

      // Isi sisipan.
      const contract = fs.files.get(at(SERVER_GEN_PATHS.contract)) as string;
      expect(contract).toContain("'widgets.list'");
      expect(contract).toContain("from './widget';");
      expect(fs.files.get(at(SERVER_GEN_PATHS.api))).toContain("'widgets.save'");
      expect(fs.files.get(at(SERVER_GEN_PATHS.apiVersions))).toContain(
        'widgets: { latest: 1, deprecated: [] },',
      );
      expect(fs.files.get(at(SERVER_GEN_PATHS.routes))).toContain('...widgetRoutes(),');
      expect(fs.files.get(at(SERVER_GEN_PATHS.seedData))).toContain("'widgets',");

      // Putaran kedua ditolak (modul, grup, dan jalur sudah ada) dan tidak mengubah apa pun: generator tidak
      // pernah menyisipkan dua kali.
      const snapshot = new Map(fs.files);
      await expect(
        planServerModule(context(fs), {
          name: WIDGET,
          softDelete: variant.soft,
          permission: { module: variant.module },
          dryRun: false,
        }),
      ).rejects.toThrow(/sudah ada/);
      expect(fs.files).toEqual(snapshot);
    });
  }

  test('--dry-run tidak menulis apa pun', async () => {
    const fs = memoryFs(realFiles());
    const before = new Map(fs.files);
    const built = await planServerModule(context(fs), {
      name: WIDGET,
      softDelete: false,
      permission: { module: 'sticker' },
      dryRun: true,
    });
    const result = built.plan.apply();
    expect(result.dryRun).toBe(true);
    expect(result.created.length).toBe(7);
    expect(fs.writes).toEqual([]);
    expect(fs.files).toEqual(before);
    expect(postApplySteps(result)).toEqual([]);
  });

  test('anchor yang hilang menjadi langkah manual berisi potongan kode, bukan sisipan sembarangan', async () => {
    const files = realFiles();
    const routesPath = at(SERVER_GEN_PATHS.routes);
    files[routesPath] = (files[routesPath] as string).replace(
      '/** Dibangun sekali per isolate. */',
      '/** diubah */',
    );
    const fs = memoryFs(files);
    const built = await planServerModule(context(fs), {
      name: WIDGET,
      softDelete: false,
      permission: { module: 'sticker' },
      dryRun: false,
    });
    const result = built.plan.apply();
    expect(fs.files.get(at(SERVER_GEN_PATHS.routes))).not.toContain('...widgetRoutes(),');
    const manual = result.manual.find((text) => text.includes('...widgetRoutes(),'));
    expect(manual).toBeDefined();
    expect(manual).toContain('titik sambung');
  });

  test('migrasi bernama stempel waktu, idempoten, dan bukan contract', async () => {
    const fs = memoryFs(realFiles());
    const built = await planServerModule(context(fs), {
      name: WIDGET,
      softDelete: true,
      permission: { module: 'sticker' },
      dryRun: false,
    });
    built.plan.apply();
    const migration = built.created.find((rel) => rel.endsWith('.sql')) as string;
    expect(migration).toBe('server/migrations/20261203141530_tabel_widgets.sql');
    const sql = fs.files.get(at(migration)) as string;
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS widgets');
    expect(sql).toContain('UNIQUE KEY widgets_key_live (`key`, deleted_at)');
    expect(sql).not.toMatch(/qc:contract/);
    expect(sql).toContain("deleted_at VARCHAR(30) NOT NULL DEFAULT ''");
  });

  test('stempel migrasi yang sudah dipakai dinaikkan satu detik', async () => {
    const files = realFiles();
    files[at('server/migrations/20261203141530_lain.sql')] = '-- x\n';
    const fs = memoryFs(files);
    const built = await planServerModule(context(fs), {
      name: WIDGET,
      softDelete: false,
      permission: { module: 'sticker' },
      dryRun: true,
    });
    expect(built.created).toContain('server/migrations/20261203141531_tabel_widgets.sql');
  });

  test('penolakan: modul/berkas/grup sudah ada, soft delete berlokasi, izin baru, nama bentrok', async () => {
    const base = { softDelete: false, permission: { module: 'sticker' }, dryRun: true };
    const existing = realFiles();
    existing[at('server/src/modules/widget/repo.ts')] = '';
    await expect(
      planServerModule(context(memoryFs(existing)), { ...base, name: WIDGET }),
    ).rejects.toThrow(/sudah ada/);

    // Grup yang sudah ada (customers) ditolak dan diarahkan ke make:route.
    await expect(
      planServerModule(context(memoryFs(realFiles())), {
        ...base,
        name: parseName('customer', 'x'),
      }),
    ).rejects.toThrow(/grup rute "customers" sudah ada/);

    await expect(
      planServerModule(context(memoryFs(realFiles())), {
        ...base,
        name: WIDGET,
        softDelete: true,
        permission: { module: 'handover' },
      }),
    ).rejects.toThrow(/Soft delete untuk modul berlokasi/);

    await expect(
      planServerModule(context(memoryFs(realFiles())), {
        ...base,
        name: WIDGET,
        permission: { module: 'tidakada' },
      }),
    ).rejects.toThrow(/belum ada/);

    await expect(
      planServerModule(context(memoryFs(realFiles())), { ...base, name: parseName('class', 'x') }),
    ).rejects.toThrow(/kata cadangan/);

    await expect(
      planServerModule(context(memoryFs(realFiles())), {
        ...base,
        name: parseName('series', 'x'),
        plural: parseName('series', 'x'),
      }),
    ).rejects.toThrow(/--plural/);
  });

  test('modul ber-BU dan berlokasi mendapat catatan wajib', async () => {
    const bu = await planServerModule(context(memoryFs(realFiles())), {
      name: WIDGET,
      softDelete: false,
      permission: { module: 'item' },
      dryRun: true,
    });
    expect(bu.notes.join('\n')).toContain('ber-BU');
    const located = await planServerModule(context(memoryFs(realFiles())), {
      name: WIDGET,
      softDelete: false,
      permission: { module: 'handover' },
      dryRun: true,
    });
    expect(located.notes.join('\n')).toContain('berlokasi');
    const fs = memoryFs(realFiles());
    await planServerModule(context(fs), {
      name: WIDGET,
      softDelete: false,
      permission: { module: 'handover' },
      dryRun: false,
    }).then((built) => built.plan.apply());
    const routes = fs.files.get(at('server/src/modules/widget/routes.ts')) as string;
    expect(routes).toContain("scope: 'location'");
    expect(fs.files.get(at(SERVER_GEN_PATHS.api))).toContain("query: { locationIds: 'list' }");
  });

  test('postApplySteps: biome pada berkas TypeScript saja, lalu potret kontrak', async () => {
    const fs = memoryFs(realFiles());
    const built = await planServerModule(context(fs), {
      name: WIDGET,
      softDelete: false,
      permission: { module: 'sticker' },
      dryRun: false,
    });
    const result = built.plan.apply();
    const paths = pathsToFormat(result);
    expect(paths.every((path) => path.endsWith('.ts'))).toBe(true);
    expect(paths).toContain('server/src/modules/widget/repo.ts');
    expect(paths).not.toContain('server/migrations/20261203141530_tabel_widgets.sql');
    const steps = postApplySteps(result);
    expect(steps[0]?.slice(0, 5)).toEqual(['bun', 'x', 'biome', 'check', '--write']);
    expect(steps.at(-1)).toEqual(['bun', 'run', 'api:snapshot']);
  });
});

describe('titik sambung di berkas nyata', () => {
  test('tiap anchor cocok tepat sekali di berkas sasarannya', () => {
    const checks: Array<[string, string | RegExp]> = [
      [SERVER_GEN_PATHS.contract, ANCHORS.contractImport],
      [SERVER_GEN_PATHS.contract, ANCHORS.contractEntries],
      [SERVER_GEN_PATHS.contract, ANCHORS.contractInterface],
      [SERVER_GEN_PATHS.api, ANCHORS.apiEntries],
      [SERVER_GEN_PATHS.apiVersions, ANCHORS.groupVersionsEnd],
      [SERVER_GEN_PATHS.routes, ANCHORS.routesImport],
      [SERVER_GEN_PATHS.routes, ANCHORS.routesSpread],
      [SERVER_GEN_PATHS.apiTest, ANCHORS.examplesEnd],
      [SERVER_GEN_PATHS.bodyTest, ANCHORS.worstEnd],
      [SERVER_GEN_PATHS.seedData, ANCHORS.resetTables],
      [SERVER_GEN_PATHS.softDelete, ANCHORS.softDeleteTables],
      [SERVER_GEN_PATHS.softDeletePending, ANCHORS.exemptEnd],
    ];
    for (const [rel, anchor] of checks) {
      const text = readFileSync(join(ROOT_DIR, rel), 'utf8').replaceAll('\r\n', '\n');
      const count =
        typeof anchor === 'string'
          ? text.split(anchor).length - 1
          : [...text.matchAll(new RegExp(anchor.source, `${anchor.flags.replace('g', '')}g`))]
              .length;
      expect(count, `${rel}: ${String(anchor)}`).toBe(1);
    }
  });

  test('sisipan urut abjad di API_GROUP_VERSIONS', () => {
    const source = readFileSync(join(ROOT_DIR, SERVER_GEN_PATHS.apiVersions), 'utf8');
    const middle = groupVersionsInsertion(source, 'customers');
    expect(middle.position).toBe('before');
    expect(String(middle.anchor)).toContain('dashboard');
    const last = groupVersionsInsertion(source, 'zzz');
    expect(last.position).toBe('after');
    expect(last.anchor).toBe(ANCHORS.groupVersionsEnd);
  });

  test('usedVerbPaths memuat pasangan verba dan jalur nyata, dan mengabaikan nama parameter', () => {
    const used = usedVerbPaths(readFileSync(join(ROOT_DIR, SERVER_GEN_PATHS.api), 'utf8'));
    expect(used.has('GET /customers')).toBe(true);
    expect(used.has('GET /customers/{}')).toBe(true);
    expect(used.has('POST /customers/{}/restore')).toBe(true);
  });
});

describe('kunci SOFT_DELETE_EXEMPT dihitung, bukan ditebak', () => {
  test('sama dengan hasil pemindai nyata untuk tabel yang sudah terdaftar (customers)', async () => {
    const customer = parseName('customer', 'x');
    const fs = memoryFs(realFiles());
    // Render repo soft delete dengan tabel `customers` (sudah ada di SOFT_DELETE_TABLES) lalu bandingkan.
    const built = await planServerModule(context(fs), {
      name: WIDGET,
      plural: parseName('customers', 'x'),
      softDelete: true,
      permission: { module: 'sticker' },
      dryRun: true,
    }).catch(() => null);
    expect(built).toBeNull(); // grup customers sudah ada: ditolak; render manual di bawah
    const text = realTemplateLoader('soft/repo.ts.tpl');
    const vars = moduleVars(
      customer,
      pluralizeName(customer),
      resolvePermission({ module: 'item' }),
      '2026-12-03',
    );
    const { render } = await import('../lib/render');
    const repo = render(
      applyTags(text, { glob: true, loc: false, rw: true, rm: true, nrm: false }),
      vars,
    );
    const expected = scanSource(repo)
      .filter((ref) => !ref.ok)
      .map((ref) => `server/src/modules/customer/repo.ts#${ref.key}`);
    const actual = (
      await exemptEntriesFor('server/src/modules/customer/repo.ts', repo, 'customers')
    ).map((entry) => entry.key);
    expect(expected).toHaveLength(1);
    expect(actual).toEqual(expected);
  });

  test('modul soft delete baru mendapat tepat satu entri EXEMPT (baca menurut id)', async () => {
    const fs = memoryFs(realFiles());
    const built = await planServerModule(context(fs), {
      name: WIDGET,
      softDelete: true,
      permission: { module: 'sticker' },
      dryRun: false,
    });
    built.plan.apply();
    const pending = fs.files.get(at(SERVER_GEN_PATHS.softDeletePending)) as string;
    const matches = pending.match(
      /server\/src\/modules\/widget\/repo\.ts#widgets@\d+#[0-9a-f]{8}/g,
    );
    expect(matches).toHaveLength(1);
    expect(matches?.[0]).toContain('widgets@3#');
  });
});

describe('planServerRoute', () => {
  const customerFiles = () => realFiles(['server/src/modules/customer/routes.ts']);

  test('menyisipkan kontrak, tabel rute, tes registri, dan membuat stub + tes izin', () => {
    const fs = memoryFs(customerFiles());
    const built = planServerRoute(context(fs), {
      id: 'customers.archive',
      verb: 'POST',
      permission: { module: 'item', level: 'manage' },
      dryRun: false,
    });
    const result = built.plan.apply();
    expect(result.manual.filter((text) => text.includes('titik sambung'))).toEqual([]);
    expect(built.created).toEqual([
      'server/src/modules/customer/archive.ts',
      'server/src/modules/customer/archive.rest.test.ts',
    ]);
    expect(built.vars.path).toBe('/customers/{id}/archive');
    expect(fs.files.get(at(SERVER_GEN_PATHS.contract))).toContain("'customers.archive'");
    expect(fs.files.get(at(SERVER_GEN_PATHS.api))).toContain(
      "'customers.archive': { verb: 'POST', path: '/customers/{id}/archive' },",
    );
    expect(fs.files.get(at(SERVER_GEN_PATHS.apiTest))).toContain(
      "'customers.archive': { id: 'w1' },",
    );
    expect(fs.files.get(at(SERVER_GEN_PATHS.bodyTest))).toContain(
      "'customers.archive': { id: UUID },",
    );
    const routes = fs.files.get(at('server/src/modules/customer/routes.ts')) as string;
    expect(routes).toContain("'customers.archive': {");
    expect(routes).toContain("from './archive';");
    const stub = fs.files.get(at('server/src/modules/customer/archive.ts')) as string;
    expect(stub).toContain('export function validateArchiveCustomers');
    expect(stub).toContain('export function archiveCustomers');
    expect(stub).not.toMatch(/\{\{|@@/);
    // Customer memakai union eksplisit: ada catatan untuk menambahkannya.
    expect(built.notes.join('\n')).toContain('union eksplisit');
  });

  test('GET tanpa id memakai input null dan tanpa WORST; PATCH menulis etag', () => {
    const fs = memoryFs(customerFiles());
    const get = planServerRoute(context(fs), {
      id: 'customers.summary',
      verb: 'GET',
      permission: { module: 'item' },
      dryRun: true,
    });
    expect(get.vars.path).toBe('/customers/summary');
    const result = get.plan.apply();
    expect(result.inserted).not.toContain(SERVER_GEN_PATHS.bodyTest);
    const patch = planServerRoute(context(memoryFs(customerFiles())), {
      id: 'customers.flag',
      verb: 'PATCH',
      permission: { module: 'item' },
      dryRun: true,
    });
    expect(patch.notes.join('\n')).toContain('ETag');
  });

  test('penolakan: id sudah ada, grup tak ada, jalur bentrok, modul tak ditemukan, modul berlokasi', () => {
    const fresh = () => context(memoryFs(customerFiles()));
    const base = { verb: 'POST' as const, permission: { module: 'item' }, dryRun: true };
    expect(() => planServerRoute(fresh(), { ...base, id: 'customers.list' })).toThrow(/sudah ada/);
    expect(() => planServerRoute(fresh(), { ...base, id: 'bukanGrup.aksi' })).toThrow(
      /belum ada di API_GROUP_VERSIONS/,
    );
    expect(() =>
      planServerRoute(fresh(), { ...base, id: 'customers.baru', path: '/customers/{id}/restore' }),
    ).toThrow(/sudah dipakai/);
    expect(() => planServerRoute(fresh(), { ...base, id: 'items.baru' })).toThrow(
      /Folder modul server/,
    );
    expect(() =>
      planServerRoute(fresh(), {
        ...base,
        id: 'customers.xx',
        permission: { module: 'handover' },
      }),
    ).toThrow(/berlokasi/);
    expect(() => planServerRoute(fresh(), { ...base, id: 'salah' })).toThrow(UsageError);
    expect(() =>
      planServerRoute(fresh(), { ...base, id: 'customers.yy', path: '/customers/{orderId}/yy' }),
    ).toThrow(/tidak sah/);
  });
});

describe('nama tabel yang sudah dipakai ditolak sebelum merencanakan', () => {
  const plan = (name: string, extra: Partial<Parameters<typeof planServerModule>[1]> = {}) =>
    planServerModule(context(memoryFs(realFiles())), {
      name: parseName(name, 'x'),
      softDelete: false,
      permission: { module: 'sticker' },
      dryRun: true,
      ...extra,
    });

  const rejection = async (promise: Promise<unknown>): Promise<CliError> => {
    const error = await promise.then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(CliError);
    return error as CliError;
  };

  test('setting: tabel settings sengaja dipertahankan seed dan dibuat migrasi', async () => {
    const error = await rejection(plan('setting', { permission: { module: 'access' } }));
    expect(error.message).toContain('tabel "settings"');
    expect(error.message).toContain('SEED_KEPT_TABLES');
    expect(error.message).toContain('server/migrations/0001_baseline.sql');
    expect(error.hints.join('\n')).toContain('--plural');
  });

  test('counter dan rate-limit: tabel counters dan rate_limits sudah ada', async () => {
    for (const [name, table] of [
      ['counter', 'counters'],
      ['rate-limit', 'rate_limits'],
    ] as const) {
      const error = await rejection(plan(name));
      expect(error.message, name).toContain(`tabel "${table}"`);
      expect(error.message, name).toContain('RESET_TABLES');
      expect(error.hints.join('\n'), name).toContain('--plural');
    }
  });

  test('tabel yang dibuat migrasi lalu dihapus belakangan tetap ditolak (sync_state)', async () => {
    const error = await rejection(plan('sinkron', { plural: parseName('sync-state', 'x') }));
    expect(error.message).toContain('tabel "sync_state"');
    expect(error.message).toContain('0001_baseline.sql');
  });

  test('tabel yang hanya ada di migrasi (belum di daftar seed) juga ditolak, huruf dan backtick apa pun', async () => {
    const files = realFiles();
    files[at('server/migrations/0999_lain.sql')] =
      'create table `Gudang_Datas` (id INT);\nALTER TABLE x RENAME TO arsip_datas;\n';
    for (const plural of ['gudang-data', 'arsip-data']) {
      await expect(
        planServerModule(context(memoryFs(files)), {
          name: parseName('contoh', 'x'),
          plural: parseName(`${plural}s`, 'x'),
          softDelete: false,
          permission: { module: 'sticker' },
          dryRun: true,
        }),
        plural,
      ).rejects.toThrow(/sudah dibuat migrasi server\/migrations\/0999_lain\.sql/);
    }
  });

  test('CREATE TABLE di dalam komentar atau string bukan tabel', async () => {
    const files = realFiles();
    files[at('server/migrations/0999_lain.sql')] = [
      "-- CREATE TABLE IF NOT EXISTS widgets (komentar baris, dengan tanda ' ganjil)",
      '/* CREATE TABLE widgets',
      '   (komentar blok) */',
      "SELECT 'CREATE TABLE widgets';",
      '# CREATE TABLE widgets',
      '',
    ].join('\n');
    const built = await planServerModule(context(memoryFs(files)), {
      name: WIDGET,
      softDelete: false,
      permission: { module: 'sticker' },
      dryRun: true,
    });
    expect(built.created.length).toBe(7);
  });

  test('--no-migration: tabel yang sudah ada tetap ditolak; nama yang bebas diterima', async () => {
    for (const [name, table, permission] of [
      ['setting', 'settings', 'access'],
      ['counter', 'counters', 'sticker'],
    ] as const) {
      const error = await rejection(
        plan(name, { migration: false, permission: { module: permission } }),
      );
      expect(error.message, name).toContain(`tabel "${table}"`);
      const hints = error.hints.join(' | ');
      expect(hints, name).toContain('--plural');
      expect(hints, name).toContain(`make:migration tabel_${table}`);
    }
    const fresh = await plan('widget', { migration: false });
    expect(fresh.notes.join(' | ')).toContain('ditulis SESUDAH perintah ini');
  });
});

describe('kata cadangan MariaDB sebagai nama tabel ditolak', () => {
  const cases: Array<[name: string, plural: string | undefined, table: string]> = [
    ['line', undefined, 'lines'],
    ['row', undefined, 'rows'],
    ['kunci', 'keys', 'keys'],
    ['kunci', 'key', 'key'],
    ['daftar', 'index', 'index'],
    ['meja', 'table', 'table'],
    ['urutan', 'order', 'order'],
    ['kelompok', 'group', 'group'],
    ['pilihan', 'select', 'select'],
    ['opsi', 'option', 'option'],
    ['basis', 'databases', 'databases'],
  ];
  for (const [name, plural, table] of cases) {
    test(`${name}${plural ? ` --plural ${plural}` : ''} -> ${table}`, async () => {
      const promise = planServerModule(context(memoryFs(realFiles())), {
        name: parseName(name, 'x'),
        ...(plural ? { plural: parseName(plural, 'x') } : {}),
        softDelete: false,
        permission: { module: 'sticker' },
        dryRun: true,
      });
      await expect(promise).rejects.toThrow(UsageError);
      await expect(promise).rejects.toThrow(
        new RegExp(`"${table}" adalah kata cadangan MariaDB.*--plural`),
      );
    });
  }

  test('nama gabungan yang memuat kata cadangan tetap boleh', async () => {
    const built = await planServerModule(context(memoryFs(realFiles())), {
      name: parseName('orderLine', 'x'),
      softDelete: false,
      permission: { module: 'sticker' },
      dryRun: true,
    });
    expect(built.vars.pluralSnake).toBe('order_lines');
  });
});

describe('titik sambung tahan dipakai berulang', () => {
  // Nama yang tak mungkin dipakai modul sungguhan: contoh di bantuan perintah (mis. vendor) bisa saja dibuat orang, dan
  // tes ini memakai salinan berkas nyata.
  const NAMES = ['contohAlfa', 'contohBeta', 'contohGama'];

  for (const soft of [true, false]) {
    test(`make:module tiga kali berurutan (${soft ? 'dengan' : 'tanpa'} soft delete): tanpa langkah manual titik sambung`, async () => {
      const fs = memoryFs(realFiles());
      for (const raw of NAMES) {
        const built = await planServerModule(context(fs), {
          name: parseName(raw, 'x'),
          softDelete: soft,
          permission: { module: 'sticker' },
          dryRun: false,
        });
        const result = built.plan.apply();
        expect(anchorProblemsOf(result.manual), raw).toEqual([]);
        expect(uniq(result.inserted), raw).toEqual(uniq(built.touched));
        expect(result.already, raw).toEqual([]);
      }
      const read = (rel: string) => fs.files.get(at(rel)) as string;
      const tables = ['contoh_alfas', 'contoh_betas', 'contoh_gamas'];
      for (const table of tables) {
        expect(read(SERVER_GEN_PATHS.seedData)).toContain(`  '${table}',\n`);
      }
      for (const group of NAMES.map((raw) => `${raw}s`)) {
        expect(read(SERVER_GEN_PATHS.contract)).toContain(`'${group}.save'`);
        expect(read(SERVER_GEN_PATHS.api)).toContain(`'${group}.save'`);
        expect(read(SERVER_GEN_PATHS.apiVersions)).toContain(`  ${group}: { latest: 1,`);
        expect(read(SERVER_GEN_PATHS.apiTest)).toContain(`'${group}.save'`);
        expect(read(SERVER_GEN_PATHS.bodyTest)).toContain(`'${group}.save'`);
      }
      for (const folder of NAMES) {
        expect(read(SERVER_GEN_PATHS.routes)).toContain(`    ...${folder}Routes(),\n`);
      }
      if (!soft) return;
      // Ketiga tabel ada DI DALAM larik SOFT_DELETE_TABLES, sesudah entri lama, urut pembuatan.
      const entriesOf = (source: string) => {
        const found = /export const SOFT_DELETE_TABLES = \[([\s\S]*?)\n\] as const;/.exec(source);
        const list = found?.[1] ?? '';
        return [...list.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
      };
      const before = entriesOf(realFiles()[at(SERVER_GEN_PATHS.softDelete)] as string);
      expect(entriesOf(read(SERVER_GEN_PATHS.softDelete))).toEqual([...before, ...tables]);
      // Entri EXEMPT berada di dalam objek SOFT_DELETE_EXEMPT.
      const exempt = /export const SOFT_DELETE_EXEMPT[^\n]*\{\n([\s\S]*?)\n\};/.exec(
        read(SERVER_GEN_PATHS.softDeletePending),
      )?.[1] as string;
      for (const table of tables) expect(exempt).toContain(`#${table}@`);
    });
  }

  test('entri SOFT_DELETE_EXEMPT tidak salah masuk ke objek lain yang ditulis sesudahnya', async () => {
    const files = realFiles();
    const pendingPath = at(SERVER_GEN_PATHS.softDeletePending);
    files[pendingPath] =
      `${files[pendingPath]}\nexport const LAIN: Record<string, string> = {\n  a: 'b',\n};\n`;
    const fs = memoryFs(files);
    const built = await planServerModule(context(fs), {
      name: WIDGET,
      softDelete: true,
      permission: { module: 'sticker' },
      dryRun: false,
    });
    expect(anchorProblemsOf(built.plan.apply().manual)).toEqual([]);
    const text = fs.files.get(pendingPath) as string;
    expect(text.indexOf('#widgets@')).toBeLessThan(text.indexOf('export const LAIN'));
  });

  test('make:route tiga kali berurutan di modul yang sama', () => {
    const files = realFiles(['server/src/modules/customer/routes.ts']);
    // Berkas shared modul (tiruan) agar jalur sisipan di akhir berkas ikut teruji berulang.
    files[at('shared/customer.ts')] = 'export const A = 1;\n';
    const fs = memoryFs(files);
    for (const action of ['archive', 'merge', 'flag']) {
      const built = planServerRoute(context(fs), {
        id: `customers.${action}`,
        verb: 'POST',
        permission: { module: 'item' },
        dryRun: false,
      });
      const result = built.plan.apply();
      expect(anchorProblemsOf(result.manual), action).toEqual([]);
      expect(uniq(result.inserted), action).toEqual(uniq(built.touched));
    }
    const routes = fs.files.get(at('server/src/modules/customer/routes.ts')) as string;
    for (const action of ['archive', 'merge', 'flag']) {
      expect(routes).toContain(`    'customers.${action}': {`);
    }
  });
});

describe('akhiran baris CRLF', () => {
  // Huruf awal "c": entri API_GROUP_VERSIONS-nya disisipkan di TENGAH abjad (titik sambung berupa baris berkas).
  const CONTOH = parseName('contohCrlf', 'x');
  const crlfLoader = (relative: string) =>
    realTemplateLoader(relative).replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');

  for (const variant of [
    { label: 'berkas tujuan CRLF, templat LF', files: true, templates: false },
    { label: 'berkas tujuan LF, templat CRLF', files: false, templates: true },
    { label: 'keduanya CRLF', files: true, templates: true },
  ]) {
    for (const soft of [false, true]) {
      test(`${variant.label} (${soft ? 'soft delete' : 'biasa'})`, async () => {
        const fs = memoryFs(variant.files ? toCrlf(realFiles()) : realFiles());
        const built = await planServerModule(
          context(fs),
          { name: CONTOH, softDelete: soft, permission: { module: 'item' }, dryRun: false },
          variant.templates ? crlfLoader : realTemplateLoader,
        );
        const result = built.plan.apply();
        expect(anchorProblemsOf(result.manual)).toEqual([]);
        expect(uniq(result.inserted)).toEqual(uniq(built.touched));
        expect(result.inserted).toContain(SERVER_GEN_PATHS.apiVersions);
        for (const rel of built.created) {
          const content = fs.files.get(at(rel)) as string;
          expect(content, rel).not.toContain('@@');
          expect(content, rel).not.toContain('\r');
        }
        // Berkas yang disisipi mempertahankan akhiran baris aslinya, tanpa campuran.
        for (const rel of uniq(result.inserted)) {
          const content = fs.files.get(at(rel)) as string;
          if (variant.files) expect(hasBareLf(content), rel).toBe(false);
          else expect(content, rel).not.toContain('\r');
        }
      });
    }
  }

  test('make:route dengan berkas tujuan dan templat CRLF', () => {
    const fs = memoryFs(toCrlf(realFiles(['server/src/modules/customer/routes.ts'])));
    const built = planServerRoute(
      context(fs),
      { id: 'customers.archive', verb: 'POST', permission: { module: 'item' }, dryRun: false },
      crlfLoader,
    );
    const result = built.plan.apply();
    expect(anchorProblemsOf(result.manual)).toEqual([]);
    for (const rel of built.created) {
      const content = fs.files.get(at(rel)) as string;
      expect(content, rel).not.toContain('@@');
      expect(content, rel).not.toContain('\r');
    }
    for (const rel of uniq(result.inserted)) {
      expect(hasBareLf(fs.files.get(at(rel)) as string), rel).toBe(false);
    }
  });

  test('applyTags mengenali penanda pada templat CRLF', () => {
    expect(
      applyTags('a\r\n  @@loc: b\r\n  @@glob: c\r\n@@loc:\r\nd', { loc: true, glob: false }),
    ).toBe('a\n  b\n\nd');
  });

  test('urutan abjad API_GROUP_VERSIONS sama untuk sumber LF dan CRLF', () => {
    const source = readFileSync(join(ROOT_DIR, SERVER_GEN_PATHS.apiVersions), 'utf8').replaceAll(
      '\r\n',
      '\n',
    );
    const crlf = source.replaceAll('\n', '\r\n');
    expect(groupVersionsInsertion(crlf, 'customers')).toEqual(
      groupVersionsInsertion(source, 'customers'),
    );
  });
});
