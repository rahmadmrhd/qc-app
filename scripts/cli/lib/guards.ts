// Registri penjaga arsitektur yang TIDAK butuh basis data, dan pelari tugas (`Task`) bersama `qc guards` dan
// `qc check:fast`. Tiap penjaga = satu proses (bun test atau vitest per berkas) supaya hasilnya dapat dikelompokkan
// per penjaga; proses dijalankan lewat `ctx.exec` (argv array, tanpa shell) sehingga dapat disuntik di tes.
//
// Catatan batas: `Exec` tidak punya batas waktu proses. Untuk `bun test` dipasang `--timeout` (batas per tes); vitest memakai
// `testTimeout` dari konfigurasinya. Proses yang menggantung harus dihentikan manual (Ctrl+C).
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { type Context, UsageError } from './types';

export const GUARDS_DOC = 'docs/dev/guards.md';
/** Batas waktu per tes untuk `bun test` (Windows lambat bila beban tinggi; bawaan Bun 5 dtk terlalu pendek). */
export const TEST_TIMEOUT_MS = 60_000;
export const DEFAULT_PARALLEL = 3;

/** Satu proses yang dijalankan dan dinilai dari kode keluarnya. */
export interface Task {
  id: string;
  title: string;
  argv: readonly string[];
  /** Relatif terhadap akar repositori; kosong = akar. */
  cwd?: string;
  /** Satu baris petunjuk tambahan saat gagal (mis. perintah bantu). */
  hint?: string;
  /** Dijalankan sendiri (satu per satu) sebelum tugas lain dimulai. */
  first?: boolean;
}

export interface GuardDef extends Task {
  /** Jangkar di docs/dev/guards.md; `null` = belum punya bagian sendiri di dokumen itu. */
  anchor: string | null;
  /** Memuat konfigurasi vite (membangkitkan ulang routeTree.gen.ts sebagai efek samping). */
  vite?: boolean;
  /** Id penjaga induk: `--only <induk>` ikut menjalankan penjaga ini (satu penjaga dengan tes di dua paket). */
  group?: string;
}

const bunTest = (file: string, extra: readonly string[] = []): string[] => [
  'bun',
  'test',
  file,
  '--timeout',
  String(TEST_TIMEOUT_MS),
  ...extra,
];
const vitest = (file: string): string[] => ['bun', 'run', '--cwd', 'web', 'test', file];

/**
 * Penjaga arsitektur yang berjalan tanpa DB. Id dipakai untuk `--only`; `anchor` = bagian di docs/dev/guards.md.
 * Penjaga yang butuh DB (tes server lainnya) sengaja tidak ada di sini.
 */
