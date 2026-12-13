// Generator sisi server + shared untuk `bun run qc make:module` dan `bun run qc make:route` (dipanggil perintah-perintah
// itu; berkas ini TIDAK mendaftarkan perintah). Semua fungsi perencana hanya MENYUSUN `Plan` (lihat `lib/files.ts`):
// tidak ada yang ditulis sebelum pemanggil menjalankan `plan.apply()`, sehingga `--dry-run` cukup dengan
// `createPlan(..., dryRun = true)`. Berkas baru tidak pernah menimpa; berkas besar yang sudah ada (kontrak, tabel rute,
// tes registri) hanya disisipi pada titik sambung yang cocok TEPAT satu kali. Bila titik sambung hilang atau ganda,
// hasilnya langkah manual berisi potongan kode siap salin (bukan tebakan).
//
// ------------------------------------------------------------------------------------------------------------------
// API untuk perangkai perintah
// ------------------------------------------------------------------------------------------------------------------
//   const built = await planServerModule(ctx, {
//     name: parseName('widget', 'nama modul'),   // satu kata/camel; folder = server/src/modules/<camel>
//     plural: undefined,                          // `Name` opsional (opsi --plural); bawaan: jamak bahasa Inggris
//     softDelete: true,                           // status aktif/nonaktif + hapus/pulihkan (SOFT_DELETE_TABLES)
//     permission: { module: 'item' },             // kunci izin YANG SUDAH ADA; read/write/manage opsional (level)
//     dryRun: ctx.args.flag('dry-run'),
//     label: undefined,                           // opsional: kata benda untuk teks server (bawaan: kata-kata nama)
//     migration: true,                            // false = tanpa berkas migrasi (tabelnya disiapkan sendiri)
//     webPlanned: false,                          // true = sisi web direncanakan pemanggil (catatan "web belum dibuat" tak dicetak)
//     fragmentPlanned: false,                     // true = fragmen changelog dibuat pemanggil
//   });
//   const result = built.plan.apply();            // menulis (kecuali dry-run); melempar CliError bila berkas sudah ada
//   printPlan(ctx.out, result);                   // cetak hasil + langkah manual (termasuk `built.notes`)
//   if (!result.dryRun) for (const argv of postApplySteps(result)) await ctx.exec.run(argv, { cwd: ctx.root });
//
//   const route = planServerRoute(ctx, {
//     id: 'widgets.archive',                      // `<grup>.<aksi>`; grup HARUS sudah ada, id belum boleh ada
//     verb: 'POST',                               // GET | POST | PUT | PATCH | DELETE
//     path: '/widgets/{id}/archive',              // bawaan: /<grup-kebab>/{id}/<aksi-kebab> (GET/DELETE tanpa id: /<grup-kebab>/<aksi>)
//     permission: { module: 'item', level: 'edit' },
//     module: undefined,                          // folder modul server; bawaan: grup tunggal (widgets -> widget)
//     status: undefined,                          // kode sukses selain 200 (mis. 201)
//     dryRun: false,
//   });
//
// Kembalian `ServerPlan`: `plan` (belum diterapkan), `created` (jalur berkas yang akan dibuat), `touched` (berkas yang
// AKAN disisipi bila titik sambungnya cocok; hasil sebenarnya ada di `PlanResult.inserted`), `notes` (langkah manual
// tambahan yang SUDAH dimasukkan ke `plan.note`, diulang di sini untuk tes dan ringkasan), `vars` (variabel templat).
// SETELAH `plan.apply()` non-dry-run pemanggil WAJIB menjalankan `postApplySteps(result)` lewat `ctx.exec`: itu
// `biome check --write` pada berkas TypeScript yang dibuat/disisipi (urutan impor dan lebar baris hasil templat tidak
// otomatis rapi menurut Biome) dan `bun run api:snapshot` (potret kontrak). Format tidak mengubah hasil logika; tes
// penjaga (mis. `soft-delete-guard`) membaca sidik literal SQL yang tidak terpengaruh spasi.
//
// Cakupan izin menurut kunci modul (`classifyModule`): modul global/bersama = kerangka biasa; modul BERLOKASI
// (`LOCATION_MODULES`) = rute `scope: 'location'` + kolom `location_id` (hanya tanpa soft delete); modul ber-BU
// (`BU_MODULES`) = bentuk global + catatan wajib menambah relasi/filter BU (`docs/adding-a-module.md`, "Modul ber-BU").
// Kunci izin yang belum ada di `MODULES` DITOLAK: menambah izin menyentuh banyak berkas dan klasifikasi yang salah
// mengubah makna izin diam-diam, jadi langkahnya dicetak untuk dikerjakan manual (`NEW_PERMISSION_STEPS`).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatMigrationStamp,
  migrationNameProblem,
  migrationStampOf,
} from '../../../server/src/core/migration-names';
import { LOCATION_MODULES } from '../../../shared/assignments';
import { BU_MODULES } from '../../../shared/business-units';
import { type Level, MODULE_LEVELS, MODULES, type ModuleKey } from '../../../shared/permissions';
import { createPlan, type Plan, type PlanResult, toLf } from '../lib/files';
import { type Name, parseName, toName } from '../lib/names';
import { PATHS } from '../lib/project';
import { render } from '../lib/render';
import { CliError, type Fs, UsageError } from '../lib/types';
import { describeTableUsage, MARIADB_RESERVED_WORDS, tableUsage } from './tables';

/** Bagian `Context` yang dibutuhkan perencana (semua `Context` lengkap memenuhinya). */
export interface ServerGenContext {
  fs: Fs;
  root: string;
  now(): Date;
}

export type ModuleScope = 'global' | 'location' | 'bu';

export interface PermissionChoice {
  /** Kunci izin yang SUDAH ada di `MODULES` (`shared/permissions.ts`). */
  module: string;
  /** Level baca (list/get); bawaan `view`, atau level terendah modul bila tak ada `view`. */
  read?: Level;
  /** Level tulis (save); bawaan `edit`, atau level tertinggi modul bila tak ada `edit`. */
  write?: Level;
  /** Level kelola (status/hapus/pulihkan); bawaan `manage`, atau level tertinggi modul bila tak ada `manage`. */
  manage?: Level;
}

export interface ResolvedPermission {
  module: ModuleKey;
  scope: ModuleScope;
  read: Level;
  write: Level;
  manage: Level;
}

export interface ServerModuleInput {
  /** Nama modul (folder `server/src/modules/<camel>`, awalan audit, nama berkas shared dalam kebab). */
  name: Name;
  /** Nama jamak (id grup rute, tabel, jalur); bawaan: jamak bahasa Inggris dari kata terakhir. */
  plural?: Name;
  softDelete: boolean;
  permission: PermissionChoice;
  dryRun: boolean;
  /** Kata benda tunggal untuk teks server (pesan galat, komentar). Pemanggil WAJIB memvalidasinya: masuk ke literal kode. */
  label?: string;
  /** `false` = tidak membuat berkas migrasi (bawaan true). */
  migration?: boolean;
  /** Sisi web direncanakan pemanggil, jadi catatan "sisi web belum dibuat" tidak berlaku. */
  webPlanned?: boolean;
  /** Fragmen changelog dibuat pemanggil. */
  fragmentPlanned?: boolean;
}

