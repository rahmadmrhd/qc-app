// Membaca dan menyunting teks `server/src/core/soft-delete-pending.ts` TANPA mengimpornya, supaya perintah
// `qc guard:soft-delete` dapat bekerja pada teks apa pun (fixture tes, berkas yang baru disunting) dan mempertahankan
// komentar serta struktur berkas. Yang dikenali hanya bentuk yang dipakai berkas itu: dua deklarasi `export const`
// berisi objek literal (PENDING: berkas -> larik string; EXEMPT: kunci -> string). Bentuk lain = `CliError` yang
// menyuruh menyunting manual, bukan menebak.
//
// Semua penyuntingan berupa `Edit` (ganti rentang karakter) yang diterapkan SEKALIGUS dari belakang, sehingga
// pergeseran kunci berantai (`@2`->`@3` dan `@3`->`@4`) tidak saling menimpa.
import type { RegistryData } from '../../../server/src/core/soft-delete-scan';
import { CliError } from './types';

export const PENDING_NAME = 'SOFT_DELETE_PENDING';
export const EXEMPT_NAME = 'SOFT_DELETE_EXEMPT';

export interface Span {
  start: number;
  end: number;
}

export interface Edit extends Span {
  text: string;
}

export interface StringSpan extends Span {
  value: string;
  quote: string;
}

export interface PendingEntry {
  file: StringSpan;
  items: StringSpan[];
  /** Dari kunci berkas sampai koma penutup entri (jika ada). */
  span: Span;
}

export interface ExemptEntry {
  key: StringSpan;
  reason: StringSpan;
  span: Span;
}

export interface ParsedRegistry {
  pending: PendingEntry[];
  exempt: ExemptEntry[];
  /** Indeks kurung kurawal penutup objek EXEMPT. */
  exemptClose: number;
}

type Token =
  | ({ kind: 'str' } & StringSpan)
  | { kind: 'punct' | 'word'; text: string; start: number; end: number };

function fail(message: string): never {
  throw new CliError(`soft-delete-pending.ts: ${message}`, [
    'Format berkasnya tidak dikenali perintah ini; sunting berkas itu manual, lalu jalankan bun run qc guard:soft-delete --check.',
  ]);
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '0': '\0' };

function readString(text: string, from: number): StringSpan {
  const quote = text[from] as string;
  let i = from + 1;
  let value = '';
  while (i < text.length) {
    const ch = text[i] as string;
    if (ch === '\\') {
      const next = text[i + 1] ?? '';
      if (next === 'u' || next === 'x')
        fail(`escape \\${next} pada string tidak didukung (posisi ${i})`);
      value += ESCAPES[next] ?? next;
      i += 2;
      continue;
    }
    if (ch === quote) return { start: from, end: i + 1, value, quote };
    if (ch === '\n') break;
    value += ch;
    i += 1;
  }
  return fail(`string yang dibuka di posisi ${from} tidak ditutup`);
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    if (/\s/.test(ch)) {
      i += 1;
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else if (ch === "'" || ch === '"') {
      const span = readString(text, i);
      tokens.push({ kind: 'str', ...span });
      i = span.end;
    } else if (ch === '`') {
      fail(`template literal di posisi ${i} tidak didukung`);
    } else if (/[A-Za-z0-9_$]/.test(ch)) {
      const start = i;
      while (i < text.length && /[A-Za-z0-9_$]/.test(text[i] as string)) i += 1;
      tokens.push({ kind: 'word', text: text.slice(start, i), start, end: i });
    } else {
      tokens.push({ kind: 'punct', text: ch, start: i, end: i + 1 });
      i += 1;
    }
  }
  return tokens;
}

const isPunct = (token: Token | undefined, char: string): boolean =>
  token?.kind === 'punct' && token.text === char;

/** Indeks token `{` pembuka objek yang diberikan ke `export const <name> ... = {`. */
function openBrace(tokens: Token[], name: string): number {
  for (let i = 0; i + 2 < tokens.length; i++) {
    const [a, b, c] = [tokens[i], tokens[i + 1], tokens[i + 2]];
    if (a?.kind === 'word' && a.text === 'export' && b?.kind === 'word' && b.text === 'const') {
      if (c?.kind === 'word' && c.text === name) {
        for (let j = i + 3; j < tokens.length; j++) {
          if (isPunct(tokens[j], '=')) {
            if (!isPunct(tokens[j + 1], '{')) fail(`${name} tidak berupa objek literal`);
            return j + 1;
          }
        }
      }
    }
  }
  return fail(`deklarasi "export const ${name}" tidak ditemukan`);
}

