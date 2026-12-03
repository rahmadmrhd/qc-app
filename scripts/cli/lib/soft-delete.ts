// biome-ignore-all lint/suspicious/noTemplateCurlyInString: teks petunjuk memuat `${liveWhere('x')}` sebagai teks biasa
// Bahan untuk `qc guard:soft-delete`: memuat semua sumber server lewat `ctx.fs`, memindai (pemindai yang SAMA dengan tes
// `server/src/core/soft-delete-guard.test.ts`), menilai daftar pengecualian, dan menyusun penjelasan yang dapat dibaca.
import { join } from 'node:path';
import {
  analyzeRegistry,
  buildScanContext,
  type LiteralDetail,
  type RefDetail,
  type RegistryAnalysis,
  type RegistryData,
  scanDetails,
  type TableRef,
} from '../../../server/src/core/soft-delete-scan';
import { type ParsedRegistry, parseRegistryText, registryData } from './soft-delete-registry';
import { CliError, type Fs } from './types';

export const REGISTRY_REL = 'server/src/core/soft-delete-pending.ts';
/** Folder yang dipindai (sama dengan tes penjaga). */
export const SCAN_ROOTS = ['server/src', 'server/scripts'] as const;
const SKIPPED_DIRS = new Set(['node_modules', 'test-support']);
export const GUARD_DOC = 'docs/dev/guards.md#soft-delete';

/** Sumber `.ts` bukan tes di bawah `SCAN_ROOTS`, jalur relatif dengan `/`, urut abjad. */
export function collectSources(fs: Fs, root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const entry of fs.readDir(join(root, rel))) {
      if (entry.isDir) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(`${rel}/${entry.name}`);
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
        out.push(`${rel}/${entry.name}`);
      }
    }
  };
  for (const scanRoot of SCAN_ROOTS) walk(scanRoot);
  return out.sort();
}

export interface Workspace {
  root: string;
  /** Per berkas (jalur relatif): literal beserta rujukannya. */
  details: Map<string, LiteralDetail[]>;
  scanned: Map<string, TableRef[]>;
  registryText: string;
  parsed: ParsedRegistry;
  data: RegistryData;
  analysis: RegistryAnalysis;
  refCount: number;
  badCount: number;
}

/** Memindai seluruh sumber server dan menilainya terhadap daftar yang tertulis di `soft-delete-pending.ts`. */
export function loadWorkspace(fs: Fs, root: string): Workspace {
  const registryPath = join(root, REGISTRY_REL);
  if (!fs.exists(registryPath)) {
    throw new CliError(`${REGISTRY_REL} tidak ditemukan`, [
      'Jalankan perintah ini dari repositori QC App (akar yang memuat folder server/).',
    ]);
  }
  const registryText = fs.readFile(registryPath);
  const parsed = parseRegistryText(registryText);
  const data = registryData(parsed);

  const files = collectSources(fs, root);
  const texts = files.map((file) => [file, fs.readFile(join(root, file))] as const);
  const context = buildScanContext(texts.map(([, text]) => text));
  const details = new Map<string, LiteralDetail[]>();
  const scanned = new Map<string, TableRef[]>();
  let refCount = 0;
  let badCount = 0;
  for (const [file, text] of texts) {
    const literals = scanDetails(text, context);
    details.set(file, literals);
    const refs = literals.flatMap((literal) =>
      literal.refs.map(({ table, alias, line, n, key, ok }) => ({
        table,
        alias,
        line,
        n,
        key,
        ok,
      })),
    );
    scanned.set(file, refs);
    refCount += refs.length;
    badCount += refs.filter((ref) => !ref.ok).length;
  }
  return {
    root,
    details,
    scanned,
    registryText,
    parsed,
    data,
    analysis: analyzeRegistry(scanned, data),
    refCount,
    badCount,
  };
}

