import { markdownToPlain } from '@shared/markdown-plain';
import {
  FORBIDDEN_QC_FIELD_KEYS,
  hasNote,
  PASSFAIL_NO,
  PASSFAIL_YES,
  passfailDisplay,
  type QcAnswers,
  type QcFormField,
  qcNoteKey,
} from '@shared/qc-form';
import {
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import { encode } from 'uqr';

/** Penghasil PDF murni (tanpa DB/jaringan) untuk hasil form QC Serial Number. Font Helvetica bawaan (WinAnsi). */

export interface QcPdfPhoto {
  bytes: Uint8Array;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  label: string;
}

export interface QcPdfInput {
  /** Logo BU untuk kop; tanpa logo = kop berisi judul saja. */
  logo?: { bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' };
  formName: string;
  fields: readonly QcFormField[];
  answers: QcAnswers;
  verdict: 'pass' | 'fail';
  failNote: string;
  /** 1 atau 2 Serial Number (pair). */
  serials: string[];
  itemLabel: string;
  buLabel: string;
  /** Perpindahan BU pada cek ulang: bila terisi, baris BU menampilkan `<from> -> <to>`. */
  buMove?: { from: string; to: string };
  locationLabel: string;
  /** YYYY-MM-DD */
  testDate: string;
  publicUrl: string;
  photos: QcPdfPhoto[];
  /** Jumlah foto bukti yang gagal diproses atau berkasnya hilang dari penyimpanan (dicatat di lampiran). */
  unavailablePhotoCount?: number;
}

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 40;
const CONTENT_W = PAGE_W - 2 * MARGIN;
const FOOTER_Y = 22;
const BOTTOM = 48;
const QR_SIZE = 84;
const QR_QUIET = 4;
const LOGO_MAX_W = 130;
const LOGO_MAX_H = 48;
const LEFT_W = CONTENT_W - QR_SIZE - 14;

const BLACK = rgb(0.1, 0.1, 0.1);
const GREY = rgb(0.45, 0.45, 0.45);
const LINE = rgb(0.8, 0.8, 0.8);
const GREEN = rgb(0.09, 0.5, 0.2);
const RED = rgb(0.75, 0.1, 0.1);

const BIDI = /[\u202a-\u202e\u2066-\u2069\u061c\u200e\u200f]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: sengaja membuang karakter kontrol
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g;

/** Teks aman untuk font WinAnsi: tanpa kontrol/bidi, karakter di luar WinAnsi menjadi '?'. Baris baru dipertahankan. */
function makeSanitizer(font: PDFFont): (text: string) => string {
  const supported = new Set(font.getCharacterSet());
  return (text) => {
    const cleaned = text.replace(/\r\n?/g, '\n').replace(BIDI, '').replace(CONTROL, ' ');
    let out = '';
    for (const ch of cleaned) {
      const cp = ch.codePointAt(0) ?? 0;
      if (ch === '\n' || ch === ' ') out += ch;
      else if (cp === 0xa0) out += ' ';
      else out += supported.has(cp) ? ch : '?';
    }
    return out;
  };
}

const widthCaches = new WeakMap<PDFFont, Map<number, Map<string, number>>>();

function charWidthOf(font: PDFFont, size: number, ch: string): number {
  let bySize = widthCaches.get(font);
  if (!bySize) {
    bySize = new Map();
    widthCaches.set(font, bySize);
  }
  let byChar = bySize.get(size);
  if (!byChar) {
    byChar = new Map();
    bySize.set(size, byChar);
  }
  let w = byChar.get(ch);
  if (w === undefined) {
    w = font.widthOfTextAtSize(ch, size);
    byChar.set(ch, w);
  }
  return w;
}

/**
 * Pemecah kata panjang sekali jalan (O(L)): menjumlahkan lebar per karakter ter-cache lalu mencocokkan tepat sekali
 * dengan `widthOfTextAtSize` per baris agar akurat terhadap kerning tanpa beban O(L^3).
 */
function splitLongWord(
  word: string,
  font: PDFFont,
  size: number,
  width: number,
  lines: string[],
): string {
  let start = 0;
  while (start < word.length) {
    let acc = 0;
    let end = start;
    while (end < word.length) {
      const cw = charWidthOf(font, size, word.charAt(end));
      if (end > start && acc + cw > width) break;
      acc += cw;
      end++;
    }
    let len = Math.max(1, end - start);
    while (len > 1 && font.widthOfTextAtSize(word.slice(start, start + len), size) > width) {
      len--;
    }
    while (
      start + len < word.length &&
      font.widthOfTextAtSize(word.slice(start, start + len + 1), size) <= width
    ) {
      len++;
    }
    if (start + len >= word.length) return word.slice(start);
    lines.push(word.slice(start, start + len));
    start += len;
  }
  return '';
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let current = '';
    for (const word of paragraph.split(/ +/)) {
      if (!word) continue;
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      current = '';
      if (font.widthOfTextAtSize(word, size) <= width) {
        current = word;
      } else {
        current = splitLongWord(word, font, size, width, lines);
      }
    }
    lines.push(current);
  }
  return lines;
}

/** Judul maks. `maxLines` baris; yang lebih panjang dipotong dengan "...". */
function fitTitleLines(
  formName: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  maxLines = 3,
): string[] {
  const fullLines = wrap(formName, font, size, maxWidth);
  if (fullLines.length <= maxLines) return fullLines;
  let lo = 0;
  let hi = formName.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const candidate = `${formName.slice(0, mid).trimEnd()}...`;
    if (wrap(candidate, font, size, maxWidth).length <= maxLines) lo = mid;
    else hi = mid - 1;
  }
  return wrap(`${formName.slice(0, lo).trimEnd()}...`, font, size, maxWidth).slice(0, maxLines);
}

