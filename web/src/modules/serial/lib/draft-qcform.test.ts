import type { SerialExistingDto } from '@shared/contract';
import { describe, expect, it } from 'vitest';
import { applyBulk, applyLookupCounted, fromQcsnRows, type StagingRow, toRowInput } from './draft';
import { loadDraft, parseDraftRows, saveDraft } from './draft-store';
import type { StagingQcForm } from './qc-form';

const qc = (extra: Partial<StagingQcForm> = {}): StagingQcForm => ({
  versionId: 'v4',
  version: 4,
  formName: 'QC Router',
  answers: { a: 'baik', m: ['x', 'y'] },
  verdict: 'fail',
  failNote: 'Port LAN 3 mati',
  ...extra,
});

function row(extra: Partial<StagingRow> = {}): StagingRow {
  return {
    clientId: 'c1',
    serial: 'SN1',
    itemId: 'i1',
    itemLabel: 'Zyra',
    buId: 'bu1',
    buLabel: 'NET',
    testDate: '2026-12-18',
    locationId: 'loc',
    locationLabel: 'Gudang',
    sample: false,
    note: '',
    capturedAt: '2026-12-18T00:00:00.000Z',
    source: 'manual',
    stickers: [],
    proofPhotos: [],
    selected: false,
    ...extra,
  };
}

describe('draf membawa qcForm', () => {
  it('parseDraftRows mempertahankan qcForm lewat simpan dan muat ulang', () => {
    const rows = [row({ qcForm: qc() })];
    expect(parseDraftRows(JSON.parse(JSON.stringify(rows)))[0]?.qcForm).toEqual(qc());
  });

  it('draf lama tanpa qcForm tetap terbaca sebagai baris biasa', () => {
    const [loaded] = parseDraftRows(JSON.parse(JSON.stringify([row()])));
    expect(loaded).toBeDefined();
    expect(loaded?.qcForm).toBeUndefined();
  });

  it('qcForm rusak dibuang tanpa membuang barisnya', () => {
    const raw = JSON.parse(JSON.stringify([row({ qcForm: qc() })]));
    raw[0].qcForm.verdict = 'mungkin';
    const [loaded] = parseDraftRows(raw);
    expect(loaded?.serial).toBe('SN1');
    expect(loaded?.qcForm).toBeUndefined();
  });

  it('localStorage: simpan lalu muat mempertahankan qcForm', () => {
    saveDraft('rina@gmail.com', [row({ qcForm: qc() })]);
    expect(loadDraft('rina@gmail.com')[0]?.qcForm?.versionId).toBe('v4');
  });

  it('parseDraftRows mempertahankan needsFormRefill, qcFormRequired, dan existing.qcResult', () => {
    const qcResult = {
      versionId: 'v1',
      version: 1,
      answers: { a: 'baik' },
      fields: [
        {
          key: 'a',
          type: 'text' as const,
          label: 'Fisik',
          help: '',
          required: true,
          unit: '',
          options: [],
        },
      ],
      verdict: 'pass' as const,
    };
    const [loaded] = parseDraftRows(
      JSON.parse(
        JSON.stringify([
          row({
            needsFormRefill: true,
            qcFormRequired: true,
            existing: {
              id: 's1',
              itemId: 'i1',
              itemLabel: 'Zyra',
              buId: 'bu1',
              buCode: 'NET',
              status: 'good',
              hasOpenCase: false,
              recheckBuIds: ['bu1'],
              proofMin: 0,
              qcResult,
            },
          }),
        ]),
      ),
    );
    expect(loaded?.needsFormRefill).toBe(true);
    expect(loaded?.qcFormRequired).toBe(true);
    expect(loaded?.existing?.qcResult).toEqual(qcResult);
  });
});

describe('toRowInput', () => {
  it('membawa qcForm tanpa keterangan tampilan', () => {
    const input = toRowInput(row({ qcForm: qc() }));
    expect(input.qcForm).toEqual({
      versionId: 'v4',
      answers: { a: 'baik', m: ['x', 'y'] },
      verdict: 'fail',
      failNote: 'Port LAN 3 mati',
    });
  });
  it('baris tanpa form tidak mengirim qcForm', () => {
    expect('qcForm' in toRowInput(row())).toBe(false);
  });
});

