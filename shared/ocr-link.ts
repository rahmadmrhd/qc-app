// Kontrak dan validasi murni sambungan OCR ponsel <-> komputer (spek §3, §6, §9).
// Murni: tanpa API runtime (Node/Bun/DOM) dan tanpa impor luar.

export const OCR_LINK_LIMITS = {
  messageBytes: 65536,
  rows: 100,
  perSecond: 20,
  codeMs: 120_000,
  proofMs: 43_200_000,
  offlineMs: 10_000,
  /** Aliran per akun; di atasnya ditolak dengan status 429. */
  computersPerUser: 3,
  phonesPerUser: 5,
} as const;

export const OCR_LINK_CODE_RE = /^[A-Za-z0-9_-]{43}$/;
export const OCR_LINK_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const OCR_LINK_PROOF_HEADER = 'x-qc-ocr-proof';
export const OCR_LINK_REPLY_RESULTS = [
  'ok',
  'exists',
  'already-rejected',
  'stale',
  'invalid',
] as const;

const USERNAME_MAX = 128;
const PASSWORD_MAX = 256;
const BRAND_ID_MAX = 100;
const BRAND_NAME_MAX = 200;
const SERIAL_MAX = 128;
const SEEN_MAX = 10;
/** Ruang amplop JSON (`{"computerId":"<64>","snapshot":}`) agar hasil `fitSnapshot` selalu lulus batas 64 KB. */
const SNAPSHOT_ENVELOPE_BYTES = 128;

export type OcrRowSource = 'manual' | 'ocr-computer' | 'ocr-phone';
export type OcrRowState = 'waiting' | 'trying' | 'rejected' | 'success';
export type OcrCharset = 'upper' | 'mixed';
export type OcrMode = 'single' | 'multi';
export type OcrLinkSource = 'computer' | 'phone';
export type OcrReplyResult = (typeof OCR_LINK_REPLY_RESULTS)[number];

export interface OcrRow {
  id: number;
  username: string;
  password: string;
  source: OcrRowSource;
  state: OcrRowState;
  altIndex?: number;
  altTotal?: number;
  original?: string;
  serial?: string;
}

export interface OcrFormat {
  username: string;
  password: string;
  charset: OcrCharset;
}

export interface OcrSnapshot {
  session: string;
  mode: OcrMode;
  brandId: string;
  brandName: string;
  format: OcrFormat;
  source: OcrLinkSource;
  rows: OcrRow[];
  more: number;
}

