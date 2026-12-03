// Penulisan berkas yang aman untuk generator CLI. Semua perubahan ANTRE di sebuah `Plan`; `apply()` memeriksa SEMUA
// prasyarat dulu (berkas baru tidak boleh sudah ada, titik sambung dihitung) baru menulis, jadi penolakan saat
// pemeriksaan tidak menulis apa pun. Fase tulisnya sendiri BUKAN transaksi: bila satu tulisan gagal di tengah (mis.
// berkas dikunci editor atau antivirus di Windows), isi lama berkas yang sempat disisipi atau ditimpa dikembalikan
// sebisanya, berkas baru yang sudah dibuat dibiarkan (`Fs` tidak bisa menghapus), dan galatnya mendaftar semuanya.
// Generator tidak pernah menimpa berkas yang ada; satu-satunya pengecualian adalah `overwrite` (dengan cadangan),
// yang hanya dipakai `env:init --force`.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { CliError, type DirEntry, type Fs, type Output } from './types';

/** Implementasi berkas nyata. */
export function realFs(): Fs {
  return {
    exists: (path) => existsSync(path),
    readFile: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, content) => writeFileSync(path, content),
    mkdirp: (path) => void mkdirSync(path, { recursive: true }),
    readDir: (path): DirEntry[] => {
      try {
        return readdirSync(path, { withFileTypes: true }).map((entry) => ({
          name: entry.name,
          isDir: entry.isDirectory(),
        }));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
      }
    },
  };
}

/** `true` bila `path` ada dan berupa folder. */
export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Jalur relatif `rel` di bawah `root` -> jalur absolut; menolak jalur absolut, `..` yang keluar dari akar, dan byte NUL. */
export function resolveInside(root: string, rel: string): string {
  if (rel === '' || rel.includes('\0') || isAbsolute(rel)) {
    throw new CliError(`Jalur tidak sah: "${rel}"`);
  }
  const abs = resolve(root, rel);
  const back = relative(root, abs);
  if (back === '' || back.startsWith('..') || isAbsolute(back)) {
    throw new CliError(`Jalur "${rel}" keluar dari folder proyek`);
  }
  return abs;
}

/** Jalur relatif dengan garis miring maju (untuk tampilan dan tes). */
export function displayPath(root: string, abs: string): string {
  return relative(root, abs).split('\\').join('/');
}

/** Semua akhir baris menjadi LF. */
export function toLf(text: string): string {
  return text.replaceAll('\r\n', '\n');
}

/** Satu tulisan yang sudah lolos pemeriksaan. Satu berkas = satu tulisan, walau mendapat beberapa sisipan. */
interface Write {
  kind: 'create' | 'overwrite' | 'insert';
  abs: string;
  shown: string;
  content: string;
  /** `true` = berkas belum ada sebelum rencana ini. */
  isNew: boolean;
  /** Isi sebelum ditulis, untuk pemulihan; `null` bila berkas baru atau belum sempat dibaca. */
  previous: string | null;
  /** `overwrite`: minta cadangan, dan jalur cadangan yang dipakai. */
  backup: boolean;
  backupAbs: string | null;
}

export interface InsertOptions {
  /** Titik sambung: teks persis (harus muncul TEPAT satu kali) atau RegExp (harus cocok TEPAT satu kali). */
  anchor: string | RegExp;
  /** `before` = di awal baris yang memuat titik sambung; `after` = tepat sesudah baris itu. */
  position: 'before' | 'after';
  /** Teks yang disisipkan, sudah berindentasi. Akhir barisnya disesuaikan dengan berkas tujuan. */
  snippet: string;
  /** Langkah manual yang dicetak bila penyisipan tidak aman (berkas hilang, titik sambung tak ditemukan atau ganda). */
  manual: string;
}

export interface PlanResult {
  dryRun: boolean;
  /** Jalur relatif (garis miring maju). */
  created: string[];
  overwritten: string[];
  inserted: string[];
  /** Penyisipan yang dilewati karena isinya sudah ada (idempoten). */
  already: string[];
  /** Langkah yang harus dilakukan manual oleh pengguna. */
  manual: string[];
}

type Step =
  | { kind: 'create'; rel: string; content: string }
  | { kind: 'overwrite'; rel: string; content: string; backup: boolean }
  | { kind: 'insert'; rel: string; options: InsertOptions }
  | { kind: 'note'; text: string };

