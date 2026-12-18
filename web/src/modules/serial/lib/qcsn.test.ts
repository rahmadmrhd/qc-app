import { QCSN_MAX_ROWS, qcsnCanonical } from '@shared/serial-file';
import { expect, test } from 'vitest';
import { addSerials, type Defaults, type StagingRow } from './draft';
import { exportableRows, exportQcsn, importQcsn } from './qcsn';

const defaults: Defaults = {
  itemId: 'i1',
  itemLabel: 'Cisco C9200',
  buId: 'b1',
  buLabel: 'BU1',
  testDate: '2026-11-12',
  locationId: 'l1',
  locationLabel: 'Jakarta',
  sample: true,
  note: 'catatan',
};

function rows(texts: string[], over: Partial<Defaults> = {}): StagingRow[] {
  let n = 0;
  return addSerials(
    [],
    texts.join('\n'),
    { ...defaults, ...over },
    () => `row-${String(++n).padStart(8, '0')}`,
    () => '2026-11-12T10:00:00.000Z',
  ).rows;
}

const APP = { name: 'qc-web', version: '1.0.0' };
const NOW = new Date('2026-11-12T10:05:00.000Z');

test('ekspor lalu impor mengembalikan baris yang sama (termasuk stiker bila sudah dipilih)', async () => {
  const data = rows(['4c:5e:0c:1a:2b:3d', 'SN-1']).map((row, index) =>
    index === 0 ? { ...row, stickers: [{ stickerId: 's1', name: 'Stiker', qty: 2 }] } : row,
  );
  const text = await exportQcsn(data, APP, NOW);
  const file = JSON.parse(text);
  expect(file).toMatchObject({ format: 'qc-sn-batch', version: 1, app: APP });
  expect(file.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);
  const result = await importQcsn(text);
  expect(result.fatal).toBeNull();
  expect(result.problems).toEqual([]);
  expect(result.rows).toHaveLength(2);
  expect(result.rows[0]).toMatchObject({
    clientId: 'row-00000001',
    serial: '4C5E0C1A2B3D',
    itemId: 'i1',
    buId: 'b1',
    locationId: 'l1',
    sample: true,
    note: 'catatan',
    status: 'good',
    stickers: [{ stickerId: 's1', stickerLabel: 'Stiker', qty: 2 }],
  });
  expect(result.rows[1]?.stickers).toBeUndefined();
});

test('checksum diubah atau isi diubah: fatal', async () => {
  const text = await exportQcsn(rows(['A1']), APP, NOW);
  const file = JSON.parse(text);
  file.checksum = `sha256:${'0'.repeat(64)}`;
  const result = await importQcsn(JSON.stringify(file));
  expect(result.fatal).toMatch(/checksum/i);
  expect(result.rows).toEqual([]);
  const edited = await importQcsn(text.replace('"A1"', '"A2"'));
  expect(edited.fatal).toMatch(/checksum/i);
});

test('baris belum lengkap (tanpa item) tidak diekspor', async () => {
  const incomplete = rows(['B2'], { itemId: '', itemLabel: '' }).map((row) => ({
    ...row,
    clientId: 'row-incomplete1',
  }));
  const data = [...rows(['A1']), ...incomplete];
  expect(exportableRows(data).map((row) => row.serial)).toEqual(['A1']);
  const result = await importQcsn(await exportQcsn(data, APP, NOW));
  expect(result.fatal).toBeNull();
  expect(result.rows.map((row) => row.serial)).toEqual(['A1']);
});

test('kunci __proto__ tidak mencemari prototipe', async () => {
  const text = await exportQcsn(rows(['A1']), APP, NOW);
  const evil = text
    .replace('"rows":[{', '"__proto__":{"polluted":true},"rows":[{"__proto__":{"polluted":true},')
    .replace('"checksum"', '"__proto__":{"polluted":true},"checksum"');
  const result = await importQcsn(evil);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  expect(result.fatal).toBeNull();
  expect(Object.hasOwn(result.rows[0] ?? {}, 'polluted')).toBe(false);
  expect((result.rows[0] as unknown as Record<string, unknown>).polluted).toBeUndefined();
});