export interface ServerRouteInput {
  /** `<grup>.<aksi>`, mis. `widgets.archive`. */
  id: string;
  verb: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Jalur REST relatif terhadap `/api/v1`; `{id}` untuk parameter jalur. */
  path?: string;
  permission: { module: string; level?: Level };
  /** Folder modul server; bawaan: grup tunggal bila foldernya ada. */
  module?: string;
  /** Kode sukses selain 200 (mis. 201). */
  status?: number;
  dryRun: boolean;
}

export interface ServerPlan {
  plan: Plan;
  /** Berkas yang akan dibuat (jalur relatif, garis miring maju). */
  created: string[];
  /** Berkas yang akan disisipi bila titik sambungnya cocok. */
  touched: string[];
  /** Langkah manual yang sudah dimasukkan ke `plan.note`. */
  notes: string[];
  vars: Readonly<Record<string, string>>;
}

// ------------------------------------------------------------------------------------------------------------------
// Peta berkas dan titik sambung
// ------------------------------------------------------------------------------------------------------------------

export const SERVER_GEN_PATHS = {
  contract: 'shared/contract.ts',
  api: 'shared/api.ts',
  apiVersions: 'shared/api-versions.ts',
  apiTest: 'shared/api.test.ts',
  routes: 'server/src/routes.ts',
  bodyTest: 'server/src/http/body.test.ts',
  seedData: 'server/scripts/seed-data.ts',
  softDelete: 'server/src/core/soft-delete.ts',
  softDeletePending: 'server/src/core/soft-delete-pending.ts',
} as const;

/**
 * Titik sambung di berkas besar. Semua cocok TEPAT satu kali di repo saat ditulis (dijaga `server.test.ts` yang
 * mencocokkannya dengan salinan berkas nyata). Anchor yang diawali `\n` berada di ujung baris sebelumnya, jadi
 * dipakai dengan `position: 'after'`; anchor tanpa `\n` diawal dipakai dengan `'before'` atau `'after'` sesuai baris
 * yang dituju. Anchor TIDAK boleh bergantung pada entri terakhir sebuah daftar (setelah satu kali dipakai entrinya
 * berubah): pakai baris pembuka atau penutupnya (dijaga tes yang menjalankan perencana berulang kali).
 */
export const ANCHORS = {
  /** Sesudah impor terakhir `shared/contract.ts`. */
  contractImport: /\n\nexport const ERROR_CODES = \[/,
  /** Sesudah entri terakhir `ApiContract` (sebelum `}` penutup). */
  contractEntries: /\n\}\n\nexport type ApiId = keyof ApiContract;/,
  /** Sebelum `export interface ApiContract` (tipe tambahan bila modul belum punya berkas shared). */
  contractInterface: /^export interface ApiContract \{/m,
  /** Sesudah entri terakhir `API_ROUTES`. */
  apiEntries: /\n\};\n\nexport interface RequestParts \{/,
  /** Penutup `API_GROUP_VERSIONS` (dipakai bila kunci baru paling akhir secara abjad). */
  groupVersionsEnd: /\n\};\n\n\/\*\*\n \* Versi klien paling rendah/,
  /** Sesudah impor terakhir `server/src/routes.ts`. */
  routesImport: /\n\n\/\*\*\n \* Tabel rute semua modul/,
  /** Sesudah `...xRoutes(),` terakhir di `realRoutes()`. */
  routesSpread: /\n {2}\};\n\}\n\n\/\*\* Dibangun sekali per isolate\. \*\//,
  /** Sebelum penutup `EXAMPLES` di `shared/api.test.ts`. */
  examplesEnd: /^\};\n\nconst ROUNDTRIP_IDS = IDS;/m,
  /** Sebelum penutup `WORST` di `server/src/http/body.test.ts`. */
  worstEnd: /^\};\n\nconst BODY_VERBS = new Set/m,
  /** Sesudah baris pembuka `RESET_TABLES`. */
  resetTables: 'export const RESET_TABLES = [',
  /** Sebelum penutup larik `SOFT_DELETE_TABLES` (baris pertama berawalan `]` sesudah pembukanya). */
  softDeleteTables:
    /^\] as const;(?<=export const SOFT_DELETE_TABLES = \[\n(?:^(?!\])[^\n]*\n)*\] as const;)/m,
  /** Sebelum penutup objek `SOFT_DELETE_EXEMPT` (bukan objek lain yang mungkin ditulis sesudahnya). */
  exemptEnd: /^\};(?<=export const SOFT_DELETE_EXEMPT\b[^\n]*\{\n(?:^(?!\};)[^\n]*\n)*\};)/m,
  /** Sesudah impor `RouteTable` di `routes.ts` modul. */
  moduleRoutesImport: "import type { RouteTable } from '@server/core/router';",
  /** Sesudah entri terakhir objek rute di `routes.ts` modul hasil templat. */
  moduleRoutesEnd: /\n {2}\};\n\}\n*$/,
  /** Akhir berkas (untuk menambah tipe ke berkas shared yang sudah ada). */
  endOfFile: /\n$/,
} as const;

export const NEW_PERMISSION_STEPS: readonly string[] = [
  'shared/permissions.ts: tambahkan kunci ke MODULES, MODULE_LABELS, MODULE_LEVELS (dan MODULE_LEVEL_HINTS bila perlu); tes shared/permissions.test.ts memeriksa modul tertentu secara eksplisit.',
  'Klasifikasikan modul: LOCATION_MODULES (shared/assignments.ts), SHARED_MODULES (shared/assignments.ts), atau BU_MODULES (shared/business-units.ts). Modul yang tidak terdaftar di salah satunya dianggap global murni dari penugasan "Semua lokasi"; salah klasifikasi mengubah makna izin diam-diam.',
  'Web: web/src/modules/access/ (role-form, role-view, permission-badges, schemas), web/src/routes/_app/index.tsx, web/src/modules/guide/catalog/module-coverage.test.ts, web/src/modules/dashboard/lib/access.ts.',
  'Server: server/src/modules/access/context.ts dan server/src/modules/dashboard/scope.ts.',
  'Role yang sudah ada langsung berlaku untuk modul ber-BU baru (docs/adding-a-module.md): tinjau role dan penugasan BU sebelum merilis.',
];

// Kata cadangan JavaScript/TypeScript dan nama variabel/impor yang dipakai templat (bentrok = kode tak valid).
const JS_RESERVED = new Set(
  'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await async type string number boolean object any unknown never env input ctx actor key id name now existing created updated filter result raw reader status routes'.split(
    ' ',
  ),
);

// ------------------------------------------------------------------------------------------------------------------
// Nama, izin, templat
// ------------------------------------------------------------------------------------------------------------------

/** Jamak bahasa Inggris untuk kata terakhir (`category` -> `categories`, `box` -> `boxes`, `widget` -> `widgets`). */
export function pluralizeName(name: Name): Name {
  const words = [...name.words];
  const last = words.pop() as string;
  let plural: string;
  if (/[^aeiou]y$/.test(last)) plural = `${last.slice(0, -1)}ies`;
  else if (/(s|x|z|ch|sh)$/.test(last)) plural = `${last}es`;
  else plural = `${last}s`;
  return toName([...words, plural]);
}

