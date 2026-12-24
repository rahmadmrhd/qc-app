import { describe, expect, test } from 'bun:test';
import {
  parseQcsn,
  QCSN_FORMAT,
  QCSN_MAX_BYTES,
  QCSN_MAX_ROWS,
  QCSN_VERSION,
  type QcsnRow,
  qcsnCanonical,
} from './serial-file';

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    clientId: 'c0ffee00-1111-2222-3333-444455556666',
    serial: '4c:5e:0c:1a:2b:3d',
    testDate: '2026-11-12',
    itemId: 'item-1',
    itemLabel: 'Merk A Tipe 1',
    buId: 'bu-1',
    buLabel: 'BU Satu',
    locationId: 'loc-1',
    locationLabel: 'Gudang',
    sample: false,
    note: '',
    status: 'good',
    source: 'manual',
    capturedAt: '2026-11-12T10:00:00+07:00',
    ...overrides,
  };
}

function file(rows: unknown[], overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: QCSN_FORMAT,
    version: QCSN_VERSION,
    exportedAt: '2026-11-12T10:05:00+07:00',
    app: { name: 'qc-web', version: '1.0.0' },
    rows,
    checksum: 'sha256:abc',
    ...overrides,
  });
}

describe('parseQcsn tingkat berkas', () => {
  test('berkas sah: serial dinormalisasi', () => {
    const result = parseQcsn(file([row()]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.problems).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.serial).toBe('4C5E0C1A2B3D');
    expect(result.file.checksum).toBe('sha256:abc');
  });

  test('terlalu besar, format salah, versi baru, terlalu banyak baris, JSON rusak', () => {
    expect(parseQcsn(' '.repeat(QCSN_MAX_BYTES + 1)).ok).toBe(false);
    expect(parseQcsn(file([], { format: 'lain' })).ok).toBe(false);
    const newer = parseQcsn(file([], { version: 2 }));
    expect(newer.ok).toBe(false);
    if (!newer.ok) expect(newer.message).toContain('versi lebih baru');
    const many = parseQcsn(file(Array.from({ length: QCSN_MAX_ROWS + 1 }, () => row())));
    expect(many.ok).toBe(false);
    expect(parseQcsn('{rusak').ok).toBe(false);
    expect(parseQcsn('null').ok).toBe(false);
    expect(parseQcsn('[]').ok).toBe(false);
    expect(parseQcsn(file([], { checksum: 5 })).ok).toBe(false);
  });

  test('ukuran dihitung dalam byte UTF-8', () => {
    const text = JSON.stringify({ x: 'é'.repeat(QCSN_MAX_BYTES / 2 + 10) });
    expect(parseQcsn(text).ok).toBe(false);
  });
});

