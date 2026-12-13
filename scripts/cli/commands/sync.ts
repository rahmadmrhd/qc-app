// `bun run qc sync`: menyegarkan artefak yang dibangkitkan dari kode dan ikut di-commit:
//  - `shared/api-contract.snapshot.json` (potret kontrak API; dibangkitkan `bun run api:snapshot`);
//  - `web/src/routeTree.gen.ts` (pohon rute TanStack Router; dibangkitkan plugin vite).
// Pohon rute dibangkitkan TANPA menjalankan vite dev atau build: `resolveConfig` dari vite memuat `web/vite.config.ts`, dan
// plugin `tanstackRouter` membangkitkan berkasnya pada hook `configResolved` (sudah dibuktikan: berkas yang sengaja dirusak
// dipulihkan persis). Galat di dalam pembangkit hanya dicatat plugin (tidak melempar), jadi hasilnya diverifikasi dengan
// membandingkan isi berkas.
import { join } from 'node:path';
import {
  compareContract,
  contractSnapshot,
  type SnapshotEntry,
} from '../../../shared/api-snapshot';
import { RETIRED_ROUTES } from '../../../shared/api-versions';
import { toLf } from '../lib/files';
import { CliError, type Command, type Context, UsageError } from '../lib/types';

export const SNAPSHOT_REL = 'shared/api-contract.snapshot.json';
export const ROUTE_TREE_REL = 'web/src/routeTree.gen.ts';
const ARTIFACTS = ['snapshot', 'route-tree'] as const;
type Artifact = (typeof ARTIFACTS)[number];

/** Kode yang dijalankan `bun -e` di folder web untuk membangkitkan routeTree.gen.ts. */
export const ROUTE_TREE_SCRIPT =
  "const { resolveConfig } = await import('vite'); await resolveConfig({ root: process.cwd(), logLevel: 'silent' }, 'build');";

type Outcome = 'fresh' | 'updated' | 'stale' | 'blocked';

interface Report {
  artifact: Artifact;
  outcome: Outcome;
}

const normalize = (value: unknown): string => JSON.stringify(JSON.parse(JSON.stringify(value)));

function readSnapshot(ctx: Context): SnapshotEntry[] | null {
  const path = join(ctx.root, SNAPSHOT_REL);
  if (!ctx.fs.exists(path)) return null;
  return JSON.parse(ctx.fs.readFile(path)) as SnapshotEntry[];
}

function diffIds(stored: readonly SnapshotEntry[], current: readonly SnapshotEntry[]) {
  const storedIds = new Set(stored.map((entry) => entry.id));
  const currentIds = new Set(current.map((entry) => entry.id));
  return {
    added: current.filter((entry) => !storedIds.has(entry.id)).map((entry) => entry.id),
    removed: stored.filter((entry) => !currentIds.has(entry.id)).map((entry) => entry.id),
  };
}

async function syncSnapshot(ctx: Context, check: boolean): Promise<Outcome> {
  const stored = readSnapshot(ctx);
  const current = contractSnapshot();
  if (stored !== null && normalize(stored) === normalize(current)) {
    ctx.out.success(`snapshot: potret kontrak mutakhir (${current.length} rute).`);
    return 'fresh';
  }
  const { added, removed } = diffIds(stored ?? [], current);
  const describe = `${added.length} rute baru, ${removed.length} rute hilang, ${stored === null ? 'berkas belum ada' : 'isi lain berubah'}`;
  if (check) {
    ctx.out.warn(`snapshot: potret kontrak basi (${describe}). Perbarui: bun run qc sync`);
    for (const id of added.slice(0, 10)) ctx.out.dim(`    + ${id}`);
    for (const id of removed.slice(0, 10)) ctx.out.dim(`    - ${id}`);
    return 'stale';
  }
  // Potret adalah dasar pagar kompatibilitas mundur: menimpanya setelah menghapus atau mengubah rute akan menyembunyikan
  // pelanggaran dari pagar. Hanya penambahan yang disegarkan otomatis.
  const problems = stored === null ? [] : compareContract(stored, current, RETIRED_ROUTES);
  if (problems.length > 0) {
    ctx.out.error(
      'snapshot: TIDAK diperbarui karena kontrak sekarang tidak kompatibel mundur dengan potret:',
    );
    for (const problem of problems.slice(0, 10)) ctx.out.line(`    ${problem}`);
    ctx.out.line(
      '    Menimpa potret akan menyembunyikan pelanggaran itu dari pagar. Perbaiki kontraknya (deprecated dulu, hapus di rilis berikutnya), atau bila memang disengaja jalankan bun run api:snapshot sendiri.',
    );
    return 'blocked';
  }
  ctx.out.step(`snapshot: memperbarui (${describe})`);
  const result = await ctx.exec.run(['bun', 'run', 'api:snapshot'], { cwd: ctx.root });
  if (result.code !== 0) {
    throw new CliError(
      'bun run api:snapshot gagal.',
      [result.stderr.trim() || result.stdout.trim()].filter(Boolean),
    );
  }
  ctx.out.success(`snapshot: potret kontrak diperbarui. Ikut di-commit: ${SNAPSHOT_REL}`);
  return 'updated';
}

