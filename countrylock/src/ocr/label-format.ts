// Penguraian label username dan password dari kata hasil OCR. Murni: tanpa node:* atau DOM.

import type { OcrWord } from './assets';

export type Charset = 'upper' | 'mixed';

export interface LabelFormat {
  username: string;
  password: string;
  charset: Charset;
}

export const DEFAULT_LABEL_FORMAT: LabelFormat = {
  username: '{username|user}',
  password: '{password|pass|pw}',
  charset: 'upper',
};

const USERNAME_MAX = 128;
const PASSWORD_MAX = 256;
const SEPARATOR_RE = /^[:=.\-\s]*/;
const TOKEN_RE = /^\S+/;
const GLOBAL_TOKENS_RE = /\S+/g;

type ParsedPattern =
  | { kind: 'labels'; labels: string[] }
  | { kind: 'fixed'; value: string }
  | { kind: 'error'; problem: string };

interface WordSpan {
  start: number;
  end: number;
  x0: number;
  x1: number;
}

interface GroupedRow {
  top: number;
  bottom: number;
  words: OcrWord[];
}

interface RowLine {
  text: string;
  spans: WordSpan[];
  matches: LabelMatch[];
  matchStarts: Set<number>;
}

interface LabelMatch {
  field: 'username' | 'password';
  start: number;
  end: number;
  x0: number;
  x1: number;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePattern(raw: string, fieldName: string): ParsedPattern {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { kind: 'error', problem: `Isian ${fieldName} tidak boleh kosong.` };
  }

  const hasOpen = trimmed.includes('{');
  const hasClose = trimmed.includes('}');

  if (!hasOpen && !hasClose) {
    return { kind: 'fixed', value: trimmed };
  }

  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return {
      kind: 'error',
      problem: `Format ${fieldName} tidak valid. Pakai satu blok {...}.`,
    };
  }

  const inner = trimmed.slice(1, -1);
  if (inner.includes('{') || inner.includes('}')) {
    return {
      kind: 'error',
      problem: `Format ${fieldName} tidak boleh memuat kurung { } bersarang.`,
    };
  }

  const parts = inner.split('|').map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => part.length === 0)) {
    return {
      kind: 'error',
      problem: `Pilihan label ${fieldName} di dalam { } tidak boleh kosong.`,
    };
  }

  if (parts.some((part) => hasControlChar(part))) {
    return {
      kind: 'error',
      problem: `Label ${fieldName} tidak boleh memuat karakter kontrol.`,
    };
  }

  return { kind: 'labels', labels: parts };
}

export function labelFormatProblem(format: LabelFormat): string | null {
  // Batas isian utuh: potret ke ponsel menolak format yang lebih panjang.
  if (format.username.length > USERNAME_MAX) {
    return `Isian Username maksimal ${USERNAME_MAX} karakter.`;
  }
  if (format.password.length > PASSWORD_MAX) {
    return `Isian Password maksimal ${PASSWORD_MAX} karakter.`;
  }
  const username = parsePattern(format.username, 'username');
  if (username.kind === 'error') {
    return username.problem;
  }
  if (username.kind === 'fixed') {
    if (username.value.length > USERNAME_MAX) {
      return `Username tetap maksimal ${USERNAME_MAX} karakter.`;
    }
    if (hasControlChar(username.value)) {
      return 'Username tetap tidak boleh memuat karakter kontrol.';
    }
  }

  const password = parsePattern(format.password, 'password');
  if (password.kind === 'error') {
    return password.problem;
  }
  if (password.kind === 'fixed') {
    return 'Isian password wajib memakai {...}.';
  }

  return null;
}

function groupRows(words: readonly OcrWord[]): GroupedRow[] {
  const valid = words.filter((word) => word.text.trim().length > 0);
  valid.sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2) || a.x - b.x);

  const rows: GroupedRow[] = [];

  for (const word of valid) {
    const wordBottom = word.y + word.height;
    let target: GroupedRow | undefined;

    for (const row of rows) {
      const overlap = Math.min(row.bottom, wordBottom) - Math.max(row.top, word.y);
      const minHeight = Math.min(row.bottom - row.top, word.height);
      const sameRow = minHeight > 0 ? overlap / minHeight >= 0.5 : row.top === word.y;
      if (sameRow) {
        target = row;
        break;
      }
    }

    if (target) {
      const prevCount = target.words.length;
      target.words.push(word);
      target.top = (target.top * prevCount + word.y) / (prevCount + 1);
      target.bottom = (target.bottom * prevCount + wordBottom) / (prevCount + 1);
    } else {
      rows.push({ top: word.y, bottom: wordBottom, words: [word] });
    }
  }

  rows.sort((a, b) => a.top - b.top);
  for (const row of rows) {
    row.words.sort((a, b) => a.x - b.x || a.y - b.y);
  }
  return rows;
}

function horizontalSpan(
  spans: readonly WordSpan[],
  start: number,
  end: number,
): { x0: number; x1: number } {
  let x0: number | null = null;
  let x1 = 0;

  for (const span of spans) {
    if (span.end <= start || span.start >= end) {
      continue;
    }
    const length = Math.max(1, span.end - span.start);
    const width = span.x1 - span.x0;
    const localStart = Math.max(start, span.start) - span.start;
    const localEnd = Math.min(end, span.end) - span.start;
    const partX0 = span.x0 + (localStart / length) * width;
    const partX1 = span.x0 + (localEnd / length) * width;
    if (x0 === null) {
      x0 = partX0;
    }
    x1 = partX1;
  }

  return { x0: x0 ?? 0, x1 };
}

