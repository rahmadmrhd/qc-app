// `bun run qc make:route <modul> <aksi> --verb ...`: SATU rute REST baru lintas lapis di modul yang sudah ada: kontrak
// (`ApiContract`), `API_ROUTES`, validator + handler (stub), tes izin, potret kontrak, dan query/mutation web. Perencananya
// `planServerRoute` (gen/server.ts) dan `planWebQuery` (gen/web.ts) dalam satu rencana; id yang sudah ada ditolak
// (perubahan yang merusak = id baru `@2`, ditulis manual menurut kebijakan versi API).

import { join } from 'node:path';
import type { Level } from '../../../shared/permissions';
import { finish, printSteps, runPostApply } from '../gen/apply';
import {
  planServerRoute,
  pluralizeName,
  registeredGroups,
  SERVER_GEN_PATHS,
  type ServerRouteInput,
} from '../gen/server';
import { planWebQuery, queryKindOfVerb } from '../gen/web';
import { DRY_RUN_OPTION } from '../lib/args';
import { printPlan } from '../lib/files';
import { type Name, parseName } from '../lib/names';
import { listModules, PATHS } from '../lib/project';
import { CliError, type Command, type Context, UsageError } from '../lib/types';

const VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const LEVELS = ['view', 'edit', 'manage'] as const;
const NAME_MAX = 40;

/** Berkas TypeScript (bukan tes) di folder modul server yang mendefinisikan tabel rute. */
function routeSources(ctx: Context, folder: string): Array<{ file: string; text: string }> {
  const dir = join(ctx.root, PATHS.serverModulesDir, folder);
  return ctx.fs
    .readDir(dir)
    .filter(
      (entry) => !entry.isDir && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts'),
    )
    .map((entry) => ({ file: entry.name, text: ctx.fs.readFile(join(dir, entry.name)) }));
}

