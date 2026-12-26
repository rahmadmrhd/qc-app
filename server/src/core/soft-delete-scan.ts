// Pemindai statis untuk tes penjaga soft delete (`soft-delete-guard.test.ts`): menemukan setiap `FROM`/`JOIN` ke tabel
// ber-soft-delete (atau anaknya) di dalam literal string/template dan menilai apakah literal itu menyaring record
// terhapus. Murni teks; tidak menyentuh basis data.
import { SOFT_DELETE_TABLES } from './soft-delete';

/** Tabel anak -> induk yang menentukan "hidup"-nya (rancangan soft delete §5 butir 15). */
export const CHILD_PARENTS: Readonly<Record<string, readonly string[]>> = {
  serial_cases: ['serials'],
  serial_events: ['serials'],
  serial_proof_photos: ['serials'],
  serial_stickers: ['serials'],
  item_business_units: ['items'],
  item_sticker_photos: ['items'],
  item_sticker_marks: ['items'],
  item_sticker_needs: ['items'],
  manual_book_versions: ['qr_designs'],
  handover_comments: ['handovers'],
  notifications: ['handovers', 'serials'],
};

export interface SqlLiteral {
  text: string;
  /** Nomor baris (1-based) awal literal. */
  line: number;
  /** Offset karakter pertama isi literal (setelah tanda kutip pembuka) di sumber. */
  start: number;
}

export interface TableRef {
  table: string;
  alias: string;
  line: number;
  /** Nomor urut kemunculan tabel ini di berkas (1-based; menghitung semua rujukan yang dipindai). */
  n: number;
  /**
   * Kunci `"<tabel>@<n>#<sidik>"` untuk `SOFT_DELETE_PENDING`/`SOFT_DELETE_EXEMPT`; sidik = 8 heksa dari isi literal
   * (spasi dinormalkan), sehingga mengubah kueri yang tercantum, atau menyisipkan kueri lain pada urutan itu, membuat
   * entri tak cocok. Rujukan tabel dinamis (`FROM ${...}`) bertabel `*dinamis`.
   */
  key: string;
  /** Lolos pemindai: tersaring (tabel soft delete) atau disertai induk tersaring (tabel anak). */
  ok: boolean;
}