export const GUARDS: readonly GuardDef[] = [
  {
    id: 'soft-delete',
    anchor: 'soft-delete',
    title: 'Soft delete: FROM/JOIN tersaring atau terdaftar',
    argv: bunTest('src/core/soft-delete-guard.test.ts'),
    cwd: 'server',
    hint: 'bun run qc guard:soft-delete (--explain, --update, --prune, --add)',
  },
  {
    id: 'migration-names',
    anchor: 'migrations',
    title: 'Penamaan berkas migrasi',
    argv: bunTest('scripts/migration-names.test.ts'),
    hint: 'bun run qc make:migration <nama>',
  },
  {
    id: 'migration-contract',
    anchor: 'migrations',
    title: 'Migrasi contract bertanda -- qc:contract',
    argv: bunTest('scripts/migration-contract.test.ts'),
  },
  {
    id: 'api-snapshot',
    anchor: 'api-snapshot',
    title: 'Kontrak API kompatibel mundur dengan potret',
    argv: ['bun', 'run', 'api:snapshot', '--check'],
    hint: 'bun run qc sync (bila hanya menambah rute)',
  },
  {
    id: 'route-tree',
    anchor: 'route-tree',
    title: 'routeTree.gen.ts sama dengan berkas rute',
    argv: ['bun', 'run', 'qc', 'sync', '--check', '--only', 'route-tree'],
    hint: 'bun run qc sync --only route-tree',
    // Penjaga vitest memuat vite.config.ts yang membangkitkan ulang berkasnya: bila berjalan bersamaan, berkas basi
    // bisa tampak mutakhir.
    first: true,
  },
  {
    id: 'route-meta',
    anchor: 'route-meta',
    title: 'Meta rute web (crumb, jenis halaman)',
    argv: vitest('src/app/route-meta-coverage.test.ts'),
    vite: true,
  },
  {
    id: 'module-guide-coverage',
    anchor: 'module-guide-coverage',
    title: 'Setiap modul punya panduan atau tercatat belum',
    argv: vitest('src/modules/guide/catalog/module-coverage.test.ts'),
    vite: true,
  },
  {
    id: 'filter-limits',
    anchor: 'filter-limits',
    title: 'Batas filter web sama dengan server',
    argv: vitest('src/lib/filter-limits.test.ts'),
    vite: true,
  },
  {
    id: 'page-frame',
    anchor: 'page-frame',
    title: 'Halaman memakai kerangka kit CRUD',
    argv: bunTest('scripts/page-frame.test.ts'),
  },
  {
    id: 'native-select',
    anchor: 'native-select',
    title: 'Tanpa elemen <select> bawaan',
    argv: bunTest('scripts/no-native-select.test.ts'),
  },
  {
    id: 'raw-palette',
    anchor: 'raw-palette',
    title: 'Tanpa palet warna mentah Tailwind',
    argv: bunTest('scripts/no-raw-palette.test.ts'),
  },
  {
    id: 'legacy-variants',
    anchor: 'legacy-variants',
    title: 'Tanpa varian Button/Badge lama',
    argv: bunTest('scripts/no-legacy-variants.test.ts'),
  },
  {
    id: 'native-file-input',
    anchor: 'native-file-input',
    title: 'Tanpa <input type="file"> baru',
    argv: bunTest('scripts/no-native-file-input.test.ts'),
  },
  {
    id: 'mobile-navigation',
    anchor: 'mobile-navigation',
    title: 'Navigasi ponsel lewat kit',
    argv: bunTest('scripts/mobile-navigation-guard.test.ts'),
  },
  {
    id: 'pwa-server-paths',
    anchor: 'pwa-server-paths',
    title: 'Denylist service worker sama dengan jalur server',
    argv: bunTest('scripts/pwa-server-paths.test.ts'),
  },
  {
    id: 'deploy-files',
    anchor: 'deploy-files',
    title: 'Variabel lingkungan ada di compose dan .env.example',
    argv: bunTest('src/deploy-files.test.ts'),
    cwd: 'server',
  },
  {
    id: 'activity-wiring',
    anchor: 'activity-wiring',
    title: 'Penulis audit entitas membawa targetId',
    argv: bunTest('src/core/audit-target.test.ts', [
      '-t',
      'auditTargetKind|penulis audit entitas membawa targetId',
    ]),
    cwd: 'server',
  },
  {
    id: 'activity-wiring-web',
    group: 'activity-wiring',
    anchor: 'activity-wiring',
    title: 'Halaman View memasang ActivityLog',
    argv: vitest('src/modules/activity/activity-wiring.test.ts'),
    vite: true,
  },
  {
    id: 'no-nul-bytes',
    anchor: 'nul-bytes',
    title: 'Tanpa byte NUL di berkas sumber',
    argv: bunTest('scripts/no-nul-bytes.test.ts'),
  },
  {
    id: 'no-raw-recursive-rm',
    anchor: 'raw-recursive-rm',
    title: 'Tes menghapus folder sementara hanya lewat removeTempDir',
    argv: bunTest('scripts/no-raw-recursive-rm.test.ts'),
  },
];

export function guardIds(): string[] {
  return GUARDS.map((guard) => guard.id);
}

/** Penjaga menurut `--only`; kosong = semua. Id tak dikenal = `UsageError` yang menyebut id yang ada. */
export function selectGuards(only: readonly string[]): GuardDef[] {
  if (only.length === 0) return [...GUARDS];
  const unknown = only.filter((id) => !GUARDS.some((guard) => guard.id === id));
  if (unknown.length > 0) {
    throw new UsageError(
      `Penjaga tidak dikenal: ${unknown.join(', ')}. Yang ada: ${guardIds().join(', ')}`,
    );
  }
  return GUARDS.filter(
    (guard) => only.includes(guard.id) || (guard.group !== undefined && only.includes(guard.group)),
  );
}

export function anchorUrl(guard: GuardDef): string | null {
  return guard.anchor === null ? null : `${GUARDS_DOC}#${guard.anchor}`;
}

export interface TaskResult<T extends Task = Task> {
  task: T;
  ok: boolean;
  code: number;
  ms: number;
  output: string;
  /** Programnya tidak ditemukan di PATH. */
  notFound: boolean;
}

/** Menjalankan `fn` untuk semua `items` dengan paling banyak `limit` sekaligus; hasil urut seperti `items`. */
export async function runPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

export async function runTask<T extends Task>(ctx: Context, task: T): Promise<TaskResult<T>> {
  const started = ctx.now().getTime();
  const result = await ctx.exec.run(task.argv, {
    cwd: task.cwd !== undefined && task.cwd !== '' ? join(ctx.root, task.cwd) : ctx.root,
  });
  return {
    task,
    ok: result.code === 0 && !result.notFound,
    code: result.code,
    ms: ctx.now().getTime() - started,
    output: [result.stdout, result.stderr].filter((part) => part !== '').join('\n'),
    notFound: result.notFound,
  };
}