function answerText(field: QcFormField, answers: QcAnswers): string {
  if (FORBIDDEN_QC_FIELD_KEYS.has(field.key) || !Object.hasOwn(answers, field.key)) return '-';
  const v: unknown = answers[field.key];
  if (Array.isArray(v)) {
    const items = v.filter(
      (item): item is string => typeof item === 'string' && item.trim() !== '',
    );
    return items.length === 0 ? '-' : items.join(', ');
  }
  if (typeof v !== 'string' || v.trim() === '') return '-';
  if (field.type === 'number' && field.unit) return `${v} ${field.unit}`;
  if (field.type === 'passfail') return passfailDisplay(field, v);
  if (field.type === 'textarea') return markdownToPlain(v).text.trim() || '-';
  return v;
}

/** Catatan isian Yes/No sebagai teks polos (Markdown dihaluskan); kosong bila tak ada. */
function noteText(field: QcFormField, answers: QcAnswers): string {
  if (!hasNote(field)) return '';
  const key = qcNoteKey(field.key);
  if (!Object.hasOwn(answers, key)) return '';
  const v: unknown = answers[key];
  return typeof v === 'string' ? markdownToPlain(v).text.trim() : '';
}

/** Luas maksimum logo beserta alas putihnya, sebagai bagian luas modul QR; `ecc: 'H'` memulihkan sampai 30%. */
const QR_LOGO_AREA = 0.15;
const QR_LOGO_PAD = 2;

function drawQr(
  page: PDFPage,
  text: string,
  x: number,
  yTop: number,
  size: number,
  logo: PDFImage | null,
): void {
  const matrix = encode(text, { border: 0, ecc: 'H' }).data;
  const n = matrix.length;
  const cell = size / (n + 2 * QR_QUIET);
  page.drawRectangle({ x, y: yTop - size, width: size, height: size, color: rgb(1, 1, 1) });
  for (let r = 0; r < n; r++) {
    const row = matrix[r] ?? [];
    for (let c = 0; c < n; c++) {
      if (!row[c]) continue;
      page.drawRectangle({
        x: x + (c + QR_QUIET) * cell,
        y: yTop - (r + QR_QUIET + 1) * cell,
        width: cell + 0.2,
        height: cell + 0.2,
        color: BLACK,
      });
    }
  }
  if (!logo) return;
  // Alas = logo + bantalan; luasnya (w + 2p)(h + 2p) tak melebihi bujur sangkar bersisi `side`.
  const side = Math.sqrt(QR_LOGO_AREA) * n * cell;
  const fit = (side - 2 * QR_LOGO_PAD) / Math.max(logo.width, logo.height);
  const w = logo.width * fit;
  const h = logo.height * fit;
  const cx = x + size / 2;
  const cy = yTop - size / 2;
  page.drawRectangle({
    x: cx - w / 2 - QR_LOGO_PAD,
    y: cy - h / 2 - QR_LOGO_PAD,
    width: w + 2 * QR_LOGO_PAD,
    height: h + 2 * QR_LOGO_PAD,
    color: rgb(1, 1, 1),
  });
  page.drawImage(logo, { x: cx - w / 2, y: cy - h / 2, width: w, height: h });
}