async function syncRouteTree(ctx: Context, check: boolean): Promise<Outcome> {
  const path = join(ctx.root, ROUTE_TREE_REL);
  const before = ctx.fs.exists(path) ? ctx.fs.readFile(path) : null;
  const result = await ctx.exec.run(['bun', '-e', ROUTE_TREE_SCRIPT], {
    cwd: join(ctx.root, 'web'),
  });
  if (result.code !== 0 || result.notFound) {
    throw new CliError(
      'Gagal membangkitkan routeTree.gen.ts lewat vite.',
      [
        (result.stderr.trim() || result.stdout.trim()).split(/\r?\n/).slice(-10).join('\n'),
        'Coba manual: bun run --cwd web dev (membangkitkan berkasnya sebagai efek samping), atau pastikan bun install sudah dijalankan.',
      ].filter((line) => line !== ''),
    );
  }
  if (!ctx.fs.exists(path)) throw new CliError(`${ROUTE_TREE_REL} tidak ada setelah pembangkitan.`);
  const after = ctx.fs.readFile(path);
  const changed = before === null || toLf(before) !== toLf(after);
  const generatorError = /^\s*(?:\w*Error\b|error:)/m.test(result.stderr);
  if (generatorError) {
    ctx.out.warn('route-tree: pembangkit mencatat galat (rute yang salah?). Keluaran vite:');
    for (const line of result.stderr
      .split(/\r?\n/)
      .filter((l) => l.trim() !== '')
      .slice(-8))
      ctx.out.line(`    ${line}`);
  }
  if (!changed) {
    ctx.out.success('route-tree: routeTree.gen.ts mutakhir.');
    return 'fresh';
  }
  if (check) {
    if (before !== null) ctx.fs.writeFile(path, before);
    ctx.out.warn(
      `route-tree: ${ROUTE_TREE_REL} basi (rute berubah tanpa membangkitkan ulang). Perbarui: bun run qc sync`,
    );
    return 'stale';
  }
  ctx.out.success(`route-tree: ${ROUTE_TREE_REL} diperbarui. Ikut di-commit.`);
  return 'updated';
}

const command: Command = {
  name: 'sync',
  summary:
    'Menyegarkan artefak terbangkit: potret kontrak API dan pohon rute web (routeTree.gen.ts).',
  usage: 'bun run qc sync [--check] [--only snapshot|route-tree]...',
  options: [
    {
      name: 'check',
      type: 'boolean',
      description:
        'Hanya laporkan apakah artefak basi (kode keluar 1 bila basi); berkas tidak dibiarkan berubah.',
    },
    {
      name: 'only',
      type: 'string[]',
      valueName: 'snapshot|route-tree',
      description: 'Hanya artefak ini (dapat berulang).',
    },
  ],
  examples: ['bun run qc sync', 'bun run qc sync --check', 'bun run qc sync --only route-tree'],
  async run(ctx) {
    if (ctx.args.positionals.length > 0) {
      throw new UsageError(`Argumen berlebih: ${ctx.args.positionals.join(' ')}`);
    }
    const only = ctx.args.list('only');
    const unknown = only.filter((name) => !(ARTIFACTS as readonly string[]).includes(name));
    if (unknown.length > 0) {
      throw new UsageError(
        `Artefak tidak dikenal: ${unknown.join(', ')}. Yang ada: ${ARTIFACTS.join(', ')}`,
      );
    }
    const chosen = ARTIFACTS.filter((name) => only.length === 0 || only.includes(name));
    const check = ctx.args.flag('check');

    const reports: Report[] = [];
    for (const artifact of chosen) {
      const outcome =
        artifact === 'snapshot' ? await syncSnapshot(ctx, check) : await syncRouteTree(ctx, check);
      reports.push({ artifact, outcome });
    }
    const stale = reports.filter((report) => report.outcome === 'stale');
    const blocked = reports.filter((report) => report.outcome === 'blocked');
    if (check) {
      if (stale.length > 0) {
        ctx.out.error(`Artefak basi: ${stale.map((report) => report.artifact).join(', ')}`);
        return 1;
      }
      ctx.out.success('Semua artefak terbangkit mutakhir.');
      return 0;
    }
    if (blocked.length > 0) return 1;
    if (reports.some((report) => report.outcome === 'updated')) {
      ctx.out.line('Periksa dengan git status lalu commit berkas yang berubah.');
    }
    return 0;
  },
};

export default command;
