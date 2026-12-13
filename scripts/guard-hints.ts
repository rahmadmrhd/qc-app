// Perakit pesan seragam untuk tes penjaga (pemindai aturan gaya/struktur). Tujuannya: developer yang membaca kegagalan
// tahu (1) apa yang dilanggar dan di mana (berkas:baris), (2) langkah konkret memperbaikinya, dan (3) ke mana mencari
// penjelasan lengkap (jangkar di docs/dev/guards.md).
//
// Berkas ini MURNI (tanpa impor `node:*` atau `bun:test`), karena dipakai juga oleh tes di `web/` (vitest, tanpa tipe Node),
// `server/`, dan `shared/`. Jangan menambah impor.

/** Jangkar tetap di `docs/dev/guards.md` (satu jangkar per penjaga). */
export type GuardId =
  | 'soft-delete'
  | 'migrations'
  | 'route-meta'
  | 'module-guide-coverage'
  | 'page-frame'
  | 'native-select'
  | 'raw-palette'
  | 'legacy-variants'
  | 'native-file-input'
  | 'mobile-navigation'
  | 'filter-limits'
  | 'api-snapshot'
  | 'activity-wiring'
  | 'deploy-files'
  | 'pwa-server-paths'
  | 'changelog-fragment'
  | 'route-tree'
  | 'nul-bytes'
  | 'raw-recursive-rm';

export const GUARDS_DOC = 'docs/dev/guards.md';

export interface GuardHint {
  /** Satu kalimat: aturan yang dilanggar (tanpa titik dua di akhir). */
  summary: string;
  /** Langkah perbaikan konkret; satu butir per elemen (butir pertama tampil di baris "Cara memperbaiki:"). */
  fix: string | readonly string[];
  /** Jangkar di `docs/dev/guards.md`. */
  id?: GuardId;
  /** Penunjuk rincian untuk penjaga yang belum punya jangkar di `docs/dev/guards.md` (mis. komentar di berkas tes). */
  docRef?: string;
}

/** Batas butir pelanggaran yang dicetak; sisanya diringkas agar pesan tetap terbaca. */
const LISTED_MAX = 40;

/** Nomor baris (mulai 1) dari posisi `index` di `source`. */
export function lineOf(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}

/**
 * Semua kemunculan `pattern` di `source` beserta nomor barisnya (pola tanpa bendera `g` diperlakukan seperti ber-`g`).
 * Dipakai penjaga untuk menyebut `berkas:baris`; `stripComments` mempertahankan nomor baris sehingga cocok dengan berkas asli.
 */
export function findLines(source: string, pattern: RegExp): Array<{ text: string; line: number }> {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const found: Array<{ text: string; line: number }> = [];
  for (const match of source.matchAll(new RegExp(pattern.source, flags))) {
    found.push({ text: match[0], line: lineOf(source, match.index ?? 0) });
  }
  return found;
}

/** Pesan lengkap: pelanggaran, "Cara memperbaiki:", dan "Rincian:". */
export function guardMessage(violations: readonly string[], hint: GuardHint): string {
  const fixes = typeof hint.fix === 'string' ? [hint.fix] : [...hint.fix];
  const lines: string[] = [`${hint.summary}: ${violations.length} pelanggaran`];
  for (const violation of violations.slice(0, LISTED_MAX)) lines.push(`  - ${violation}`);
  if (violations.length > LISTED_MAX) {
    lines.push(`  ... dan ${violations.length - LISTED_MAX} lainnya`);
  }
  lines.push(`Cara memperbaiki: ${fixes[0] ?? '(lihat rincian)'}`);
  for (const extra of fixes.slice(1)) lines.push(`  ${extra}`);
  if (hint.id) lines.push(`Rincian: ${GUARDS_DOC}#${hint.id}`);
  else if (hint.docRef) lines.push(`Rincian: ${hint.docRef}`);
  return lines.join('\n');
}

/** Gagal dengan `guardMessage` bila `violations` tidak kosong. Bekerja di bun:test maupun vitest (melempar Error). */
export function expectNoViolations(violations: readonly string[], hint: GuardHint): void {
  if (violations.length > 0) throw new Error(`\n${guardMessage(violations, hint)}`);
}