/** Antrean perubahan berkas. Lihat kepala berkas. */
export class Plan {
  private readonly steps: Step[] = [];

  constructor(
    private readonly fs: Fs,
    private readonly root: string,
    private readonly dryRun: boolean,
  ) {}

  /** Berkas BARU. `apply()` menolak (tanpa menulis apa pun) bila sudah ada. */
  create(rel: string, content: string): this {
    this.steps.push({ kind: 'create', rel, content });
    return this;
  }

  /** Menimpa berkas (dengan cadangan `.bak` bila ada). HANYA untuk `env:init --force`; generator memakai `create`. */
  overwrite(rel: string, content: string, options: { backup: boolean }): this {
    this.steps.push({ kind: 'overwrite', rel, content, backup: options.backup });
    return this;
  }

  /** Menyisipkan teks di titik sambung yang aman; selain itu hasilnya langkah manual (bukan galat). */
  insert(rel: string, options: InsertOptions): this {
    this.steps.push({ kind: 'insert', rel, options });
    return this;
  }

  /** Langkah manual tambahan untuk dicetak. */
  note(text: string): this {
    this.steps.push({ kind: 'note', text });
    return this;
  }

  /** Memeriksa semua prasyarat, lalu menulis (kecuali `dryRun`). Kegagalan menulis = `CliError` berisi rinciannya. */
  apply(): PlanResult {
    const result: PlanResult = {
      dryRun: this.dryRun,
      created: [],
      overwritten: [],
      inserted: [],
      already: [],
      manual: [],
    };
    const writes: Write[] = [];
    // Tulisan tiap berkas yang disisipi: beberapa sisipan ke berkas yang sama dihitung berantai, bukan masing-masing
    // dari isi awal (kalau tidak, tulisan terakhir menimpa sisipan sebelumnya).
    const pending = new Map<string, Write>();

    // Fase 1: validasi. Kumpulkan semua pelanggaran agar pengguna melihatnya sekaligus.
    const existing: string[] = [];
    const seen = new Set<string>();
    for (const step of this.steps) {
      if (step.kind === 'note') {
        result.manual.push(step.text);
        continue;
      }
      const abs = resolveInside(this.root, step.rel);
      const shown = displayPath(this.root, abs);
      if (step.kind === 'create') {
        if (seen.has(abs)) throw new CliError(`Rencana menulis ${shown} dua kali`);
        seen.add(abs);
        if (this.fs.exists(abs)) existing.push(shown);
        else {
          result.created.push(shown);
          writes.push(newWrite('create', abs, shown, toLf(step.content)));
        }
      } else if (step.kind === 'overwrite') {
        if (seen.has(abs)) throw new CliError(`Rencana menulis ${shown} dua kali`);
        seen.add(abs);
        result.overwritten.push(shown);
        writes.push({
          ...newWrite('overwrite', abs, shown, toLf(step.content)),
          backup: step.backup,
        });
      } else {
        this.planInsert(abs, shown, step.options, result, writes, pending);
      }
    }
    if (existing.length > 0) {
      throw new CliError(
        `Berkas sudah ada, generator tidak pernah menimpa: ${existing.join(', ')}`,
        [
          'Pilih nama lain, atau hapus/pindahkan berkas lama secara sadar bila memang ingin menggantinya.',
        ],
      );
    }

    // Fase 2: tulis.
    if (!this.dryRun) this.writeAll(writes);
    return result;
  }

