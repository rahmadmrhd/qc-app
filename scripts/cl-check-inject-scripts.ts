// Pemeriksa baca-saja untuk gerbang rilis inject tanpa shell (spek 2026-12-05 §7): memeriksa berkas skrip
// (mis. salinan skrip bundel aktif) dengan aturan yang sama dengan Terbitkan dan desktop. Hanya membaca
// berkas yang diberikan; tidak menyambung ke mana pun dan tidak menulis apa pun.
//
// Pemakaian: bun run scripts/cl-check-inject-scripts.ts --driver <mikrotik|ubiquiti> <berkas-atau-folder>...
// Folder diperiksa sampai subfolder. Kode keluar: 0 semua OK, 1 ada temuan, 2 argumen salah atau berkas
// tak terbaca. Isi baris tidak pernah dicetak.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ClDriver } from '../shared/countrylock-bundle';
import { formatInjectIssue, prepareInjectScript } from '../shared/countrylock-inject-lines';

const USAGE =
  'Pemakaian: bun run scripts/cl-check-inject-scripts.ts --driver <mikrotik|ubiquiti> <berkas-atau-folder>...';
const DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

interface Request {
  driver: ClDriver;
  paths: string[];
}

function parse(argv: readonly string[]): Request | null {
  let driver: string | undefined;
  const paths: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (arg === '--driver') driver = argv[++i];
    else if (arg.startsWith('--driver=')) driver = arg.slice('--driver='.length);
    else if (arg.startsWith('--')) return null;
    else paths.push(arg);
  }
  if (driver !== 'mikrotik' && driver !== 'ubiquiti') return null;
  return paths.length > 0 ? { driver, paths } : null;
}

function filesUnder(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path)
    .sort()
    .flatMap((name) => filesUnder(join(path, name)));
}

/** Semua berkas dibaca lebih dulu, agar satu berkas tak terbaca tidak menyisakan laporan "OK" separuh jalan. */
function readScripts(paths: readonly string[]): { file: string; text: string }[] {
  return paths.flatMap((path) => {
    const files = filesUnder(path);
    if (files.length === 0) throw new Error(`tidak ada berkas di ${path}`);
    return files.map((file) => {
      try {
        return { file, text: DECODER.decode(readFileSync(file)) };
      } catch (error) {
        throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  });
}

export function checkInjectScripts(argv: readonly string[], write: (line: string) => void): number {
  const request = parse(argv);
  if (!request) {
    write(USAGE);
    return 2;
  }
  let scripts: { file: string; text: string }[];
  try {
    scripts = readScripts(request.paths);
  } catch (error) {
    write(`Tidak dapat membaca skrip: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  let code = 0;
  for (const { file, text } of scripts) {
    const result = prepareInjectScript(text, request.driver);
    if (result.ok) {
      write(`OK ${file}`);
      continue;
    }
    code = 1;
    for (const issue of result.issues) write(`${file}: ${formatInjectIssue(issue)}`);
  }
  return code;
}

if (import.meta.main) {
  process.exitCode = checkInjectScripts(process.argv.slice(2), (line) => console.log(line));
}
