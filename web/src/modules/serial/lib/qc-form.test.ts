import type { QcFormField } from '@shared/qc-form';
import { describe, expect, it } from 'vitest';
import type { StagingRow } from './draft';
import {
  adaptAnswers,
  answersProblem,
  applyRowVerdict,
  buildNewReportChunks,
  carryImportedAnswers,
  carryRecheckSeed,
  collectPendingFailedRows,
  failNoteProblem,
  handOverReportPhotos,
  parseStagingQcForm,
  photosProblem,
  qcFormSummary,
  rowFailNote,
  rowFailNoteMissing,
  rowVerdict,
  type StagingQcForm,
  splitReportByRecorder,
  toPendingFailedUnits,
  toRowQcForm,
} from './qc-form';

function field(key: string, extra: Partial<QcFormField> = {}): QcFormField {
  return {
    key,
    type: 'text',
    label: key,
    help: '',
    required: false,
    unit: '',
    options: [],
    ...extra,
  };
}

const qc = (extra: Partial<StagingQcForm> = {}): StagingQcForm => ({
  versionId: 'v1',
  version: 1,
  formName: 'Form A',
  answers: { a: 'baik' },
  verdict: 'pass',
  failNote: '',
  ...extra,
});

function row(clientId: string, extra: Partial<StagingRow> = {}): StagingRow {
  return {
    clientId,
    serial: `SN-${clientId}`,
    itemId: 'i1',
    itemLabel: 'Zyra AX3000',
    buId: 'bu1',
    buLabel: 'NET - Networking',
    testDate: '2026-12-18',
    locationId: 'loc',
    locationLabel: 'Gudang',
    sample: false,
    note: '',
    capturedAt: '',
    source: 'manual',
    stickers: [],
    proofPhotos: [],
    selected: false,
    ...extra,
  };
}

describe('answersProblem', () => {
  it('menahan isian wajib yang kosong', () => {
    const fields = [field('a', { required: true, label: 'Catatan visual' })];
    expect(answersProblem(fields, {})).toBe('"Catatan visual" wajib diisi');
    expect(answersProblem(fields, { a: 'ok' })).toBeNull();
  });
});

describe('failNoteProblem', () => {
  it('Lolos tidak butuh catatan', () => {
    expect(failNoteProblem('pass', '')).toBeNull();
  });
  it('Tidak lolos wajib catatan tak kosong, maks. 1000', () => {
    expect(failNoteProblem('fail', '   ')).toBe('Catatan tidak lolos wajib diisi');
    expect(failNoteProblem('fail', 'x'.repeat(1001))).toContain('1000');
    expect(failNoteProblem('fail', 'port rusak')).toBeNull();
  });
});

describe('photosProblem', () => {
  it('menahan sampai minimum terpenuhi', () => {
    expect(photosProblem(2, 1)).toBe('Butuh 1 foto lagi');
    expect(photosProblem(2, 2)).toBeNull();
    expect(photosProblem(0, 0)).toBeNull();
  });
});

describe('toRowQcForm', () => {
  it('hanya membawa bentuk kiriman server', () => {
    expect(toRowQcForm(qc({ verdict: 'fail', failNote: 'rusak' }))).toEqual({
      versionId: 'v1',
      answers: { a: 'baik' },
      verdict: 'fail',
      failNote: 'rusak',
    });
  });
});

describe('parseStagingQcForm', () => {
  it('menerima bentuk sah (termasuk formId opsional)', () => {
    expect(parseStagingQcForm(qc({ answers: { a: 'x', b: ['1', '2'] } }))).toEqual(
      qc({ answers: { a: 'x', b: ['1', '2'] } }),
    );
    expect(parseStagingQcForm(qc({ formId: 'f9' }))?.formId).toBe('f9');
  });
  it('menolak bentuk rusak (dibuang)', () => {
    expect(parseStagingQcForm(undefined)).toBeUndefined();
    expect(parseStagingQcForm('x')).toBeUndefined();
    expect(parseStagingQcForm({ ...qc(), verdict: 'maybe' })).toBeUndefined();
    expect(parseStagingQcForm({ ...qc(), versionId: '' })).toBeUndefined();
    expect(parseStagingQcForm({ ...qc(), answers: { a: 5 } })).toBeUndefined();
    expect(parseStagingQcForm({ ...qc(), answers: { a: [1] } })).toBeUndefined();
    expect(parseStagingQcForm({ ...qc(), failNote: 'x'.repeat(1001) })).toBeUndefined();
    expect(parseStagingQcForm({ ...qc(), version: 1.5 })).toBeUndefined();
  });
});

