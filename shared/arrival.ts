import { normalizeModelKey } from './items';
import { wibParts } from './wib';

/** Kode negara di akhir SKU vendor yang dibuang sebelum pencocokan, tampilan, dan penyimpanan (spek 2026-12-18 §5.3). */
export const COUNTRY_CODES = ['EU', 'US', 'UK', 'AU', 'JP', 'BR', 'CN'] as const;

export const ARRIVAL_LIMITS = {
  poMax: 100,
  noteMax: 5000,
  skuMax: 100,
  cartonMax: 64,
  chunkRows: 500,
} as const;

const COUNTRY_CODE_PATTERN = COUNTRY_CODES.join('|');
const COUNTRY_SUFFIX_RE = new RegExp(
  `(?:[-\\s]+(?:${COUNTRY_CODE_PATTERN})|\\s*\\((?:${COUNTRY_CODE_PATTERN})\\))$`,
  'i',
);

/**
 * Membuang satu kode negara di AKHIR SKU (pemisah `-`, spasi, atau `(KODE)`, tanpa beda huruf besar/kecil).
 * Tidak dibuang bila sisanya kosong; akhiran varian lain (mis. `-B`, `-LW`) dan `+`/`++` dipertahankan.
 */
export function stripCountryCode(sku: string): string {
  const trimmed = sku.trim();
  const stripped = trimmed.replace(COUNTRY_SUFFIX_RE, '').trim();
  return stripped === '' ? trimmed : stripped;
}

/** Kunci pencocokan SKU: kode negara dibuang dulu, lalu dinormalisasi dengan `normalizeModelKey` (`+` dan desimal dibedakan). */
export function skuKeyOf(sku: string): string {
  return normalizeModelKey(stripCountryCode(sku));
}

export interface ArrivalMismatch {
  itemName: string;
  entryNumber: string;
  cartonId: string;
}

/** Kalimat penolakan gerbang tipe (spek 2026-12-18 §5.4 dan §6): selalu menyebut tipe, nomor entry, dan Carton ID (bila ada). */
export function arrivalMismatchMessage(
  serial: string,
  chosenItemName: string,
  mismatch: ArrivalMismatch,
): string {
  const carton = mismatch.cartonId.trim();
  const detail =
    carton !== ''
      ? `Barang Masuk ${mismatch.entryNumber}, karton ${carton}`
      : `Barang Masuk ${mismatch.entryNumber}`;
  return `Serial ${serial} tercatat datang sebagai ${mismatch.itemName} (${detail}), sedangkan yang dipilih ${chosenItemName}. Periksa kembali tipe yang dipilih.`;
}

/** Nomor entry Barang Masuk: `BM/<kode>/<YYMM>-<NNNN>` menurut zona waktu WIB (UTC+7). */
export function arrivalEntryNumber(buCode: string, now: Date, seq: number): string {
  const { year, month } = wibParts(now.getTime());
  const yy = String(year % 100).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  return `BM/${buCode}/${yy}${mm}-${String(seq).padStart(4, '0')}`;
}

const SERIAL2_EMPTY_PLACEHOLDERS = new Set(['-', '--', '—', '–', 'n/a', 'na', 'null', 'none']);

/** Isi Serial 2 yang dianggap kosong: spasi saja atau penanda kosong umum (`-`, `N/A`, `none`, ...). Dipakai klien dan server. */
export function isEmptySerial2(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed === '' || SERIAL2_EMPTY_PLACEHOLDERS.has(trimmed.toLowerCase());
}
