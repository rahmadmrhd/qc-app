import { describe, expect, test } from 'vitest';
import type { StagingRow } from './draft';
import { saveConfirmSummaryOf } from './save-confirm';

const row = (over: Partial<StagingRow>): StagingRow =>
  ({
    clientId: 'c',
    serial: 'S',
    itemId: 'i1',
    itemLabel: 'Tipe A',
    buId: 'b1',
    buLabel: 'BU A',
    testDate: '2026-11-01',
    locationId: 'l1',
    locationLabel: 'Gudang',
    sample: false,
    note: '',
    capturedAt: '',
    source: 'manual',
    mode: 'recheck',
    stickers: [],
    proofPhotos: [],
    selected: false,
    unresolved: [],
    ...over,
  }) as StagingRow;

describe('saveConfirmSummaryOf', () => {
  test('satu kartu per kombinasi unik BU, Item, Lokasi, dan Tanggal uji, dengan jumlah serialnya', () => {
    const summary = saveConfirmSummaryOf([
      row({ serial: 'A', itemLabel: 'Alta AP6', testDate: '2026-11-03' }),
      row({ serial: 'B', itemLabel: 'Alta AP6', testDate: '2026-11-03' }),
      row({
        serial: 'C',
        itemLabel: 'Alta AP6-Pro',
        testDate: '2026-11-03',
        existing: { id: 'x' } as never,
      }),
      row({ serial: 'D', itemLabel: 'Alta AP6', buLabel: 'BU B', testDate: '2026-11-01' }),
    ]);
    expect(summary.total).toBe(4);
    expect(summary.newCount).toBe(3);
    expect(summary.groups).toEqual([
      {
        bu: 'BU A',
        item: 'Alta AP6',
        location: 'Gudang',
        testDate: '2026-11-03',
        stickers: [],
        count: 2,
      },
      {
        bu: 'BU A',
        item: 'Alta AP6-Pro',
        location: 'Gudang',
        testDate: '2026-11-03',
        stickers: [],
        count: 1,
      },
      {
        bu: 'BU B',
        item: 'Alta AP6',
        location: 'Gudang',
        testDate: '2026-11-01',
        stickers: [],
        count: 1,
      },
    ]);
  });

  test('stiker per kartu: daftar stiker dengan qty > 0; kelompok dipisah bila stikernya berbeda', () => {
    const summary = saveConfirmSummaryOf([
      row({
        stickers: [
          { stickerId: 's1', name: 'Stiker A', qty: 2 },
          { stickerId: 's2', name: 'Stiker B', qty: 0 },
        ],
      }),
      row({
        stickers: [
          { stickerId: 's1', name: 'Stiker A', qty: 2 },
          { stickerId: 's2', name: 'Stiker B', qty: 0 },
        ],
      }),
      row({ stickers: [] }),
    ]);
    expect(summary.groups).toEqual([
      {
        bu: 'BU A',
        item: 'Tipe A',
        location: 'Gudang',
        testDate: '2026-11-01',
        stickers: [{ name: 'Stiker A', qty: 2 }],
        count: 2,
      },
      {
        bu: 'BU A',
        item: 'Tipe A',
        location: 'Gudang',
        testDate: '2026-11-01',
        stickers: [],
        count: 1,
      },
    ]);
  });

  test('failCount menghitung baris Tidak lolos baik baru maupun cek ulang', () => {
    const failForm = {
      versionId: 'v1',
      version: 1,
      formName: 'Form A',
      answers: {},
      verdict: 'fail' as const,
      failNote: 'rusak',
    };
    const passForm = { ...failForm, verdict: 'pass' as const, failNote: '' };
    const summary = saveConfirmSummaryOf([
      row({ serial: 'N1', qcForm: failForm }),
      row({ serial: 'E1', existing: { id: 'x1' } as never, qcForm: failForm }),
      row({ serial: 'E2', existing: { id: 'x2' } as never, qcForm: passForm }),
      row({ serial: 'N2', qcForm: passForm }),
    ]);
    expect(summary.total).toBe(4);
    expect(summary.newCount).toBe(2);
    expect(summary.failCount).toBe(2);
  });

  test('F3: cek ulang Tidak lolos menampilkan BU serial saat ini (tidak menjanjikan pindah BU) dan stiker ×1', () => {
    const failForm = {
      versionId: 'v1',
      version: 1,
      formName: 'Form A',
      answers: {},
      verdict: 'fail' as const,
      failNote: 'rusak',
    };
    const summary = saveConfirmSummaryOf([
      row({
        serial: 'E1',
        buId: 'b2',
        buLabel: 'B - Beta',
        stickers: [{ stickerId: 'st1', name: 'Segel A', qty: 3 }],
        existing: { id: 'x1', buId: 'b1', buCode: 'A', buName: 'Alfa' } as never,
        qcForm: failForm,
      }),
    ]);
    expect(summary.groups).toEqual([
      {
        bu: 'A - Alfa',
        item: 'Tipe A',
        location: 'Gudang',
        testDate: '2026-11-01',
        stickers: [{ name: 'Segel A', qty: 1 }],
        count: 1,
      },
    ]);
  });
});
