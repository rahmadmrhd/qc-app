import { FILE_SCHEME } from './files';

/** Batas field item (PRD FI7). */
export const ITEM_LIMITS = {
  brand: 60,
  model: 100,
  alias: 100,
  aliases: 10,
  accessoryName: 100,
  accessoryQty: 999,
  accessories: 30,
  attachments: 10,
  /** Batas panjang JSON per kolom sheet (sel Sheets maks. 50.000 karakter). */
  jsonCell: 40_000,
} as const;

/**
 * Kunci pencocokan: huruf kecil, semua karakter selain huruf dan angka menjadi satu spasi, tepi dirapikan.
 * Dipakai untuk keunikan (merk+tipe, nama lain), pencarian, dan auto-suggest.
 */
const KEY_CHAR_PATTERN = /[\p{L}\p{N}\p{M}]/u;

/** Huruf, angka, atau tanda gabung dari aksara mana pun (Latin, CJK, Arab, Thai, Kiril, ...). */
export function isKeyChar(ch: string): boolean {
  return KEY_CHAR_PATTERN.test(ch);
}

function isAsciiDigitAt(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) return false;
  const code = text.charCodeAt(index);
  return code >= 48 && code <= 57;
}

export function normalizeKey(text: string): string {
  return normalizeWith(text, false);
}

/**
 * Kunci TIPE item (keputusan pemilik 2026-12-13): seperti `normalizeKey` tetapi mempertahankan `+` di mana pun
 * (`U6+`, `RB5009UG+S+IN`, `U-POE++`) dan `.` hanya bila berada di antara dua angka (`2.5G`); `-` dan spasi tetap
 * hanya pemisah; spasi sebelum `+` dirapatkan (`U-POE +` = `U-POE+`, keputusan 2026-12-14).
 * `normalizeKey` TIDAK berubah (dipakai merk, customer, Postel, dst.).
 */
export function normalizeModelKey(text: string): string {
  return normalizeWith(text, true);
}

function normalizeWith(text: string, model: boolean): string {
  const lower = text.toLowerCase();
  let result = '';
  let pendingSpace = false;
  // Mode tipe: spasi SEBELUM `+` dibuang (`u poe +` = `u poe+`, `u poe + +` = `u poe++`). Spasi sesudah `+` tetap
  // pemisah (`u poe+ 5 pcs` pada baris catatan).
  for (let i = 0; i < lower.length; i++) {
    const code = lower.charCodeAt(i);
    let chunk: string;
    let keep: boolean;
    if (code < 128) {
      // Jalur cepat ASCII (tanpa regex Unicode): hanya a-z dan 0-9 yang huruf/angka.
      keep = (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
      if (!keep && model) {
        // `+` bermakna di mana pun; `.` hanya di antara dua angka.
        if (code === 43) keep = true;
        else if (code === 46) keep = isAsciiDigitAt(lower, i - 1) && isAsciiDigitAt(lower, i + 1);
      }
      chunk = lower.charAt(i);
    } else {
      // Satu titik kode (pasangan surrogate utuh dibaca bersama, seperti iterasi `for...of`).
      const next = i + 1 < lower.length ? lower.charCodeAt(i + 1) : 0;
      const pair = code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
      chunk = pair ? lower.slice(i, i + 2) : lower.charAt(i);
      if (pair) i++;
      keep = isKeyChar(chunk);
    }
    if (keep) {
      if (pendingSpace && result !== '' && !(model && chunk === '+')) result += ' ';
      result += chunk;
      pendingSpace = false;
    } else {
      pendingSpace = true;
    }
  }
  return result;
}

export function itemKey(brand: string, model: string): string {
  return `${normalizeKey(brand)} ${normalizeModelKey(model)}`.trim();
}

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);

/** CRLF dan CR sendirian menjadi LF agar perbandingan dan penyimpanan konsisten. */
export function normalizeNewlines(text: string): string {
  return text
    .split(CR + LF)
    .join(LF)
    .split(CR)
    .join(LF);
}

/** Hash FNV-1a 32-bit (8 digit heksa); hanya untuk deteksi perubahan di audit, bukan kriptografi. */
export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function isRefIdChar(ch: string): boolean {
  return (
    (ch >= 'a' && ch <= 'z') ||
    (ch >= 'A' && ch <= 'Z') ||
    (ch >= '0' && ch <= '9') ||
    ch === '_' ||
    ch === '-'
  );
}

/**
 * Id dari setiap kemunculan "<skema><id>" (mis. "qcfile:" atau "drive:") di Markdown: bentuk apa pun yang
 * dirender (judul, kurung sudut, gaya referensi); unik, urutan kemunculan. Sengaja longgar: klaim berlebih
 * berarti simpan ditolak (aman), klaim kurang berarti berkas milik entitas lain bisa lolos.
 */
export function extractRefs(markdown: string, scheme: string): string[] {
  const found: string[] = [];
  let from = 0;
  while (from < markdown.length) {
    const at = markdown.indexOf(scheme, from);
    if (at < 0) break;
    let end = at + scheme.length;
    while (end < markdown.length && isRefIdChar(markdown.charAt(end))) end++;
    const id = markdown.slice(at + scheme.length, end);
    const before = at > 0 ? markdown.charAt(at - 1) : '';
    const boundary = before === '' || !isRefIdChar(before);
    if (boundary && id !== '' && !found.includes(id)) found.push(id);
    from = Math.max(end, at + 1);
  }
  return found;
}

export function extractFileRefs(markdown: string): string[] {
  return extractRefs(markdown, FILE_SCHEME);
}
