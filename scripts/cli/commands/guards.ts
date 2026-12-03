// `bun run qc guards`: menjalankan penjaga arsitektur yang TIDAK butuh DB dan merangkum hasilnya per penjaga. Daftarnya ada
// di `lib/guards.ts`; penjelasan tiap penjaga ada di docs/dev/guards.md (jangkar tercetak saat gagal).
import {
  anchorUrl,
  GUARDS,
  GUARDS_DOC,
  parseParallel,
  printTaskResults,
  runTasks,
  selectGuards,
  VITE_NOTE,
} from '../lib/guards';
import type { Command } from '../lib/types';
import { UsageError } from '../lib/types';

const command: Command = {
  name: 'guards',
  summary:
    'Menjalankan penjaga arsitektur tanpa DB (soft delete, migrasi, halaman web, dll.) dan merangkum per penjaga.',
  usage: 'bun run qc guards [--only <id>]... [--list] [--verbose] [--parallel <n>]',
  options: [
    {
      name: 'only',
      type: 'string[]',
      valueName: 'id',
      description: 'Hanya penjaga ini (berulang untuk beberapa). Lihat daftar id dengan --list.',
    },
    { name: 'list', type: 'boolean', description: 'Tampilkan daftar penjaga lalu keluar.' },
    {
      name: 'verbose',
      type: 'boolean',
      description: 'Tampilkan seluruh keluaran penjaga (bukan hanya bagian galatnya).',
    },
    {
      name: 'parallel',
      type: 'string',
      valueName: 'n',
      description: 'Jumlah penjaga yang berjalan bersamaan (1 sampai 16, bawaan 3).',
    },
  ],
  examples: [
    'bun run qc guards',
    'bun run qc guards --only soft-delete',
    'bun run qc guards --only page-frame --only raw-palette --verbose',
    'bun run qc guards --list',
  ],
  async run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    if (ctx.args.flag('list')) {
      ctx.out.heading('Penjaga arsitektur (tanpa DB)');
      for (const guard of GUARDS) {
        ctx.out.line(`  ${guard.id.padEnd(24)} ${guard.title}`);
        ctx.out.dim(`  ${' '.repeat(24)} ${anchorUrl(guard) ?? '(belum ada jangkar di docs)'}`);
      }
      return 0;
    }
    const guards = selectGuards(ctx.args.list('only'));
    const parallel = parseParallel(ctx.args.string('parallel'));
    ctx.out.step(
      `Menjalankan ${guards.length} penjaga (${parallel} bersamaan); rincian: ${GUARDS_DOC}`,
    );
    const results = await runTasks(ctx, guards, parallel);
    const failed = printTaskResults(ctx, results, {
      verbose: ctx.args.flag('verbose'),
      guards: true,
    });
    if (guards.some((guard) => guard.vite)) ctx.out.dim(VITE_NOTE);
    ctx.out.line();
    if (failed === 0) {
      ctx.out.success(`Semua ${results.length} penjaga lolos.`);
      return 0;
    }
    ctx.out.error(
      `${failed} dari ${results.length} penjaga gagal: ${results
        .filter((result) => !result.ok)
        .map((result) => result.task.id)
        .join(', ')}`,
    );
    ctx.out.line('Ulangi satu penjaga: bun run qc guards --only <id>');
    return 1;
  },
};

export default command;
