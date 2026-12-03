// Konfigurasi koneksi MariaDB dari variabel lingkungan, dalam DUA bentuk yang saling menggantikan:
//   - bentuk TERPISAH (gaya Laravel, dipakai pengembangan): DB_HOST, DB_PORT, DB_DATABASE, DB_USERNAME, DB_PASSWORD;
//     untuk tes QC_TEST_DB_HOST, QC_TEST_DB_PORT, QC_TEST_DB_USERNAME, QC_TEST_DB_PASSWORD (tanpa nama basis data:
//     harness tes membuat skema `qc_test_*` sendiri);
//   - bentuk URL (dipakai produksi, compose, dan CI): DATABASE_URL / QC_TEST_DB_URL.
// Kedua bentuk selalu berakhir sebagai string `mysql://...` yang dikonsumsi `createDb` (`core/db.ts`) dan
// `parseMysqlUrl` (`modules/backup/dump.ts`), jadi kode lain tidak perlu tahu bentuk mana yang dipakai.
//
// Berkas ini SENGAJA hanya memakai API standar JavaScript (tanpa alias `@server/*`, tanpa `mysql2`) agar aman diimpor
// secara relatif dari `scripts/` dan dari harness tes. Galat hanya memuat NAMA variabel, tidak pernah nilainya.

/** Peta variabel lingkungan (mis. `process.env` atau hasil `parseDotEnv`). */
export type DbEnv = Record<string, string | undefined>;

export type DbConfigErrorKind = 'mixed' | 'partial' | 'invalid' | 'expansion' | 'multiline';

/** Konfigurasi DB tidak sah. `variables` = NAMA variabel terkait (tidak pernah nilainya). */
export class DbConfigError extends Error {
  readonly kind: DbConfigErrorKind;
  readonly variables: string[];

  constructor(kind: DbConfigErrorKind, variables: string[], message: string) {
    super(message);
    this.name = 'DbConfigError';
    this.kind = kind;
    this.variables = variables;
  }
}

/** Nama variabel untuk satu keluarga konfigurasi (aplikasi atau tes). `database` tidak ada pada keluarga tes. */
export interface DbVarNames {
  url: string;
  host: string;
  port: string;
  username: string;
  password: string;
  database?: string;
}

export const APP_DB_VARS: DbVarNames = {
  url: 'DATABASE_URL',
  host: 'DB_HOST',
  port: 'DB_PORT',
  database: 'DB_DATABASE',
  username: 'DB_USERNAME',
  password: 'DB_PASSWORD',
};

export const TEST_DB_VARS: DbVarNames = {
  url: 'QC_TEST_DB_URL',
  host: 'QC_TEST_DB_HOST',
  port: 'QC_TEST_DB_PORT',
  username: 'QC_TEST_DB_USERNAME',
  password: 'QC_TEST_DB_PASSWORD',
};

/** Semua nama variabel dalam satu keluarga (URL + bagian terpisah), untuk memeriksa apakah ada yang terisi. */
export function dbVarNameList(vars: DbVarNames): string[] {
  return [
    vars.url,
    vars.host,
    vars.port,
    ...(vars.database ? [vars.database] : []),
    vars.username,
    vars.password,
  ];
}

/** Label untuk pesan "variabel wajib belum diisi", mis. `DATABASE_URL (atau DB_HOST, DB_DATABASE, DB_USERNAME, DB_PASSWORD)`. */
export function dbMissingLabel(vars: DbVarNames): string {
  const parts = [
    vars.host,
    ...(vars.database ? [vars.database] : []),
    vars.username,
    vars.password,
  ];
  return `${vars.url} (atau ${parts.join(', ')})`;
}

export interface DbParts {
  host: string;
  port?: number | string;
  username: string;
  password?: string;
  database?: string;
}

const PORT_DEFAULT = 3306;
const HOSTNAME_PATTERN = /^[A-Za-z0-9._-]+$/;
const IPV6_PATTERN = /^[0-9A-Fa-f:.]+$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: nama database tak boleh memuat karakter kontrol
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Label yang dipakai pesan galat untuk tiap bagian (nama variabel, atau nama bagian bila dipanggil langsung). */
interface Labels {
  host: string;
  port: string;
  username: string;
  password: string;
  database: string;
}

const PART_LABELS: Labels = {
  host: 'host',
  port: 'port',
  username: 'username',
  password: 'password',
  database: 'database',
};

