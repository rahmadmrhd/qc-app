// `bun run qc make:component <modul> <nama>`: komponen React kecil di `web/src/modules/<modul>/components/` beserta tes
// vitest-nya. Tanpa registrasi apa pun (komponen bukan rute). Perencananya ada di `gen/web.ts` (`planWebComponent`).

import { applyAndPrint, planWebComponent } from '../gen/web';
import { DRY_RUN_OPTION } from '../lib/args';
import { parseName } from '../lib/names';
import { type Command, UsageError } from '../lib/types';

const command: Command = {
  name: 'make:component',
  summary: 'Membuat komponen React kecil (beserta tes vitest) di modul web yang sudah ada.',
  usage: 'bun run qc make:component <modul> <nama> [--no-test] [--dry-run]',
  options: [
    {
      name: 'no-test',
      type: 'boolean',
      description: 'Jangan buat berkas tes (bawaan: tes dibuat).',
    },
    DRY_RUN_OPTION,
  ],
  examples: [
    'bun run qc make:component gadget status-card',
    'bun run qc make:component serial ringkasan-laporan --no-test',
  ],
  run(ctx) {
    const [rawModule, rawName, extra] = ctx.args.positionals;
    if (extra !== undefined) throw new UsageError(`Argumen berlebih: ${extra}`);
    const module = parseName(rawModule, 'nama modul');
    const component = parseName(rawName, 'nama komponen');
    const outcome = planWebComponent(ctx, {
      module,
      component,
      withTest: !ctx.args.flag('no-test'),
      dryRun: ctx.args.flag('dry-run'),
    });
    return applyAndPrint(ctx, outcome);
  },
};

export default command;
