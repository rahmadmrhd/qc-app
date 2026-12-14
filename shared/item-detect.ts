// Deteksi nama Item pada catatan task Serah Terima (Keluar Gudang 5.14). Murni.
//
// Aturan (keputusan pemilik 2026-12-13): SATU Item per baris. Tiap baris dinormalisasi dengan `normalizeModelKey`
// (`+` bermakna, jadi `U-POE`, `U-POE+`, `U-POE++` berbeda) lalu dirapatkan; semua Item dicocokkan dan pemenang baris =
// kecocokan terpanjang. Seri: posisi paling kiri, lalu merk+tipe mengalahkan tipe saja, lalu nama tampilan. Hanya bila
// kecocokan identik (panjang, posisi, dan jenis sama; kunci rapat sama) lebih dari satu Item, semuanya dilaporkan dan
// ditandai `ambiguous`.

import { noteToPlainText } from './handover-comments';
import { itemKey, normalizeModelKey } from './items';

export interface DetectableItem {
  id: string;
  brandName: string;
  model: string;
}

export interface ItemDetection {
  itemId: string;
  /** Jumlah baris catatan (teks polos) yang dimenangkannya. */
  lines: number;
  /** Cocok lewat merk+tipe, atau tipe saja (hanya bila unik). */
  by: 'full' | 'model';
  /** Nama rapat sama dengan Item lain yang juga cocok identik pada baris yang sama. */
  ambiguous: boolean;
}

/** Nama rapat yang lebih pendek dari ini dilewati (terlalu mudah cocok secara kebetulan). */
export const ITEM_DETECT_MIN_COMPACT = 4;

export function itemDisplayName(item: Pick<DetectableItem, 'brandName' | 'model'>): string {
  return `${item.brandName} ${item.model}`.trim();
}

/** `normalizeModelKey(text)` tanpa spasi. */
export function compactKey(text: string): string {
  return normalizeModelKey(text).split(' ').join('');
}

interface CompactLine {
  normalized: string;
  text: string;
  /** Indeks teks rapat -> indeks teks bernormalisasi. */
  map: number[];
}

function spaceOrEdge(normalized: string, index: number): boolean {
  return index < 0 || index >= normalized.length || normalized.charAt(index) === ' ';
}

function compactLine(normalized: string): CompactLine {
  let text = '';
  const map: number[] = [];
  for (let i = 0; i < normalized.length; i++) {
    if (normalized.charAt(i) === ' ') continue;
    text += normalized.charAt(i);
    map.push(i);
  }
  return { normalized, text, map };
}

/** Indeks (teks rapat) kecocokan berbatas PERTAMA `needle`, atau -1. */
function firstInLine(line: CompactLine, needle: string): number {
  if (needle === '') return -1;
  let from = 0;
  while (from <= line.text.length - needle.length) {
    const at = line.text.indexOf(needle, from);
    if (at < 0) return -1;
    const startNorm = line.map[at] as number;
    const endNorm = line.map[at + needle.length - 1] as number;
    if (spaceOrEdge(line.normalized, startNorm - 1) && spaceOrEdge(line.normalized, endNorm + 1)) {
      return at;
    }
    from = at + 1;
  }
  return -1;
}

function countInLine(line: CompactLine, needle: string): number {
  if (needle === '') return 0;
  let count = 0;
  let from = 0;
  while (from <= line.text.length - needle.length) {
    const at = line.text.indexOf(needle, from);
    if (at < 0) break;
    const startNorm = line.map[at] as number;
    const endNorm = line.map[at + needle.length - 1] as number;
    if (spaceOrEdge(line.normalized, startNorm - 1) && spaceOrEdge(line.normalized, endNorm + 1)) {
      count++;
      from = at + needle.length;
    } else {
      from = at + 1;
    }
  }
  return count;
}

/**
 * Jumlah kecocokan `needle` (bentuk rapat) di `normalized` (hasil `normalizeModelKey`), hanya yang berbatas
 * spasi/awal/akhir pada teks bernormalisasi.
 */
export function countBoundedMatches(normalized: string, needle: string): number {
  return countInLine(compactLine(normalized), needle);
}

export interface ItemMatcher {
  item: DetectableItem;
  /** Nama tampilan (pemutus seri terakhir). */
  name: string;
  full: string;
  model: string;
  fullOk: boolean;
  modelOk: boolean;
}

/** Kunci rapat tiap Item dihitung sekali (mahal pada katalog besar); dipakai ulang untuk banyak catatan. */
export function prepareItemMatchers(items: readonly DetectableItem[]): readonly ItemMatcher[] {
  const modelCount = new Map<string, number>();
  for (const item of items) {
    const key = compactKey(item.model);
    modelCount.set(key, (modelCount.get(key) ?? 0) + 1);
  }
  const out: ItemMatcher[] = [];
  for (const item of items) {
    const full = compactKey(itemKey(item.brandName, item.model));
    const model = compactKey(item.model);
    const fullOk = full.length >= ITEM_DETECT_MIN_COMPACT;
    const modelOk = model.length >= ITEM_DETECT_MIN_COMPACT && modelCount.get(model) === 1;
    if (!fullOk && !modelOk) continue;
    out.push({ item, name: itemDisplayName(item), full, model, fullOk, modelOk });
  }
  return out;
}

