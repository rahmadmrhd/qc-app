import { describe, expect, it } from 'vitest';
import { applyBulk, type StagingRow, toRowInput } from './draft';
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
  it('mengganti Tipe membuang hasil form; mengubah lokasi tidak', () => {
    const rows = [row({ qcForm: qc() })];
    const ids = new Set(['c1']);
    expect(
      applyBulk(rows, ids, { locationId: 'l2', locationLabel: 'L2' })[0]?.qcForm,
    ).toBeDefined();
    expect(
      applyBulk(rows, ids, { itemId: 'i2', itemLabel: 'Lain', proofMin: 0 })[0]?.qcForm,
    ).toBeUndefined();
  });
});
