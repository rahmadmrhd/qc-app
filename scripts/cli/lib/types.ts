// Tipe bersama CLI `bun run qc` (scripts/cli). Kontrak API-nya ditulis di `lib/README.md`.
import type { DbDriver } from './db';

/** Peta variabel lingkungan (mis. `process.env`). */
export type Env = Record<string, string | undefined>;

export type OptionType = 'boolean' | 'string' | 'string[]';

/** Satu opsi baris perintah: `--nama`, opsional singkatan `-x`. */
export interface OptionSpec {
  /** Nama panjang tanpa `--`, huruf kecil dipisah tanda hubung (mis. `dry-run`). */
  name: string;
  /** Singkatan satu huruf tanpa `-` (mis. `m`). */
  short?: string;
  type: OptionType;
  description: string;
  /** Nama nilai pada bantuan (mis. `tipe(area): ringkasan` untuk `-m`). */
  valueName?: string;
  /** Tersembunyi dari bantuan (dipakai untuk menolak opsi berbahaya dengan pesan yang jelas). */
  hidden?: boolean;
}

/** Hasil penguraian argumen. Mengakses opsi yang tidak dideklarasikan perintah = galat programmer. */
export interface ParsedArgs {
  readonly positionals: readonly string[];
  /** `true` bila opsi boolean diberikan. */
  flag(name: string): boolean;
  /** Nilai opsi string (terakhir menang), `undefined` bila tidak diberikan. */
  string(name: string): string | undefined;
  /** Nilai opsi berulang (`string[]`), urut kemunculan; kosong bila tidak diberikan. */
  list(name: string): string[];
}

/** Keluaran terminal. `error` ke stderr, sisanya ke stdout. Warna hanya bila TTY dan `NO_COLOR` tidak diset. */
export interface Output {
  line(text?: string): void;
  heading(text: string): void;
  step(text: string): void;
  success(text: string): void;
  warn(text: string): void;
  error(text: string): void;
  dim(text: string): void;
}

export interface DirEntry {
  name: string;
  isDir: boolean;
}

/** Operasi berkas. Semua jalur ABSOLUT. Folder yang tidak ada: `readDir` mengembalikan `[]`. */
export interface Fs {
  exists(path: string): boolean;
  readFile(path: string): string;
  writeFile(path: string, content: string): void;
  mkdirp(path: string): void;
  readDir(path: string): DirEntry[];
}

export interface ExecOptions {
  cwd?: string;
  /** Ditambahkan di atas lingkungan proses. */
  env?: Env;
  /** `true` = stdin/stdout/stderr langsung ke terminal (tidak ditangkap). */
  inherit?: boolean;
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  /** Program tidak ditemukan (mis. `docker` tidak terpasang). `code` = 127. */
  notFound: boolean;
}

/** Menjalankan program TANPA shell (argv array). */
export interface Exec {
  run(argv: readonly string[], options?: ExecOptions): Promise<ExecResult>;
}

export interface Net {
  /** TCP terbuka di host:port dalam batas waktu? */
  canConnect(host: string, port: number, timeoutMs: number): Promise<boolean>;
}

export interface Prompt {
  /** Membaca satu baris tanpa menampilkannya (kata sandi). Hanya untuk TTY; selain itu melempar `CliError`. */
  secret(question: string): Promise<string>;
}

export interface Command {
  /** `nama` atau `namespace:nama`, huruf kecil. Nama berkasnya `<nama dengan : diganti ->.ts` di `commands/`. */
  name: string;
  /** Satu baris ringkasan (tampil di `list`). */
  summary: string;
  /** Baris pemakaian, mis. `qc make:migration <nama> [--contract] [--dry-run]`. */
  usage: string;
  options?: readonly OptionSpec[];
  examples?: readonly string[];
  /** Mengembalikan kode keluar (0 sukses). Galat pemakaian = lempar `UsageError`, galat lain `CliError`. */
  run(ctx: Context): Promise<number> | number;
}

export interface Context {
  /** Akar repositori (absolut). */
  root: string;
  args: ParsedArgs;
  out: Output;
  fs: Fs;
  exec: Exec;
  db: DbDriver;
  net: Net;
  prompt: Prompt;
  env: Env;
  /** Jam sekarang (disuntik agar teruji). */
  now(): Date;
  sleep(ms: number): Promise<void>;
  /** String heksadesimal acak dari `bytes` byte (kriptografis). */
  random(bytes: number): string;
  isTTY: boolean;
  bunVersion: string;
  /** Semua perintah yang terdaftar (untuk `list` dan `help`). */
  commands: readonly Command[];
}

/** Salah pakai (argumen/opsi salah). Kode keluar 2; `main` mencetak baris pemakaian perintahnya. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

/** Galat yang sudah dijelaskan ke pengguna (prasyarat tak terpenuhi, berkas sudah ada, dst.). Kode keluar 1. */
export class CliError extends Error {
  /** Langkah perbaikan, dicetak di bawah pesan. */
  readonly hints: string[];
  constructor(message: string, hints: string[] = []) {
    super(message);
    this.name = 'CliError';
    this.hints = hints;
  }
}