/** Teks ringkas satu baris dari literal SQL (spasi dilipat, dipotong). */
export function excerpt(text: string, max = 150): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 4)} ...` : flat;
}

/** Literal beserta rujukan bernomor kunci tertentu di sebuah berkas. */
export function findRef(
  ws: Workspace,
  file: string,
  key: string,
): { literal: LiteralDetail; ref: RefDetail } | null {
  for (const literal of ws.details.get(file) ?? []) {
    const ref = literal.refs.find((candidate) => candidate.key === key);
    if (ref) return { literal, ref };
  }
  return null;
}

export function registeredAs(
  ws: Workspace,
  file: string,
  key: string,
): { source: 'pending' } | { source: 'exempt'; reason: string } | null {
  const exempt = ws.data.exempt[`${file}#${key}`];
  if (exempt !== undefined) return { source: 'exempt', reason: exempt };
  if (ws.data.pending[file]?.includes(key)) return { source: 'pending' };
  return null;
}

const tableLabel = (ref: RefDetail): string =>
  ref.alias === ref.table ? ref.table : `${ref.table} (alias ${ref.alias})`;

export const refLabel = tableLabel;

/** Mengapa rujukan itu lolos atau tidak, dalam satu kalimat. */
export function reasonText(ref: RefDetail, literal: LiteralDetail): string {
  switch (ref.reason) {
    case 'filtered':
      return ref.parents.length > 0
        ? `tersaring: induk ${ref.parents
            .filter((p) => p.present)
            .map((p) => p.table)
            .join(', ')} ikut di-JOIN dan tersaring`
        : `tersaring: alias "${ref.alias}" dibandingkan lewat deleted_at atau liveWhere`;
    case 'dynamic':
      return 'nama tabel berupa ${...} yang tidak dapat diperluas pemindai (bukan konstanta literal tingkat-modul yang diimpor)';
    case 'child-no-parent':
      return `tabel anak ${ref.table}: tak ada induknya (${ref.parents.map((p) => p.table).join(' atau ')}) yang di-JOIN di literal ini, jadi anak dari induk terhapus ikut terbaca`;
    case 'child-parent-unfiltered': {
      const open = ref.parents.filter((p) => p.present && !p.filtered).map((p) => p.table);
      return `tabel anak ${ref.table}: induk ${open.join(', ')} di-JOIN tetapi tidak tersaring`;
    }
    case 'unfiltered': {
      const notes: string[] = [
        `alias "${ref.alias}" tidak punya penyaring: di literal ini tak ada ${ref.alias}.deleted_at = / <> / != dan tak ada \${liveWhere('${ref.alias}')}`,
      ];
      notes.push(
        literal.qualified.length > 0
          ? `alias yang tersaring di literal ini: ${literal.qualified.join(', ')}`
          : 'tak satu pun alias tersaring di literal ini',
      );
      if (literal.bare && literal.refs.length > 1) {
        notes.push(
          'deleted_at tanpa kualifikasi tidak dihitung bila literal memuat lebih dari satu tabel; beri kualifikasi alias',
        );
      }
      if (/deleted_at/.test(literal.expanded) && literal.qualified.length === 0 && !literal.bare) {
        notes.push(
          'menyebut kolom deleted_at (mis. di SELECT atau ORDER BY) tanpa membandingkannya tidak dihitung',
        );
      }
      return notes.join('; ');
    }
  }
}

/** Langkah perbaikan konkret untuk rujukan yang tidak tersaring (tanpa baris "--add"). */
export function fixLines(ref: RefDetail, literal: LiteralDetail): string[] {
  const hasWhere = /\bWHERE\b/i.test(literal.expanded);
  const tail =
    'Literal harus berupa template (backtick) supaya ${...} dievaluasi; penyaring yang dirakit lewat larik where.push(...) tidak terlihat pemindai.';
  switch (ref.reason) {
    case 'dynamic':
      return [
        'Ubah menjadi nama tabel literal bila memungkinkan. Bila memang dinamis dan sah (mis. skrip operator yang menyaring sendiri), daftarkan dengan alasan.',
      ];
    case 'child-no-parent':
      return [
        `JOIN induk (${ref.parents.map((p) => p.table).join(' atau ')}) dan saring: JOIN ${ref.parents[0]?.table ?? 'induk'} p ON p.id = ${ref.alias}.<kolom induk> lalu \${liveWhere('p')}. ${tail}`,
      ];
    case 'child-parent-unfiltered': {
      const open = ref.parents.filter((p) => p.present && !p.filtered);
      return open.map((p) => {
        const parentAlias = literal.refs.find((r) => r.table === p.table)?.alias ?? p.table;
        return `Saring induk ${p.table}: tambahkan \${liveWhere('${parentAlias}')} ke WHERE (atau ON bila LEFT JOIN). ${tail}`;
      });
    }
    case 'unfiltered':
      return [
        ref.joinKind === 'left'
          ? `LEFT JOIN: letakkan penyaring di klausa ON agar join tidak berubah menjadi inner join: ... ON ... AND \${liveWhere('${ref.alias}')}. ${tail}`
          : `Tambahkan ${hasWhere ? 'AND' : 'WHERE'} \${liveWhere('${ref.alias}')} ${hasWhere ? 'ke klausa WHERE' : '(belum ada WHERE di literal ini)'}. ${tail}`,
      ];
    case 'filtered':
      return [];
  }
}

