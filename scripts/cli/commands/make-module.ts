// `bun run qc make:module <nama>`: modul baru lintas lapis (shared, server, migrasi, web) dalam SATU rencana. Perencananya
// ada di `gen/server.ts` (`planServerModule`) dan `gen/web.ts` (`planWebModule`); keduanya menulis ke Plan yang sama dan
// `apply()` dipanggil sekali, jadi bila salah satu sisi menolak, tidak ada satu berkas pun yang ditulis.

import { MODULES } from '../../../shared/permissions';
import { wibParts } from '../../../shared/wib';
import { COMPONENTS, parseFragment } from '../../changelog';
import { finish, printSteps, runPostApply } from '../gen/apply';
import {
  labelNoun,
  type ModuleScope,
  NEW_PERMISSION_STEPS,
  planServerModule,
  pluralizeName,
  resolvePermission,
  type ServerPlan,
} from '../gen/server';
import { planWebModule, type WebOutcome } from '../gen/web';
import { DRY_RUN_OPTION } from '../lib/args';
import { createPlan, printPlan } from '../lib/files';
import { type Name, parseName } from '../lib/names';
import { changelogDir } from '../lib/project';
import { CliError, type Command, type Context, UsageError } from '../lib/types';

/** Nama jadi nama tabel dan indeks (`<tabel>_key_live` <= 64 karakter), jadi dibatasi lebih pendek dari bawaan. */
export const MODULE_NAME_MAX = 40;

const LABEL_PATTERN = /^[A-Za-z][A-Za-z0-9]*(?:[ -][A-Za-z0-9]+)*$/;
const SCOPES: readonly ModuleScope[] = ['global', 'location', 'bu'];

/** Label masuk ke literal kode (string, atribut JSX, komentar SQL), jadi hanya huruf, angka, spasi, dan "-". */
export function parseLabel(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (raw.length > MODULE_NAME_MAX || !LABEL_PATTERN.test(raw)) {
    throw new UsageError(
      `--label "${raw}" tidak sah: huruf, angka, satu spasi atau "-" sebagai pemisah, diawali huruf, maksimal ${MODULE_NAME_MAX} karakter.`,
    );
  }
  return raw;
}

function permissionKey(raw: string | undefined, name: Name): string {
  if (raw !== undefined) return raw;
  // Satu-satunya tebakan yang aman: nama modul persis sama dengan kunci izin yang sudah ada.
  if ((MODULES as readonly string[]).includes(name.camel)) return name.camel;
  throw new UsageError(
    `--permission wajib diisi dengan kunci izin yang sudah ada (${MODULES.join(', ')}). Generator tidak membuat izin baru dan tidak menebaknya.`,
  );
}

/** DTO di `shared/<kebab>.ts` yang sudah ada (mis. sisi server dibuat lebih dulu): punya `status`? */
function existingDto(ctx: Context, name: Name): { typesModule: string; hasStatus: boolean } | null {
  const rel = `shared/${name.kebab}.ts`;
  const abs = `${ctx.root}/${rel}`;
  if (!ctx.fs.exists(abs)) return null;
  const body = new RegExp(`export interface ${name.pascal}Dto \\{([\\s\\S]*?)\\n\\}`).exec(
    ctx.fs.readFile(abs).replaceAll('\r\n', '\n'),
  )?.[1];
  if (body === undefined) return null;
  return { typesModule: `@shared/${name.kebab}`, hasStatus: /^\s*status\??:/m.test(body) };
}