describe('adaptAnswers', () => {
  const definition = {
    formId: 'f',
    name: 'Form A',
    versionId: 'v2',
    version: 2,
    fields: [field('a'), field('s', { type: 'select', options: ['x'] })],
  };
  it('versi sama: jawaban apa adanya', () => {
    expect(adaptAnswers(qc({ versionId: 'v2' }), definition)).toEqual({ a: 'baik' });
  });
  it('versi berbeda: kunci yang hilang atau pilihan tak dikenal dibuang diam-diam', () => {
    expect(adaptAnswers(qc({ answers: { a: 'baik', gone: 'x', s: 'zzz' } }), definition)).toEqual({
      a: 'baik',
    });
  });
});

describe('carryImportedAnswers', () => {
  const nextFields: QcFormField[] = [
    field('sec', { type: 'section', label: 'Umum' }),
    field('txt', { type: 'text', label: 'Teks' }),
    field('num', { type: 'number', label: 'Tegangan' }),
    field('pf', { type: 'passfail', label: 'Port' }),
    field('dt', { type: 'date', label: 'Tanggal' }),
    field('sel', { type: 'select', options: ['A', 'B'] }),
    field('mul', { type: 'multi', options: ['X', 'Y'] }),
  ];

  it('membawa nilai cocok dan membuang nilai yang tak sesuai jenis atau pilihan terbaru', () => {
    const out = carryImportedAnswers(
      {
        sec: 'x',
        txt: ['bukan-teks'],
        num: 'abc',
        pf: 'Mungkin',
        dt: '2026-02-30',
        sel: 'A',
        mul: ['X', 'Z'],
        hilang: 'lama',
      },
      nextFields,
    );
    expect(out.answers).toEqual({ sel: 'A', mul: ['X'] });
    expect(out.dropped).toEqual(
      expect.arrayContaining(['sec', 'txt', 'num', 'pf', 'dt', 'mul', 'hilang']),
    );
  });

  it('nilai valid untuk angka, passfail, tanggal, dan teks dipertahankan', () => {
    const out = carryImportedAnswers(
      { txt: 'ok', num: '12.5', pf: 'Lulus', dt: '2026-12-18', sel: 'B', mul: ['Y'] },
      nextFields,
    );
    expect(out.answers).toEqual({
      txt: 'ok',
      num: '12.5',
      pf: 'Lulus',
      dt: '2026-12-18',
      sel: 'B',
      mul: ['Y'],
    });
    expect(out.dropped).toEqual([]);
  });
});

describe('carryRecheckSeed', () => {
  it('mencocokkan jawaban lewat carryAnswers, menandai carriedKeys, dan memetakan dropped ke label lama', () => {
    const seed = {
      versionId: 'v1',
      version: 1,
      answers: { a: 'baik', lama: '12', ubah: 'teks' },
      fields: [
        field('a', { label: 'Kondisi fisik' }),
        field('lama', { label: 'Isian dihapus' }),
        field('ubah', { type: 'text', label: 'Suhu' }),
      ],
      verdict: 'fail' as const,
    };
    const nextFields = [
      field('a', { label: 'Kondisi fisik baru' }),
      field('ubah', { type: 'number', label: 'Suhu' }),
      field('baru', { label: 'Isian baru' }),
    ];
    const out = carryRecheckSeed(seed, nextFields);
    expect(out.answers).toEqual({ a: 'baik' });
    expect([...out.carriedKeys]).toEqual(['a']);
    expect(out.droppedLabels).toEqual(['Isian dihapus', 'Suhu']);
  });
});

describe('qcFormSummary', () => {
  it('menyebut nama form, versi, dan hasil', () => {
    expect(qcFormSummary(qc())).toEqual({ name: 'Form A v1', verdictLabel: 'Lolos', pass: true });
    expect(qcFormSummary(qc({ verdict: 'fail', failNote: 'x' }))).toEqual({
      name: 'Form A v1',
      verdictLabel: 'Tidak lolos',
      pass: false,
    });
  });
});