function groupsIn(ctx: Context, folder: string, registered: ReadonlySet<string>): string[] {
  const found = new Set<string>();
  for (const { text } of routeSources(ctx, folder)) {
    if (!text.includes('RouteTable')) continue;
    for (const match of text.matchAll(/'([a-z][A-Za-z0-9]*)\.[a-z][A-Za-z0-9]*':\s*\{/g)) {
      const group = match[1] as string;
      if (registered.has(group)) found.add(group);
    }
  }
  return [...found].sort();
}

export interface RouteTarget {
  /** Folder di server/src/modules. */
  folder: string;
  /** Awalan id REST. */
  group: string;
}

/** `<modul>` boleh nama folder modul server (`customer`) atau nama grup rute (`stickerTypes`). */
export function resolveTarget(ctx: Context, name: Name): RouteTarget {
  const versions = join(ctx.root, SERVER_GEN_PATHS.apiVersions);
  const registered = registeredGroups(ctx.fs.exists(versions) ? ctx.fs.readFile(versions) : null);
  const folders = listModules(ctx.fs, ctx.root).server;
  const plural = pluralizeName(name).camel;
  const folder = [name.camel, name.kebab].find((candidate) => folders.includes(candidate));
  if (folder !== undefined) {
    const groups = groupsIn(ctx, folder, registered);
    const preferred = [name.camel, plural].find((candidate) => groups.includes(candidate));
    if (preferred !== undefined) return { folder, group: preferred };
    // Id tiga bagian (`access.users.list`) tidak didukung perencana; jangan diam-diam memilih grup lain di folder itu.
    const nested = routeSources(ctx, folder).some((s) =>
      /'[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*':\s*\{/.test(s.text),
    );
    if (nested) {
      throw new UsageError(
        `Modul "${folder}" memakai id rute tiga bagian (mis. ${folder}.users.list) yang belum didukung generator: tulis rute itu manual (docs/adding-a-module.md)${groups.length > 0 ? `, atau sebut grup dua bagian sebagai <modul>: ${groups.join(', ')}` : ''}.`,
      );
    }
    if (groups.length === 1) return { folder, group: groups[0] as string };
    if (groups.length > 1) {
      throw new UsageError(
        `Modul "${folder}" punya beberapa grup rute: ${groups.join(', ')}. Sebut grupnya sebagai <modul>, mis. bun run qc make:route ${groups[0]} <aksi> --verb POST.`,
      );
    }
  }
  const group = [name.camel, plural].find((candidate) => registered.has(candidate));
  const owners =
    group === undefined ? [] : folders.filter((f) => groupsIn(ctx, f, registered).includes(group));
  if (group === undefined || owners.length !== 1) {
    throw new CliError(
      `Modul atau grup rute "${name.camel}" tidak ditemukan di ${PATHS.serverModulesDir}.`,
      [
        `Modul yang ada: ${folders.join(', ')}.`,
        'Untuk modul baru pakai bun run qc make:module <nama>.',
      ],
    );
  }
  return { folder: owners[0] as string, group };
}

/** Kunci izin yang dipakai rute grup itu; hanya dipakai bila semuanya menunjuk SATU kunci. */
export function permissionsOfGroup(ctx: Context, target: RouteTarget): string[] {
  const sources = routeSources(ctx, target.folder);
  const pattern = new RegExp(
    `'${target.group}\\.[A-Za-z0-9]+':\\s*\\{\\s*permission:\\s*\\{\\s*module:\\s*(?:'([a-z]+)'|([A-Z][A-Z0-9_]*))`,
    'g',
  );
  const keys = new Set<string>();
  for (const { text } of sources) {
    for (const match of text.matchAll(pattern)) {
      if (match[1] !== undefined) {
        keys.add(match[1]);
        continue;
      }
      const constant = new RegExp(`const ${match[2]}(?::[^=\\n]+)?\\s*=\\s*'([a-z]+)'`);
      const value = sources.map((s) => constant.exec(s.text)?.[1]).find((v) => v !== undefined);
      // Konstanta yang nilainya tak ditemukan di folder ini membuat tebakan tidak aman.
      keys.add(value ?? `?${match[2]}`);
    }
  }
  return [...keys].sort();
}

function parsePath(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (/^[A-Za-z]:/.test(raw)) {
    throw new UsageError(
      `--path "${raw}" tampak seperti jalur Windows: Git Bash mengubah argumen berawalan "/". Tulis tanpa garis miring awal, mis. --path customers/{id}/arsip.`,
    );
  }
  return raw.startsWith('/') ? raw : `/${raw}`;
}

const command: Command = {
  name: 'make:route',
  summary:
    'Membuat satu rute REST baru (kontrak, tabel rute, handler, tes, query web) di modul yang ada.',
  usage:
    'bun run qc make:route <modul> <aksi> --verb GET|POST|PUT|PATCH|DELETE [--path /jalur] [--permission kunci] [--level view|edit|manage] [--status 201] [--no-web] [--dry-run]',
  options: [
    {
      name: 'verb',
      type: 'string',
      valueName: 'VERBA',
      description: `Wajib: ${VERBS.join(', ')}.`,
    },
    {
      name: 'path',
      type: 'string',
      valueName: '/jalur',
      description:
        'Jalur REST di bawah /api/v1; hanya parameter {id}. Bawaan: /<grup>/{id}/<aksi> (GET dan DELETE tanpa {id}).',
    },
    {
      name: 'permission',
      type: 'string',
      valueName: 'kunci',
      description:
        'Kunci izin. Bawaan: kunci yang dipakai semua rute grup itu; bila tidak seragam, wajib diisi.',
    },
    {
      name: 'level',
      type: 'string',
      valueName: 'view|edit|manage',
      description: 'Level izin. Bawaan: view untuk GET, edit untuk verba lain.',
    },
    {
      name: 'status',
      type: 'string',
      valueName: '2xx',
      description: 'Kode sukses selain 200 (mis. 201).',
    },
    { name: 'no-web', type: 'boolean', description: 'Tanpa query/mutation di web.' },
    DRY_RUN_OPTION,
  ],
  examples: [
    'bun run qc make:route customer arsip --verb POST --level manage --dry-run',
    'bun run qc make:route customer ringkasan --verb GET',
    'bun run qc make:route stickerTypes urutkan --verb POST --path sticker-types/urutkan',
  ],
  async run(ctx) {
    const [rawModule, rawAction, extra] = ctx.args.positionals;
    if (extra !== undefined) throw new UsageError(`Argumen berlebih: ${extra}`);
    const name = parseName(rawModule, 'nama modul', NAME_MAX);
    if (rawAction?.includes('@')) {
      throw new UsageError(
        `Id berversi ("${rawAction}") tidak dibuat generator. Perubahan yang merusak kompatibilitas = id baru "<grup>.<aksi>@2" yang ditulis manual menurut kebijakan versi API (CLAUDE.md, "Kebijakan versi API").`,
      );
    }
    const action = parseName(rawAction, 'nama aksi', NAME_MAX);
    const verb = ctx.args.string('verb')?.toUpperCase();
    if (verb === undefined || !(VERBS as readonly string[]).includes(verb)) {
      throw new UsageError(`--verb wajib diisi dengan salah satu dari: ${VERBS.join(', ')}`);
    }
    const level = ctx.args.string('level');
    if (level !== undefined && !(LEVELS as readonly string[]).includes(level)) {
      throw new UsageError(`--level harus salah satu dari: ${LEVELS.join(', ')}`);
    }
    const rawStatus = ctx.args.string('status');
    if (rawStatus !== undefined && !/^2\d\d$/.test(rawStatus)) {
      throw new UsageError('--status harus kode sukses 2xx.');
    }
    const path = parsePath(ctx.args.string('path'));
    const dryRun = ctx.args.flag('dry-run');

    const target = resolveTarget(ctx, name);
    const id = `${target.group}.${action.camel}`;
    let permission = ctx.args.string('permission');
    const derived = permission === undefined;
    if (permission === undefined) {
      const keys = permissionsOfGroup(ctx, target);
      if (keys.length !== 1 || keys[0]?.startsWith('?')) {
        throw new UsageError(
          `Izin untuk "${id}" tidak dapat diturunkan dengan pasti dari rute grup ${target.group} (${keys.length === 0 ? 'tidak ada yang terbaca' : keys.join(', ')}). Isi --permission <kunci>.`,
        );
      }
      permission = keys[0] as string;
    }

    const server = planServerRoute(ctx, {
      id,
      verb: verb as ServerRouteInput['verb'],
      permission: { module: permission, ...(level !== undefined ? { level: level as Level } : {}) },
      module: target.folder,
      ...(path !== undefined ? { path } : {}),
      ...(rawStatus !== undefined ? { status: Number(rawStatus) } : {}),
      dryRun,
    });

    if (!ctx.args.flag('no-web')) {
      const webModules = listModules(ctx.fs, ctx.root).web;
      const kebab = parseName(target.folder, 'nama modul').kebab;
      const folder = [kebab, name.kebab].find((candidate) => webModules.includes(candidate));
      if (folder === undefined) {
        server.plan.note(
          `Query web tidak dibuat: tidak ada web/src/modules/${kebab}. Tambahkan sendiri queryOptions atau mutation untuk api('${id}', ...).`,
        );
      } else {
        planWebQuery(
          ctx,
          {
            module: parseName(folder, 'nama modul'),
            apiId: id,
            kind: queryKindOfVerb(verb),
            contractPlanned: true,
          },
          server.plan,
        );
      }
    }

    // Berkas rute grup yang bukan routes.ts: entri tetap disisipkan ke routes.ts, jadi beri tahu.
    const definedIn = routeSources(ctx, target.folder)
      .filter(
        (s) =>
          s.file !== 'routes.ts' &&
          s.text.includes('RouteTable') &&
          s.text.includes(`'${target.group}.`),
      )
      .map((s) => s.file);
    if (definedIn.length > 0) {
      server.plan.note(
        `Grup ${target.group} juga didefinisikan di server/src/modules/${target.folder}/${definedIn.join(', ')}; entri baru ditaruh di routes.ts. Pindahkan (beserta impornya) bila lebih cocok di sana.`,
      );
    }

    const result = server.plan.apply();
    printPlan(ctx.out, result);
    ctx.out.line();
    ctx.out.line(
      `Rute ${id}: ${verb} /api/v1${server.vars.path}, izin ${server.vars.module}:${server.vars.level}${derived ? ' (kunci diturunkan dari rute grup itu; ganti dengan --permission bila salah)' : ''}.`,
    );
    const failed = await runPostApply(ctx, result);
    printSteps(ctx.out, [
      `Isi validator dan fungsi di server/src/modules/${target.folder}/${action.kebab}.ts (sekarang stub yang menjawab INTERNAL), sesuaikan tipe input dan hasilnya, lalu lengkapi ${action.kebab}.rest.test.ts.`,
      'Selesaikan langkah manual di atas (mis. union Pick<RouteTable, ...> pada routes.ts, batas muatan di server/src/http/body.test.ts).',
      'bun run qc sync (potret kontrak shared/api-contract.snapshot.json ikut di-commit).',
      'bun run qc check:fast (typecheck, Biome, penjaga arsitektur; tanpa DB).',
      `bun run qc make:changelog both -m "feat(${parseName(target.folder, 'nama modul').kebab}): rute ${action.words.join(' ')}"`,
      `Tes yang butuh DB: bun run --cwd server test src/modules/${target.folder}/${action.kebab}.rest.test.ts`,
    ]);
    return finish(ctx.out, failed);
  },
};

export default command;
