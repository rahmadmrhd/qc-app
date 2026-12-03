// Pembantu tes untuk CLI (bukan perintah, tidak dipakai saat runtime): berkas dalam memori, program luar palsu, DB palsu,
// dan pembuat `Context` yang semua dependensinya dapat diganti.
import { dirname, normalize, resolve } from 'node:path';
import { parseArgs } from './args';
import type { DbDriver, DbSession, DbTarget } from './db';
import { memoryOutput } from './output';
import type { Command, Context, DirEntry, Exec, ExecResult, Fs, Net, Prompt } from './types';

export const TEST_ROOT = resolve('/qc-test-root');

const key = (path: string): string => normalize(path).replaceAll('\\', '/');

/** Sistem berkas dalam memori. `files` = jalur absolut -> isi. Folder dibuat otomatis dari jalur berkas. */
export function memoryFs(files: Record<string, string> = {}): Fs & {
  files: Map<string, string>;
  writes: string[];
} {
  const map = new Map(Object.entries(files).map(([path, content]) => [key(path), content]));
  const dirs = new Set<string>();
  const addDirs = (path: string) => {
    for (
      let dir = key(dirname(path));
      !dirs.has(dir) && dir !== '/' && dir !== '.';
      dir = key(dirname(dir))
    ) {
      dirs.add(dir);
    }
  };
  for (const path of map.keys()) addDirs(path);
  const writes: string[] = [];
  return {
    files: map,
    writes,
    exists: (path) => map.has(key(path)) || dirs.has(key(path)),
    readFile: (path) => {
      const content = map.get(key(path));
      if (content === undefined) throw new Error(`ENOENT: ${path}`);
      return content;
    },
    writeFile: (path, content) => {
      map.set(key(path), content);
      writes.push(key(path));
      addDirs(path);
    },
    mkdirp: (path) => {
      dirs.add(key(path));
      addDirs(path);
    },
    readDir: (path): DirEntry[] => {
      const base = `${key(path).replace(/\/$/, '')}/`;
      const out = new Map<string, boolean>();
      for (const file of map.keys()) {
        if (!file.startsWith(base)) continue;
        const [head, ...tail] = file.slice(base.length).split('/');
        if (head !== undefined) out.set(head, tail.length > 0 || out.get(head) === true);
      }
      for (const dir of dirs) {
        if (!dir.startsWith(base)) continue;
        const head = dir.slice(base.length).split('/')[0];
        if (head) out.set(head, true);
      }
      return [...out.entries()].map(([name, isDir]) => ({ name, isDir }));
    },
  };
}

export interface ExecCall {
  argv: string[];
  cwd?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
  inherit?: boolean | undefined;
}

/** Program luar palsu: `responses` memetakan `argv.join(' ')` ke hasil; tanpa entri = sukses kosong. */
export function fakeExec(
  responses: Record<string, Partial<ExecResult> | ((call: ExecCall) => Partial<ExecResult>)> = {},
): Exec & { calls: ExecCall[] } {
  const calls: ExecCall[] = [];
  return {
    calls,
    async run(argv, options) {
      const call: ExecCall = {
        argv: [...argv],
        cwd: options?.cwd,
        env: options?.env,
        inherit: options?.inherit,
      };
      calls.push(call);
      const response = responses[argv.join(' ')];
      const partial = typeof response === 'function' ? response(call) : response;
      return { code: 0, stdout: '', stderr: '', notFound: false, ...partial };
    },
  };
}

export type QueryHandler = (sql: string, params: unknown[]) => unknown[] | Error | undefined;

export interface FakeDb extends DbDriver {
  opened: DbTarget[];
  executed: string[];
  queries: string[];
}

/**
 * DB palsu. `onOpen` menolak koneksi (mengembalikan Error) atau menerima (undefined); `onQuery` menjawab SELECT;
 * `onExec` dapat melempar untuk meniru pernyataan yang ditolak.
 */
export function fakeDb(
  handlers: {
    onOpen?: (target: DbTarget) => Error | undefined;
    onQuery?: QueryHandler;
    onExec?: (sql: string, target: DbTarget) => Error | undefined;
  } = {},
): FakeDb {
  const opened: DbTarget[] = [];
  const executed: string[] = [];
  const queries: string[] = [];
  return {
    opened,
    executed,
    queries,
    async open(target) {
      opened.push(target);
      const refusal = handlers.onOpen?.(target);
      if (refusal) throw refusal;
      const session: DbSession = {
        async query<T>(sql: string, params: unknown[] = []) {
          queries.push(sql);
          const answer = handlers.onQuery?.(sql, params);
          if (answer instanceof Error) throw answer;
          return (answer ?? []) as T[];
        },
        async exec(sql) {
          executed.push(sql);
          const failure = handlers.onExec?.(sql, target);
          if (failure) throw failure;
        },
        async close() {},
      };
      return session;
    },
  };
}

export const fakeNet = (open = true): Net => ({ canConnect: async () => open });

export const fakePrompt = (answer = ''): Prompt & { asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    secret: async (question) => {
      asked.push(question);
      return answer;
    },
  };
};

export interface TestContext {
  ctx: Context;
  stdout(): string;
  stderr(): string;
  fs: ReturnType<typeof memoryFs>;
  exec: ReturnType<typeof fakeExec>;
  db: FakeDb;
}

/**
 * `Context` untuk tes perintah. `argv` diurai menurut `command.options`. Bawaan: waktu tetap
 * 2026-12-03T14:15:30Z, berkas kosong, semua program luar sukses, DB menerima semua koneksi, jaringan terbuka, bukan TTY.
 */
export function testContext(
  command: Command,
  argv: string[] = [],
  overrides: Partial<Omit<Context, 'args' | 'out'>> = {},
): TestContext {
  const memory = memoryOutput();
  const fs = (overrides.fs as ReturnType<typeof memoryFs> | undefined) ?? memoryFs();
  const exec = (overrides.exec as ReturnType<typeof fakeExec> | undefined) ?? fakeExec();
  const db = (overrides.db as FakeDb | undefined) ?? fakeDb();
  let counter = 0;
  const ctx: Context = {
    root: TEST_ROOT,
    args: parseArgs(argv, command.options ?? []),
    out: memory.out,
    fs,
    exec,
    db,
    net: fakeNet(),
    prompt: fakePrompt(),
    env: {},
    now: () => new Date('2026-12-03T14:15:30Z'),
    sleep: async () => {},
    random: (bytes) => String(++counter).padStart(bytes * 2, '0'),
    isTTY: false,
    bunVersion: '1.4.2',
    commands: [command],
    ...overrides,
  };
  ctx.fs = fs;
  ctx.exec = exec;
  ctx.db = db;
  return { ctx, stdout: memory.stdout, stderr: memory.stderr, fs, exec, db };
}

/** Jalur absolut di bawah `TEST_ROOT` untuk tes. */
export const at = (rel: string): string => key(resolve(TEST_ROOT, rel));
