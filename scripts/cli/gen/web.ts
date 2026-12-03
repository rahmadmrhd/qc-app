// Generator sisi WEB untuk CLI `bun run qc`. Berkas ini hanya MERENCANAKAN (mengembalikan `Plan` dari `lib/files.ts`);
// yang menulis ke disk (atau tidak, bila `--dry-run`) adalah pemanggilnya lewat `plan.apply()`. Perintah yang memakainya:
// `make:page`, `make:component` (milik berkas ini) dan, oleh perangkai, `make:module` dan `make:route`.
//
// Ekspor dan bentuk masukannya:
//
//   planWebModule(ctx, input: WebModuleInput, plan?)  -> WebOutcome
//     Modul web lengkap `web/src/modules/<kebab>/{queries.ts, schemas.ts, components/*}` + rute
//     `web/src/routes/_app/<kebab>/{index, new, $<camel>Id/index, $<camel>Id/edit}.tsx`, butir menu di
//     `web/src/app/navigation.ts` dan satu baris per rute di tabel `ROUTE_KINDS` pada
//     `web/src/app/route-meta-coverage.test.ts`. Masukan: `name` (Name dari parseName), `permission` (ModuleKey yang
//     dipakai rute: modul baru TANPA izin baru memakai modul izin yang ada), dan opsional `label`, `navGroup`
//     (grup NAV_GROUPS; bawaan "Data Master"), `icon` (HARUS sudah diimpor di navigation.ts, selain itu butir menu memakai
//     ikon `Package` dan hasilnya memuat catatan untuk menggantinya), `apiGroup` (awalan id REST; bawaan `<camel>s`, jadi
//     `gadgets.list|get|save`), `dtoName` (bawaan `<Pascal>Dto`), `saveInputName` (bawaan `Save<Pascal>Input`),
//     `menuLabel` (label butir menu; bawaan nama berhuruf kapital), `typesModule` (asal DTO dan SaveXInput; bawaan
//     `@shared/contract`), `hasStatus` (bawaan true; false = DTO tanpa `status`, tanpa lencana status),
//     `contractPlanned` (true = kontrak dibuat dalam rencana yang sama, jadi tidak diperingatkan "belum ada"), `dryRun`.
//     Yang DIANDAIKAN ada di shared/: id REST `<apiGroup>.list|get|save`, DTO `{ id, name, status, createdAt, updatedAt }`
//     (tanpa `status` bila `hasStatus` false), dan `SaveXInput` ({ id?, name }); bila belum ada, hasilnya memuat
//     peringatan dan typecheck web akan gagal sampai ada.
//
//   planWebPage(ctx, input: WebPageInput, plan?)       -> WebOutcome
//     Satu halaman baru di modul web yang sudah ada: `kind` = list | view | form. Masukan: `module` (Name, folder
//     web/src/modules/<module> atau web/src/routes/_app/<module> harus ada), `page` (Name), `kind`, opsional `title`,
//     `permission` (bawaan: dibaca dari rute `index.tsx` modul itu), `dryRun`.
//
//   planWebComponent(ctx, input: WebComponentInput, plan?) -> WebOutcome
//     Komponen kecil `web/src/modules/<module>/components/<kebab>.tsx` + tes vitest (`withTest`, bawaan true).
//
//   planWebQuery(ctx, input: WebQueryInput, plan?)     -> WebOutcome
//     Menambahkan query/mutation untuk SATU id REST ke `web/src/modules/<module>/queries.ts` (dibuat bila belum ada).
//     Masukan: `module` (Name), `apiId` ("grup.metode", tanpa akhiran versi), `kind` ("query" | "mutation";
//     `queryKindOfVerb` memetakan verba HTTP), opsional `contractPlanned`, `dryRun`. Fungsi bernama `<grupMetode>QueryOptions` atau
//     `use<GrupMetode>`; impor yang kurang pada queries.ts yang sudah ada disisipkan di atas impor pertamanya (bila tidak
//     ada impor sama sekali, menjadi langkah manual). Galat bila fungsi itu sudah diekspor.
//
//   WebOutcome = { plan, created, nextSteps, warnings }. `plan` BELUM diterapkan; `created` = berkas baru (jalur relatif);
//   `nextSteps` = langkah lanjutan yang harus dicetak (pembangkitan pohon rute, typecheck, biome, changelog);
//   `warnings` = hal yang menurut pembaca berkas perlu dicek. `printWebOutcome(out, outcome)` mencetaknya (setelah
//   `printPlan`); `applyAndPrint(ctx, outcome)` menerapkan, mencetak, dan mengembalikan kode keluar 0.
//
//   Ekspor pendukung: `routeTreeSteps(berkas)` (teks langkah lanjutan), `modulePermissionOf(ctx, kebab)`, `readTemplate`,
//   `NAV_GROUP_LABELS`, `DEFAULT_NAV_ICON`, `WEB_PAGE_KINDS`. Galat masukan dilempar sebagai `CliError`; nama dari
//   pengguna harus lewat `parseName` dulu.
//
// Menggabungkan beberapa rencana (argumen `plan?`): sisipan berantai ke berkas yang sama aman, dan `dryRun` mengikuti plan
// yang diberikan. TETAPI semua perencana membaca keadaan dari DISK, bukan dari plan: `planWebPage`, `planWebComponent`,
// dan `planWebQuery` untuk modul yang baru direncanakan `planWebModule` hanya jalan setelah rencana modul itu diterapkan
// (modul hasil `planWebModule` sudah punya list/get/save, jadi biasanya tak perlu `planWebQuery`).
//
// Pohon rute: berkas ini tidak menulis web/src/routeTree.gen.ts. Setelah `apply()`, panggil
// `regenerateRouteTree(join(ctx.root, 'web'))` dari `./route-tree` (menulis ke disk sungguhan, jadi jangan dipanggil dari
// tes ber-filesystem memori), atau biarkan pengguna menjalankan langkah yang dicetak `routeTreeSteps`.
//
// Batas yang disengaja: ikon menu yang belum diimpor navigation.ts tidak diimpor otomatis (generator tidak dapat
// memastikan nama ikon itu ada di lucide-react); butirnya memakai `Package` dan hasilnya memuat peringatan.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPlan, type Plan, printPlan, toLf } from '../lib/files';
import { type Name, toName } from '../lib/names';
import { render } from '../lib/render';
import { CliError, type Context, type Output } from '../lib/types';
import { applyTags } from './server';

