// Pemeriksaan sekaligus pemecahan skrip inject menjadi satu perintah per `exec` SSH (spek
// `docs/superpowers/specs/2026-12-05-country-lock-inject-tanpa-shell-design.md` §5.2 dan §5.6): lolos pemeriksaan sama
// artinya dengan dapat dikirim. Dipakai Terbitkan, editor skrip, dan desktop sebelum menyambung. Murni: tanpa API runtime.
// Hanya mengimpor TIPE dari `countrylock-bundle`, karena modul itu mengimpor modul ini (hindari impor melingkar).

import type { ClDriver } from './countrylock-bundle';

export interface InjectCommand {
  /** Nomor baris di skrip sumber (1-based, termasuk baris kosong dan komentar). */
  sourceLine: number;
  /** Teks yang dikirim lewat `exec` (Ubiquiti: berawalan `export ...; `; Mikrotik: tanpa `;` di ujung dan tanpa penanda). */
  send: string;
  /** Teks yang ditampilkan di progres: baris asli tanpa spasi pinggir. */
  display: string;
}

export type InjectLineIssueCode =
  | 'CONTINUED_LINE'
  | 'MT_NOT_ABSOLUTE'
  | 'MT_VAR_ALONE'
  | 'MT_BRACES'
  | 'MT_TRAILING_COMMENT'
  | 'MT_QUIT_NOT_LAST'
  | 'UB_EXPORT_DYNAMIC'
  | 'UB_EXPORT_FORM'
  | 'UB_STATE_ALONE'
  | 'UB_OPEN_BLOCK'
  | 'UB_HEREDOC'
  /** Seluruh skrip: tak ada satu pun perintah yang dikirim. */
  | 'SCRIPT_EMPTY';

export interface InjectLineIssue {
  /** Nomor baris sumber (1-based). `SCRIPT_EMPTY` berlaku untuk seluruh skrip dan membawa 1. */
  line: number;
  code: InjectLineIssueCode;
  message: string;
}

export type PreparedInjectScript =
  | { ok: true; commands: InjectCommand[] }
  /** Urut menurut baris; satu temuan per baris (yang pertama). */
  | { ok: false; issues: InjectLineIssue[] };

/** Pesan tetap per kode. Tidak pernah memuat isi baris: sesudah nilai disisipkan, baris bisa berisi sandi. */
export const INJECT_LINE_MESSAGES: Record<InjectLineIssueCode, string> = {
  CONTINUED_LINE:
    'Baris bersambung ke baris berikutnya (diakhiri \\ atau tanda kutip belum ditutup); tulis dalam satu baris',
  MT_NOT_ABSOLUTE:
    'Perintah harus diawali / atau : karena tiap baris dikirim sendiri dan tidak mengikuti menu sebelumnya',
  MT_VAR_ALONE:
    ':local atau :global sendirian tidak terbawa ke baris berikutnya; gabungkan dengan perintah yang memakainya, pisahkan dengan ;',
  MT_BRACES: 'Kurung { } tidak seimbang; tulis seluruh blok dalam satu baris',
  MT_TRAILING_COMMENT:
    'Komentar # di belakang perintah membuat galat; pindahkan ke barisnya sendiri',
  MT_QUIT_NOT_LAST: '/quit harus menjadi perintah terakhir; hapus /quit atau perintah sesudahnya',
  UB_EXPORT_DYNAMIC: 'Nilai export harus tetap, tanpa $ atau tanda `; tulis nilainya langsung',
  UB_EXPORT_FORM: 'export yang berdiri sendiri harus tepat satu NAMA=nilai tanpa tambahan lain',
  UB_STATE_ALONE:
    'cd, read, atau NAMA=nilai sendirian tidak terbawa ke baris berikutnya; gabungkan dengan perintah yang memakainya',
  UB_OPEN_BLOCK:
    'Blok if, case, for, while, atau until tidak selesai di baris yang sama; tulis dalam satu baris',
  UB_HEREDOC: 'Heredoc (<<) tidak bisa dikirim per baris',
  SCRIPT_EMPTY:
    'Belum ada perintah yang bisa dikirim; baris kosong, komentar, export, dan /quit tidak dikirim',
};

/** Temuan tentang seluruh skrip ditampilkan tanpa nomor baris. */
export const isWholeScriptIssue = (issue: InjectLineIssue): boolean =>
  issue.code === 'SCRIPT_EMPTY';

/** `Skrip tidak dapat dikirim: baris <n>: <pesan>` (temuan seluruh skrip tanpa baris); tidak pernah memuat isi baris. */
export function formatInjectIssue(issue: InjectLineIssue): string {
  const where = isWholeScriptIssue(issue) ? '' : `baris ${issue.line}: `;
  return `Skrip tidak dapat dikirim: ${where}${issue.message}`;
}

