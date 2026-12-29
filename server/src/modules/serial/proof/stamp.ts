import { appError } from '@server/core/errors';
import { WIB_OFFSET_MS } from '@shared/wib';
import {
  ATLAS_SCALE,
  CELL_MARGIN,
  ELLIPSIS,
  type Glyph,
  loadGlyphs,
  MIDDLE_DOT,
  textUnits,
} from './font';
import { decodePngRgba, encodePngRgba } from './png';

/**
 * Cap foto bukti QC (rancangan 2026-11-16 §5.3 dan §6.3): footer hitam DITAMBAHKAN di bawah foto (isi foto tidak
 * tertutup) berisi teks putih (Poppins, `font.ts`). Ukurannya dibuat terbaca saat dicetak, TANPA nama orang dan TANPA
 * QR; foto yang lebih sempit dari 1600 px diperbesar dulu (keputusan pemilik 2026-12-26). Fungsi murni (tanpa basis data/jaringan) dan tanpa
 * dependensi gambar: `Bun.Image` hanya dipakai untuk membaca JPEG/PNG/WebP, mengubahnya ke PNG, dan menulis WebP.
 */

/** Data cap yang dibekukan saat Simpan (`serial_proof_photos.snapshot_json`). */
export interface ProofSnapshot {
  serial: string;
  brand: string;
  model: string;
  buCode: string;
  locationName: string;
  /** Hanya catatan internal: tidak pernah digambar pada cap. */
  actorName: string;
  actorTeam: 'qc' | 'service';
  /** Waktu Simpan menurut server (ISO UTC). */
  savedAt: string;
  /**
   * Hanya pada foto hasil unggah ulang (`serialProofs.replace`): waktu unggah ulang menurut server (ISO UTC) dan nama
   * pengunggah ulang (catatan internal); waktunya menambah satu baris terakhir pada cap.
   */
  reupload?: { at: string; byName: string };
  /**
   * Tinggi footer (piksel) pada berkas `done`, untuk memotong cap lama saat cap diperbarui. Tiada = dicap sebelum
   * 2026-12-26, tingginya dihitung `legacyFooterHeight`.
   */
  footer?: number;
  /** `STAMP_LAYOUT_VERSION` berkas `done`; lain (atau tiada) = tata letak lama, "Perbarui cap foto" mencapnya ulang. */
  layout?: number;
  /**
   * Versi sebelum "Perbarui cap foto", terlama lebih dulu; berkasnya tetap disimpan sebagai riwayat. `at` = saat
   * digantikan (ISO UTC), `footer` = tinggi footernya (versi pertama adalah sumber setiap cap ulang).
   */
  previous?: { fileId: string; at: string; footer: number }[];
}

/** Versi tata letak cap; naikkan tiap tampilan cap berubah. 2 = tanpa QR, foto kecil diperbesar. */
export const STAMP_LAYOUT_VERSION = 2;

/**
 * Batas piksel gambar yang diproses (4,2 juta, setara 2048 x 2048; browser selalu mengirim sisi <= 1600); lebih dari ini
 * ditolak SEBELUM menginflate/mengalokasikan, di unggahan DAN di `stampPhoto`. Menggambar cap memegang beberapa salinan
 * RGBA penuh sekaligus (+~110 MB pada 4,2 MP; terukur +595 MB pada 36 MP), jadi batas ini yang menjaga puncak memori di
 * bawah `mem_limit` `qc-app` (256 MB).
 */
export const PROOF_MAX_PIXELS = 4_200_000;
/** Sisi terpanjang yang diterima (piksel); gambar sangat lebar/tinggi membuat kanvas cap (footer menurut LEBAR) membengkak. */
export const PROOF_MAX_SIDE = 4000;
/** Batas luas kanvas hasil (gambar + footer), dalam piksel: 1,5 x `PROOF_MAX_PIXELS`. Ini yang menahan puncak memori cap. */
export const PROOF_MAX_CANVAS_PIXELS = 6_300_000;
/** Pesan galat ukuran (deterministik: bukan gangguan sementara). */
export const PROOF_TOO_LARGE_MESSAGE = 'Dimensi gambar terlalu besar';
/** Kualitas WebP tetap. */
export const PROOF_WEBP_QUALITY = 85;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const TEAM_LABEL = { qc: 'QC', service: 'Servis' } as const;

/**
 * Teks aman untuk font: huruf Latin bersandi dilipat ke huruf dasar (NFD), karakter kontrol dan pengatur arah teks
 * dibuang, karakter lain di luar ASCII cetak menjadi `?` (satu per titik kode), spasi beruntun diringkas.
 */
