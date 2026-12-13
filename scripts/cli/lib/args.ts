// Penguraian argumen CLI. Mengenali `--nama`, `--nama=nilai`, `--nama nilai`, `-m nilai`, `-m=nilai`, opsi berulang
// (`string[]`), dan `--` (sisanya posisional). Opsi yang tidak dikenal DITOLAK (salah ketik tidak boleh diabaikan).
import { type OptionSpec, type ParsedArgs, UsageError } from './types';

/** Opsi `--dry-run` yang dipakai bersama semua generator. */
export const DRY_RUN_OPTION: OptionSpec = {
  name: 'dry-run',
  type: 'boolean',
  description: 'Hanya tampilkan apa yang akan dilakukan; tidak menulis apa pun.',
};

type Value = boolean | string | string[];

class Parsed implements ParsedArgs {
  constructor(
    readonly positionals: readonly string[],
    private readonly values: Map<string, Value>,
    private readonly specs: Map<string, OptionSpec>,
  ) {}

  private spec(name: string): OptionSpec {
    const spec = this.specs.get(name);
    if (!spec) throw new Error(`Opsi "${name}" tidak dideklarasikan oleh perintah ini`);
    return spec;
  }

  flag(name: string): boolean {
    const spec = this.spec(name);
    if (spec.type !== 'boolean') throw new Error(`Opsi "${name}" bukan boolean`);
    return this.values.get(name) === true;
  }

  string(name: string): string | undefined {
    const spec = this.spec(name);
    if (spec.type !== 'string') throw new Error(`Opsi "${name}" bukan string tunggal`);
    const value = this.values.get(name);
    return typeof value === 'string' ? value : undefined;
  }

  list(name: string): string[] {
    const spec = this.spec(name);
    if (spec.type !== 'string[]') throw new Error(`Opsi "${name}" bukan string berulang`);
    const value = this.values.get(name);
    return Array.isArray(value) ? [...value] : [];
  }
}

/** Mengurai `argv` (tanpa nama perintah) menurut `specs`. Melempar `UsageError` untuk salah pakai. */
export function parseArgs(argv: readonly string[], specs: readonly OptionSpec[]): ParsedArgs {
  const byName = new Map(specs.map((spec) => [spec.name, spec]));
  const byShort = new Map(
    specs.filter((spec) => spec.short !== undefined).map((spec) => [spec.short as string, spec]),
  );
  const values = new Map<string, Value>();
  const positionals: string[] = [];

  const isKnownOption = (token: string): boolean =>
    token.startsWith('--')
      ? byName.has(token.slice(2).split('=')[0] ?? '')
      : byShort.has(token.slice(1, 2));

  const store = (spec: OptionSpec, value: string | true): void => {
    if (spec.type === 'boolean') {
      values.set(spec.name, true);
    } else if (spec.type === 'string') {
      values.set(spec.name, value as string);
    } else {
      const current = values.get(spec.name);
      values.set(spec.name, [...(Array.isArray(current) ? current : []), value as string]);
    }
  };

  let rest = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] as string;
    if (rest || token === '-' || !token.startsWith('-')) {
      positionals.push(token);
      continue;
    }
    if (token === '--') {
      rest = true;
      continue;
    }

    const isLong = token.startsWith('--');
    const body = isLong ? token.slice(2) : token.slice(1);
    const eq = body.indexOf('=');
    const key = eq === -1 ? body : body.slice(0, eq);
    const inline = eq === -1 ? undefined : body.slice(eq + 1);
    const spec = isLong ? byName.get(key) : byShort.get(key);
    const shown = isLong ? `--${key}` : `-${key}`;
    if (!spec) throw new UsageError(`Opsi tidak dikenal: ${shown}`);

    if (spec.type === 'boolean') {
      if (inline !== undefined) throw new UsageError(`Opsi ${shown} tidak menerima nilai`);
      store(spec, true);
      continue;
    }
    if (inline !== undefined) {
      store(spec, inline);
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || (next.startsWith('-') && isKnownOption(next))) {
      throw new UsageError(`Opsi ${shown} membutuhkan nilai`);
    }
    store(spec, next);
    i++;
  }
  return new Parsed(positionals, values, byName);
}