describe('collectPendingFailedRows & toPendingFailedUnits', () => {
  it('mengumpulkan baris BARU maupun CEK ULANG dengan verdict fail (bukan Lolos, bukan tanpa form)', () => {
    const rows = [
      row('a', { qcForm: qc({ verdict: 'fail', failNote: 'port LAN mati' }) }),
      row('b', { qcForm: qc() }),
      row('c', {
        qcForm: qc({ verdict: 'fail', failNote: 'layar retak' }),
        serial2: 'S2',
        serialCount: 2,
      }),
      row('d', {
        buId: 'bu-other',
        buLabel: 'OTH - Other',
        qcForm: qc({ verdict: 'fail', failNote: 'cek ulang gagal' }),
        mode: 'recheck',
        existing: {
          id: 'ex-d',
          itemId: 'i1',
          itemLabel: 'Zyra AX3000',
          buId: 'bu1',
          buCode: 'NET',
          buName: 'Networking',
          status: 'good',
          hasOpenCase: false,
          recheckBuIds: ['bu1', 'bu-other'],
          proofMin: 0,
        },
      }),
      row('e'),
    ];
    const pending = collectPendingFailedRows(rows);
    expect(pending.map((r) => r.clientId)).toEqual(['a', 'c', 'd']);
    const units = toPendingFailedUnits(pending);
    expect(units[0]).toMatchObject({
      clientId: 'a',
      serial: 'SN-a',
      buId: 'bu1',
      itemLabel: 'Zyra AX3000',
      testDate: '2026-12-18',
      failNote: 'port LAN mati',
    });
    expect(units[1]?.serial2).toBe('S2');
    // Cek ulang pindah BU: dilaporkan sebagai unit baru di BU baris.
    expect(units[2]).toEqual({
      clientId: 'd',
      serial: 'SN-d',
      buId: 'bu-other',
      buLabel: 'OTH - Other',
      itemLabel: 'Zyra AX3000',
      testDate: '2026-12-18',
      failNote: 'cek ulang gagal',
    });
  });
});