const GENERIC_REASONS = new Set([
  'sah',
  'ok',
  'oke',
  'aman',
  'benar',
  'tidak perlu',
  'tidak ada',
  'n/a',
  'na',
  'todo',
  'tbd',
  'nanti',
  'pending',
  'sementara',
  'lihat spek',
  'sesuai spek',
  'sudah benar',
  'sengaja',
  'disengaja',
  'penampil rujukan',
]);

export const MIN_REASON_LENGTH = 30;
export const MIN_REASON_WORDS = 5;

/** Alasan pengecualian harus spesifik untuk kueri itu: `null` bila sah, selain itu penjelasan penolakannya. */
export function reasonProblem(reason: string): string | null {
  const trimmed = reason.trim();
  const words = trimmed.split(/\s+/).filter((word) => word !== '');
  if (/[\r\n]/.test(trimmed)) return 'alasan harus satu baris';
  if (GENERIC_REASONS.has(trimmed.toLowerCase().replace(/[.!]+$/, ''))) {
    return `alasan "${trimmed}" terlalu umum`;
  }
  if (/^\.{2,}$|<[^>]+>/.test(trimmed)) return 'alasan masih berupa isian contoh';
  if (trimmed.length < MIN_REASON_LENGTH || words.length < MIN_REASON_WORDS) {
    return `alasan terlalu pendek (minimal ${MIN_REASON_LENGTH} karakter dan ${MIN_REASON_WORDS} kata)`;
  }
  return null;
}

export const REASON_EXAMPLE =
  'Penampil rujukan: nama merk tetap tampil walau merk terhapus (LEFT JOIN dari item hidup); bukan keputusan hak atau aturan.';

/** Mengurai `berkas[:baris]`; jalur diseragamkan (garis miring maju, tanpa "./"). */
export function parseTarget(raw: string): { file: string; line: number | null } {
  const match = /^(.*?)(?::(\d+))?$/.exec(raw.trim());
  const file = (match?.[1] ?? raw).replaceAll('\\', '/').replace(/^\.\//, '');
  if (file === '') throw new CliError(`Berkas tidak sah: "${raw}"`);
  return { file, line: match?.[2] !== undefined ? Number(match[2]) : null };
}

/** Berkas yang dipindai yang jalurnya berakhir dengan `file` (untuk saran salah ketik jalur). */
export function similarFiles(ws: Workspace, file: string): string[] {
  const tail = file.split('/').slice(-2).join('/');
  return [...ws.details.keys()].filter((candidate) => candidate.endsWith(tail)).slice(0, 5);
}

/** Literal yang memuat `line` (atau yang rujukannya berbaris `line`); tanpa `line` = semua literal yang punya rujukan tak tersaring. */
export function literalsAt(ws: Workspace, file: string, line: number | null): LiteralDetail[] {
  const literals = ws.details.get(file) ?? [];
  if (line === null) return literals.filter((literal) => literal.refs.some((ref) => !ref.ok));
  return literals.filter((literal) => {
    const span = literal.raw.match(/\n/g)?.length ?? 0;
    return (
      (line >= literal.line && line <= literal.line + span) ||
      literal.refs.some((ref) => ref.line === line)
    );
  });
}