function compactLinesOf(note: string): CompactLine[] {
  return noteToPlainText(note)
    .split('\n')
    .map((line) => normalizeModelKey(line))
    .filter((line) => line !== '')
    .map(compactLine);
}

interface LineHit {
  matcher: ItemMatcher;
  by: 'full' | 'model';
  /** Indeks awal pada teks rapat baris. */
  start: number;
  /** Panjang kecocokan (karakter rapat). */
  length: number;
}

/** Kecocokan terbaik satu Item pada baris: merk+tipe bila ada, selain itu tipe saja. */
function hitOf(line: CompactLine, matcher: ItemMatcher): LineHit | null {
  if (matcher.fullOk) {
    const at = firstInLine(line, matcher.full);
    if (at >= 0) return { matcher, by: 'full', start: at, length: matcher.full.length };
  }
  if (matcher.modelOk) {
    const at = firstInLine(line, matcher.model);
    if (at >= 0) return { matcher, by: 'model', start: at, length: matcher.model.length };
  }
  return null;
}

/** Urutan menang: lebih panjang, lalu paling kiri, lalu merk+tipe di atas tipe saja. Nol = seri identik. */
function compareHits(a: LineHit, b: LineHit): number {
  if (a.length !== b.length) return b.length - a.length;
  if (a.start !== b.start) return a.start - b.start;
  if (a.by !== b.by) return a.by === 'full' ? -1 : 1;
  return 0;
}

/**
 * Pemenang satu baris. Biasanya satu Item; lebih dari satu hanya bila kecocokannya identik (panjang, posisi, dan
 * jenis sama): itu `ambiguous`, dan pembeda terakhirnya nama tampilan dipakai untuk urutan.
 */
function winnersOf(line: CompactLine, prepared: readonly ItemMatcher[]): LineHit[] {
  let best: LineHit[] = [];
  for (const matcher of prepared) {
    const hit = hitOf(line, matcher);
    if (!hit) continue;
    const first = best[0];
    if (!first) {
      best = [hit];
      continue;
    }
    const order = compareHits(hit, first);
    if (order < 0) best = [hit];
    else if (order === 0) best.push(hit);
  }
  return best.sort((a, b) => a.matcher.name.localeCompare(b.matcher.name));
}

/** Item yang disebut pada `note`, urut `lines` menurun lalu nama tampilan. */
export function detectItemsInNote(
  note: string,
  items: readonly DetectableItem[],
  prepared: readonly ItemMatcher[] = prepareItemMatchers(items),
): ItemDetection[] {
  const lines = compactLinesOf(note);
  if (lines.length === 0 || prepared.length === 0) return [];

  const found = new Map<
    string,
    { name: string; lines: number; viaFull: boolean; ambiguous: boolean }
  >();
  for (const line of lines) {
    const winners = winnersOf(line, prepared);
    for (const win of winners) {
      const id = win.matcher.item.id;
      const entry = found.get(id) ?? {
        name: win.matcher.name,
        lines: 0,
        viaFull: false,
        ambiguous: false,
      };
      entry.lines++;
      if (win.by === 'full') entry.viaFull = true;
      if (winners.length > 1) entry.ambiguous = true;
      found.set(id, entry);
    }
  }

  return [...found.entries()]
    .map(([itemId, f]) => ({
      name: f.name,
      detection: {
        itemId,
        lines: f.lines,
        by: f.viaFull ? 'full' : 'model',
        ambiguous: f.ambiguous,
      } satisfies ItemDetection,
    }))
    .sort((a, b) => b.detection.lines - a.detection.lines || a.name.localeCompare(b.name))
    .map((r) => r.detection);
}

/**
 * Menggolongkan baris catatan (teks polos, urutan catatan) terhadap Item terpilih `itemId`, dengan mesin pencocokan
 * per baris yang sama dengan `detectItemsInNote`: `matched` = baris yang dimenangkan Item terpilih; `other` = baris
 * yang dimenangkan Item LAIN (satu baris hanya milik pemenangnya; bahan konfirmasi kecocokan sebelum pengeluaran
 * disimpan).
 */
export function classifyNoteLines(
  note: string,
  itemId: string,
  items: readonly DetectableItem[],
  prepared: readonly ItemMatcher[] = prepareItemMatchers(items),
): { matched: string[]; other: string[] } {
  const matched: string[] = [];
  const other: string[] = [];
  for (const raw of noteToPlainText(note).split('\n')) {
    const text = raw.trim();
    if (text === '') continue;
    const winners = winnersOf(compactLine(normalizeModelKey(text)), prepared);
    if (winners.length === 0) continue;
    if (winners.some((w) => w.matcher.item.id === itemId)) matched.push(text);
    else other.push(text);
  }
  return { matched, other };
}

export function linesMentioningOtherItems(
  note: string,
  itemId: string,
  items: readonly DetectableItem[],
  prepared: readonly ItemMatcher[] = prepareItemMatchers(items),
): string[] {
  return classifyNoteLines(note, itemId, items, prepared).other;
}

export function noteMentionsItem(
  note: string,
  itemId: string,
  items: readonly DetectableItem[],
  prepared: readonly ItemMatcher[] = prepareItemMatchers(items),
): boolean {
  return detectItemsInNote(note, items, prepared).some((d) => d.itemId === itemId);
}