function invalid(label: string, message: string): DbConfigError {
  return new DbConfigError('invalid', [label], message);
}

/** Host sah untuk URL: nama host/IPv4, atau literal IPv6 (boleh bertanda kurung; hasil selalu bertanda kurung). */
function validHost(raw: string, label: string): string {
  const inner = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  if (inner.includes(':')) {
    if (!IPV6_PATTERN.test(inner) || inner.split(':').length < 3) {
      throw invalid(label, `${label} bukan alamat IPv6 yang sah`);
    }
    return `[${inner}]`;
  }
  if (!HOSTNAME_PATTERN.test(raw)) {
    throw invalid(label, `${label} hanya boleh berisi huruf, angka, titik, garis bawah, dan strip`);
  }
  return raw;
}

function validPort(raw: number | string | undefined, label: string): number {
  if (raw === undefined || raw === '') return PORT_DEFAULT;
  const text = typeof raw === 'number' ? String(raw) : raw;
  const port = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw invalid(label, `${label} harus bilangan bulat 1-65535`);
  }
  return port;
}

function encode(value: string, label: string): string {
  try {
    return encodeURIComponent(value);
  } catch {
    // Surrogat tunggal (UTF-16 rusak) membuat encodeURIComponent melempar URIError tanpa nama variabel.
    throw invalid(label, `${label} berisi karakter yang tidak dapat dikodekan`);
  }
}

/** Menyusun URL dari bagian yang SUDAH dipangkas; memvalidasi semuanya. Dipakai `buildMysqlUrl` dan resolver. */
function compose(parts: DbParts, labels: Labels): string {
  const host = validHost(parts.host, labels.host);
  const port = validPort(parts.port, labels.port);
  if (parts.username === '')
    throw invalid(labels.username, `${labels.username} tidak boleh kosong`);
  const database = parts.database ?? '';
  if (CONTROL_CHARS.test(database)) {
    throw invalid(labels.database, `${labels.database} tidak boleh memuat karakter kontrol`);
  }
  const user = encode(parts.username, labels.username);
  const password = parts.password ? `:${encode(parts.password, labels.password)}` : '';
  return `mysql://${user}${password}@${host}:${port}/${encode(database, labels.database)}`;
}

/**
 * Menyusun URL `mysql://` dari bagian terpisah. Pengguna dan kata sandi di-`encodeURIComponent`; tanpa `database`
 * URL berakhiran `/` (tanpa basis data terpilih). Port bawaan 3306, kata sandi boleh kosong. Melempar `DbConfigError`
 * (`invalid`) bila ada bagian yang tak sah.
 */
export function buildMysqlUrl(parts: DbParts): string {
  return compose(parts, PART_LABELS);
}

function isMysqlUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'mysql:';
  } catch {
    return false;
  }
}

/**
 * Inti resolver. Nilai host/port/username/database DIPANGKAS (spasi tepi di berkas `.env` tak disengaja); kata sandi TIDAK
 * dipangkas (spasi tepi dapat sengaja) dan "terisi" berarti tidak kosong. Hasil `undefined` = tidak ada satu pun variabel
 * keluarga ini yang terisi (pemanggil memutuskan apakah itu galat).
 */
function resolveFromVars(env: DbEnv, vars: DbVarNames, withDatabase: boolean): string | undefined {
  const trimmed = (name: string): string => env[name]?.trim() ?? '';
  const url = trimmed(vars.url);
  const host = trimmed(vars.host);
  const port = trimmed(vars.port);
  const username = trimmed(vars.username);
  const password = env[vars.password] ?? '';
  const database = withDatabase && vars.database ? trimmed(vars.database) : '';

  const filled = [
    host !== '' ? vars.host : '',
    port !== '' ? vars.port : '',
    database !== '' && vars.database ? vars.database : '',
    username !== '' ? vars.username : '',
    password !== '' ? vars.password : '',
  ].filter((name) => name !== '');

  if (url !== '' && filled.length > 0) {
    throw new DbConfigError(
      'mixed',
      [vars.url, ...filled],
      `${vars.url} tidak boleh diisi bersama ${filled.join(', ')}; pilih salah satu bentuk`,
    );
  }
  if (url !== '') {
    if (!isMysqlUrl(url)) {
      throw invalid(
        vars.url,
        `${vars.url} harus berbentuk mysql://pengguna:kata-sandi@host:port/${withDatabase ? 'skema' : ''}`,
      );
    }
    return url;
  }
  if (filled.length === 0) return undefined;

  const required = [
    [vars.host, host],
    ...(withDatabase && vars.database ? [[vars.database, database]] : []),
    [vars.username, username],
  ] as Array<[string, string]>;
  const lacking = required.filter(([, value]) => value === '').map(([name]) => name);
  if (lacking.length > 0) {
    throw new DbConfigError(
      'partial',
      lacking,
      `Konfigurasi DB terpisah belum lengkap: ${lacking.join(', ')} belum diisi`,
    );
  }
  const labels: Labels = {
    host: vars.host,
    port: vars.port,
    username: vars.username,
    password: vars.password,
    database: vars.database ?? 'database',
  };
  return compose({ host, port, username, password, ...(withDatabase ? { database } : {}) }, labels);
}

