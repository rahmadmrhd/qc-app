import type { SerialRowResult } from '@shared/contract';
import type { QcFormField } from '@shared/qc-form';
import { describe, expect, it } from 'vitest';
import type { StagingRow } from './draft';
import {
  adaptAnswers,
  answersProblem,
  buildReportInputs,
  carryImportedAnswers,
  carryRecheckSeed,
  collectFailedUnits,
  failNoteProblem,
  parseStagingQcForm,
  photosProblem,
  qcFormSummary,
  type StagingQcForm,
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

describe('collectFailedUnits', () => {
  it('hanya baris Tidak lolos yang tersimpan (created/rechecked) dengan id serial hasil simpan', () => {
    const rows = [
      row('a', { qcForm: qc({ verdict: 'fail', failNote: 'port LAN mati' }) }),
      row('b', { qcForm: qc() }),
      row('c', {
        qcForm: qc({ verdict: 'fail', failNote: 'layar retak' }),
        serial2: 'S2',
        serialCount: 2,
      }),
      row('d', { qcForm: qc({ verdict: 'fail', failNote: 'gagal simpan' }) }),
      row('e'),
    ];
    const results: SerialRowResult[] = [
      { clientId: 'a', result: 'created', message: '', id: 'id-a', serial: 'SN-a' },
      { clientId: 'b', result: 'created', message: '', id: 'id-b', serial: 'SN-b' },
      { clientId: 'c', result: 'rechecked', message: '', id: 'id-c', serial: 'SN-c' },
      { clientId: 'd', result: 'invalid', message: 'x' },
      { clientId: 'e', result: 'created', message: '', id: 'id-e', serial: 'SN-e' },
    ];
    const units = collectFailedUnits(rows, results);
    expect(units.map((unit) => unit.serialId)).toEqual(['id-a', 'id-c']);
    expect(units[0]).toMatchObject({
      serial: 'SN-a',
      buId: 'bu1',
      itemLabel: 'Zyra AX3000',
      failNote: 'port LAN mati',
    });
    expect(units[1]?.serial2).toBe('S2');
  });

  it('hasil tanpa id dilewati', () => {
    const rows = [row('a', { qcForm: qc({ verdict: 'fail', failNote: 'x' }) })];
    expect(collectFailedUnits(rows, [{ clientId: 'a', result: 'created', message: '' }])).toEqual(
      [],
    );
  });
});

describe('buildReportInputs', () => {
  const units = [
    { serialId: 'i1', serial: 'A', buId: 'b1', buLabel: 'B1', itemLabel: 'T', failNote: 'rusak A' },
    {
      serialId: 'i2',
      serial: 'B',
      serial2: 'B2',
      buId: 'b1',
      buLabel: 'B1',
      itemLabel: 'T',
      failNote: 'rusak B',
    },
    { serialId: 'i3', serial: 'C', buId: 'b2', buLabel: 'B2', itemLabel: 'T', failNote: 'rusak C' },
  ];
  it('satu laporan per Business Unit, catatan unit = catatan tidak lolos, foto tambahan hanya di laporan pertama', () => {
    let n = 0;
    const inputs = buildReportInputs(units, {
      note: 'Dari batch 11 Des',
      openedOn: '2026-12-18',
      photoIds: ['p1'],
      newClientId: () => `cid-${++n}`,
    });
    expect(inputs).toHaveLength(2);
    expect(inputs[0]).toEqual({
      clientId: 'cid-1',
      buId: 'b1',
      openedOn: '2026-12-18',
      note: 'Dari batch 11 Des',
      photoIds: ['p1'],
      units: [
        { kind: 'existing', serialId: 'i1', serial: 'A', unitNote: 'rusak A', unitPhotoIds: [] },
        {
          kind: 'existing',
          serialId: 'i2',
          serial: 'B',
          serial2: 'B2',
          unitNote: 'rusak B',
          unitPhotoIds: [],
        },
      ],
    });
    expect(inputs[1]?.photoIds).toEqual([]);
    expect(inputs[1]?.buId).toBe('b2');
    expect(inputs[1]?.clientId).toBe('cid-2');
  });
});