interface LineScan {
  /** Bagian kode (tanpa komentar) dengan isi kutip dan karakter ter-escape diganti `_`. */
  code: string;
  /** Ada komentar `#` di belakang kode. */
  comment: boolean;
  openQuote: boolean;
  /** Ubiquiti: ada `$` atau backtick yang akan diperluas shell (di luar kutip tunggal dan tak ter-escape). */
  expands: boolean;
}

/**
 * Pemindai kutip satu baris. Mikrotik: kutip ganda, `\` di dalamnya melepas karakter berikutnya. Ubiquiti (shell): kutip
 * tunggal tanpa escape, kutip ganda dengan `\`, dan `\x` di luar kutip. `#` di awal kata mengakhiri bagian kode.
 */
function scanLine(line: string, driver: ClDriver): LineScan {
  const shell = driver === 'ubiquiti';
  let code = '';
  let quote: '"' | "'" | null = null;
  let wordStart = true;
  let expands = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charAt(i);
    if (quote === "'") {
      if (ch === "'") quote = null;
      code += ch === "'" ? ch : '_';
      continue;
    }
    if (ch === '\\' && (shell || quote === '"')) {
      const length = i + 1 < line.length ? 2 : 1;
      code += '_'.repeat(length);
      i += length - 1;
      wordStart = false;
      continue;
    }
    if (shell && (ch === '$' || ch === '`')) expands = true;
    if (quote === '"') {
      if (ch === '"') quote = null;
      code += ch === '"' ? ch : '_';
      continue;
    }
    if (ch === '#' && wordStart) return { code, comment: true, openQuote: false, expands };
    if (ch === '"' || (shell && ch === "'")) quote = ch;
    code += ch;
    wordStart = ch === ' ' || ch === '\t' || (shell && ';&|()'.includes(ch));
  }
  return { code, comment: false, openQuote: quote !== null, expands };
}

/** Diakhiri `\` yang tidak ter-escape (jumlah `\` di ujung ganjil). */
function endsWithContinuation(line: string): boolean {
  let count = 0;
  while (line.charAt(line.length - 1 - count) === '\\') count += 1;
  return count % 2 === 1;
}

// --- Mikrotik -----------------------------------------------------------------------------------------------------

function bracesBalanced(code: string): boolean {
  let depth = 0;
  for (const ch of code) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** Perintah tidak kosong yang dipisah `;` di luar semua kurung. */
function mikrotikCommands(code: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of code) {
    if ('{[('.includes(ch)) depth += 1;
    else if ('}])'.includes(ch)) depth -= 1;
    if (ch === ';' && depth === 0) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result.map((command) => command.trim()).filter((command) => command !== '');
}

const withoutTrailingSemicolon = (line: string): string =>
  line.endsWith(';') ? line.slice(0, -1).trimEnd() : line;

/** `/quit` sendirian, dengan atau tanpa satu `;` di ujung. */
const isQuit = (line: string): boolean => withoutTrailingSemicolon(line) === '/quit';

function mikrotikIssue(line: string, scan: LineScan): InjectLineIssueCode | null {
  if (!line.startsWith('/') && !line.startsWith(':')) return 'MT_NOT_ABSOLUTE';
  if (scan.comment) return 'MT_TRAILING_COMMENT';
  if (!bracesBalanced(scan.code)) return 'MT_BRACES';
  const commands = mikrotikCommands(scan.code);
  const quit = commands.indexOf('/quit');
  if (quit >= 0 && quit < commands.length - 1) return 'MT_QUIT_NOT_LAST';
  if (commands.length === 1 && /^:(local|global)(\s|$)/.test(commands[0] ?? '')) {
    return 'MT_VAR_ALONE';
  }
  return null;
}

// --- Ubiquiti (BusyBox ash) ---------------------------------------------------------------------------------------

/** Pemisah perintah. `&` tunggal ikut memisah, kecuali bagian pengalihan (`2>&1`, `<&3`, `&>berkas`). */
const SHELL_SEPARATORS = /;|&&|\|\||\||\(|\)|(?<![<>])&(?!>)/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** Kata di posisi perintah yang diikuti perintah lain. */
const COMMAND_PREFIXES: ReadonlySet<string> = new Set(['then', 'do', 'else', 'elif', '!', '{']);
const BLOCK_END: ReadonlyMap<string, string> = new Map([
  ['if', 'fi'],
  ['case', 'esac'],
  ['for', 'done'],
  ['while', 'done'],
  ['until', 'done'],
]);
const BLOCK_ENDS: ReadonlySet<string> = new Set(BLOCK_END.values());

const segmentsOf = (code: string): string[] =>
  code
    .split(SHELL_SEPARATORS)
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '');

const wordsOf = (segment: string): string[] => segment.split(/\s+/);

function blocksBalanced(code: string): boolean {
  const expected: string[] = [];
  for (const segment of segmentsOf(code)) {
    for (const raw of wordsOf(segment)) {
      const word = raw.replace(/[<>&].*$/, '');
      const end = BLOCK_END.get(word);
      if (end !== undefined) expected.push(end);
      else if (BLOCK_ENDS.has(word) && expected.pop() !== word) return false;
      if (!COMMAND_PREFIXES.has(word)) break;
    }
  }
  return expected.length === 0;
}

