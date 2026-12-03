// `bun run qc make:page <modul> <halaman>`: satu halaman web baru di modul yang sudah ada (daftar, View, atau form) lengkap
// dengan jenis halamannya di tabel `ROUTE_KINDS` (web/src/app/route-meta-coverage.test.ts). Perencananya ada di
// `gen/web.ts` (`planWebPage`); modul baru lengkap dibuat `make:module`.

import { applyAndPrint, planWebPage, WEB_PAGE_KINDS, type WebPageKind } from '../gen/web';
import { DRY_RUN_OPTION } from '../lib/args';
import { parseName } from '../lib/names';
import { type Command, UsageError } from '../lib/types';

const command: Command = {
  name: 'make:page',
  summary: 'Membuat satu halaman web (daftar, View, atau form) di modul yang sudah ada.',
  usage:
    'bun run qc make:page <modul> <halaman> [--kind list|view|form] [--title "Judul"] [--permission <kunci>] [--dry-run]',
  options: [
    {
      name: 'kind',
      type: 'string',
      valueName: 'list|view|form',
      description:
        'Jenis halaman (bawaan form). list: /<modul>/<halaman> (DataTable). view: /<modul>/<halaman>/$<halaman>Id (ViewPage). form: /<modul>/<halaman> (FormPage sempit).',
    },
    {
      name: 'title',
      type: 'string',
      valueName: 'Judul',
      description: 'Judul halaman dan crumb (bawaan: nama halaman berhuruf kapital).',
    },
    {
      name: 'permission',
      type: 'string',
      valueName: 'kunci',
      description: 'Kunci izin rute (ModuleKey). Bawaan: dibaca dari rute index.tsx modul itu.',
    },
    DRY_RUN_OPTION,
  ],
  examples: [
    'bun run qc make:page gadget pengaturan --kind form',
    'bun run qc make:page gadget arsip --kind list --title "Arsip Gadget"',
    'bun run qc make:page gadget part --kind view',
  ],
  run(ctx) {
    const [rawModule, rawPage, extra] = ctx.args.positionals;
    if (extra !== undefined) throw new UsageError(`Argumen berlebih: ${extra}`);
    const module = parseName(rawModule, 'nama modul');
    const page = parseName(rawPage, 'nama halaman');
    const kind = ctx.args.string('kind') ?? 'form';
    if (!(WEB_PAGE_KINDS as readonly string[]).includes(kind)) {
      throw new UsageError(`--kind harus salah satu dari: ${WEB_PAGE_KINDS.join(', ')}`);
    }
    const title = ctx.args.string('title');
    const permission = ctx.args.string('permission');
    const outcome = planWebPage(ctx, {
      module,
      page,
      kind: kind as WebPageKind,
      ...(title !== undefined ? { title } : {}),
      ...(permission !== undefined ? { permission } : {}),
      dryRun: ctx.args.flag('dry-run'),
    });
    return applyAndPrint(ctx, outcome);
  },
};

export default command;