export async function renderQcPdf(input: QcPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedStandardFont(StandardFonts.Helvetica);
  const bold = await doc.embedStandardFont(StandardFonts.HelveticaBold);
  const clean = makeSanitizer(font);

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  const text = (t: string, x: number, yy: number, size: number, f: PDFFont, color: RGB = BLACK) =>
    page.drawText(t, { x, y: yy, size, font: f, color });
  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
  };
  const ensure = (h: number) => {
    if (y - h < BOTTOM) newPage();
  };

  // Kop: logo BU di kiri, judul form di sebelahnya, lalu garis selebar halaman. Logo yang tak terbaca dilewati.
  const cleanFormName = clean(input.formName).replace(/\n/g, ' ').trim();
  let logo: Awaited<ReturnType<typeof doc.embedPng>> | null = null;
  if (input.logo) {
    try {
      logo =
        input.logo.mime === 'image/png'
          ? await doc.embedPng(input.logo.bytes)
          : await doc.embedJpg(input.logo.bytes);
    } catch {
      logo = null;
    }
  }
  const logoScale = logo ? Math.min(LOGO_MAX_W / logo.width, LOGO_MAX_H / logo.height) : 0;
  const logoW = logo ? logo.width * logoScale : 0;
  const logoH = logo ? logo.height * logoScale : 0;
  const titleX = MARGIN + (logo ? logoW + 16 : 0);
  const titleLines = fitTitleLines(cleanFormName, bold, 16, PAGE_W - MARGIN - titleX);
  const headH = Math.max(logoH, titleLines.length * 19);
  if (logo) {
    page.drawImage(logo, {
      x: MARGIN,
      y: y - (headH + logoH) / 2,
      width: logoW,
      height: logoH,
    });
  }
  let titleY = y - (headH - titleLines.length * 19) / 2;
  for (const l of titleLines) {
    titleY -= 19;
    text(l, titleX, titleY + 5, 16, bold);
  }
  y -= headH + 10;
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: PAGE_W - MARGIN, y },
    thickness: 1.2,
    color: BLACK,
  });
  const qrTop = y - 12;
  drawQr(
    page,
    clean(input.publicUrl).replace(/\n/g, ''),
    PAGE_W - MARGIN - QR_SIZE,
    qrTop,
    QR_SIZE,
    logo,
  );

  // Verdict box (`failNote` tidak dipotong diam-diam; mengalir ke halaman berikutnya bila panjang)
  const pass = input.verdict === 'pass';
  const color = pass ? GREEN : RED;
  const fill = pass ? rgb(0.9, 0.97, 0.92) : rgb(0.99, 0.91, 0.91);
  const noteLines =
    !pass && input.failNote.trim() ? wrap(clean(input.failNote), font, 10, LEFT_W - 20) : [];
  y -= 12;
  if (noteLines.length === 0) {
    const boxH = 34;
    page.drawRectangle({
      x: MARGIN,
      y: y - boxH,
      width: LEFT_W,
      height: boxH,
      color: fill,
      borderColor: color,
      borderWidth: 1.2,
    });
    text(pass ? 'LOLOS' : 'TIDAK LOLOS', MARGIN + 10, y - 24, 18, bold, color);
    y -= boxH + 14;
  } else {
    const firstCap = Math.max(1, Math.floor((y - BOTTOM - 40) / 12));
    const firstChunk = noteLines.slice(0, firstCap);
    const firstH = 34 + firstChunk.length * 12 + 6;
    page.drawRectangle({
      x: MARGIN,
      y: y - firstH,
      width: LEFT_W,
      height: firstH,
      color: fill,
      borderColor: color,
      borderWidth: 1.2,
    });
    text('TIDAK LOLOS', MARGIN + 10, y - 24, 18, bold, color);
    let ny = y - 40;
    for (const l of firstChunk) {
      text(l, MARGIN + 10, ny, 10, font, BLACK);
      ny -= 12;
    }
    y -= firstH + 14;
    let idx = firstChunk.length;
    while (idx < noteLines.length) {
      newPage();
      const cap = Math.max(1, Math.floor((y - BOTTOM - 18) / 12));
      const chunk = noteLines.slice(idx, idx + cap);
      const contH = chunk.length * 12 + 16;
      page.drawRectangle({
        x: MARGIN,
        y: y - contH,
        width: LEFT_W,
        height: contH,
        color: fill,
        borderColor: color,
        borderWidth: 1.2,
      });
      let cy = y - 16;
      for (const l of chunk) {
        text(l, MARGIN + 10, cy, 10, font, BLACK);
        cy -= 12;
      }
      y -= contH + 14;
      idx += chunk.length;
    }
  }

  // Summary
  const buText =
    input.buMove && input.buMove.from.trim() !== '' && input.buMove.to.trim() !== ''
      ? `${input.buMove.from} -> ${input.buMove.to}`
      : input.buLabel;
  const summary: [string, string][] = [
    ...input.serials.map((s, i): [string, string] => [
      input.serials.length > 1 ? `Serial Number ${i + 1}` : 'Serial Number',
      clean(s),
    ]),
    ['Tipe', clean(input.itemLabel)],
    ['BU', clean(buText)],
    ['Lokasi', clean(input.locationLabel)],
    ['Tanggal uji', clean(input.testDate)],
  ];
  for (const [k, v] of summary) {
    const lines = wrap(v, bold, 10, LEFT_W - 110);
    ensure(14);
    text(k, MARGIN, y - 10, 10, font);
    for (const l of lines) {
      ensure(14);
      text(l, MARGIN + 110, y - 10, 10, bold);
      y -= 14;
    }
  }
  if (doc.getPageCount() === 1) {
    y = Math.min(y, qrTop - QR_SIZE - 6);
  }
  y -= 10;

  // Answer table
  const LABEL_W = 190;
  const ANSWER_X = MARGIN + LABEL_W + 10;
  const ANSWER_W = CONTENT_W - LABEL_W - 10;
  const LH = 12;

  for (const field of input.fields) {
    if (field.type === 'section') {
      const lines = wrap(clean(field.label), bold, 11, CONTENT_W);
      ensure(34);
      y -= 8;
      for (const l of lines) {
        ensure(LH + 4);
        y -= 14;
        text(l, MARGIN, y, 11, bold);
      }
      y -= 3;
      page.drawLine({
        start: { x: MARGIN, y },
        end: { x: MARGIN + CONTENT_W, y },
        thickness: 0.8,
        color: GREY,
      });
      y -= 2;
      continue;
    }
    const label = wrap(clean(field.label), font, 9.5, LABEL_W);
    const raw = answerText(field, input.answers);
    const note = noteText(field, input.answers);
    const rawStored = Object.hasOwn(input.answers, field.key)
      ? input.answers[field.key]
      : undefined;
    const answer = wrap(
      clean(note === '' ? raw : `${raw}\n${field.noteLabel?.trim() || 'Catatan'}: ${note}`),
      font,
      9.5,
      ANSWER_W,
    );
    const total = Math.max(label.length, answer.length);
    const resultColor =
      field.type === 'passfail'
        ? rawStored === PASSFAIL_YES
          ? GREEN
          : rawStored === PASSFAIL_NO
            ? RED
            : BLACK
        : BLACK;
    const answerFont = field.type === 'passfail' && raw !== '-' ? bold : font;
    ensure(LH + 8);
    y -= 4;
    for (let i = 0; i < total; i++) {
      ensure(LH + 2);
      y -= LH;
      const l = label[i];
      const a = answer[i];
      if (l !== undefined) text(l, MARGIN, y, 9.5, font);
      if (a !== undefined) text(a, ANSWER_X, y, 9.5, answerFont, resultColor);
    }
    y -= 4;
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: MARGIN + CONTENT_W, y },
      thickness: 0.4,
      color: LINE,
    });
  }

  // Photo attachments
  const unavailableCount = Math.max(0, Math.trunc(input.unavailablePhotoCount ?? 0));
  if (input.photos.length > 0) {
    const GAP = 16;
    const CELL_W = (CONTENT_W - GAP) / 2;
    const IMG_H = 220;
    const CELL_H = IMG_H + 36;
    // Langsung di bawah isian; pindah halaman hanya bila judul + baris foto pertama tidak muat.
    ensure(14 + 32 + (unavailableCount > 0 ? 18 : 0) + CELL_H);
    text('Lampiran foto', MARGIN, y - 14, 14, bold);
    y -= 32;
    if (unavailableCount > 0) {
      text(`${unavailableCount} foto bukti tidak tersedia`, MARGIN, y, 9.5, font, GREY);
      y -= 18;
    }
    let col = 0;
    for (const photo of input.photos) {
      let image: Awaited<ReturnType<typeof doc.embedJpg>> | null = null;
      let note = '';
      if (photo.mime === 'image/webp') {
        note = ' (format tidak didukung di PDF)';
      } else {
        try {
          image =
            photo.mime === 'image/png'
              ? await doc.embedPng(photo.bytes)
              : await doc.embedJpg(photo.bytes);
        } catch {
          note = ' (gambar tidak dapat dibaca)';
        }
      }
      if (col === 0 && y - CELL_H < BOTTOM) {
        newPage();
        y -= 0;
      }
      const x = MARGIN + col * (CELL_W + GAP);
      const top = y;
      if (image) {
        const scale = Math.min(CELL_W / image.width, IMG_H / image.height, 1);
        const w = image.width * scale;
        const h = image.height * scale;
        page.drawImage(image, { x: x + (CELL_W - w) / 2, y: top - h, width: w, height: h });
      } else {
        page.drawRectangle({
          x,
          y: top - IMG_H,
          width: CELL_W,
          height: IMG_H,
          borderColor: LINE,
          borderWidth: 0.8,
        });
      }
      const labelLines = wrap(
        clean(`${photo.label}${note}`).replace(/\n/g, ' '),
        font,
        9,
        CELL_W,
      ).slice(0, 2);
      let ly = top - IMG_H - 12;
      for (const l of labelLines) {
        text(l, x, ly, 9, font, GREY);
        ly -= 11;
      }
      if (col === 1) {
        y -= CELL_H;
        col = 0;
      } else {
        col = 1;
      }
    }
  } else if (unavailableCount > 0) {
    ensure(46);
    y -= 14;
    text('Lampiran foto', MARGIN, y - 12, 11, bold);
    y -= 26;
    text(`${unavailableCount} foto bukti tidak tersedia`, MARGIN, y, 9.5, font, GREY);
    y -= 14;
  }

  // Footers
  const pages = doc.getPages();
  const url = clean(input.publicUrl).replace(/\n/g, '');
  pages.forEach((p, i) => {
    p.drawLine({
      start: { x: MARGIN, y: FOOTER_Y + 12 },
      end: { x: MARGIN + CONTENT_W, y: FOOTER_Y + 12 },
      thickness: 0.4,
      color: LINE,
    });
    const left = `QC App · halaman ${i + 1}/${pages.length}`;
    p.drawText(left, { x: MARGIN, y: FOOTER_Y, size: 8, font, color: GREY });
    const urlLine = wrap(url, font, 8, CONTENT_W - font.widthOfTextAtSize(left, 8) - 16)[0] ?? '';
    p.drawText(urlLine, {
      x: PAGE_W - MARGIN - font.widthOfTextAtSize(urlLine, 8),
      y: FOOTER_Y,
      size: 8,
      font,
      color: GREY,
    });
  });

  return doc.save();
}
