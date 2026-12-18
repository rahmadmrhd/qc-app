import { describe, expect, test } from 'bun:test';
import { inflateSync } from 'node:zlib';
import type { QcAnswers, QcFormField } from '@shared/qc-form';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { type QcPdfInput, renderQcPdf } from './render';

function field(
  key: string,
  type: QcFormField['type'],
  label: string,
  extra: Partial<QcFormField> = {},
): QcFormField {
  return { key, type, label, help: '', required: false, unit: '', options: [], ...extra };
}

const ROUTER_FIELDS: QcFormField[] = [
  field('s1', 'section', 'Fisik'),
  field('cond', 'select', 'Kondisi casing', { options: ['Baik', 'Lecet'] }),
  field('ports', 'multi', 'Port berfungsi', { options: ['LAN1', 'LAN2', 'WAN'] }),
  field('led', 'passfail', 'LED menyala'),
  field('s2', 'section', 'Kinerja'),
  field('speed', 'number', 'Kecepatan', { unit: 'Mbps' }),
  field('temp', 'number', 'Suhu', { unit: 'C' }),
  field('fw', 'passfail', 'Firmware terbaru'),
  field('date', 'date', 'Tanggal produksi'),
  field('note', 'textarea', 'Catatan'),
  field('skip', 'text', 'Tidak diisi'),
];
const ROUTER_ANSWERS: QcAnswers = {
  cond: 'Baik',
  ports: ['LAN1', 'WAN'],
  led: 'Lulus',
  speed: '940',
  temp: '41.5',
  fw: 'Gagal',
  date: '2026-11-01',
  note: 'Router normal.\nTidak ada masalah.',
};

function base(over: Partial<QcPdfInput> = {}): QcPdfInput {
  return {
    formName: 'QC Router',
    version: 3,
    fields: ROUTER_FIELDS,
    answers: ROUTER_ANSWERS,
    verdict: 'pass',
    failNote: '',
    serials: ['SN-0001'],
    itemLabel: 'Router AX3000',
    buLabel: 'BU Jakarta',
    locationLabel: 'Gudang Utama',
    testDate: '2026-12-18',
    actor: 'Budi',
    publicUrl: 'https://qc.rhd.my.id/s/abc123',
    photos: [],
    ...over,
  };
}

async function pageCount(bytes: Uint8Array): Promise<number> {
  return (await PDFDocument.load(bytes)).getPageCount();
}

/** Membaca seluruh teks yang digambar `pdf-lib` (hex `<...>` maupun literal `(...)` sebelum `Tj`) dari semua halaman. */
async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  const parts: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    if (!contents) continue;
    const streams =
      contents instanceof PDFRawStream
        ? [contents]
        : 'asArray' in contents
          ? contents
              .asArray()
              .map((ref) => doc.context.lookup(ref))
              .filter((obj): obj is PDFRawStream => obj instanceof PDFRawStream)
          : [];
    for (const stream of streams) {
      const filter = stream.dict.get(PDFName.of('Filter'));
      const raw =
        filter?.toString() === '/FlateDecode' ? inflateSync(stream.contents) : stream.contents;
      const body = Buffer.from(raw).toString('latin1');
      for (const match of body.matchAll(/<([0-9A-Fa-f]+)>\s*Tj|\(([^)]*)\)\s*Tj/g)) {
        if (match[1]) parts.push(Buffer.from(match[1], 'hex').toString('latin1'));
        else if (match[2] !== undefined) parts.push(match[2]);
      }
    }
  }
  return parts.join('\n');
}

async function tinyJpeg(): Promise<Uint8Array> {
  // JPEG 1x1 putih (baseline) tertanam.
  const b64 =
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function tinyPng(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  void d;
  const b64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

describe('renderQcPdf', () => {
  test('menghasilkan PDF valid satu halaman untuk contoh router', async () => {
    const bytes = await renderQcPdf(base());
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('%PDF');
    expect(await pageCount(bytes)).toBe(1);
    const sample = process.env.QC_PDF_SAMPLE;
    if (sample) await Bun.write(sample, bytes);
  });

  test('80 isian textarea panjang menghasilkan beberapa halaman', async () => {
    const fields = Array.from({ length: 80 }, (_, i) => field(`k${i}`, 'textarea', `Catatan ${i}`));
    const answers: QcAnswers = {};
    for (const f of fields) answers[f.key] = 'kalimat panjang sekali '.repeat(40);
    expect(await pageCount(await renderQcPdf(base({ fields, answers })))).toBeGreaterThan(1);
  });

  test('teks aneh tidak melempar galat', async () => {
    const weird = 'a\u202eb <script>alert(1)</script> 😀 Привет 你好 \u0000 \ud800';
    const fields = [field('x', 'textarea', weird), field('y', 'section', weird)];
    const bytes = await renderQcPdf(
      base({
        fields,
        answers: { x: weird },
        formName: weird,
        actor: weird,
        serials: [weird],
        verdict: 'fail',
        failNote: weird,
        publicUrl: `https://x.test/${weird}`,
      }),
    );
    expect(await pageCount(bytes)).toBeGreaterThanOrEqual(1);
  });

  test('verdict fail dengan failNote dan pair serial', async () => {
    const bytes = await renderQcPdf(
      base({ verdict: 'fail', failNote: 'Port WAN mati. '.repeat(30), serials: ['SN-1', 'SN-2'] }),
    );
    expect(await pageCount(bytes)).toBeGreaterThanOrEqual(1);
  });

  test('foto JPEG/PNG menambah halaman lampiran', async () => {
    const without = await pageCount(await renderQcPdf(base()));
    const photos = [
      { bytes: await tinyJpeg(), mime: 'image/jpeg' as const, label: 'Depan' },
      { bytes: await tinyPng(), mime: 'image/png' as const, label: 'Belakang' },
    ];
    const withPhotos = await pageCount(await renderQcPdf(base({ photos })));
    expect(withPhotos).toBe(without + 1);
  });

  test('foto webp dilewati tanpa galat', async () => {
    const photos = [
      { bytes: new Uint8Array([1, 2, 3]), mime: 'image/webp' as const, label: 'Samping' },
    ];
    expect(await pageCount(await renderQcPdf(base({ photos })))).toBeGreaterThanOrEqual(1);
  });

  test('buMove menampilkan BU asal -> BU tujuan; tanpa buMove menampilkan buLabel biasa', async () => {
    const moved = await renderQcPdf(
      base({
        buLabel: 'B - Beta',
        buMove: { from: 'A - Alfa', to: 'B - Beta' },
      }),
    );
    const movedText = await extractPdfText(moved);
    expect(movedText).toContain('A - Alfa -> B - Beta');

    const plain = await renderQcPdf(base({ buLabel: 'A - Alfa' }));
    const plainText = await extractPdfText(plain);
    expect(plainText).toContain('A - Alfa');
    expect(plainText).not.toContain('->');
  });
});