describe('parseQcsn tingkat baris', () => {
  test('kunci __proto__ dan kunci tak dikenal diabaikan tanpa polusi', () => {
    const text = file([row()]).replace(
      '"sample"',
      '"__proto__":{"polluted":true},"extra":1,"sample"',
    );
    const result = parseQcsn(text);
    expect(result.ok).toBe(true);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    if (!result.ok) return;
    expect(result.rows).toHaveLength(1);
    expect(Object.keys(result.rows[0] as object)).not.toContain('extra');
    expect(Object.keys(result.rows[0] as object)).not.toContain('__proto__');
  });

  test('baris bermasalah masuk problems dengan nomor baris (mulai 1) dan keluar dari rows', () => {
    const bad: unknown[] = [
      row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000001', note: 'a\u0000b' }),
      row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000002', serial: 'AB‮C' }),
      row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000003', sample: 'ya' }),
      row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000004', testDate: '2026-02-30' }),
      row({ clientId: 'pendek' }),
      row({
        clientId: 'aaaaaaaa-0000-0000-0000-000000000006',
        stickers: [{ stickerId: 's', stickerLabel: 'S', qty: 100 }],
      }),
      row({
        clientId: 'aaaaaaaa-0000-0000-0000-000000000007',
        stickers: [{ stickerId: 's', stickerLabel: 'S', qty: 0 }],
      }),
      row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000008', status: 'failed' }),
      row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000009', source: 'lain' }),
      row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000010', itemLabel: 'x'.repeat(256) }),
      'bukan objek',
    ];
    const result = parseQcsn(file([row(), ...bad]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toHaveLength(1);
    expect(result.problems.map((p) => p.row)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  test('clientId kembar: baris kedua bermasalah', () => {
    const result = parseQcsn(file([row(), row({ serial: 'ZZ9' })]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toHaveLength(1);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]?.row).toBe(2);
  });

  test('stiker melebihi batas server (20) atau kembar: baris bermasalah, baris lain tetap', () => {
    const many = Array.from({ length: 21 }, (_, i) => ({
      stickerId: `s${i}`,
      stickerLabel: `S${i}`,
      qty: 1,
    }));
    const twenty = many.slice(0, 20);
    const result = parseQcsn(
      file([
        row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000001', stickers: twenty }),
        row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000002', stickers: many }),
        row({
          clientId: 'aaaaaaaa-0000-0000-0000-000000000003',
          stickers: [
            { stickerId: 's1', stickerLabel: 'Stiker', qty: 1 },
            { stickerId: 's1', stickerLabel: 'Stiker', qty: 2 },
          ],
        }),
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toHaveLength(1);
    expect(result.problems.map((p) => p.row)).toEqual([2, 3]);
    expect(result.problems[1]?.message).toContain('kembar');
  });

  test('stiker, reinjectedAt, dan buId opsional diterima', () => {
    const result = parseQcsn(
      file([
        row({
          buId: undefined,
          buLabel: undefined,
          reinjectedAt: '2026-11-12T11:00:00+07:00',
          stickers: [{ stickerId: 's1', stickerLabel: 'Stiker', qty: 3 }],
        }),
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.problems).toEqual([]);
    expect(result.rows[0]?.buId).toBe('');
    expect(result.rows[0]?.reinjectedAt).toBe('2026-11-12T11:00:00+07:00');
    expect(result.rows[0]?.stickers).toEqual([{ stickerId: 's1', stickerLabel: 'Stiker', qty: 3 }]);
  });
});

describe('qcsnCanonical', () => {
  test('stabil terhadap urutan kunci masukan dan mengabaikan kunci asing', () => {
    const a = parseQcsn(file([row()]));
    const reversed = Object.fromEntries(Object.entries(row()).reverse());
    const b = parseQcsn(file([{ ...reversed, extra: 1 }]));
    if (!a.ok || !b.ok) throw new Error('berkas harus sah');
    expect(qcsnCanonical(a.rows)).toBe(qcsnCanonical(b.rows));
    const changed = { ...(a.rows[0] as QcsnRow), note: 'lain' };
    expect(qcsnCanonical([changed])).not.toBe(qcsnCanonical(a.rows));
  });
});

describe('baris berstatus selain good (laporan rusak)', () => {
  const id = (n: number) => `bbbbbbbb-0000-0000-0000-${String(n).padStart(12, '0')}`;

  test('failed, broken, dan status lain ditolak sebagai bermasalah; kunci damage diabaikan', () => {
    const result = parseQcsn(
      file([
        row({ clientId: id(1), status: 'failed', damage: 'Layar retak' }),
        row({ clientId: id(2), status: 'reported' }),
        row({ clientId: id(3), status: 'broken' }),
        row({ clientId: id(4), status: 'good', damage: 'abaikan' }),
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.clientId).toBe(id(4));
    expect((result.rows[0] as unknown as Record<string, unknown>).damage).toBeUndefined();
    expect(result.problems.map((p) => p.row)).toEqual([1, 2, 3]);
  });

  test('bentuk kanonis tidak lagi memuat damage', () => {
    const parsed = parseQcsn(file([row({ clientId: id(11) })]));
    if (!parsed.ok) throw new Error('berkas seharusnya sah');
    const canonical = JSON.parse(qcsnCanonical(parsed.rows as QcsnRow[])) as Record<
      string,
      unknown
    >[];
    expect('damage' in (canonical[0] ?? {})).toBe(false);
    expect(canonical[0]?.status).toBe('good');
  });
});

describe('parseQcsn serial2 (serial pair)', () => {
  test('berkas lama tanpa serial2 tetap terbaca dan serial2 tidak ada', () => {
    const result = parseQcsn(file([row()]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows[0]?.serial2).toBeUndefined();
    expect(qcsnCanonical(result.rows)).not.toContain('serial2');
  });

  test('serial2 dinormalisasi dan ikut kanonis', () => {
    const result = parseQcsn(file([row({ serial2: ' ab:cd:ef:01:23:45 ' })]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.problems).toEqual([]);
    expect(result.rows[0]?.serial2).toBe('ABCDEF012345');
    expect(qcsnCanonical(result.rows)).toContain('"serial2":"ABCDEF012345"');
  });

  test('serial2 sama dengan serial (setelah normalisasi) atau tak sah = baris bermasalah', () => {
    const result = parseQcsn(
      file([
        row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000001', serial2: '4C5E0C1A2B3D' }),
        row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000002', serial2: 'A\u0000B' }),
        row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000003', serial2: 5 }),
        row({ clientId: 'aaaaaaaa-0000-0000-0000-000000000004', serial2: 'LAIN' }),
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toHaveLength(1);
    expect(result.problems.map((p) => p.row)).toEqual([1, 2, 3]);
  });
});

function qcForm(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    formId: 'form-1',
    versionId: 'ver-2',
    versionNumber: 2,
    answers: { k1: 'baik', k2: ['x', 'y'], k3: '12.5' },
    verdict: 'pass',
    failNote: '',
    ...overrides,
  };
}

describe('parseQcsn qcForm (form QC custom)', () => {
  test('berkas lama tanpa qcForm tetap sah dan kanonisnya tidak berubah', () => {
    const result = parseQcsn(file([row()]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.problems).toEqual([]);
    expect(result.rows[0]?.qcForm).toBeUndefined();
    expect(qcsnCanonical(result.rows)).not.toContain('qcForm');
  });

  test('qcForm sah dibaca apa adanya', () => {
    const result = parseQcsn(
      file([row({ qcForm: qcForm({ verdict: 'fail', failNote: 'retak\ndalam' }) })]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.problems).toEqual([]);
    expect(result.rows[0]?.qcForm).toEqual({
      formId: 'form-1',
      versionId: 'ver-2',
      versionNumber: 2,
      answers: { k1: 'baik', k2: ['x', 'y'], k3: '12.5' },
      verdict: 'fail',
      failNote: 'retak\ndalam',
    });
  });

  test('checksum kanonis mencakup qcForm dengan urutan kunci tetap', () => {
    const a = parseQcsn(file([row({ qcForm: qcForm() })]));
    const reordered = {
      verdict: 'pass',
      failNote: '',
      answers: { k1: 'baik', k2: ['x', 'y'], k3: '12.5' },
      versionNumber: 2,
      versionId: 'ver-2',
      formId: 'form-1',
    };
    const b = parseQcsn(file([row({ qcForm: reordered })]));
    if (!a.ok || !b.ok) throw new Error('berkas harus sah');
    expect(qcsnCanonical(a.rows)).toBe(qcsnCanonical(b.rows));
    expect(qcsnCanonical(a.rows)).toContain(
      '"qcForm":{"formId":"form-1","versionId":"ver-2","versionNumber":2,"answers":{"k1":"baik","k2":["x","y"],"k3":"12.5"},"verdict":"pass","failNote":""}',
    );
    // Mengubah satu jawaban mengubah kanonis (dan karenanya checksum).
    const c = parseQcsn(file([row({ qcForm: qcForm({ answers: { k1: 'lain' } }) })]));
    if (!c.ok) throw new Error('berkas harus sah');
    expect(qcsnCanonical(c.rows)).not.toBe(qcsnCanonical(a.rows));
  });

  test('bentuk rusak per baris = baris bermasalah, baris lain tetap', () => {
    const bad = [
      qcForm({ verdict: 'maybe' }),
      qcForm({ answers: { k1: 5 } }),
      qcForm({ answers: { k1: ['x', 7] } }),
      qcForm({ answers: [] }),
      qcForm({ answers: 'x' }),
      qcForm({ formId: '' }),
      qcForm({ versionId: 5 }),
      qcForm({ versionNumber: 0 }),
      qcForm({ versionNumber: 1.5 }),
      qcForm({ failNote: 7 }),
      qcForm({ answers: { k1: 'a‮b' } }),
      'bukan objek',
    ];
    const rows = bad.map((value, i) =>
      row({ clientId: `bad-row-0000${String(i).padStart(2, '0')}`, qcForm: value }),
    );
    rows.push(row({ clientId: 'good-row-000001', qcForm: qcForm() }));
    const result = parseQcsn(file(rows));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toHaveLength(1);
    expect(result.problems.map((p) => p.row)).toEqual(bad.map((_, i) => i + 1));
  });

  test('batas ukuran: terlalu banyak jawaban, nilai terlalu panjang, terlalu banyak pilihan, catatan panjang', () => {
    const many = Object.fromEntries(Array.from({ length: 121 }, (_, i) => [`k${i}`, 'x']));
    const longValue = { k1: 'x'.repeat(2001) };
    const manyOptions = { k1: Array.from({ length: 31 }, (_, i) => `o${i}`) };
    const rows = [
      row({ clientId: 'lim-row-0000001', qcForm: qcForm({ answers: many }) }),
      row({ clientId: 'lim-row-0000002', qcForm: qcForm({ answers: longValue }) }),
      row({ clientId: 'lim-row-0000003', qcForm: qcForm({ answers: manyOptions }) }),
      row({ clientId: 'lim-row-0000004', qcForm: qcForm({ failNote: 'x'.repeat(1001) }) }),
      row({ clientId: 'lim-row-0000005', qcForm: qcForm({ answers: { ['k'.repeat(101)]: 'x' } }) }),
      row({
        clientId: 'lim-row-0000006',
        qcForm: qcForm({
          answers: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`k${i}`, 'x'])),
        }),
      }),
    ];
    const result = parseQcsn(file(rows));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.problems.map((p) => p.row)).toEqual([1, 2, 3, 4, 5]);
    expect(result.rows).toHaveLength(1);
  });

  test('kunci __proto__ pada jawaban ditolak (tanpa polusi prototipe)', () => {
    const text = file([row({ qcForm: qcForm({ answers: {} }) })]).replace(
      '"answers":{}',
      '"answers":{"__proto__":["x"]}',
    );
    const result = parseQcsn(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toHaveLength(0);
    expect(result.problems).toHaveLength(1);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  test('jawaban kosong dan verdict fail dengan catatan diterima', () => {
    const result = parseQcsn(
      file([row({ qcForm: qcForm({ answers: {}, verdict: 'fail', failNote: 'rusak' }) })]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.problems).toEqual([]);
    expect(result.rows[0]?.qcForm?.answers).toEqual({});
  });
});