describe('buildNewReportChunks', () => {
  it('mengelompokkan per Business Unit menjadi unit kind=new dan kind=existing lengkap dengan proofPhotoIds dan qcForm; foto tambahan hanya di laporan pertama', () => {
    const rows = [
      row('cid-a', {
        serial: 'A',
        buId: 'b1',
        buLabel: 'B1',
        sample: true,
        note: 'catatan serial A',
        stickers: [{ stickerId: 'st1', name: 'Segel', qty: 2 }],
        proofPhotos: [{ id: 'pr1', mime: 'image/jpeg', size: 100, thumbUrl: '' }],
        qcForm: qc({ verdict: 'fail', failNote: 'rusak A' }),
      }),
      row('cid-b', {
        serial: 'B',
        serial2: 'B2',
        serialCount: 2,
        buId: 'b1',
        buLabel: 'B1',
        stickers: [],
        qcForm: qc({ verdict: 'fail', failNote: 'rusak B' }),
      }),
      row('cid-ex', {
        serial: 'EX2',
        buId: 'b1',
        buLabel: 'B1',
        testDate: '2026-12-15',
        locationId: 'loc-jkt',
        note: 'catatan cek ulang',
        stickers: [
          { stickerId: 'st1', name: 'Segel A', qty: 1 },
          { stickerId: 'st2', name: 'Segel B', qty: 0 },
        ],
        proofPhotos: [{ id: 'pr-ex', mime: 'image/jpeg', size: 100, thumbUrl: '' }],
        qcForm: qc({ verdict: 'fail', failNote: 'cek ulang mati' }),
        mode: 'recheck',
        existing: {
          id: 'ser-ex',
          itemId: 'i1',
          itemLabel: 'Zyra AX3000',
          buId: 'b1',
          buCode: 'B1',
          status: 'good',
          hasOpenCase: false,
          recheckBuIds: ['b1', 'b2'],
          proofMin: 1,
          serials: ['EX1', 'EX2'],
        },
      }),
      row('cid-c', {
        serial: 'C',
        buId: 'b2',
        buLabel: 'B2',
        stickers: [],
        qcForm: qc({ verdict: 'fail', failNote: 'rusak C' }),
      }),
    ];
    const seenKeys: string[] = [];
    const chunks = buildNewReportChunks(
      rows,
      { note: 'Dari batch 18 Des', openedOn: '2026-12-18', photoIds: ['p1'] },
      (key) => {
        seenKeys.push(key);
        return `rep-${seenKeys.length}`;
      },
    );
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.key).toBe('cid-a|cid-b|cid-ex');
    expect(chunks[0]?.input).toEqual({
      clientId: 'rep-1',
      buId: 'b1',
      openedOn: '2026-12-18',
      note: 'Dari batch 18 Des',
      photoIds: ['p1'],
      units: [
        {
          kind: 'new',
          clientId: 'cid-a',
          serial: 'A',
          itemId: 'i1',
          locationId: 'loc',
          testDate: '2026-12-18',
          sample: true,
          serialNote: 'catatan serial A',
          stickers: [{ stickerId: 'st1', qty: 2 }],
          proofPhotoIds: ['pr1'],
          qcForm: { versionId: 'v1', answers: { a: 'baik' }, verdict: 'fail', failNote: 'rusak A' },
          unitNote: 'rusak A',
          unitPhotoIds: [],
        },
        {
          kind: 'new',
          clientId: 'cid-b',
          serial: 'B',
          serial2: 'B2',
          itemId: 'i1',
          locationId: 'loc',
          testDate: '2026-12-18',
          sample: false,
          stickers: [],
          qcForm: { versionId: 'v1', answers: { a: 'baik' }, verdict: 'fail', failNote: 'rusak B' },
          unitNote: 'rusak B',
          unitPhotoIds: [],
        },
        {
          kind: 'existing',
          serialId: 'ser-ex',
          serial: 'EX1',
          serial2: 'EX2',
          testDate: '2026-12-15',
          locationId: 'loc-jkt',
          stickerIds: ['st1'],
          note: 'catatan cek ulang',
          proofPhotoIds: ['pr-ex'],
          qcForm: {
            versionId: 'v1',
            answers: { a: 'baik' },
            verdict: 'fail',
            failNote: 'cek ulang mati',
          },
          unitNote: 'cek ulang mati',
          unitPhotoIds: [],
        },
      ],
    });
    expect(chunks[1]?.input.photoIds).toEqual([]);
    expect(chunks[1]?.input.buId).toBe('b2');
    expect(chunks[1]?.input.clientId).toBe('rep-2');
  });

  it('memecah lebih dari SERIAL_REPORT_LIMITS.unitsMax (100) unit dalam satu BU menjadi beberapa laporan dan foto hanya di laporan pertama', () => {
    const many = Array.from({ length: 105 }, (_, index) =>
      row(`cid-${String(index).padStart(3, '0')}`, {
        buId: 'b1',
        buLabel: 'B1',
        qcForm: qc({ verdict: 'fail', failNote: `rusak ${index}` }),
      }),
    );
    let seq = 0;
    const chunks = buildNewReportChunks(
      many,
      { note: 'Batch besar', openedOn: '2026-12-18', photoIds: ['p-global'] },
      () => `rep-${++seq}`,
    );
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.input.units).toHaveLength(100);
    expect(chunks[0]?.input.photoIds).toEqual(['p-global']);
    expect(chunks[1]?.input.units).toHaveLength(5);
    expect(chunks[1]?.input.photoIds).toEqual([]);
  });
});