/** Panjang substitusi perintah (`$(...)` atau backtick) yang mulai di `start`; 0 bila bukan substitusi. */
function substitutionLength(code: string, start: number): number {
  if (code.charAt(start) === '`') {
    const end = code.indexOf('`', start + 1);
    return (end < 0 ? code.length : end + 1) - start;
  }
  if (code.charAt(start) !== '$' || code.charAt(start + 1) !== '(') return 0;
  let depth = 0;
  for (let i = start + 1; i < code.length; i += 1) {
    if (code.charAt(i) === '(') depth += 1;
    else if (code.charAt(i) === ')') {
      depth -= 1;
      if (depth === 0) return i + 1 - start;
    }
  }
  return code.length - start;
}

/** Substitusi perintah dijadikan bagian kata, agar `A=$(date)` terbaca sebagai satu penugasan. */
function collapseSubstitutions(code: string): string {
  let result = '';
  for (let i = 0; i < code.length; ) {
    const length = substitutionLength(code, i);
    result += length > 0 ? '_'.repeat(length) : code.charAt(i);
    i += length > 0 ? length : 1;
  }
  return result;
}

type ShellVerdict = { issue: InjectLineIssueCode } | { issue: null; isExport: boolean };

function ubiquitiVerdict(scan: LineScan): ShellVerdict {
  if (scan.code.includes('<<')) return { issue: 'UB_HEREDOC' };
  if (!blocksBalanced(scan.code)) return { issue: 'UB_OPEN_BLOCK' };
  const code = collapseSubstitutions(scan.code).trim();
  const segments = segmentsOf(code);
  const [only] = segments;
  if (segments.length !== 1 || only === undefined) return { issue: null, isExport: false };
  const words = wordsOf(only);
  const [first, second] = words;
  if (first === 'export') {
    const exact =
      !scan.comment &&
      code === only &&
      words.length === 2 &&
      second !== undefined &&
      ASSIGNMENT.test(second) &&
      !/[&<>]/.test(second);
    if (!exact) return { issue: 'UB_EXPORT_FORM' };
    return scan.expands ? { issue: 'UB_EXPORT_DYNAMIC' } : { issue: null, isExport: true };
  }
  if (first === 'cd' || first === 'read' || words.every((word) => ASSIGNMENT.test(word))) {
    return { issue: 'UB_STATE_ALONE' };
  }
  return { issue: null, isExport: false };
}

// --- Skrip --------------------------------------------------------------------------------------------------------

/**
 * Memecah skrip menjadi daftar perintah, atau daftar baris yang ditolak. Baris kosong dan komentar penuh dibuang
 * (Mikrotik: juga `/quit` di akhir skrip; yang masih diikuti perintah ditolak). Ubiquiti: `export NAMA=nilai` yang berdiri sendiri tidak dikirim sendiri, melainkan ditempel
 * di depan setiap perintah sesudahnya.
 */
export function prepareInjectScript(text: string, driver: ClDriver): PreparedInjectScript {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const commands: InjectCommand[] = [];
  const issues: InjectLineIssue[] = [];
  let exports = '';
  // Baris Mikrotik yang berakhir dengan `/quit`: sah hanya bila tak ada perintah sesudahnya.
  let quits: number[] = [];
  const rejectLine = (line: number, code: InjectLineIssueCode) => {
    issues.push({ line, code, message: INJECT_LINE_MESSAGES[code] });
  };
  for (const [index, raw] of source.split(/\r\n|\r|\n/).entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const sourceLine = index + 1;
    if (driver === 'mikrotik' && isQuit(line)) {
      quits.push(sourceLine);
      continue;
    }
    for (const quit of quits) rejectLine(quit, 'MT_QUIT_NOT_LAST');
    quits = [];
    const reject = (code: InjectLineIssueCode) => rejectLine(sourceLine, code);
    const scan = scanLine(line, driver);
    if (scan.openQuote || (!scan.comment && endsWithContinuation(line))) {
      reject('CONTINUED_LINE');
    } else if (driver === 'mikrotik') {
      const issue = mikrotikIssue(line, scan);
      if (issue !== null) reject(issue);
      else {
        // Satu `;` di ujung dibuang sebelum penanda ditempel (sementara sampai uji perangkat, spek §7 butir 5).
        commands.push({ sourceLine, send: withoutTrailingSemicolon(line), display: line });
        if (mikrotikCommands(scan.code).at(-1) === '/quit') quits.push(sourceLine);
      }
    } else {
      const verdict = ubiquitiVerdict(scan);
      if (verdict.issue !== null) reject(verdict.issue);
      else if (verdict.isExport) exports += `${line}; `;
      else commands.push({ sourceLine, send: `${exports}${line}`, display: line });
    }
  }
  if (issues.length === 0 && commands.length === 0) rejectLine(1, 'SCRIPT_EMPTY');
  return issues.length > 0 ? { ok: false, issues } : { ok: true, commands };
}