/** Ambil semua literal string/template dari sumber TypeScript; komentar dilewati, interpolasi `${}` tetap di teksnya. */
export function extractLiterals(source: string): SqlLiteral[] {
  const out: SqlLiteral[] = [];
  let i = 0;
  let line = 1;
  const n = source.length;

  const bump = (ch: string | undefined) => {
    if (ch === '\n') line += 1;
  };

  /** Lewati teks template mulai setelah backtick pembuka; kembalikan teks mentah. */
  function readTemplate(): string {
    const start = i;
    while (i < n) {
      const ch = source[i];
      if (ch === '\\') {
        bump(source[i + 1]);
        i += 2;
        continue;
      }
      if (ch === '`') {
        const text = source.slice(start, i);
        i += 1;
        return text;
      }
      if (ch === '$' && source[i + 1] === '{') {
        i += 2;
        skipCode('}');
        continue;
      }
      bump(ch);
      i += 1;
    }
    return source.slice(start, i);
  }

  function readQuoted(quote: string): string {
    const start = i;
    while (i < n) {
      const ch = source[i];
      if (ch === '\\') {
        bump(source[i + 1]);
        i += 2;
        continue;
      }
      if (ch === quote) {
        const text = source.slice(start, i);
        i += 1;
        return text;
      }
      if (ch === '\n') break;
      i += 1;
    }
    return source.slice(start, i);
  }

  /** Lewati kode (di dalam `${}`) sampai kurung tutup `until` yang seimbang. */
  function skipCode(until: string): void {
    let depth = 0;
    while (i < n) {
      const ch = source[i];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        if (depth === 0 && until === '}') {
          i += 1;
          return;
        }
        depth -= 1;
      } else if (ch === '`') {
        i += 1;
        readTemplate();
        continue;
      } else if (ch === "'" || ch === '"') {
        i += 1;
        readQuoted(ch);
        continue;
      } else if (ch === '/' && source[i + 1] === '/') {
        while (i < n && source[i] !== '\n') i += 1;
        continue;
      } else if (ch === '/' && source[i + 1] === '*') {
        const end = source.indexOf('*/', i + 2);
        const stop = end === -1 ? n : end + 2;
        for (let k = i; k < stop; k += 1) bump(source[k]);
        i = stop;
        continue;
      } else if (ch === '/' && opensRegex(i)) {
        // Literal regex di dalam `${}` (mis. `x.replace(/'/g, "''")`): kutip/kurung di dalamnya bukan kode.
        skipRegex();
        continue;
      }
      bump(ch);
      i += 1;
    }
  }

  /** Lewati literal regex yang `/` pembukanya ada di posisi `i`, termasuk bendera di belakangnya. */
  function skipRegex(): void {
    i += 1;
    let inClass = false;
    while (i < n && source[i] !== '\n') {
      const c = source[i];
      if (c === '\\') i += 2;
      else if (c === '[') {
        inClass = true;
        i += 1;
      } else if (c === ']') {
        inClass = false;
        i += 1;
      } else if (c === '/' && !inClass) {
        i += 1;
        break;
      } else i += 1;
    }
  }

  /** Apakah `/` pada posisi `at` membuka literal regex (heuristik dari token sebelumnya). */
  function opensRegex(at: number): boolean {
    let k = at - 1;
    while (k >= 0 && (source[k] === ' ' || source[k] === '\t')) k -= 1;
    if (k < 0) return true;
    return (
      '(,=:[!&|?{};+-*%<>~^'.includes(source[k] as string) ||
      source.slice(k - 5, k + 1) === 'return'
    );
  }

  while (i < n) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      while (i < n && source[i] !== '\n') i += 1;
    } else if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      for (let k = i; k < stop; k += 1) bump(source[k]);
      i = stop;
    } else if (ch === '/' && opensRegex(i)) {
      skipRegex();
    } else if (ch === '`' || ch === "'" || ch === '"') {
      const startLine = line;
      i += 1;
      const start = i;
      const text = ch === '`' ? readTemplate() : readQuoted(ch);
      out.push({ text, line: startLine, start });
    } else {
      bump(ch);
      i += 1;
    }
  }
  return out;
}

const ALIAS_STOP = new Set([
  'where',
  'join',
  'left',
  'right',
  'inner',
  'outer',
  'cross',
  'natural',
  'on',
  'set',
  'group',
  'order',
  'limit',
  'using',
  'for',
  'union',
  'values',
  'having',
  'select',
  'and',
  'or',
  'when',
  'then',
  'else',
  'end',
  'into',
  'as',
  'force',
  'use',
  'ignore',
  'lock',
  'straight_join',
]);

const KNOWN_TABLES = new Set<string>([...SOFT_DELETE_TABLES, ...Object.keys(CHILD_PARENTS)]);
const TABLE_ALTERNATION = [...KNOWN_TABLES].sort((a, b) => b.length - a.length).join('|');

export type JoinKind = 'from' | 'join' | 'left' | 'fragment';

interface RawRef {
  table: string;
  alias: string;
  index: number;
  joinKind: JoinKind;
}

/** Rentang `[mulai, akhir)` isi tanda kurung milik `EXISTS (`/`NOT EXISTS (` (di luar cakupan pemindai). */
function existsRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (const m of text.matchAll(/\bEXISTS\s*\(/gi)) {
    let depth = 1;
    let k = m.index + m[0].length;
    const start = k;
    while (k < text.length && depth > 0) {
      if (text[k] === '(') depth += 1;
      else if (text[k] === ')') depth -= 1;
      k += 1;
    }
    ranges.push([start, k]);
  }
  return ranges;
}