function strAt(tokens: Token[], i: number, what: string): StringSpan {
  const token = tokens[i];
  if (token?.kind !== 'str') fail(`diharapkan string untuk ${what}`);
  return token;
}

function parsePending(tokens: Token[]): PendingEntry[] {
  let i = openBrace(tokens, PENDING_NAME) + 1;
  const entries: PendingEntry[] = [];
  while (!isPunct(tokens[i], '}')) {
    if (i >= tokens.length) fail(`${PENDING_NAME} tidak ditutup`);
    const file = strAt(tokens, i, `kunci berkas ${PENDING_NAME}`);
    if (!isPunct(tokens[i + 1], ':') || !isPunct(tokens[i + 2], '[')) {
      fail(`entri "${file.value}" bukan "berkas: [kunci, ...]"`);
    }
    i += 3;
    const items: StringSpan[] = [];
    while (!isPunct(tokens[i], ']')) {
      if (i >= tokens.length) fail(`larik "${file.value}" tidak ditutup`);
      items.push(strAt(tokens, i, `kunci di larik "${file.value}"`));
      i += 1;
      if (isPunct(tokens[i], ',')) i += 1;
      else if (!isPunct(tokens[i], ']')) fail(`larik "${file.value}" memuat sesuatu selain string`);
    }
    let end = (tokens[i] as Token).end;
    i += 1;
    if (isPunct(tokens[i], ',')) {
      end = (tokens[i] as Token).end;
      i += 1;
    }
    entries.push({ file, items, span: { start: file.start, end } });
  }
  return entries;
}

function parseExempt(tokens: Token[]): { entries: ExemptEntry[]; close: number } {
  let i = openBrace(tokens, EXEMPT_NAME) + 1;
  const entries: ExemptEntry[] = [];
  while (!isPunct(tokens[i], '}')) {
    if (i >= tokens.length) fail(`${EXEMPT_NAME} tidak ditutup`);
    const key = strAt(tokens, i, `kunci ${EXEMPT_NAME}`);
    if (!isPunct(tokens[i + 1], ':')) fail(`entri "${key.value}" tidak diikuti ":"`);
    const reason = strAt(tokens, i + 2, `alasan "${key.value}"`);
    i += 3;
    let end = reason.end;
    if (isPunct(tokens[i], ',')) {
      end = (tokens[i] as Token).end;
      i += 1;
    } else if (!isPunct(tokens[i], '}')) {
      fail(
        `alasan "${key.value}" bukan satu string (penyambungan "+" atau ekspresi tidak didukung)`,
      );
    }
    entries.push({ key, reason, span: { start: key.start, end } });
  }
  return { entries, close: (tokens[i] as Token).start };
}

/** Mengurai teks berkas daftar pengecualian. Bentuk tak dikenal melempar `CliError`. */
export function parseRegistryText(text: string): ParsedRegistry {
  const tokens = tokenize(text);
  const pending = parsePending(tokens);
  const { entries, close } = parseExempt(tokens);
  return { pending, exempt: entries, exemptClose: close };
}

/** Nilai yang dikandung teks itu (dibandingkan dengan modulnya yang sebenarnya oleh tes paritas). */
export function registryData(parsed: ParsedRegistry): RegistryData {
  const pending: Record<string, string[]> = {};
  for (const entry of parsed.pending) {
    pending[entry.file.value] = [
      ...(pending[entry.file.value] ?? []),
      ...entry.items.map((item) => item.value),
    ];
  }
  const exempt: Record<string, string> = {};
  for (const entry of parsed.exempt) exempt[entry.key.value] = entry.reason.value;
  return { pending, exempt };
}

/** Menerapkan semua `Edit` sekaligus. Rentang tidak boleh saling tumpang tindih. */
export function applyEdits(text: string, edits: readonly Edit[]): string {
  const ordered = [...edits].sort((a, b) => b.start - a.start);
  for (let i = 1; i < ordered.length; i++) {
    const later = ordered[i - 1] as Edit;
    const earlier = ordered[i] as Edit;
    if (earlier.end > later.start)
      fail('dua penyuntingan saling tumpang tindih (bug perintah ini)');
  }
  let out = text;
  for (const edit of ordered) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return out;
}

/** Literal string dengan tanda kutip yang sama seperti `span` memuat `value` baru. */
export function replaceStringValue(span: StringSpan, value: string): Edit {
  const escaped = value
    .replaceAll('\\', '\\\\')
    .replaceAll(span.quote, `\\${span.quote}`)
    .replaceAll('\n', '\\n');
  return { start: span.start, end: span.end, text: `${span.quote}${escaped}${span.quote}` };
}