export function classifyModule(module: string): ModuleScope | null {
  if (!(MODULES as readonly string[]).includes(module)) return null;
  if ((LOCATION_MODULES as readonly string[]).includes(module)) return 'location';
  if ((BU_MODULES as readonly string[]).includes(module)) return 'bu';
  return 'global';
}

/**
 * Memeriksa kunci izin dan menentukan level. Kunci yang belum ada = `CliError` berisi langkah manual; level di luar
 * `MODULE_LEVELS[modul]` = `UsageError` (level itu tidak dapat dipegang role sehingga rute-nya tak pernah terbuka).
 */
export function resolvePermission(choice: PermissionChoice): ResolvedPermission {
  const scope = classifyModule(choice.module);
  if (scope === null) {
    throw new CliError(
      `Kunci izin "${choice.module}" belum ada. Generator hanya memakai izin yang sudah ada: ${MODULES.join(', ')}.`,
      [
        'Untuk izin baru, kerjakan manual (generator tidak menebak klasifikasinya):',
        ...NEW_PERMISSION_STEPS.map((step) => `  - ${step}`),
        'Setelah itu jalankan perintah ini lagi dengan --permission <kunci baru>.',
      ],
    );
  }
  const module = choice.module as ModuleKey;
  const available = MODULE_LEVELS[module].filter((level) => level !== 'none');
  const has = (level: Level) => (available as readonly Level[]).includes(level);
  const highest = available[available.length - 1] as Level;
  const read = choice.read ?? (has('view') ? 'view' : (available[0] as Level));
  const write = choice.write ?? (has('edit') ? 'edit' : highest);
  const manage = choice.manage ?? (has('manage') ? 'manage' : highest);
  for (const [label, level] of [
    ['baca', read],
    ['tulis', write],
    ['kelola', manage],
  ] as const) {
    if (!has(level)) {
      throw new UsageError(
        `Level ${label} "${level}" tidak ada untuk izin "${module}" (level yang ada: ${available.join(', ')}).`,
      );
    }
  }
  return { module, scope, read, write, manage };
}

/** Pembaca templat. Disuntik agar tes dapat memakai templat tiruan; bawaan membaca `scripts/cli/templates/server`. */
export type TemplateLoader = (relative: string) => string;

export const realTemplateLoader: TemplateLoader = (relative) =>
  toLf(readFileSync(join(import.meta.dir, '..', 'templates', 'server', relative), 'utf8'));

type Flags = Readonly<Record<string, boolean>>;

const TAG_LINE = /^(\s*)@@([a-z]+):\s?(.*)$/;

/**
 * Menerapkan penanda baris pada templat: `@@<flag>: isi` hanya dipertahankan bila flag-nya true (penanda dibuang, indentasi
 * penanda dipakai sebagai indentasi baris). Flag tak dikenal = galat templat (salah ketik tidak boleh lolos diam-diam).
 */
export function applyTags(template: string, flags: Flags, label = 'templat'): string {
  const out: string[] = [];
  // Diseragamkan ke LF: pada templat CRLF (checkout core.autocrlf=true) penanda tidak akan dikenali.
  for (const line of toLf(template).split('\n')) {
    const match = TAG_LINE.exec(line);
    if (!match) {
      out.push(line);
      continue;
    }
    const [, indent, flag, rest] = match as unknown as [string, string, string, string];
    if (!Object.hasOwn(flags, flag))
      throw new Error(`${label}: flag templat tak dikenal "@@${flag}:"`);
    if (flags[flag]) out.push(rest === '' ? '' : `${indent}${rest}`);
  }
  return out.join('\n');
}

/** Kata benda dari label tampil: singkatan huruf besar ("QR") dipertahankan, kata lain dikecilkan. */
export function labelNoun(label: string): string {
  return label
    .split(' ')
    .map((word) => (word === word.toUpperCase() ? word : word.toLowerCase()))
    .join(' ');
}

/** Variabel templat dari nama modul/jamak/izin. */
export function moduleVars(
  name: Name,
  plural: Name,
  permission: ResolvedPermission,
  today: string,
): Record<string, string> {
  const noun = name.words.join(' ');
  return {
    camel: name.camel,
    pascal: name.pascal,
    kebab: name.kebab,
    snake: name.snake,
    upper: name.snake.toUpperCase(),
    plural: plural.camel,
    pluralPascal: plural.pascal,
    pluralSnake: plural.snake,
    pluralKebab: plural.kebab,
    noun,
    nounCap: noun.charAt(0).toUpperCase() + noun.slice(1),
    module: permission.module,
    read: permission.read,
    write: permission.write,
    manage: permission.manage,
    today,
  };
}

function moduleFlags(permission: ResolvedPermission): Flags {
  const location = permission.scope === 'location';
  return {
    glob: !location,
    loc: location,
    rw: permission.write !== permission.read,
    rm: permission.manage !== permission.read,
    nrm: permission.manage === permission.read,
  };
}

// ------------------------------------------------------------------------------------------------------------------
// Pembantu penyisipan
// ------------------------------------------------------------------------------------------------------------------

function readIfExists(ctx: ServerGenContext, rel: string): string | null {
  const abs = join(ctx.root, rel);
  // LF: titik sambung dan pemeriksaan dihitung pada teks LF; `Plan` mempertahankan akhiran baris berkas tujuan.
  return ctx.fs.exists(abs) ? toLf(ctx.fs.readFile(abs)) : null;
}

function manualInsert(rel: string, where: string, snippet: string): string {
  const indented = snippet
    .split('\n')
    .map((line) => (line === '' ? '' : `     ${line}`))
    .join('\n');
  return `Tambahkan ke ${rel} ${where}:\n${indented}`;
}

/** Menyisipkan `snippet` dan mencatat berkasnya di `touched`. */
function insertAt(
  plan: Plan,
  touched: Set<string>,
  rel: string,
  anchor: string | RegExp,
  position: 'before' | 'after',
  snippet: string,
  where: string,
): void {
  touched.add(rel);
  plan.insert(rel, { anchor, position, snippet, manual: manualInsert(rel, where, snippet) });
}

