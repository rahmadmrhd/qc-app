// Keluaran terminal CLI. Berwarna hanya bila stdout adalah TTY dan `NO_COLOR` tidak diset; tanpa Unicode khusus supaya
// aman di konsol Windows.
import type { Env, Output } from './types';

const CODES = { bold: '1', dim: '2', red: '31', green: '32', yellow: '33', cyan: '36' } as const;

/** Warna dipakai bila stdout TTY dan `NO_COLOR` kosong/tidak ada (https://no-color.org). */
export function useColor(isTTY: boolean, env: Env): boolean {
  return isTTY && (env.NO_COLOR === undefined || env.NO_COLOR === '');
}

export interface OutputSink {
  stdout(text: string): void;
  stderr(text: string): void;
}

export function createOutput(sink: OutputSink, color: boolean): Output {
  const paint = (code: keyof typeof CODES, text: string): string =>
    color ? `\u001b[${CODES[code]}m${text}\u001b[0m` : text;
  return {
    line: (text = '') => sink.stdout(`${text}\n`),
    heading: (text) => sink.stdout(`${paint('bold', text)}\n`),
    step: (text) => sink.stdout(`${paint('cyan', '==>')} ${text}\n`),
    success: (text) => sink.stdout(`${paint('green', 'OK')} ${text}\n`),
    warn: (text) => sink.stdout(`${paint('yellow', 'PERINGATAN')} ${text}\n`),
    error: (text) => sink.stderr(`${paint('red', 'GALAT')} ${text}\n`),
    dim: (text) => sink.stdout(`${paint('dim', text)}\n`),
  };
}

export function processOutput(env: Env = process.env): Output {
  return createOutput(
    {
      stdout: (text) => void process.stdout.write(text),
      stderr: (text) => void process.stderr.write(text),
    },
    useColor(process.stdout.isTTY === true, env),
  );
}

/** Keluaran ke memori (tes): `stdout`/`stderr` tanpa warna. */
export function memoryOutput(): { out: Output; stdout(): string; stderr(): string } {
  let stdout = '';
  let stderr = '';
  const out = createOutput(
    {
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
    },
    false,
  );
  return { out, stdout: () => stdout, stderr: () => stderr };
}