  private planInsert(
    abs: string,
    shown: string,
    options: InsertOptions,
    result: PlanResult,
    writes: Write[],
    pending: Map<string, Write>,
  ): void {
    if (!this.fs.exists(abs)) {
      result.manual.push(`${shown} tidak ditemukan. ${options.manual}`);
      return;
    }
    const earlier = pending.get(abs);
    const original = earlier?.content ?? this.fs.readFile(abs);
    const eol = original.includes('\r\n') ? '\r\n' : '\n';
    const normalized = toLf(original);
    const snippet = toLf(options.snippet).replace(/\n+$/, '');
    if (snippet.trim() !== '' && hasWholeLines(normalized, snippet.trim())) {
      result.already.push(shown);
      return;
    }
    const matches = findAnchors(normalized, options.anchor);
    if (matches.length !== 1) {
      const why = matches.length === 0 ? 'titik sambung tidak ditemukan' : 'titik sambung ganda';
      result.manual.push(`${shown}: ${why}. ${options.manual}`);
      return;
    }
    const index = matches[0] as number;
    const lineStart = index === 0 ? 0 : normalized.lastIndexOf('\n', index - 1) + 1;
    let updated: string;
    if (options.position === 'before') {
      updated = `${normalized.slice(0, lineStart)}${snippet}\n${normalized.slice(lineStart)}`;
    } else {
      const newline = normalized.indexOf('\n', index);
      const lineEnd = newline === -1 ? normalized.length : newline + 1;
      const head = normalized.slice(0, lineEnd);
      const lead = head.endsWith('\n') ? head : `${head}\n`;
      updated = `${lead}${snippet}\n${normalized.slice(lineEnd)}`;
    }
    const output = eol === '\r\n' ? updated.replaceAll('\n', '\r\n') : updated;
    result.inserted.push(shown);
    if (earlier !== undefined) {
      earlier.content = output;
      return;
    }
    const write: Write = {
      ...newWrite('insert', abs, shown, output),
      isNew: false,
      previous: original,
    };
    pending.set(abs, write);
    writes.push(write);
  }

  private writeAll(writes: readonly Write[]): void {
    const newFolders: string[] = [];
    for (const [index, write] of writes.entries()) {
      try {
        if (write.kind === 'overwrite') this.prepareOverwrite(write);
        const folder = this.missingFolder(write.abs);
        if (folder !== null) newFolders.push(folder);
        this.write(write.abs, write.content);
      } catch (error) {
        throw this.writeFailure(writes, index, newFolders, error);
      }
    }
  }

  private prepareOverwrite(write: Write): void {
    write.isNew = !this.fs.exists(write.abs);
    if (write.isNew) return;
    write.previous = this.fs.readFile(write.abs);
    if (!write.backup) return;
    write.backupAbs = this.freeBackupPath(write.abs);
    this.write(write.backupAbs, write.previous);
  }

  /** Folder paling atas yang belum ada di jalur `abs` (akan dibuat oleh tulisan ini), atau `null`. */
  private missingFolder(abs: string): string | null {
    const root = resolve(this.root);
    let missing: string | null = null;
    for (let dir = dirname(abs); dir !== root && !this.fs.exists(dir); dir = dirname(dir)) {
      missing = dir;
      if (dirname(dir) === dir) break;
    }
    return missing;
  }

  /** Mengembalikan isi lama sebisanya, lalu menyusun galat yang menjelaskan keadaan tiap berkas. */
  private writeFailure(
    writes: readonly Write[],
    index: number,
    newFolders: readonly string[],
    cause: unknown,
  ): CliError {
    const failed = writes[index] as Write;
    const created: string[] = [];
    const restored: string[] = [];
    const stuck: string[] = [];
    for (const write of writes.slice(0, index + 1)) {
      if (write.isNew) {
        if (this.fs.exists(write.abs)) created.push(write.shown);
        continue;
      }
      if (write.previous === null) continue;
      try {
        if (this.fs.exists(write.abs) && this.fs.readFile(write.abs) === write.previous) continue;
        this.fs.writeFile(write.abs, write.previous);
        restored.push(write.shown);
      } catch {
        stuck.push(write.shown);
      }
    }
    const unwritten = writes
      .slice(index)
      .map((write) => write.shown)
      .filter((shown) => !created.includes(shown));
    const shownPaths = (paths: readonly string[]) =>
      paths.filter((path) => this.fs.exists(path)).map((path) => displayPath(this.root, path));
    const backups = shownPaths(writes.flatMap((write) => write.backupAbs ?? []));
    const folders = shownPaths(newFolders);

    const hints: string[] = [];
    const list = (label: string, items: readonly string[]) => {
      if (items.length > 0) hints.push(`${label}: ${items.join(', ')}`);
    };
    list('Berkas baru yang SUDAH dibuat (tidak dihapus otomatis; hapus sendiri)', created);
    list(
      'Folder baru yang ikut dibuat (hapus juga; generator menolak folder yang sudah ada)',
      folders,
    );
    list('Dikembalikan ke isi semula', restored);
    list('TIDAK bisa dikembalikan, periksa isinya sendiri (git diff)', stuck);
    list('Belum ditulis', unwritten);
    list('Cadangan isi lama', backups);
    hints.push(
      'Perbaiki penyebabnya (mis. tutup program yang mengunci berkas), bereskan daftar di atas, lalu jalankan perintah yang sama lagi.',
    );
    const reason = cause instanceof Error ? cause.message : String(cause);
    return new CliError(`Gagal menulis ${failed.shown}: ${reason}. Rencana TIDAK selesai.`, hints);
  }