/** Anchor baris `API_GROUP_VERSIONS` menurut urutan abjad (ASCII): sebelum kunci pertama yang lebih besar, atau di akhir. */
export function groupVersionsInsertion(
  source: string,
  group: string,
): { anchor: string | RegExp; position: 'before' | 'after' } {
  const text = toLf(source);
  const start = text.indexOf('export const API_GROUP_VERSIONS');
  const end = text.indexOf('\n};', start);
  const body = start === -1 || end === -1 ? '' : text.slice(start, end);
  const lines = body.split('\n').filter((line) => /^ {2}[A-Za-z0-9_]+: \{ latest:/.test(line));
  const next = lines.find((line) => (/^ {2}([A-Za-z0-9_]+):/.exec(line)?.[1] as string) > group);
  if (next !== undefined) return { anchor: next, position: 'before' };
  return { anchor: ANCHORS.groupVersionsEnd, position: 'after' };
}

/** Kunci grup yang sudah terdaftar di `API_GROUP_VERSIONS` (teks berkas). */
export function registeredGroups(source: string | null): Set<string> {
  const groups = new Set<string>();
  if (source === null) return groups;
  const text = toLf(source);
  const start = text.indexOf('export const API_GROUP_VERSIONS');
  const end = text.indexOf('\n};', start);
  if (start === -1 || end === -1) return groups;
  for (const match of text.slice(start, end).matchAll(/^ {2}([A-Za-z0-9_]+): \{ latest:/gm)) {
    groups.add(match[1] as string);
  }
  return groups;
}

function hasId(source: string | null, id: string): boolean {
  return source?.includes(`'${id}':`) === true;
}

/** Pasangan verba + jalur yang sudah dipakai di `API_ROUTES` (nama parameter jalur diabaikan). */
export function usedVerbPaths(apiSource: string): Set<string> {
  const used = new Set<string>();
  for (const match of toLf(apiSource).matchAll(/verb:\s*'([A-Z]+)',\s*path:\s*'([^']+)'/g)) {
    used.add(`${match[1]} ${(match[2] as string).replace(/\{[^}]+\}/g, '{}')}`);
  }
  return used;
}

/** Nama migrasi baru `YYYYMMDDHHMMSS_<slug>.sql`: waktu UTC, naik satu detik bila stempelnya sudah dipakai (sama dengan make:migration). */
export function nextMigrationFileName(ctx: ServerGenContext, slug: string): string {
  const existing = ctx.fs
    .readDir(join(ctx.root, PATHS.migrationsDir))
    .filter((entry) => !entry.isDir && entry.name.endsWith('.sql'))
    .map((entry) => entry.name);
  const taken = new Set(
    existing.map(migrationStampOf).filter((stamp): stamp is string => stamp !== null),
  );
  let when = new Date(Math.floor(ctx.now().getTime() / 1000) * 1000);
  let stamp = formatMigrationStamp(when);
  while (taken.has(stamp)) {
    when = new Date(when.getTime() + 1000);
    stamp = formatMigrationStamp(when);
  }
  const fileName = `${stamp}_${slug}.sql`;
  const problem = migrationNameProblem(fileName);
  if (problem !== null) throw new CliError(problem);
  return fileName;
}

function checkIdentifier(name: Name, label: string): void {
  for (const form of [name.camel, name.pascal]) {
    if (JS_RESERVED.has(form.toLowerCase()) || JS_RESERVED.has(form)) {
      throw new UsageError(
        `${label} "${form}" bentrok dengan kata cadangan atau nama variabel templat; pilih nama lain (mis. awali dengan kata tambahan).`,
      );
    }
  }
}

/** Nama tabel masuk tanpa backtick ke migrasi dan kueri hasil templat: kata cadangan = galat sintaks saat start. */
function checkReservedTable(table: string, name: Name): void {
  if (!MARIADB_RESERVED_WORDS.has(table.toLowerCase())) return;
  throw new UsageError(
    `Nama tabel "${table}" adalah kata cadangan MariaDB, sehingga migrasi dan kueri hasil templat akan galat sintaks; pilih nama jamak lain lewat --plural (mis. --plural ${name.camel}Records).`,
  );
}

// ------------------------------------------------------------------------------------------------------------------
// make:module
// ------------------------------------------------------------------------------------------------------------------

/** Entri soft delete untuk `SOFT_DELETE_EXEMPT`: kunci pemindai dihitung dari teks repo hasil render. */
export async function exemptEntriesFor(
  repoPath: string,
  repoSource: string,
  table: string,
): Promise<Array<{ key: string; reason: string }>> {
  // Pemindai hanya mengenali tabel yang sudah ada di SOFT_DELETE_TABLES saat modulnya dimuat. Tabel baru belum
  // terdaftar, jadi pindai salinan teks dengan nama tabel pengganti yang sudah dikenal, lalu hitung sidik literal
  // dengan nama tabel yang sebenarnya (sidik = hash teks literal tanpa beda spasi).
  const proxy = 'postel_numbers';
  if (repoSource.includes(proxy)) throw new Error('templat memuat nama tabel pengganti pemindai');
  const { scanDetails, fingerprint } = await import('../../../server/src/core/soft-delete-scan');
  const proxied = repoSource.replace(new RegExp(`\\b${table}\\b`, 'g'), proxy);
  const entries: Array<{ key: string; reason: string }> = [];
  for (const literal of scanDetails(proxied)) {
    for (const ref of literal.refs) {
      if (ref.table !== proxy || ref.ok) continue;
      const real = literal.raw.replaceAll(proxy, table);
      entries.push({
        key: `${repoPath}#${table}@${ref.n}#${fingerprint(real)}`,
        reason:
          'Baca menurut id (hidup atau terhapus) untuk get, ubah status, hapus, dan pulihkan; pemanggil menilai `deletedAt` sendiri dan merahasiakan baris terhapus dari yang tak berhak.',
      });
    }
  }
  return entries;
}

function formatExemptEntry(entry: { key: string; reason: string }): string {
  return `  '${entry.key}':\n    '${entry.reason.replaceAll("'", "\\'")}',`;
}

export async function planServerModule(
  ctx: ServerGenContext,
  input: ServerModuleInput,
  loadTemplate: TemplateLoader = realTemplateLoader,
): Promise<ServerPlan> {
  const name = input.name;
  const plural = input.plural ?? pluralizeName(name);
  checkIdentifier(name, 'Nama modul');
  if (plural.camel === name.camel) {
    throw new UsageError(
      `Nama jamak "${plural.camel}" sama dengan nama tunggal; sebutkan nama jamak yang berbeda lewat --plural (id grup rute dan tabel memakainya).`,
    );
  }
  const permission = resolvePermission(input.permission);
  if (input.softDelete && permission.scope === 'location') {
    throw new CliError(
      `Soft delete untuk modul berlokasi ("${permission.module}") belum didukung generator: hak melihat data terhapus per lokasi perlu rancangan sendiri.`,
      [
        'Buat kerangka tanpa soft delete (hapus opsi --soft-delete) atau pakai kunci izin global/ber-BU.',
        'Lihat pola soft delete di docs/adding-a-module.md, bagian "Soft delete", dan server/src/modules/customer/.',
      ],
    );
  }

  const { fs, root } = ctx;
  const moduleDir = `server/src/modules/${name.camel}`;
  const sharedFile = `shared/${name.kebab}.ts`;
  const vars = moduleVars(name, plural, permission, ctx.now().toISOString().slice(0, 10));
  if (input.label !== undefined) {
    const noun = labelNoun(input.label);
    vars.noun = noun;
    vars.nounCap = noun.charAt(0).toUpperCase() + noun.slice(1);
  }
  const table = plural.snake;
  checkReservedTable(table, name);
  const withMigration = input.migration ?? true;

  // Pemeriksaan bentrok SEBELUM menyentuh apa pun.
  const problems: string[] = [];
  if (fs.exists(join(root, moduleDir))) problems.push(`folder ${moduleDir} sudah ada`);
  if (fs.exists(join(root, sharedFile))) problems.push(`berkas ${sharedFile} sudah ada`);
  const contractSrc = readIfExists(ctx, SERVER_GEN_PATHS.contract);
  const apiSrc = readIfExists(ctx, SERVER_GEN_PATHS.api);
  const versionsSrc = readIfExists(ctx, SERVER_GEN_PATHS.apiVersions);
  if (
    registeredGroups(versionsSrc).has(plural.camel) ||
    contractSrc?.includes(`'${plural.camel}.`)
  ) {
    problems.push(
      `grup rute "${plural.camel}" sudah ada (untuk rute baru di modul yang ada pakai make:route)`,
    );
  }
  if (
    new RegExp(`\\b${name.camel}Routes\\b`).test(readIfExists(ctx, SERVER_GEN_PATHS.routes) ?? '')
  ) {
    problems.push(`nama ${name.camel}Routes sudah dipakai di ${SERVER_GEN_PATHS.routes}`);
  }
  if (apiSrc !== null && usedVerbPaths(apiSrc).has(`GET /${plural.kebab}`)) {
    problems.push(`jalur /${plural.kebab} sudah dipakai di API_ROUTES`);
  }
  const usage = tableUsage(fs, root, table, SERVER_GEN_PATHS.seedData);
  const tableTaken = describeTableUsage(table, usage, SERVER_GEN_PATHS.seedData);
  // Berlaku juga dengan --no-migration: modul baru tidak boleh menumpang tabel yang sudah ada.
  if (tableTaken !== null) problems.push(tableTaken);
  if (problems.length > 0) {
    throw new CliError(`Modul tidak dapat dibuat: ${problems.join('; ')}.`, [
      'Pilih nama lain, atau sebut nama jamak lain lewat --plural.',
      ...(tableTaken === null
        ? []
        : [
            `Nama tabel diambil dari nama jamak, mis. --plural ${name.camel}Records.`,
            ...(withMigration
              ? []
              : [
                  `Dengan --no-migration: buat modulnya dulu, baru tulis migrasi tabelnya (bun run qc make:migration tabel_${table}). Tabel yang sudah dideklarasikan ditolak.`,
                ]),
          ]),
    ]);
  }

  const variant = input.softDelete ? 'soft' : 'plain';
  const flags = moduleFlags(permission);
  const files = (kind: string) =>
    applyTags(loadTemplate(`${variant}/${kind}.tpl`), flags, `${variant}/${kind}`);
  const rendered = (kind: string) => render(files(kind), vars);

  const plan = createPlan(fs, root, input.dryRun);
  const created: string[] = [];
  const touched = new Set<string>();
  const notes: string[] = [];
  const note = (text: string) => {
    notes.push(text);
    plan.note(text);
  };
  const create = (rel: string, content: string) => {
    created.push(rel);
    plan.create(rel, content);
  };

  // 1. Berkas baru.
  create(sharedFile, rendered('shared.ts'));
  const repoText = rendered('repo.ts');
  const repoPath = `${moduleDir}/repo.ts`;
  create(repoPath, repoText);
  create(`${moduleDir}/service.ts`, rendered('service.ts'));
  create(`${moduleDir}/validate.ts`, rendered('validate.ts'));
  create(`${moduleDir}/routes.ts`, rendered('routes.ts'));
  create(`${moduleDir}/rest.test.ts`, rendered('rest.test.ts'));
  if (withMigration) {
    const migrationFile = nextMigrationFileName(ctx, `tabel_${table}`);
    create(`${PATHS.migrationsDir}/${migrationFile}`, rendered('migration.sql'));
  }

  // 2. Kontrak (`ApiContract`).
  const names = (list: string[]) => list.sort().join(', ');
  const typeNames = input.softDelete
    ? [
        `${name.pascal}Dto`,
        `Get${name.pascal}Input`,
        `List${plural.pascal}Input`,
        `Save${name.pascal}Input`,
        `Set${name.pascal}StatusInput`,
      ]
    : permission.scope === 'location'
      ? [
          `${name.pascal}Dto`,
          `Get${name.pascal}Input`,
          `List${plural.pascal}Input`,
          `Save${name.pascal}Input`,
        ]
      : [`${name.pascal}Dto`, `Get${name.pascal}Input`, `Save${name.pascal}Input`];
  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.contract,
    ANCHORS.contractImport,
    'after',
    `import type { ${names(typeNames)} } from './${name.kebab}';`,
    'bersama impor lain di bagian atas',
  );
  const g = plural.camel;
  const dto = `${name.pascal}Dto`;
  const getIn = `Get${name.pascal}Input`;
  const saveIn = `Save${name.pascal}Input`;
  const contractEntries = input.softDelete
    ? [
        `  '${g}.list': { input: List${plural.pascal}Input | null; output: ${dto}[] };`,
        `  '${g}.get': { input: ${getIn}; output: ${dto} };`,
        `  '${g}.save': { input: ${saveIn}; output: ${dto} };`,
        `  '${g}.setStatus': { input: Set${name.pascal}StatusInput; output: ${dto} };`,
        `  '${g}.remove': { input: ${getIn}; output: RemoveResult };`,
        `  '${g}.restore': { input: ${getIn}; output: ${dto} };`,
      ]
    : [
        permission.scope === 'location'
          ? `  '${g}.list': { input: List${plural.pascal}Input; output: ${dto}[] };`
          : `  '${g}.list': { input: null; output: ${dto}[] };`,
        `  '${g}.get': { input: ${getIn}; output: ${dto} };`,
        `  '${g}.save': { input: ${saveIn}; output: ${dto} };`,
      ];
  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.contract,
    ANCHORS.contractEntries,
    'after',
    contractEntries.join('\n'),
    'di dalam `interface ApiContract`, sesudah entri terakhir',
  );

  // 3. Tabel rute REST.
  const p = `/${plural.kebab}`;
  const saveEntry = [
    `  '${g}.save': {`,
    `    verb: 'PUT',`,
    `    path: '${p}/{id}',`,
    `    create: { verb: 'POST', path: '${p}' },`,
    `    ifMatch: 'expectedUpdatedAt',`,
    `    etag: 'updatedAt',`,
    `  },`,
  ];
  const location = permission.scope === 'location';
  const apiEntries = input.softDelete
    ? [
        `  '${g}.list': { verb: 'GET', path: '${p}', query: { status: 'string' } },`,
        `  '${g}.get': { verb: 'GET', path: '${p}/{id}', etag: 'updatedAt' },`,
        ...saveEntry,
        `  '${g}.setStatus': { verb: 'PATCH', path: '${p}/{id}', etag: 'updatedAt' },`,
        `  '${g}.remove': { verb: 'DELETE', path: '${p}/{id}' },`,
        `  '${g}.restore': { verb: 'POST', path: '${p}/{id}/restore', etag: 'updatedAt' },`,
      ]
    : [
        location
          ? `  '${g}.list': { verb: 'GET', path: '${p}', query: { locationIds: 'list' } },`
          : `  '${g}.list': { verb: 'GET', path: '${p}' },`,
        location
          ? `  '${g}.get': { verb: 'GET', path: '${p}/{id}', query: { locationIds: 'list' }, etag: 'updatedAt' },`
          : `  '${g}.get': { verb: 'GET', path: '${p}/{id}', etag: 'updatedAt' },`,
        ...saveEntry,
      ];
  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.api,
    ANCHORS.apiEntries,
    'after',
    apiEntries.join('\n'),
    'di dalam `API_ROUTES`, sesudah entri terakhir',
  );

  // 4. Versi grup (urut abjad).
  if (versionsSrc !== null) {
    const spot = groupVersionsInsertion(versionsSrc, g);
    insertAt(
      plan,
      touched,
      SERVER_GEN_PATHS.apiVersions,
      spot.anchor,
      spot.position,
      `  ${g}: { latest: 1, deprecated: [] },`,
      'di dalam `API_GROUP_VERSIONS` (urut abjad)',
    );
  } else {
    plan.insert(SERVER_GEN_PATHS.apiVersions, {
      anchor: ANCHORS.groupVersionsEnd,
      position: 'after',
      snippet: '',
      manual: `Tambahkan \`${g}: { latest: 1, deprecated: [] },\` ke API_GROUP_VERSIONS di ${SERVER_GEN_PATHS.apiVersions}.`,
    });
  }

  // 5. Pendaftaran di tabel rute server.
  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.routes,
    ANCHORS.routesImport,
    'after',
    `import { ${name.camel}Routes } from '@server/modules/${name.camel}/routes';`,
    'bersama impor modul lain',
  );
  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.routes,
    ANCHORS.routesSpread,
    'after',
    `    ...${name.camel}Routes(),`,
    'di dalam `realRoutes()`, sesudah `...xRoutes(),` terakhir',
  );

  // 6. Tes registri (contoh input dan muatan terburuk).
  const examples = input.softDelete
    ? [
        `  '${g}.list': { status: 'deleted' },`,
        `  '${g}.get': { id: 'w1' },`,
        `  '${g}.save': { id: 'w1', name: 'Alfa' },`,
        `  '${g}.setStatus': { id: 'w1', status: 'inactive' },`,
        `  '${g}.remove': { id: 'w1' },`,
        `  '${g}.restore': { id: 'w1' },`,
      ]
    : location
      ? [
          `  '${g}.list': { locationIds: ['l1'] },`,
          `  '${g}.get': { id: 'w1', locationIds: ['l1'] },`,
          `  '${g}.save': { id: 'w1', locationId: 'l1', name: 'Alfa' },`,
        ]
      : [
          `  '${g}.list': null,`,
          `  '${g}.get': { id: 'w1' },`,
          `  '${g}.save': { id: 'w1', name: 'Alfa' },`,
        ];
  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.apiTest,
    ANCHORS.examplesEnd,
    'before',
    examples.join('\n'),
    'di dalam `EXAMPLES`, sebelum `};` penutup',
  );
  const worst = input.softDelete
    ? [
        `  '${g}.save': { id: UUID, name: text(${120}) },`,
        `  '${g}.setStatus': { id: UUID, status: 'inactive' },`,
        `  '${g}.restore': { id: UUID },`,
      ]
    : [`  '${g}.save': { id: UUID, ${location ? 'locationId: UUID, ' : ''}name: text(120) },`];
  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.bodyTest,
    ANCHORS.worstEnd,
    'before',
    worst.join('\n'),
    'di dalam `WORST`, sebelum `};` penutup (hanya rute POST/PUT/PATCH bertubuh JSON)',
  );

  // 7. Reset seed.
  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.seedData,
    ANCHORS.resetTables,
    'after',
    `  '${table}',`,
    'di dalam `RESET_TABLES` (tabel anak lebih dulu; tabel ini daun tanpa anak FK, jadi paling atas aman)',
  );

  // 8. Soft delete: daftar tabel, tes migrasi, dan pengecualian pemindai.
  if (input.softDelete) {
    insertAt(
      plan,
      touched,
      SERVER_GEN_PATHS.softDelete,
      ANCHORS.softDeleteTables,
      'before',
      `  '${table}',`,
      'di `SOFT_DELETE_TABLES`',
    );
    const entries = await exemptEntriesFor(repoPath, repoText, table);
    if (entries.length === 0) {
      note(
        `Pemindai soft delete tidak menemukan rujukan tak tersaring di ${repoPath}; periksa dengan bun test server/src/core/soft-delete-guard.test.ts (butuh DB) bila kueri diubah.`,
      );
    } else {
      insertAt(
        plan,
        touched,
        SERVER_GEN_PATHS.softDeletePending,
        ANCHORS.exemptEnd,
        'before',
        entries.map(formatExemptEntry).join('\n'),
        'di `SOFT_DELETE_EXEMPT` (kunci dihitung dari teks repo; hitung ulang bila kueri berubah)',
      );
    }
  }

  // 9. Langkah manual.
  if (!withMigration) {
    note(
      `Migrasi tidak dibuat: tabel "${table}" harus dibuat lewat migrasimu sendiri, ditulis SESUDAH perintah ini (bun run qc make:migration tabel_${table}), dengan kolom yang sama dengan ${repoPath}${input.softDelete ? `, termasuk deleted_at, deleted_by, dan indeks unik ${table}_key_live (key, deleted_at)` : ''}. Tanpa tabel itu server/scripts/seed.test.ts gagal (RESET_TABLES memuat nama yang tak ada).`,
    );
  }
  if (permission.scope === 'bu') {
    note(
      `Modul "${permission.module}" ber-BU: kerangka ini berbentuk global. WAJIB menambah relasi ke BU (kolom bu_id atau tabel penghubung), filter baca EXISTS dengan himpunan BU yang boleh dilihat (kosong = tanpa hasil), jawaban NOT_FOUND untuk data di luar hak, dan pemeriksaan canActOnAllBus pada jalur tulis; lihat docs/adding-a-module.md bagian "Modul ber-BU". Tanpa itu semua pemegang izin melihat semua data.`,
    );
  }
  if (permission.scope === 'location') {
    note(
      `Modul "${permission.module}" berlokasi: kerangka memakai kolom location_id dan scope 'location'. Tinjau tes lokasi terlarang/nonaktif (docs/adding-a-module.md, "Modul berlokasi") dan tampilan kolom Lokasi di web.`,
    );
  }
  if (!input.fragmentPlanned) {
    note(
      `Fragmen changelog (perubahan shared/ dihitung server DAN desktop): bun run qc make:changelog both -m "feat(${name.kebab}): modul ${vars.noun}".`,
    );
  }
  note(
    `${input.webPlanned ? '' : 'Sisi web belum dibuat (queries, halaman, form): lihat docs/adding-a-module.md bagian 3. '}Tautan Log Audit per entitas (opsional) perlu entri di shared/audit.ts dan server/src/modules/activity/service.ts.`,
  );
  note(
    'Tes server membutuhkan MariaDB: jalankan bun run --cwd server test src/modules/' +
      `${name.camel} setelah bun run qc db:up (atau db:provision). Generator tidak menjalankan tes yang butuh DB.`,
  );

  return { plan, created, touched: [...touched], notes, vars };
}

