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
    fields: ROUTER_FIELDS,
    answers: ROUTER_ANSWERS,
    verdict: 'pass',
    failNote: '',
    serials: ['SN-0001'],
    itemLabel: 'Router AX3000',
    buLabel: 'BU Jakarta',
    locationLabel: 'Gudang Utama',
    testDate: '2026-12-18',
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

  test('foto tepat di bawah isian; halaman baru hanya bila judul + baris pertama tak muat', async () => {
    const without = await pageCount(await renderQcPdf(base()));
    const photos = [
      { bytes: await tinyJpeg(), mime: 'image/jpeg' as const, label: 'Depan' },
      { bytes: await tinyPng(), mime: 'image/png' as const, label: 'Belakang' },
    ];
    const withPhotos = await pageCount(await renderQcPdf(base({ photos })));
    expect(withPhotos).toBe(without);
    const many = [...photos, ...photos, ...photos];
    expect(await pageCount(await renderQcPdf(base({ photos: many })))).toBe(without + 1);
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

  test('Yes/No: label kustom dan catatan Markdown tercetak sebagai teks polos', async () => {
    const fields = [
      field('p', 'passfail', 'Kondisi', {
        yesLabel: 'Normal',
        noLabel: 'Rusak',
        allowNote: true,
        noteLabel: 'Keterangan',
      }),
    ];
    const bytes = await renderQcPdf(
      base({ fields, answers: { p: 'Gagal', p__note: 'Ada **retak** di sudut' } }),
    );
    const text = await extractPdfText(bytes);
    expect(text).toContain('Rusak');
    expect(text).not.toContain('Gagal');
    expect(text).toContain('Keterangan: Ada retak di sudut');
    expect(text).not.toContain('**');
  });

  test('regresi DoS wrap: 60x2000 karakter tanpa spasi + angka 8000 digit selesai < 1500 ms dan teks utuh', async () => {
    const fields: QcFormField[] = [
      ...Array.from({ length: 60 }, (_, i) => field(`t${i}`, 'textarea', `Teks ${i}`)),
      field('bigNum', 'number', 'Angka besar'),
    ];
    const answers: QcAnswers = {};
    for (let i = 0; i < 60; i++) {
      answers[`t${i}`] =
        `A${String(i).padStart(2, '0')}${'x'.repeat(1994)}Z${String(i).padStart(2, '0')}`;
    }
    const bigDigits = `9${'7'.repeat(7998)}8`;
    answers.bigNum = bigDigits;

    const started = performance.now();
    const bytes = await renderQcPdf(base({ fields, answers }));
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(1500);
    // Buang baris footer antar halaman sebelum menggabungkan agar angka 8000 digit yang lintas halaman dicek utuh.
    const bodyLines = (await extractPdfText(bytes))
      .split('\n')
      .filter(
        (line) =>
          !line.startsWith('QC App · halaman ') && !line.startsWith('https://qc.rhd.my.id/'),
      );
    const joined = bodyLines.join('');
    expect(joined).toContain(answers.t0 as string);
    expect(joined).toContain(answers.t59 as string);
    expect(joined).toContain(bigDigits);
  });

  test('judul panjang dipotong dengan "..."', async () => {
    const longName = `Form ${'inspeksi lengkap '.repeat(40)}`;
    const text = await extractPdfText(await renderQcPdf(base({ formName: longName })));
    expect(text).toContain('...');
    expect(text).not.toContain(longName.trim());
  });

  test('kop: dengan dan tanpa logo; logo rusak tetap jadi; tanpa nama pemeriksa dan versi', async () => {
    const plain = await renderQcPdf(base());
    const withLogo = await renderQcPdf(
      base({ logo: { bytes: await tinyPng(), mime: 'image/png' } }),
    );
    const broken = await renderQcPdf(
      base({ logo: { bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' } }),
    );
    expect(withLogo.length).toBeGreaterThan(plain.length);
    for (const bytes of [plain, withLogo, broken]) {
      const text = await extractPdfText(bytes);
      expect(text).toContain('QC Router');
      expect(text).not.toMatch(/Diperiksa oleh|versi/);
    }
  });

  test('teks panjang Markdown dicetak sebagai teks polos', async () => {
    const text = await extractPdfText(
      await renderQcPdf(base({ answers: { note: '**Tebal** dan\n\n- butir satu' } })),
    );
    expect(text).toContain('Tebal dan');
    expect(text).toContain('butir satu');
    expect(text).not.toContain('**');
  });

  test('failNote panjang tidak dipotong diam-diam dan mengalir ke halaman berikutnya', async () => {
    const lines = Array.from({ length: 70 }, (_, i) => `Baris gagal ke-${i + 1}: port bermasalah`);
    const bytes = await renderQcPdf(base({ verdict: 'fail', failNote: lines.join('\n') }));
    expect(await pageCount(bytes)).toBeGreaterThan(1);
    const text = await extractPdfText(bytes);
    expect(text).toContain('Baris gagal ke-1: port bermasalah');
    expect(text).toContain('Baris gagal ke-70: port bermasalah');
  });

  test('unavailablePhotoCount mencetak catatan "N foto bukti tidak tersedia" di bagian lampiran', async () => {
    const onlyMissing = await renderQcPdf(base({ photos: [], unavailablePhotoCount: 2 }));
    expect(await extractPdfText(onlyMissing)).toContain('2 foto bukti tidak tersedia');

    const withPhoto = await renderQcPdf(
      base({
        photos: [{ bytes: await tinyJpeg(), mime: 'image/jpeg', label: 'Foto 1' }],
        unavailablePhotoCount: 1,
      }),
    );
    const withPhotoText = await extractPdfText(withPhoto);
    expect(withPhotoText).toContain('1 foto bukti tidak tersedia');
    expect(withPhotoText).toContain('Foto 1');
  });

  test('answerText memakai Object.hasOwn, kebal prototype, dan tidak melempar TypeError untuk nilai non-string', async () => {
    const corrupted = JSON.parse(
      '{"__proto__":{"polluted":true},"toString":"x","num":123,"obj":{"k":1},"arr":[1,"ok"],"baik":"bagus"}',
    );
    const bytes = await renderQcPdf(
      base({
        fields: [
          field('toString', 'text', 'Kolom Prototipe'),
          field('__proto__', 'text', 'Kolom Proto'),
          field('num', 'text', 'Kolom Angka Rusak'),
          field('obj', 'text', 'Kolom Objek Rusak'),
          field('arr', 'multi', 'Kolom Larik Campur'),
          field('baik', 'text', 'Kolom Baik'),
        ],
        answers: corrupted,
      }),
    );
    const text = await extractPdfText(bytes);
    expect(text).not.toContain('function toString');
    expect(text).toContain('bagus');
    expect(text).toContain('ok');
  });
});