/**
 * Koneksi aplikasi: `DATABASE_URL` (dipakai apa adanya) ATAU bentuk terpisah `DB_HOST`, `DB_PORT` (bawaan 3306),
 * `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` (boleh kosong). Mengembalikan URL `mysql://`, atau `undefined` bila tak satu
 * pun diisi. Melempar `DbConfigError` bila kedua bentuk diisi bersamaan, bentuk terpisah tak lengkap, atau ada nilai tak sah.
 */
export function resolveDatabaseUrl(env: DbEnv): string | undefined {
  return resolveFromVars(env, APP_DB_VARS, true);
}

/**
 * Koneksi tes: `QC_TEST_DB_URL` ATAU `QC_TEST_DB_HOST`, `QC_TEST_DB_PORT` (bawaan 3306), `QC_TEST_DB_USERNAME`,
 * `QC_TEST_DB_PASSWORD`. Hasil selalu tanpa nama basis data (berakhiran `/`): harness membuat skema `qc_test_*`.
 */
export function resolveTestDatabaseUrl(env: DbEnv): string | undefined {
  return resolveFromVars(env, TEST_DB_VARS, false);
}

/**
 * Mengurai isi berkas `.env` sederhana (`KEY=value`, `export KEY=value`, komentar `#`, kutip tunggal/ganda/backtick) dengan
 * aturan pemuat `.env` Bun 1.4.2 yang dipakai server (diuji terhadap Bun sungguhan di scripts/cli/env-init.test.ts):
 *   - tanpa kutip: `#` memulai komentar, spasi tepi dibuang;
 *   - dalam kutip: `#` dan spasi apa adanya; `\` diikuti karakter apa pun tidak menutup kutip. Hanya kutip ganda yang
 *     menerjemahkan `\n` dan `\r`; urutan `\` lain (termasuk `\\` dan `\"`) tetap utuh;
 *   - `\$` menjadi `$` pada semua bentuk.
 * Dua perilaku Bun SENGAJA tidak ditiru: `$` TANPA escape (diganti dengan isi variabel lain, JUGA di dalam kutip tunggal) dan
 * nilai berkutip yang berlanjut ke baris-baris berikutnya. Pembaca konfigurasi wajib menolaknya lewat `assertDotEnvReadable`.
 * Bentuk `KEY: value` juga tidak ditiru. Kunci ganda: yang terakhir menang.
 */
export function parseDotEnv(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, raw] of dotEnvEntries(text)) result[name] = raw.replaceAll('\\$', () => '$');
  return result;
}

/**
 * `$` yang akan dikembangkan Bun: tidak didahului `\`, lalu diikuti huruf/angka/garis bawah, atau `{NAMA}` / `{NAMA:-`.
 * Bentuk lain (`$` di akhir, `$$`, `$-`, `${ x}`) dibiarkan Bun apa adanya.
 */
const DOTENV_EXPANSION = /(?<!\\)\$(?:[A-Za-z0-9_]|\{[A-Za-z0-9_]*(?:\}|:-))/;

/** NAMA kunci (urut kemunculan pertama) yang nilainya akan diubah pemuat `.env` Bun karena `$` tanpa escape. */
export function dotEnvExpansions(text: string): string[] {
  return [...dotEnvEntries(text)]
    .filter(([, raw]) => DOTENV_EXPANSION.test(raw))
    .map(([name]) => name);
}

/** Cara menulis `$` yang dibaca benar oleh Bun maupun `parseDotEnv`. */
export const DOTENV_DOLLAR_HINT =
  'tulis `\\$` sebagai pengganti `$` (kutip tunggal tidak menghentikan penggantian), atau hindari `$`';