  private write(abs: string, content: string): void {
    this.fs.mkdirp(dirname(abs));
    this.fs.writeFile(abs, content);
  }

  /** `<berkas>.bak`, atau `.bak1`, `.bak2`, ... bila sudah ada: cadangan lama tidak pernah ditimpa. */
  private freeBackupPath(abs: string): string {
    let candidate = `${abs}.bak`;
    for (let i = 1; this.fs.exists(candidate); i++) candidate = `${abs}.bak${i}`;
    return candidate;
  }
}

function newWrite(kind: Write['kind'], abs: string, shown: string, content: string): Write {
  return {
    kind,
    abs,
    shown,
    content,
    isNew: kind === 'create',
    previous: null,
    backup: false,
    backupAbs: null,
  };
}

/**
 * `needle` sudah ada sebagai BARIS UTUH di `text` (selain spasi, tak ada teks lain di baris pertama dan terakhirnya).
 * Potongan dari baris lain (mis. `'settings',` di dalam daftar sebaris atau komentar) bukan "sudah ada".
 */
function hasWholeLines(text: string, needle: string): boolean {
  for (let from = text.indexOf(needle); from !== -1; from = text.indexOf(needle, from + 1)) {
    const lineStart = text.lastIndexOf('\n', from) + 1;
    const end = from + needle.length;
    const newline = text.indexOf('\n', end);
    const lineEnd = newline === -1 ? text.length : newline;
    if (text.slice(lineStart, from).trim() === '' && text.slice(end, lineEnd).trim() === '') {
      return true;
    }
  }
  return false;
}

/** Posisi kecocokan di teks LF. Titik sambung teks juga diseragamkan ke LF. */
function findAnchors(text: string, anchor: string | RegExp): number[] {
  const found: number[] = [];
  if (typeof anchor === 'string') {
    const needle = toLf(anchor);
    if (needle === '') return found;
    for (
      let from = text.indexOf(needle);
      from !== -1;
      from = text.indexOf(needle, from + needle.length)
    ) {
      found.push(from);
    }
    return found;
  }
  const flags = anchor.flags.includes('g') ? anchor.flags : `${anchor.flags}g`;
  for (const match of text.matchAll(new RegExp(anchor.source, flags))) {
    if (match[0] === '') continue;
    found.push(match.index ?? 0);
  }
  return found;
}

export function createPlan(fs: Fs, root: string, dryRun: boolean): Plan {
  return new Plan(fs, root, dryRun);
}

/** Mencetak hasil rencana: yang dibuat/diubah/dilewati, lalu langkah manual. */
export function printPlan(out: Output, result: PlanResult): void {
  const prefix = result.dryRun ? '(dry-run) ' : '';
  const verb = (done: string, planned: string) => (result.dryRun ? planned : done);
  for (const path of result.created)
    out.success(`${prefix}${verb('dibuat', 'akan dibuat')}: ${path}`);
  for (const path of result.overwritten) {
    out.success(
      `${prefix}${verb('ditimpa (cadangan .bak dibuat)', 'akan ditimpa (cadangan .bak dibuat)')}: ${path}`,
    );
  }
  // Satu baris per berkas, walau mendapat beberapa sisipan.
  const inserted = new Map<string, number>();
  for (const path of result.inserted) inserted.set(path, (inserted.get(path) ?? 0) + 1);
  for (const [path, count] of inserted) {
    const times = count > 1 ? ` (${count} sisipan)` : '';
    out.success(`${prefix}${verb('disisipi', 'akan disisipi')}: ${path}${times}`);
  }
  for (const path of new Set(result.already)) out.dim(`sudah ada, dilewati: ${path}`);
  if (result.manual.length > 0) {
    out.line();
    out.warn('Langkah manual yang masih perlu kamu lakukan:');
    for (const [i, text] of result.manual.entries()) out.line(`  ${i + 1}. ${text}`);
  }
}