export function foldForStamp(text: string): string {
  let out = '';
  for (const char of text.normalize('NFD')) {
    const code = char.codePointAt(0) as number;
    if (code >= 0x300 && code <= 0x36f) continue; // tanda gabung hasil dekomposisi
    // kontrol C0/C1, DEL, pemisah baris/paragraf, pengatur arah dan lebar-nol
    if (
      code < 0x20 ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029 ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2060 && code <= 0x206f) ||
      code === 0xfeff
    ) {
      continue;
    }
    out += code <= 0x7e ? char : '?';
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

/** Tanggal-jam WIB dari ISO UTC, mis. `16 Nov 2026 14:32`; ISO tak sah = `-`. */
function wibStamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '-';
  const d = new Date(ms + WIB_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** `snapshot.reupload` yang sah (waktu dan nama berupa teks), selain itu `null` (data lama/rusak tak menambah baris). */
function reuploadOf(
  snapshot: Pick<ProofSnapshot, 'reupload'>,
): { at: string; byName: string } | null {
  const value = snapshot.reupload as { at?: unknown; byName?: unknown } | undefined | null;
  return value && typeof value.at === 'string' && typeof value.byName === 'string'
    ? { at: value.at, byName: value.byName }
    : null;
}

/**
 * Isi cap: SN, merk + tipe, BU + lokasi, waktu Simpan, dan waktu unggah ulang (hanya foto unggah ulang). Isian dilipat
 * lewat `foldForStamp`; pelipatan baris menurut lebar dilakukan `wrapStampLine`.
 */
export function stampLines(snapshot: ProofSnapshot): string[] {
  const f = foldForStamp;
  const reupload = reuploadOf(snapshot);
  return [
    `SN: ${f(snapshot.serial)}`,
    `${f(snapshot.brand)} ${f(snapshot.model)}`.trim(),
    `${f(snapshot.buCode)} ${MIDDLE_DOT} ${f(snapshot.locationName)}`,
    `Disimpan ${wibStamp(snapshot.savedAt)} WIB (${TEAM_LABEL[snapshot.actorTeam]})`,
    ...(reupload ? [`Diunggah ulang ${wibStamp(reupload.at)} WIB`] : []),
  ];
}

/** Lebar acuan terbesar: gambar yang lebih lebar memakai ukuran cap yang sama, supaya kanvas tidak membengkak. */
const STAMP_REFERENCE_WIDTH = 1600;
/** Tiap isian cap paling banyak dua baris; lima isian = sepuluh baris. */
const ROWS_PER_LINE = 2;
const MAX_ROWS = 5 * ROWS_PER_LINE;
/** Tinggi satu baris teks dalam satuan skala (tanpa celah antarbaris 2 satuan). */
const ROW_HEIGHT = 9;

/** Skala cap menurut lebar gambar: sekitar 40 karakter selebar foto, terbaca saat foto dicetak 8 cm. */
export function stampScale(width: number): number {
  return Math.max(1, Math.floor(Math.min(width, STAMP_REFERENCE_WIDTH) / 200));
}

function textHeight(rows: number, s: number): number {
  return rows === 0 ? 0 : rows * ROW_HEIGHT * s + (rows - 1) * 2 * s;
}

/** Tinggi footer TERBESAR untuk gambar selebar `width` (semua isian terlipat); dasar batas ukuran sebelum menggambar. */
export function maxFooterHeight(width: number): number {
  const s = stampScale(width);
  return 2 * 3 * s + textHeight(MAX_ROWS, s);
}

/** Tinggi footer foto yang dicap sebelum 2026-12-26 (tanpa `snapshot.footer`): empat baris, lima pada foto unggah ulang. */
export function legacyFooterHeight(
  width: number,
  snapshot: Pick<ProofSnapshot, 'reupload'>,
): number {
  const s = Math.max(1, Math.round(width / 400));
  return 2 * 3 * s + textHeight(reuploadOf(snapshot) ? 5 : 4, s);
}

/**
 * Galat ukuran gambar (atau `null` bila boleh diproses), dihitung dari lebar/tinggi header SEBELUM alokasi apa pun:
 * sisi terpanjang <= `PROOF_MAX_SIDE`, luas <= `PROOF_MAX_PIXELS`, dan luas kanvas terbesar (lebar x (tinggi + footer))
 * <= `PROOF_MAX_CANVAS_PIXELS`. Dipakai unggah, `stampPhoto`, dan keputusan boleh-tidaknya "Coba lagi".
 */
export function proofSizeError(width: number, height: number): string | null {
  if (width > PROOF_MAX_SIDE || height > PROOF_MAX_SIDE) return PROOF_TOO_LARGE_MESSAGE;
  if (width * height > PROOF_MAX_PIXELS) return PROOF_TOO_LARGE_MESSAGE;
  if (width * (height + maxFooterHeight(width)) > PROOF_MAX_CANVAS_PIXELS) {
    return PROOF_TOO_LARGE_MESSAGE;
  }
  return null;
}

/** Melempar `VALIDATION` bila ukuran melebihi batas (header sebelum dekode, dan hasil dekode sebelum alokasi kanvas). */
export function assertProofSize(width: number, height: number): void {
  const message = proofSizeError(width, height);
  if (message !== null) throw appError('VALIDATION', message);
}

/** Luas foto hasil perbesaran; lebih kecil dari `PROOF_MAX_PIXELS` karena perbesaran menahan dua salinan piksel. */
export const PROOF_MAX_UPSCALED_PIXELS = 2_600_000;

/**
 * Ukuran foto sebelum dicap: yang lebih sempit dari 1600 px diperbesar (rasio tetap) sejauh batas sisi, luas foto, dan
 * luas kanvas mengizinkan; foto yang sudah cukup lebar tak diubah.
 */
export function upscaledSize(width: number, height: number): { width: number; height: number } {
  let next = Math.min(
    STAMP_REFERENCE_WIDTH,
    Math.floor((PROOF_MAX_SIDE * width) / height),
    Math.floor(Math.sqrt((PROOF_MAX_UPSCALED_PIXELS * width) / height)),
  );
  for (; next > width; next--) {
    const scaled = Math.max(1, Math.round((height * next) / width));
    if (proofSizeError(next, scaled) === null) return { width: next, height: scaled };
  }
  return { width, height };
}

/** Jumlah karakter terbanyak dari awal `chars` yang lebarnya <= `maxUnits` (piksel atlas). */
function fitCount(chars: readonly string[], maxUnits: number): number {
  let used = 0;
  let count = 0;
  for (const char of chars) {
    used += textUnits(char);
    if (used > maxUnits) break;
    count++;
  }
  return count;
}

/** Memotong baris agar muat `maxUnits` (piksel atlas); yang terpotong diakhiri elipsis. */
export function fitStampLine(line: string, maxUnits: number): string {
  if (textUnits(line) <= maxUnits) return line;
  const room = maxUnits - textUnits(ELLIPSIS);
  if (room < 0) return '';
  const chars = [...line];
  return `${chars.slice(0, fitCount(chars, room)).join('')}${ELLIPSIS}`;
}

/** Melipat satu isian per kata menjadi paling banyak dua baris; kata yang terlalu panjang dipenggal, sisanya elipsis. */
export function wrapStampLine(line: string, maxUnits: number): string[] {
  if (textUnits(line) <= maxUnits) return [line];
  const chars = [...line];
  const count = fitCount(chars, maxUnits);
  if (count === 0) return [];
  const space = chars.lastIndexOf(' ', count);
  const cut = space > 0 ? space : count;
  return [
    chars.slice(0, cut).join(''),
    fitStampLine(chars.slice(cut).join('').trimStart(), maxUnits),
  ];
}

interface StampLayout {
  scale: number;
  rows: string[];
  height: number;
}

function layoutStamp(width: number, lines: readonly string[]): StampLayout {
  const scale = stampScale(width);
  const pad = 3 * scale;
  const maxUnits = ((width - 2 * pad) * ATLAS_SCALE) / scale;
  const rows = lines.flatMap((line) => wrapStampLine(line, maxUnits));
  return { scale, rows, height: 2 * pad + textHeight(rows.length, scale) };
}

/** Mengisi persegi buram satu warna (0 = hitam, 255 = putih). */
function fillRect(
  rgba: Uint8Array,
  width: number,
  rect: { x: number; y: number; w: number; h: number },
  value: number,
): void {
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    let index = (y * width + rect.x) * 4;
    for (let x = 0; x < rect.w; x++, index += 4) {
      rgba[index] = value;
      rgba[index + 1] = value;
      rgba[index + 2] = value;
      rgba[index + 3] = 255;
    }
  }
}

/** Menempel satu glyph putih di atas latar hitam; sel yang bertumpuk memakai nilai paling terang. */
function drawGlyph(rgba: Uint8Array, width: number, left: number, top: number, glyph: Glyph): void {
  for (let y = 0; y < glyph.height; y++) {
    for (let x = 0; x < glyph.width; x++) {
      const value = glyph.pixels[y * glyph.width + x] as number;
      const px = left + x;
      if (value === 0 || px < 0 || px >= width) continue;
      const index = ((top + y) * width + px) * 4;
      if (value <= (rgba[index] as number)) continue;
      rgba[index] = value;
      rgba[index + 1] = value;
      rgba[index + 2] = value;
    }
  }
}

/** Menggambar footer ke `rgba` mulai baris `top`: latar hitam, teks putih. */
function drawFooter(
  rgba: Uint8Array,
  width: number,
  top: number,
  layout: StampLayout,
  glyphOf: (char: string) => Glyph,
): void {
  const { scale: s, rows, height } = layout;
  const pad = 3 * s;
  fillRect(rgba, width, { x: 0, y: top, w: width, h: height }, 0);
  rows.forEach((text, rowIndex) => {
    const baseY = top + pad + rowIndex * (ROW_HEIGHT + 2) * s;
    let units = -CELL_MARGIN;
    for (const char of text) {
      const left = pad + Math.round((units * s) / ATLAS_SCALE);
      drawGlyph(rgba, width, left, baseY, glyphOf(char));
      units += textUnits(char);
    }
  });
}

/** Piksel transparan dilebur ke latar putih (cap dan WebP keluaran selalu buram). */
function flattenOnWhite(rgba: Uint8Array): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = rgba[i + 3] as number;
    if (alpha === 255) continue;
    for (let c = 0; c < 3; c++) {
      rgba[i + c] = Math.round(((rgba[i + c] as number) * alpha + 255 * (255 - alpha)) / 255);
    }
    rgba[i + 3] = 255;
  }
}