/** Cara memperbaiki kutip yang membuat Bun membaca nilai sepanjang beberapa baris. */
export const DOTENV_QUOTE_HINT =
  'tutup kutipnya di baris yang sama (`\\` tepat sebelum kutip membuatnya tidak menutup), atau tulis nilainya tanpa kutip';

/**
 * NAMA kunci yang dibaca Bun lain dari yang dibaca per baris: nilai berkutip yang tidak ditutup di barisnya, padahal kutip
 * sejenis muncul lagi di baris berikutnya (juga di dalam komentar). Bun membaca satu nilai panjang sampai kutip itu, sehingga
 * kunci pembukanya berubah dan kunci pada baris yang tertelan HILANG; keduanya dilaporkan. Kutip yang tidak pernah ditutup di
 * mana pun tidak termasuk: Bun membacanya harfiah, sama dengan `parseDotEnv`.
 */
export function dotEnvMultiline(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const found = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const entry = dotEnvLine(lines[i] as string);
    if (entry === undefined) continue;
    found.delete(entry.name); // definisi yang lebih baru menang
    if (!isQuote(entry.value[0])) continue;
    const rest = [entry.value, ...lines.slice(i + 1)].join('\n');
    const end = closingQuote(rest);
    if (end < 0) continue;
    const swallowed = rest.slice(0, end).split('\n').length - 1;
    if (swallowed === 0) continue;
    found.add(entry.name);
    for (const line of lines.slice(i + 1, i + 1 + swallowed)) {
      const hidden = dotEnvLine(line);
      if (hidden !== undefined) found.add(hidden.name);
    }
    i += swallowed;
  }
  return [...found];
}

/**
 * Melempar `DbConfigError` bila salah satu `names` di isi berkas `.env` akan dibaca server lain dari yang tertulis: `$` tanpa
 * escape (`expansion`) atau nilai berkutip yang menelan baris berikutnya (`multiline`). Pesan hanya memuat NAMA variabel.
 */
export function assertDotEnvReadable(text: string, names: readonly string[]): void {
  const expanded = dotEnvExpansions(text).filter((name) => names.includes(name));
  if (expanded.length > 0) {
    throw new DbConfigError(
      'expansion',
      expanded,
      `${expanded.join(', ')} memuat \`$\` tanpa escape: pemuat .env Bun menggantinya dengan isi variabel lain, jadi server membaca nilai yang berbeda. Perbaikan: ${DOTENV_DOLLAR_HINT}.`,
    );
  }
  const joined = dotEnvMultiline(text).filter((name) => names.includes(name));
  if (joined.length > 0) {
    throw new DbConfigError(
      'multiline',
      joined,
      `${joined.join(', ')} terkena kutip yang tidak ditutup di barisnya: pemuat .env Bun membaca satu nilai sepanjang beberapa baris, jadi server membaca nilai yang berbeda. Perbaikan: ${DOTENV_QUOTE_HINT}.`,
    );
  }
}

function dotEnvLine(raw: string): { name: string; value: string } | undefined {
  const line = raw.trim();
  if (line === '' || line.startsWith('#')) return undefined;
  const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(line);
  return match ? { name: match[1] as string, value: match[2] as string } : undefined;
}

/** Nilai tiap kunci setelah kutip dan komentar diurai, SEBELUM `\$` dilepas. */
function dotEnvEntries(text: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const entry = dotEnvLine(raw);
    if (entry !== undefined) entries.set(entry.name, dotEnvValue(entry.value));
  }
  return entries;
}

function isQuote(char: string | undefined): boolean {
  return char === "'" || char === '"' || char === '`';
}

/** Letak kutip penutup untuk kutip di `value[0]` (`\` melompati karakter sesudahnya); -1 bila tidak ada. */
function closingQuote(value: string): number {
  for (let i = 1; i < value.length; i++) {
    if (value[i] === '\\') i++;
    else if (value[i] === value[0]) return i;
  }
  return -1;
}

function dotEnvValue(value: string): string {
  const end = isQuote(value[0]) ? closingQuote(value) : -1;
  if (end > 0) {
    const inner = value.slice(1, end);
    if (value[0] !== '"') return inner;
    return inner.replace(/\\(.)/g, (pair, c: string) =>
      c === 'n' ? '\n' : c === 'r' ? '\r' : pair,
    );
  }
  const comment = value.indexOf('#');
  return (comment >= 0 ? value.slice(0, comment) : value).trim();
}
