import type { QcAnswers, QcFormField } from '@shared/qc-form';
import { PDFDocument, type PDFFont, type PDFPage, type RGB, rgb, StandardFonts } from 'pdf-lib';
import { encode } from 'uqr';

/** Penghasil PDF murni (tanpa DB/jaringan) untuk hasil form QC Serial Number. Font Helvetica bawaan (WinAnsi). */

export interface QcPdfPhoto {
  bytes: Uint8Array;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  label: string;
}

export interface QcPdfInput {
  formName: string;
  version: number;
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
  actor: string;
  publicUrl: string;
  photos: QcPdfPhoto[];
}

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 40;
const CONTENT_W = PAGE_W - 2 * MARGIN;
const FOOTER_Y = 22;
const BOTTOM = 48;
const QR_SIZE = 84;
const QR_QUIET = 4;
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

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let current = '';
    for (const word of paragraph.split(/ +/)) {
      if (!word) continue;
      let w = word;
      const candidate = current ? `${current} ${w}` : w;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      current = '';
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let cut = w.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > width) cut--;
        lines.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      current = w;
    }
    lines.push(current);
  }
  return lines;
}

function answerText(field: QcFormField, answers: QcAnswers): string {
  const v = answers[field.key];
  if (v === undefined || (Array.isArray(v) ? v.length === 0 : v.trim() === '')) return '-';
  if (Array.isArray(v)) return v.join(', ');
  if (field.type === 'number' && field.unit) return `${v} ${field.unit}`;
  return v;
}

function drawQr(page: PDFPage, text: string, x: number, yTop: number, size: number): void {
  const matrix = encode(text, { border: 0 }).data;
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

  // Header
  const title = clean(`${input.formName} · versi ${input.version}`).replace(/\n/g, ' ');
  drawQr(page, clean(input.publicUrl).replace(/\n/g, ''), PAGE_W - MARGIN - QR_SIZE, y, QR_SIZE);
  const titleLines = wrap(title, bold, 16, LEFT_W).slice(0, 3);
  for (const l of titleLines) {
    y -= 18;
    text(l, MARGIN, y, 16, bold);
  }
  y -= 8;
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: MARGIN + LEFT_W, y },
    thickness: 1,
    color: LINE,
  });

  // Verdict box
  const pass = input.verdict === 'pass';
  const color = pass ? GREEN : RED;
  const noteLines =
    !pass && input.failNote.trim()
      ? wrap(clean(input.failNote), font, 10, LEFT_W - 20).slice(0, 12)
      : [];
  const boxH = 34 + (noteLines.length ? noteLines.length * 12 + 6 : 0);
  y -= 12;
  page.drawRectangle({
    x: MARGIN,
    y: y - boxH,
    width: LEFT_W,
    height: boxH,
    color: pass ? rgb(0.9, 0.97, 0.92) : rgb(0.99, 0.91, 0.91),
    borderColor: color,
    borderWidth: 1.2,
  });
  text(pass ? 'LOLOS' : 'TIDAK LOLOS', MARGIN + 10, y - 24, 18, bold, color);
  let ny = y - 40;
  for (const l of noteLines) {
    text(l, MARGIN + 10, ny, 10, font, BLACK);
    ny -= 12;
  }
  y -= boxH + 14;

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
    ['Diperiksa oleh', clean(input.actor)],
  ];
  for (const [k, v] of summary) {
    const lines = wrap(v, bold, 10, LEFT_W - 110);
    text(k, MARGIN, y - 10, 10, font, GREY);
    for (const l of lines) {
      text(l, MARGIN + 110, y - 10, 10, bold);
      y -= 14;
    }
  }
  y = Math.min(y, PAGE_H - MARGIN - QR_SIZE - 6) - 10;

  // Answer table
  const LABEL_W = 190;
  const ANSWER_X = MARGIN + LABEL_W + 10;
  const ANSWER_W = CONTENT_W - LABEL_W - 10;
  const LH = 12;
  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
  };
  const ensure = (h: number) => {
    if (y - h < BOTTOM) newPage();
  };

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
    const answer = wrap(clean(raw), font, 9.5, ANSWER_W);
    const total = Math.max(label.length, answer.length);
    const resultColor =
      field.type === 'passfail' ? (raw === 'Lulus' ? GREEN : raw === 'Gagal' ? RED : BLACK) : BLACK;
    const answerFont = field.type === 'passfail' && raw !== '-' ? bold : font;
    ensure(LH + 8);
    y -= 4;
    for (let i = 0; i < total; i++) {
      ensure(LH + 2);
      y -= LH;
      const l = label[i];
      const a = answer[i];
      if (l !== undefined) text(l, MARGIN, y, 9.5, font, GREY);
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
  if (input.photos.length > 0) {
    const GAP = 16;
    const CELL_W = (CONTENT_W - GAP) / 2;
    const IMG_H = 220;
    const CELL_H = IMG_H + 36;
    newPage();
    text('Lampiran foto', MARGIN, y - 14, 14, bold);
    y -= 32;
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