/** Menjalankan tugas `first` satu per satu, lalu sisanya paralel; hasil tetap urut seperti `tasks`. */
export async function runTasks<T extends Task>(
  ctx: Context,
  tasks: readonly T[],
  parallel: number,
): Promise<TaskResult<T>[]> {
  const results = new Array<TaskResult<T>>(tasks.length);
  const indexed = tasks.map((task, index) => ({ task, index }));
  const run = async ({ task, index }: (typeof indexed)[number]): Promise<void> => {
    results[index] = await runTask(ctx, task);
  };
  for (const entry of indexed.filter((item) => item.task.first)) await run(entry);
  await runPool(
    indexed.filter((item) => !item.task.first),
    parallel,
    run,
  );
  return results;
}

const FAILURE_MARKER = /^(?:error\b|\s*\(fail\)|\s*FAIL\b|.*\berror TS\d+|.*\bError:)/;

/** Bagian keluaran yang relevan saat gagal: mulai dari baris galat pertama, dipotong `maxLines`. */
export function failureExcerpt(output: string, maxLines = 40): { lines: string[]; more: number } {
  const lines = stripVTControlCharacters(output)
    .split(/\r?\n/)
    .map((line) => line.trimEnd());
  const start = lines.findIndex((line) => FAILURE_MARKER.test(line));
  const from = start === -1 ? Math.max(0, lines.length - maxLines) : start;
  const slice = lines
    .slice(from)
    .filter((line, i, all) => line !== '' || (i > 0 && all[i - 1] !== ''));
  return { lines: slice.slice(0, maxLines), more: Math.max(0, slice.length - maxLines) };
}

export const formatSeconds = (ms: number): string => `${(ms / 1000).toFixed(1)} dtk`;

export interface PrintOptions {
  verbose: boolean;
  /** Tampilkan baris "Rincian"/"Bantu" untuk penjaga (bukan langkah biasa). */
  guards: boolean;
}

/** Mencetak satu baris per tugas dan, bila gagal, keluarannya dengan petunjuk perbaikan. Mengembalikan jumlah yang gagal. */
export function printTaskResults(
  ctx: Context,
  results: readonly TaskResult<Task | GuardDef>[],
  options: PrintOptions,
): number {
  let failed = 0;
  for (const result of results) {
    const { task } = result;
    const label = `${task.id} (${formatSeconds(result.ms)})`;
    if (result.ok) {
      ctx.out.success(`${label}  ${task.title}`);
      if (options.verbose && result.output.trim() !== '') {
        for (const line of result.output.split(/\r?\n/)) ctx.out.dim(`    ${line}`);
      }
      continue;
    }
    failed += 1;
    ctx.out.line(
      `GAGAL ${task.id} (${formatSeconds(result.ms)}, kode ${result.code})  ${task.title}`,
    );
    if (result.notFound) {
      ctx.out.line(`    Program "${task.argv[0]}" tidak ditemukan di PATH.`);
    } else if (options.verbose) {
      for (const line of stripVTControlCharacters(result.output).split(/\r?\n/))
        ctx.out.line(`    ${line}`);
    } else {
      const { lines, more } = failureExcerpt(result.output);
      for (const line of lines) ctx.out.line(`    ${line}`);
      if (more > 0) ctx.out.line(`    ... ${more} baris lagi (jalankan ulang dengan --verbose)`);
    }
    if (options.guards && 'anchor' in task) {
      const url = anchorUrl(task as GuardDef);
      ctx.out.line(
        url === null
          ? '    Rincian: (belum ada bagian di docs/dev/guards.md untuk penjaga ini)'
          : `    Rincian: ${url}`,
      );
    }
    if (task.hint) ctx.out.line(`    Bantu  : ${task.hint}`);
    ctx.out.line(
      `    Ulangi : ${task.argv.join(' ')}${task.cwd ? `   (di folder ${task.cwd})` : ''}`,
    );
  }
  return failed;
}

export function parseParallel(raw: string | undefined, fallback = DEFAULT_PARALLEL): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 16) {
    throw new UsageError(`--parallel harus bilangan bulat 1 sampai 16 (diberikan "${raw}")`);
  }
  return value;
}

/** Catatan setelah penjaga yang memuat konfigurasi vite dijalankan. */
export const VITE_NOTE =
  'Catatan: tes vitest memuat web/vite.config.ts, yang membangkitkan ulang web/src/routeTree.gen.ts bila ada rute baru. Periksa git status.';