describe('hasil baris (Lolos / Tidak lolos) untuk semua item', () => {
  it('rowVerdict: Form QC menang, selain itu field baris, bawaan Lolos', () => {
    expect(rowVerdict(row('a'))).toBe('pass');
    expect(rowVerdict(row('a', { verdict: 'fail', failNote: 'x' }))).toBe('fail');
    expect(rowVerdict(row('a', { qcForm: qc({ verdict: 'pass' }), verdict: 'fail' }))).toBe('pass');
    expect(rowFailNote(row('a', { verdict: 'fail', failNote: 'rusak' }))).toBe('rusak');
    expect(rowFailNote(row('a'))).toBe('');
  });

  it('rowFailNoteMissing menahan baris Tidak lolos tanpa catatan', () => {
    expect(rowFailNoteMissing(row('a', { verdict: 'fail', failNote: '  ' }))).toBe(true);
    expect(rowFailNoteMissing(row('a', { verdict: 'fail', failNote: 'ok' }))).toBe(false);
    expect(rowFailNoteMissing(row('a'))).toBe(false);
  });

  it('applyRowVerdict: baris tanpa form memakai field baris, baris berform menyinkronkan Form QC', () => {
    const plain = applyRowVerdict(row('a'), 'fail', ' port mati ');
    expect(plain).toMatchObject({ verdict: 'fail', failNote: 'port mati' });
    const back = applyRowVerdict(plain, 'pass', '');
    expect(back.verdict).toBeUndefined();
    expect(back.failNote).toBeUndefined();
    const withForm = applyRowVerdict(row('b', { qcForm: qc() }), 'fail', 'rusak');
    expect(withForm.qcForm).toMatchObject({ verdict: 'fail', failNote: 'rusak' });
    expect(withForm.verdict).toBeUndefined();
  });

  it('applyRowVerdict: cek ulang Tidak lolos tetap di BU baris (pindah BU)', () => {
    const existingRow = row('c', {
      buId: 'bu2',
      buLabel: 'X - Lain',
      mode: 'recheck',
      existing: {
        id: 's1',
        itemId: 'i1',
        itemLabel: 'Zyra AX3000',
        buId: 'bu1',
        buCode: 'NET',
        buName: 'Networking',
        status: 'good',
        hasOpenCase: false,
        recheckBuIds: ['bu1', 'bu2'],
        proofMin: 0,
      },
    });
    const next = applyRowVerdict(existingRow, 'fail', 'x');
    expect(next.buId).toBe('bu2');
    expect(next.stickers).toEqual(existingRow.stickers);
  });

  it('baris tanpa Form QC yang Tidak lolos masuk laporan rusak tanpa qcForm', () => {
    const failed = row('d', { verdict: 'fail', failNote: 'LAN mati' });
    expect(collectPendingFailedRows([row('e'), failed])).toEqual([failed]);
    expect(toPendingFailedUnits([failed])[0]).toMatchObject({ failNote: 'LAN mati' });
    const [chunk] = buildNewReportChunks(
      [failed],
      { note: '', openedOn: '2026-12-18', photoIds: [] },
      () => 'rc1',
    );
    const unit = chunk?.input.units[0];
    expect(unit).toMatchObject({ kind: 'new', unitNote: 'LAN mati' });
    expect(unit && 'qcForm' in unit).toBe(false);
  });
});

describe('pemecahan laporan per pencatat', () => {
  const by = (id: string, email: string) =>
    row(id, {
      serial: id,
      buId: 'b1',
      qcForm: qc({ verdict: 'fail', failNote: 'rusak' }),
      recorder: { name: email, email, proof: `bukti-${email}` },
    });
  const build = (rows: StagingRow[]) => {
    let seq = 0;
    const nextId = () => `rep-${++seq}`;
    const [chunk] = buildNewReportChunks(
      rows,
      { note: 'n', openedOn: '2026-12-18', photoIds: ['p'] },
      nextId,
    );
    return chunk && splitReportByRecorder(chunk, nextId);
  };

  it('satu pencatat: tidak dipecah', () => {
    expect(build([by('a', 'x'), by('b', 'x')])).toBeNull();
  });

  it('dikelompokkan menurut bukti: bukti kedaluwarsa tidak menggagalkan bukti sah orang yang sama', () => {
    const stale = by('b', 'x');
    const parts = build([
      by('a', 'x'),
      { ...stale, recorder: { name: 'x', email: 'x', proof: 'bukti-lama' } },
    ]);
    expect(parts?.map((part) => part.rows.map((entry) => entry.serial))).toEqual([['a'], ['b']]);
  });

  it('foto di bagian pertama; ditolak pasti = pindah ke bagian berikutnya', () => {
    const parts = build([by('a', 'x'), by('b', 'y')]) ?? [];
    expect(parts.map((part) => part.input.photoIds)).toEqual([['p'], []]);
    expect(parts.map((part) => part.input.clientId)).toEqual(['rep-2', 'rep-3']);
    handOverReportPhotos(parts, 0);
    expect(parts[1]?.input.photoIds).toEqual(['p']);
  });
});