export type OcrCommand = { id: string } & (
  | {
      type: 'add';
      username: string;
      password: string;
      seen: string[];
      charset: OcrCharset;
      picked: boolean;
      /** Diketik di ponsel, bukan hasil scan. */
      manual?: true;
    }
  | { type: 'update'; session: string; rowId: number; username: string; password: string }
  | { type: 'remove'; session: string; rowId: number }
  | {
      type: 'format';
      brandId: string;
      username: string;
      password: string;
      charset: OcrCharset;
    }
  | { type: 'camera'; open: boolean }
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Ada karakter kontrol (C0, DEL, C1)? */
export function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/** Panjang byte UTF-8 murni (cocok dengan `TextEncoder().encode(text).byteLength`). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3; // surrogate tunggal -> U+FFFD
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function readPlain(
  value: unknown,
  min: number,
  max: number,
  requireNonBlank = false,
): string | null {
  if (typeof value !== 'string') return null;
  if (value.length < min || value.length > max) return null;
  if (hasControlChars(value)) return null;
  if (requireNonBlank && value.trim() === '') return null;
  return value;
}

function readId(value: unknown): string | null {
  return typeof value === 'string' && OCR_LINK_ID_RE.test(value) ? value : null;
}

function readPositiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

function readNonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function readCharset(value: unknown): OcrCharset | null {
  return value === 'upper' || value === 'mixed' ? value : null;
}

function readSource(value: unknown): OcrRowSource | null {
  return value === 'manual' || value === 'ocr-computer' || value === 'ocr-phone' ? value : null;
}

function readState(value: unknown): OcrRowState | null {
  return value === 'waiting' || value === 'trying' || value === 'rejected' || value === 'success'
    ? value
    : null;
}

function pickRow(raw: unknown): OcrRow | null {
  if (!isRecord(raw)) return null;
  const id = readPositiveInt(raw.id);
  const username = readPlain(raw.username, 1, USERNAME_MAX, true);
  const password = readPlain(raw.password, 1, PASSWORD_MAX);
  const source = readSource(raw.source);
  const state = readState(raw.state);
  if (id === null || username === null || password === null || source === null || state === null) {
    return null;
  }
  const row: OcrRow = { id, username, password, source, state };
  if (raw.altIndex !== undefined) {
    const altIndex = readNonNegativeInt(raw.altIndex);
    if (altIndex === null) return null;
    row.altIndex = altIndex;
  }
  if (raw.altTotal !== undefined) {
    const altTotal = readNonNegativeInt(raw.altTotal);
    if (altTotal === null) return null;
    row.altTotal = altTotal;
  }
  if (raw.original !== undefined) {
    const original = readPlain(raw.original, 0, PASSWORD_MAX);
    if (original === null) return null;
    row.original = original;
  }
  if (raw.serial !== undefined) {
    const serial = readPlain(raw.serial, 0, SERIAL_MAX);
    if (serial === null) return null;
    row.serial = serial;
  }
  return row;
}

function cloneRowWhitelisted(row: OcrRow): OcrRow {
  const clean: OcrRow = {
    id: row.id,
    username: row.username,
    password: row.password,
    source: row.source,
    state: row.state,
  };
  if (row.altIndex !== undefined) clean.altIndex = row.altIndex;
  if (row.altTotal !== undefined) clean.altTotal = row.altTotal;
  if (row.original !== undefined) clean.original = row.original;
  if (row.serial !== undefined) clean.serial = row.serial;
  return clean;
}

/**
 * Memangkas potret agar <= 100 baris dan JSON UTF-8 <= 64 KB. Baris yang dibuang dihitung di `more`.
 */
export function fitSnapshot(s: OcrSnapshot): OcrSnapshot {
  const maxRows = Math.min(s.rows.length, OCR_LINK_LIMITS.rows);
  const rows = s.rows.slice(0, maxRows).map(cloneRowWhitelisted);
  let more = Math.max(0, Math.trunc(s.more)) + (s.rows.length - maxRows);
  const format: OcrFormat = {
    username: s.format.username,
    password: s.format.password,
    charset: s.format.charset,
  };
  const budget = OCR_LINK_LIMITS.messageBytes - SNAPSHOT_ENVELOPE_BYTES;
  for (;;) {
    const candidate: OcrSnapshot = {
      session: s.session,
      mode: s.mode,
      brandId: s.brandId,
      brandName: s.brandName,
      format,
      source: s.source,
      rows,
      more,
    };
    if (utf8ByteLength(JSON.stringify(candidate)) <= budget) {
      return candidate;
    }
    if (rows.length === 0) return candidate;
    rows.pop();
    more += 1;
  }
}

/** Memvalidasi potret dari data tak tepercaya; field di luar daftar dibuang. */
export function parseOcrSnapshot(raw: unknown): OcrSnapshot | null {
  if (!isRecord(raw)) return null;
  const session = readId(raw.session);
  const mode = raw.mode === 'single' || raw.mode === 'multi' ? raw.mode : null;
  const brandId = readPlain(raw.brandId, 0, BRAND_ID_MAX);
  const brandName = readPlain(raw.brandName, 0, BRAND_NAME_MAX);
  const source = raw.source === 'computer' || raw.source === 'phone' ? raw.source : null;
  const more = readNonNegativeInt(raw.more);
  if (
    session === null ||
    mode === null ||
    brandId === null ||
    brandName === null ||
    source === null ||
    more === null ||
    !isRecord(raw.format) ||
    !Array.isArray(raw.rows)
  ) {
    return null;
  }
  const formatUsername = readPlain(raw.format.username, 1, USERNAME_MAX, true);
  const formatPassword = readPlain(raw.format.password, 1, PASSWORD_MAX, true);
  const formatCharset = readCharset(raw.format.charset);
  if (formatUsername === null || formatPassword === null || formatCharset === null) return null;
  if (raw.rows.length > OCR_LINK_LIMITS.rows) return null;
  const rows: OcrRow[] = [];
  for (const item of raw.rows) {
    const row = pickRow(item);
    if (row === null) return null;
    rows.push(row);
  }
  const snapshot: OcrSnapshot = {
    session,
    mode,
    brandId,
    brandName,
    format: { username: formatUsername, password: formatPassword, charset: formatCharset },
    source,
    rows,
    more,
  };
  if (utf8ByteLength(JSON.stringify(snapshot)) > OCR_LINK_LIMITS.messageBytes) return null;
  return snapshot;
}

/** Memvalidasi perintah dari ponsel; field di luar daftar dibuang. */
export function parseOcrCommand(raw: unknown): OcrCommand | null {
  if (!isRecord(raw)) return null;
  const id = readId(raw.id);
  if (id === null) return null;

  switch (raw.type) {
    case 'add': {
      const username = readPlain(raw.username, 1, USERNAME_MAX, true);
      const password = readPlain(raw.password, 1, PASSWORD_MAX);
      const charset = readCharset(raw.charset);
      if (
        username === null ||
        password === null ||
        charset === null ||
        typeof raw.picked !== 'boolean' ||
        !Array.isArray(raw.seen) ||
        raw.seen.length > SEEN_MAX
      ) {
        return null;
      }
      const seen: string[] = [];
      for (const item of raw.seen) {
        const clean = readPlain(item, 1, PASSWORD_MAX);
        if (clean === null) return null;
        seen.push(clean);
      }
      return {
        id,
        type: 'add',
        username,
        password,
        seen,
        charset,
        picked: raw.picked,
        ...(raw.manual === true && { manual: true as const }),
      };
    }
    case 'update': {
      const session = readId(raw.session);
      const rowId = readPositiveInt(raw.rowId);
      const username = readPlain(raw.username, 1, USERNAME_MAX, true);
      const password = readPlain(raw.password, 1, PASSWORD_MAX);
      if (session === null || rowId === null || username === null || password === null) {
        return null;
      }
      return { id, type: 'update', session, rowId, username, password };
    }
    case 'remove': {
      const session = readId(raw.session);
      const rowId = readPositiveInt(raw.rowId);
      if (session === null || rowId === null) return null;
      return { id, type: 'remove', session, rowId };
    }
    case 'format': {
      const brandId = readPlain(raw.brandId, 1, BRAND_ID_MAX, true);
      const username = readPlain(raw.username, 1, USERNAME_MAX, true);
      const password = readPlain(raw.password, 1, PASSWORD_MAX, true);
      const charset = readCharset(raw.charset);
      if (brandId === null || username === null || password === null || charset === null) {
        return null;
      }
      return { id, type: 'format', brandId, username, password, charset };
    }
    case 'camera': {
      if (typeof raw.open !== 'boolean') return null;
      return { id, type: 'camera', open: raw.open };
    }
    default:
      return null;
  }
}
