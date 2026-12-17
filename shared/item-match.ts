import { normalizeKey, normalizeModelKey } from './items';

/**
 * Aturan stiker per tipe (keputusan pemilik 2026-12-13, spek 2026-12-13-tipe-serupa-serial-pair-aturan-stiker §Bagian 2):
 * jenis stiker dapat dibatasi ke tipe item tertentu lewat daftar kondisi include/exclude berpola wildcard.
 *
 * Murni (tanpa API runtime/DOM). Satu registri medan (`ITEM_FILTER_FIELDS`) dan satu definisi pencocokan
 * (`evaluateItemFilter`), dicerminkan di SQL lewat `itemFilterLike` (tes kesepakatan `sticker/item-filter.test.ts`).
 */

/** Medan item yang dapat dicocokkan; menambah medan baru = satu entri di sini dan di `fieldValues`. */
export const ITEM_FILTER_FIELDS = ['model', 'brand', 'brandModel', 'alias', 'firmware'] as const;
export type ItemFilterField = (typeof ITEM_FILTER_FIELDS)[number];

/** Satu kondisi: medan item dan pola (`*` = nol atau lebih karakter; huruf besar/kecil dan pemisah diabaikan). */
export interface ItemFilterCond {
  field: ItemFilterField;
  pattern: string;
}

/** Item memenuhi bila (`include` kosong ATAU cocok salah satu `include`) DAN tidak cocok `exclude` mana pun. */
export interface ItemFilter {
  include: ItemFilterCond[];
  exclude: ItemFilterCond[];
}

/** Label medan untuk tampilan (UI dan pesan server). */
export const ITEM_FILTER_FIELD_LABEL: Record<ItemFilterField, string> = {
  model: 'Tipe',
  brand: 'Merk',
  brandModel: 'Merk + Tipe',
  alias: 'Nama lain',
  firmware: 'Firmware',
};

export const ITEM_FILTER_LIMITS = {
  /** Kondisi per daftar (include atau exclude). */
  condsMax: 20,
  /** Panjang pola (karakter). */
  patternMax: 100,
  /** Jumlah wildcard `*` per pola (setelah `*` berurutan digabung); pola berlebih memberatkan pencocokan SQL `LIKE`. */
  wildcardMax: 5,
} as const;

/** Data item yang dicocokkan (nama asli; dirapatkan oleh fungsi di sini). */
export interface MatchItem {
  brand: string;
  model: string;
  aliases: readonly string[];
  firmware: string;
}

/** Satu bentuk rapat: dinormalisasi lalu semua spasi dibuang (pemisah tak bermakna). */
export function compactItemField(field: ItemFilterField, text: string): string {
  return compact(field, text);
}

function compact(field: ItemFilterField, text: string): string {
  const key = field === 'brand' ? normalizeKey(text) : normalizeModelKey(text);
  return key.replaceAll(' ', '');
}

/**
 * Nama merk dalam bentuk rapat menurut aturan kunci TIPE (`+` dan titik antar angka dipertahankan). Dipakai bagian merk
 * pada medan `brandModel` agar pola `Net+ X1` (dirapatkan dengan aturan yang sama) cocok untuk merk bernama `Net+`;
 * disimpan di `brands.model_compact` untuk cermin SQL. Medan `brand` tetap memakai kunci merk biasa (`normalizeKey`).
 */
export function brandModelCompact(brandName: string): string {
  return compact('brandModel', brandName);
}

/** Nilai rapat sebuah medan pada item (alias: satu nilai per nama lain). */
export function itemFieldValues(item: MatchItem, field: ItemFilterField): string[] {
  switch (field) {
    case 'model':
      return [compact('model', item.model)];
    case 'brand':
      return [compact('brand', item.brand)];
    case 'brandModel':
      return [brandModelCompact(item.brand) + compact('model', item.model)];
    case 'alias':
      return item.aliases.map((alias) => compact('alias', alias));
    case 'firmware':
      return [compact('firmware', item.firmware)];
  }
}

/**
 * Bentuk baku sebuah pola: spasi pinggir dibuang dan `*` berurutan digabung jadi satu (hasil cocok tak berubah, tetapi
 * pola `LIKE` tidak menumpuk `%`).
 */