function findRefs(text: string): RawRef[] {
  const refs: RawRef[] = [];
  const aliasOf = (rest: string, table: string): string => {
    const a = /^\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*)/i.exec(rest);
    const word = a?.[1];
    return word && !ALIAS_STOP.has(word.toLowerCase()) ? word : table;
  };
  const re = new RegExp(`\\b(FROM|JOIN)\\s+\`?(${TABLE_ALTERNATION})\`?(?![A-Za-z0-9_])`, 'gi');
  for (const m of text.matchAll(re)) {
    // `DELETE FROM x` adalah tulis, bukan baca.
    if (m[1]?.toUpperCase() === 'FROM' && /\bDELETE\s+$/i.test(text.slice(0, m.index))) continue;
    const table = (m[2] as string).toLowerCase();
    const isFrom = m[1]?.toUpperCase() === 'FROM';
    refs.push({
      table,
      alias: aliasOf(text.slice(m.index + m[0].length), table),
      index: m.index,
      joinKind: isFrom
        ? 'from'
        : /\b(?:LEFT|RIGHT)\s+(?:OUTER\s+)?$/i.test(text.slice(0, m.index))
          ? 'left'
          : 'join',
    });
  }
  // Fragmen FROM tersusun: literal diawali nama tabel diikuti alias dan/atau JOIN (mis. 'handovers h LEFT JOIN ...').
  const lead = new RegExp(
    `^\\s*(${TABLE_ALTERNATION})(?=\\s+(?:(?:AS\\s+)?[A-Za-z_][A-Za-z0-9_]*\\s+)?(?:LEFT|RIGHT|INNER|CROSS|JOIN|ON)\\b|\\s+(?:AS\\s+)?[A-Za-z_][A-Za-z0-9_]*\\s*$)`,
    'i',
  ).exec(text);
  if (lead) {
    const table = (lead[1] as string).toLowerCase();
    const start = lead[0].length;
    refs.push({
      table,
      alias: aliasOf(text.slice(start), table),
      index: lead[0].indexOf(lead[1] as string),
      joinKind: 'fragment',
    });
  }
  return refs.sort((a, b) => a.index - b.index);
}

/**
 * Alias/tabel yang `deleted_at`-nya DIBANDINGKAN (`x.deleted_at = ''`, `<>`, `!=`) atau disaring lewat
 * `${liveWhere('x')}`/`${deletedWhere('x')}`, plus penanda penyaring tak-berkualifikasi. Sekadar menyebut kolom
 * (`SELECT i.deleted_at`, `ORDER BY ...`) bukan penyaring (M3).
 */