const TEMPLATES_DIR = join(import.meta.dir, '..', 'templates', 'web');

/** Isi templat dari `scripts/cli/templates/web/<rel>` (diseragamkan ke LF). Templat adalah bagian repo, bukan masukan pengguna. */
export function readTemplate(rel: string): string {
  return toLf(readFileSync(join(TEMPLATES_DIR, rel), 'utf8'));
}

/** Jenis halaman di tabel `ROUTE_KINDS` (web/src/app/route-meta-coverage.test.ts). */
export type PageKind = 'index' | 'view' | 'form-narrow' | 'form-default' | 'form-full' | 'other';

/** Grup di `NAV_GROUPS` (web/src/app/navigation.ts) yang bernama; grup pertama (Beranda) tak bernama dan tak ditawarkan. */
export const NAV_GROUP_LABELS = [
  'Operasional',
  'Data Master',
  'Stiker & Dokumen',
  'Laporan',
  'Pengaturan',
] as const;
export type NavGroupLabel = (typeof NAV_GROUP_LABELS)[number];

export const DEFAULT_NAV_ICON = 'Package';

export interface WebOutcome {
  /** Rencana yang BELUM diterapkan (pemanggil menjalankan `plan.apply()`). */
  plan: Plan;
  /** Berkas baru yang direncanakan (jalur relatif, garis miring maju). */
  created: string[];
  /** Langkah lanjutan untuk dicetak setelah rencana diterapkan. */
  nextSteps: string[];
  /** Peringatan hasil pemeriksaan berkas yang ada (mis. id REST atau izin belum ditemukan). */
  warnings: string[];
}

const PATHS = {
  modules: 'web/src/modules',
  routes: 'web/src/routes/_app',
  rootRoutes: 'web/src/routes',
  navigation: 'web/src/app/navigation.ts',
  routeMeta: 'web/src/app/route-meta-coverage.test.ts',
  permissions: 'shared/permissions.ts',
  contract: 'shared/contract.ts',
} as const;