// ------------------------------------------------------------------------------------------------------------------
// make:route
// ------------------------------------------------------------------------------------------------------------------

/** Tebakan nama folder modul dari id grup: `widgets` -> `widget`, `categories` -> `category` (hanya dipakai bila foldernya ada). */
export function singularGuess(group: string): string[] {
  const guesses = [group];
  if (group.endsWith('ies')) guesses.push(`${group.slice(0, -3)}y`);
  if (group.endsWith('es')) guesses.push(group.slice(0, -2));
  if (group.endsWith('s')) guesses.push(group.slice(0, -1));
  return guesses;
}

export function planServerRoute(
  ctx: ServerGenContext,
  input: ServerRouteInput,
  loadTemplate: TemplateLoader = realTemplateLoader,
): ServerPlan {
  const { fs, root } = ctx;
  const match = /^([a-z][A-Za-z0-9]*)\.([a-z][A-Za-z0-9]*)$/.exec(input.id);
  if (!match) {
    throw new UsageError(
      `Id rute "${input.id}" tidak sah: bentuknya <grup>.<aksi> dengan camelCase, mis. widgets.archive.`,
    );
  }
  const group = match[1] as string;
  const action = match[2] as string;
  const groupName = parseName(group, 'grup rute');
  const actionName = parseName(action, 'aksi rute');
  checkIdentifier(actionName, 'Aksi rute');
  const permission = resolvePermission({
    module: input.permission.module,
    ...(input.permission.level
      ? {
          read: input.permission.level,
          write: input.permission.level,
          manage: input.permission.level,
        }
      : {}),
  });
  const level =
    input.permission.level ?? (input.verb === 'GET' ? permission.read : permission.write);
  if (permission.scope === 'location') {
    throw new CliError(
      `Rute di modul berlokasi ("${permission.module}") perlu scope 'location', input locationId/locationIds, dan pemeriksaan lokasi baris di service: generator belum menebaknya.`,
      [
        'Tulis rute ini manual mengikuti docs/adding-a-module.md bagian "Modul berlokasi" dan contoh server/src/modules/handover/routes.ts.',
      ],
    );
  }

  const contractSrc = readIfExists(ctx, SERVER_GEN_PATHS.contract);
  const apiSrc = readIfExists(ctx, SERVER_GEN_PATHS.api);
  const versionsSrc = readIfExists(ctx, SERVER_GEN_PATHS.apiVersions);
  if (contractSrc === null || apiSrc === null) {
    throw new CliError(
      `${SERVER_GEN_PATHS.contract} atau ${SERVER_GEN_PATHS.api} tidak ditemukan; jalankan dari akar proyek.`,
    );
  }
  if (!registeredGroups(versionsSrc).has(group)) {
    throw new CliError(`Grup rute "${group}" belum ada di API_GROUP_VERSIONS.`, [
      `Untuk modul baru pakai bun run qc make:module; untuk grup yang ada, periksa ejaan (camelCase, mis. stickerTypes).`,
    ]);
  }
  if (hasId(contractSrc, input.id) || hasId(apiSrc, input.id)) {
    throw new CliError(`Id rute "${input.id}" sudah ada; generator tidak pernah menimpa rute.`, [
      `Perubahan yang merusak kompatibilitas = id baru "${input.id}@2" dengan kebijakan versi (CLAUDE.md, "Kebijakan versi API"; docs/adding-a-module.md).`,
    ]);
  }

  const groupKebab = groupName.kebab;
  const path =
    input.path ??
    `/${groupKebab}/${input.verb === 'GET' || input.verb === 'DELETE' ? '' : '{id}/'}${actionName.kebab}`.replace(
      /\/$/,
      '',
    );
  if (!/^\/[a-z0-9{}/-]+$/.test(path) || path.includes('//')) {
    throw new UsageError(`Jalur "${path}" tidak sah: huruf kecil, angka, "-", "/" dan {id}.`);
  }
  const hasPathId = path.includes('{id}');
  if (/\{(?!id\})[^}]*\}/.test(path)) {
    throw new UsageError(
      'Hanya parameter jalur {id} yang didukung generator; tulis parameter lain manual.',
    );
  }
  if (usedVerbPaths(apiSrc).has(`${input.verb} ${path.replace(/\{[^}]+\}/g, '{}')}`)) {
    throw new CliError(`Kombinasi ${input.verb} ${path} sudah dipakai rute lain di API_ROUTES.`, [
      'Verba + jalur harus unik (dijaga shared/api.test.ts); pilih jalur lain.',
    ]);
  }
  if (
    input.status !== undefined &&
    (!Number.isInteger(input.status) || input.status < 200 || input.status > 299)
  ) {
    throw new UsageError('--status harus kode sukses 2xx.');
  }

  // Modul server tujuan.
  const moduleName =
    input.module ??
    singularGuess(group).find((guess) => fs.exists(join(root, `server/src/modules/${guess}`)));
  if (moduleName === undefined || !fs.exists(join(root, `server/src/modules/${moduleName}`))) {
    throw new CliError(
      `Folder modul server untuk grup "${group}" tidak ditemukan${input.module ? ` (server/src/modules/${input.module})` : ''}.`,
      ['Sebutkan folder modul lewat --module <folder>.'],
    );
  }
  const moduleDir = `server/src/modules/${moduleName}`;
  const stubFile = `${moduleDir}/${actionName.kebab}.ts`;
  const testFile = `${moduleDir}/${actionName.kebab}.rest.test.ts`;
  for (const rel of [stubFile, testFile]) {
    if (fs.exists(join(root, rel)))
      throw new CliError(`Berkas ${rel} sudah ada; pilih nama aksi lain.`);
  }

  const bodied = input.verb === 'POST' || input.verb === 'PUT' || input.verb === 'PATCH';
  const inputType = `${actionName.pascal}${groupName.pascal}Input`;
  const resultType = `${actionName.pascal}${groupName.pascal}Result`;
  const functionName = `${actionName.camel}${groupName.pascal}`;
  const validatorName = `validate${actionName.pascal}${groupName.pascal}`;
  const inputShape: 'id' | 'empty' | 'null' = hasPathId ? 'id' : bodied ? 'empty' : 'null';

  const sharedRel = `shared/${moduleName.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}.ts`;
  const sharedExists = fs.exists(join(root, sharedRel));
  const typesModule = sharedExists
    ? `@shared/${sharedRel.slice('shared/'.length, -3)}`
    : '@shared/contract';

  const vars: Record<string, string> = {
    id: input.id,
    group,
    action,
    module: permission.module,
    level,
    verb: input.verb,
    path,
    inputType,
    resultType,
    functionName,
    validatorName,
    typesModule,
    restMethod: { GET: 'get', POST: 'post', PUT: 'put', PATCH: 'patch', DELETE: 'del' }[input.verb],
    pathTest: path.replaceAll('{id}', 'tidak-ada'),
  };

  const plan = createPlan(fs, root, input.dryRun);
  const created = [stubFile, testFile];
  const touched = new Set<string>();
  const notes: string[] = [];
  const note = (text: string) => {
    notes.push(text);
    plan.note(text);
  };

  // Berkas baru milik rute ini (validator + fungsi stub, dan tes izin).
  const flags: Flags = {
    id: inputShape === 'id',
    empty: inputShape === 'empty',
    none: inputShape === 'null',
    bodied,
    nobody: !bodied,
  };
  const tpl = (file: string) =>
    render(applyTags(loadTemplate(`route/${file}.tpl`), flags, `route/${file}`), vars);
  plan.create(stubFile, tpl('stub.ts'));
  plan.create(testFile, tpl('rest.test.ts'));

  // Tipe input/hasil: ke berkas shared modul bila ada, selain itu ke contract.ts (sebelum `ApiContract`).
  const typesSnippet = tpl('types.ts').replace(/\n+$/, '');
  if (sharedExists) {
    insertAt(
      plan,
      touched,
      sharedRel,
      ANCHORS.endOfFile,
      'after',
      `\n${typesSnippet}`,
      'di akhir berkas',
    );
    const imported = inputShape === 'null' ? [resultType] : [inputType, resultType];
    insertAt(
      plan,
      touched,
      SERVER_GEN_PATHS.contract,
      ANCHORS.contractImport,
      'after',
      `import type { ${imported.sort().join(', ')} } from './${sharedRel.slice('shared/'.length, -3)}';`,
      'bersama impor lain di bagian atas',
    );
  } else {
    insertAt(
      plan,
      touched,
      SERVER_GEN_PATHS.contract,
      ANCHORS.contractInterface,
      'before',
      `${typesSnippet}\n`,
      'tepat sebelum `export interface ApiContract`',
    );
  }

  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.contract,
    ANCHORS.contractEntries,
    'after',
    `  '${input.id}': { input: ${inputShape === 'null' ? 'null' : inputType}; output: ${resultType} };`,
    'di dalam `interface ApiContract`, sesudah entri terakhir',
  );

  const apiParts = [`verb: '${input.verb}'`, `path: '${path}'`];
  if (input.status !== undefined && input.status !== 200) apiParts.push(`status: ${input.status}`);
  if (input.verb === 'PATCH') apiParts.push(`etag: 'updatedAt'`);
  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.api,
    ANCHORS.apiEntries,
    'after',
    `  '${input.id}': { ${apiParts.join(', ')} },`,
    'di dalam `API_ROUTES`, sesudah entri terakhir',
  );
  if (input.verb === 'PATCH') {
    note(
      `PATCH wajib memberi ETag (\`etag: 'updatedAt'\` sudah ditulis): pastikan DTO hasil (${resultType}) memuat \`updatedAt\` (shared/api.test.ts menjaganya).`,
    );
  }

  const exampleInput =
    inputShape === 'id' ? "{ id: 'w1' }" : inputShape === 'empty' ? '{}' : 'null';
  insertAt(
    plan,
    touched,
    SERVER_GEN_PATHS.apiTest,
    ANCHORS.examplesEnd,
    'before',
    `  '${input.id}': ${exampleInput},`,
    'di dalam `EXAMPLES`, sebelum `};` penutup',
  );
  if (bodied) {
    insertAt(
      plan,
      touched,
      SERVER_GEN_PATHS.bodyTest,
      ANCHORS.worstEnd,
      'before',
      `  '${input.id}': ${inputShape === 'id' ? '{ id: UUID }' : '{}'},`,
      'di dalam `WORST`, sebelum `};` penutup',
    );
  }

  // Rute di routes.ts modul: impor dari berkas baru + entri objek rute.
  const routesRel = `${moduleDir}/routes.ts`;
  const routesSrc = readIfExists(ctx, routesRel);
  const routeEntry = [
    `    '${input.id}': {`,
    `      permission: { module: '${permission.module}', level: '${level}' },`,
    `      validate: ${validatorName},`,
    inputShape === 'null'
      ? `      handler: (_input, ctx) => ${functionName}(ctx.env, ctx.user),`
      : `      handler: (input, ctx) => ${functionName}(ctx.env, input, ctx.user),`,
    `    },`,
  ].join('\n');
  const stubImport = `import { ${functionName}, ${validatorName} } from './${actionName.kebab}';`;
  if (routesSrc === null) {
    note(
      manualInsert(
        routesRel,
        'tidak ada; buat tabel rute modul lalu tambahkan entri ini',
        routeEntry,
      ),
    );
  } else {
    insertAt(
      plan,
      touched,
      routesRel,
      ANCHORS.moduleRoutesImport,
      'after',
      stubImport,
      'bersama impor lain',
    );
    insertAt(
      plan,
      touched,
      routesRel,
      ANCHORS.moduleRoutesEnd,
      'after',
      routeEntry,
      'di dalam objek yang dikembalikan fungsi rute modul, sebelum `};` penutup',
    );
    if (!routesSrc.includes('Extract<ApiId')) {
      note(
        `${routesRel} memakai union eksplisit untuk tipe \`Pick<RouteTable, ...>\`: tambahkan '${input.id}' ke union itu (kerangka make:module memakai Extract<ApiId, ...> sehingga tidak perlu).`,
      );
    }
  }
  note(
    `${stubFile}: isi validator dan fungsi (stub menjawab INTERNAL "belum diimplementasikan" sampai kamu menggantinya), sesuaikan tipe ${inputType} dan ${resultType} di ${sharedExists ? sharedRel : SERVER_GEN_PATHS.contract}, lalu lengkapi ${testFile}.`,
  );
  note(
    'Fragmen changelog server dan desktop (bun run qc make:changelog); potret kontrak dibuat ulang lewat bun run api:snapshot (otomatis di postApplySteps).',
  );

  return { plan, created, touched: [...touched], notes, vars };
}