function buildRowLines(
  rows: readonly GroupedRow[],
  labelRegex: RegExp,
  fieldMap: Map<string, 'username' | 'password'>,
): RowLine[] {
  return rows.map((row) => {
    const parts: string[] = [];
    const spans: WordSpan[] = [];
    let cursor = 0;

    for (const word of row.words) {
      const text = word.text.trim();
      if (parts.length > 0) {
        cursor += 1;
      }
      const start = cursor;
      const end = cursor + text.length;
      parts.push(text);
      spans.push({ start, end, x0: word.x, x1: word.x + word.width });
      cursor = end;
    }

    const lineText = parts.join(' ');
    const matches: LabelMatch[] = [];
    const matchStarts = new Set<number>();

    labelRegex.lastIndex = 0;
    for (let m = labelRegex.exec(lineText); m !== null; m = labelRegex.exec(lineText)) {
      const matched = m[1];
      if (!matched) {
        continue;
      }
      const field = fieldMap.get(matched.toLowerCase());
      if (!field) {
        continue;
      }
      const start = m.index;
      const end = start + matched.length;
      const span = horizontalSpan(spans, start, end);
      matches.push({ field, start, end, x0: span.x0, x1: span.x1 });
      matchStarts.add(start);
    }

    return { text: lineText, spans, matches, matchStarts };
  });
}

function extractInlineValue(row: RowLine, afterLabelEnd: number): string | null {
  const rest = row.text.slice(afterLabelEnd);
  const sep = SEPARATOR_RE.exec(rest);
  const valueStart = afterLabelEnd + (sep ? sep[0].length : 0);

  if (valueStart >= row.text.length) {
    return null;
  }
  if (row.matchStarts.has(valueStart)) {
    return null;
  }

  const token = TOKEN_RE.exec(row.text.slice(valueStart));
  return token ? token[0] : null;
}

function extractBelowValue(
  belowRow: RowLine | undefined,
  labelX0: number,
  labelX1: number,
): string | null {
  if (!belowRow) {
    return null;
  }

  GLOBAL_TOKENS_RE.lastIndex = 0;
  for (
    let m = GLOBAL_TOKENS_RE.exec(belowRow.text);
    m !== null;
    m = GLOBAL_TOKENS_RE.exec(belowRow.text)
  ) {
    const start = m.index;
    const end = start + m[0].length;
    const span = horizontalSpan(belowRow.spans, start, end);
    const overlap = Math.min(span.x1, labelX1) - Math.max(span.x0, labelX0);
    if (overlap > 0) {
      return belowRow.matchStarts.has(start) ? null : m[0];
    }
  }

  return null;
}

export function readLabel(
  words: readonly OcrWord[],
  format: LabelFormat,
): { username: string; password: string } | null {
  if (labelFormatProblem(format) !== null) {
    return null;
  }

  const parsedUser = parsePattern(format.username, 'username');
  const parsedPass = parsePattern(format.password, 'password');
  if (parsedUser.kind === 'error' || parsedPass.kind !== 'labels') {
    return null;
  }

  const fieldMap = new Map<string, 'username' | 'password'>();
  const allLabels: string[] = [];

  if (parsedUser.kind === 'labels') {
    for (const label of parsedUser.labels) {
      const lower = label.toLowerCase();
      if (!fieldMap.has(lower)) {
        fieldMap.set(lower, 'username');
        allLabels.push(label);
      }
    }
  }

  for (const label of parsedPass.labels) {
    const lower = label.toLowerCase();
    if (!fieldMap.has(lower)) {
      fieldMap.set(lower, 'password');
      allLabels.push(label);
    }
  }

  allLabels.sort((a, b) => b.length - a.length);
  const labelRegex = new RegExp(
    `(?<![A-Za-z0-9])(${allLabels.map(escapeRegExp).join('|')})(?![A-Za-z0-9])`,
    'gi',
  );

  const rows = groupRows(words);
  const lines = buildRowLines(rows, labelRegex, fieldMap);

  let username: string | null = parsedUser.kind === 'fixed' ? parsedUser.value : null;
  let password: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) {
      continue;
    }
    for (const match of line.matches) {
      if (match.field === 'username' && username !== null) {
        continue;
      }
      if (match.field === 'password' && password !== null) {
        continue;
      }

      const value =
        extractInlineValue(line, match.end) ?? extractBelowValue(lines[i + 1], match.x0, match.x1);
      if (value === null) {
        continue;
      }

      if (match.field === 'username') {
        username = value;
      } else {
        password = value;
      }
    }
    if (username !== null && password !== null) {
      break;
    }
  }

  if (username === null || password === null) {
    return null;
  }

  const finalPassword = format.charset === 'upper' ? password.toUpperCase() : password;

  if (username.length === 0 || username.length > USERNAME_MAX || hasControlChar(username)) {
    return null;
  }
  if (
    finalPassword.length === 0 ||
    finalPassword.length > PASSWORD_MAX ||
    hasControlChar(finalPassword)
  ) {
    return null;
  }

  return { username, password: finalPassword };
}