// Kata cadangan JavaScript/TypeScript dan nama rute: nama modul/halaman menjadi identifier (camel) dan segmen path.
const RESERVED_IDENTIFIERS = new Set([
  'arguments',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'eval',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);
const RESERVED_SEGMENTS = new Set(['index', 'new', 'edit', 'api', 'auth', 'sync', 'assets']);

const IDENTIFIER = /^[a-z][A-Za-z0-9]*$/;
const TYPE_NAME = /^[A-Z][A-Za-z0-9]*$/;
const PERMISSION = /^[a-z]+$/;

function title(words: readonly string[]): string {
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}
function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function checkName(name: Name, label: string): void {
  if (RESERVED_IDENTIFIERS.has(name.camel) || RESERVED_SEGMENTS.has(name.kebab)) {
    throw new CliError(
      `${label} "${name.kebab}" tidak boleh dipakai (kata cadangan atau nama rute yang sudah bermakna)`,
      ['Pilih nama lain, mis. tambahkan kata kedua ("daftar-tugas", bukan "new").'],
    );
  }
  if (!IDENTIFIER.test(name.camel)) {
    throw new CliError(
      `${label} "${name.kebab}" tidak dapat dijadikan nama identifier (${name.camel})`,
    );
  }
}

function readIfExists(ctx: Context, rel: string): string | null {
  const abs = join(ctx.root, rel);
  return ctx.fs.exists(abs) ? toLf(ctx.fs.readFile(abs)) : null;
}

function dirHasEntries(ctx: Context, rel: string): boolean {
  return ctx.fs.readDir(join(ctx.root, rel)).length > 0;
}

function webModuleExists(ctx: Context, kebab: string): boolean {
  return (
    dirHasEntries(ctx, `${PATHS.modules}/${kebab}`) ||
    dirHasEntries(ctx, `${PATHS.routes}/${kebab}`) ||
    ctx.fs.exists(join(ctx.root, `${PATHS.routes}/${kebab}.tsx`))
  );
}

/** Berkas rute di luar layout `/_app` yang sudah memakai path `/<kebab>` (mis. login.tsx, laporan.$token.tsx). */
function topLevelRouteFile(ctx: Context, kebab: string): string | undefined {
  return ctx.fs
    .readDir(join(ctx.root, PATHS.rootRoutes))
    .filter((entry) => !entry.isDir && !entry.name.includes('.test.'))
    .map((entry) => entry.name)
    .find((file) => file === `${kebab}.tsx` || file.startsWith(`${kebab}.`));
}

/** Langkah regenerasi pohon rute + verifikasi, untuk dicetak setelah berkas rute dibuat. */
export function routeTreeSteps(files: readonly string[]): string[] {
  // Jalur rute memuat `$`: dikutip agar shell tidak menganggapnya variabel.
  const biomeTargets = files
    .filter((file) => /\.(ts|tsx)$/.test(file))
    .map((file) => (file.includes('$') ? `'${file}'` : file))
    .join(' ');
  return [
    'Bangkitkan pohon rute (web/src/routeTree.gen.ts dibuat otomatis, jangan disunting tangan). Cara tercepat (sekitar 3 detik, keluarannya identik dengan plugin Vite): bun run scripts/cli/gen/route-tree.ts. Alternatif yang lebih lambat tetapi sekaligus menguji kelengkapan meta rute: bun run --cwd web test src/app/route-meta-coverage.test.ts (plugin membangkitkan pohon rute saat vitest mulai); atau bun run dev:web / bun run build:web. Berkas routeTree.gen.ts yang berubah ikut di-commit.',
    'Setelah itu: bun run --cwd web typecheck (tanpa langkah sebelumnya, createFileRoute dan to: "/..." gagal diketik karena pohon rute belum memuat rute baru).',
    biomeTargets === ''
      ? 'Rapikan: bunx biome check --write <berkas yang berubah>'
      : `Rapikan format dan urutan impor: bunx biome check --write ${biomeTargets}`,
    'Perubahan di web/ butuh fragmen changelog baru di server/changelog.d dan desktop/changelog.d: bun run qc make:changelog both -m "feat(area): ringkasan".',
  ];
}

function permissionWarnings(ctx: Context, permission: string): string[] {
  const source = readIfExists(ctx, PATHS.permissions);
  if (source === null) return [];
  const block = /export const MODULES = \[([\s\S]*?)\] as const/.exec(source)?.[1];
  if (block === undefined) return [];
  const keys = [...block.matchAll(/'([a-z]+)'/g)].map((match) => match[1]);
  if (keys.includes(permission)) return [];
  return [
    `Izin "${permission}" belum ada di MODULES (${PATHS.permissions}): typecheck web akan gagal. Pakai modul izin yang ada (${keys.join(', ')}) atau tambahkan kuncinya, lalu perhatikan web/src/modules/guide/catalog/module-coverage.test.ts (modul baru di MODULE_LINKS butuh panduan atau entri MODULES_WITHOUT_GUIDE_YET).`,
  ];
}

function contractWarnings(
  ctx: Context,
  ids: readonly string[],
  dtoNames: readonly string[],
): string[] {
  const source = readIfExists(ctx, PATHS.contract);
  if (source === null) return [];
  const missingIds = ids.filter((id) => !source.includes(`'${id}'`));
  const missingDtos = dtoNames.filter(
    (dto) => !new RegExp(`export (interface|type) ${dto}\\b`).test(source),
  );
  const warnings: string[] = [];
  if (missingIds.length > 0) {
    warnings.push(
      `Id REST belum ada di ${PATHS.contract} (dan ${'shared/api.ts'}): ${missingIds.join(', ')}. Halaman yang dibangkitkan memakainya lewat api(); typecheck web gagal sampai kontrak ada.`,
    );
  }
  if (missingDtos.length > 0) {
    warnings.push(`Tipe belum ada di ${PATHS.contract}: ${missingDtos.join(', ')}.`);
  }
  return warnings;
}

/** Baris baru tabel ROUTE_KINDS, tepat di bawah baris pembukanya. */
function routeKindInsert(
  plan: Plan,
  rows: ReadonlyArray<readonly [path: string, kind: PageKind]>,
): void {
  const snippet = rows.map(([path, kind]) => `  '${path}': '${kind}',`).join('\n');
  plan.insert(PATHS.routeMeta, {
    anchor: /^const ROUTE_KINDS: Record<string, PageKind> = \{$/m,
    position: 'after',
    snippet,
    manual: `Tambahkan ke tabel ROUTE_KINDS di ${PATHS.routeMeta}:\n${snippet}`,
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// (a) Modul web lengkap

export interface WebModuleInput {
  name: Name;
  /** Kunci izin (ModuleKey) yang dipakai semua rute modul ini, mis. `item`. */
  permission: string;
  /** Kata benda tunggal untuk teks UI, huruf kecil (bawaan: kata-kata nama). */
  label?: string;
  navGroup?: NavGroupLabel;
  /** Nama ikon lucide yang SUDAH diimpor di navigation.ts (selain itu dipakai `Package`). */
  icon?: string;
  /** Awalan id REST (bawaan `<camel>s`). */
  apiGroup?: string;
  dtoName?: string;
  saveInputName?: string;
  /** Label butir menu (bawaan: kata-kata nama berhuruf kapital). Pemanggil WAJIB memvalidasinya: masuk ke literal kode. */
  menuLabel?: string;
  /** Modul asal tipe DTO dan SaveXInput (bawaan `@shared/contract`). */
  typesModule?: string;
  /** DTO punya `status` aktif/nonaktif (bawaan true). */
  hasStatus?: boolean;
  /** Kontrak REST dibuat dalam rencana yang sama (belum ada di disk). */
  contractPlanned?: boolean;
  dryRun?: boolean;
}

function navigationIcons(ctx: Context): Set<string> | null {
  const source = readIfExists(ctx, PATHS.navigation);
  if (source === null) return null;
  const block = /import \{([^}]*)\} from 'lucide-react';/.exec(source)?.[1];
  if (block === undefined) return null;
  return new Set(
    block
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== '' && !part.startsWith('type ')),
  );
}

export function planWebModule(ctx: Context, input: WebModuleInput, existing?: Plan): WebOutcome {
  const { name } = input;
  checkName(name, 'nama modul');
  const permission = input.permission;
  if (!PERMISSION.test(permission)) {
    throw new CliError(`Kunci izin "${permission}" tidak sah (huruf kecil saja, mis. "item")`);
  }
  const apiGroup = input.apiGroup ?? `${name.camel}s`;
  const dto = input.dtoName ?? `${name.pascal}Dto`;
  const saveInput = input.saveInputName ?? `Save${name.pascal}Input`;
  if (!IDENTIFIER.test(apiGroup))
    throw new CliError(`apiGroup "${apiGroup}" tidak sah (camelCase, mis. "gadgets")`);
  if (!TYPE_NAME.test(dto)) throw new CliError(`dtoName "${dto}" tidak sah (PascalCase)`);
  if (!TYPE_NAME.test(saveInput))
    throw new CliError(`saveInputName "${saveInput}" tidak sah (PascalCase)`);
  const navGroup = input.navGroup ?? 'Data Master';
  if (!(NAV_GROUP_LABELS as readonly string[]).includes(navGroup)) {
    throw new CliError(`Grup menu "${navGroup}" tidak dikenal`, [
      `Pilihan: ${NAV_GROUP_LABELS.join(', ')}`,
    ]);
  }
  if (webModuleExists(ctx, name.kebab)) {
    throw new CliError(
      `Modul web "${name.kebab}" sudah ada (web/src/modules atau web/src/routes/_app)`,
      [
        'Untuk menambah halaman atau komponen ke modul yang ada: bun run qc make:page / make:component.',
      ],
    );
  }

  const clash = topLevelRouteFile(ctx, name.kebab);
  if (clash !== undefined) {
    throw new CliError(`Path /${name.kebab} sudah dipakai ${PATHS.rootRoutes}/${clash}`, [
      'Pilih nama modul lain.',
    ]);
  }

  const label = input.label ?? name.words.join(' ');
  const menuLabel = input.menuLabel ?? title(name.words);
  const hasStatus = input.hasStatus ?? true;
  const typesModule = input.typesModule ?? '@shared/contract';
  const vars: Record<string, string> = {
    kebab: name.kebab,
    camel: name.camel,
    pascal: name.pascal,
    constant: name.snake.toUpperCase(),
    label,
    Label: sentence(label),
    title: menuLabel,
    apiGroup,
    dto,
    saveInput,
    typesModule,
    permission,
    idParam: `${name.camel}Id`,
  };
  const flags = { status: hasStatus, nostatus: !hasStatus };

  const plan = existing ?? createPlan(ctx.fs, ctx.root, input.dryRun ?? false);
  const mod = `${PATHS.modules}/${name.kebab}`;
  const routes = `${PATHS.routes}/${name.kebab}`;
  const files: Array<[rel: string, template: string]> = [
    [`${mod}/queries.ts`, 'module/queries.ts.tpl'],
    [`${mod}/schemas.ts`, 'module/schemas.ts.tpl'],
    [`${mod}/components/${name.kebab}-table.tsx`, 'module/table.tsx.tpl'],
    [`${mod}/components/${name.kebab}-table.test.tsx`, 'module/table.test.tsx.tpl'],
    [`${mod}/components/${name.kebab}-view.tsx`, 'module/view.tsx.tpl'],
    [`${mod}/components/${name.kebab}-view.test.tsx`, 'module/view.test.tsx.tpl'],
    [`${mod}/components/${name.kebab}-form.tsx`, 'module/form.tsx.tpl'],
    [`${mod}/components/${name.kebab}-form-page.tsx`, 'module/form-page.tsx.tpl'],
    [`${routes}/index.tsx`, 'module/route-index.tsx.tpl'],
    [`${routes}/new.tsx`, 'module/route-new.tsx.tpl'],
    [`${routes}/$${vars.idParam}/index.tsx`, 'module/route-detail.tsx.tpl'],
    [`${routes}/$${vars.idParam}/edit.tsx`, 'module/route-edit.tsx.tpl'],
  ];
  for (const [rel, template] of files) {
    plan.create(rel, render(applyTags(readTemplate(template), flags, template), vars));
  }

  routeKindInsert(plan, [
    [`/${name.kebab}`, 'index'],
    [`/${name.kebab}/$${vars.idParam}`, 'view'],
    [`/${name.kebab}/new`, 'form-narrow'],
    [`/${name.kebab}/$${vars.idParam}/edit`, 'form-narrow'],
  ]);

  const warnings = [...permissionWarnings(ctx, permission)];
  const icons = navigationIcons(ctx);
  let icon = input.icon ?? DEFAULT_NAV_ICON;
  if (!TYPE_NAME.test(icon)) {
    throw new CliError(
      `Nama ikon "${icon}" tidak sah (PascalCase nama ikon lucide-react, mis. "Package")`,
    );
  }
  if (icons !== null && !icons.has(icon)) {
    warnings.push(
      `Ikon "${icon}" belum diimpor di ${PATHS.navigation}; butir menu memakai ${DEFAULT_NAV_ICON}. Untuk memakainya: tambahkan ${icon} ke impor 'lucide-react' lalu ganti icon di butir "${menuLabel}".`,
    );
    icon = DEFAULT_NAV_ICON;
  }
  const navSnippet = [
    '      {',
    `        label: '${menuLabel}',`,
    `        to: '/${name.kebab}',`,
    `        icon: ${icon},`,
    `        permission: { module: '${permission}', level: 'view' },`,
    '      },',
  ].join('\n');
  const escapedGroup = navGroup.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  plan.insert(PATHS.navigation, {
    anchor: new RegExp(`(?<=label: '${escapedGroup}',\\n\\s+)items: \\[`),
    position: 'after',
    snippet: navSnippet,
    manual: `Tambahkan butir menu ke grup "${navGroup}" di NAV_GROUPS (${PATHS.navigation}). Tanpa itu route-meta-coverage gagal (rute index = tujuan butir menu, atau wajib punya crumb):\n${navSnippet}`,
  });

  if (!input.contractPlanned) {
    warnings.push(
      ...contractWarnings(
        ctx,
        [`${apiGroup}.list`, `${apiGroup}.get`, `${apiGroup}.save`],
        typesModule === '@shared/contract' ? [dto, saveInput] : [],
      ),
    );
  }

  const created = files.map(([rel]) => rel);
  const nextSteps = [
    `Pastikan kontrak REST ada: ${apiGroup}.list (input null), ${apiGroup}.get ({ id }), ${apiGroup}.save, DTO ${dto} ({ id, name, ${hasStatus ? 'status, ' : ''}createdAt, updatedAt }) dan ${saveInput}. Sesuaikan isian di ${mod}/schemas.ts, components/*-form.tsx dan *-form-page.tsx dengan kontrak itu.`,
    ...routeTreeSteps(created),
    'Butir menu baru masuk ke daftar menu yang disematkan beberapa tes (web/src/app/navigation.test.ts memeriksa isi grup per izin): bila ada yang gagal, sesuaikan harapannya.',
    'Langkah lanjutan yang BELUM dibuat generator: hapus/pulihkan + ActivityLog (View memakai ViewMeta wajib ActivityLog, dijaga web/src/modules/activity/activity-wiring.test.ts; contoh lengkap: web/src/modules/customer), filter jamak, aksi massal, dan panduan interaktif. Field relasi wajib LinkField/LinkMultiField, pilihan tetap Select/MultiSelect.',
  ];
  return { plan, created, nextSteps, warnings };
}

// ---------------------------------------------------------------------------------------------------------------------
// (b) Satu halaman dalam modul yang ada

export type WebPageKind = 'list' | 'view' | 'form';
export const WEB_PAGE_KINDS: readonly WebPageKind[] = ['list', 'view', 'form'];

export interface WebPageInput {
  module: Name;
  page: Name;
  kind: WebPageKind;
  /** Judul halaman (bawaan: kata-kata nama halaman berhuruf kapital). */
  title?: string;
  /** Kunci izin; bawaan dibaca dari `routes/_app/<module>/index.tsx` (requirePermission). */
  permission?: string;
  dryRun?: boolean;
}

/** Kunci izin yang dipakai rute `index.tsx` modul (hasil `requirePermission(..., 'x', ...)`), atau null. */
export function modulePermissionOf(ctx: Context, kebab: string): string | null {
  const source = readIfExists(ctx, `${PATHS.routes}/${kebab}/index.tsx`);
  if (source === null) return null;
  return /requirePermission\(\s*context\.queryClient,\s*'([a-z]+)'/.exec(source)?.[1] ?? null;
}

/**
 * Di TanStack Router, berkas `x.tsx` yang berdampingan dengan folder `x/` menjadi layout induk semua rute di dalamnya;
 * halaman hasil generator tidak merender `<Outlet />`, jadi susunan itu membuat halaman anak tidak pernah tampil.
 */
function assertNoLayoutClash(ctx: Context, module: string, page: string, kind: WebPageKind): void {
  const exists = (rel: string) => ctx.fs.exists(join(ctx.root, rel));
  const moduleFile = `${PATHS.routes}/${module}.tsx`;
  if (exists(moduleFile)) {
    throw new CliError(`${moduleFile} sudah ada sebagai berkas rute tunggal`, [
      `Pindahkan dulu menjadi ${PATHS.routes}/${module}/index.tsx, baru tambahkan halaman di folder itu.`,
    ]);
  }
  const base = `${PATHS.routes}/${module}/${page}`;
  if (kind === 'form') {
    if (!dirHasEntries(ctx, base)) return;
    throw new CliError(`Sudah ada folder rute ${base}`, [
      'Berkas rute dengan nama yang sama dengan folder akan menjadi layout induk rute di bawahnya: pilih nama halaman lain.',
    ]);
  }
  if (!exists(`${base}.tsx`)) return;
  throw new CliError(`Sudah ada berkas rute ${base}.tsx`, [
    'Halaman daftar dan View ditaruh di folder bernama sama, sehingga berkas itu menjadi layout induknya: pilih nama halaman lain.',
  ]);
}

export function planWebPage(ctx: Context, input: WebPageInput, existing?: Plan): WebOutcome {
  const { module, page, kind } = input;
  checkName(module, 'nama modul');
  checkName(page, 'nama halaman');
  if (!WEB_PAGE_KINDS.includes(kind)) {
    throw new CliError(`Jenis halaman "${kind}" tidak dikenal`, [
      `Pilihan: ${WEB_PAGE_KINDS.join(', ')}`,
    ]);
  }
  if (!webModuleExists(ctx, module.kebab)) {
    throw new CliError(`Modul web "${module.kebab}" tidak ditemukan`, [
      'Buat modulnya dulu: bun run qc make:module <nama>.',
    ]);
  }
  const permission = input.permission ?? modulePermissionOf(ctx, module.kebab);
  if (permission === null) {
    throw new CliError(
      `Kunci izin modul "${module.kebab}" tidak dapat dibaca dari ${PATHS.routes}/${module.kebab}/index.tsx`,
      ['Berikan lewat --permission <kunci>, mis. --permission item.'],
    );
  }
  if (!PERMISSION.test(permission))
    throw new CliError(`Kunci izin "${permission}" tidak sah (huruf kecil saja)`);
  assertNoLayoutClash(ctx, module.kebab, page.kebab, kind);

  const pageTitle = input.title ?? title(page.words);
  const param = `${page.camel}Id`;
  const vars: Record<string, string> = {
    module: module.kebab,
    page: page.kebab,
    pascal: `${page.pascal}`,
    param,
    title: pageTitle,
    titleLower: pageTitle.toLowerCase(),
    permission,
  };
  const base = `${PATHS.routes}/${module.kebab}`;
  const plan = existing ?? createPlan(ctx.fs, ctx.root, input.dryRun ?? false);

  let file: string;
  let path: string;
  let pageKind: PageKind;
  let template: string;
  if (kind === 'list') {
    file = `${base}/${page.kebab}/index.tsx`;
    path = `/${module.kebab}/${page.kebab}`;
    pageKind = 'index';
    template = 'page/list.tsx.tpl';
  } else if (kind === 'view') {
    file = `${base}/${page.kebab}/$${param}.tsx`;
    path = `/${module.kebab}/${page.kebab}/$${param}`;
    pageKind = 'view';
    template = 'page/view.tsx.tpl';
  } else {
    file = `${base}/${page.kebab}.tsx`;
    path = `/${module.kebab}/${page.kebab}`;
    pageKind = 'form-narrow';
    template = 'page/form.tsx.tpl';
  }
  plan.create(file, render(readTemplate(template), vars));
  routeKindInsert(plan, [[path, pageKind]]);

  return {
    plan,
    created: [file],
    warnings: permissionWarnings(ctx, permission),
    nextSteps: [
      ...routeTreeSteps([file]),
      kind === 'list'
        ? `Halaman ini tidak masuk menu (punya crumb "${pageTitle}"). Mau masuk menu? Tambahkan butir di NAV_GROUPS (${PATHS.navigation}) lalu hapus crumb dari ${file}.`
        : 'Isi halaman masih contoh: ganti dengan data dari queries.ts modul dan mutation yang sebenarnya.',
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// (c) Satu komponen

export interface WebComponentInput {
  module: Name;
  component: Name;
  /** Bawaan true. */
  withTest?: boolean;
  dryRun?: boolean;
}

export function planWebComponent(
  ctx: Context,
  input: WebComponentInput,
  existing?: Plan,
): WebOutcome {
  const { module, component } = input;
  checkName(module, 'nama modul');
  if (!IDENTIFIER.test(component.camel)) {
    throw new CliError(`Nama komponen "${component.kebab}" tidak dapat dijadikan identifier`);
  }
  if (!dirHasEntries(ctx, `${PATHS.modules}/${module.kebab}`)) {
    throw new CliError(`Modul web "${module.kebab}" tidak ditemukan di ${PATHS.modules}`, [
      'Buat modulnya dulu: bun run qc make:module <nama>.',
    ]);
  }
  const vars: Record<string, string> = {
    module: module.kebab,
    kebab: component.kebab,
    pascal: component.pascal,
  };
  const plan = existing ?? createPlan(ctx.fs, ctx.root, input.dryRun ?? false);
  const dir = `${PATHS.modules}/${module.kebab}/components`;
  const created = [`${dir}/${component.kebab}.tsx`];
  plan.create(created[0] as string, render(readTemplate('component/component.tsx.tpl'), vars));
  if (input.withTest ?? true) {
    const testFile = `${dir}/${component.kebab}.test.tsx`;
    plan.create(testFile, render(readTemplate('component/component.test.tsx.tpl'), vars));
    created.push(testFile);
  }
  return {
    plan,
    created,
    warnings: [],
    nextSteps: [
      `Rapikan format dan urutan impor: bunx biome check --write ${created.join(' ')}`,
      `Jalankan tesnya: bun run --cwd web test src/modules/${module.kebab}/components/${component.kebab}.test.tsx`,
      'Komponen di web/src/components/** tidak boleh mengimpor @/modules/**; komponen modul boleh mengimpor kit di web/src/components.',
      'Perubahan di web/ butuh fragmen changelog baru di server/changelog.d dan desktop/changelog.d: bun run qc make:changelog both -m "feat(area): ringkasan".',
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// (d) Query/mutation untuk satu id REST

export interface WebQueryInput {
  module: Name;
  /** Id REST `grup.metode` (tanpa akhiran versi `@n`). */
  apiId: string;
  kind: 'query' | 'mutation';
  /** Kontrak id ini dibuat dalam rencana yang sama (belum ada di disk). */
  contractPlanned?: boolean;
  dryRun?: boolean;
}

const API_ID = /^([a-z][A-Za-z0-9]*)\.([a-z][A-Za-z0-9]*)$/;

/** GET = query; verba lain = mutation. */
export function queryKindOfVerb(verb: string): 'query' | 'mutation' {
  return verb.toUpperCase() === 'GET' ? 'query' : 'mutation';
}

function hasImport(source: string, symbol: string): boolean {
  return new RegExp(`import[^;]*\\b${symbol}\\b[^;]*from`).test(source);
}

/** Pernyataan impor yang dibutuhkan fungsi hasil `planWebQuery` dan belum ada di `source`. */
function missingImports(source: string, kind: 'query' | 'mutation'): string[] {
  const statements: string[] = [];
  if (!hasImport(source, 'ApiInput')) {
    statements.push("import type { ApiInput } from '@shared/contract';");
  }
  const hooks = kind === 'query' ? ['queryOptions'] : ['useMutation', 'useQueryClient'];
  const missingHooks = hooks.filter((hook) => !hasImport(source, hook));
  if (missingHooks.length > 0) {
    statements.push(`import { ${missingHooks.join(', ')} } from '@tanstack/react-query';`);
  }
  if (!hasImport(source, 'api')) statements.push("import { api } from '@/lib/api';");
  return statements;
}

export function planWebQuery(ctx: Context, input: WebQueryInput, existing?: Plan): WebOutcome {
  const { module, apiId, kind } = input;
  checkName(module, 'nama modul');
  const match = API_ID.exec(apiId);
  if (match === null) {
    throw new CliError(
      `Id REST "${apiId}" tidak sah (bentuknya grup.metode, mis. gadgets.archive; versi "@n" belum didukung generator)`,
    );
  }
  const [, group = '', method = ''] = match;
  if (!dirHasEntries(ctx, `${PATHS.modules}/${module.kebab}`)) {
    throw new CliError(`Modul web "${module.kebab}" tidak ditemukan di ${PATHS.modules}`);
  }
  const names = toName([...splitCamel(group), ...splitCamel(method)]);
  const queriesFile = `${PATHS.modules}/${module.kebab}/queries.ts`;
  const code =
    kind === 'query'
      ? `export function ${names.camel}QueryOptions(input: ApiInput<'${apiId}'>) {
  return queryOptions({
    queryKey: ['${group}', '${method}', input] as const,
    queryFn: () => api('${apiId}', input),
  });
}`
      : `export function use${names.pascal}() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ApiInput<'${apiId}'>) => api('${apiId}', input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['${group}'] });
    },
  });
}`;

  const plan = existing ?? createPlan(ctx.fs, ctx.root, input.dryRun ?? false);
  const warnings = input.contractPlanned ? [] : contractWarnings(ctx, [apiId], []);
  const source = readIfExists(ctx, queriesFile);
  const exported = kind === 'query' ? `${names.camel}QueryOptions` : `use${names.pascal}`;
  if (source === null) {
    // Hanya impor yang dipakai fungsinya (impor menganggur menggagalkan typecheck dan Biome).
    plan.create(queriesFile, `${missingImports('', kind).join('\n')}\n\n${code}\n`);
  } else {
    if (new RegExp(`export function ${exported}\\b`).test(source)) {
      throw new CliError(`${queriesFile} sudah mengekspor ${exported}`, [
        'Pilih id lain, atau ubah fungsi yang ada.',
      ]);
    }
    plan.insert(queriesFile, {
      // Baris terakhir yang berisi teks (hanya satu baris yang lolos pemeriksaan "tak ada teks sesudahnya").
      anchor: /^[^\n]*\S[^\n]*$(?![\s\S]*\S)/m,
      position: 'after',
      snippet: `\n${code}`,
      manual: `Tambahkan di akhir ${queriesFile}:\n${code}`,
    });
    // Impor yang kurang ditambahkan sebagai pernyataan sendiri di atas impor pertama; baris impor yang sudah ada tidak
    // disunting (penggabungan dan pengurutannya diserahkan ke `biome check --write`).
    const imports = missingImports(source, kind);
    if (imports.length > 0) {
      const snippet = imports.join('\n');
      plan.insert(queriesFile, {
        anchor: /(?<!^import [\s\S]*)^import /m,
        position: 'before',
        snippet,
        manual: `Tambahkan impor ini di ${queriesFile}:\n${snippet}`,
      });
    }
  }
  return {
    plan,
    created: source === null ? [queriesFile] : [],
    warnings,
    nextSteps: [
      `Rapikan format dan urutan impor: bunx biome check --write ${queriesFile}`,
      `Pakai: ${exported}${kind === 'query' ? '(input) di useQuery/loader' : '() lalu mutateAsync(input)'}. Mutasi yang mengubah daftar sebaiknya memasang hasil server ke cache (web/src/lib/query-cache.ts) alih-alih hanya invalidate.`,
    ],
  };
}

/** `gadgetsArchive`/`gadgets` -> ['gadgets', 'archive'] (huruf kecil). */
function splitCamel(text: string): string[] {
  return (text.match(/[A-Z]?[a-z0-9]+|[A-Z]+(?![a-z])/g) ?? []).map((word) => word.toLowerCase());
}

// ---------------------------------------------------------------------------------------------------------------------
// Pencetak bersama

/** Mencetak peringatan dan langkah lanjutan sebuah `WebOutcome` (panggil setelah `printPlan`). */
export function printWebOutcome(out: Output, outcome: WebOutcome): void {
  if (outcome.warnings.length > 0) {
    out.line();
    out.warn('Perlu diperiksa:');
    for (const warning of outcome.warnings) out.line(`  - ${warning}`);
  }
  if (outcome.nextSteps.length > 0) {
    out.line();
    out.line('Langkah berikutnya:');
    for (const [i, step] of outcome.nextSteps.entries()) out.line(`  ${i + 1}. ${step}`);
  }
}

/** Menerapkan rencana, mencetak hasilnya, dan mengembalikan kode keluar 0 (dipakai make:page dan make:component). */
export function applyAndPrint(ctx: Context, outcome: WebOutcome): number {
  const result = outcome.plan.apply();
  printPlan(ctx.out, result);
  printWebOutcome(ctx.out, outcome);
  return 0;
}
