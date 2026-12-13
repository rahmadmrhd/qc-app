// Registry perintah: MENEMUKAN perintah otomatis dari `scripts/cli/commands/*.ts` (tiap berkas mengekspor default satu
// `Command`). Menambah perintah = menambah berkas, tanpa mengubah registry. Berkas `*.test.ts` dan berkas berawalan `_`
// diabaikan; berkas bantu non-perintah TIDAK boleh ada di `commands/` (taruh di `lib/`).
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Command } from './lib/types';

export const COMMANDS_DIR = join(import.meta.dir, 'commands');

const NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?::[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?$/;

/** Nama berkas yang diharapkan untuk perintah bernama `name` (`db:up` -> `db-up.ts`). */
export function commandFileName(name: string): string {
  return `${name.replaceAll(':', '-')}.ts`;
}

export function isCommand(value: unknown): value is Command {
  if (typeof value !== 'object' || value === null) return false;
  const command = value as Partial<Command>;
  return (
    typeof command.name === 'string' &&
    NAME_PATTERN.test(command.name) &&
    typeof command.summary === 'string' &&
    command.summary !== '' &&
    typeof command.usage === 'string' &&
    command.usage !== '' &&
    typeof command.run === 'function' &&
    (command.options === undefined || Array.isArray(command.options)) &&
    (command.examples === undefined || Array.isArray(command.examples))
  );
}

/** Nama berkas perintah di `dir` (tanpa tes dan berkas berawalan `_`), urut abjad. */
export function commandFiles(dir: string = COMMANDS_DIR): string[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.startsWith('_'))
    .sort();
}

/** Memuat semua perintah dari `dir`. Berkas yang bentuknya salah atau namanya tak cocok = galat yang menyebut berkasnya. */
export async function loadCommands(dir: string = COMMANDS_DIR): Promise<Command[]> {
  const commands: Command[] = [];
  const seen = new Map<string, string>();
  for (const file of commandFiles(dir)) {
    const module = (await import(pathToFileURL(join(dir, file)).href)) as { default?: unknown };
    const command = module.default;
    if (!isCommand(command)) {
      throw new Error(
        `commands/${file}: ekspor default bukan Command yang sah (butuh name, summary, usage, run; name huruf kecil, mis. "db:up")`,
      );
    }
    if (commandFileName(command.name) !== file) {
      throw new Error(
        `commands/${file}: perintah "${command.name}" harus berada di berkas ${commandFileName(command.name)}`,
      );
    }
    const clash = seen.get(command.name);
    if (clash !== undefined)
      throw new Error(`Nama perintah "${command.name}" ganda (${clash} dan ${file})`);
    seen.set(command.name, file);
    commands.push(command);
  }
  return commands;
}

export function findCommand(commands: readonly Command[], name: string): Command | undefined {
  return commands.find((command) => command.name === name);
}

/** Jarak Levenshtein antar dua string. */
export function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0] as number;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j] as number;
      row[j] = Math.min(
        above + 1,
        (row[j - 1] as number) + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return row[b.length] as number;
}

/** Perintah yang mirip dengan `name` (salah ketik, atau awalan namespace), terdekat dulu, maksimal `limit`. */
export function suggestCommands(name: string, commands: readonly Command[], limit = 3): string[] {
  const threshold = Math.max(2, Math.floor(name.length / 3));
  return commands
    .map((command) => {
      const distance = levenshtein(name, command.name);
      const related = command.name.startsWith(name) || name.startsWith(`${command.name}:`);
      return { name: command.name, score: related ? Math.min(distance, 1) : distance };
    })
    .filter((item) => item.score <= threshold)
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((item) => item.name);
}

export interface CommandGroup {
  /** Namespace (`make`, `db`, ...) atau `umum` untuk perintah tanpa titik dua. */
  namespace: string;
  commands: Command[];
}

/** Mengelompokkan per namespace: `umum` dulu, lalu abjad. Dalam kelompok urut abjad. */
export function groupCommands(commands: readonly Command[]): CommandGroup[] {
  const groups = new Map<string, Command[]>();
  for (const command of commands) {
    const namespace = command.name.includes(':') ? (command.name.split(':')[0] as string) : 'umum';
    groups.set(namespace, [...(groups.get(namespace) ?? []), command]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === 'umum' ? -1 : b === 'umum' ? 1 : a.localeCompare(b)))
    .map(([namespace, list]) => ({
      namespace,
      commands: list.sort((a, b) => a.name.localeCompare(b.name)),
    }));
}