function filterQualifiers(text: string): { qualified: Set<string>; bare: boolean } {
  const qualified = new Set<string>();
  let bare = false;
  for (const m of text.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\.deleted_at\s*(?:=|<>|!=)/g)) {
    qualified.add(m[1] as string);
  }
  for (const m of text.matchAll(
    /\$\{\s*(?:liveWhere|deletedWhere)\(\s*(?:(['"`])([A-Za-z_][A-Za-z0-9_]*)\1)?\s*\)/g,
  )) {
    if (m[2]) qualified.add(m[2]);
    else bare = true;
  }
  if (/(?<![.\w])deleted_at\s*(?:=|<>|!=)/.test(text)) bare = true;
  return { qualified, bare };
}

/** Konteks pemindaian lintas berkas: konstanta literal tingkat-modul per berkas dan konstanta yang diekspor. */
export interface ScanContext {
  /** Konstanta tingkat-modul tiap sumber (kunci = teks sumber), hanya nama yang tak ambigu dalam berkasnya. */
  own: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Konstanta `export const` (nama -> teks) yang tak ambigu antar berkas: satu-satunya yang dapat diimpor. */
  exported: ReadonlyMap<string, string>;
  /** Nama konstanta yang dirujuk lewat `${NAME}` di suatu literal (dinilai di tempat pemakainya, bukan sendiri). */
  referenced: ReadonlySet<string>;
  /** Nama konstanta yang JUGA dipakai langsung (mis. `db.prepare(NAME)`): literal deklarasinya tetap dinilai (N2). */
  direct: ReadonlySet<string>;
}

/** Hanya deklarasi tingkat-modul (tanpa indentasi): `const` lokal fungsi tak ikut (N3). */
const CONST_DECL = /^(export\s+)?const\s+([A-Za-z_$][\w$]*)(?:\s*:[^=\n]+)?\s*=\s*(?=['"`])/gm;

interface TopConst {
  name: string;
  text: string;
  exported: boolean;
  /** Offset karakter pertama isi literal. */
  start: number;
}

function topLevelConstants(source: string): TopConst[] {
  const literals = new Map(extractLiterals(source).map((literal) => [literal.start, literal.text]));
  const found: TopConst[] = [];
  for (const m of source.matchAll(CONST_DECL)) {
    const start = m.index + m[0].length + 1;
    const text = literals.get(start);
    if (text !== undefined)
      found.push({ name: m[2] as string, text, exported: m[1] !== undefined, start });
  }
  return found;
}

/** Konstanta tingkat-modul sebuah sumber; nama ganda dalam satu berkas dianggap ambigu dan dibuang. */
function constantsOf(source: string): Map<string, string> {
  const seen = new Map<string, string | null>();
  for (const { name, text } of topLevelConstants(source))
    seen.set(name, seen.has(name) ? null : text);
  const out = new Map<string, string>();
  for (const [name, text] of seen) if (text !== null) out.set(name, text);
  return out;
}

/** Nama lokal -> nama yang diimpor, dari pernyataan `import { A, B as C } from '...'`. */
function importedNames(source: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of source.matchAll(/^import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"][^'"]+['"]/gm)) {
    for (const part of (m[1] as string).split(',')) {
      const bits = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/);
      const imported = bits[0]?.trim();
      const local = (bits[1] ?? bits[0])?.trim();
      if (imported && local) out.set(local, imported);
    }
  }
  return out;
}

const escapeRegExp = (text: string) => text.replace(/[$\\^.*+?()[\]{}|]/g, '\\$&');

/**
 * Membangun konteks dari seluruh sumber yang dipindai. `${NAME}` hanya diperluas dengan konstanta berkas itu sendiri
 * atau yang benar-benar diimpor (pernyataan `import { NAME }` dan ada `export const NAME` yang tak ambigu); nama
 * lokal, nama ganda, atau nama dari berkas yang tak diimpor tidak diperluas (N3).
 */
export function buildScanContext(sources: readonly string[]): ScanContext {
  const own = new Map<string, Map<string, string>>();
  const exported = new Map<string, string>();
  const ambiguous = new Set<string>();
  const referenced = new Set<string>();
  const declared = new Map<string, number>();
  for (const source of sources) {
    own.set(source, constantsOf(source));
    for (const { name, text, exported: isExported } of topLevelConstants(source)) {
      declared.set(name, (declared.get(name) ?? 0) + 1);
      if (!isExported) continue;
      const prior = exported.get(name);
      if (prior !== undefined && prior !== text) ambiguous.add(name);
      exported.set(name, text);
    }
    for (const literal of extractLiterals(source)) {
      for (const m of literal.text.matchAll(/\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g)) {
        referenced.add(m[1] as string);
      }
    }
  }
  for (const name of ambiguous) exported.delete(name);
  // Pemakaian langsung: kemunculan pengenal di luar `${}`, pernyataan import, dan deklarasinya (N2).
  const uses = new Map<string, number>();
  for (const source of sources) {
    // Komentar (baris penuh dan blok) dan pernyataan import bukan pemakaian.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/^import\s[^;]*;/gm, '');
    for (const name of referenced) {
      if (!declared.has(name)) continue;
      const id = escapeRegExp(name);
      const total = code.match(new RegExp(`(?<![\\w$.])${id}(?![\\w$])`, 'g'));
      const interp = code.match(new RegExp(`\\$\\{\\s*${id}\\s*\\}`, 'g'));
      uses.set(name, (uses.get(name) ?? 0) + (total?.length ?? 0) - (interp?.length ?? 0));
    }
  }
  const direct = new Set<string>();
  for (const name of referenced) {
    if ((uses.get(name) ?? 0) - (declared.get(name) ?? 0) > 0) direct.add(name);
  }
  return { own, exported, referenced, direct };
}

/** Konstanta yang boleh diperluas di `source`: miliknya sendiri, lalu yang diimpor. */
function availableConstants(source: string, ctx: ScanContext): Map<string, string> {
  const available = new Map(ctx.own.get(source) ?? constantsOf(source));
  for (const [local, imported] of importedNames(source)) {
    const text = ctx.exported.get(imported);
    if (text !== undefined && !available.has(local)) available.set(local, text);
  }
  return available;
}

/** Mengganti `${NAME}` dengan teks konstanta (bersarang sampai 4 tingkat); interpolasi lain dibiarkan. */
function expand(text: string, constants: ReadonlyMap<string, string>): string {
  let out = text;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = out.replace(
      /\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g,
      (whole, name: string) => constants.get(name) ?? whole,
    );
    if (next === out) break;
    out = next;
  }
  return out;
}

/** Sidik FNV-1a 32-bit (8 heksa) atas teks dengan spasi dinormalkan. */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (const ch of text.replace(/\s+/g, ' ').trim()) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

const DYNAMIC = '*dinamis';

/** Posisi `FROM|JOIN ${...}` yang tak dapat diperluas: nama tabel tak diketahui, wajib dicatat di PENDING/EXEMPT. */
function dynamicRefs(text: string): RawRef[] {
  const refs: RawRef[] = [];
  for (const m of text.matchAll(/\b(FROM|JOIN)\s+\$\{/gi)) {
    if (m[1]?.toUpperCase() === 'FROM' && /\bDELETE\s+$/i.test(text.slice(0, m.index))) continue;
    refs.push({
      table: DYNAMIC,
      alias: DYNAMIC,
      index: m.index,
      joinKind: m[1]?.toUpperCase() === 'FROM' ? 'from' : 'join',
    });
  }
  return refs;
}

export type RefReason =
  | 'filtered'
  | 'unfiltered'
  | 'dynamic'
  | 'child-no-parent'
  | 'child-parent-unfiltered';

export interface ParentStatus {
  table: string;
  /** Induk ikut di-JOIN di literal yang sama. */
  present: boolean;
  /** Induk itu tersaring. */
  filtered: boolean;
}

/** Rujukan tabel beserta fakta penilaiannya (dipakai `qc guard:soft-delete --explain`). */
export interface RefDetail extends TableRef {
  /** Mengapa rujukan ini `ok` atau tidak. */
  reason: RefReason;
  /** Cara rujukan dibuka: `FROM`, `JOIN`, `LEFT/RIGHT JOIN`, atau fragmen FROM tersusun. */
  joinKind: JoinKind;
  /** Hanya untuk tabel anak: status tiap induknya. */
  parents: ParentStatus[];
}

/** Satu literal yang memuat minimal satu rujukan tabel. */
export interface LiteralDetail {
  /** Isi literal MENTAH (sebelum fragmen diperluas). */
  raw: string;
  /** Isi literal setelah `${KONSTANTA}` diperluas. */
  expanded: string;
  /** Nomor baris (1-based) awal literal. */
  line: number;
  /** Alias/tabel yang `deleted_at`-nya dibandingkan atau disaring lewat `liveWhere`/`deletedWhere`. */
  qualified: string[];
  /** Ada penyaring tak-berkualifikasi (`deleted_at = ''` atau `${liveWhere()}`). */
  bare: boolean;
  refs: RefDetail[];
}

/**
 * Pindai satu berkas sumber per literal; kembalikan rujukan tabel beserta penilaian dan faktanya. Interpolasi `${NAME}`
 * ke konstanta literal (fragmen FROM tersusun seperti `HANDOVER_FROM`) diperluas lebih dulu, sehingga SETIAP kueri
 * pemakainya dinilai dan fragmennya sendiri tidak dihitung. Rujukan dinamis yang tak dapat diperluas dilaporkan (tak
 * pernah `ok`).
 */
export function scanDetails(source: string, context?: ScanContext): LiteralDetail[] {
  const ctx = context ?? buildScanContext([source]);
  const fragmentStarts = new Set<number>();
  for (const { name, start } of topLevelConstants(source)) {
    if (ctx.referenced.has(name) && !ctx.direct.has(name)) fragmentStarts.add(start);
  }
  const constants = availableConstants(source, ctx);
  const counters = new Map<string, number>();
  const result: LiteralDetail[] = [];
  for (const literal of extractLiterals(source)) {
    if (fragmentStarts.has(literal.start)) continue;
    const text = expand(literal.text, constants);
    // Literal tulis (UPDATE/DELETE) di luar cakupan: dijaga tes perilaku tiap modul.
    if (/^\s*(UPDATE|DELETE)\b/i.test(text)) continue;
    const skip = existsRanges(text);
    const refs = [...findRefs(text), ...dynamicRefs(text)]
      .filter((ref) => !skip.some(([from, to]) => ref.index >= from && ref.index < to))
      .sort((a, b) => a.index - b.index);
    if (refs.length === 0) continue;
    const print = fingerprint(literal.text);
    const { qualified, bare } = filterQualifiers(text);
    const lineAt = (index: number) =>
      literal.line + (text.slice(0, index).match(/\n/g)?.length ?? 0);
    const tableFiltered = (ref: RawRef): boolean =>
      ref.table !== DYNAMIC &&
      (qualified.has(ref.alias) || qualified.has(ref.table) || (bare && refs.length === 1));
    const plain = refs.filter((ref) => !(ref.table in CHILD_PARENTS) && ref.table !== DYNAMIC);
    const filteredTables = new Set(plain.filter(tableFiltered).map((ref) => ref.table));
    const presentTables = new Set(plain.map((ref) => ref.table));
    const details: RefDetail[] = [];
    for (const ref of refs) {
      const n = (counters.get(ref.table) ?? 0) + 1;
      counters.set(ref.table, n);
      const parents = CHILD_PARENTS[ref.table];
      let ok: boolean;
      let reason: RefReason;
      let parentStatus: ParentStatus[] = [];
      if (parents) {
        // Setiap induk yang ikut di-JOIN harus tersaring, dan minimal satu induk harus ada (M4).
        const present = parents.filter((parent) => presentTables.has(parent));
        ok = present.length > 0 && present.every((parent) => filteredTables.has(parent));
        reason = ok
          ? 'filtered'
          : present.length === 0
            ? 'child-no-parent'
            : 'child-parent-unfiltered';
        parentStatus = parents.map((parent) => ({
          table: parent,
          present: presentTables.has(parent),
          filtered: filteredTables.has(parent),
        }));
      } else {
        ok = tableFiltered(ref);
        reason = ref.table === DYNAMIC ? 'dynamic' : ok ? 'filtered' : 'unfiltered';
      }
      details.push({
        table: ref.table,
        alias: ref.alias,
        line: lineAt(ref.index),
        n,
        key: `${ref.table}@${n}#${print}`,
        ok,
        reason,
        joinKind: ref.joinKind,
        parents: parentStatus,
      });
    }
    result.push({
      raw: literal.text,
      expanded: text,
      line: literal.line,
      qualified: [...qualified],
      bare,
      refs: details,
    });
  }
  return result;
}

/**
 * Pindai satu berkas sumber; kembalikan semua rujukan tabel beserta penilaiannya (lihat `scanDetails` untuk fakta
 * lengkapnya).
 */
export function scanSource(source: string, context?: ScanContext): TableRef[] {
  return scanDetails(source, context).flatMap((literal) =>
    literal.refs.map(({ table, alias, line, n, key, ok }) => ({ table, alias, line, n, key, ok })),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Analisis daftar pengecualian (`SOFT_DELETE_PENDING`/`SOFT_DELETE_EXEMPT`) terhadap hasil pemindaian. Dipakai tes
// penjaga dan perintah `qc guard:soft-delete`, supaya keduanya selalu sepakat.
// ---------------------------------------------------------------------------------------------------------------

export interface RegistryData {
  /** Berkas -> kunci pemindai `tabel@n#sidik`. */
  pending: Readonly<Record<string, readonly string[]>>;
  /** `"<berkas>#<kunci pemindai>"` -> alasan. */
  exempt: Readonly<Record<string, string>>;
}

export interface KeyParts {
  table: string;
  n: number;
  print: string;
}

const KEY_PATTERN = /^(.+)@(\d+)#([0-9a-f]{8})$/;

/** Memecah kunci pemindai `tabel@n#sidik`; `null` bila bentuknya salah. */
export function parseRefKey(key: string): KeyParts | null {
  const match = KEY_PATTERN.exec(key);
  if (!match) return null;
  return { table: match[1] as string, n: Number(match[2]), print: match[3] as string };
}

export interface Violation {
  file: string;
  ref: TableRef;
}

/**
 * Jenis entri basi:
 * - `shifted`: ada rujukan tak terdaftar dengan tabel dan sidik SAMA tetapi nomor berbeda (sisipan/penghapusan di atasnya);
 * - `edited`: ada rujukan tak terdaftar ke tabel yang sama di berkas yang sama dengan sidik berbeda (isi kueri berubah);
 * - `ambiguous`: sidik sama tetapi jumlah entri basi dan rujukan baru tidak sama, jadi pasangannya tak dapat ditentukan;
 * - `moved`: berkas hilang, tetapi kueri dengan sidik sama ada di berkas lain;
 * - `now-filtered`: kueri itu kini tersaring;
 * - `gone`: kueri itu sudah tidak ada;
 * - `file-missing`: berkasnya tidak ada lagi.
 */
export type StaleKind =
  | 'shifted'
  | 'edited'
  | 'ambiguous'
  | 'moved'
  | 'now-filtered'
  | 'gone'
  | 'file-missing';

export interface StaleEntry {
  source: 'pending' | 'exempt';
  file: string;
  /** Kunci pemindai `tabel@n#sidik`. */
  key: string;
  kind: StaleKind;
  /** Hanya `shifted`: kunci pemindai baru (sidik sama, nomor berubah). */
  to?: string;
  /**
   * `edited`/`ambiguous`: kunci pemindai rujukan tak terdaftar yang mungkin penggantinya; `moved`: `"<berkas>#<kunci>"`
   * di berkas lain.
   */
  candidates: string[];
  /** Aman dibuang tanpa kehilangan keputusan apa pun: kueri sudah tersaring atau sudah hilang. */
  safeToPrune: boolean;
}

export interface RegistryAnalysis {
  /** Rujukan tak tersaring yang belum terdaftar. */
  violations: Violation[];
  /** Entri yang tak lagi cocok dengan rujukan tak tersaring mana pun. */
  stale: StaleEntry[];
  /** Kerusakan daftar itu sendiri (kunci ganda, alasan kosong, entri di PENDING dan EXEMPT sekaligus, dst.). */
  problems: string[];
}

const groupId = (file: string, table: string, print: string) =>
  `${file}\u0000${table}\u0000${print}`;
const byN = (a: { n: number }, b: { n: number }) => a.n - b.n;

/** Menilai hasil pemindaian terhadap daftar pengecualian. Murni; tidak menyentuh berkas. */
export function analyzeRegistry(
  scanned: ReadonlyMap<string, readonly TableRef[]>,
  registry: RegistryData,
): RegistryAnalysis {
  const problems: string[] = [];
  const exemptByFile = new Map<string, string[]>();
  for (const [full, reason] of Object.entries(registry.exempt)) {
    const split = full.indexOf('#');
    const file = split === -1 ? full : full.slice(0, split);
    const key = split === -1 ? '' : full.slice(split + 1);
    exemptByFile.set(file, [...(exemptByFile.get(file) ?? []), key]);
    if (reason.trim() === '') problems.push(`EXEMPT ${full}: alasan kosong`);
  }

  for (const [file, keys] of Object.entries(registry.pending)) {
    if (keys.length === 0) problems.push(`PENDING ${file}: tanpa entri (hapus kuncinya)`);
    if (new Set(keys).size !== keys.length) problems.push(`PENDING ${file}: ada kunci ganda`);
    for (const key of new Set(keys)) {
      if (registry.exempt[`${file}#${key}`] !== undefined) {
        problems.push(`${file}#${key}: tercatat di PENDING sekaligus EXEMPT`);
      }
    }
  }

  const violations: Violation[] = [];
  const validKeys = new Map<string, Set<string>>();
  for (const [file, refs] of scanned) {
    const allowed = new Set([...(registry.pending[file] ?? []), ...(exemptByFile.get(file) ?? [])]);
    const bad = refs.filter((ref) => !ref.ok);
    validKeys.set(file, new Set(bad.map((ref) => ref.key)));
    for (const ref of bad) if (!allowed.has(ref.key)) violations.push({ file, ref });
  }

  // Entri yang tak cocok dengan rujukan tak tersaring mana pun.
  const raw: Array<{ source: 'pending' | 'exempt'; file: string; key: string }> = [];
  for (const [file, keys] of Object.entries(registry.pending)) {
    for (const key of keys) {
      if (!validKeys.get(file)?.has(key)) raw.push({ source: 'pending', file, key });
    }
  }
  for (const full of Object.keys(registry.exempt)) {
    const split = full.indexOf('#');
    const file = split === -1 ? full : full.slice(0, split);
    const key = split === -1 ? '' : full.slice(split + 1);
    if (!validKeys.get(file)?.has(key)) raw.push({ source: 'exempt', file, key });
  }

  type RawEntry = (typeof raw)[number];
  const violationGroups = new Map<string, Array<{ violation: Violation; n: number }>>();
  for (const violation of violations) {
    const parts = parseRefKey(violation.ref.key);
    if (!parts) continue;
    const id = groupId(violation.file, parts.table, parts.print);
    violationGroups.set(id, [...(violationGroups.get(id) ?? []), { violation, n: parts.n }]);
  }
  for (const list of violationGroups.values()) list.sort(byN);

  const staleGroups = new Map<string, Array<{ entry: RawEntry; n: number }>>();
  for (const entry of raw) {
    const parts = parseRefKey(entry.key);
    if (!parts || !scanned.has(entry.file)) continue;
    const id = groupId(entry.file, parts.table, parts.print);
    staleGroups.set(id, [...(staleGroups.get(id) ?? []), { entry, n: parts.n }]);
  }

  const consumed = new Set<Violation>();
  const verdicts = new Map<RawEntry, Pick<StaleEntry, 'kind' | 'to' | 'candidates'>>();
  for (const [id, entries] of staleGroups) {
    entries.sort(byN);
    const candidates = violationGroups.get(id) ?? [];
    if (candidates.length === 0) continue;
    if (candidates.length === entries.length) {
      entries.forEach(({ entry }, i) => {
        const target = (candidates[i] as { violation: Violation }).violation;
        consumed.add(target);
        verdicts.set(entry, { kind: 'shifted', to: target.ref.key, candidates: [] });
      });
    } else {
      for (const { entry } of entries) {
        verdicts.set(entry, {
          kind: 'ambiguous',
          candidates: candidates.map((candidate) => candidate.violation.ref.key),
        });
      }
    }
  }

  const stale: StaleEntry[] = raw.map((entry): StaleEntry => {
    const decided = verdicts.get(entry);
    const finish = (
      kind: StaleKind,
      extra: Partial<Pick<StaleEntry, 'to' | 'candidates'>> = {},
    ): StaleEntry => ({
      source: entry.source,
      file: entry.file,
      key: entry.key,
      kind,
      candidates: [],
      ...extra,
      safeToPrune: kind === 'now-filtered' || kind === 'gone' || kind === 'file-missing',
    });
    if (decided) return finish(decided.kind, decided);
    const parts = parseRefKey(entry.key);
    if (!scanned.has(entry.file)) {
      if (parts) {
        const elsewhere: string[] = [];
        for (const [id, list] of violationGroups) {
          const [file, table, print] = id.split('\u0000');
          if (table === parts.table && print === parts.print && file !== entry.file) {
            for (const item of list) elsewhere.push(`${file}#${item.violation.ref.key}`);
          }
        }
        if (elsewhere.length > 0) return finish('moved', { candidates: elsewhere });
      }
      return finish('file-missing');
    }
    if (!parts) return finish('gone');
    const sameQuery = (scanned.get(entry.file) ?? []).some(
      (ref) =>
        ref.ok &&
        parseRefKey(ref.key)?.table === parts.table &&
        ref.key.endsWith(`#${parts.print}`),
    );
    if (sameQuery) return finish('now-filtered');
    const nearby = violations
      .filter(
        (violation) =>
          violation.file === entry.file &&
          !consumed.has(violation) &&
          parseRefKey(violation.ref.key)?.table === parts.table,
      )
      .map((violation) => violation.ref.key);
    if (nearby.length > 0) return finish('edited', { candidates: nearby });
    return finish('gone');
  });

  return { violations, stale, problems };
}