function fragmentFor(ctx: Context, name: Name, noun: string): { file: string; content: string } {
  const { year, month, day } = wibParts(ctx.now().getTime());
  const stamp = `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
  const file = `${stamp}-modul-${name.kebab}.md`;
  const content = `feat(${name.kebab}): modul ${noun}\n`;
  parseFragment(file, content);
  return { file, content };
}

const command: Command = {
  name: 'make:module',
  summary: 'Membuat modul baru lintas lapis: kontrak, server, migrasi, tes, dan halaman web.',
  usage:
    'bun run qc make:module <nama> --permission <kunci> [--label "Nama Tampil"] [--plural nama] [--soft-delete] [--scope global|location|bu] [--no-web] [--no-server] [--no-migration] [--with-fragment] [--dry-run]',
  options: [
    {
      name: 'permission',
      type: 'string',
      valueName: 'kunci',
      description:
        'Kunci izin YANG SUDAH ADA (MODULES di shared/permissions.ts). Boleh dilewati hanya bila nama modul sama dengan kuncinya.',
    },
    {
      name: 'label',
      type: 'string',
      valueName: 'Nama Tampil',
      description:
        'Nama tampil modul untuk menu dan teks (huruf, angka, spasi, "-"). Bawaan: dari nama.',
    },
    {
      name: 'plural',
      type: 'string',
      valueName: 'nama',
      description: 'Nama jamak (grup rute, tabel, jalur). Bawaan: jamak bahasa Inggris dari nama.',
    },
    {
      name: 'soft-delete',
      type: 'boolean',
      description: 'Status aktif/nonaktif, hapus dan pulihkan (soft delete) di server.',
    },
    {
      name: 'scope',
      type: 'string',
      valueName: 'global|location|bu',
      description:
        'Pemeriksa saja: cakupan mengikuti klasifikasi izin; bila tidak cocok, perintah ditolak.',
    },
    { name: 'no-web', type: 'boolean', description: 'Hanya shared dan server.' },
    {
      name: 'no-server',
      type: 'boolean',
      description: 'Hanya web (kontrak REST dianggap sudah ada).',
    },
    {
      name: 'no-migration',
      type: 'boolean',
      description: 'Tanpa berkas migrasi (tabelnya kamu siapkan sendiri).',
    },
    {
      name: 'with-fragment',
      type: 'boolean',
      description: 'Sekalian membuat fragmen changelog server dan desktop.',
    },
    DRY_RUN_OPTION,
  ],
  examples: [
    'bun run qc make:module gudang --permission item --dry-run',
    'bun run qc make:module vendor --permission item --soft-delete --label "Pemasok" --with-fragment',
    'bun run qc make:module laporan-harian --permission sticker --plural laporan-harian-data --no-web',
  ],
  async run(ctx) {
    const [raw, extra] = ctx.args.positionals;
    if (extra !== undefined) throw new UsageError(`Argumen berlebih: ${extra}`);
    const name = parseName(raw, 'nama modul', MODULE_NAME_MAX);
    const noWeb = ctx.args.flag('no-web');
    const noServer = ctx.args.flag('no-server');
    const softDelete = ctx.args.flag('soft-delete');
    const noMigration = ctx.args.flag('no-migration');
    const dryRun = ctx.args.flag('dry-run');
    if (noWeb && noServer) {
      throw new UsageError(
        '--no-web dan --no-server tidak bisa dipakai bersama: tidak ada yang dibuat.',
      );
    }
    if (noServer) {
      for (const [flag, given] of [
        ['--soft-delete', softDelete],
        ['--no-migration', noMigration],
      ] as const) {
        if (given) {
          throw new UsageError(
            `${flag} hanya mengubah sisi server, jadi tidak didukung bersama --no-server.`,
          );
        }
      }
    }
    const label = parseLabel(ctx.args.string('label'));
    const rawPlural = ctx.args.string('plural');
    const plural =
      rawPlural === undefined
        ? pluralizeName(name)
        : parseName(rawPlural, 'nama jamak', MODULE_NAME_MAX);

    const key = permissionKey(ctx.args.string('permission'), name);
    // Melempar bila kuncinya belum ada, lengkap dengan langkah manual membuat izin baru.
    const permission = resolvePermission({ module: key });
    const scope = ctx.args.string('scope');
    if (scope !== undefined) {
      if (!(SCOPES as readonly string[]).includes(scope)) {
        throw new UsageError(`--scope harus salah satu dari: ${SCOPES.join(', ')}`);
      }
      if (scope !== permission.scope) {
        throw new UsageError(
          `--scope ${scope} tidak cocok dengan izin "${key}" yang bercakupan ${permission.scope}. Cakupan mengikuti klasifikasi izin (LOCATION_MODULES, BU_MODULES); pilih --permission lain atau hapus --scope.`,
        );
      }
    }
    if (!noWeb && permission.scope === 'location') {
      throw new CliError(
        `Halaman web untuk modul berlokasi (izin "${key}") belum didukung generator: daftar butuh locationIds dan form butuh locationId.`,
        [
          'Tambahkan --no-web, lalu tulis halamannya manual mengikuti docs/adding-a-module.md bagian "Modul berlokasi".',
        ],
      );
    }

    const noun = label === undefined ? name.words.join(' ') : labelNoun(label);
    const withFragment = ctx.args.flag('with-fragment');

    // SEMUA perencanaan (yang dapat menolak) selesai sebelum satu-satunya apply().
    let server: ServerPlan | undefined;
    if (!noServer) {
      server = await planServerModule(ctx, {
        name,
        plural,
        softDelete,
        permission: { module: key },
        dryRun,
        ...(label !== undefined ? { label } : {}),
        migration: !noMigration,
        webPlanned: !noWeb,
        fragmentPlanned: withFragment,
      });
    }
    let web: WebOutcome | undefined;
    if (!noWeb) {
      const dto = noServer ? existingDto(ctx, name) : null;
      web = planWebModule(
        ctx,
        {
          name,
          permission: key,
          apiGroup: plural.camel,
          dtoName: `${name.pascal}Dto`,
          saveInputName: `Save${name.pascal}Input`,
          label: noun,
          ...(label !== undefined ? { menuLabel: label } : {}),
          ...(noServer
            ? (dto ?? {})
            : {
                typesModule: `@shared/${name.kebab}`,
                hasStatus: softDelete,
                contractPlanned: true,
              }),
          dryRun,
        },
        server?.plan,
      );
    }
    const plan = server?.plan ?? web?.plan ?? createPlan(ctx.fs, ctx.root, dryRun);
    if (withFragment) {
      const fragment = fragmentFor(ctx, name, noun);
      for (const component of COMPONENTS) {
        plan.create(`${changelogDir(component)}/${fragment.file}`, fragment.content);
      }
    }

    const result = plan.apply();
    printPlan(ctx.out, result);
    ctx.out.line();
    ctx.out.line(
      `${result.created.length} berkas baru, ${new Set(result.inserted).size} berkas disisipi${dryRun ? ' (rencana)' : ''}.`,
    );
    if (web !== undefined && web.warnings.length > 0) {
      ctx.out.line();
      ctx.out.warn('Perlu diperiksa:');
      for (const warning of web.warnings) ctx.out.line(`  - ${warning}`);
    }
    const failed = await runPostApply(ctx, result);

    const steps: string[] = [];
    if (server !== undefined) {
      steps.push(
        `Isi kerangka server: shared/${name.kebab}.ts (DTO dan batas), server/src/modules/${name.camel}/ (validate, service, repo)${noMigration ? '' : ' dan migrasinya'}.`,
      );
    }
    if (web !== undefined) {
      steps.push(
        `Sesuaikan web/src/modules/${name.kebab}/ (kolom, form, schemas) dengan kontraknya. Butir menu masuk grup "Data Master" berikon Package di web/src/app/navigation.ts; web/src/app/navigation.test.ts menyematkan isi menu, jadi sesuaikan harapannya.`,
      );
    }
    steps.push(
      'bun run qc sync (potret kontrak dan pohon rute web/src/routeTree.gen.ts; wajib sebelum typecheck web).',
      'bun run qc check:fast (typecheck, Biome, penjaga arsitektur; tanpa DB).',
      withFragment
        ? 'Periksa ringkasan fragmen changelog yang dibuat (server/changelog.d dan desktop/changelog.d), lalu: bun run changelog validate server dan bun run changelog validate desktop.'
        : `bun run qc make:changelog both -m "feat(${name.kebab}): modul ${noun}"`,
    );
    if (server !== undefined) {
      steps.push(
        `Tes yang butuh DB: bun run --cwd server test src/modules/${name.camel} (juga src/core/soft-delete-guard.test.ts, src/core/migrate.test.ts, scripts/seed.test.ts).`,
      );
    }
    if (web !== undefined) {
      steps.push(
        'Belum dibuat generator: hapus/pulihkan dan ActivityLog di web, filter jamak, aksi massal, panduan interaktif.',
      );
    }
    steps.push(
      [
        `Izin: modul ini menumpang izin "${key}" yang sudah ada, jadi semua pemegangnya langsung bisa memakainya. Bila butuh kunci izin SENDIRI, kerjakan manual lalu ganti rujukan "${key}" di kode modul:`,
        ...NEW_PERMISSION_STEPS.map((step) => `       - ${step}`),
      ].join('\n'),
    );
    printSteps(ctx.out, steps);
    return finish(ctx.out, failed);
  },
};

export default command;