// ------------------------------------------------------------------------------------------------------------------
// Setelah apply
// ------------------------------------------------------------------------------------------------------------------

/** Berkas TypeScript (termasuk TSX) yang dibuat atau disisipi (jalur relatif), untuk `biome check --write`. */
export function pathsToFormat(result: PlanResult): string[] {
  return [...new Set([...result.created, ...result.inserted])].filter((path) =>
    /\.tsx?$/.test(path),
  );
}

/**
 * Perintah yang dijalankan pemanggil sesudah `plan.apply()` non-dry-run, lewat `ctx.exec.run(argv, { cwd: ctx.root })`:
 * Biome merapikan hasil (impor terurut, lebar baris), lalu potret kontrak dibuat ulang. Kosong untuk dry-run.
 */
export function postApplySteps(result: PlanResult): string[][] {
  if (result.dryRun) return [];
  const steps: string[][] = [];
  const formatPaths = pathsToFormat(result);
  if (formatPaths.length > 0) steps.push(['bun', 'x', 'biome', 'check', '--write', ...formatPaths]);
  if (
    result.inserted.includes(SERVER_GEN_PATHS.api) ||
    result.inserted.includes(SERVER_GEN_PATHS.contract)
  ) {
    steps.push(['bun', 'run', 'api:snapshot']);
  }
  return steps;
}