/** Literal string kutip tunggal untuk teks baru. */
export function quoteString(value: string): string {
  return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\n', '\\n')}'`;
}

/** Bila rentang berdiri sendiri di barisnya (hanya spasi di kiri dan kanan), perluas ke seluruh baris termasuk akhir barisnya. */
export function expandToLines(text: string, span: Span): Span {
  const lineStart = text.lastIndexOf('\n', span.start - 1) + 1;
  const nextBreak = text.indexOf('\n', span.end);
  const lineEnd = nextBreak === -1 ? text.length : nextBreak;
  const before = text.slice(lineStart, span.start);
  const after = text.slice(span.end, lineEnd);
  if (/^[ \t]*$/.test(before) && /^[ \t\r]*$/.test(after)) {
    return { start: lineStart, end: nextBreak === -1 ? text.length : nextBreak + 1 };
  }
  return span;
}

export type RegistryTarget =
  | { source: 'pending'; file: string; key: string }
  | { source: 'exempt'; file: string; key: string };

function findPending(
  parsed: ParsedRegistry,
  file: string,
  key: string,
): { entry: PendingEntry; item: StringSpan } | null {
  for (const entry of parsed.pending) {
    if (entry.file.value !== file) continue;
    const item = entry.items.find((candidate) => candidate.value === key);
    if (item) return { entry, item };
  }
  return null;
}

function findExempt(parsed: ParsedRegistry, file: string, key: string): ExemptEntry | null {
  return parsed.exempt.find((entry) => entry.key.value === `${file}#${key}`) ?? null;
}

/** Ganti kunci pemindai sebuah entri (geser nomor) dengan `newKey`. */
export function planKeyReplace(
  parsed: ParsedRegistry,
  target: RegistryTarget,
  newKey: string,
): Edit {
  if (target.source === 'pending') {
    const found = findPending(parsed, target.file, target.key);
    if (!found) return fail(`entri PENDING ${target.file} ${target.key} tidak ditemukan di teks`);
    return replaceStringValue(found.item, newKey);
  }
  const found = findExempt(parsed, target.file, target.key);
  if (!found) return fail(`entri EXEMPT ${target.file}#${target.key} tidak ditemukan di teks`);
  return replaceStringValue(found.key, `${target.file}#${newKey}`);
}

/** Hapus entri-entri (sekaligus). Larik PENDING yang kosong akibatnya dihapus seluruhnya. */
export function planRemoval(
  text: string,
  parsed: ParsedRegistry,
  targets: readonly RegistryTarget[],
): Edit[] {
  const edits: Edit[] = [];
  const removedPending = new Map<PendingEntry, Set<StringSpan>>();
  for (const target of targets) {
    if (target.source === 'exempt') {
      const found = findExempt(parsed, target.file, target.key);
      if (!found) return fail(`entri EXEMPT ${target.file}#${target.key} tidak ditemukan di teks`);
      edits.push({ ...expandToLines(text, found.span), text: '' });
    } else {
      const found = findPending(parsed, target.file, target.key);
      if (!found) return fail(`entri PENDING ${target.file} ${target.key} tidak ditemukan di teks`);
      removedPending.set(
        found.entry,
        (removedPending.get(found.entry) ?? new Set()).add(found.item),
      );
    }
  }
  for (const [entry, items] of removedPending) {
    if (items.size >= entry.items.length) {
      edits.push({ ...expandToLines(text, entry.span), text: '' });
      continue;
    }
    for (const item of items) {
      // Hapus string beserta koma di belakangnya (jika ada).
      let end = item.end;
      const comma = /^\s*,/.exec(text.slice(end));
      if (comma) end += comma[0].length;
      edits.push({ ...expandToLines(text, { start: item.start, end }), text: '' });
    }
  }
  return edits;
}

/** Sisipkan entri EXEMPT baru (di akhir objek, sebelum kurung kurawal penutupnya). */
export function planExemptAddition(
  text: string,
  parsed: ParsedRegistry,
  fullKey: string,
  reason: string,
): Edit {
  const lineStart = text.lastIndexOf('\n', parsed.exemptClose - 1) + 1;
  if (!/^[ \t]*$/.test(text.slice(lineStart, parsed.exemptClose))) {
    fail(`penutup objek ${EXEMPT_NAME} tidak berdiri sendiri di barisnya`);
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const entry = `  ${quoteString(fullKey)}:${eol}    ${quoteString(reason)},${eol}`;
  return { start: lineStart, end: lineStart, text: entry };
}