test('1.001 baris, versi lebih baru, bukan berkas QC, dan bukan JSON: fatal', async () => {
  const base = JSON.parse(await exportQcsn(rows(['A1']), APP, NOW));
  const row = base.rows[0];
  const tooMany = JSON.stringify({
    ...base,
    rows: Array.from({ length: QCSN_MAX_ROWS + 1 }, (_, index) => ({
      ...row,
      clientId: `row-${String(index).padStart(8, '0')}`,
      serial: `S${index}`,
    })),
  });
  expect((await importQcsn(tooMany)).fatal).toMatch(/1000/);
  expect((await importQcsn(JSON.stringify({ ...base, version: 2 }))).fatal).toMatch(/versi/i);
  expect((await importQcsn('{"format":"lain"}')).fatal).not.toBeNull();
  expect((await importQcsn('bukan json')).fatal).not.toBeNull();
});

test('baris bermasalah: checksum atas baris mentah utuh = tanpa peringatan; berubah = peringatan, baris sah tetap masuk', async () => {
  const BEL = String.fromCharCode(7);
  const file = JSON.parse(await exportQcsn(rows(['A1', 'B2']), APP, NOW));
  file.rows[1].serial = `bad${BEL}x`;
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(qcsnCanonical(file.rows)),
  );
  file.checksum = `sha256:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const intact = await importQcsn(JSON.stringify(file));
  expect(intact.fatal).toBeNull();
  expect(intact.rows.map((row) => row.serial)).toEqual(['A1']);
  expect(intact.problems).toHaveLength(1);
  expect(intact.warning).toBeNull();
  file.rows[0].note = 'diubah';
  const tampered = await importQcsn(JSON.stringify(file));
  expect(tampered.fatal).toBeNull();
  expect(tampered.rows.map((row) => row.serial)).toEqual(['A1']);
  expect(tampered.warning).toMatch(/checksum/i);
});

test('baris bermasalah yang bukan objek tidak memicu peringatan checksum palsu', async () => {
  const file = JSON.parse(await exportQcsn(rows(['A1', 'B2']), APP, NOW));
  file.rows[1] = null;
  const result = await importQcsn(JSON.stringify(file));
  expect(result.fatal).toBeNull();
  expect(result.rows.map((row) => row.serial)).toEqual(['A1']);
  expect(result.problems).toHaveLength(1);
  expect(result.warning).toBeNull();
});

test('ekspor selalu menulis status good tanpa damage; baris failed di berkas ditolak sebagai bermasalah', async () => {
  const text = await exportQcsn(rows(['SN-9']), APP, NOW);
  const file = JSON.parse(text);
  expect(file.rows[0]).toMatchObject({ status: 'good' });
  expect(file.rows[0]).not.toHaveProperty('damage');
  file.rows[0] = { ...file.rows[0], status: 'failed', damage: 'Port 3 mati' };
  const result = await importQcsn(JSON.stringify(file));
  expect(result.rows).toEqual([]);
  expect(result.fatal ?? result.problems[0]?.message).toMatch(/good|bermasalah|status/i);
});

test('foto bukti tidak ikut ekspor .qcsn dan impor menghasilkan baris tanpa foto', async () => {
  const data = rows(['A1']).map((row) => ({
    ...row,
    proofPhotos: [
      { id: 'p-rahasia', mime: 'image/webp', size: 1, thumbUrl: '/api/v1/serial-proofs/p-rahasia' },
    ],
  }));
  const text = await exportQcsn(data, APP, NOW);
  expect(text).not.toContain('p-rahasia');
  expect(text).not.toContain('proof');
  const result = await importQcsn(text);
  expect(result.fatal).toBeNull();
  expect(result.rows[0]).not.toHaveProperty('proofPhotos');
});

test('ekspor menyertakan qcForm dan checksum mencakupnya; impor mengembalikannya utuh', async () => {
  const data = rows(['SN-QC']).map((row) => ({
    ...row,
    qcForm: {
      formId: 'f1',
      versionId: 'v3',
      version: 3,
      formName: 'QC Router',
      answers: { k1: 'baik', k2: ['A', 'B'] },
      verdict: 'fail' as const,
      failNote: 'Port 2 mati',
    },
  }));
  const text = await exportQcsn(data, APP, NOW);
  const parsed = await importQcsn(text);
  expect(parsed.fatal).toBeNull();
  expect(parsed.problems).toEqual([]);
  expect(parsed.rows[0]?.qcForm).toEqual({
    formId: 'f1',
    versionId: 'v3',
    versionNumber: 3,
    answers: { k1: 'baik', k2: ['A', 'B'] },
    verdict: 'fail',
    failNote: 'Port 2 mati',
  });
  // Mengubah satu jawaban di berkas tanpa memperbarui checksum ditolak sebagai fatal.
  const tampered = await importQcsn(text.replace('"baik"', '"buruk"'));
  expect(tampered.fatal).toMatch(/checksum/i);
});
