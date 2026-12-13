// `bun run qc check:fast`: rangkaian pemeriksaan cepat TANPA basis data, mis. sebelum MariaDB tes disiapkan atau dinyalakan:
// typecheck semua paket, Biome, lalu penjaga arsitektur. Semua langkah selalu dijalankan sampai habis (bukan berhenti di galat
// pertama) supaya satu putaran memberi daftar masalah yang lengkap. Ini BUKAN pengganti `bun run check` (yang juga menjalankan
// seluruh tes, termasuk tes server ber-DB); ia hanya menangkap kelas galat yang tidak butuh DB.
import {
  DEFAULT_PARALLEL,
  formatSeconds,
  GUARDS,
  GUARDS_DOC,
  parseParallel,
  printTaskResults,
  runTasks,
  type Task,
  type TaskResult,
  VITE_NOTE,
} from '../lib/guards';
import { type Command, type Context, UsageError } from '../lib/types';

/** Paket yang punya perintah `typecheck`, sama dengan skrip `typecheck` di package.json akar. */
export const TYPECHECK_TASKS: readonly Task[] = [
  {
    id: 'tsc:scripts',
    title: 'Typecheck scripts (akar)',
    argv: ['bunx', 'tsc', '-p', 'tsconfig.json'],
  },
  {
    id: 'tsc:shared',
    title: 'Typecheck shared',
    argv: ['bun', 'run', '--cwd', 'shared', 'typecheck'],
  },
  { id: 'tsc:web', title: 'Typecheck web', argv: ['bun', 'run', '--cwd', 'web', 'typecheck'] },
  {
    id: 'tsc:server',
    title: 'Typecheck server',
    argv: ['bun', 'run', '--cwd', 'server', 'typecheck'],
  },
  {
    id: 'tsc:countrylock',
    title: 'Typecheck countrylock',
    argv: ['bun', 'run', '--cwd', 'countrylock', 'typecheck'],
  },
  {
    id: 'tsc:desktop',
    title: 'Typecheck desktop',
    argv: ['bun', 'run', '--cwd', 'desktop', 'typecheck'],
  },
];

export const LINT_TASK: Task = {
  id: 'biome',
  title: 'Biome (lint dan format)',
  argv: ['bun', 'run', 'lint'],
  hint: 'Perbaiki otomatis yang aman: bunx biome check --write <berkas>',
};

interface Stage {
  name: string;
  results: TaskResult[];
  skipped?: string;
}

function stageLine(ctx: Context, stage: Stage): boolean {
  if (stage.skipped !== undefined) {
    ctx.out.line(`  dilewati   ${stage.name} (${stage.skipped})`);
    return true;
  }
  const failed = stage.results.filter((result) => !result.ok);
  const total = stage.results.reduce((sum, result) => sum + result.ms, 0);
  const status = failed.length === 0 ? 'lolos     ' : 'GAGAL     ';
  const detail =
    failed.length === 0
      ? `${stage.results.length} langkah, ${formatSeconds(total)} kumulatif`
      : `gagal: ${failed.map((result) => result.task.id).join(', ')}`;
  ctx.out.line(`  ${status} ${stage.name} (${detail})`);
  return failed.length === 0;
}

const command: Command = {
  name: 'check:fast',
  summary: 'Pemeriksaan cepat tanpa DB: typecheck semua paket, Biome, lalu penjaga arsitektur.',
  usage: 'bun run qc check:fast [--skip-typecheck] [--verbose] [--parallel <n>]',
  options: [
    {
      name: 'skip-typecheck',
      type: 'boolean',
      description: 'Lewati typecheck (langkah paling lama); jalankan Biome dan penjaga saja.',
    },
    {
      name: 'verbose',
      type: 'boolean',
      description: 'Tampilkan seluruh keluaran tiap langkah (bukan hanya bagian galatnya).',
    },
    {
      name: 'parallel',
      type: 'string',
      valueName: 'n',
      description: `Jumlah proses bersamaan per tahap (1 sampai 16, bawaan ${DEFAULT_PARALLEL}).`,
    },
  ],
  examples: [
    'bun run qc check:fast',
    'bun run qc check:fast --skip-typecheck',
    'bun run qc check:fast --verbose',
  ],
  async run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    const verbose = ctx.args.flag('verbose');
    const parallel = parseParallel(ctx.args.string('parallel'));
    const skipTypecheck = ctx.args.flag('skip-typecheck');
    const stages: Stage[] = [];

    const runStage = async (
      name: string,
      tasks: readonly Task[],
      guards: boolean,
    ): Promise<void> => {
      ctx.out.step(`${name} (${tasks.length} langkah)`);
      const results = await runTasks(ctx, tasks, parallel);
      printTaskResults(ctx, results, { verbose, guards });
      stages.push({ name, results });
    };

    if (skipTypecheck) {
      stages.push({ name: 'Typecheck', results: [], skipped: '--skip-typecheck' });
    } else {
      await runStage('Typecheck', TYPECHECK_TASKS, false);
    }
    await runStage('Biome', [LINT_TASK], false);
    await runStage('Penjaga arsitektur', GUARDS, true);

    ctx.out.line();
    ctx.out.heading('Ringkasan check:fast');
    const allOk = stages.map((stage) => stageLine(ctx, stage)).every(Boolean);
    if (GUARDS.some((guard) => guard.vite)) ctx.out.dim(VITE_NOTE);
    ctx.out.line();
    if (allOk) {
      ctx.out.success(
        'Semua pemeriksaan tanpa DB lolos. Tes yang butuh DB: bun run check, dengan MariaDB tes menyala (bun run qc db:up, atau layanan MariaDB sendiri setelah bun run qc db:provision; pemilik: bun run db:tunnel).',
      );
      return 0;
    }
    ctx.out.error(`Ada pemeriksaan yang gagal. Rincian penjaga: ${GUARDS_DOC}`);
    return 1;
  },
};

export default command;