describe('applyBulk', () => {
  it('mengganti Tipe membuang hasil form dan needsFormRefill serta memperbarui qcFormRequired', () => {
    const rows = [row({ qcForm: qc(), needsFormRefill: true })];
    const ids = new Set(['c1']);
    const locOnly = applyBulk(rows, ids, { locationId: 'l2', locationLabel: 'L2' })[0];
    expect(locOnly?.qcForm).toBeDefined();
    expect(locOnly?.needsFormRefill).toBe(true);

    const toForm = applyBulk(rows, ids, {
      itemId: 'i2',
      itemLabel: 'Berform',
      proofMin: 0,
      qcFormRequired: true,
    })[0];
    expect(toForm?.qcForm).toBeUndefined();
    expect(toForm?.needsFormRefill).toBeUndefined();
    expect(toForm?.qcFormRequired).toBe(true);

    const toPlain = applyBulk(rows, ids, {
      itemId: 'i3',
      itemLabel: 'Polos',
      proofMin: 0,
      qcFormRequired: false,
    })[0];
    expect(toPlain?.qcFormRequired).toBeUndefined();
  });
});

describe('lookupMany dan fromQcsnRows dengan qcForm', () => {
  const dto = (over: Partial<SerialExistingDto> = {}): SerialExistingDto => ({
    serial: 'SN1',
    id: 'sn-1',
    itemId: 'i2',
    itemLabel: 'Tipe Catatan',
    buId: 'bu1',
    buCode: 'NET',
    status: 'good',
    hasOpenCase: false,
    proofRequired: false,
    proofMin: 0,
    recheckBuIds: ['bu1'],
    qcResult: {
      versionId: 'v1',
      version: 1,
      answers: { a: 'lama' },
      fields: [
        {
          key: 'a',
          type: 'text',
          label: 'Fisik',
          help: '',
          required: true,
          unit: '',
          options: [],
        },
      ],
      verdict: 'fail',
    },
    ...over,
  });

  it('applyLookupCounted membawa qcResult ke existing tanpa membuang isian form baris', () => {
    const first = applyLookupCounted([row({ mode: 'recheck', qcForm: qc() })], new Set(['SN1']), [
      dto(),
    ]);
    expect(first.changed).toBe(1);
    expect(first.rows[0]?.existing?.qcResult?.answers).toEqual({ a: 'lama' });
    expect(first.rows[0]?.qcForm).toEqual(qc());

    // Pembaruan metadata qcResult pada struktur existing sama tidak dihitung sebagai perubahan struktural.
    const baseSeed = dto().qcResult;
    if (!baseSeed) throw new Error('seed harus ada');
    const refreshed = applyLookupCounted(first.rows, new Set(['SN1']), [
      dto({ qcResult: { ...baseSeed, answers: { a: 'terbaru' } } }),
    ]);
    expect(refreshed.changed).toBe(0);
    expect(refreshed.rows[0]?.existing?.qcResult?.answers).toEqual({ a: 'terbaru' });
  });

  it('fromQcsnRows mempertahankan qcForm baris impor', () => {
    const out = fromQcsnRows(
      [],
      [
        {
          clientId: 'imp-00000001',
          serial: 'SN9',
          testDate: '2026-12-18',
          itemId: 'i1',
          itemLabel: 'Zyra',
          buId: 'bu1',
          buLabel: 'NET',
          locationId: 'loc',
          locationLabel: 'Gudang',
          sample: false,
          note: '',
          status: 'good',
          source: 'manual',
          capturedAt: '2026-12-18T00:00:00.000Z',
          qcForm: {
            formId: 'f1',
            versionId: 'v4',
            versionNumber: 4,
            answers: { a: 'ok' },
            verdict: 'pass',
            failNote: '',
          },
        },
      ],
    );
    expect(out.rows[0]?.qcForm).toEqual({
      formId: 'f1',
      versionId: 'v4',
      version: 4,
      formName: '',
      answers: { a: 'ok' },
      verdict: 'pass',
      failNote: '',
    });
  });
});
