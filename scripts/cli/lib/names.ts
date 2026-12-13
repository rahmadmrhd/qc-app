// Validasi dan konversi nama yang diketik pengguna (nama modul, rute, halaman, migrasi). Regex KETAT: nama akan menjadi
// nama berkas dan identifier, jadi apa pun yang bukan huruf/angka/`-`/`_` ditolak (termasuk "..", "/", "\", spasi).
import { UsageError } from './types';

export interface Name {
  /** Kata-kata huruf kecil, mis. `['tambah', 'kolom']`. */
  words: string[];
  /** `tambah-kolom` */
  kebab: string;
  /** `tambah_kolom` */
  snake: string;
  /** `tambahKolom` */
  camel: string;
  /** `TambahKolom` */
  pascal: string;
}

// Mulai huruf; kata dipisah satu `-` atau `_`; tidak boleh berakhir/berawal/ganda pemisah.
const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*$/;

// Nama perangkat Windows tak boleh jadi nama berkas (CON.ts pun tidak dapat dibuat), ditambah folder yang berarti khusus.
const RESERVED = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`),
  'node_modules',
]);

export const NAME_MAX_LENGTH = 64;

/** Memecah `tambahKolom`, `TambahKolom`, `tambah-kolom`, `tambah_kolom` menjadi kata huruf kecil. Angka menempel ke kata sebelumnya. */
export function splitWords(raw: string): string[] {
  const words: string[] = [];
  for (const piece of raw.split(/[-_]/)) {
    if (piece === '') continue;
    for (const token of piece.match(/[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|[0-9]+/g) ?? []) {
      const last = words.length - 1;
      if (/^[0-9]+$/.test(token) && last >= 0 && words[last] !== undefined) {
        words[last] += token;
      } else {
        words.push(token.toLowerCase());
      }
    }
  }
  return words;
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export function toName(words: string[]): Name {
  return {
    words,
    kebab: words.join('-'),
    snake: words.join('_'),
    camel: words.map((word, i) => (i === 0 ? word : capitalize(word))).join(''),
    pascal: words.map(capitalize).join(''),
  };
}

/**
 * Memvalidasi nama masukan dan mengubahnya ke semua gaya. `label` dipakai pada pesan galat (mis. `nama modul`).
 * Melempar `UsageError` (kode keluar 2) bila nama tidak sah.
 */
export function parseName(
  raw: string | undefined,
  label: string,
  maxLength = NAME_MAX_LENGTH,
): Name {
  if (raw === undefined || raw === '') throw new UsageError(`${label} wajib diisi`);
  if (raw.length > maxLength) {
    throw new UsageError(
      `${label} terlalu panjang (${raw.length} karakter; maksimal ${maxLength})`,
    );
  }
  if (!NAME_PATTERN.test(raw)) {
    throw new UsageError(
      `${label} "${raw}" tidak sah: hanya huruf, angka, "-" dan "_" (diawali huruf; tanpa spasi, titik, atau garis miring)`,
    );
  }
  const name = toName(splitWords(raw));
  if (RESERVED.has(name.kebab) || RESERVED.has(name.snake)) {
    throw new UsageError(`${label} "${raw}" tidak boleh dipakai (nama cadangan sistem berkas)`);
  }
  return name;
}