export function normalizePattern(pattern: string): string {
  return pattern.trim().replace(/\*{2,}/g, '*');
}

/** Potongan rapat sebuah pola (dipisah `*`); satu potongan = tanpa wildcard (cocok persis). */
export function patternParts(field: ItemFilterField, pattern: string): string[] {
  return normalizePattern(pattern)
    .split('*')
    .map((part) => compact(field, part));
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** Pesan galat pola; `null` bila sah. Pola tanpa huruf/angka (selain `*`) ditolak agar tak mencocokkan semua. */
export function patternIssue(field: ItemFilterField, pattern: string): string | null {
  if (pattern.trim() === '') return 'Pola wajib diisi';
  if (pattern.length > ITEM_FILTER_LIMITS.patternMax) {
    return `Pola maksimal ${ITEM_FILTER_LIMITS.patternMax} karakter`;
  }
  if (!patternParts(field, pattern).some((part) => LETTER_OR_DIGIT.test(part))) {
    return 'Pola harus memuat huruf atau angka';
  }
  return null;
}

/** Pesan galat bila pola memuat `*` lebih dari batas; `null` bila wajar. Hanya jalur TULIS yang memakainya. */
export function wildcardIssue(pattern: string): string | null {
  const count = normalizePattern(pattern).split('*').length - 1;
  if (count <= ITEM_FILTER_LIMITS.wildcardMax) return null;
  return `Pola maksimal ${ITEM_FILTER_LIMITS.wildcardMax} tanda * (sekarang ${count})`;
}

/** Cocok PENUH antara nilai rapat dan potongan pola (wildcard `*` di antara potongan). */
function globMatches(value: string, parts: readonly string[]): boolean {
  const first = parts[0] ?? '';
  if (parts.length === 1) return value === first;
  const last = parts[parts.length - 1] ?? '';
  if (value.length < first.length + last.length) return false;
  if (!value.startsWith(first) || !value.endsWith(last)) return false;
  let cursor = first.length;
  const end = value.length - last.length;
  for (const middle of parts.slice(1, -1)) {
    if (middle === '') continue;
    const at = value.indexOf(middle, cursor);
    if (at < 0 || at + middle.length > end) return false;
    cursor = at + middle.length;
  }
  return true;
}

/** Apakah kondisi cocok dengan item (alias: cocok bila salah satu nama lain cocok). */
export function itemMatchesCond(item: MatchItem, cond: ItemFilterCond): boolean {
  const parts = patternParts(cond.field, cond.pattern);
  return itemFieldValues(item, cond.field).some((value) => globMatches(value, parts));
}

/** Filter tanpa kondisi apa pun (atau kosong) = tanpa batas. */
export function isEmptyItemFilter(filter: ItemFilter | null | undefined): boolean {
  return !filter || (filter.include.length === 0 && filter.exclude.length === 0);
}

/** Hasil penilaian satu item terhadap filter. */
export interface ItemFilterVerdict {
  pass: boolean;
  /** Pola exclude pertama yang mengecualikan item (hanya bila `pass` salah karena exclude). */
  excludedBy?: ItemFilterCond;
  /** Benar bila include berisi tetapi tak satu pun cocok. */
  notIncluded?: boolean;
}

/** SATU definisi lolos/tidaknya item terhadap filter (exclude menang atas include). */
export function evaluateItemFilter(
  item: MatchItem,
  filter: ItemFilter | null | undefined,
): ItemFilterVerdict {
  if (isEmptyItemFilter(filter) || !filter) return { pass: true };
  if (filter.include.length > 0 && !filter.include.some((cond) => itemMatchesCond(item, cond))) {
    return { pass: false, notIncluded: true };
  }
  const excludedBy = filter.exclude.find((cond) => itemMatchesCond(item, cond));
  return excludedBy ? { pass: false, excludedBy } : { pass: true };
}

/** Apakah item memenuhi filter (tanpa filter = selalu memenuhi). */
export function itemPassesFilter(item: MatchItem, filter: ItemFilter | null | undefined): boolean {
  return evaluateItemFilter(item, filter).pass;
}

/**
 * Pola `LIKE` (MariaDB) untuk sebuah kondisi, dicerminkan dari `globMatches`: potongan rapat disambung `%`, dengan
 * `\`, `%`, dan `_` di-escape (escape bawaan `\`). Dibandingkan dengan kolom rapat (huruf kecil, tanpa spasi).
 */
export function itemFilterLike(field: ItemFilterField, pattern: string): string {
  const parts = patternParts(field, pattern);
  // Potongan kosong di tengah (`a* *b`) hanya menghasilkan `%%`; yang di tepi tetap (awalan/akhiran `*`).
  return parts
    .filter((part, index) => part !== '' || index === 0 || index === parts.length - 1)
    .map((part) => part.replace(/[\\%_]/g, (ch) => `\\${ch}`))
    .join('%');
}

/** Bentuk teks tersimpan di `sticker_types.item_filter`: `''` = tanpa batas, selain itu JSON kanonik. */
export function stringifyItemFilter(filter: ItemFilter | null | undefined): string {
  if (isEmptyItemFilter(filter) || !filter) return '';
  const clean = (list: readonly ItemFilterCond[]) =>
    list.map((cond) => ({ field: cond.field, pattern: normalizePattern(cond.pattern) }));
  return JSON.stringify({ include: clean(filter.include), exclude: clean(filter.exclude) });
}

function isField(value: unknown): value is ItemFilterField {
  return typeof value === 'string' && (ITEM_FILTER_FIELDS as readonly string[]).includes(value);
}

/** Hasil pembacaan filter tak tepercaya. */
export type ReadItemFilter = { ok: true; filter: ItemFilter } | { ok: false; message: string };

function readList(value: unknown, label: string): ItemFilterCond[] | string {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return `Daftar ${label} tidak valid`;
  if (value.length > ITEM_FILTER_LIMITS.condsMax) {
    return `Daftar ${label} maksimal ${ITEM_FILTER_LIMITS.condsMax} kondisi`;
  }
  const result: ItemFilterCond[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return `Kondisi ${label} tidak valid`;
    const { field, pattern } = entry as Record<string, unknown>;
    if (!isField(field)) return `Medan kondisi ${label} tidak dikenal`;
    if (typeof pattern !== 'string') return `Pola kondisi ${label} tidak valid`;
    const trimmed = pattern.trim();
    // Batas `*` hanya di jalur tulis: `parseItemFilter` (data tersimpan) tak boleh membuang pola lama diam-diam,
    // karena itu mengubah makna aturan (kondisi exclude hilang = tipe lolos).
    const issue = patternIssue(field, trimmed) ?? wildcardIssue(trimmed);
    if (issue !== null) return `${issue} (kondisi ${label})`;
    result.push({ field, pattern: normalizePattern(trimmed) });
  }
  return result;
}

/** Membaca filter dari masukan tak tepercaya (badan permintaan): bentuk, batas, dan pola divalidasi. */
export function readItemFilter(value: unknown): ReadItemFilter {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, message: 'Aturan tipe tidak valid' };
  }
  const raw = value as Record<string, unknown>;
  const include = readList(raw.include, 'sertakan');
  if (typeof include === 'string') return { ok: false, message: include };
  const exclude = readList(raw.exclude, 'kecualikan');
  if (typeof exclude === 'string') return { ok: false, message: exclude };
  return { ok: true, filter: { include, exclude } };
}

/**
 * Membaca teks tersimpan (`sticker_types.item_filter`) secara toleran: kosong atau rusak = `null` (tanpa batas), dan
 * kondisi tak sah dibuang diam-diam (data lama tak boleh menggagalkan pembacaan).
 */
export function parseItemFilter(text: string | null | undefined): ItemFilter | null {
  if (!text || text.trim() === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const raw = parsed as Record<string, unknown>;
  const keep = (value: unknown): ItemFilterCond[] => {
    if (!Array.isArray(value)) return [];
    const kept: ItemFilterCond[] = [];
    for (const entry of value) {
      if (typeof entry !== 'object' || entry === null) continue;
      const { field, pattern } = entry as Record<string, unknown>;
      if (!isField(field) || typeof pattern !== 'string') continue;
      if (patternIssue(field, pattern.trim()) !== null) continue;
      kept.push({ field, pattern: normalizePattern(pattern) });
    }
    return kept;
  };
  const filter = { include: keep(raw.include), exclude: keep(raw.exclude) };
  return isEmptyItemFilter(filter) ? null : filter;
}
