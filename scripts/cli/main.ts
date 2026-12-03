// CLI pengembangan QC App: `bun run qc <perintah>` (gaya `php artisan`). Perintah ada di `scripts/cli/commands/` dan
// ditemukan otomatis. Kode keluar: 0 sukses, 1 galat (prasyarat/pekerjaan gagal), 2 salah pakai (argumen/opsi salah).
import { parseArgs } from './lib/args';
import { realDbDriver } from './lib/db';
import { realExec } from './lib/exec';
import { realFs } from './lib/files';
import { formatHelp } from './lib/help';
import { realNet } from './lib/net';
import { processOutput } from './lib/output';
import { ROOT_DIR } from './lib/project';
import { realPrompt } from './lib/prompt';
import { CliError, type Command, type Context, UsageError } from './lib/types';
import { findCommand, loadCommands, suggestCommands } from './registry';

/** Semua isi `Context` kecuali yang ditentukan per pemanggilan (`args`, `commands`). */
export type BaseContext = Omit<Context, 'args' | 'commands'>;

export function realBaseContext(): BaseContext {
  const env = process.env;
  return {
    root: ROOT_DIR,
    out: processOutput(env),
    fs: realFs(),
    exec: realExec(),
    db: realDbDriver(),
    net: realNet(),
    prompt: realPrompt(),
    env,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random: (bytes) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('hex'),
    isTTY: process.stdout.isTTY === true,
    bunVersion: Bun.version,
  };
}

const HELP_FLAGS = new Set(['--help', '-h']);

/** Menjalankan satu pemanggilan CLI dan mengembalikan kode keluar. `commands` disuntik oleh tes; bawaannya dimuat dari disk. */
export async function runCli(
  argv: readonly string[],
  base: BaseContext,
  commands?: readonly Command[],
): Promise<number> {
  const all = commands ?? (await loadCommands());
  const { out } = base;
  const [first, ...rest] = argv;

  const run = (command: Command, args: readonly string[]) => runCommand(command, args, base, all);

  if (first === undefined || HELP_FLAGS.has(first)) {
    const list = findCommand(all, 'list');
    if (!list) {
      out.error('Perintah "list" tidak ditemukan.');
      return 1;
    }
    return run(list, []);
  }

  const command = findCommand(all, first);
  if (!command) {
    out.error(`Perintah "${first}" tidak dikenal.`);
    const suggestions = suggestCommands(first, all);
    if (suggestions.length > 0) out.line(`Maksudmu: ${suggestions.join(', ')}?`);
    out.line('Daftar perintah: bun run qc list');
    return 2;
  }
  return run(command, rest);
}

async function runCommand(
  command: Command,
  args: readonly string[],
  base: BaseContext,
  commands: readonly Command[],
): Promise<number> {
  const { out } = base;
  const beforeDoubleDash = args.slice(
    0,
    args.indexOf('--') === -1 ? args.length : args.indexOf('--'),
  );
  if (beforeDoubleDash.some((token) => HELP_FLAGS.has(token))) {
    for (const line of formatHelp(command)) out.line(line);
    return 0;
  }
  try {
    const parsed = parseArgs(args, command.options ?? []);
    return await command.run({ ...base, args: parsed, commands });
  } catch (error) {
    if (error instanceof UsageError) {
      out.error(error.message);
      out.line(`Pemakaian: ${command.usage}`);
      out.line(`Bantuan:   bun run qc help ${command.name}`);
      return 2;
    }
    if (error instanceof CliError) {
      out.error(error.message);
      for (const hint of error.hints) out.line(`  - ${hint}`);
      return 1;
    }
    const message = error instanceof Error ? error.message : String(error);
    out.error(`Galat tak terduga: ${message}`);
    if (base.env.QC_DEBUG && error instanceof Error && error.stack) out.line(error.stack);
    return 1;
  }
}

if (import.meta.main) {
  const code = await runCli(process.argv.slice(2), realBaseContext());
  // Keluar eksplisit: koneksi mysql2 yang menggantung dapat membuat proses tidak berhenti sendiri.
  process.exit(code);
}