function unreadable(): never {
  throw appError('VALIDATION', 'Berkas bukan gambar yang dapat diproses');
}

/** Piksel foto tanpa `crop` baris terbawah (footer lama). */
async function decodePhoto(png: Uint8Array, maxPixels: number, crop: number) {
  const source = await decodePngRgba(png, maxPixels);
  const height = source.height - crop;
  if (height < 1) return unreadable();
  // Dimensi hasil dekode dapat berbeda dari header (mis. orientasi EXIF menukar lebar/tinggi): periksa sebelum kanvas.
  assertProofSize(source.width, height);
  return { width: source.width, height, rgba: source.rgba.subarray(0, source.width * height * 4) };
}

/**
 * Membubuhkan cap. Masukan JPEG/PNG/WebP (apa pun lainnya, termasuk sampah, `VALIDATION`); gambar melebihi
 * `PROOF_MAX_PIXELS` ditolak dari header tanpa decode. Keluaran WebP tanpa metadata dengan tinggi = tinggi foto + footer.
 * `cropFooter` = tinggi footer lama yang dipotong lebih dulu (memperbarui cap foto yang sudah bercap).
 */
export async function stampPhoto(input: {
  bytes: Uint8Array;
  snapshot: ProofSnapshot;
  cropFooter?: number;
}): Promise<{
  bytes: Uint8Array;
  mime: 'image/webp';
  width: number;
  height: number;
  footer: number;
}> {
  const crop = input.cropFooter ?? 0;
  let meta: { width: number; height: number; format: string };
  try {
    meta = await new Bun.Image(input.bytes).metadata();
  } catch {
    return unreadable();
  }
  if (meta.format !== 'jpeg' && meta.format !== 'png' && meta.format !== 'webp')
    return unreadable();
  if (meta.width < 1 || meta.height - crop < 1) return unreadable();
  assertProofSize(meta.width, meta.height - crop);
  const maxPixels = crop > 0 ? PROOF_MAX_CANVAS_PIXELS : PROOF_MAX_PIXELS;
  let png: Uint8Array;
  try {
    // Buang sisa cap sebelumnya dulu agar puncak memori tak bergantung pada kapan GC berjalan.
    Bun.gc(true);
    png = await new Bun.Image(input.bytes, { maxPixels }).png().bytes();
  } catch {
    return unreadable();
  }
  let photo = await decodePhoto(png, maxPixels, crop);
  const size = upscaledSize(photo.width, photo.height);
  if (size.width !== photo.width) {
    // `Bun.Image` tak menerima piksel mentah: potongan foto dikodekan dulu, baru diperbesar.
    const cropped = await encodePngRgba(photo);
    // Buang piksel lama sebelum memperbesar: batas memori kontainer 256 MB.
    photo = { width: 0, height: 0, rgba: new Uint8Array(0) };
    Bun.gc(true);
    photo = await decodePhoto(
      await new Bun.Image(cropped).resize(size.width, size.height).png().bytes(),
      PROOF_MAX_PIXELS,
      0,
    );
  }
  flattenOnWhite(photo.rgba);
  const layout = layoutStamp(photo.width, stampLines(input.snapshot));
  const width = photo.width;
  const height = photo.height + layout.height;
  const rgba = new Uint8Array(width * height * 4);
  rgba.set(photo.rgba, 0);
  drawFooter(rgba, width, photo.height, layout, await loadGlyphs(layout.scale));
  const stamped = await encodePngRgba({ width, height, rgba });
  let webp: Uint8Array;
  try {
    webp = await new Bun.Image(stamped, { maxPixels: PROOF_MAX_CANVAS_PIXELS })
      .webp({ quality: PROOF_WEBP_QUALITY })
      .bytes();
  } catch {
    return unreadable();
  }
  return { bytes: webp, mime: 'image/webp', width, height, footer: layout.height };
}
